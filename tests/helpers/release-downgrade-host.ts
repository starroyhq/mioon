import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import type {TestContext} from 'node:test';
import {setTimeout as pause} from 'node:timers/promises';
import {promisify} from 'node:util';
import {publicValue} from '../../packages/contracts/src/index.ts';
import {timelineExportFloatSettingsSchema} from '../../packages/contracts/src/timeline-export-float.ts';
import {timelineRenderDeliveryFields} from '../../packages/contracts/src/timeline-delivery.ts';
import type {LocalDeliveryEnvelope,LocalDeliveryExecution,LocalDeliveryRenderInput} from '../../packages/contracts/src/local-delivery.ts';
import {isTimelineRenderRecordFor} from '../../packages/business/src/timeline-record-format.ts';
import {IMAGE_FIXED_OPTIONS, IMAGE_MODELS} from '../../packages/contracts/src/images.ts';
import * as currentKernel from '../../packages/business/src/project-file/index.ts';
import {FORMAT4_PROJECT_SCHEMA_VERSION, FORMAT5_PROJECT_SCHEMA_VERSION, FORMAT6_PROJECT_SCHEMA_VERSION, createProjectFile} from '../../packages/business/src/project-file/index.ts';
import {AppError} from '../../packages/contracts/src/app-error.ts';
import {projectApiPath, projectRpcPath} from '../../packages/contracts/src/project-file.ts';
import {projectEntryOpenFailure} from '../../packages/contracts/src/project-entry-open-failure.ts';
import {timelineProcessingResponseSchemas} from '../../packages/contracts/src/timeline-processing.ts';
import type {SpeedProcessingItem} from '../../packages/contracts/src/timeline-speed.ts';
import {readMioProjectImportDependencies} from '../../packages/business/src/agent/mio-project-import-dependencies.ts';
import {createProjectBackgroundState} from '../../packages/business/src/background-task-state.ts';
import {registeredProjectStoreForDatabase} from '../../packages/business/src/project-media-storage.ts';
import {assertProjectStore} from '../../packages/business/src/store-runtime.ts';
import {setProjectOutputPublicationTestHooks} from '../../packages/business/src/project-output-publication.ts';
import {createTimelineServices} from '../../packages/business/src/timeline.ts';
import {readTimelineExportOutput} from '../../packages/business/src/timeline-delivery-read.ts';
import {timelineSnapshotHash} from '../../packages/business/src/timeline-preflight.ts';
import {mediaMtimeMs} from '../../packages/business/src/media-reference/fingerprint.ts';
import type {Format5Clip} from '../../packages/contracts/src/project-format5.ts';
import {projectLocation, serverAppDirectories} from '../../apps/server/src/project-host/directories.ts';
import {png} from './timeline-image-fixtures.ts';
import {testEnv} from './test-env.ts';
import {startServer, type InspectApplication, type InspectProject, type ServerOptions} from './test-server.ts';
import {prepareDowngradeRelease} from './release-downgrade-fixture.ts';

type Start = typeof startServer;
type Server = Awaited<ReturnType<Start>>;
type Release = ReturnType<typeof prepareDowngradeRelease>;
type RecordIdentity = {id: string};
type Render = RecordIdentity & {status: string; assetId: string | null; error: {code: string; message?: string} | null};
type Check = (host: Host) => Promise<void>;
const exec = promisify(execFile);

function rpc(server: Server, projectId?: string) {
  return async <T>(operation: string, input: object = {}): Promise<T> => {
    const endpoint = projectId ? `/api/projects/${projectId}/rpc` : '/api/rpc';
    const response = await fetch(server.url + endpoint, {method: 'POST', signal: AbortSignal.timeout(30_000),
      headers: {authorization: 'Bearer ' + server.token, 'content-type': 'application/json'},
      body: JSON.stringify({operation, input})});
    const packet = await response.json() as {ok: boolean; data: T; error?: {code: string; details?: unknown; message?: string}};
    if (!packet.ok) throw Object.assign(Error(`${operation} returned ${response.status} ${packet.error?.code ?? ''}`),
      {status: response.status, code: packet.error?.code, details: packet.error?.details, remoteMessage: packet.error?.message});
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

async function fourKCheck(release: Release, host: Host, root: string, image: string): Promise<Check | undefined> {
  if (!timelineExportFloatSettingsSchema.safeParse(fourKSettings).success) return;
  const {timelineExportFloatSettingsSchema: priorSettings} = await release.load('packages/contracts/src/timeline-export-float.ts') as
    {timelineExportFloatSettingsSchema: typeof timelineExportFloatSettingsSchema};
  const priorAcceptance = priorSettings.safeParse(fourKSettings);
  if (!priorAcceptance.success) assert.deepEqual(priorAcceptance.error.issues.map(issue => issue.path), [['resolution']],
    'the 4K downgrade exception is specific to the old resolution enum');

  // Incompatible task rows can block project.get; keep this explicit case in
  // its own project so an ordinary record error can never use the same exception.
  const projectFile = fixtureProjectFile(root, '4K');
  const {server} = host;
  const {projectId} = await server.projectEntries.create({name: '4K fixture', projectFile});
  await host.open(projectFile);
  const write = rpc(server, projectId);
  const {id: assetId} = await write<RecordIdentity>('asset.import',
    {projectId, name: 'Synthetic frame.png', mimeType: 'image/png', dataBase64: image});
  const apply = sequenceEdit(write, projectId);
  await apply('sequence.board.edit', {kind: 'board-root-create', name: 'Synthetic sequence', position: {x: 0, y: 0}});
  await apply('sequence.timeline.edit', {kind: 'insert-asset', assetId, trackId: null, startFrame: 0});
  const {timeline} = await write<{timeline: {revision: number}}>('project.get', {projectId});
  const input = {projectId, requestId: randomUUID(), expectedRevision: timeline.revision, purpose: 'export',
    exportSettings: fourKSettings, exportRange: {startFrame: 0, endFrame: 4}};
  const queued = await write<RecordIdentity>('timeline.render', input);
  const get = {exportId: queued.id};
  const finished = await settled(() => write<Render>('export.get', get),
    value => value.status === 'succeeded' || value.status === 'failed', '4K');
  assert.equal(finished.status, 'succeeded', finished.error?.code);
  return async reader => {
    assert.equal((await reader.open(projectFile)).project.projectId, projectId);
    const read = rpc(reader.server, projectId);
    if (reader.prior && !priorAcceptance.success) {
      await assert.rejects(read('export.get', get), {status: 409, code: 'INVALID_TIMELINE_SNAPSHOT'});
      await assert.rejects(read('project.get', {projectId}), {status: 409, code: 'INVALID_TIMELINE_SNAPSHOT'});
      await assert.rejects(read('timeline.render', input), {status: 400, code: 'VALIDATION_ERROR'});
    } else {
      assert.deepEqual(await read('export.get', get), finished);
      includes((await read<{exports: RecordIdentity[]}>('project.get', {projectId})).exports, queued.id, '4K export list');
      assert.deepEqual(await read('timeline.render', input), queued);
    }
  };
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
    const fourK = await fourKCheck(release, host, options.projectsDir!, importImage('4K fixture').dataBase64);
    if (fourK) checks.push(['main.exports (4K resolution compatibility)', fourK]);
    createProjectFile(format4File, {targetFormat: FORMAT4_PROJECT_SCHEMA_VERSION});
    if (Reflect.get(currentKernel, 'FORMAT6_PROJECT_SCHEMA_VERSION') === 6) {
      createProjectFile(format6File, {targetFormat: 6 as currentKernel.ProjectFileFormat});
    } else {
      // Before the format-6 writer lands, exercise the old host decision at the
      // header boundary only. The fixture never pretends to carry a format-6 body.
      createProjectFile(format6File, {targetFormat: FORMAT5_PROJECT_SCHEMA_VERSION});
      const db = new DatabaseSync(format6File);
      try {db.exec('PRAGMA user_version=6');}
      finally {db.close();}
    }
  });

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

export async function processingRecordDowngrade(release: Release, root: string): Promise<void> {
  const {startServer: startPrior} = await release.load('apps/server/src/index.ts') as {startServer: Start};
  const {projectEntryOpenFailure: releasedOpenFailure} = await release.load('packages/contracts/src/project-entry-open-failure.ts') as
    {projectEntryOpenFailure: typeof projectEntryOpenFailure};
  let inspectApp: InspectApplication | undefined;
  const projectsDir = path.join(root, 'projects');
  const options: ServerOptions = {dataDir: path.join(root, 'app'), projectsDir, port: 0,
    localDraftChannel: 'development', comfyModule: 'skip', projectFormatForTest: undefined,
    inspectApplication: inspect => {inspectApp = inspect;}};
  const format5File = fixtureProjectFile(projectsDir, 'Stable project');
  const format6File = fixtureProjectFile(projectsDir, 'Processed project');
  const source = path.join(root, 'Reverse source.mp4');
  await exec(process.env.MIOON_FFMPEG_PATH || 'ffmpeg', ['-v', 'error', '-nostdin', '-f', 'lavfi',
    '-i', 'testsrc2=s=64x64:r=30:d=1', '-an', '-c:v', 'libx264', '-threads:v', '1', '-pix_fmt', 'yuv420p', source],
    {timeout: 30_000, env: testEnv()});

  let format5Project: RecordIdentity & {name: string};
  let format6Id: string;
  const libraryState = () => {
    assert.ok(inspectApp);
    return inspectApp(db => ({
      version: db.prepare('SELECT version FROM schema_version').get()?.version,
      schema: db.prepare('SELECT type,name,sql FROM sqlite_schema ORDER BY type,name').all(),
      processingProjectIndex: db.prepare('SELECT kind,taskId FROM background_task_index WHERE projectId=?').all(format6Id),
    }));
  };
  const originalGate = process.env.MIOON_FORMAT6_DEV;
  try {
    delete process.env.MIOON_FORMAT6_DEV;
    await withHost(startServer, options, async ({server, open, inspect}) => {
      const name = 'Stable project';
      const {projectId} = await server.projectEntries.create({projectFile: format5File, name});
      assert.equal((await open(format5File)).project.projectId, projectId);
      assert.equal(inspect(projectId, db => db.prepare('PRAGMA project.user_version').get()?.user_version), FORMAT5_PROJECT_SCHEMA_VERSION);
      format5Project = (await rpc(server, projectId)<{project: typeof format5Project}>('project.get', {projectId})).project;
      assert.equal(format5Project.id, projectId);
      assert.equal(format5Project.name, name);
    });

    process.env.MIOON_FORMAT6_DEV = '1';
    let beforeDowngrade: ReturnType<typeof libraryState>;
    await withHost(startServer, options, async ({server, open, inspect}) => {
      format6Id = (await server.projectEntries.create({projectFile: format6File, name: 'Processed project'})).projectId;
      assert.equal((await open(format6File)).project.projectId, format6Id);
      const call = rpc(server, format6Id);
      const apply = sequenceEdit(call, format6Id);
      const {id: assetId} = await call<RecordIdentity>('asset.import', {projectId: format6Id, name: 'Reverse source.mp4',
        mimeType: 'video/mp4', dataBase64: readFileSync(source).toString('base64')});
      await apply('sequence.board.edit', {kind: 'board-root-create', name: 'Synthetic sequence', position: {x: 0, y: 0}});
      await apply('sequence.timeline.edit', {kind: 'insert-asset', assetId, trackId: null, startFrame: 0});
      const {timeline} = await call<{timeline: {clips: {id: string; assetId: string}[]}}>('project.get', {projectId: format6Id});
      const clip = timeline.clips.find(item => item.assetId === assetId);
      assert.ok(clip);
      await apply('sequence.timeline.edit', {kind: 'clip-speed', clipId: clip.id,
        setting: {speed: {kind: 'constant', rate: {numerator: 1, denominator: 1}}, direction: 'reverse',
          pitchShift: false, interpolation: 'off'}});
      const item = async (): Promise<Partial<SpeedProcessingItem>> => {
        const result = timelineProcessingResponseSchemas['timeline.processing.list'].parse(
          await call('timeline.processing.list', {projectId: format6Id}));
        return result.items.find(row => row.clipId === clip.id && row.kind === 'reverse') ?? {};
      };
      const ready = await settled(item, row => row.status === 'ready' || row.status === 'failed', 'real reverse proxy');
      const taskId = ready.taskId;
      assert.ok(taskId);
      assert.equal(ready.status, 'ready', ready.reason);
      inspect(format6Id, db => {
        assert.equal(db.prepare('PRAGMA project.user_version').get()?.user_version, FORMAT6_PROJECT_SCHEMA_VERSION);
        assert.equal(db.prepare('SELECT state FROM main.timeline_processing_tasks WHERE id=?').get(taskId)?.state, 'ready');
      });
      beforeDowngrade = libraryState();
      // v0.5.3's app library contract is deliberately frozen at v4.
      assert.equal(beforeDowngrade.version, 4);
      assert.deepEqual(beforeDowngrade.processingProjectIndex, []);
    });

    const format6Bytes = readFileSync(format6File);
    delete process.env.MIOON_FORMAT6_DEV;
    await withHost(startPrior, options, async ({server, open}) => {
      assert.deepEqual(libraryState(), beforeDowngrade);
      const projectId = format5Project.id;
      assert.equal((await open(format5File)).project.projectId, projectId);
      assert.deepEqual((await rpc(server, projectId)<{project: typeof format5Project}>('project.get', {projectId})).project,
        format5Project);
      await assert.rejects(open(format6File), (error: unknown) => {
        assert.deepEqual(releasedOpenFailure(error), {code: 'PROJECT_FORMAT_NEWER', database: 'project',
          formatVersion: FORMAT6_PROJECT_SCHEMA_VERSION, supportedFormatVersion: FORMAT5_PROJECT_SCHEMA_VERSION});
        return true;
      });
      assert.deepEqual(readFileSync(format6File), format6Bytes);
    }, true);
  } finally {
    if (originalGate === undefined) delete process.env.MIOON_FORMAT6_DEV;
    else process.env.MIOON_FORMAT6_DEV = originalGate;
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

const limitFixtureDate = '2026-01-01T00:00:00.000Z';
const renderFixtureHash = 'a'.repeat(64);
const limitFixtureCount = 100;
const limitFixtureFrames = 18_000;
type LimitFixtureStore = ReturnType<typeof currentKernel.createProjectStore>;
type LimitFixtureRender = Render & {snapshot: {timeline: {durationFrames: number; clips: JsonObject[];
  subtitles: {cues: unknown[]}}; assets: unknown[]; colourPlan?: unknown; audioRoleProfile?: unknown; volumeEnvelopeProfile?: unknown}};

/** Metadata-only sources: the production admission transaction runs, but these
 * long timelines never start an encoder. The frozen source data is all that
 * the old retained-row readers need. */
function seedRenderLimitTimeline(store: LimitFixtureStore, durationFrames: number): void {
  const {projectId} = store, timelineId = randomUUID(), rootId = randomUUID(), mainId = randomUUID(), trackId = randomUUID();
  const clipFrames = limitFixtureFrames / limitFixtureCount;
  store.tx(() => {
    store.put('projects', {id: projectId, name: 'Render limit fixture', description: '', revision: 1,
      createdAt: limitFixtureDate, updatedAt: limitFixtureDate});
    store.put('nodes', {id: rootId, projectId, type: 'sequence_root', name: 'Synthetic sequence', position: {x: 0, y: 0},
      createdAt: limitFixtureDate});
    const clips: Format5Clip[] = Array.from({length: limitFixtureCount}, (_, index) => {
      const assetId = randomUUID(), startFrame = index * clipFrames, relativePath = 'media/source-' + index + '.mp4';
      store.put('assets', {id: assetId, projectId, name: 'Synthetic video ' + index, mimeType: 'video/mp4', duration: 7,
        sha256: renderFixtureHash, sizeBytes: 1024, width: 720, height: 1280, hasAudio: true, hasVideo: true, referenceRevision: 1,
        reference: {pathForm: 'relative', path: relativePath, volume: null, sizeBytes: 1024, mtimeMs: 0,
          sampledSha256: renderFixtureHash, fullSha256: renderFixtureHash}, createdAt: limitFixtureDate});
      return {id: randomUUID(), trackId, name: 'Synthetic clip ' + index, assetId, startFrame,
        durationFrames: index === limitFixtureCount - 1 ? durationFrames - startFrame : clipFrames,
        sourceInFrame: 0, rect: {x: 0, y: 0, width: 720, height: 1280}, gain: 1, sourceState: 'ready', anchor: null,
        colour: {profileId: 'mioon-rec709-sdr-clip-v1', look: null,
          source: {profileId: 'rec709-yuv-sdr-v1', assetSha256: renderFixtureHash, streamIndex: 0, range: 'limited',
            declaredBy: 'user', declaredAt: limitFixtureDate}},
        ...(index === 0 ? {
          audioRole: 'human' as const,
          volumeEnvelope: {profileId: 'mioon-clip-linear-attenuation-v1', points: [{frame: 0, multiplier: 0.8}]},
        } : {})};
    });
    store.put('timelines', {id: timelineId, projectId, revision: 1, fps: 30, width: 720, height: 1280, durationFrames,
      createdAt: limitFixtureDate, updatedAt: limitFixtureDate, mainTrack: {trackId: mainId, sequenceNodeId: rootId},
      tracks: [{id: mainId, name: 'V1', kind: 'video', orderIndex: 0, hidden: false, muted: false},
        {id: trackId, name: 'V2', kind: 'video', orderIndex: 1, hidden: false, muted: false}], clips,
      subtitles: {profileId: 'bottom_cjk_v1', cues: clips.map(({startFrame}, index) =>
        ({id: randomUUID(), text: 'Cue ' + index, startFrame, durationFrames: 30, anchor: null}))}});
    store.db.prepare('INSERT INTO project.sequence_sync_state(timelineId,projectId,sequenceNodeId,revision,baseline) VALUES(?,?,?,?,?)')
      .run(timelineId, projectId, rootId, 1, JSON.stringify({version: 1, board: [], track: []}));
  });
}

function writeLimitFixtureRender(store: LimitFixtureStore, input: ReturnType<typeof renderLimitInput>, writer: typeof createTimelineServices): LimitFixtureRender {
  const handler = writer(store as unknown as Parameters<typeof writer>[0], {
    required: (table, id) => {assert.ok(store.get(table as Parameters<LimitFixtureStore['get']>[0], id));},
    check: (timeline, revision) => {assert.equal(timeline.revision, revision);},
    hash: timelineSnapshotHash, now: () => limitFixtureDate,
    exportAdmission: {render: () => {throw new Error('Format 5 uses its native render admission');}},
  }).handlers['timeline.render']!;
  const render = handler(input as Parameters<typeof handler>[0], {outputLocale: 'en'}) as LimitFixtureRender;
  assert.equal(render.status, 'queued');
  return render;
}

function renderLimitInput(projectId: string, purpose: 'preview' | 'export') {
  return {projectId, purpose, requestId: randomUUID(), expectedRevision: 1};
}

function renderLimitRecords(db: Pick<DatabaseSync, 'prepare'>) {
  return {
    exports: db.prepare('SELECT id, data FROM main.exports ORDER BY id').all(),
    receipts: db.prepare('SELECT requestId, requestHash, response FROM main.timeline_requests ORDER BY requestId').all(),
    locale: db.prepare("SELECT * FROM main.idempotency WHERE scope LIKE 'output-locale:%'").all(),
  };
}

function fileTreeAt(directory: string): string[] {
  return existsSync(directory) ? readdirSync(directory, {recursive: true, encoding: 'utf8'}).sort() : [];
}

type DeliveryView = Extract<LocalDeliveryEnvelope,{supported:true}>;
function localDelivery(server: Server, projectId: string) {
  const url = server.url + projectApiPath(projectId, 'local-delivery');
  return async <T = DeliveryView>(route = '', input?: object): Promise<T> => {
    const response = await fetch(url + (input ? route : '?projectId=' + projectId), {signal:AbortSignal.timeout(30_000),
      headers:{authorization:'Bearer ' + server.token,'content-type':'application/json'},
      ...(input ? {method:'POST',body:JSON.stringify(input)} : {})});
    const packet = await response.json() as {ok:boolean;data:T;error?:{code:string;details:unknown}};
    if (!packet.ok) throw Object.assign(Error(`local delivery ${route} returned ${response.status} ${packet.error?.code}`),
      {status:response.status,code:packet.error?.code,details:packet.error?.details});
    return packet.data;
  };
}

function deliveryAuthority({workspaceScope,instanceId,projectId}: DeliveryView) {
  return {workspaceScope,instanceId,projectId};
}

function intentAuthority(view: DeliveryView) {
  assert.ok(view.intent);
  return {...deliveryAuthority(view),intentId:view.intent.intentId,expectedIntentRevision:view.intentRevision};
}

function prepareDelivery(delivery: ReturnType<typeof localDelivery>, view: DeliveryView, timelineId: string, input: LocalDeliveryRenderInput) {
  return delivery('/prepare',{...deliveryAuthority(view),expectedIntentRevision:view.intentRevision,expectedIntentId:view.intent?.intentId??null,
    intentId:randomUUID(),timelineId,baseRevision:input.expectedRevision,draft:null,input});
}

async function retainedLocalDeliveryRoundTrip(t: TestContext, startWriter: Start, options: ServerOptions, root: string,
  newStore: (file:string)=>LimitFixtureStore) {
  const source = path.join(root,'Short sound.mp4');
  await exec(process.env.MIOON_FFMPEG_PATH || 'ffmpeg', ['-v','error','-f','lavfi','-i','color=s=96x64:r=30:d=0.5',
    '-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=0.5','-c:v','libx264','-threads:v','1',
    '-pix_fmt','yuv420p','-c:a','aac','-shortest',source],{timeout:30_000,env:testEnv()});
  for (const discard of [false,true]) await t.test(discard ? 'explicit discard before a new export' : 'direct replacement by a new export', async () => {
    const file = fixtureProjectFile(options.projectsDir!,discard ? 'Discard oversized delivery' : 'Replace oversized delivery');
    const store = newStore(file), {projectId} = store, longClipId = randomUUID();
    const timelineId = randomUUID(), rootId = randomUUID(), mainTrack = randomUUID(), trackId = randomUUID();
    const media = path.join(path.dirname(file),'media');
    const at = limitFixtureDate;
    try {
      mkdirSync(media,{mode:0o700});
      store.tx(()=>{
        store.put('projects',{id:projectId,name:'Old local delivery',description:'',revision:1,createdAt:at,updatedAt:at});
        store.put('nodes',{id:rootId,projectId,type:'sequence_root',name:'Synthetic sequence',position:{x:0,y:0},createdAt:at});
        const clips = [{name:'Short.mp4',mimeType:'video/mp4',bytes:readFileSync(source),hasAudio:true,width:96,height:64},
          {name:'Still.png',mimeType:'image/png',bytes:png({width:8,height:8}),hasAudio:false,width:8,height:8}].map((asset,index)=>{
          const {bytes,name,mimeType,hasAudio,width,height} = asset;
          const assetId = randomUUID(), sourceFile=path.join(media,name), sha256=createHash('sha256').update(bytes).digest('hex');
          writeFileSync(sourceFile,bytes,{mode:0o600});
          store.put('assets',{id:assetId,projectId,name,mimeType,hasAudio,hasVideo:true,width,height,sha256,sizeBytes:bytes.length,
            duration:hasAudio?0.5:null,referenceRevision:1,reference:{pathForm:'relative',path:'media/'+name,volume:null,sizeBytes:bytes.length,
              mtimeMs:mediaMtimeMs(lstatSync(sourceFile,{bigint:true})),sampledSha256:sha256,fullSha256:sha256},createdAt:at});
          return {id:index===1?longClipId:randomUUID(),trackId,assetId,name,startFrame:index===1?12:0,durationFrames:index===1?17_989:12,
            sourceInFrame:0,gain:1,sourceState:'ready',anchor:null,rect:{x:0,y:0,width:720,height:1280},...(hasAudio?{audioRole:'human'}:{})};
        });
        store.put('timelines',{id:timelineId,projectId,revision:1,fps:30,width:720,height:1280,durationFrames:18_001,createdAt:at,updatedAt:at,
          mainTrack:{trackId:mainTrack,sequenceNodeId:rootId},tracks:[{id:mainTrack,name:'V1',kind:'video',orderIndex:0,hidden:false,muted:false},
            {id:trackId,name:'V2',kind:'video',orderIndex:1,hidden:false,muted:false}],clips});
        store.db.prepare('INSERT INTO project.sequence_sync_state(timelineId,projectId,sequenceNodeId,revision,baseline) VALUES(?,?,?,?,?)')
          .run(timelineId,projectId,rootId,1,JSON.stringify({version:1,board:[],track:[]}));
      });
    } finally {store.close();}
    const oldRequest = {...renderLimitInput(projectId,'export'),purpose:'export' as const};
    const oldRequestId = oldRequest.requestId;
    type Timeline = {id:string;revision:number;durationFrames:number};
    const readTimeline = async (call: ReturnType<typeof rpc>) => (await call<{timeline:Timeline}>('project.get',{projectId})).timeline;
    const oldHistory = (db: Pick<DatabaseSync,'prepare'>) => ({
      export:db.prepare("SELECT data FROM main.exports WHERE json_extract(data,'$.requestId')=?").get(oldRequestId)?.data,
      receipt:db.prepare('SELECT response FROM main.timeline_requests WHERE requestId=?').get(oldRequestId)?.response,
    });
    await withHost(startWriter, options, async host => {
      await host.open(file);
      const delivery = localDelivery(host.server,projectId);
      const prepared = await prepareDelivery(delivery,await delivery(),timelineId,oldRequest);
      assert.equal(prepared.intent?.outcome.status,'pending');
      await assert.rejects(delivery('/execute',intentAuthority(prepared)),{status:503,code:'LOCAL_DELIVERY_STORAGE_UNAVAILABLE'});
      assert.ok(host.inspect(projectId,oldHistory).receipt);
    },true);
    const directories = serverAppDirectories(options.dataDir!,{projectsDir:options.projectsDir!});
    const offline = currentKernel.openProjectStore({projectFile:file,locate:id=>projectLocation(directories,id)});
    const readSlot = (db: Pick<DatabaseSync,'prepare'>) => db.prepare('SELECT * FROM main.local_delivery_drafts').get();
    const {historical,oldSlot} = (()=>{
      try {return {historical:oldHistory(offline.db),oldSlot:readSlot(offline.db)};}
      finally {offline.close();}
    })();
    assert.ok(historical.export && historical.receipt && oldSlot);
    await withHost(startServer, options, async host => {
      await host.open(file);
      const read = rpc(host.server,projectId),delivery = localDelivery(host.server,projectId);
      const view = await delivery();
      assert.equal(view.intent?.input.requestId,oldRequestId);
      const outcome = {status:'failed',code:'TIMELINE_LIMIT',details:{limit:'durationFrames',actual:18_001,maximum:18_000}};
      assert.deepEqual(view.intent?.outcome,outcome);
      const {intentId} = intentAuthority(view);
      assert.deepEqual(await delivery('/check',{...deliveryAuthority(view),intentId}),{projectId,intentId,...outcome});
      await assert.rejects(delivery('/recover',intentAuthority(view)),{status:409,code:'TIMELINE_LIMIT'});
      assert.deepEqual(host.inspect(projectId,readSlot),oldSlot);
      assert.deepEqual(host.inspect(projectId,oldHistory),historical);
      await sequenceEdit(read,projectId)('sequence.action.edit',{kind:'remove',clipId:longClipId});
      const timeline = await readTimeline(read);
      assert.equal(timeline.durationFrames,12);
      const fields = {projectId,expectedRevision:timeline.revision,exportSettings:timelineExportFloatSettingsSchema.parse({
        profileId:'mp4_h264_float_checked_v2',resolution:'short_360',rateControl:{mode:'crf',quality:'standard'},
      })};
      const checked = await read<{status:string;snapshotHash:string}>('timeline.export.preflight',fields);
      assert.equal(checked.status,'ready');
      const afterEdit = await delivery();
      assert.deepEqual(afterEdit.intent?.outcome,outcome);
      assert.equal(afterEdit.intentTargetStatus,'changed');
      const slot = discard ? await delivery('/discard-intent',intentAuthority(afterEdit)) : afterEdit;
      if (discard) assert.equal(slot.intent,null);
      const input = {...fields,purpose:'export' as const,requestId:randomUUID(),preflightSnapshotHash:checked.snapshotHash};
      const prepared = await prepareDelivery(delivery,slot,timeline.id,input);
      assert.notEqual(prepared.intent?.intentId,intentId);
      const result = await delivery<LocalDeliveryExecution>('/execute',intentAuthority(prepared));
      assert.ok(result.envelope.supported && result.envelope.intent?.outcome.status==='accepted');
      const {exportId} = result.envelope.intent.outcome;
      const finished = await settled(() => read<Render>('export.get',{exportId}),
        value=>value.status==='succeeded'||value.status==='failed','new short export');
      assert.equal(finished.status,'succeeded',finished.error?.code);
      assert.ok(finished.assetId);
      assert.match(await mediaDigest(host.server,projectId,finished.assetId,'new short export'),/^[0-9a-f]{64}$/u);
      assert.deepEqual(host.inspect(projectId,oldHistory),historical);
    });
  });
}

export async function format5RenderLimitRoundTrip(t: TestContext, release: Release, root: string): Promise<void> {
  const {startServer: startPrior} = await release.load('apps/server/src/index.ts') as {startServer: Start};
  const {isTimelineRenderRecordFor: validatePrior} = await release.load('packages/business/src/timeline-record-format.ts') as
    {isTimelineRenderRecordFor: RenderValidator};
  const options: ServerOptions = {dataDir: path.join(root, 'app'), projectsDir: path.join(root, 'projects'),
    port: 0, localDraftChannel: 'development', comfyModule: 'skip', projectFormatForTest: FORMAT5_PROJECT_SCHEMA_VERSION};
  const directories = serverAppDirectories(options.dataDir!, {projectsDir: options.projectsDir!});
  const locate = (id: string) => projectLocation(directories, id);
  const previousTripped = ['v0.5.0', 'v0.5.1', 'v0.5.2'].includes(release.tag);
  const writerBase = path.join(root, 'historical-writer');
  if (!previousTripped) mkdirSync(writerBase);
  const poisonRelease = previousTripped ? release : prepareDowngradeRelease(writerBase, 'v0.5.1');
  const {createProjectStore: createPriorStore} = await poisonRelease.load('packages/business/src/project-file/store.ts') as
    {createProjectStore: typeof currentKernel.createProjectStore};
  const {createTimelineServices: writePriorRender} = await poisonRelease.load('packages/business/src/timeline.ts') as
    {createTimelineServices: typeof createTimelineServices};
  const newStore = (projectFile: string, create = currentKernel.createProjectStore) =>
    create({projectFile, locate, targetFormat: FORMAT5_PROJECT_SCHEMA_VERSION});
  const directHostRead = async (host: Host, file: string, projectId: string) => {
    assert.equal((await host.open(file)).project.projectId, projectId);
    return rpc(host.server, projectId);
  };

  await t.test('last release reads the exact frame, clip, asset and subtitle limits', async () => {
    const file = fixtureProjectFile(directories.projectsDir, 'Render at limit');
    const store = newStore(file), {projectId} = store;
    const input = renderLimitInput(projectId, 'export');
    let accepted: LimitFixtureRender;
    try {
      seedRenderLimitTimeline(store, limitFixtureFrames);
      accepted = writeLimitFixtureRender(store, input, createTimelineServices);
      const {snapshot} = accepted;
      assert.deepEqual([snapshot.timeline.durationFrames, snapshot.timeline.clips.length, snapshot.assets.length,
        snapshot.timeline.subtitles.cues.length], [18_000, 100, 100, 100]);
      assert.ok(snapshot.colourPlan && snapshot.audioRoleProfile && snapshot.volumeEnvelopeProfile);
      // Mark the test outcome terminal before a host can start an encoder. The
      // snapshot and acknowledgement are exactly what production wrote.
      store.put('exports', {...accepted, status: 'failed', error: {code: 'EXPORT_FAILED', message: 'Fixture did not encode'}});
    } finally {store.close();}
    await withHost(startPrior, options, async host => {
      const read = await directHostRead(host, file, projectId);
      verifyStoredRender(host, validatePrior, projectId, accepted.id);
      const finished = await read<Render>('export.get', {exportId: accepted.id});
      assert.equal(finished.id, accepted.id);
      assert.equal(finished.status, 'failed');
      includes((await read<{exports: RecordIdentity[]}>('project.get', {projectId})).exports, accepted.id, 'at-limit export list');
      assert.deepEqual(await read('timeline.render', input), publicValue(accepted));
    }, true);
  });

  await t.test('one frame over the limit is refused before both preview and export write anything', async () => {
    const file = fixtureProjectFile(directories.projectsDir, 'Render over limit');
    const store = newStore(file), {projectId} = store;
    try {seedRenderLimitTimeline(store, limitFixtureFrames + 1);}
    finally {store.close();}
    await withHost(startServer, options, async host => {
      const read = await directHostRead(host, file, projectId), locations = locate(projectId);
      const readRows = () => host.inspect(projectId, renderLimitRecords);
      const readFiles = () => [locations.localDir, locations.tempDir, locations.cacheDir, path.dirname(file)].map(fileTreeAt);
      const before = readRows(), filesBefore = readFiles();
      assert.deepEqual(before, {exports: [], receipts: [], locale: []});
      await assert.rejects(read('timeline.export.preflight', {projectId, expectedRevision: 1,
        exportSettings: {profileId: 'mp4_h264_float_checked_v2', resolution: 'short_360',
          rateControl: {mode: 'crf', quality: 'standard'}}}), (error: unknown) => {
        assert.ok(error instanceof Error && 'status' in error && 'code' in error && 'details' in error);
        assert.equal(error.status, 409);
        assert.equal(error.code, 'TIMELINE_LIMIT');
        const {limit, actual, maximum} = error.details as JsonObject;
        assert.deepEqual({limit, actual, maximum}, {limit: 'durationFrames', actual: 18_001, maximum: 18_000});
        return true;
      });
      for (const purpose of ['preview', 'export'] as const) {
        const input = renderLimitInput(projectId, purpose);
        await assert.rejects(read('timeline.render', input), (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.ok('status' in error && 'code' in error && 'details' in error && 'remoteMessage' in error);
          assert.equal(error.status, 409);
          assert.equal(error.code, 'TIMELINE_LIMIT');
          const {limit, actual, maximum, mutationOutcome, requestId} = error.details as JsonObject;
          assert.deepEqual({limit, actual, maximum, mutationOutcome, requestId},
            {limit: 'durationFrames', actual: 18_001, maximum: 18_000, mutationOutcome: 'not_applied', requestId: input.requestId});
          assert.match(String(error.remoteMessage), /时间线长 10:01，超过 10 分钟/u);
          return true;
        });
      }
      const request = renderLimitInput(projectId, 'export');
      const {url, token} = host.server;
      const headers = {authorization: 'Bearer ' + token, 'content-type': 'application/json'};
      const raw = await fetch(url + projectRpcPath(projectId), {method: 'POST', headers,
        body: JSON.stringify({operation: 'timeline.render', input: request})});
      assert.equal(raw.status, 409);
      const expected = await raw.json();
      const env = {...testEnv(), MIOON_BASE_URL: url, MIOON_TOKEN: token};
      const cwd = path.resolve(import.meta.dirname, '../..');
      await assert.rejects(exec(process.execPath, ['apps/cli/src/index.ts', 'timeline', 'render', '--input', JSON.stringify(request)],
        {cwd, env, encoding: 'utf8', timeout: 15_000}), (error: unknown) => {
        const failure = error as {code?: unknown; stdout?: string};
        assert.equal(failure.code, 3);
        assert.deepEqual(JSON.parse(failure.stdout ?? ''), expected);
        return true;
      });
      const client = new Client({name: 'render-limit-guard', version: '1.0.0'});
      try {
        await client.connect(new StdioClientTransport({command: process.execPath, args: ['apps/mcp/src/index.ts'], cwd, env}));
        const result = await client.callTool({name: 'timeline_render', arguments: request}, undefined, {timeout: 15_000});
        assert.equal(result.isError, true);
        assert.deepEqual(result.structuredContent, expected);
      } finally {await client.close();}

      const deliveryUrl = url + projectApiPath(projectId, 'local-delivery');
      const local = await fetch(deliveryUrl + '?projectId=' + projectId, {headers});
      assert.equal(local.status, 200);
      const {data: {workspaceScope, instanceId, intentRevision}} = await local.json() as
        {data: {workspaceScope: string; instanceId: string; intentRevision: number}};
      const {timeline} = await read<{timeline: {id: string}}>('project.get', {projectId});
      const prepared = await fetch(deliveryUrl + '/prepare', {method: 'POST', headers, body: JSON.stringify({
        projectId, workspaceScope, instanceId, expectedIntentRevision: intentRevision, expectedIntentId: null,
        intentId: randomUUID(), timelineId: timeline.id, baseRevision: 1, draft: null, input: request,
      })});
      assert.equal(prepared.status, 409);
      const failure = await prepared.json() as {error: {code: string; details: {limit: string; actual: number; maximum: number}}};
      assert.equal(failure.error.code, 'TIMELINE_LIMIT');
      assert.deepEqual([failure.error.details.limit, failure.error.details.actual, failure.error.details.maximum], ['durationFrames', 18_001, 18_000]);
      const afterLocal = await fetch(deliveryUrl + '?projectId=' + projectId, {headers});
      const localState = await afterLocal.json() as {data: {intent: unknown; intentRevision: number}};
      assert.deepEqual([localState.data.intent, localState.data.intentRevision], [null, intentRevision]);
      assert.deepEqual(readRows(), before);
      assert.deepEqual(readFiles(), filesBefore, 'render admission did not create stages, sidecars or publication intents');
    });
    await withHost(startPrior, options, async host => {
      const read = await directHostRead(host, file, projectId);
      assert.deepEqual((await read<{exports: Render[]}>('project.get', {projectId})).exports, []);
    }, true);
  });

  await t.test('old oversized writes reopen as failed without altering either record', async () => {
    const file = fixtureProjectFile(directories.projectsDir, 'Old oversized render');
    const store = newStore(file, createPriorStore), {projectId} = store;
    const inputs = [renderLimitInput(projectId, 'export'), renderLimitInput(projectId, 'preview')];
    let accepted: LimitFixtureRender[], stored: ReturnType<typeof renderLimitRecords>;
    try {
      seedRenderLimitTimeline(store, limitFixtureFrames + 1);
      accepted = inputs.map(input => writeLimitFixtureRender(store, input, writePriorRender));
      for (const record of accepted) assert.equal(record.snapshot.timeline.durationFrames, 18_001);
      // Keep one queued record to model an exit before the worker started
      // and one terminal record to model a previous render failure.
      store.put('exports', {...accepted[1]!, status: 'failed', error: {code: 'EXPORT_FAILED', message: 'Historical failure'}});
      stored = renderLimitRecords(store.db);
      assert.equal(stored.exports.length, 2);
      assert.equal(stored.receipts.length, 2);
    } finally {store.close();}
    const readRecovered = async (host: Host) => {
      const read = await directHostRead(host, file, projectId);
      const retainedLimit = {status: 409, code: 'TIMELINE_LIMIT', details: {
        limit: 'durationFrames', actual: 18_001, maximum: 18_000, maxClips: 100, maxDurationFrames: 18_000,
      }};
      const {exports} = await read<{exports: Render[]}>('project.get', {projectId});
      assert.deepEqual(exports.map(item => [item.id, item.status, item.error?.code]).sort(),
        accepted.map(record => [record.id, 'failed', 'TIMELINE_LIMIT']).sort());
      for (const [index, record] of accepted.entries()) {
        const input = inputs[index]!;
        const target = {projectId, exportId: record.id};
        const disclosed = await read<Render & {url: string | null}>('export.get', {exportId: record.id});
        assert.deepEqual([disclosed.id, disclosed.status, disclosed.error?.code, disclosed.assetId, disclosed.url],
          [record.id, 'failed', 'TIMELINE_LIMIT', null, null]);
        assert.equal(Object.hasOwn(disclosed, 'snapshot'), false, 'the persisted oversized snapshot is never disclosed as executable');
        await assert.rejects(read('timeline.render', input), retainedLimit, 'exact replay must not claim the original request never applied');
        await assert.rejects(read('timeline.render', {...input, expectedRevision: input.expectedRevision + 1}),
          {status: 409, code: 'IDEMPOTENCY_CONFLICT'});
        for (const operation of ['export.activity.get', 'export.output.get', 'export.cancel'])
          await assert.rejects(read(operation, target), retainedLimit);
      }
      if (!host.prior) host.inspect(projectId, db => {
        const store = registeredProjectStoreForDatabase(db);
        assertProjectStore(store);
        const background = createProjectBackgroundState(store);
        const ref = {kind: 'export' as const, taskId: accepted[0]!.id};
        assert.equal(background.snapshot().some(task => task.taskId === ref.taskId), false, 'startup does not index the retained queued task as unfinished');
        const projected = background.preview([ref]).find(task => task.taskId === ref.taskId);
        assert.ok(projected);
        assert.deepEqual([projected.classification, projected.keepAlive, projected.reason], ['terminal', false, 'TIMELINE_LIMIT']);
        const outputGuards = {
          isTimelineRenderRecord: (value: unknown, input: Readonly<Record<string, unknown>>) => isTimelineRenderRecordFor(db, value, input),
          readOwnedAsset: () => assert.fail('a retained oversized render must be rejected before resolving an output asset'),
        };
        assert.throws(() => readTimelineExportOutput(db, {projectId, exportId: ref.taskId}, outputGuards), retainedLimit);
        assert.equal(readTimelineExportOutput(db, {projectId: randomUUID(), exportId: ref.taskId}, outputGuards), null,
          'another project cannot observe the retained refusal');
      });
      assert.deepEqual(host.inspect(projectId, renderLimitRecords), stored, 'the historical exports and immutable receipts are unchanged');
    };
    await withHost(startPrior, options, async host => {
      if (previousTripped)
        await assert.rejects(host.open(file), {code: 'WORKSPACE_AUDIO_ROLE_INVALID'});
      else await readRecovered(host);
    }, true);
    await withHost(startServer, options, readRecovered);

    // Unreleased opacity candidates must still fail closed even when the
    // surrounding record would otherwise be recoverable by its size alone.
    const invalidStore = currentKernel.openProjectStore({projectFile: file, locate});
    try {
      const invalid = structuredClone(accepted[0]!);
      invalid.snapshot.timeline.clips[0]!.opacityEnvelope = {profileId: 'mioon-clip-linear-opacity-v1', points: [{frame: 0, opacity: 0.5}]};
      invalidStore.put('exports', {...invalid, id: randomUUID(), requestId: randomUUID(), status: 'failed',
        error: {code: 'EXPORT_FAILED', message: 'Fixture with disallowed opacity evidence'}});
    } finally {invalidStore.close();}
    await withHost(startServer, options, async host => {
      await assert.rejects(host.open(file), {code: 'WORKSPACE_OPACITY_INVALID'});
    });
  });
  await t.test('old local delivery can be discarded or replaced after shortening the timeline', async sub => {
    const {startServer: startWriter} = await poisonRelease.load('apps/server/src/index.ts') as {startServer: Start};
    await retainedLocalDeliveryRoundTrip(sub, startWriter, options, root, file=>newStore(file,createPriorStore));
  });
}
