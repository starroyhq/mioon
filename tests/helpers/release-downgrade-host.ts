import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import type {TestContext} from 'node:test';
import {setTimeout as pause} from 'node:timers/promises';
import {projectApiPath,projectMediaPath} from '../../packages/contracts/src/project-file.ts';
import {timelineExportFloatSettingsSchema} from '../../packages/contracts/src/timeline-export-float.ts';
import {timelineRenderDeliveryFields} from '../../packages/contracts/src/timeline-delivery.ts';
import {isTimelineRenderRecordFor} from '../../packages/business/src/timeline-record-format.ts';
import {IMAGE_FIXED_OPTIONS, IMAGE_MODELS} from '../../packages/contracts/src/images.ts';
import * as currentKernel from '../../packages/business/src/project-file/index.ts';
import {FORMAT4_PROJECT_SCHEMA_VERSION, FORMAT5_PROJECT_SCHEMA_VERSION, createProjectFile} from '../../packages/business/src/project-file/index.ts';
import {AppError} from '../../packages/contracts/src/app-error.ts';
import {readMioProjectImportDependencies} from '../../packages/business/src/agent/mio-project-import-dependencies.ts';
import {registeredProjectStoreForDatabase} from '../../packages/business/src/project-media-storage.ts';
import {assertProjectStore} from '../../packages/business/src/store-runtime.ts';
import {setProjectOutputPublicationTestHooks} from '../../packages/business/src/project-output-publication.ts';
import {png} from './timeline-image-fixtures.ts';
import {testEnv} from './test-env.ts';
import {startServer, type InspectProject, type ServerOptions} from './test-server.ts';
import type {prepareDowngradeRelease} from './release-downgrade-fixture.ts';

type Start = typeof startServer;
type Server = Awaited<ReturnType<Start>>;
type Release = ReturnType<typeof prepareDowngradeRelease>;
type RecordIdentity = {id: string};
type Render = RecordIdentity & {status: string; assetId: string | null; error: {code: string; message?: string} | null};
type Check = (host: Host) => Promise<void>;

function rpc(server: Server, projectId?: string) {
  return async <T>(operation: string, input: object = {}): Promise<T> => {
    const endpoint = projectId ? `/api/projects/${projectId}/rpc` : '/api/rpc';
    const response = await fetch(server.url + endpoint, {method: 'POST', signal: AbortSignal.timeout(30_000),
      headers: {authorization: 'Bearer ' + server.token, 'content-type': 'application/json'},
      body: JSON.stringify({operation, input})});
    const packet = await response.json() as {ok: boolean; data: T; error?: {code: string; details?: unknown}};
    if (!packet.ok) throw Object.assign(Error(`${operation} returned ${response.status} ${packet.error?.code ?? ''}`),
      {status: response.status, code: packet.error?.code, details: packet.error?.details});
    return packet.data;
  };
}

async function withHost(start: Start, options: ServerOptions, action: (host: Host) => Promise<void>, prior = false): Promise<void> {
  let inspect: InspectProject | undefined;
  const server = await start({...options, inspectProject: reader => {inspect = reader;}});
  const windows = new Set<string>();
  try {
    await rpc(server)('project.list');
    await action({server, prior, open(projectFile) {
      const windowId = randomUUID();
      windows.add(windowId);
      return server.projectEntries.openPath({projectFile, windowId});
    }, inspect: (projectId, fn) => {
      assert.ok(inspect);
      return inspect(projectId, fn);
    }});
  } finally {
    try {for (const windowId of windows) await server.projectEntries.release({windowId});}
    finally {await server.close();}
  }
}
type Host = {server: Server; prior: boolean; open(projectFile: string): ReturnType<Server['projectEntries']['openPath']>; inspect: InspectProject};

function sequenceEdit(call: ReturnType<typeof rpc>, projectId: string) {
  return async (operation: string, edit: object) => {
    const label = operation + ' ' + ('kind' in edit ? edit.kind : '');
    const plan = await call<{envelope: object; planDigest: string}>(operation, {projectId, ...edit});
    assert.ok(plan.envelope, label);
    const receipt = await call<{status: string}>('sequence.action.commit',
      {projectId, envelope: plan.envelope, expectedPlanDigest: plan.planDigest});
    assert.equal(receipt.status, 'applied', label);
  };
}

async function settled<T extends {status?: string; state?: string; phase?: string; error?: {code: string} | null}>(read: () => Promise<T>, done: (value: T) => boolean, label: string): Promise<T> {
  const until = Date.now() + 90_000;
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    assert.ok(Date.now() < until, `${label} did not finish (${value.status ?? value.state} ${value.phase ?? ''} ${value.error?.code ?? ''})`);
    await pause(75);
  }
}

function fixtureProjectFile(root: string, name: string): string {
  const directory = path.join(root, name);
  mkdirSync(directory, {recursive: true});
  return path.join(directory, name + '.mioon');
}

function includes(rows: RecordIdentity[], id: string, label: string): void {
  assert.equal(rows.filter(row => row.id === id).length, 1, label);
}

async function mediaDigest(server: Server, projectId: string, assetId: string, label: string) {
  const response = await fetch(`${server.url}/api/projects/${projectId}/media/${assetId}`,
    {headers: {authorization: 'Bearer ' + server.token}, signal: AbortSignal.timeout(30_000)});
  if (response.status !== 200) {
    const result = await response.json() as {error?: {code?: string}};
    assert.fail(`${label} media access returned ${response.status} ${result.error?.code ?? ''}`);
  }
  return createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex');
}

type JsonObject = Record<string, unknown>;
type RenderValidator = typeof isTimelineRenderRecordFor;

function fieldsRejectedByReader(value: unknown, accepts: (candidate: unknown) => boolean, parents: string[] = []): string[] {
  if (value === null || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap((child, index) =>
    fieldsRejectedByReader(child, accepts, [...parents, String(index)]));
  return Object.entries(value).flatMap(([key, child]) => {
    const field = [...parents, key];
    const candidate = {...value as JsonObject};
    delete candidate[key];
    return accepts(candidate) ? [field.join('.')] : fieldsRejectedByReader(child, next => accepts({...value as JsonObject, [key]: next}), field);
  });
}

function verifyStoredRender(host: Host, validate: RenderValidator, projectId: string, exportId: string): void {
  host.inspect(projectId, db => {
    const saved = db.prepare('SELECT data FROM main.exports WHERE id=?').get(exportId)?.data;
    assert.equal(typeof saved, 'string', 'main.exports row is missing');
    const row = JSON.parse(String(saved)) as JsonObject;
    const request = {projectId, expectedRevision: row.timelineRevision, requestId: row.requestId, purpose: row.purpose,
      ...timelineRenderDeliveryFields(row.snapshot)};
    const accepts = (candidate: unknown) => validate(db, candidate, request);
    if (!accepts(row)) {
      const rejected = fieldsRejectedByReader(row, accepts);
      const error = row.error as JsonObject | null;
      const errorKeys = Object.keys(error ?? {});
      assert.fail('main.exports rejects persisted ' + String(row.purpose) + ': ' + (rejected.length > 0
        ? rejected.join(', ') : 'error keys [' + errorKeys.join(', ') + '], snapshot keys [' + Object.keys(row.snapshot as JsonObject).join(', ') + ']'));
    }
    if (row.status === 'failed') {
      // A released reader accepts new code text but must reject an unknown
      // persisted field. This regression probe never writes the mutated row.
      const mutated = {...row, error: {...row.error as JsonObject, details: {volume: 'destination'}}};
      assert.equal(accepts(mutated), false);
      assert.deepEqual(fieldsRejectedByReader(mutated, accepts), ['error.details']);
    }
  });
}

const fourKSettings = {profileId: 'mp4_h264_float_checked_v2', resolution: 'short_2160',
  rateControl: {mode: 'crf', quality: 'standard'}} as const;

async function assertLegacy4KRefusal(host: Host, projectId: string) {
  if (!timelineExportFloatSettingsSchema.safeParse(fourKSettings).success) return;
  const read = rpc(host.server, projectId);
  const {timeline} = await read<{timeline: {id:string;revision:number}}>('project.get', {projectId});
  const fields = {projectId, expectedRevision:timeline.revision, exportSettings:fourKSettings};
  const input = {...fields, requestId:randomUUID(), purpose:'export'};
  const rows = () => host.inspect(projectId, db => ['exports','timeline_requests','local_delivery_drafts','idempotency']
    .map(table=>db.prepare(`SELECT * FROM main.${table} ORDER BY rowid`).all()));
  const before=rows();
  const refused = (error:unknown) => {
    const failure=error as {status:number;code:string;details:JsonObject};
    assert.equal(failure.status,409);
    assert.equal(failure.code,'TIMELINE_LIMIT');
    assert.deepEqual([failure.details.limit,failure.details.actual,failure.details.allowed],['outputEdge',3840,2520]);
    return true;
  };
  for(const op of ['timeline.export.preflight','timeline.export.capabilities'])await assert.rejects(read(op,fields),refused);
  await assert.rejects(read('timeline.render',input),error=>{
    refused(error);
    const {details}=error as {details:JsonObject};
    assert.equal(details.mutationOutcome,'not_applied');
    return true;
  });
  const url = host.server.url+projectApiPath(projectId,'local-delivery');
  const headers={authorization:'Bearer '+host.server.token,'content-type':'application/json'};
  const result=await fetch(url+'?projectId='+projectId,{headers});
  assert.equal(result.status,200);
  const {data}=await result.json() as {data:{workspaceScope:string;instanceId:string;intentRevision:number;intent:{intentId:string}|null}};
  const response=await fetch(url+'/prepare',{method:'POST',headers,body:JSON.stringify({projectId,workspaceScope:data.workspaceScope,
    instanceId:data.instanceId,expectedIntentRevision:data.intentRevision,expectedIntentId:data.intent?.intentId??null,
    intentId:randomUUID(),timelineId:timeline.id,baseRevision:timeline.revision,draft:null,input})});
  const packet=await response.json() as {error:JsonObject};
  refused({status:response.status,...packet.error});
  assert.deepEqual(rows(),before,'preflight, render and delivery did not change any persisted records');
}

async function format6FourK(host: Host, projectFile: string): Promise<void> {
  const {server}=host;
  const {projectId}=await server.projectEntries.create({name:'4K fixture',projectFile});
  await host.open(projectFile);
  assert.equal(host.inspect(projectId,db=>db.prepare('PRAGMA project.user_version').get()?.user_version),6);
  const write=rpc(server,projectId),apply=sequenceEdit(write,projectId);
  const {id:assetId}=await write<RecordIdentity>('asset.import',{projectId,name:'Synthetic frame.png',mimeType:'image/png',
    dataBase64:png({width:32,height:32}).toString('base64')});
  await apply('sequence.timeline.edit',{kind:'insert-asset',assetId,trackId:null,startFrame:0});
  const {timeline}=await write<{timeline:{revision:number}}>('project.get',{projectId});
  const fields={projectId,expectedRevision:timeline.revision,exportSettings:fourKSettings,exportRange:{startFrame:0,endFrame:4}};
  const checked=await write<{status:string;snapshotHash:string}>('timeline.export.preflight',fields);
  assert.equal(checked.status,'ready');
  const input={...fields,requestId:randomUUID(),purpose:'export',preflightSnapshotHash:checked.snapshotHash};
  const queued=await write<RecordIdentity>('timeline.render',input),get={exportId:queued.id};
  const finished=await settled(()=>write<Render>('export.get',get),value=>['succeeded','failed'].includes(value.status),'format-6 4K');
  assert.equal(finished.status,'succeeded',finished.error?.code);
  assert.ok(finished.assetId);
  assert.deepEqual(await write('timeline.render',input),queued);
  const media=await fetch(server.url+projectMediaPath(projectId,finished.assetId),{
    headers:{authorization:'Bearer '+server.token},signal:AbortSignal.timeout(30_000)});
  assert.equal(media.status,200);
  const file=path.join(path.dirname(projectFile),'probe-output.mp4');
  writeFileSync(file,Buffer.from(await media.arrayBuffer()),{mode:0o600});
  const {streams}=JSON.parse(execFileSync(process.env.MIOON_FFPROBE_PATH||'ffprobe',['-v','error','-show_entries',
    'stream=codec_name,width,height,level,r_frame_rate,nb_frames','-of','json',file],{encoding:'utf8',timeout:30_000,env:testEnv()}));
  const h264=streams.find((stream:JsonObject)=>stream.codec_name==='h264');
  assert.deepEqual([h264?.width,h264?.height,h264?.level,h264?.r_frame_rate,Number(h264?.nb_frames)],[2160,3840,51,'30/1',4]);
  assert.ok(streams.some((stream:JsonObject)=>stream.codec_name==='aac'));
}

const diskFullCode = 'SYNTHETIC_EXPORT_DISK_SPACE_EXHAUSTED';

export async function hostRecordRoundTrip(t: TestContext, release: Release, root: string): Promise<void> {
  const {startServer: startPrior} = await release.load('apps/server/src/index.ts') as {startServer: Start};
  const {isTimelineRenderRecordFor: validatePrior} = await release.load('packages/business/src/timeline-record-format.ts') as
    {isTimelineRenderRecordFor: RenderValidator};
  const options: ServerOptions = {dataDir: path.join(root, 'app'), projectsDir: path.join(root, 'projects'),
    port: 0, localDraftChannel: 'development', comfyModule: 'skip', projectFormatForTest: FORMAT5_PROJECT_SCHEMA_VERSION};
  mkdirSync(options.projectsDir!, {recursive: true});
  const projectFile = fixtureProjectFile(options.projectsDir!, 'Host');
  const videoFile = fixtureProjectFile(options.projectsDir!, 'Video');
  const healthFile = fixtureProjectFile(options.projectsDir!, 'Mio imports');
  const format4File = fixtureProjectFile(options.projectsDir!, 'Needs consent');
  const format6File = fixtureProjectFile(options.projectsDir!, 'Format 6');
  const oldKernel = await release.load('packages/business/src/project-file/index.ts') as typeof currentKernel;
  let projectId = '', healthId = '';
  const checks: [label: string, fn: Check][] = [];

  await withHost(startServer, options, async host => {
    const {server, open} = host;
    projectId = (await server.projectEntries.create({projectFile, name: 'Downgrade host fixture'})).projectId;
    await open(projectFile);
    const call = rpc(server, projectId);
    const apply = sequenceEdit(call, projectId);
    const importImage = (name: string) => ({projectId, name, mimeType: 'image/png',
      dataBase64: png({width: 32, height: 32}).toString('base64')});
    const source = await call<RecordIdentity>('asset.import', importImage('Imported frame.png'));
    const media = new Map<string, {digest: string; label: string}>();
    const rememberMedia = async (id: string, label: string) => {
      media.set(id, {digest: await mediaDigest(server, projectId, id, label), label});
    };
    await rememberMedia(source.id, 'import');
    await apply('sequence.board.edit', {kind: 'board-root-create', name: 'Synthetic sequence', position: {x: 0, y: 0}});
    await apply('sequence.timeline.edit', {kind: 'insert-asset', assetId: source.id, trackId: null, startFrame: 0});

    const imageInput = {projectId, name: 'Mock image', requestId: randomUUID(), providerId: 'mock', model: IMAGE_MODELS.mock,
      prompt: 'Synthetic local image', options: {...IMAGE_FIXED_OPTIONS}};
    const image = await call<RecordIdentity>('image.generate', imageInput);
    const imageGet = {projectId, taskId: image.id};
    type Image = RecordIdentity & {state: string; versionId: string; groupId: string};
    const finishedImage = await settled(() => call<Image>('image.task.get', imageGet),
      value => value.state === 'succeeded', 'Mock image');
    const versions = await call<{items: (RecordIdentity & {assetId: string})[]}>('image.version.list', {projectId, groupId: finishedImage.groupId});
    const generatedImage = versions.items.find(row => row.id === finishedImage.versionId);
    assert.ok(generatedImage);
    await rememberMedia(generatedImage.assetId, 'generated image');
    checks.push(['image_tasks, image_versions, image_requests', async ({server: reader}) => {
      const read = rpc(reader, projectId);
      assert.deepEqual(await read('image.task.get', imageGet), finishedImage);
      const list = await read<{items: RecordIdentity[]}>('image.task.list', {projectId});
      includes(list.items, image.id, 'image task list');
      assert.deepEqual(await read('image.generate', imageInput), image, 'image exact replay');
    }]);

    const revision = async () => (await call<{timeline: {revision: number}}>('project.get', {projectId})).timeline.revision;
    for (const name of ['export', 'preview', 'failed-export'] as const) {
      const failed = name === 'failed-export';
      const purpose = name === 'preview' ? 'preview' : 'export';
      const settings = {profileId: 'mp4_h264_float_checked_v2', resolution: 'short_360',
        rateControl: {mode: 'crf', quality: 'standard'}};
      const input = {projectId, requestId: randomUUID(), expectedRevision: await revision(), purpose,
        ...(purpose === 'export' ? {exportRange: {startFrame: 0, endFrame: 4}, exportSettings: settings} : {})};
      // Only the filesystem failure is injected. The normal worker records it, including the original receipt.
      const undo = !failed ? undefined : host.inspect(projectId, db => {
        const store = registeredProjectStoreForDatabase(db);
        assertProjectStore(store);
        return setProjectOutputPublicationTestHooks(store, {fault(point, proof) {
          if (point === 'after_intent' && proof.owner.requestId === input.requestId) {
            throw new AppError(diskFullCode, 'Synthetic destination is out of space.', 409);
          }
        }});
      });
      let queued: RecordIdentity;
      let finished: Render;
      try {
        queued = await call<RecordIdentity>('timeline.render', input);
        const get = {exportId: queued.id};
        finished = await settled(() => call<Render>('export.get', get),
          value => value.status === 'succeeded' || value.status === 'failed', name);
      } finally {undo?.();}
      const get = {exportId: queued.id};
      assert.equal(finished.status, failed ? 'failed' : 'succeeded', name + ': ' + finished.error?.code);
      if (failed) {
        assert.equal(finished.error?.code, diskFullCode);
        assert.equal(finished.assetId, null);
      } else if (finished.assetId) {
        await rememberMedia(finished.assetId, name);
      }
      checks.push([`main.exports (${name}) and timeline_requests`, async reader => {
        verifyStoredRender(reader, reader.prior ? validatePrior : isTimelineRenderRecordFor, projectId, queued.id);
        const read = rpc(reader.server, projectId);
        assert.deepEqual(await read('export.get', get), finished);
        assert.deepEqual(await read('timeline.render', input), queued, name + ' exact replay');
        includes((await read<{exports: RecordIdentity[]}>('project.get', {projectId})).exports, queued.id, name);
      }]);
    }

    const fcpInput = {projectId, requestId: randomUUID(), name: 'Synthetic FCP', copyMedia: true, destination: {kind: 'project'}};
    const fcp = await call<{exportId: string}>('export.fcpxml.start', fcpInput);
    const fcpGet = {projectId, ...fcp};
    const fcpRecord = await settled(() => call<{status: string}>('export.fcpxml.get', fcpGet),
      value => value.status === 'done' || value.status === 'failed', 'FCP export');
    assert.equal(fcpRecord.status, 'done');
    checks.push(['main.exports (FCP)', async ({server: reader}) => {
      const read = rpc(reader, projectId);
      assert.deepEqual(await read('export.fcpxml.get', fcpGet), fcpRecord);
      assert.deepEqual(await read('export.fcpxml.start', fcpInput), fcp);
      assert.equal((await read<{kind: string}>('export.get', fcp)).kind, 'fcpxml-export');
      includes((await read<{exports: RecordIdentity[]}>('project.get', {projectId})).exports, fcp.exportId, 'FCP export list');
    }]);

    const videoProject = await server.projectEntries.create({projectFile: videoFile, name: 'Video fixture'});
    const videoProjectId = videoProject.projectId;
    await open(videoFile);
    const videoCall = rpc(server, videoProjectId);
    const editVideo = sequenceEdit(videoCall, videoProjectId);
    await editVideo('sequence.board.edit', {kind: 'board-root-create', name: 'Video source', position: {x: 0, y: 0}});
    await editVideo('sequence.board.edit', {kind: 'board-shot-append', name: 'Synthetic shot'});
    const getShots = () => videoCall<{shots: (RecordIdentity & {revision: number})[]}>('project.get', {projectId: videoProjectId});
    const [shot] = (await getShots()).shots;
    assert.ok(shot);
    await editVideo('sequence.board.edit', {kind: 'board-shot-update', shotId: shot.id, expectedRevision: shot.revision,
      patch: {aspectRatio: '9:16', prompt: 'Synthetic local video'}});
    const [revised] = (await getShots()).shots;
    assert.ok(revised);
    const videoInput = {shotId: shot.id, expectedRevision: revised.revision, providerId: 'mock', requestId: randomUUID()};
    const video = await videoCall<RecordIdentity>('generation.submit', videoInput);
    const videoGet = {jobId: video.id};
    const finishedVideo = await settled(() => videoCall<Render & {versionId: string; phase: string}>('job.get', videoGet),
      value => Boolean(value.error) || ['succeeded', 'failed', 'cancelled', 'submission_unknown'].includes(value.status), 'Mock video');
    assert.equal(finishedVideo.status, 'succeeded', `Mock video: ${finishedVideo.error?.code} ${finishedVideo.error?.message}`);
    const version = (await videoCall<(RecordIdentity & {assetId: string})[]>('version.list', {shotId: shot.id}))
      .find(row => row.id === finishedVideo.versionId);
    assert.ok(version);
    const videoDigest = await mediaDigest(server, videoProjectId, version.assetId, 'generated video');
    checks.push(['main.jobs, versions and generation replay', async ({server: reader, open: openVideo}) => {
      assert.equal((await openVideo(videoFile)).project.projectId, videoProjectId);
      const read = rpc(reader, videoProjectId);
      assert.deepEqual(await read('job.get', videoGet), finishedVideo);
      includes(await read<RecordIdentity[]>('job.list', {projectId: videoProjectId}), video.id, 'video job list');
      assert.deepEqual(await read('generation.submit', videoInput), finishedVideo, 'video exact replay');
      assert.equal(await mediaDigest(reader, videoProjectId, version.assetId, 'generated video'), videoDigest);
    }]);

    checks.push(['project.assets (imported and published media)', async ({server: reader}) => {
      const list = await rpc(reader, projectId)<RecordIdentity[]>('asset.list', {projectId});
      for (const [id, {digest, label}] of media) {
        includes(list, id, 'asset list');
        assert.equal(await mediaDigest(reader, projectId, id, label), digest);
      }
    }]);

    healthId = (await server.projectEntries.create({projectFile: healthFile, name: 'Mio imports'})).projectId;
    await open(healthFile);
    const healthCall = rpc(server, healthId);
    const spare = await healthCall<RecordIdentity>('asset.import', {...importImage('Unreferenced.png'), projectId: healthId});
    const used = await healthCall<RecordIdentity>('asset.import', {...importImage('Referenced.png'), projectId: healthId,
      dataBase64: png({width: 16, height: 16}).toString('base64')});
    const editHealth = sequenceEdit(healthCall, healthId);
    await editHealth('sequence.board.edit', {kind: 'board-root-create', name: 'Import proof', position: {x: 0, y: 0}});
    await editHealth('sequence.timeline.edit', {kind: 'insert-asset', assetId: used.id, trackId: null, startFrame: 0});
    const {readMioProjectImportDependencies: scanPrior} = await release.load('packages/business/src/agent/mio-project-import-dependencies.ts') as
      {readMioProjectImportDependencies: typeof readMioProjectImportDependencies};
    const {registeredProjectStoreForDatabase: oldStore} = await release.load('packages/business/src/project-media-storage.ts') as
      {registeredProjectStoreForDatabase: typeof registeredProjectStoreForDatabase};
    checks.push(['Mio import dependency scan', async reader => {
      const {prior: old} = reader;
      assert.equal((await reader.open(healthFile)).project.projectId, healthId);
      reader.inspect(healthId, db => {
        const scan = old ? scanPrior : readMioProjectImportDependencies;
        const store = (old ? oldStore : registeredProjectStoreForDatabase)(db);
        assert.ok(store);
        assert.deepEqual(scan(store, spare.id), {status: 'clear'});
        assert.equal(scan(store, used.id).status, 'referenced');
      });
    }]);
    await assertLegacy4KRefusal(host,projectId);
    createProjectFile(format4File, {targetFormat: FORMAT4_PROJECT_SCHEMA_VERSION});
  });

  if (Reflect.get(currentKernel, 'FORMAT6_PROJECT_SCHEMA_VERSION') === 6) {
    if (timelineExportFloatSettingsSchema.safeParse(fourKSettings).success) {
      await t.test('format-6 4K writes and encodes a real export',async()=>{
        const was=process.env.MIOON_FORMAT6_DEV;
        process.env.MIOON_FORMAT6_DEV='1';
        try {await withHost(startServer,{...options,projectFormatForTest:undefined},host=>format6FourK(host,format6File));}
        finally {if(was===undefined)delete process.env.MIOON_FORMAT6_DEV;else process.env.MIOON_FORMAT6_DEV=was;}
      });
    } else createProjectFile(format6File,{targetFormat:6 as currentKernel.ProjectFileFormat});
  } else {
    // Before the writer lands, verify the old project-level refusal at its header boundary.
    createProjectFile(format6File, {targetFormat:FORMAT5_PROJECT_SCHEMA_VERSION});
    const db = new DatabaseSync(format6File);
    try {db.exec('PRAGMA user_version=6');}
    finally {db.close();}
  }

  const format4Bytes = readFileSync(format4File), format6Bytes = readFileSync(format6File);
  for (const [label, start] of [[release.tag, startPrior], ['current after downgrade', startServer]] as const) {
    await withHost(start, options, async host => {
      const {open} = host;
      assert.equal((await open(projectFile)).project.projectId, projectId);
      for (const [record, check] of checks) await t.test(`${label} reads ${record}`, () => check(host));
      await t.test(label + ' observes the format upgrade without writing', async () => {
        const observe = host.server.projectEntries.observeFormat;
        assert.ok(observe);
        try {
          await open(format4File);
          assert.fail('format 4 must require upgrade consent');
        } catch (error) {
          assert.ok(error instanceof Error && 'code' in error && 'details' in error);
          assert.equal(error.code, 'PROJECT_FORMAT_UPGRADE_REQUIRED');
          const preview = error.details as Parameters<typeof observe>[0]['preview'];
          assert.equal(preview.projectVersion, FORMAT4_PROJECT_SCHEMA_VERSION);
          assert.equal(preview.targetProjectVersion, FORMAT5_PROJECT_SCHEMA_VERSION);
          assert.deepEqual((await observe({projectFile: format4File, preview})).preview, preview);
        }
        assert.deepEqual(readFileSync(format4File), format4Bytes, 'upgrade preflight leaves project unchanged');
      });
      if (start === startPrior && Reflect.get(oldKernel, 'FORMAT6_PROJECT_SCHEMA_VERSION') !== 6) {
        await t.test(label + ' explicitly refuses a format-6 project', async () => {
          await assert.rejects(open(format6File), {code: 'PROJECT_FORMAT_NEWER',
            details: {database: 'project', reason: 'format-newer', formatVersion: 6, supportedFormatVersion: FORMAT5_PROJECT_SCHEMA_VERSION}});
          assert.deepEqual(readFileSync(format6File), format6Bytes);
        });
      }
    }, start === startPrior);
  }
}

export async function rangeRecordRoundTrip(t: TestContext, release: Release, root: string): Promise<void> {
  const {startServer: startPrior} = await release.load('apps/server/src/index.ts') as {startServer: Start};
  const options: ServerOptions = {dataDir: path.join(root, 'app'), projectsDir: path.join(root, 'projects'),
    port: 0, localDraftChannel: 'development', comfyModule: 'skip', projectFormatForTest: FORMAT5_PROJECT_SCHEMA_VERSION};
  mkdirSync(options.projectsDir!, {recursive: true});
  const projectFile = fixtureProjectFile(options.projectsDir!, 'Range');
  const source = path.join(root, 'Synthetic.mp4');
  execFileSync(process.env.MIOON_FFMPEG_PATH || 'ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=32x32:r=30:d=2',
    '-an', '-c:v', 'libx264', '-threads:v', '1', '-pix_fmt', 'yuv420p', source], {timeout: 30_000, env: testEnv()});
  let projectId = '';
  let request: object | undefined;
  let accepted: RecordIdentity | undefined;
  let finished: Render | undefined;
  await withHost(startServer, options, async ({server, open, inspect}) => {
    projectId = (await server.projectEntries.create({projectFile, name: 'Range fixture'})).projectId;
    await open(projectFile);
    const call = rpc(server, projectId);
    const apply = sequenceEdit(call, projectId);
    const {id: assetId} = await call<RecordIdentity>('asset.import', {projectId, name: 'Synthetic.mp4',
      mimeType: 'video/mp4', dataBase64: readFileSync(source).toString('base64')});
    await apply('sequence.board.edit', {kind: 'board-root-create', name: 'Synthetic sequence', position: {x: 0, y: 0}});
    for (const [startFrame, outFrame] of [[0, 30], [30, 60]]) {
      await apply('sequence.timeline.edit', {kind: 'insert-asset', assetId, trackId: null, startFrame,
        assetRange: {inFrame: 0, outFrame}});
    }
    type Timeline = {revision: number; durationFrames: number; tracks: {id: string; name: string}[];
      clips: {id: string; startFrame: number; durationFrames: number; sourceState: string}[]};
    const read = async () => (await call<{timeline: Timeline}>('project.get', {projectId})).timeline;
    const tail = (await read()).clips.find(clip => clip.startFrame === 30);
    assert.ok(tail);
    await apply('sequence.timeline.edit', {kind: 'track-add', trackKind: 'video', name: 'Overlay'});
    const track = (await read()).tracks.find(item => item.name === 'Overlay');
    assert.ok(track);
    await apply('sequence.preview', {requestId: randomUUID(), generateIntent: {side: 'timeline',
      operation: {kind: 'generate-placeholder', placement: {kind: 'track', trackId: track.id, startFrame: 60},
        settings: {requestId: randomUUID(), providerId: 'mock', region: 'local', model: 'mock-motion-v1',
          prompt: 'Synthetic overlay', aspectRatio: '9:16', duration: 1},
        shotId: randomUUID(), clipId: randomUUID(), title: 'Overlay placeholder'}}});
    await apply('sequence.action.edit', {kind: 'remove', clipId: tail.id});
    const saved = await read();
    assert.equal(saved.durationFrames, 90);
    assert.deepEqual(saved.clips.map(({startFrame, durationFrames, sourceState}) => [startFrame, durationFrames, sourceState]),
      [[0, 30, 'ready'], [60, 30, 'placeholder']]);
    const fields = {projectId, expectedRevision: saved.revision, exportRange: {startFrame: 0, endFrame: 45},
      exportSettings: {profileId: 'mp4_h264_float_checked_v2', resolution: 'short_360', rateControl: {mode: 'crf', quality: 'standard'}}};
    const checked = await call<{status: string; snapshotHash: string}>('timeline.export.preflight', fields);
    assert.equal(checked.status, 'ready');
    request = {...fields, purpose: 'export', requestId: randomUUID(), preflightSnapshotHash: checked.snapshotHash};
    accepted = await call<RecordIdentity>('timeline.render', request);
    const exportId = accepted.id;
    finished = await settled(() => call<Render>('export.get', {exportId}),
      value => ['succeeded', 'failed'].includes(value.status), 'ranged export with a black tail');
    assert.equal(finished.status, 'succeeded', finished.error?.code);
    const range = inspect(projectId, db => db.prepare(`SELECT json_extract(data,'$.snapshot.exportRange.startFrame') AS startFrame,
      json_extract(data,'$.snapshot.exportRange.endFrame') AS endFrame FROM main.exports WHERE id=?`).get(exportId));
    assert.deepEqual({...range}, fields.exportRange, 'the saved export keeps the full range including the black tail');
  });
  assert.ok(accepted && request && finished);
  const exportId = accepted.id;
  for (const [label, start] of [[release.tag, startPrior], ['current after downgrade', startServer]] as const) {
    await withHost(start, options, async ({server, open, inspect}) => {
      assert.equal((await open(projectFile)).project.projectId, projectId);
      const row = inspect(projectId, db => db.prepare(`SELECT json_extract(data,'$.snapshot.timeline.durationFrames') AS duration,
        (SELECT max(json_extract(value,'$.startFrame') + json_extract(value,'$.durationFrames'))
          FROM json_each(data,'$.snapshot.timeline.clips')) AS lastClipEnd FROM main.exports WHERE id=?`).get(exportId));
      const read = rpc(server, projectId);
      for (const [operation, input, expected] of [
        ['export.get', {exportId}, finished], ['timeline.render', request, accepted], ['project.get', {projectId}, undefined],
      ] as const) await t.test(label + ' ' + operation, async () => {
        try {
          const response = await read<{exports: RecordIdentity[]; timeline: {durationFrames: number}}>(operation, input);
          if (operation === 'project.get') {
            includes(response.exports, exportId, 'ranged export list');
            assert.equal(response.timeline.durationFrames, 90, 'the saved timeline still ends at frame 90');
          }
          else assert.deepEqual(response, expected);
        } catch (error) {
          throw Error(`main.exports.data.snapshot.timeline.durationFrames=${row?.duration}, last clip ends at ${row?.lastClipEnd}`, {cause: error});
        }
      });
    });
  }
}
