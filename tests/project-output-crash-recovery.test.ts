import {testEnv} from './helpers/test-env.ts';
import test,{type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {closeSync,existsSync,fsyncSync,linkSync,mkdirSync,mkdtempSync,openSync,readFileSync,readdirSync,realpathSync,rmSync,statSync,unlinkSync,writeFileSync,writeSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createProjectFile,openProjectStore} from '../packages/business/src/project-file/index.ts';
import {registerProjectMediaStore} from '../packages/business/src/project-media-storage.ts';
import {ensurePrivateDirectory} from '../packages/contracts/src/private-storage.ts';
import {PROJECT_OUTPUT_FOLDERS,projectOutputRecoverySidecarSchema} from '../packages/contracts/src/project-output-publication.ts';
import {publishProjectOutput,assertPublishedProjectOutput,markProjectOutputRegistered,setProjectOutputPublicationTestHooks,reconcileInterruptedExportPublication,discardUnregisteredFatOutput,readPublishedProjectOutput,needsProjectOutputPreparationReplay} from '../packages/business/src/project-output-publication.ts';
import type {ProjectOutputInput,PublishedProjectOutput} from '../packages/business/src/project-output-publication.ts';
import {png,pngChunk} from './helpers/timeline-image-fixtures.ts';
import {mp4HeaderFixture} from './helpers/media-reference-fixtures.ts';
import {appleDoubleFixture,rewriteAppleDoubleFixture} from './helpers/apple-double-fixture.ts';
import {failProjectMountRead,mountProjectVolumeFixture,projectWriteVolumeFixture} from './helpers/project-volume-fixture.ts';
import {outputFileIdentity} from '../packages/business/src/project-output-owner.ts';

const cases: {point: string; forceCopy: boolean; atomicExport?: true; unknownMount?: true; unknownAfterCrash?: true; legacyLink?: true}[]=[
 {point:'after_intent',forceCopy:false},{point:'after_final',forceCopy:false},
 {point:'after_target_create',forceCopy:true},{point:'after_target_identity',forceCopy:true},{point:'after_copy_chunk',forceCopy:true},
 {point:'after_database_commit',forceCopy:false},{point:'after_registered',forceCopy:false},
 {point:'after_copy_chunk',forceCopy:false,atomicExport:true},{point:'after_final',forceCopy:false,atomicExport:true},
 {point:'after_install',forceCopy:false,atomicExport:true},
 {point:'after_install',forceCopy:false,unknownMount:true},
 {point:'after_intent',forceCopy:false,unknownMount:true},
 {point:'after_intent',forceCopy:false,unknownAfterCrash:true},
 {point:'after_ordinary_choice',forceCopy:false,unknownAfterCrash:true},
 {point:'after_intent',forceCopy:false,unknownAfterCrash:true,legacyLink:true},
];
for(const scenario of cases)test(`SIGKILL ${scenario.point} ${scenario.atomicExport?'during an atomic export ':scenario.unknownMount?'with an unknown mount table on APFS ':scenario.legacyLink?'after a legacy APFS upload link ':scenario.unknownAfterCrash?'then an unknown mount table on APFS ':''}preserves project files and locally registers its exact output once`,{
 skip: (scenario.unknownMount || scenario.unknownAfterCrash) && process.platform!=='darwin' ? 'Requires an APFS host and a macOS mount-table failure' : false,
},async t=>{
 const root=mkdtempSync(path.join(realpathSync(tmpdir()),'mioon-output-crash-'));let dispose=()=>{};t.after(()=>{try{dispose();}finally{rmSync(root,{recursive:true,force:true});}});
 const projectDir=path.join(root,'project');mkdirSync(projectDir,{mode:0o755});const projectFile=path.join(projectDir,'movie.mioon'),projectId=createProjectFile(projectFile);
 const locate=()=>({localDir:path.join(root,'local'),cacheDir:path.join(root,'cache'),tempDir:path.join(root,'tmp')});
 const initial=openProjectStore({projectFile,locate});initial.put('projects',{id:projectId,name:'Crash recovery'});initial.close();
 const stages=path.join(root,'tmp','artifacts');ensurePrivateDirectory(stages,{create:true});
 const bytes=png({extra:[pngChunk('tEXt',Buffer.from('comment\0'+'x'.repeat(150000)))]}),stageFile=path.join(stages,'complete.png');writeFileSync(stageFile,bytes,{mode:0o600});
 const targetKind = scenario.atomicExport ? 'exports' : scenario.forceCopy ? 'generated' : 'assets';
 const publication:ProjectOutputInput={owner:{kind:scenario.atomicExport?'export':scenario.forceCopy?'image':'import',id:randomUUID(),requestId:randomUUID(),inputHash:'a'.repeat(64)},assetId:randomUUID(),stageFile,targetKind,mimeType:'image/png',sha256:createHash('sha256').update(bytes).digest('hex'),sizeBytes:bytes.length};
 const child=spawnSync(process.execPath,[fileURLToPath(new URL('./fixtures/project-output-crash-worker.ts',import.meta.url)),JSON.stringify({root,projectFile,publication,...scenario})],{env: testEnv(), stdio:'pipe',encoding:'utf8',timeout:30000});
 assert.equal(child.error,undefined);assert.equal(child.status,null, child.stderr);assert.equal(child.signal,'SIGKILL');
 const targetDir=path.join(projectDir,PROJECT_OUTPUT_FOLDERS[targetKind]),prior=readdirSync(targetDir).map(name=>({file:path.join(targetDir,name),bytes:readFileSync(path.join(targetDir,name)),ino:statSync(path.join(targetDir,name),{bigint:true}).ino}));
 const candidateDir=path.join(projectDir,'.mioon-export-staging');
 if(scenario.unknownMount&&scenario.point==='after_install'){
  assert.equal(prior.length,1);
  assert.equal(statSync(prior[0]!.file).nlink,2);
  assert.equal(readdirSync(candidateDir).length,1);
 }
 if(scenario.atomicExport){
  assert.deepEqual(prior.map(file=>file.bytes),scenario.point==='after_install'?[bytes]:[]);
  assert.deepEqual(readFileSync(stageFile),bytes);
 }
 const store=openProjectStore({projectFile,locate}),release=registerProjectMediaStore(store);dispose=()=>{release();store.close();};
 const lateProbe=scenario.unknownAfterCrash?failProjectMountRead(t):undefined;
 if (scenario.point === 'after_intent' && (scenario.unknownMount || scenario.unknownAfterCrash)) {
  const directory = path.join(store.tempDir, 'publications');
  const [receipt] = readdirSync(directory).filter(name => !name.startsWith('key-'));
  assert.ok(receipt);
  const raw = readFileSync(path.join(directory, receipt));
  const payload = JSON.parse(raw.toString('utf8'));
  assert.equal(Object.hasOwn(payload, 'privateCopy'), false);
  const sidecar = path.join(store.tempDir, 'publication-recovery-v1', receipt);
  if (scenario.unknownMount) {
   const saved = projectOutputRecoverySidecarSchema.parse(JSON.parse(readFileSync(sidecar, 'utf8')));
   const digest = createHash('sha256').update(raw).digest('hex');
   assert.equal(saved.records.find(record => record.digest === digest)?.privateCopy, true);
  } else assert.equal(existsSync(sidecar), false);
  if (scenario.legacyLink) {
   rmSync(path.join(store.tempDir, 'publication-ordinary-v1'), {recursive: true});
   linkSync(stageFile, path.join(projectDir, payload.proof.relativePath));
  }
 }
 const reserved = scenario.point === 'after_ordinary_choice' ? (() => {
  const directory = path.join(store.tempDir, 'publications');
  const [key, ...others] = readdirSync(directory);
  assert.match(key!, /^key-/u);
  assert.deepEqual(others, [], 'the choice was durable before the receipt');
  return JSON.parse(readFileSync(path.join(directory, key!), 'utf8')).publicationId;
 })() : undefined;
 const committed=['after_database_commit','after_registered'].includes(scenario.point);assert.equal(store.list('assets',projectId).length,committed?1:0);
 const register=(output:PublishedProjectOutput):void=>{const {relativePath:_relative,...stored}=output;store.put('assets',{id:publication.assetId,projectId,name:'Crash output.png',mimeType:'image/png',width:64,height:64,...stored,provenance:scenario.atomicExport?'export':'generated',createdAt:'2026-11-03T00:00:00.000Z'});};
 if(scenario.atomicExport&&scenario.point==='after_install'){
  await reconcileInterruptedExportPublication(store,publication.owner,publication.assetId);
  const sourceChanged=Error('Frozen source changed while the project was closed');
  await assert.rejects(publishProjectOutput(store,publication,{beforeEffect(){throw sourceChanged;}},register),sourceChanged);
  assert.deepEqual(readdirSync(targetDir),[]);
  assert.deepEqual(readdirSync(path.join(projectDir,'.mioon-export-staging')),[]);
  assert.equal(store.list('assets',projectId).length,0);
 }
 setProjectOutputPublicationTestHooks(store,{forceCopy:scenario.forceCopy});
 const output=await publishProjectOutput(store,publication,{},scenario.atomicExport?register:undefined);
 if (reserved) assert.equal(output.publication.publicationId, reserved);
 if(scenario.atomicExport){
  if(existsSync(candidateDir))assert.deepEqual(readdirSync(candidateDir),[]);
  assert.deepEqual(readdirSync(targetDir),[path.basename(output.relativePath)]);
  if(prior.length)assert.equal(path.join(projectDir,output.relativePath),prior[0]!.file);
 }else{
  for(const old of prior){assert.deepEqual(readFileSync(old.file),old.bytes);assert.equal(statSync(old.file,{bigint:true}).ino,old.ino);}
  if(!committed)store.tx(()=>{assertPublishedProjectOutput(store,output.publication);register(output);});
 }
 if(scenario.unknownMount){
  assert.deepEqual(readdirSync(candidateDir),[]);
  assert.equal(statSync(path.join(projectDir,output.relativePath)).nlink,1);
 }
 if(lateProbe){
  if (!scenario.legacyLink) assert.equal(lateProbe.calls,0);
  assert.equal(existsSync(candidateDir),false);
  assert.equal(statSync(path.join(projectDir,output.relativePath)).nlink,2);
  const saved = path.join(store.tempDir, 'publications', output.publication.publicationId + '.json');
  assert.equal(JSON.parse(readFileSync(saved, 'utf8')).privateCopy, undefined);
 }
 assert.equal(store.list('assets',projectId).length,1);const asset=store.list('assets',projectId)[0];assert.ok(asset&&typeof asset==='object'&&'id' in asset);assert.equal(asset.id,publication.assetId);
 await markProjectOutputRegistered(store,output.publication);assert.equal(existsSync(stageFile),false);
 assert.deepEqual(readFileSync(path.join(projectDir,output.relativePath)),bytes);
 const names=readdirSync(targetDir);await publishProjectOutput(store,publication);assert.deepEqual(readdirSync(targetDir),names);assert.equal(store.list('assets',projectId).length,1);
});

for(const format of ['exFAT','FAT32'] as const)test(`SIGKILL during real ${format} media publication resumes the same request`,{timeout:120000},async t=>{
 const volume=await mountProjectVolumeFixture(t,format);
 if(!volume)return;
 for(const [targetKind, sidecar] of [['assets', 'current'], ['generated', 'current'], ['generated', 'missing'], ['generated', 'stale']] as const)
 await t.test(`${targetKind} with ${sidecar} proof`,async sub=>{
  const scenario = `${targetKind}-${sidecar}`;
  const root=path.join(volume.root,scenario),projectDir=path.join(volume.mount,scenario);
  mkdirSync(root,{mode:0o700});mkdirSync(projectDir,{mode:0o755});
  const projectFile=path.join(projectDir,'project.mioon'),projectId=createProjectFile(projectFile);
  const locate=()=>({localDir:path.join(root,'local'),cacheDir:path.join(root,'cache'),tempDir:path.join(root,'tmp')});
  const initial=openProjectStore({projectFile,locate});
  try{initial.put('projects',{id:projectId,name:'Crash recovery'});}finally{initial.close();}
  const stages=path.join(root,'tmp','artifacts');ensurePrivateDirectory(stages,{create:true});
  const payload=png({extra:[pngChunk('tEXt',Buffer.from('comment\0'+'x'.repeat(150000)))]});
  const stageFile=path.join(stages,'complete.png');writeFileSync(stageFile,payload,{mode:0o600});
  const publication:ProjectOutputInput={owner:{kind:targetKind==='assets'?'import':'image',id:randomUUID(),requestId:randomUUID(),inputHash:'a'.repeat(64)},
   assetId:randomUUID(),publicationId:randomUUID(),stageFile,targetKind,mimeType:'image/png',sha256:createHash('sha256').update(payload).digest('hex'),sizeBytes:payload.length};
  const targetDir=path.join(projectDir,PROJECT_OUTPUT_FOLDERS[targetKind]);mkdirSync(targetDir);
  const foreign=path.join(targetDir,'user.png');writeFileSync(foreign,payload,{flag:'wx'});
  const foreignIdentity=outputFileIdentity(statSync(foreign,{bigint:true}));
  const child=spawnSync(process.execPath,[fileURLToPath(new URL('./fixtures/project-output-crash-worker.ts',import.meta.url)),
   JSON.stringify({root,projectFile,publication,point:'after_copy_chunk',forceCopy:false})],{env:testEnv(),stdio:'pipe',timeout:30000});
  assert.equal(child.error,undefined);assert.equal(child.status,null);assert.equal(child.signal,'SIGKILL',child.stderr?.toString());
  const mediaNames=()=>readdirSync(targetDir).filter(name=>!name.startsWith('._')).sort();
  assert.deepEqual(mediaNames(),['user.png']);
  const candidateDir=path.join(projectDir,'.mioon-export-staging');
  const candidateEntries=readdirSync(candidateDir).sort();
  const [partial,...others]=candidateEntries.filter(name=>!name.startsWith('._'));
  assert.ok(partial);assert.deepEqual(others,[]);
  const written=readFileSync(path.join(candidateDir,partial));
  const partialIdentity=outputFileIdentity(statSync(path.join(candidateDir,partial),{bigint:true}));
  assert.ok(written.length>0&&written.length<payload.length);
  assert.deepEqual(written,payload.subarray(0,written.length));
  assert.deepEqual(readFileSync(stageFile),payload);
  const store=openProjectStore({projectFile,locate}),release=registerProjectMediaStore(store);
  sub.after(()=>{release();store.close();});
  const recovery = path.join(store.tempDir, 'publication-recovery-v1', publication.publicationId + '.json');
  if (sidecar === 'missing') unlinkSync(recovery);
  if (sidecar === 'stale') writeFileSync(recovery, JSON.stringify({version: 1, records: [{digest: 'f'.repeat(64), privateCopy: true}]}));
  assert.equal(store.list('assets',projectId).length,0);
  const output=await publishProjectOutput(store,publication);
  assert.equal(output.publication.assetId,publication.assetId);
  assert.equal(output.publication.publicationId,publication.publicationId);
  assert.equal(output.publication.owner.requestId,publication.owner.requestId);
  assert.deepEqual(readFileSync(path.join(projectDir,output.relativePath)),payload);
  const {relativePath:_relative,...stored}=output;
  store.tx(()=>{
   assertPublishedProjectOutput(store,output.publication);
   store.put('assets',{id:publication.assetId,projectId,name:'Crash output.png',mimeType:'image/png',width:64,height:64,...stored,
    provenance:targetKind==='assets'?'user-import':'generated',createdAt:'2026-11-03T00:00:00.000Z'});
  });
  await markProjectOutputRegistered(store,output.publication);
  assert.deepEqual(await publishProjectOutput(store,publication),output);
  assert.equal(store.list('assets',projectId).length,1);
  assert.deepEqual(readdirSync(candidateDir).sort(),sidecar === 'current' ? [] : candidateEntries);
  if (sidecar !== 'current') {
   assert.deepEqual(readFileSync(path.join(candidateDir,partial)),written);
   assert.deepEqual(outputFileIdentity(statSync(path.join(candidateDir,partial),{bigint:true})),partialIdentity);
  }
  assert.deepEqual(mediaNames(),[path.basename(output.relativePath),'user.png'].sort());
  assert.deepEqual(outputFileIdentity(statSync(foreign,{bigint:true})),foreignIdentity);
  assert.deepEqual(readFileSync(foreign),payload);
 });
});

const rewrites = [
 {name:'export', kind:'export', targetKind:'exports', displayName:'Delivery', mimeType:'video/mp4'},
 {name:'render preview', kind:'export', targetKind:'exports', mimeType:'video/mp4'},
 {name:'generated video', kind:'generation', targetKind:'generated', mimeType:'video/mp4'},
 {name:'generated image', kind:'image', targetKind:'generated', mimeType:'image/png'},
 {name:'copied import', kind:'import', targetKind:'assets', mimeType:'image/png'},
] as const;

async function verifyInterruptedRewrite(t: TestContext, scenario: typeof rewrites[number], root: string, projectDir: string, sharedStage = false) {
 mkdirSync(root,{mode:0o700});mkdirSync(projectDir,{mode:0o755});
 const projectFile=path.join(projectDir,'project.mioon'),projectId=createProjectFile(projectFile);
 const locate=()=>({localDir:path.join(root,'local'),cacheDir:path.join(root,'cache'),tempDir:path.join(root,'tmp')});
 const initial=openProjectStore({projectFile,locate});
 try{initial.put('projects',{id:projectId,name:'Crash recovery'});}finally{initial.close();}
 const stages=path.join(root,'tmp','artifacts');ensurePrivateDirectory(stages,{create:true});
 const atomicExport=scenario.targetKind==='exports';
 const bytes=scenario.mimeType==='video/mp4' ? Buffer.concat([mp4HeaderFixture('Crash recovery'),Buffer.alloc(150_000,0x31)])
  : png({extra:[pngChunk('tEXt',Buffer.from('comment\0'+'x'.repeat(150000)))]});
 const stageFile=path.join(stages,'complete.stage');writeFileSync(stageFile,bytes,{mode:0o600});
 const sha256=createHash('sha256').update(bytes).digest('hex');
 const publication:ProjectOutputInput={owner:{kind:scenario.kind,id:randomUUID(),requestId:randomUUID(),inputHash:sha256},
  assetId:randomUUID(),publicationId:randomUUID(),stageFile,targetKind:scenario.targetKind,mimeType:scenario.mimeType,sha256,sizeBytes:bytes.length,
  ...('displayName' in scenario ? {displayName:scenario.displayName} : {})};
 const child=spawnSync(process.execPath,[fileURLToPath(new URL('./fixtures/project-output-crash-worker.ts',import.meta.url)),
  JSON.stringify({root,projectFile,publication,point:atomicExport?'after_install':'before_database_commit',forceCopy:!sharedStage})],
 {env:testEnv(),stdio:'pipe',encoding:'utf8',timeout:30000});
 assert.equal(child.error,undefined);assert.equal(child.status,null,child.stderr);assert.equal(child.signal,'SIGKILL');
 const ledger=path.join(locate().tempDir,'publications'),primary=path.join(ledger,publication.publicationId+'.json');
 const saved=JSON.parse(readFileSync(primary,'utf8'));
 assert.equal(saved.phase,atomicExport?'copying':'prepared');
 const file=path.join(projectDir,saved.proof.relativePath);
 assert.deepEqual(readFileSync(file),bytes);
 assert.deepEqual(readFileSync(stageFile),bytes);
 const before=statSync(file,{bigint:true}),rewritten=Buffer.from(bytes);rewritten[0]=rewritten[0]!^0xff;
 const fd=openSync(file,'r+');
 try{assert.equal(writeSync(fd,rewritten,0,17,0),17);fsyncSync(fd);}finally{closeSync(fd);}
 const assertPreserved=()=>{
  const info=statSync(file,{bigint:true});
  assert.deepEqual(outputFileIdentity(info),outputFileIdentity(before));
  assert.equal(info.size,before.size);
  assert.deepEqual(readFileSync(file),rewritten);
 };
 assertPreserved();assert.notEqual(createHash('sha256').update(rewritten).digest('hex'),sha256);
 const store=openProjectStore({projectFile,locate}),release=registerProjectMediaStore(store);
 t.after(()=>{release();store.close();});
 assert.equal(store.get('assets',publication.assetId),null);
 if(sharedStage){
  assert.deepEqual(readFileSync(stageFile),rewritten);
  await assert.rejects(publishProjectOutput(store,publication),{code:'INVALID_MEDIA',details:{publicationFailure:'stage-identity'}});
  assertPreserved();assert.equal(store.get('assets',publication.assetId),null);
  return;
 }
 if(atomicExport){
  await reconcileInterruptedExportPublication(store,publication.owner,publication.assetId);
  assertPreserved();
 }else if(scenario.kind==='image'){
  assert.equal(await readPublishedProjectOutput(store,publication,{maxBytes:bytes.length,allowPreparationReplay:true}),null);
 }else if(scenario.kind==='import'){
  assert.equal(await needsProjectOutputPreparationReplay(store,saved.proof,{}),true);
 }
 const [key]=readdirSync(ledger).filter(name=>name.startsWith('key-'));assert.ok(key);
 const keyBytes=readFileSync(path.join(ledger,key));
 const register=(output:PublishedProjectOutput)=>{
  const {relativePath:_path,...media}=output;
  assert.equal(store.get('assets',publication.assetId),null);
  store.put('assets',{...media,id:publication.assetId,projectId,name:'Recovered media',mimeType:scenario.mimeType,width:64,height:64,
   provenance:atomicExport?'export':scenario.kind==='import'?'user-import':'generated',createdAt:'2026-11-03T00:00:00.000Z'});
 };
 const output=await publishProjectOutput(store,publication,{},atomicExport?register:undefined);
 assert.notEqual(output.relativePath,saved.proof.relativePath);
 assert.deepEqual(output.publication,{...saved.proof,relativePath:output.relativePath});
 assert.deepEqual(readFileSync(path.join(projectDir,output.relativePath)),bytes);
 if(!atomicExport)store.tx(()=>{assertPublishedProjectOutput(store,output.publication);register(output);});
 await markProjectOutputRegistered(store,output.publication);
 assert.deepEqual(await publishProjectOutput(store,publication),output);
 assert.equal(store.list('assets',projectId).length,1);
 assert.deepEqual(readFileSync(path.join(ledger,key)),keyBytes);
 assertPreserved();
}

for(const format of ['APFS','exFAT','FAT32'] as const)test(`same-inode rewrite after interrupted installation on ${format}`,{
 timeout:180000,skip:format==='APFS'&&process.platform!=='darwin'?'Requires an APFS volume':false,
},async t=>{
 const volume=format==='APFS'?undefined:await mountProjectVolumeFixture(t,format);
 if(format!=='APFS'&&!volume)return;
 const base=volume?.root??mkdtempSync(path.join(realpathSync(tmpdir()),'mioon-output-rewrite-'));
 if(!volume)t.after(()=>rmSync(base,{recursive:true,force:true}));
 for(const [index,scenario] of rewrites.entries())await t.test(scenario.name,sub=>
  verifyInterruptedRewrite(sub,scenario,path.join(base,`data-${index}`),path.join(volume?.mount??base,`project-${index}`)));
 if(format==='APFS')await t.test('modified private hard link cannot supply the original upload',sub=>
  verifyInterruptedRewrite(sub,rewrites[4],path.join(base,'link-data'),path.join(base,'link-project'),true));
});

for (const format of ['APFS', 'exFAT', 'FAT32'] as const) test(`AppleDouble after an interrupted visible installation on ${format}`, {
  timeout: 120_000,
}, async t => {
  const volume = await projectWriteVolumeFixture(t, format);
  if (!volume) return;
  const cases = [
    {name: 'unchanged companion', point: 'after_install', kind: 'export', rewrite: false},
    {name: 'rewritten companion', point: 'after_install', kind: 'export', rewrite: true},
    {name: 'crash before companion proof', point: 'after_visible_create', kind: 'export', rewrite: false},
    {name: 'prepared media rollback', point: 'before_database_commit', kind: 'image', rewrite: true},
  ] as const;
  for (const scenario of cases) await t.test(scenario.name, async () => {
    const root = path.join(volume.root, scenario.name), projectDir = path.join(volume.mount, scenario.name);
    mkdirSync(projectDir);
    const projectFile = path.join(projectDir, 'movie.mioon'), projectId = createProjectFile(projectFile);
    const locate = () => ({localDir: path.join(root, 'local'), cacheDir: path.join(root, 'cache'), tempDir: path.join(root, 'tmp')});
    const initial = openProjectStore({projectFile, locate});
    try {initial.put('projects', {id: projectId, name: 'AppleDouble fixture'});} finally {initial.close();}
    const stages = path.join(locate().tempDir, 'artifacts');
    ensurePrivateDirectory(stages, {create: true});
    const bytes = png(), stageFile = path.join(stages, 'complete.png');
    writeFileSync(stageFile, bytes, {mode: 0o600});
    const publication: ProjectOutputInput = {
      owner: {kind: scenario.kind, id: randomUUID(), requestId: randomUUID(), inputHash: 'a'.repeat(64)},
      assetId: randomUUID(), publicationId: randomUUID(), stageFile, targetKind: scenario.kind === 'export' ? 'exports' : 'generated',
      mimeType: 'image/png', sha256: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.length,
    };
    const child = spawnSync(process.execPath, [fileURLToPath(new URL('./fixtures/project-output-crash-worker.ts', import.meta.url)),
      JSON.stringify({root, projectFile, publication, point: scenario.point, companion: format === 'APFS' ? 'manual' : 'native'})],
    {env: testEnv(), stdio: 'pipe', encoding: 'utf8', timeout: 30_000});
    assert.equal(child.error, undefined);
    assert.equal(child.signal, 'SIGKILL', child.stderr);
    const primary = path.join(locate().tempDir, 'publications', publication.publicationId + '.json');
    const {proof} = JSON.parse(readFileSync(primary, 'utf8'));
    const file = path.join(projectDir, proof.relativePath);
    const companion = appleDoubleFixture(file);
    if (scenario.rewrite) rewriteAppleDoubleFixture(companion);
    const saved = [file, companion].map(file => ({
      file, bytes: readFileSync(file), identity: outputFileIdentity(statSync(file, {bigint: true})),
    }));
    const store = openProjectStore({projectFile, locate}), release = registerProjectMediaStore(store);
    try {
      const rollback = () => scenario.kind === 'export'
        ? reconcileInterruptedExportPublication(store, publication.owner, publication.assetId)
        : discardUnregisteredFatOutput(store, proof);
      if (format !== 'APFS' && (scenario.rewrite || scenario.point === 'after_visible_create')) {
        await assert.rejects(rollback(), {code: 'OUTPUT_COMPANION_CONFLICT'});
        await assert.rejects(publishProjectOutput(store, publication), {code: 'OUTPUT_COMPANION_CONFLICT'});
        for (const item of saved) {
          assert.deepEqual(readFileSync(item.file), item.bytes);
          assert.deepEqual(outputFileIdentity(statSync(item.file, {bigint: true})), item.identity);
        }
      } else if (scenario.kind === 'export') {
        await rollback();
        assert.equal(existsSync(file), false);
        if (format === 'APFS') assert.deepEqual(readFileSync(companion), saved[1]!.bytes);
        else assert.equal(existsSync(companion), false);
      } else {
        await rollback();
        assert.deepEqual(readFileSync(file), saved[0]!.bytes);
        assert.deepEqual(readFileSync(companion), saved[1]!.bytes);
      }
      assert.equal(store.get('assets', publication.assetId), null);
      assert.deepEqual(readFileSync(stageFile), bytes);
    } finally {release();store.close();}
  });
});
