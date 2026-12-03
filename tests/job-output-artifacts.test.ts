import test from 'node:test';
import assert from 'node:assert/strict';
import {chmodSync,closeSync,existsSync,fstatSync,ftruncateSync,openSync,readFileSync,readdirSync,statSync,writeSync} from 'node:fs';
import {mkdir,mkdtemp,copyFile,readFile,readdir,rename,rm,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {ensureProjectRow} from '../apps/server/src/project-host/project-initialization.ts';
import {createProjectFile} from '../packages/business/src/project-file/connection.ts';
import {FORMAT4_PROJECT_SCHEMA_VERSION} from '../packages/business/src/project-file/schema/databases.ts';
import {applyFormat5ConversionInside} from '../packages/business/src/project-file/format5-conversion-store.ts';
import {prepareTrustedFormat5Conversion} from '../packages/business/src/project-file/format5-upgrade.ts';
import {openStore,openServerTestStore} from '../packages/business/src/project-file/test-store.ts';
import {createImageSettings} from '../packages/business/src/images/settings.ts';
import {renderMockImagePng,validatePng} from '../packages/business/src/images/png.ts';
import {createServices} from '../packages/business/src/services.ts';
import type {JobRecord} from '../packages/business/src/services.ts';
import type {Provider} from '../packages/business/src/provider-registry.ts';
import {startWorker} from '../packages/business/src/jobs.ts';
import {fileHash,run} from '../packages/business/src/media.ts';
import {onMediaProcess} from '../packages/business/src/media-processes.ts';
import {setProjectOutputPublicationTestHooks,isPublishedProjectOutput} from '../packages/business/src/project-output-publication.ts';
import type {ProjectOutputOwner,ProjectOutputPublicationProof} from '../packages/business/src/project-output-publication.ts';
import {outputArtifactSchema} from '../packages/contracts/src/output-artifact.ts';
import {DEFAULT_IMAGE_CONFIGURATION} from '../packages/contracts/src/image-settings.ts';
import {IMAGE_FIXED_OPTIONS,IMAGE_MODELS,imageReceiptSchema,imageTaskResponseSchema} from '../packages/contracts/src/images.ts';
import {imageReviewResponseSchema} from '../packages/contracts/src/image-reviews.ts';
import {legacyProjectOutputPublicationReceiptSchema,projectOutputRecoverySidecarSchema} from '../packages/contracts/src/project-output-publication.ts';
import {PRIVATE_STORAGE_BUFFER_BYTES,writePrivateFileAtomic} from '../packages/contracts/src/private-storage.ts';
import {isTimelineExportAudioOutcome} from '../packages/contracts/src/timeline-export-float.ts';
import {isTimelineRenderRecord} from '../packages/contracts/src/timeline-acknowledgement.ts';
import {timelineDeliveryContentDisposition} from '../packages/contracts/src/timeline-delivery.ts';
import {readTimelineDeliveryDownload} from '../packages/business/src/timeline-delivery-read.ts';
import {readOwnedTimelineAsset} from '../packages/business/src/timeline-sources.ts';
import {testEnv} from './helpers/test-env.ts';
import {prepareDowngradeRelease} from './helpers/release-downgrade-fixture.ts';
import {leaveLegacyPublication} from './helpers/legacy-project-output-fixture.ts';
import {failProjectMountRead,mockProjectMountRead,mountProjectVolumeFixture,projectWriteVolumeFixture} from './helpers/project-volume-fixture.ts';
import {nativeAppleDoubleFixture} from './helpers/apple-double-fixture.ts';

const row=(value:unknown):Record<string,unknown>=>{assert.ok(value&&typeof value==='object'&&!Array.isArray(value));return value as Record<string,unknown>;};
async function sourceFile(root:string,duration=0.2):Promise<string>{const file=path.join(root,'source.mp4');await run('ffmpeg',['-hide_banner','-loglevel','error','-n','-f','lavfi','-i',`color=c=blue:s=144x256:r=30:d=${duration}`,'-an','-c:v','libx264','-preset','ultrafast','-threads','1','-pix_fmt','yuv420p',file],{timeout:30000});return file;}

const largeOutputBytes = PRIVATE_STORAGE_BUFFER_BYTES + 1;

function padOutput(file: string): void {
  // An MP4 free box gives the real worker a large, valid file at the boundary
  // without spending test time encoding a long timeline or buffering the payload.
  const fd = openSync(file, 'r+');
  try {
    const {size} = fstatSync(fd);
    const box = Buffer.alloc(8);
    assert.ok(size > 0 && largeOutputBytes - size >= box.length);
    box.writeUInt32BE(largeOutputBytes - size);
    box.write('free', 4, 'ascii');
    assert.equal(writeSync(fd, box, 0, box.length, size), box.length);
    ftruncateSync(fd, largeOutputBytes);
  } finally { closeSync(fd); }
}

function changeCtimeBeforeRegistration(store: ReturnType<typeof openStore>, targetKind: 'exports' | 'generated') {
  let changed: ProjectOutputPublicationProof | undefined;
  const clear = setProjectOutputPublicationTestHooks(store, {fault(point, proof, workingFile) {
    if (point !== 'after_final' || proof.targetKind !== targetKind || changed) return;
    assert.equal(store.db.isTransaction, false);
    assert.equal(store.get('assets', proof.assetId), null);
    const final = path.join(store.projectDir, proof.relativePath);
    if (targetKind === 'exports') {
      assert.ok(workingFile);
      assert.equal(existsSync(final), false);
    }
    const file = workingFile ?? final;
    const before = statSync(file, {bigint: true});
    const bytes = readFileSync(file);
    const mode = Number(before.mode & 0o777n);
    chmodSync(file, mode ^ 0o200);
    chmodSync(file, mode);
    const after = statSync(file, {bigint: true});
    for (const field of ['dev', 'ino', 'birthtimeNs', 'size', 'mode', 'mtimeNs', 'nlink'] as const) {
      assert.equal(after[field], before[field], field);
    }
    assert.notEqual(after.ctimeNs, before.ctimeNs, 'the fixture must change ctime');
    assert.deepEqual(readFileSync(file), bytes);
    changed = proof;
  }});
  return {clear, proof: () => {
    assert.ok(changed, 'the metadata change must occur between verification and registration');
    return changed;
  }};
}

test('export registers the verified artifact after a ctime-only change before registration', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'mioon-export-registration-'));
  const source = await sourceFile(root);
  const store = openStore(root);
  const providers = new Map<string, Provider>();
  const services = createServices(store, providers);
  const change = changeCtimeBeforeRegistration(store, 'exports');
  let worker: ReturnType<typeof startWorker> | undefined;
  t.after(async () => {
    change.clear();
    await worker?.stop();
    await services.drain();
    store.close();
    await rm(root, {recursive: true, force: true});
  });
  const project = row(await services.call('project.create', {name: 'Export registration'}));
  const projectId = String(project.id);
  const imported = row(await services.call('asset.import', {
    projectId, name: 'source.mp4', mimeType: 'video/mp4', dataBase64: (await readFile(source)).toString('base64'),
  }));
  const timeline = row(await services.call('timeline.get', {projectId}));
  const track = row((timeline.tracks as unknown[])[0]);
  const edited = row(await services.call('timeline.clip.add', {
    projectId, expectedRevision: timeline.revision, requestId: randomUUID(),
    assetId: imported.id, trackId: track.id, startFrame: 0, durationFrames: 6,
  }));
  const accepted = row(await services.call('timeline.render', {
    projectId, expectedRevision: edited.revision, requestId: randomUUID(), purpose: 'export',
  }));
  worker = startWorker(store, services, providers);
  await worker.tick();
  await worker.stop();
  worker = undefined;

  const proof = change.proof();
  const completed = row(store.get('exports', String(accepted.id)));
  assert.equal(completed.status, 'succeeded', JSON.stringify(completed.error));
  assert.equal(completed.assetId, proof.assetId);
  const asset = row(store.get('assets', proof.assetId));
  assert.equal(asset.name, '多轨时间线-导出-9x16.mp4');
  assert.equal(proof.relativePath, '导出/Export registration.mp4');
  assert.equal(row(asset.reference).path, proof.relativePath);
  const output = row(await services.call('export.output.get', {projectId, exportId: accepted.id}));
  assert.equal(output.assetId, proof.assetId);
  assert.equal(output.fileLocation, path.join(root, proof.relativePath));
  assert.ok(isPublishedProjectOutput(asset, proof));
  assert.deepEqual(await readdir(path.join(root, '导出')), [path.basename(proof.relativePath)]);
});

test('ultrawide sample output uses the frozen delivery name on disk and retains the 21:9 asset title', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'mioon-wide-output-'));
  const store = openStore(root), providers = new Map<string, Provider>();
  const services = createServices(store, providers);
  let worker: ReturnType<typeof startWorker> | undefined;
  t.after(async () => {await worker?.stop();await services.drain();store.close();await rm(root, {recursive:true,force:true});});
  const source = await sourceFile(root), project = row(await services.call('project.create', {name:'Wide output'})), projectId = String(project.id);
  const asset = row(await services.call('asset.import', {projectId,name:'source.mp4',mimeType:'video/mp4',dataBase64:(await readFile(source)).toString('base64')}));
  const timeline = row(await services.call('timeline.get', {projectId})), track = row((timeline.tracks as unknown[])[0]);
  // The public format setter is still closed to new frame presets in G.
  store.put('timelines', {...timeline,width:2520,height:1080});
  const edited = row(await services.call('timeline.clip.add', {projectId,expectedRevision:timeline.revision,requestId:randomUUID(),assetId:asset.id,trackId:track.id,startFrame:0,durationFrames:6}));
  const deliveryName = 'Wide cut.mp4', input = {projectId,expectedRevision:edited.revision,requestId:randomUUID(),purpose:'export',deliveryName,exportRange:{startFrame:1,endFrame:5}};
  const accepted = row(await services.call('timeline.render', input, {outputLocale:'en'})), exportId = String(accepted.id);
  worker = startWorker(store, services, providers);
  await worker.tick();
  await worker.stop();
  worker = undefined;
  const completed = row(store.get('exports', exportId));
  assert.equal(completed.status,'succeeded',JSON.stringify(completed.error));
  const assetId = String(completed.assetId), output = row(store.get('assets',assetId));
  assert.deepEqual([output.width,output.height,output.name],[2520,1080,'Timeline export · 21x9.mp4']);
  assert.equal(row(output.reference).path, '导出/Wide cut.mp4');
  assert.equal(row(output.publication).relativePath, '导出/Wide cut.mp4');
  assert.deepEqual(await readdir(path.join(root,'导出')), ['Wide cut.mp4']);
  assert.deepEqual(await services.call('timeline.render', input),accepted);
  const url = new URL(`http://127.0.0.1/media/${assetId}?download=1&exportId=${exportId}`);
  const download = readTimelineDeliveryDownload(store.db,url,{isTimelineRenderRecord,readOwnedAsset:(project,asset)=>readOwnedTimelineAsset(store.db,project,asset)});
  assert.ok(download);
  assert.equal(download.reference?.path,'导出/Wide cut.mp4');
  assert.equal(download.contentDisposition,timelineDeliveryContentDisposition(deliveryName,exportId)+`; mioon-export-id="${exportId}"; mioon-asset-id="${assetId}"`);
});

test('video generation registers the verified artifact after a ctime-only change before registration', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'mioon-generation-registration-'));
  const source = await sourceFile(root);
  const store = openStore(root);
  const provider: Provider = {
    id: 'ark',
    capabilities: {models: ['fixture'], inputModes: ['text'], aspectRatios: ['9:16'], durations: [4], configured: true, enabled: true, mock: false},
    submit: async () => ({providerJobId: 'fixture-ctime-registration'}),
    poll: async () => ({status: 'succeeded'}),
    reconcile: async () => null,
    download: async (_id, destination) => {await copyFile(source, destination);},
  };
  const providers = new Map([['ark', provider]]);
  const services = createServices(store, providers);
  const change = changeCtimeBeforeRegistration(store, 'generated');
  let worker: ReturnType<typeof startWorker> | undefined;
  t.after(async () => {
    change.clear();
    await worker?.stop();
    await services.drain();
    store.close();
    await rm(root, {recursive: true, force: true});
  });
  const project = row(await services.call('project.create', {name: 'Generation registration'}));
  const shot = row(await services.call('shot.create', {projectId: project.id, title: 'Fixture', prompt: 'A blue rectangle', duration: 4}));
  const accepted = row(await services.call('generation.submit', {
    shotId: shot.id, expectedRevision: shot.revision, providerId: 'ark', requestId: randomUUID(),
  }));
  worker = startWorker(store, services, providers);
  await worker.tick();
  await worker.tick();
  await worker.stop();
  worker = undefined;

  const proof = change.proof();
  const completed = row(store.get('jobs', String(accepted.id)));
  assert.equal(completed.status, 'succeeded', JSON.stringify(completed.error));
  const version = row(store.get('versions', String(completed.versionId)));
  assert.equal(version.assetId, proof.assetId);
  assert.ok(isPublishedProjectOutput(store.get('assets', proof.assetId), proof));
  assert.equal(store.list('versions').length, 1);
  assert.deepEqual(await readdir(path.join(root, '生成')), [path.basename(proof.relativePath)]);
});

test('a moved private download stage retains its task and serializes an I/O error without local paths',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'mioon-artifact-private-error-')),source=await sourceFile(root),store=openStore(root);let worker:ReturnType<typeof startWorker>|undefined,moved='';
 const calls={submit:0,poll:0,download:0},provider:Provider={id:'ark',capabilities:{models:['fixture'],inputModes:['text'],aspectRatios:['9:16'],durations:[4],configured:true,enabled:true,mock:false},
  submit:async()=>{calls.submit++;return{providerJobId:'existing-private-download-job'};},poll:async()=>{calls.poll++;return{status:'succeeded'};},reconcile:async()=>null,
  download:async(_id,destination)=>{calls.download++;await copyFile(source,destination);moved=destination+'.moved.mp4';await rename(destination,moved);}};
 const providers=new Map([['ark',provider]]),services=createServices(store,providers);
 t.after(async()=>{await worker?.stop();await services.drain();store.close();await rm(root,{recursive:true,force:true});});
 const project=row(await services.call('project.create',{name:'Private output error'})),shot=row(await services.call('shot.create',{projectId:project.id,title:'Retained task',prompt:'A blue rectangle',duration:4})),job=row(await services.call('generation.submit',{shotId:shot.id,expectedRevision:shot.revision,providerId:'ark',requestId:randomUUID()}));
 worker=startWorker(store,services,providers);await worker.tick();await worker.tick();await worker.stop();worker=undefined;
 const retained=row(await services.call('job.get',{jobId:job.id})),error=row(retained.error),serialized=JSON.stringify(retained);
 assert.equal(retained.status,'downloading');assert.equal(retained.providerJobId,'existing-private-download-job');assert.equal(retained.requestId,job.requestId);assert.equal(retained.submissionCount,1);assert.deepEqual(calls,{submit:1,poll:1,download:1});
 assert.deepEqual(error,{code:'ENOENT',message:'本地产物文件不可用，已保留任务记录',retryable:true});assert.equal(serialized.includes(root),false);assert.equal(serialized.includes(store.tempDir),false);assert.equal(serialized.includes(moved),false);assert.equal(store.list('versions').length,0);assert.equal(store.list('assets').length,0);assert.deepEqual(await readFile(moved),await readFile(source));
});

test('a legacy exFAT video residue is preserved while the original task uses only its sealed download',{timeout:120000},async t=>{
 const volume=await mountProjectVolumeFixture(t,'exFAT');
 if(!volume)return;
 const source=await sourceFile(volume.root),payload=await readFile(source);
 for (const condition of ['available','missing','wrong-size','previously-failed','attempt-limit'] as const) await t.test(condition,async()=>{
  const projectDir=path.join(volume.mount,condition);await mkdir(projectDir);
  const projectFile=path.join(projectDir,'project.mioon');createProjectFile(projectFile);
  const scratch=path.join(volume.root,condition);
  const open=()=>openServerTestStore({projectFile,locate:()=>({localDir:path.join(scratch,'local'),cacheDir:path.join(scratch,'cache'),
   tempDir:path.join(scratch,'temp')})},path.join(scratch,'app'));
  let store=open();
  const calls={submit:0,poll:0,download:0,reconcile:0};
  const provider:Provider={id:'ark',capabilities:{models:['fixture'],inputModes:['text'],aspectRatios:['9:16'],durations:[4],configured:true,enabled:true,mock:false},
   submit:async()=>{calls.submit++;return{providerJobId:'original-result'};},poll:async()=>{calls.poll++;return{status:'succeeded'};},reconcile:async()=>{calls.reconcile++;return null;},
   download:async(_id,destination)=>{calls.download++;await copyFile(source,destination);}};
  const providers=new Map([['ark',provider]]);
  let services=createServices(store,providers);
  let worker:ReturnType<typeof startWorker>|undefined;
  try{
   const project=row(await services.call('project.create',{name:'Legacy video publication'}));
   const shot=row(await services.call('shot.create',{projectId:project.id,title:'Frozen output',prompt:'Synthetic blue rectangle',duration:4}));
   const request={shotId:shot.id,expectedRevision:shot.revision,providerId:'ark',requestId:randomUUID()};
   const accepted=row(await services.call('generation.submit',request)),jobId=String(accepted.id);
   let legacy:ReturnType<typeof leaveLegacyPublication>|undefined,originalProof:ProjectOutputPublicationProof|undefined;
   const remove=setProjectOutputPublicationTestHooks(store,{fault(point,proof){
    if(point!=='after_intent'||proof.owner.id!==jobId)return;
    originalProof=proof;
    legacy=leaveLegacyPublication(store,proof,payload.subarray(0,-1));
    throw Error('Stop with the legacy receipt before allowing the next worker pass');
   }});
   try{worker=startWorker(store,services,providers);await worker.tick();await worker.tick();}finally{remove();await worker?.stop();worker=undefined;}
   assert.ok(legacy&&originalProof);
   legacy.assertRetained();
   assert.deepEqual(calls,{submit:1,poll:1,download:1,reconcile:0});
   const pending=row(await services.call('job.get',{jobId}));
   assert.equal(pending.status,'downloading');
   if(condition==='missing')await unlink(legacy.stageFile);
   if(condition==='wrong-size')await writeFile(legacy.stageFile,payload.subarray(0,-1));
   const occupied = [];
   if(condition==='attempt-limit'){
    for(let slot=1;slot<=16;slot++){
     const file=legacy.target.replace(/-1\.mp4$/u,`-${slot}.mp4`);
     if(slot>1)await writeFile(file,Buffer.from(`occupied slot ${slot}`),{flag:'wx'});
     occupied.push({file,bytes:await readFile(file),ino:statSync(file,{bigint:true}).ino});
    }
   }
   if(condition==='previously-failed'){
    const draft=row(JSON.parse(await readFile(legacy.receiptFile,'utf8')));
    await writeFile(legacy.receiptFile,JSON.stringify({...draft,failure:'target-identity'}));
    services.saveJob(store.get('jobs',jobId) as JobRecord,{status:'failed',phase:'output_publication_failed',
     error:{code:'INVALID_MEDIA',message:'The old build stopped at the mismatched target',retryable:false},nextPollAt:0});
   }else services.saveJob(store.get('jobs',jobId) as JobRecord,{nextPollAt:0});
   await services.drain();
   store.close();
   store=open();
   services=createServices(store,providers);
   if(condition==='previously-failed'){
    assert.equal(row(await services.call('job.get',{jobId})).status,'failed');
    await assert.rejects(services.call('job.reconcile',{jobId,providerJobId:'foreign-provider-id'}),{code:'INVALID_RECONCILIATION_STATE'});
    // Same inode and length are insufficient. The sealed result must still
    // match its original full digest before an explicit request reopens it.
    await writeFile(legacy.stageFile,Buffer.alloc(payload.length,0xaa));
    assert.equal(row(await services.call('job.reconcile',{jobId})).status,'failed');
    await writeFile(legacy.stageFile,payload);
    const requeued=row(await services.call('job.reconcile',{jobId}));
    assert.equal(requeued.status,'downloading');
    assert.deepEqual(await services.call('job.reconcile',{jobId}),requeued);
   }
   worker=startWorker(store,services,providers);await worker.tick();await worker.tick();
   const finished=row(await services.call('job.get',{jobId}));
   if(condition==='missing'||condition==='wrong-size'||condition==='attempt-limit'){
    assert.equal(finished.status,'failed');
    assert.equal(finished.phase,'output_publication_failed');
    assert.equal(row(finished.error).code,'INVALID_MEDIA');
    assert.equal(row(finished.error).retryable,false);
    assert.equal(store.list('assets').length,0);assert.equal(store.list('versions').length,0);
    if(condition==='attempt-limit'){
     assert.match(String(row(finished.error).message),/多次尝试保存/u);
     assert.equal(finished.nextPollAt,0);
     assert.deepEqual(await readFile(legacy.stageFile),payload);
     await worker.tick();
     assert.deepEqual(await services.call('job.get',{jobId}),finished);
    }
   }else{
    assert.equal(finished.status,'succeeded',JSON.stringify(finished.error));
    const version=row(store.get('versions',String(finished.versionId))),asset=row(store.get('assets',String(version.assetId)));
    const proof=row(asset.publication);
    assert.equal(version.assetId,originalProof.assetId);
    assert.equal(proof.publicationId,originalProof.publicationId);
    assert.notEqual(proof.relativePath,originalProof.relativePath);
    assert.deepEqual(await readFile(path.join(projectDir,String(proof.relativePath))),payload);
    assert.equal(store.list('assets').length,1);assert.equal(store.list('versions').length,1);
   }
   assert.equal(finished.requestId,request.requestId);
   if(condition!=='attempt-limit')assert.deepEqual(await services.call('job.reconcile',{jobId}),finished);
   assert.deepEqual(calls,{submit:1,poll:1,download:1,reconcile:0});
   assert.equal(row(await services.call('generation.submit',request)).id,jobId);
   legacy.assertOriginalFile();
   if(condition==='attempt-limit'){
    const originalArtifact=outputArtifactSchema.parse(JSON.parse(await readFile(path.join(path.dirname(legacy.stageFile),'complete.json'),'utf8')));
    const exhausted=await readFile(legacy.receiptFile);
    const exhaustedReceipt=legacyProjectOutputPublicationReceiptSchema.parse(JSON.parse(exhausted.toString()));
    assert.equal(exhaustedReceipt.attempt,16);
    assert.equal(path.join(projectDir,exhaustedReceipt.proof.relativePath),occupied[15]?.file);
    assert.equal(row(await services.call('job.reconcile',{jobId})).status,'downloading');
    await worker.tick();
    assert.equal(row(await services.call('job.get',{jobId})).status,'failed');
    assert.deepEqual(await readFile(legacy.receiptFile),exhausted);
    assert.deepEqual(await readFile(legacy.stageFile),payload);
    const freed=occupied[3]!, later=occupied[7]!;
    await unlink(freed.file);
    await unlink(later.file);
    assert.equal(row(await services.call('job.reconcile',{jobId})).status,'downloading');
    await worker.stop();worker=undefined;
    await services.drain();store.close();
    store=open();services=createServices(store,providers);
    worker=startWorker(store,services,providers);
    await worker.tick();
    const recovered=row(await services.call('job.get',{jobId}));
    assert.equal(recovered.status,'succeeded',JSON.stringify(recovered.error));
    assert.equal(recovered.versionId,originalArtifact.versionId);
    assert.equal(row(store.get('versions',String(recovered.versionId))).assetId,originalProof.assetId);
    const receipt=legacyProjectOutputPublicationReceiptSchema.parse(JSON.parse(await readFile(legacy.receiptFile,'utf8')));
    assert.equal(receipt.attempt,4);
    assert.equal(receipt.proof.publicationId,originalProof.publicationId);
    assert.equal(path.join(projectDir,receipt.proof.relativePath),freed.file);
    assert.deepEqual(receipt.abandoned.map(file=>path.join(projectDir,file)),occupied.filter(item=>item!==freed).map(item=>item.file));
    assert.deepEqual(await readFile(freed.file),payload);
    assert.equal(existsSync(later.file),false);
    assert.equal(existsSync(legacy.stageFile),false);
    for(const item of occupied.filter(item=>item!==freed&&item!==later)){
     assert.deepEqual(await readFile(item.file),item.bytes);
     assert.equal(statSync(item.file,{bigint:true}).ino,item.ino);
    }
    assert.deepEqual(calls,{submit:1,poll:1,download:1,reconcile:0});
    assert.deepEqual(await services.call('job.reconcile',{jobId}),recovered);
    assert.equal(row(await services.call('generation.submit',request)).id,jobId);
   }
  }finally{await worker?.stop();await services.drain();store.close();}
 });
});

test('a video companion conflict is disclosed and retains both files on exFAT', {timeout: 120_000}, async t => {
 const volume=await mountProjectVolumeFixture(t,'exFAT');
 if(!volume)return;
 const source=await sourceFile(volume.root),payload=await readFile(source);
 const projectFile=path.join(volume.mount,'Film.mioon');createProjectFile(projectFile);
 const store=openServerTestStore({projectFile,locate:()=>({localDir:path.join(volume.root,'local'),cacheDir:path.join(volume.root,'cache'),
  tempDir:path.join(volume.root,'publication-temp')})},path.join(volume.root,'app'));
 const calls={submit:0,poll:0,download:0,reconcile:0};
 const provider:Provider={id:'ark',capabilities:{models:['fixture'],inputModes:['text'],aspectRatios:['9:16'],durations:[4],configured:true,enabled:true,mock:false},
  submit:async()=>{calls.submit++;return{providerJobId:'synthetic-result'};},poll:async()=>{calls.poll++;return{status:'succeeded'};},reconcile:async()=>{calls.reconcile++;return null;},
  download:async(_id,destination)=>{calls.download++;await copyFile(source,destination);}};
 const providers=new Map([['ark',provider]]),services=createServices(store,providers);
 let worker:ReturnType<typeof startWorker>|undefined,visible='',companion='',edited!:Buffer;
 try{
  const project=row(await services.call('project.create',{name:'Video companion conflict'}));
  const shot=row(await services.call('shot.create',{projectId:project.id,title:'Synthetic',prompt:'Blue rectangle',duration:4}));
  const request={shotId:shot.id,expectedRevision:shot.revision,providerId:'ark',requestId:randomUUID()};
  const accepted=row(await services.call('generation.submit',request)),jobId=String(accepted.id);
  setProjectOutputPublicationTestHooks(store,{fault(point,proof,workingFile){
   if(point==='after_target_identity')nativeAppleDoubleFixture(workingFile!,'before install');
   if(point==='after_visible_create'){
    visible=path.join(volume.mount,proof.relativePath);
    companion=nativeAppleDoubleFixture(visible,'external write on video');
    edited=readFileSync(companion);
   }
  }});
  worker=startWorker(store,services,providers);await worker.tick();await worker.tick();
  const failed=row(await services.call('job.get',{jobId}));
  assert.equal(failed.status,'failed');
  assert.equal(failed.phase,'output_publication_failed');
  assert.deepEqual(failed.error,{code:'OUTPUT_COMPANION_CONFLICT',message:'保存位置已有同名文件的附加信息，已保留现有文件。',retryable:false});
  assert.deepEqual(await services.call('job.reconcile',{jobId}),failed);
  assert.equal(row(await services.call('generation.submit',request)).id,jobId);
  assert.deepEqual(calls,{submit:1,poll:1,download:1,reconcile:0});
  assert.deepEqual(readFileSync(visible),payload);
  assert.deepEqual(readFileSync(companion),edited);
  assert.equal(store.list('assets').length,0);assert.equal(store.list('versions').length,0);
 }finally{await worker?.stop();await services.drain();store.close();}
});

for (const format of ['APFS', 'exFAT', 'FAT32'] as const) {
 test(`unknown mount table on ${format} retains accepted media and completes its original publications`, {timeout: 120_000}, async t => {
  const volume = await projectWriteVolumeFixture(t, format);
  if (!volume) return;
  const projectDir = path.join(volume.mount, 'media-project'), source = await sourceFile(volume.root, 4);
  await mkdir(projectDir);
  const projectFile = path.join(projectDir, 'Film.mioon');
  const projectId = createProjectFile(projectFile, {targetFormat: FORMAT4_PROJECT_SCHEMA_VERSION});
  const video = await readFile(source), image = await renderMockImagePng();
  const metadata = {...await validatePng(image), isMock: false, providerRequestId: 'synthetic-image-result', usage: null};
  const opened = (initializing = false) => openServerTestStore({projectFile, ...(initializing ? {format4: {}} : {}), locate: () => ({
   localDir: path.join(volume.root, 'local'), cacheDir: path.join(volume.root, 'cache'),
   tempDir: path.join(volume.root, 'scratch'),
  })}, path.join(volume.root, 'app'));
  let interruptedProbes = 0;
  const mountRead = format === 'APFS' ? mockProjectMountRead(t, (_timeout, signal) => new Promise((_, reject) => {
   assert.ok(signal);
   signal.addEventListener('abort', () => {interruptedProbes++; reject(signal.reason);}, {once: true});
  }), {hideStartupType: true}) : failProjectMountRead(t);
  const calls = {submit: 0, poll: 0, download: 0, image: 0};
  const provider: Provider = {
   id: 'ark',
   capabilities: {models: ['fixture'], inputModes: ['text'], aspectRatios: ['9:16'], durations: [4], configured: true, enabled: true, mock: false},
   submit: async () => {calls.submit++; return {providerJobId: 'synthetic-video-result'};},
   poll: async () => {calls.poll++; return {status: 'succeeded'};},
   reconcile: async () => null,
   download: async (_id, destination) => {calls.download++; await copyFile(source, destination);},
  };
  const providers = new Map([['ark', provider]]);
  const settings = await createImageSettings({
   persistence: {load: () => null, save: () => {}},
   secretCodec: {
    encrypt: value => Buffer.from(value).toString('base64'),
    decrypt: value => Buffer.from(value, 'base64').toString('utf8'),
   },
   storage: {persistentAvailable: true, reasonCode: null},
  });
  const setting = await settings.put({
   expectedRevision: 0, configuration: {...DEFAULT_IMAGE_CONFIGURATION, enabled: true},
   secret: {action: 'replace', storage: 'persistent', value: 'synthetic-fixture'},
  });
  let store = opened(true), worker: ReturnType<typeof startWorker> | undefined;
  try {
   ensureProjectRow(store, {name: 'Unknown media volume', timelinePresetId: 'portrait_1080'});
   const conversion = prepareTrustedFormat5Conversion(store);
   store.tx(() => applyFormat5ConversionInside(store, conversion));
  } catch (error) {
   store.close();
   await settings.close();
   throw error;
  }
  const assembly = (availableVideo: ReadonlyMap<string, Provider>) => createServices(store, availableVideo, {
   env: {}, imageOptions: {settings, liveGateway: {generate: async (_input, options) => {
    calls.image++;
    assert.equal(calls.image, 1);
    assert.ok(typeof options?.beforeDispatch === 'function');
    options.beforeDispatch();
    return {bytes: image, metadata};
   }}},
  });
  let services = assembly(providers);
  const readImage = async (taskId: string) => imageTaskResponseSchema.parse(await services.call('image.task.get', {projectId, taskId}));
  const waitImage = async (taskId: string, expected: string) => {
   const end = Date.now() + 20_000;
   while (Date.now() < end) {
    const task = await readImage(taskId);
    if (task.state === expected) return task;
    if (['succeeded', 'failed', 'local_result_error', 'outcome_unknown'].includes(task.state)) {
     assert.equal(task.state, expected, task.errorCode ?? 'unexpected image state');
    }
    await delay(10);
   }
   assert.fail(`timed out waiting for image ${expected}`);
  };
  const assertPublication = async (assetId: string, kind: 'assets' | 'generated', owner: Pick<ProjectOutputOwner, 'kind' | 'id'>, bytes: Buffer) => {
   const asset = row(store.get('assets', assetId)), proof = row(asset.publication);
   assert.ok(isPublishedProjectOutput(asset, {projectId, assetId, owner, targetKind: kind}));
   const raw = await readFile(path.join(store.tempDir, 'publications', `${proof.publicationId}.json`), 'utf8');
   const receipt = legacyProjectOutputPublicationReceiptSchema.parse(JSON.parse(raw));
   const extras = projectOutputRecoverySidecarSchema.parse(JSON.parse(await readFile(
    path.join(store.tempDir, 'publication-recovery-v1', `${proof.publicationId}.json`), 'utf8',
   )));
   const digest = createHash('sha256').update(raw).digest('hex');
   assert.equal(extras.records.find(value => value.digest === digest)?.privateCopy, true);
   assert.equal(receipt.phase, 'registered');
   assert.deepEqual(await readFile(path.join(projectDir, receipt.proof.relativePath)), bytes);
   assert.deepEqual(await readdir(path.join(projectDir, '.mioon-export-staging')), []);
  };
  try {
   const upload = {projectId, name: 'Import.png', mimeType: 'image/png', dataBase64: image.toString('base64'), requestId: randomUUID()};
   const imported = row(await services.call('asset.import', upload));
   const importedId = String(imported.id);
   await assertPublication(importedId, 'assets', {kind: 'import', id: importedId}, image);
   assert.ok(mountRead.calls > 0, 'the real mount lookup failed');

   const editShot = async (operation: Record<string, unknown>) => {
    const preview = row(await services.call('sequence.preview', {projectId, requestId: randomUUID(),
     intents: [{side: 'board', operation}]}));
    assert.ok(preview.envelope, JSON.stringify(preview));
    const committed = row(await services.call('sequence.commit', {projectId, envelope: preview.envelope, expectedPlanDigest: preview.planDigest}));
    assert.equal(committed.status, 'applied', JSON.stringify(committed));
   };
   const shotId = randomUUID();
   await editShot({kind: 'board.shot.append', nodeId: shotId, name: 'Accepted result'});
   const shot = row(store.get('shots', shotId));
   await editShot({kind: 'board.shot.update', shotId, expectedRevision: shot.revision,
    patch: {prompt: 'Synthetic blue rectangle', aspectRatio: '9:16', duration: 4}});
   // The legacy synthetic provider lacks a settings binding to materialize the empty reference list.
   const generationShot = row(store.get('shots', shotId));
   store.put('shots', {...generationShot, referenceAssetIds: [], referenceBindings: []});
   const submission = {shotId, expectedRevision: generationShot.revision, providerId: 'ark', requestId: randomUUID()};
   const job = row(await services.call('generation.submit', submission)), jobId = String(job.id);
   const generation = {projectId, name: 'Accepted image', providerId: 'openai', model: IMAGE_MODELS.openai,
    prompt: 'Synthetic private result', options: {...IMAGE_FIXED_OPTIONS}, requestId: randomUUID()};
   const review = imageReviewResponseSchema.parse(await services.call('image.review.prepare', {input: generation, settingsRevision: setting.revision}));
   const approval = {projectId, reviewId: review.id, expectedRevision: review.revision};
   const stop = new Error('Interrupt publication after retaining the accepted provider result');
   const stopped: string[] = [];
   const clear = setProjectOutputPublicationTestHooks(store, {fault(point, proof) {
    if (point !== 'after_intent' || proof.targetKind !== 'generated') return;
    stopped.push(proof.owner.kind);
    throw stop;
   }});
   let imageAck: ReturnType<typeof imageTaskResponseSchema.parse>;
   let pendingImage: ReturnType<typeof imageTaskResponseSchema.parse>;
   let imageResult: ReturnType<typeof imageReceiptSchema.parse>;
   let videoResult: ReturnType<typeof outputArtifactSchema.parse>;
   try {
    worker = startWorker(store, services, providers);
    await worker.tick();
    await worker.tick();
    await worker.stop();
    worker = undefined;
    const pendingVideo = row(await services.call('job.get', {jobId}));
    assert.equal(pendingVideo.status, 'downloading');
    assert.equal(row(pendingVideo.error).message, stop.message);
    videoResult = outputArtifactSchema.parse(JSON.parse(await readFile(path.join(store.tempDir, 'job-results', jobId, 'complete.json'), 'utf8')));

    imageAck = imageTaskResponseSchema.parse(await services.imageApproval(approval));
    pendingImage = await waitImage(imageAck.id, 'local_result_error');
    const stage = path.join(store.tempDir, 'image-staging');
    imageResult = imageReceiptSchema.parse(JSON.parse(await readFile(path.join(stage, `${imageAck.id}.json`), 'utf8')));
    assert.deepEqual(await readFile(path.join(stage, `${imageAck.id}.png`)), image);
    assert.equal(pendingImage.dispatched, true);
    assert.equal(store.list('versions', projectId).length, 0);
    assert.equal(store.list('assets', projectId).length, 1);
    assert.deepEqual(stopped, ['generation', 'image']);
    assert.equal(mountRead.calls, 1, 'the project shares the unresolved or failed probe');
    assert.equal(interruptedProbes, 0);
    assert.deepEqual(calls, {submit: 1, poll: 1, download: 1, image: 1});
   } finally {clear();}

   services.saveJob(store.get('jobs', jobId) as JobRecord, {nextPollAt: 0});
   await services.drain();
   store.close();
   assert.equal(interruptedProbes, format === 'APFS' ? 1 : 0);
   store = opened();
   services = assembly(new Map());
   worker = startWorker(store, services, new Map());
   await worker.tick();
   await worker.stop();
   worker = undefined;
   const completed = row(await services.call('job.get', {jobId}));
   assert.equal(completed.status, 'succeeded', JSON.stringify(completed.error));
   assert.equal(completed.versionId, videoResult.versionId);
   assert.equal(row(store.get('versions', String(videoResult.versionId))).assetId, videoResult.assetId);
   await assertPublication(videoResult.assetId, 'generated', {kind: 'generation', id: jobId}, video);

   assert.deepEqual(await readImage(imageAck.id), pendingImage);
   const recover = {projectId, taskId: imageAck.id, expectedRevision: pendingImage.revision, requestId: randomUUID()};
   const recoverAck = await services.call('image.task.recoverResult', recover);
   const savedImage = await waitImage(imageAck.id, 'succeeded');
   assert.equal(savedImage.versionId, imageResult.versionId);
   await assertPublication(imageResult.assetId, 'generated', {kind: 'image', id: imageAck.id}, image);
   assert.deepEqual(await services.call('image.task.recoverResult', recover), recoverAck);
   assert.deepEqual(await services.imageApproval(approval), imageAck);
   assert.equal(row(await services.call('generation.submit', submission)).id, jobId);
   assert.equal(row(await services.call('asset.import', upload)).id, imported.id);
   // A fresh import shares the reopened host's probe, even while the old
   // store's retry window remains.
   await services.call('asset.import', {...upload, name: 'After reopen.png', requestId: randomUUID()});
   assert.equal(mountRead.calls, 2);
   assert.deepEqual(calls, {submit: 1, poll: 1, download: 1, image: 1});
  } finally {await worker?.stop(); await services.drain(); store.close(); await settings.close();}
 });
}

test('completed generation artifact over 64 MiB resumes after restart, rejects corrupt manifest and registers its exact IDs once',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'mioon-generation-artifact-')),source=await sourceFile(root);let store=openStore(root),worker:ReturnType<typeof startWorker>|undefined;
 const calls={submit:0,poll:0,download:0};
 const provider:Provider={id:'ark',capabilities:{models:['fixture'],inputModes:['text'],aspectRatios:['9:16'],durations:[4],configured:true,enabled:true,mock:false},
  submit:async()=>{calls.submit++;return{providerJobId:'existing-completed-provider-job'};},poll:async()=>{calls.poll++;return{status:'succeeded'};},reconcile:async()=>null,
  download:async(_id,destination)=>{calls.download++;await copyFile(source,destination);padOutput(destination);}};
 const providers=new Map([['ark',provider]]);let services=createServices(store,providers);
 t.after(async()=>{await worker?.stop();await services.drain();store.close();await rm(root,{recursive:true,force:true});});
 const project=row(await services.call('project.create',{name:'Generation artifact'})),projectId=String(project.id),shot=row(await services.call('shot.create',{projectId,title:'Frozen output',prompt:'A blue rectangle',duration:4}));
 const submission={shotId:shot.id,expectedRevision:shot.revision,providerId:'ark',requestId:randomUUID()};
 const job=row(await services.call('generation.submit',submission,{outputLocale:'en'})),jobId=String(job.id),controller=new AbortController();
 assert.deepEqual(await services.call('generation.submit',submission,{outputLocale:'ja'}),job);
 const unreceipted=path.join(root,'media',`result-${jobId}.mp4`);await copyFile(source,unreceipted);const unreceiptedBytes=await readFile(unreceipted);
 const off=setProjectOutputPublicationTestHooks(store,{fault:point=>{if(point==='after_final')controller.abort();}});
 worker=startWorker(store,services,providers,{signal:controller.signal});await worker.tick();await worker.tick();await worker.stop();worker=undefined;off();
 const interrupted=row(store.get('jobs',jobId));
 assert.equal(interrupted.status,'downloading',JSON.stringify(interrupted.error));
 assert.equal(interrupted.error,null,JSON.stringify(interrupted.error));
 assert.deepEqual(calls,{submit:1,poll:1,download:1},'an existing result-like file without a complete artifact never substitutes for the provider download');assert.equal(store.list('versions').length,0);assert.deepEqual(await readFile(unreceipted),unreceiptedBytes);
 const manifestFile=path.join(store.tempDir,'job-results',jobId,'complete.json'),raw=await readFile(manifestFile,'utf8'),artifact=outputArtifactSchema.parse(JSON.parse(raw)),files=await readdir(path.join(root,'生成'));assert.equal(files.length,1);
 assert.equal(artifact.info.sizeBytes,largeOutputBytes);
 await services.drain();store.close();store=openStore(root);services=createServices(store,new Map());
 writePrivateFileAtomic(manifestFile,JSON.stringify({...artifact,sourceIdentity:'f'.repeat(64)}),{root:store.tempDir,maxBytes:32768});
 let children=0;const stopObserving=onMediaProcess(event=>{if(event.type==='started')children++;});
 worker=startWorker(store,services,new Map());await worker.tick();await worker.stop();worker=undefined;
 assert.equal(row(store.get('jobs',jobId)).status,'downloading');assert.equal(row(row(store.get('jobs',jobId)).error).code,'INVALID_OUTPUT_ARTIFACT');assert.deepEqual(calls,{submit:1,poll:1,download:1});assert.equal(children,0);
 writePrivateFileAtomic(manifestFile,raw,{root:store.tempDir,maxBytes:32768});services.saveJob(store.get('jobs',jobId) as JobRecord,{nextPollAt:0});
 worker=startWorker(store,services,new Map());await worker.tick();await worker.stop();worker=undefined;stopObserving();
 const completed=row(store.get('jobs',jobId)),asset=row(store.get('assets',artifact.assetId)),version=row(store.get('versions',String(artifact.versionId)));
 assert.equal(asset.name,'Frozen output · Generated video.mp4');
 assert.equal(completed.status,'succeeded');assert.equal(completed.versionId,artifact.versionId);assert.equal(version.assetId,artifact.assetId);assert.equal(store.list('versions').length,1);assert.deepEqual(calls,{submit:1,poll:1,download:1});assert.equal(children,0,'recovery does not probe, decode, render or contact an adapter');assert.deepEqual(await readdir(path.join(root,'生成')),files);
 assert.ok(isPublishedProjectOutput(asset,{projectId,assetId:artifact.assetId,owner:artifact.owner,targetKind:'generated'}));
 const generatedFile=path.join(root,'生成',files[0]);
 assert.equal(asset.sizeBytes,largeOutputBytes);
 assert.equal(statSync(generatedFile).size,largeOutputBytes);
 assert.equal(await fileHash(generatedFile),artifact.info.sha256);
 assert.deepEqual(await readFile(unreceipted),unreceiptedBytes,'unreceipted project files are never deleted or adopted');
 await services.drain();store.close();store=openStore(root);services=createServices(store,new Map());
 assert.equal(row(await services.call('job.get',{jobId})).versionId,artifact.versionId);
 assert.ok(isPublishedProjectOutput(store.get('assets',artifact.assetId),{projectId,assetId:artifact.assetId,owner:artifact.owner,targetKind:'generated'}));
});

for(const float of [false,true])test(`completed ${float?'float-checked export artifact':'ordinary export artifact over 64 MiB'} resumes without a second render and keeps its original asset ID`,async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'mioon-export-artifact-')),source=await sourceFile(root);let store=openStore(root),services=createServices(store,new Map(),{exportOptions:{inspect:async()=>({status:'available',code:'EXPORT_CAPABILITY_AVAILABLE'})}}),worker:ReturnType<typeof startWorker>|undefined;
 t.after(async()=>{await worker?.stop();await services.drain();store.close();await rm(root,{recursive:true,force:true});});
 const project=row(await services.call('project.create',{name:'Export artifact'})),projectId=String(project.id),asset=row(await services.call('asset.import',{projectId,name:'source.mp4',mimeType:'video/mp4',dataBase64:(await readFile(source)).toString('base64')}));
 let timeline=row(await services.call('timeline.get',{projectId}));const track=row((timeline.tracks as unknown[])[0]);timeline=row(await services.call('timeline.clip.add',{projectId,expectedRevision:timeline.revision,requestId:randomUUID(),assetId:asset.id,trackId:track.id,startFrame:0,durationFrames:6}));
 const input={projectId,expectedRevision:timeline.revision,requestId:randomUUID(),purpose:'export',...(float?{exportSettings:{profileId:'mp4_h264_float_checked_v2',resolution:'short_360',rateControl:{mode:'crf',quality:'standard'}}}:{})},accepted=row(await services.call('timeline.render',input,{outputLocale:float?'ja':'zh-Hant'})),exportId=String(accepted.id),controller=new AbortController();
 assert.deepEqual(await services.call('timeline.render',input,{outputLocale:'en'}),accepted);
 const originalReceipt=store.db.prepare('SELECT response FROM timeline_requests WHERE requestId=?').get(input.requestId),off=setProjectOutputPublicationTestHooks(store,{fault:point=>{if(point==='after_final')controller.abort();}});
 let padded=false,paddingError:unknown;
 const stopPadding=float?undefined:onMediaProcess(event=>{
  if(padded||paddingError||event.type!=='exited'||event.kind!=='ffmpeg')return;
  try {
   const directory=path.join(store.tempDir,'export-staging',exportId);
   const stage=readdirSync(directory).find(file=>/^stage-[a-f0-9-]+\.mp4$/u.test(file));
   if(!stage)return;
   const file=path.join(directory,stage);
   if(statSync(file).size===0)return;
   padOutput(file);
   padded=true;
  } catch(error) {paddingError=error;}
 });
 try {
  worker=startWorker(store,services,new Map(),{signal:controller.signal});await worker.tick();await worker.stop();worker=undefined;
 } finally {stopPadding?.();off();}
 if(!float){if(paddingError)throw paddingError;assert.ok(padded);}
 const interrupted=row(store.get('exports',exportId));
 assert.equal(interrupted.status,'queued',JSON.stringify(interrupted.error));
 const artifact=outputArtifactSchema.parse(JSON.parse(await readFile(path.join(store.tempDir,'export-staging',exportId,'complete.json'),'utf8')));
 assert.deepEqual(await readdir(path.join(root,'导出')),[]);
 assert.deepEqual(await readdir(path.join(root,'.mioon-export-staging')),[]);
 if(!float)assert.equal(artifact.info.sizeBytes,largeOutputBytes);
 await services.drain();store.close();store=openStore(root);services=createServices(store,new Map(),{exportOptions:{inspect:async()=>{assert.fail('completed artifact does not re-run export capability/render admission');}}});
 let children=0;const stopObserving=onMediaProcess(event=>{if(event.type==='started')children++;});
 worker=startWorker(store,services,new Map());await worker.tick();await worker.stop();worker=undefined;stopObserving();
 const completed=row(store.get('exports',exportId));assert.equal(completed.status,'succeeded',JSON.stringify(completed.error));assert.equal(completed.assetId,artifact.assetId);assert.equal(children,0);assert.deepEqual(await readdir(path.join(root,'导出')),['Export artifact.mp4']);assert.deepEqual(store.db.prepare('SELECT response FROM timeline_requests WHERE requestId=?').get(input.requestId),originalReceipt);
 if(float)assert.ok(isTimelineExportAudioOutcome(completed,{assetSha256:artifact.info.sha256}));
 const output=row(await services.call('export.output.get',{projectId,exportId}));assert.equal(output.assetId,artifact.assetId);
 const firstFile=path.join(root,'导出','Export artifact.mp4');
 assert.equal(output.fileLocation,firstFile);
 assert.equal(row(store.get('assets',artifact.assetId)).name,float?'タイムライン書き出し · 9x16.mp4':'多軌時間軸-匯出-9x16.mp4');
 if(!float){
  assert.equal(output.sizeBytes,largeOutputBytes);
  assert.equal(statSync(firstFile).size,largeOutputBytes);
  assert.equal(await fileHash(firstFile),artifact.info.sha256);
  const next=row(await services.call('timeline.render',{...input,requestId:randomUUID()},{outputLocale:'zh-Hant'}));
  worker=startWorker(store,services,new Map());await worker.tick();await worker.stop();worker=undefined;
  const second=row(store.get('exports',String(next.id)));
  assert.equal(second.status,'succeeded');
  assert.equal(row(await services.call('export.output.get',{projectId,exportId:next.id})).fileLocation,path.join(root,'导出','Export artifact 2.mp4'));
  assert.equal(await fileHash(firstFile),artifact.info.sha256);
  assert.deepEqual((await readdir(path.join(root,'导出'))).sort(),['Export artifact 2.mp4','Export artifact.mp4']);
  assert.equal(row(store.get('assets',String(second.assetId))).name,'多軌時間軸-匯出-9x16 (2).mp4');
  assert.equal(row(store.get('assets',artifact.assetId)).name,'多軌時間軸-匯出-9x16.mp4');
  await services.drain();store.close();store=openStore(root);services=createServices(store,new Map());
  assert.deepEqual(await services.call('export.output.get',{projectId,exportId}),output);
 }
});

for (const format of ['APFS', 'exFAT', 'FAT32'] as const) test(`output name exhaustion on ${format} cleans sealed renders and preserves occupied files`, {
  timeout: 120_000,
}, async t => {
  const volume = await projectWriteVolumeFixture(t, format);
  if (!volume) return;
  const source = await sourceFile(volume.root);
  for (const purpose of ['export', 'preview'] as const) await t.test(purpose, async sub => {
    const projectDir = path.join(volume.mount, purpose), root = path.join(volume.root, 'data-' + purpose);
    await mkdir(projectDir);
    const projectFile = path.join(projectDir, 'movie.mioon'), projectId = createProjectFile(projectFile);
    const options = {projectFile, locate: () => ({
      localDir: path.join(root, 'local'), cacheDir: path.join(root, 'cache'), tempDir: path.join(root, 'tmp'),
    })};
    const open = () => openServerTestStore(options, path.join(root, 'app'));
    const providers = new Map<string, Provider>();
    const before = open(), initial = createServices(before, providers);
    let input!: {projectId: string; expectedRevision: unknown; requestId: string; purpose: typeof purpose};
    let accepted!: Record<string, unknown>;
    try {
      ensureProjectRow(before, {name: 'Publication collision'});
      const imported = row(await initial.call('asset.import', {
        projectId, name: 'source.mp4', mimeType: 'video/mp4', dataBase64: (await readFile(source)).toString('base64'),
      }));
      const timeline = row(await initial.call('timeline.get', {projectId}));
      const edited = row(await initial.call('timeline.clip.add', {
        projectId, expectedRevision: timeline.revision, requestId: randomUUID(),
        assetId: imported.id, trackId: row((timeline.tracks as unknown[])[0]).id, startFrame: 0, durationFrames: 6,
      }));
      input = {projectId, expectedRevision: edited.revision, requestId: randomUUID(), purpose};
      accepted = row(await initial.call('timeline.render', input));
    } finally {await initial.drain(); before.close();}
    const stopped = spawnSync(process.execPath, [fileURLToPath(new URL('./fixtures/export-publication-crash-worker.ts', import.meta.url)),
      JSON.stringify({root, projectFile})], {env: testEnv(), encoding: 'utf8', timeout: 45_000});
    assert.equal(stopped.error, undefined);
    assert.equal(stopped.signal, 'SIGKILL', stopped.stderr);

    const exportId = String(accepted.id), temp = options.locate().tempDir;
    const artifactPath = path.join(temp, 'export-staging', exportId, 'complete.json');
    const artifact = outputArtifactSchema.parse(JSON.parse(await readFile(artifactPath, 'utf8')));
    const receiptPath = path.join(temp, 'publications', artifact.publicationId + '.json');
    const receipt = legacyProjectOutputPublicationReceiptSchema.parse(JSON.parse(await readFile(receiptPath, 'utf8')));
    const stage = path.join(temp, artifact.stageRelativePath), firstFile = path.join(projectDir, receipt.proof.relativePath);
    const replaced = await readFile(firstFile);
    assert.deepEqual(await readFile(stage), replaced);
    replaced[replaced.length - 1] = replaced[replaced.length - 1]! ^ 0xff;
    await writeFile(firstFile, replaced, {flag: 'r+'});
    const occupied = new Map<string, {bytes: Buffer; ino: bigint}>();
    const companions = new Map<string, {bytes: Buffer; ino: bigint}>();
    const rememberOccupant = (file: string, bytes: Buffer) => {
      occupied.set(file, {bytes, ino: statSync(file, {bigint: true}).ino});
      const companion = path.join(path.dirname(file), '._' + path.basename(file));
      if (existsSync(companion)) companions.set(companion, {bytes: readFileSync(companion), ino: statSync(companion, {bigint: true}).ino});
    };
    rememberOccupant(firstFile, replaced);
    const store = open(), services = createServices(store, providers);
    let failed!: Record<string, unknown>;
    let childStarts = 0;
    const stopObserving = onMediaProcess(event => {if (event.type === 'started') childStarts++;});
    const clear = setProjectOutputPublicationTestHooks(store, {fault(point, proof) {
      if (point !== 'after_final') return;
      const output = path.join(projectDir, proof.relativePath), bytes = Buffer.from('occupied ' + occupied.size);
      const fd = openSync(output, 'wx');
      try {writeSync(fd, bytes);} finally {closeSync(fd);}
      rememberOccupant(output, bytes);
    }});
    const worker = startWorker(store, services, providers);
    try {
      await worker.tick();
      failed = row(await services.call('export.get', {exportId}));
      assert.equal(failed.status, 'failed', JSON.stringify(failed.error));
      assert.equal(failed.assetId, null);
      assert.equal(failed.url, null);
      assert.deepEqual(failed.error, {
        code: 'EXPORT_OUTPUT_NAME_EXHAUSTED', message: '多次尝试保存时文件名都被占用。', retryable: false,
      });
      assert.ok(isTimelineRenderRecord(failed, input));
      assert.equal(existsSync(stage), false);
      assert.equal(existsSync(artifactPath), false);
      assert.equal(childStarts, 0);
      assert.equal(occupied.size, 16);
      assert.equal(legacyProjectOutputPublicationReceiptSchema.parse(JSON.parse(await readFile(receiptPath, 'utf8'))).attempt, 16);
      assert.equal(store.list('assets', projectId).length, 1);
      assert.deepEqual(await services.call('timeline.render', input), accepted);
      await worker.tick();
      assert.deepEqual(await services.call('export.get', {exportId}), failed);
    } finally {clear();stopObserving();await worker.stop();await services.drain();store.close();}
    for (const [output, saved] of [...occupied, ...companions]) {
      assert.deepEqual(await readFile(output), saved.bytes);
      assert.equal(statSync(output, {bigint: true}).ino, saved.ino);
    }

    if (format === 'exFAT' && purpose === 'export') {
      for (const tag of ['v0.5.0', 'v0.5.1'] as const) await sub.test(tag + ' reads the terminal export', async () => {
        const releaseRoot = path.join(volume.root, tag);
        await mkdir(releaseRoot);
        const release = prepareDowngradeRelease(releaseRoot, tag);
        const {openServerTestStore: openOlder} = await release.load('packages/business/src/project-file/test-store.ts') as
          {openServerTestStore: typeof openServerTestStore};
        const {createServices: createOlderServices} = await release.load('packages/business/src/services.ts') as
          typeof import('../packages/business/src/services.ts');
        const {isTimelineRenderRecord: acceptsRecord} = await release.load('packages/contracts/src/timeline-acknowledgement.ts') as
          typeof import('../packages/contracts/src/timeline-acknowledgement.ts');
        const {projectOutputPublicationReceiptSchema: previousReceipt} = await release.load('packages/contracts/src/project-output-publication.ts') as
          typeof import('../packages/contracts/src/project-output-publication.ts');
        const old = openOlder(options, path.join(root, 'app'));
        let reader: ReturnType<typeof createOlderServices> | undefined;
        try {
          reader = createOlderServices(old, providers);
          assert.ok(acceptsRecord(failed, input));
          assert.deepEqual(await reader.call('export.get', {exportId}), failed);
          assert.doesNotThrow(() => previousReceipt.parse(JSON.parse(readFileSync(receiptPath, 'utf8'))));
        } finally {try {await reader?.drain();} finally {old.close();}}
      });
      const reopened = open(), reader = createServices(reopened, providers);
      try {
        assert.deepEqual(await reader.call('export.get', {exportId}), failed);
        assert.deepEqual(await reader.call('timeline.render', input), accepted);
      } finally {await reader.drain();reopened.close();}
    }
  });
});
