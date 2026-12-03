import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, readdirSync, renameSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync, writeSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createFcpExportServices} from '../packages/business/src/fcp-export.ts';
import {captureAppleDouble} from '../packages/business/src/apple-double.ts';
import {clearFcpPackage, createFcpCleanupJournals} from '../packages/business/src/fcp-export-cleanup.ts';
import {createProjectStore, openProjectStore} from '../packages/business/src/project-file/store.ts';
import {createProjectAssetReferenceServices} from '../packages/business/src/project-asset-references.ts';
import {readFormat5TimelineRecord} from '../packages/business/src/project-file/format5-timeline.ts';
import {CLIP_TRANSITION_PROFILE} from '../packages/contracts/src/timeline-clip-transition.ts';
import {createProjectServiceApplication} from '../packages/business/src/project-service-application.ts';
import {openAppLibrary} from '../packages/business/src/app-db/index.ts';
import {createServices} from '../packages/business/src/services.ts';
import {fcpExportSchemas} from '../packages/contracts/src/fcp-export.ts';
import type {FcpExportGetOutput, FcpExportOperation} from '../packages/contracts/src/fcp-export.ts';
import type {FcpContentProof} from '../packages/contracts/src/fcp-export-recovery.ts';
import {appleDoubleFixture} from './helpers/apple-double-fixture.ts';
import {mountProjectVolumeFixture} from './helpers/project-volume-fixture.ts';
import {testEnv} from './helpers/test-env.ts';
import {findFcpReleaseRevision, prepareFcpRelease} from './helpers/fcp-release-fixture.ts';

type FcpRpc<Op extends FcpExportOperation> = typeof fcpExportSchemas[Op];
type FcpExportInput<Op extends FcpExportOperation> = FcpRpc<Op>['input']['_input'];
type FcpExportOutput<Op extends FcpExportOperation> = ReturnType<FcpRpc<Op>['output']['parse']>;

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8JkyoAAAAASUVORK5CYII=', 'base64');
const time = '2026-01-01T00:00:00.000Z';

async function fixture(t: test.TestContext, {large = false, external = false, padding}: {large?: boolean; external?: boolean; padding?: number} = {}) {
  const directory = mkdtempSync(path.join(realpathSync(tmpdir()), 'mioon-fcp-'));
  const projectDir = path.join(directory, 'project');
  mkdirSync(projectDir);
  const projectId = randomUUID();
  const projectFile = path.join(projectDir, 'Synthetic.mioon');
  const locations = {localDir: path.join(directory, 'local'), cacheDir: path.join(directory, 'cache'), tempDir: path.join(directory, 'temp')};
  const dataDir = path.join(directory, 'app');
  const store = createProjectStore({projectId, projectFile, targetFormat: 5, locate: () => locations});
  const library = openAppLibrary({dataDir});
  const application = createProjectServiceApplication(library);
  type Core = ReturnType<typeof createFcpExportServices>;
  type Services = ReturnType<typeof createServices>;
  let service: Core | Services | undefined;
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    try {await service?.drain();} finally {store.close(); library.close();}
  };
  t.after(async () => {try {await close();} finally {rmSync(directory, {force: true, recursive: true});}});
  const paddingBytes = padding ?? (large ? 8 * 1024 * 1024 : 0);
  const bytes = paddingBytes ? Buffer.concat([png, Buffer.alloc(paddingBytes)]) : png;
  const media = path.join(external ? directory : projectDir, 'media');
  mkdirSync(media);
  if (external) library.outsidePaths.confirm({projectId, directory: media, confirmedAt: time});
  const references = createProjectAssetReferenceServices(store, application);
  const names = ['一号 #.png', '同内容.png', '离线.png'];
  const files = names.map(name => path.join(media, name));
  const assets = [];
  for (let index = 0; index < files.length; index++) {
    const name = names[index]!;
    const file = files[index]!;
    writeFileSync(file, bytes, {mode: 0o600});
    const {reference} = await references.referenceForImport(file);
    assets.push({id: randomUUID(), projectId, name, mimeType: 'image/png', hasAudio: false, width: 1, height: 1, duration: null,
      reference, referenceRevision: 1, sha256: reference.fullSha256, sizeBytes: reference.sizeBytes});
  }
  unlinkSync(files[2]!);
  const rootId = randomUUID(), trackId = randomUUID(), timelineId = randomUUID();
  const entries = assets.map((asset, index) => ({
    asset, nodeId: randomUUID(), clipId: randomUUID(), segmentGroupId: randomUUID(), index,
  }));
  const placeholder = {shotId: randomUUID(), clipId: randomUUID(), segmentGroupId: randomUUID()};
  const rect = {x: 0, y: 0, width: 720, height: 1280};
  store.tx(() => {
    store.put('projects', {id: projectId, name: '台词剪辑', revision: 1, createdAt: time, updatedAt: time});
    store.put('nodes', {id: rootId, projectId, type: 'sequence_root', name: 'Film', position: {x: 0, y: 0}, createdAt: time});
    store.put('shots', {id: placeholder.shotId, projectId, title: '未生成镜头', duration: 1, orderIndex: 0, selectedVersionId: null, createdAt: time, updatedAt: time});
    let previous = rootId;
    for (const entry of entries) {
      store.put('assets', entry.asset);
      store.put('nodes', {id: entry.nodeId, projectId, type: 'image', assetId: entry.asset.id, position: {x: 0, y: 0}, createdAt: time});
      store.put('edges', {id: randomUUID(), projectId, kind: 'sequence', source: previous, target: entry.nodeId, createdAt: time});
      previous = entry.nodeId;
    }
    store.put('edges', {id: randomUUID(), projectId, kind: 'sequence', source: previous, target: placeholder.shotId, createdAt: time});
    const clips = entries.map(entry => ({id: entry.clipId, trackId, name: entry.asset.name, startFrame: entry.index * 30,
      durationFrames: 30, sourceInFrame: 0, rect, gain: 1, assetId: entry.asset.id, sourceState: 'ready',
      sequenceSource: {kind: 'media', nodeId: entry.nodeId, segmentGroupId: entry.segmentGroupId}}));
    store.put('timelines', {id: timelineId, projectId, revision: 1, width: 720, height: 1280, fps: 30, durationFrames: 120,
      createdAt: time, updatedAt: time, mainTrack: {trackId, sequenceNodeId: rootId},
      tracks: [{id: trackId, name: 'V1', kind: 'video', orderIndex: 0, hidden: false, muted: false}],
      clips: [...clips, {id: placeholder.clipId, trackId, name: '未生成镜头', startFrame: 90, durationFrames: 30,
        sourceInFrame: 0, rect, gain: 1, assetId: null, versionId: null, jobId: null, sourceState: 'placeholder', sequenceSource: {
          kind: 'shot', nodeId: placeholder.shotId, segmentGroupId: placeholder.segmentGroupId, versionMode: 'follow'}}]});
    store.db.prepare('INSERT INTO project.sequence_sync_state(timelineId,projectId,sequenceNodeId,revision,baseline) VALUES(?,?,?,?,?)')
      .run(timelineId, projectId, rootId, 1, JSON.stringify({version: 1,
        board: [...entries.map(entry => ({kind: 'media', nodeId: entry.nodeId, assetId: entry.asset.id})),
          {kind: 'shot', nodeId: placeholder.shotId, selectedVersionId: null}],
        track: [...entries.map(entry => ({kind: 'media', nodeId: entry.nodeId, clipId: entry.clipId, assetId: entry.asset.id, segmentGroupId: entry.segmentGroupId})),
          {kind: 'shot', nodeId: placeholder.shotId, clipId: placeholder.clipId, segmentGroupId: placeholder.segmentGroupId,
            versionMode: 'follow', appliedVersionId: null}]}));
  });
  return {directory, projectDir, files, store, library, bytes, projectId, projectFile, locations, dataDir, close, outputDir: path.join(projectDir, '导出'),
    ordinary() {const services = createServices(store, new Map(), {application}); service = services; return services;},
    core(overrides?: Partial<Parameters<typeof createFcpExportServices>[1]>) {
      const core = createFcpExportServices(store, {...application, ...overrides}); service = core; return core;
    }};
}

async function settle(get: () => FcpExportGetOutput | Promise<FcpExportGetOutput>) {
  for (let retry = 0; retry < 300; retry++) {
    const status = await get();
    if (status.status !== 'running') return status;
    await delay(10);
  }
  assert.fail('FCP export did not settle');
}

test('FCP writes stills as video and reports anchors, transitions and mute in both media modes', async t => {
  const f = await fixture(t);
  const timeline = readFormat5TimelineRecord(f.store.db, 'project');
  assert.ok(timeline);
  const first = timeline.clips[0]!;
  const silentPicture = {...timeline.clips[1]!, name: 'Muted PNG', muted: true};
  const videoTrack = randomUUID(), audioTrack = randomUUID();
  const omittedAsset = randomUUID(), audioAsset = randomUUID();
  const supported = first.assetId!;
  const audioFile = path.join(f.projectDir, 'media', 'Stand-alone.wav');
  const wav = Buffer.alloc(44 + 96_000);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(48_000, 24);
  wav.writeUInt32LE(96_000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(96_000, 40);
  writeFileSync(audioFile, wav);
  const application = createProjectServiceApplication(f.library);
  const references = createProjectAssetReferenceServices(f.store, application);
  const {reference} = await references.referenceForImport(audioFile);
  f.store.put('assets', {id: audioAsset, projectId: f.projectId, name: 'Stand-alone.wav', mimeType: 'audio/wav', duration: 1,
    reference, referenceRevision: 1, sha256: reference.fullSha256, sizeBytes: reference.sizeBytes});
  f.store.put('assets', {id: omittedAsset, projectId: f.projectId, name: 'Omitted.webp', mimeType: 'image/webp'});
  const overlay = (name: string, startFrame: number, assetId: string) => ({id: randomUUID(), trackId: videoTrack, name,
    startFrame, assetId, sourceInFrame: 0, durationFrames: 12, rect: first.rect, gain: 1, sourceState: 'ready',
    anchor: startFrame === 0 ? {clipId: first.id, offsetFrames: 0} : null});
  const anchored = overlay('Anchored PNG', 0, supported);
  const transitionIn = {profileId: CLIP_TRANSITION_PROFILE, kind: 'wipeLeft', durationFrames: 6};
  const omitted = {...overlay('Omitted WebP', 12, omittedAsset), transitionIn};
  const afterOmitted = {...overlay('Cut after omitted', 24, supported), transitionIn};
  const retained = {...overlay('Retained transition', 36, supported), transitionIn};
  const audio = {...overlay('Stand-alone audio', 3, audioAsset), trackId: audioTrack, muted: true};
  f.store.put('timelines', {...timeline, tracks: [...timeline.tracks,
    {id: videoTrack, name: 'V2', kind: 'video', orderIndex: 1, hidden: false, muted: false},
    {id: audioTrack, name: 'A1', kind: 'audio', orderIndex: 2, hidden: false, muted: false},
  ], clips: [...timeline.clips.map(clip => clip.id === silentPicture.id ? silentPicture : clip), anchored, omitted, afterOmitted, retained, audio]});
  const {projectId} = f;
  const services = f.ordinary();
  for (const copyMedia of [true, false]) {
    const mode = copyMedia ? 'copy' : 'reference';
    const preview = fcpExportSchemas['export.fcpxml.preview'].output.parse(
      await services.call('export.fcpxml.preview', {projectId, copyMedia}));
    assert.deepEqual(preview.approximations.find(item => item.code === 'ANCHOR')?.clips.map(clip => clip.id), [anchored.id]);
    assert.deepEqual(preview.approximations.find(item => item.code === 'TRANSITION')?.clips.map(clip => clip.id), [retained.id]);
    assert.deepEqual(preview.approximations.find(item => item.code === 'MUTE')?.clips.map(clip => clip.id), [audio.id]);
    assert.deepEqual(preview.missing.find(item => item.code === 'UNSUPPORTED_MEDIA')?.clips.map(clip => clip.id), [omitted.id]);
    const start = fcpExportSchemas['export.fcpxml.start'].output.parse(await services.call('export.fcpxml.start',
      {projectId, requestId: `checklist-cuts-${mode}`, name: 'Checklist', copyMedia, destination: {kind: 'project'}}));
    const done = await settle(async () => fcpExportSchemas['export.fcpxml.get'].output.parse(
      await services.call('export.fcpxml.get', {projectId, ...start})));
    assert.equal(done.status, 'done', mode);
    const bundle = path.join(f.outputDir, done.result!.bundleName);
    assert.equal(existsSync(path.join(bundle, 'Media')), copyMedia, mode);
    const xml = readFileSync(path.join(bundle, 'Info.fcpxml'), 'utf8');
    assert.match(xml, /<video ref="r\d+" name="Muted PNG" offset="1s" start="0s" duration="1s"\/>/u, mode);
    assert.match(xml, /<video ref="r\d+" name="Anchored PNG" lane="1" offset="0s" start="0s" duration="12\/30s"/u, mode);
    assert.match(xml, /<asset-clip[^>]*name="Stand-alone audio"[^>]*><adjust-volume amount="-96dB"\/>/u);
    assert.equal(xml.match(/<transition name="Edge Wipe"/gu)?.length, 1);
    const manifest = JSON.parse(readFileSync(path.join(bundle, 'manifest.json'), 'utf8'));
    assert.deepEqual(manifest.approximations, preview.approximations);
    const checklist = readFileSync(path.join(bundle, 'missing.md'), 'utf8');
    assert.match(checklist, /Omitted WebP/u);
    assert.match(checklist, /静音（−96 dB）（1）\n  - Stand\\-alone audio · A1/u);
    assert.doesNotMatch(checklist, /Muted PNG|Cut after omitted/u);
  }
});

test('project RPC previews without writing and exports one copy for equal SHA-256 sources', async t => {
  const f = await fixture(t);
  const services = f.ordinary();
  const rpc = async <Op extends FcpExportOperation>(op: Op, input: FcpExportInput<Op>): Promise<FcpExportOutput<Op>> =>
    fcpExportSchemas[op].output.parse(await services.call(op, input)) as FcpExportOutput<Op>;
  const {projectId, bytes, outputDir} = f;
  const preview = await rpc('export.fcpxml.preview', {projectId, copyMedia: true});
  assert.deepEqual(preview.timeline, {width: 720, height: 1280, fps: 30, durationFrames: 120, clipCount: 4});
  assert.equal(preview.defaultName, '台词剪辑');
  assert.equal(preview.projectDestination.displayPath, outputDir);
  assert.equal(preview.mediaFiles, 1);
  assert.equal(preview.mediaBytes, bytes.length);
  assert.deepEqual(preview.missing.map(item => item.code).sort(), ['MEDIA_MISSING', 'PLACEHOLDER']);
  assert.equal(preview.missing.find(item => item.code === 'MEDIA_MISSING')?.clips[0]?.trackLabel, 'V1');
  assert.equal(existsSync(outputDir), false);
  assert.equal(f.store.list('exports', projectId).length, 0);
  mkdirSync(outputDir);
  mkdirSync(path.join(outputDir, '台词剪辑.fcpxmld'));
  const first = {projectId, requestId: 'fcp-test-1', name: preview.defaultName, copyMedia: true, destination: {kind: 'project'}} as const;
  const key = await rpc('export.fcpxml.start', first);
  assert.deepEqual(await rpc('export.fcpxml.start', first), key);
  await assert.rejects(rpc('export.fcpxml.start', {...first, copyMedia: false}), {code: 'IDEMPOTENCY_CONFLICT'});
  const get = {projectId, ...key};
  const done = await settle(() => rpc('export.fcpxml.get', get));
  assert.equal(done.status, 'done');
  assert.deepEqual(done.progress, {files: 1, totalFiles: 1, bytes: bytes.length, totalBytes: bytes.length});
  assert.equal(done.result?.bundleName, '台词剪辑 2.fcpxmld');
  assert.equal(done.result?.missingCount, 2);
  assert.deepEqual(readdirSync(path.join(outputDir, '台词剪辑.fcpxmld')), []);
  const bundle = path.join(outputDir, done.result!.bundleName);
  const names = readdirSync(path.join(bundle, 'Media'));
  assert.deepEqual(names, ['001_一号 #.png']);
  assert.deepEqual(readFileSync(path.join(bundle, 'Media', names[0]!)), bytes);
  const xml = readFileSync(path.join(bundle, 'Info.fcpxml'), 'utf8');
  assert.ok(xml.includes(pathToFileURL(path.join(bundle, 'Media', names[0]!)).href));
  assert.match(xml, /Offline_[^"]+\.png/u);
  const manifest = JSON.parse(readFileSync(path.join(bundle, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.missing, preview.missing);
  assert.deepEqual(manifest.approximations, preview.approximations);
  assert.deepEqual(manifest.media, [{file: 'Media/001_一号 #.png', sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length}]);
  assert.match(readFileSync(path.join(bundle, 'missing.md'), 'utf8'), /未生成的镜头[\s\S]+离线/u);
  assert.equal(services.fcpExport.completedBundle(get)?.path, bundle);
  assert.deepEqual(await rpc('export.fcpxml.cancel', get), {status: 'done'});
  assert.equal((await services.call('export.get', {exportId: key.exportId}) as {kind: string}).kind, 'fcpxml-export');

  const originalPreview = await rpc('export.fcpxml.preview', {projectId, copyMedia: false});
  assert.equal(originalPreview.mediaBytes, 0);
  assert.equal(originalPreview.mediaFiles, 0);
  const originalKey = await rpc('export.fcpxml.start', {...first, requestId: 'fcp-test-2', name: '../链接', copyMedia: false});
  const original = await settle(() => rpc('export.fcpxml.get', {projectId, ...originalKey}));
  assert.equal(original.status, 'done');
  const originalBundle = path.join(outputDir, original.result!.bundleName);
  assert.equal(existsSync(path.join(originalBundle, 'Media')), false);
  const originalXml = readFileSync(path.join(originalBundle, 'Info.fcpxml'), 'utf8');
  for (const file of f.files.slice(0, 2)) assert.ok(originalXml.includes(pathToFileURL(file).href));
  const parked = bundle + '.old';
  renameSync(bundle, parked);
  symlinkSync(parked, bundle);
  assert.equal(services.fcpExport.completedBundle(get), null);
});

test('directory capability is bound to the selected directory and retries keep that selection', async t => {
  const f = await fixture(t);
  const service = f.core();
  const {projectId} = f;
  const directory = path.join(f.directory, 'chosen');
  mkdirSync(directory);
  const info = lstatSync(directory, {bigint: true});
  const token = randomUUID();
  const input = {projectId, requestId: 'external-1', name: 'Export', copyMedia: false, destination: {kind: 'chosen', token}} as const;
  assert.throws(() => service.start(input), {code: 'NOT_WRITABLE'});
  assert.throws(() => service.chooseDestination({projectId: randomUUID(), token, directory, device: String(info.dev), inode: String(info.ino)}), {code: 'NOT_FOUND'});
  assert.throws(() => service.chooseDestination({projectId, token, directory, device: String(info.dev), inode: '0'}), {code: 'NOT_WRITABLE'});
  assert.deepEqual(service.chooseDestination({projectId, token, directory, device: String(info.dev), inode: String(info.ino)}),
    {token, displayPath: directory});
  const first = await settle(() => service.get({projectId, ...service.start(input)}));
  assert.equal(first.status, 'done');
  const secondId = service.start({...input, requestId: 'external-2'});
  assert.equal((await settle(() => service.get({projectId, ...secondId}))).result?.bundleName, 'Export 2.fcpxmld');
  const old = directory + '.old';
  renameSync(directory, old);
  mkdirSync(directory);
  const replacement = service.start({...input, requestId: 'external-3'});
  assert.deepEqual((await settle(() => service.get({projectId, ...replacement}))).error, {code: 'NOT_WRITABLE'});
  assert.deepEqual(readdirSync(directory), []);
  assert.equal(readdirSync(old).length, 2);
});

test('failure and cancel clean their incomplete packages and retain the original receipt', async t => {
  const f = await fixture(t, {large: true});
  let hook: () => void = () => {};
  let shortfall = 0;
  let beforeReserve: () => void = () => {};
  const service = f.core({
    assertMutationAllowed() {hook();},
    freeSpaceShortfall() {beforeReserve(); return shortfall;},
  });
  const input = {projectId: f.projectId, requestId: 'cancel-export', name: 'Partial', copyMedia: true, destination: {kind: 'project'}} as const;
  const scope = {projectId: f.projectId, ...service.start(input)};
  let cleanup: Promise<unknown> | undefined;
  hook = () => {
    if (!cleanup && existsSync(path.join(f.outputDir, 'Partial.fcpxmld', 'Media', '001_一号 #.png'))) {
      cleanup = service.cancel(scope);
    }
  };
  assert.equal((await settle(() => service.get(scope))).status, 'cancelled');
  assert.deepEqual(await cleanup, {status: 'cancelled'});
  assert.deepEqual(readdirSync(f.outputDir), []);
  assert.deepEqual(service.start(input), {exportId: scope.exportId});
  hook = () => {};
  shortfall = 123;
  const disk = service.start({...input, requestId: 'disk-full'});
  assert.deepEqual((await settle(() => service.get({projectId: f.projectId, ...disk}))).error,
    {code: 'DISK_FULL', values: {shortBytes: 123}});
  shortfall = 0;
  beforeReserve = () => {unlinkSync(f.files[0]!);};
  const badMedia = service.start({...input, requestId: 'unreadable'});
  assert.deepEqual((await settle(() => service.get({projectId: f.projectId, ...badMedia}))).error,
    {code: 'MEDIA_UNREADABLE', values: {file: '一号 #.png'}});
  assert.deepEqual(readdirSync(f.outputDir), []);
  beforeReserve = () => {throw new Error('injected write failure');};
  const generic = service.start({...input, requestId: 'failed'});
  assert.deepEqual((await settle(() => service.get({projectId: f.projectId, ...generic}))).error, {code: 'EXPORT_FAILED'});
  assert.deepEqual(await service.cancel({projectId: f.projectId, ...generic}), {status: 'failed'});
});

test('revoking a confirmed source folder during copying blocks further reads and cleans the partial package', async t => {
  const f = await fixture(t, {large: true, external: true});
  let revoked = false;
  const partial = path.join(f.outputDir, 'Revocation.fcpxmld', 'Media', '001_一号 #.png');
  const service = f.core({assertMutationAllowed() {
    if (!revoked && existsSync(partial)) {
      f.library.outsidePaths.revoke(f.projectId, path.dirname(f.files[0]!));
      revoked = true;
    }
  }});
  const {projectId} = f;
  assert.equal((await service.preview({projectId, copyMedia: true})).mediaFiles, 1);
  const id = service.start({projectId, requestId: 'revocation', name: 'Revocation', copyMedia: true, destination: {kind: 'project'}});
  const result = await settle(() => service.get({projectId, ...id}));
  assert.equal(revoked, true);
  assert.deepEqual(result.error, {code: 'MEDIA_UNREADABLE', values: {file: '一号 #.png'}});
  assert.equal(result.progress.bytes, 0);
  assert.deepEqual(readdirSync(f.outputDir), []);
});

test('a moved target never deletes a substitute and cleanup retries with the original directory', async t => {
  const f = await fixture(t, {large: true});
  const directory = path.join(f.directory, 'chosen');
  const parked = directory + '.parked';
  mkdirSync(directory);
  let moved = false;
  const service = f.core({assertMutationAllowed() {
    if (!moved && existsSync(path.join(directory, 'Moved.fcpxmld', 'Media', '001_一号 #.png'))) {
      renameSync(directory, parked);
      mkdirSync(directory);
      mkdirSync(path.join(directory, 'Moved.fcpxmld'));
      moved = true;
    }
  }});
  const {projectId} = f;
  const info = lstatSync(directory, {bigint: true});
  const {token} = service.chooseDestination({projectId, token: randomUUID(), directory, device: String(info.dev), inode: String(info.ino)});
  const id = service.start({projectId, requestId: 'move-target', name: 'Moved', copyMedia: true, destination: {kind: 'chosen', token}});
  const result = await settle(() => service.get({projectId, ...id}));
  assert.deepEqual(result.error, {code: 'NOT_WRITABLE'});
  assert.deepEqual(readdirSync(path.join(directory, 'Moved.fcpxmld')), []);
  assert.equal(existsSync(path.join(parked, 'Moved.fcpxmld')), true);
  await service.recover();
  assert.equal(existsSync(path.join(parked, 'Moved.fcpxmld')), true);
  renameSync(directory, directory + '.substitute');
  renameSync(parked, directory);
  await service.recover();
  assert.deepEqual(readdirSync(directory), []);
  assert.equal(existsSync(path.join(directory + '.substitute', 'Moved.fcpxmld')), true);
});

const fcpCrashPoints = ['allocated', 'media-chunk', 'missing.md', 'manifest.json', 'Info.fcpxml', 'before-published'] as const;
const crashFiles = {allocated: 'Info.fcpxml', 'media-chunk': 'Media/001_一号 #.png', 'missing.md': 'missing.md',
  'manifest.json': 'manifest.json', 'Info.fcpxml': 'Info.fcpxml', 'before-published': 'Info.fcpxml'} as const;

function crashFcpExport(f: Awaited<ReturnType<typeof fixture>>, destination: string, name: string, point: string, occurrence = 1) {
  const input = {projectId: f.projectId, requestId: randomUUID(), name, copyMedia: true, destination: {kind: 'chosen', token: randomUUID()}} as const;
  const child = spawnSync(process.execPath, [fileURLToPath(new URL('./fixtures/fcp-export-crash-worker.ts', import.meta.url)), JSON.stringify({
    projectFile: f.projectFile, locations: f.locations, dataDir: f.dataDir, destination, input, point, occurrence,
  })], {env: testEnv(), encoding: 'utf8', timeout: 25_000});
  assert.equal(child.error, undefined);
  assert.equal(child.signal, 'SIGKILL', child.stderr);
  return {input, bundle: path.join(destination, `${name}.fcpxmld`)};
}

async function reopenFcpExport(f: Awaited<ReturnType<typeof fixture>>, run: (store: ReturnType<typeof openProjectStore>,
  library: ReturnType<typeof openAppLibrary>, service: ReturnType<typeof createFcpExportServices>) => Promise<void>) {
  const store = openProjectStore({projectFile: f.projectFile, locate: () => f.locations}), library = openAppLibrary({dataDir: f.dataDir});
  const service = createFcpExportServices(store, createProjectServiceApplication(library));
  try {await run(store, library, service);} finally {try {await service.drain();} finally {store.close(); library.close();}}
}

const forensicIdentity = (file: string) => {
  const {dev, ino, birthtimeNs, size} = lstatSync(file, {bigint: true});
  return {dev, ino, birthtimeNs, size};
};

function cleanupIdentity(file: string) {
  const {dev, ino, birthtimeNs} = forensicIdentity(file);
  return {path: file, device: String(dev), inode: String(ino), stamp: `${dev}:${ino}:${birthtimeNs}`};
}

test('FCP writes the exact legacy AppleDouble proof and cleanup journal, then recovers from those bytes', {
  skip: process.platform !== 'darwin' ? 'AppleDouble capture requires macOS' : false,
}, async t => {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'mioon-fcp-cleanup-record-'));
  t.after(() => rmSync(root, {force: true, recursive: true}));
  const local = path.join(root, 'local'), parent = path.join(root, 'Export'), bundle = path.join(parent, 'Fixture.fcpxmld');
  for (const dir of [local, parent, bundle]) mkdirSync(dir, {mode: 0o700});
  const leaf = path.join(bundle, 'Info.fcpxml');
  const body = Buffer.from('Mioon FCP cleanup fixture\n');
  writeFileSync(leaf, body);
  const companion = appleDoubleFixture(bundle);
  const allocation = {parent: cleanupIdentity(parent), bundle: cleanupIdentity(bundle)};
  const leafStamp = cleanupIdentity(leaf).stamp, companionStamp = cleanupIdentity(companion).stamp;
  assert.equal(allocation.parent.device, allocation.bundle.device);

  const tokens: Record<string, string> = {
    PARENT_PATH: parent, BUNDLE_PATH: bundle, DEVICE: allocation.parent.device,
    PARENT_INODE: allocation.parent.inode, BUNDLE_INODE: allocation.bundle.inode,
    PARENT_STAMP: allocation.parent.stamp, BUNDLE_STAMP: allocation.bundle.stamp,
    COMPANION_STAMP: companionStamp, LEAF_STAMP: leafStamp,
  };
  // The baseline was captured with the legacy writer. Only host paths and inode metadata vary.
  const legacyBytes = (name: string) => readFileSync(new URL(`./fixtures/output-publication/${name}-v1.json`, import.meta.url), 'utf8')
    .replace(/"@([A-Z_]+)@"/gu, (_token, key: string) => {
      assert.ok(Object.hasOwn(tokens, key));
      return JSON.stringify(tokens[key]);
    });
  const proof = captureAppleDouble(bundle);
  assert.ok(proof);
  assert.equal(proof.stamp, companionStamp);
  assert.equal(JSON.stringify(proof), legacyBytes('fcp-apple-double-proof'));

  const projectId = '11111111-1111-4111-8111-111111111111';
  const exportId = '22222222-2222-4222-8222-222222222222';
  const journals = createFcpCleanupJournals(local, projectId);
  const expected = legacyBytes('fcp-cleanup-journal');
  journals.write({version: 1, projectId, exportId, allocation, bundleCompanion: proof, media: null, mediaCompanion: null,
    files: [{file: 'Info.fcpxml', stamp: leafStamp, size: body.length, sha256: createHash('sha256').update(body).digest('hex'), companion: null}]});
  const file = path.join(local, 'fcpxml-recovery-v1', `${exportId}.json`);
  assert.deepEqual(readFileSync(file), Buffer.from(expected));
  const recovered = journals.read(exportId);
  assert.ok(recovered);
  assert.equal(await clearFcpPackage(recovered.allocation, recovered, async () => assert.fail('No copied source')), 'cleared');
  assert.equal(existsSync(bundle), false);
});

test('FCP recovery retains a package without opening companions identified as held databases', {
  skip: process.platform !== 'darwin' ? 'AppleDouble capture requires macOS' : false,
}, async t => {
  const f = await fixture(t);
  const bundle = path.join(f.directory, 'Held.fcpxmld');
  mkdirSync(bundle);
  const companion = appleDoubleFixture(bundle);
  const bytes = readFileSync(companion);
  const proof = captureAppleDouble(bundle);
  assert.ok(proof);
  const allocation = {parent: cleanupIdentity(f.directory), bundle: cleanupIdentity(bundle)};
  const journal = {version: 1 as const, projectId: f.projectId, exportId: randomUUID(), allocation,
    bundleCompanion: proof, media: null, mediaCompanion: null, files: []};
  const noSource = async () => assert.fail('An empty package has no copied source');

  for (const heldFile of [f.projectFile, f.library.databaseFile]) {
    // Give the small synthetic companion a live identity at lstat without moving or opening either database.
    const held = lstatSync(heldFile, {bigint: true});
    held.size = BigInt(bytes.length);
    const stat = fs.lstatSync, open = fs.openSync;
    let companionOpens = 0;
    const mockedStat = t.mock.method(fs, 'lstatSync', (...args: Parameters<typeof fs.lstatSync>) =>
      args[0] === companion && args[1]?.bigint ? held : stat(...args));
    const mockedOpen = t.mock.method(fs, 'openSync', (...args: Parameters<typeof fs.openSync>) => {
      if (args[0] === companion) companionOpens++;
      return open(...args);
    });
    syncBuiltinESMExports();
    try {
      const heldProof: FcpContentProof = {...proof, stamp: `${held.dev}:${held.ino}:${held.birthtimeNs}`};
      assert.equal(await clearFcpPackage(allocation, {...journal, bundleCompanion: heldProof}, noSource), 'retained');
      assert.equal(companionOpens, 0);
    } finally {
      mockedOpen.mock.restore();
      mockedStat.mock.restore();
      syncBuiltinESMExports();
    }
    assert.ok(existsSync(bundle));
    assert.deepEqual(readFileSync(companion), bytes);
  }
  assert.equal(await clearFcpPackage(allocation, journal, noSource), 'cleared');
  assert.equal(existsSync(bundle), false);
});

for (const format of ['local volume', 'FAT32', 'exFAT'] as const) test(`FCP package recovery on ${format} preserves foreign contents across SIGKILL`, {
  timeout: 180_000, skip: process.platform === 'win32' ? 'Uses POSIX SIGKILL and disk images' : false,
}, async t => {
  const mounted = format === 'local volume' ? undefined : await mountProjectVolumeFixture(t, format);
  if (format !== 'local volume' && !mounted) return;
  const f = await fixture(t, {padding: 1024 * 1024 + 32});
  await f.close();
  const destination = mounted?.mount ?? f.outputDir;
  if (!mounted) mkdirSync(destination);
  for (const point of fcpCrashPoints) for (const change of ['new leaf', 'in-place rewrite', 'replacement'] as const) {
    await t.test(`${point} with ${change}`, async () => {
      const name = `Partial ${point} ${change}`;
      const {input, bundle} = crashFcpExport(f, destination, name, point);
      const chosen = path.join(bundle, change === 'new leaf' ? 'extra.txt' : crashFiles[point]);
      if (point === 'allocated' || change === 'new leaf') writeFileSync(chosen, 'user-provided bytes', {flag: 'wx'});
      const before = forensicIdentity(chosen);
      if (change === 'in-place rewrite') {
        const original = readFileSync(chosen);
        if (point === 'media-chunk') assert.equal(original.length, 1024 * 1024);
        const fd = openSync(chosen, 'r+');
        try {assert.equal(writeSync(fd, Buffer.from([original[0]! ^ 0xff]), 0, 1, 0), 1);} finally {closeSync(fd);}
        assert.deepEqual(forensicIdentity(chosen), before);
      } else if (change === 'replacement') {
        // Move first so an immediately reused inode cannot fulfill the fixture.
        renameSync(chosen, path.join(destination, `parked-${randomUUID()}`));
        writeFileSync(chosen, 'replacement bytes', {flag: 'wx'});
        assert.notDeepEqual(forensicIdentity(chosen), before);
      }
      const retained = {identity: forensicIdentity(chosen), bytes: readFileSync(chosen)};
      // The FAT driver creates AppleDouble alongside the leaves we preserve.
      // Keep and recheck those bytes as well, rather than ignoring dot files.
      const companions = [path.join(path.dirname(chosen), '._' + path.basename(chosen)),
        ...(path.dirname(chosen) !== bundle ? [path.join(bundle, '._Media')] : [])].filter(existsSync)
        .map(file => ({file, identity: forensicIdentity(file), bytes: readFileSync(file)}));
      const assertPreserved = () => {
        assert.deepEqual(forensicIdentity(chosen), retained.identity);
        assert.deepEqual(readFileSync(chosen), retained.bytes);
        for (const companion of companions) {
          assert.deepEqual(forensicIdentity(companion.file), companion.identity);
          assert.deepEqual(readFileSync(companion.file), companion.bytes);
        }
      };
      await reopenFcpExport(f, async (store, library, service) => {
        await service.recover();
        const {resourceId: exportId} = store.db.prepare("SELECT resourceId FROM idempotency WHERE scope='export.fcpxml.start' AND requestId=?").get(input.requestId)!;
        assert.equal(typeof exportId, 'string');
        const reference = {projectId:f.projectId,exportId: String(exportId)};
        assert.equal(service.get(reference).status, 'failed');
        assert.deepEqual(service.get(reference).error, {code: 'EXPORT_FAILED'});
        assert.equal((store.get('exports', String(exportId)) as {cleanupPending?: true}).cleanupPending, undefined);
        assert.equal(library.receipts.read('fcpxml.bundle.allocated', `${f.projectId}:${exportId}`), null);
        assertPreserved();
        const leaves = readdirSync(bundle, {recursive: true}).map(String).filter(file => lstatSync(path.join(bundle, file)).isFile());
        assert.deepEqual(leaves.sort(), [chosen, ...companions.map(item => item.file)].map(file => path.relative(bundle, file)).sort());
        assert.deepEqual(service.start(input), {exportId});
        const info = lstatSync(destination, {bigint: true});
        service.chooseDestination({projectId:f.projectId,token:input.destination.token,directory:destination,device:String(info.dev),inode:String(info.ino)});
        const retry = service.start({...input, requestId: randomUUID()});
        const done = await settle(() => service.get({projectId:f.projectId,...retry}));
        assert.equal(done.status, 'done');
        assert.equal(done.result?.bundleName, `${name} 2.fcpxmld`);
        assertPreserved();
      });
    });
  }
  if (format === 'FAT32' && mounted) await t.test('preserves a modified AppleDouble file even when the visible leaf still matches', async () => {
    const {bundle} = crashFcpExport(f, destination, 'AppleDouble', 'before-published');
    const leaf = path.join(bundle, 'Info.fcpxml'), companion = path.join(bundle, '._Info.fcpxml');
    const retained = readFileSync(leaf);
    const nativeCompanion = existsSync(companion);
    // A driver that doesn't create AppleDouble automatically can still have
    // an unrelated companion placed next to the leaf after the crash.
    if (!nativeCompanion) {
      const appleDoubleHeader = Buffer.alloc(26);
      appleDoubleHeader.writeUInt32BE(0x00051607, 0);
      appleDoubleHeader.writeUInt32BE(0x00020000, 4);
      writeFileSync(companion, appleDoubleHeader, {flag: 'wx'});
    }
    const original = readFileSync(companion);
    const fd = openSync(companion, 'r+');
    const offset = nativeCompanion ? original.length - 1 : 8;
    try {assert.equal(writeSync(fd, Buffer.from([original[offset]! ^ 0xff]), 0, 1, offset), 1);} finally {closeSync(fd);}
    t.diagnostic(nativeCompanion ? 'FAT driver supplied the companion' : 'Injected a separate companion on this FAT driver');
    const external = readFileSync(companion), identity = forensicIdentity(companion);
    await reopenFcpExport(f, async (_store, _library, service) => {await service.recover();});
    assert.deepEqual(readFileSync(leaf), retained);
    assert.deepEqual(forensicIdentity(companion), identity);
    assert.deepEqual(readFileSync(companion), external);
    assert.deepEqual(readdirSync(bundle).sort(), ['._Info.fcpxml', 'Info.fcpxml']);
  });
  if (format === 'FAT32' && mounted) await t.test('keeps the cleanup pending until the original volume returns', async () => {
    const {input, bundle} = crashFcpExport(f, destination, 'Remount', 'before-published');
    const before = forensicIdentity(destination);
    mounted.detach();
    await reopenFcpExport(f, async (store, _, service) => {
      const exportId = String(store.db.prepare("SELECT resourceId FROM idempotency WHERE scope='export.fcpxml.start' AND requestId=?").get(input.requestId)!.resourceId);
      const reference = {projectId: f.projectId, exportId};
      await service.recover();
      assert.deepEqual(service.get(reference).error, {code: 'NOT_WRITABLE'});
      assert.equal((store.get('exports', exportId) as {cleanupPending?: true}).cleanupPending, true);
      await mounted.reattach();
      assert.deepEqual(forensicIdentity(destination), before, 'the exact original FAT volume is back');
      await service.recover();
      assert.equal(existsSync(bundle), false);
      assert.equal((store.get('exports', exportId) as {cleanupPending?: true}).cleanupPending, undefined);
      assert.equal(service.get(reference).status, 'failed');
    });
  });
  for (const change of ['intact copy', 'rewrite after checkpoint', 'source changed', 'source unavailable'] as const) {
    await t.test(`second media chunk with ${change}`, async sub => {
      const block = 1024 * 1024;
      const source = await fixture(sub, {padding: 2 * block + 32});
      await source.close();
      const {input, bundle} = crashFcpExport(source, destination, 'Second chunk ' + change, 'media-chunk', 2);
      const partial = path.join(bundle, crashFiles['media-chunk']);
      const original = forensicIdentity(partial);
      assert.equal(original.size, BigInt(2 * block));
      assert.deepEqual(readFileSync(partial), source.bytes.subarray(0, 2 * block));
      if (change === 'rewrite after checkpoint' || change === 'source changed') {
        const file = change === 'rewrite after checkpoint' ? partial : source.files[0]!;
        const at = change === 'rewrite after checkpoint' ? block + 8 : 2 * block + 8;
        const fd = openSync(file, 'r+');
        try {assert.equal(writeSync(fd, Buffer.from([1]), 0, 1, at), 1);} finally {closeSync(fd);}
        assert.deepEqual(forensicIdentity(partial), original);
      } else if (change === 'source unavailable') unlinkSync(source.files[0]!);
      const expected = readFileSync(partial);
      await reopenFcpExport(source, async (store, _, service) => {
        const exportId = String(store.db.prepare("SELECT resourceId FROM idempotency WHERE scope='export.fcpxml.start' AND requestId=?").get(input.requestId)!.resourceId);
        const journal = path.join(source.locations.localDir, 'fcpxml-recovery-v1', exportId + '.json');
        const snapshot = JSON.parse(readFileSync(journal, 'utf8'));
        assert.equal(snapshot.files[0].size, block, 'the second write was ahead of the durable checkpoint');
        assert.equal(snapshot.files[0].source.sha256, createHash('sha256').update(source.bytes).digest('hex'));
        await service.recover();
        if (change === 'intact copy') assert.equal(existsSync(bundle), false);
        else {
          assert.deepEqual(forensicIdentity(partial), original);
          assert.deepEqual(readFileSync(partial), expected);
        }
        assert.deepEqual(service.get({projectId: source.projectId, exportId}).error, {code: 'EXPORT_FAILED'});
        assert.equal((store.get('exports', exportId) as {cleanupPending?: true}).cleanupPending, undefined);
        assert.equal(existsSync(journal), false);
        assert.deepEqual(service.start(input), {exportId});
      });
    });
  }
});

test('legacy FCP allocation with no per-entry proof preserves a nonempty package', {skip: process.platform === 'win32'}, async t => {
  const f = await fixture(t);
  await f.close();
  mkdirSync(f.outputDir);
  const {input, bundle} = crashFcpExport(f, f.outputDir, 'Old allocation', 'missing.md');
  const external = path.join(bundle, 'external.txt');
  writeFileSync(external, 'somebody else wrote this');
  const retained = readFileSync(path.join(bundle, 'missing.md'));
  await reopenFcpExport(f, async (store, library, service) => {
    const exportId = String(store.db.prepare("SELECT resourceId FROM idempotency WHERE scope='export.fcpxml.start' AND requestId=?").get(input.requestId)!.resourceId);
    const journalPath = path.join(f.locations.localDir, 'fcpxml-recovery-v1', exportId + '.json');
    const {allocation} = JSON.parse(readFileSync(journalPath, 'utf8'));
    library.receipts.write({operation: 'fcpxml.bundle.allocated', requestId: `${f.projectId}:${exportId}`, createdAt: time, response: allocation,
      digest: createHash('sha256').update(JSON.stringify([f.projectFile, f.projectId, exportId])).digest('hex')});
    unlinkSync(journalPath);
    await service.recover();
    assert.equal(readFileSync(external, 'utf8'), 'somebody else wrote this');
    assert.deepEqual(readFileSync(path.join(bundle, 'missing.md')), retained);
    assert.deepEqual(service.get({projectId: f.projectId, exportId}).error, {code: 'EXPORT_FAILED'});
    assert.equal((store.get('exports', exportId) as {cleanupPending?: true}).cleanupPending, undefined);
  });
});

for (const tag of ['v0.5.0', 'v0.5.1'] as const) test(`FCP release round trip through ${tag} preserves completed and interrupted packages`, {
  timeout: 90000, skip: process.platform === 'win32' ? 'Uses POSIX SIGKILL' : false,
}, async t => {
  const revision = findFcpReleaseRevision(tag);
  if (!revision && tag === 'v0.5.1' && process.env.MIOON_REQUIRE_FCP_RELEASE_051 !== '1') {
    t.skip('v0.5.1 has no published Git tag yet');
    return;
  }
  assert.ok(revision, `Published tag ${tag} is required`);
  t.diagnostic(`${tag} source ${revision.slice(0, 10)}`);
  const block = 1024 * 1024;
  const f = await fixture(t, {padding: 2 * block + 32});
  const old = prepareFcpRelease(f.directory, tag);
  const olderFiles = await old.load<typeof import('../packages/business/src/project-file/store.ts')>('packages/business/src/project-file/store.ts');
  const olderApp = await old.load<typeof import('../packages/business/src/app-db/index.ts')>('packages/business/src/app-db/index.ts');
  const olderAppServices = await old.load<typeof import('../packages/business/src/project-service-application.ts')>('packages/business/src/project-service-application.ts');
  const olderRuntime = await old.load<typeof import('../packages/business/src/services.ts')>('packages/business/src/services.ts');
  const current = f.core();
  const input = {projectId: f.projectId, requestId: randomUUID(), name: 'Complete', copyMedia: true, destination: {kind: 'project'}} as const;
  const finished = current.start(input), complete = await settle(() => current.get({projectId: f.projectId, ...finished}));
  assert.equal(complete.status, 'done');
  const completeBundle = path.join(f.outputDir, complete.result!.bundleName);
  const completedXML = readFileSync(path.join(completeBundle, 'Info.fcpxml'));
  await f.close();
  const {input: accepted, bundle} = crashFcpExport(f, f.outputDir, 'Interrupted', 'before-published');
  const foreign = path.join(bundle, 'kept.txt');
  writeFileSync(foreign, 'keep this file');
  const before = readdirSync(bundle, {recursive: true}).map(String).sort();
  const retainedXML = readFileSync(path.join(bundle, 'Info.fcpxml'));
  const uncheckpointed = crashFcpExport(f, f.outputDir, 'Between checkpoints', 'media-chunk', 2);
  const uncheckpointedMedia = path.join(uncheckpointed.bundle, crashFiles['media-chunk']);
  assert.equal(forensicIdentity(uncheckpointedMedia).size, BigInt(2 * block));

  const store = olderFiles.openProjectStore({projectFile: f.projectFile, locate: () => f.locations});
  const library = olderApp.openAppLibrary({dataDir: f.dataDir});
  const runtime = olderRuntime.createServices(store, new Map(), {application: olderAppServices.createProjectServiceApplication(library)});
  let interruptedId: string, uncheckpointedId: string;
  try {
    const raw = store.db.prepare("SELECT resourceId FROM idempotency WHERE scope='export.fcpxml.start' AND requestId=?").get(accepted.requestId);
    assert.ok(raw);
    interruptedId = String(raw.resourceId);
    assert.deepEqual(runtime.fcpExport.start(accepted), {exportId: interruptedId});
    assert.deepEqual(runtime.fcpExport.get({projectId: f.projectId, ...finished}), complete);
    assert.equal(runtime.fcpExport.completedBundle({projectId:f.projectId,...finished})?.path, completeBundle);
    assert.equal((await runtime.call('export.get', {exportId: interruptedId}) as {status: string}).status, 'failed');
    assert.deepEqual(runtime.fcpExport.get({projectId: f.projectId, exportId: interruptedId}).error, {code: 'EXPORT_FAILED'});
    uncheckpointedId = runtime.fcpExport.start(uncheckpointed.input).exportId;
    assert.equal((await runtime.call('export.get', {exportId: uncheckpointedId}) as {status: string}).status, 'failed');
    assert.deepEqual(store.list('exports', f.projectId).map(row => (row as {id: string}).id).sort(),
      [finished.exportId, interruptedId, uncheckpointedId].sort());
    assert.equal(library.receipts.read('fcpxml.bundle.allocated', `${f.projectId}:${interruptedId}`), null);
  } finally {try {await runtime.drain();} finally {store.close(); library.close();}}
  assert.deepEqual(readdirSync(bundle, {recursive: true}).map(String).sort(), before);
  assert.deepEqual(readFileSync(path.join(bundle, 'Info.fcpxml')), retainedXML);
  assert.equal(readFileSync(foreign, 'utf8'), 'keep this file');
  assert.deepEqual(readFileSync(uncheckpointedMedia), f.bytes.subarray(0, 2 * block));
  await reopenFcpExport(f, async (reopened, _, service) => {
    await service.recover();
    assert.deepEqual(service.start(accepted), {exportId: interruptedId});
    assert.deepEqual(service.start(uncheckpointed.input), {exportId: uncheckpointedId});
    assert.equal(existsSync(uncheckpointed.bundle), false);
    assert.equal((reopened.get('exports', interruptedId) as {cleanupPending?: true}).cleanupPending, undefined);
    assert.deepEqual(readdirSync(bundle), ['kept.txt']);
    const retried = service.start({...input, name: 'Interrupted', requestId: randomUUID()});
    const done = await settle(() => service.get({projectId:f.projectId,...retried}));
    assert.equal(done.result?.bundleName, 'Interrupted 2.fcpxmld');
    assert.equal(readFileSync(foreign, 'utf8'), 'keep this file');
    assert.deepEqual(readFileSync(path.join(completeBundle, 'Info.fcpxml')), completedXML);
  });
});
