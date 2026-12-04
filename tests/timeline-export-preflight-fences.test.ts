import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import fs, {mkdtemp, readFile, realpath, rename, rm, writeFile} from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {ensureProjectRow} from '../apps/server/src/project-host/project-initialization.ts';
import {openAppLibrary} from '../packages/business/src/app-db/index.ts';
import {createAssetMediaServices} from '../packages/business/src/asset-media-services.ts';
import {run} from '../packages/business/src/media-runtime.ts';
import {admitProjectAssetSource, validatedProjectAssetSource} from '../packages/business/src/project-media-storage.ts';
import {readProjectContentStamp} from '../packages/business/src/project-file/content-stamp.ts';
import {applyFormat5ConversionInside} from '../packages/business/src/project-file/format5-conversion-store.ts';
import {readFormat5TimelineRecord} from '../packages/business/src/project-file/format5-timeline.ts';
import {prepareTrustedFormat5Conversion} from '../packages/business/src/project-file/format5-upgrade.ts';
import {upgradeProject5To6Inside} from '../packages/business/src/project-file/schema/format6-upgrade.ts';
import {FORMAT4_PROJECT_SCHEMA_VERSION} from '../packages/business/src/project-file/schema/databases.ts';
import {createProjectStore, registerProjectTransactionFence} from '../packages/business/src/project-file/store.ts';
import {createProjectServiceApplication} from '../packages/business/src/project-service-application.ts';
import {createServices} from '../packages/business/src/services.ts';
import {prepareTimelineReferenceHashes} from '../packages/business/src/timeline-reference-prepare.ts';
import {createTimelinePreflightServices} from '../packages/business/src/timeline-preflight.ts';
import {EXPORT_PREFLIGHT_LIMITS, exportPreflightResponseSchema} from '../packages/contracts/src/export-preflight.ts';
import type {SequenceEditEnvelope} from '../packages/contracts/src/sequence-edit.ts';
import {EXPORT_LOUDNESS_PROFILE} from '../packages/contracts/src/export-loudness.ts';
import {TIMELINE_MIX_LOUDNESS_PROFILE} from '../packages/contracts/src/timeline-mix-loudness.ts';
import {png} from './helpers/timeline-image-fixtures.ts';
import {DEFAULT_TIMELINE_OUTPUT_PRESET} from '../packages/contracts/src/timeline-output-geometry.ts';

async function fixture(t: test.TestContext, assetCount = 1, audible = false, format6 = false) {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), 'mioon-preflight-fences-'));
  let close: (() => Promise<void>) | undefined;
  t.after(async () => {
    try {await close?.();}
    finally {await rm(root, {recursive: true, force: true});}
  });
  const projectId = randomUUID();
  const store = createProjectStore({projectId, projectFile: path.join(root, 'project.mioon'),
    targetFormat: FORMAT4_PROJECT_SCHEMA_VERSION, format4: {},
    locate: () => ({localDir: path.join(root, 'records'), cacheDir: path.join(root, 'cache'), tempDir: path.join(root, 'temp')})});
  close = async () => store.close();
  ensureProjectRow(store, {name: 'Cold preflight', timelinePresetId: DEFAULT_TIMELINE_OUTPUT_PRESET});
  const conversion = prepareTrustedFormat5Conversion(store);
  store.tx(() => {
    applyFormat5ConversionInside(store, conversion);
    if (format6) upgradeProject5To6Inside(store.db, 'project');
  });
  const project = store.get('projects', projectId) as Record<string, unknown>;
  const library = openAppLibrary({dataDir: path.join(root, 'app')});
  const application = createProjectServiceApplication(library, undefined, {});
  const services = createServices(store, new Map(), {application, env: {}});
  const preflights: ReturnType<typeof createTimelinePreflightServices>[] = [];
  close = async () => {
    try {
      await Promise.all(preflights.map(service => service.drain()));
      await services.drain();
    } finally {store.close(); library.close();}
  };
  const file = path.join(root, 'synthetic.mp4');
  await run('ffmpeg', ['-v', 'error', '-nostdin', '-n', '-f', 'lavfi', '-i', `testsrc2=s=64x64:r=30:d=${audible ? 2 : 1}`,
    ...(audible ? ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2', '-c:a', 'aac', '-shortest'] : ['-an']),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-threads:v', '1', '-pix_fmt', 'yuv420p', file],
  {timeout: 30_000, maxStdoutBytes: 0, maxStderrBytes: 65_536});
  const bytes = await readFile(file), dataBase64 = bytes.toString('base64');
  async function apply(operation: string, intent: Record<string, unknown>) {
    const {envelope, planDigest} = await services.call(operation, {projectId, ...intent}) as {envelope: SequenceEditEnvelope; planDigest: string};
    const receipt = await services.call('sequence.action.commit', {projectId, envelope, expectedPlanDigest: planDigest}) as {status: string};
    assert.equal(receipt.status, 'applied');
  }
  await apply('sequence.board.edit', {kind: 'board-root-create', name: 'Synthetic sequence', position: {x: 0, y: 0}});
  const assetIds: string[] = [];
  for (let index = 0; index < assetCount; index++) {
    const asset = await services.call('asset.import', {projectId, name: `Take ${index + 1}.mp4`, mimeType: 'video/mp4', dataBase64}) as {id: string};
    assetIds.push(asset.id);
    await apply('sequence.timeline.edit', {kind: 'insert-asset', assetId: asset.id, trackId: null, startFrame: index * 30,
      ...(audible ? {assetRange: {inFrame: 5, outFrame: 35}} : {})});
  }
  const timeline = readFormat5TimelineRecord(store.db, 'project');
  assert.ok(timeline);
  assert.deepEqual(timeline.clips.map(clip => clip.assetId), assetIds);
  const expectedRevision = timeline.revision;
  const hashes = () => assetIds.map(assetId => store.db.prepare(`SELECT json_extract(data,'$.sha256') AS sha256 FROM project.assets WHERE id=?`)
    .get(assetId)?.sha256);
  assert.deepEqual(hashes(), assetIds.map(() => null));
  function preflight(options?: Parameters<typeof createTimelinePreflightServices>[1]) {
    const service = createTimelinePreflightServices(store, options);
    preflights.push(service);
    return async () => exportPreflightResponseSchema.parse(await service.handlers['timeline.export.preflight']({
      projectId, expectedRevision,
    }));
  }
  const media = createAssetMediaServices(store, {outsidePaths: application.outsidePaths});
  return {store, project, services, timeline, assetIds, hashes, preflight, sourceHash: createHash('sha256').update(bytes).digest('hex'), prepareAsset: (assetId: string) => media.call('asset.media.prepare', {
    projectId, purpose: 'export', assets: [{assetId, referenceRevision: 1}],
  }), sizeBytes: bytes.length};
}

test('a sampled video only consumes its own bytes once in the cold preflight budget', async t => {
  const f = await fixture(t);
  const check = f.preflight({limits: {...EXPORT_PREFLIGHT_LIMITS, totalBytes: f.sizeBytes + Math.floor(f.sizeBytes / 2)}});
  const first = await check(), repeated = await check();
  assert.equal(first.status, 'ready', JSON.stringify(first));
  assert.equal(repeated.status, 'ready', JSON.stringify(repeated));
  assert.equal(first.snapshotHash, repeated.snapshotHash);
  assert.deepEqual(first.checks, {totalAssets: 1, checkedAssets: 1, bytesHashed: f.sizeBytes, fullDecode: false});
  assert.deepEqual(first.checks, repeated.checks);
});

test('a format-6 range preflight binds the same snapshot as submission after a delivery rename', async t => {
  const {store, services, timeline} = await fixture(t, 1, false, true);
  const input = {projectId: store.projectId, expectedRevision: timeline.revision, exportRange: {startFrame: 2, endFrame: 10}};
  const report = exportPreflightResponseSchema.parse(await services.call('timeline.export.preflight',
    {...input, deliveryName: 'Checked'}));
  assert.equal(report.status, 'ready', JSON.stringify(report));
  assert.ok(report.snapshotHash);
  const submit = {...input, requestId: randomUUID(), purpose: 'export', deliveryName: 'Renamed'};
  await assert.rejects(() => services.call('timeline.render', {...submit, preflightSnapshotHash: '0'.repeat(64)}),
    {code: 'PREFLIGHT_STALE', status: 409, details: {operation: 'timeline.render', projectId: store.projectId,
      requestId: submit.requestId, mutationOutcome: 'not_applied'}});
  const accepted = await services.call('timeline.render', {...submit, preflightSnapshotHash: report.snapshotHash}) as {status: string};
  assert.equal(accepted.status, 'queued');
});

test('preflight reports preparation while a referenced asset is undergoing full hash preparation', async t => {
  const f = await fixture(t);
  const check = f.preflight();
  // The operation starts synchronously and takes its first asynchronous file
  // read before yielding. The preflight runs in that same turn.
  const [preparing, pending] = await Promise.all([f.prepareAsset(f.assetIds[0]!), check()]);
  assert.ok(preparing);
  assert.equal(pending.status, 'incomplete', JSON.stringify(pending));
  assert.equal(pending.issues[0]?.code, 'PREFLIGHT_BUSY');
  assert.equal(pending.snapshotHash, null);
  const settled = await check();
  assert.equal(settled.status, 'ready', JSON.stringify(settled));
});

test('an independent content write between two hash commits keeps preflight ready', async t => {
  const f = await fixture(t, 2);
  let wrote = false;
  const check = f.preflight({beforeEffect: () => {
    const [first, second] = f.hashes();
    if (!wrote && !f.store.db.isTransaction && typeof first === 'string' && second === null) {
      wrote = true;
      f.store.tx(() => f.store.put('projects', {...f.project, name: 'A concurrent rename', revision: 2}));
    }
  }});
  const result = await check();
  assert.ok(wrote);
  assert.equal(result.status, 'ready', JSON.stringify(result));
  assert.deepEqual(result.issues, []);
  assert.match(result.snapshotHash!, /^[a-f0-9]{64}$/u);
  assert.equal((f.store.get('projects', f.store.projectId) as {name: string}).name, 'A concurrent rename');
  assert.deepEqual(f.hashes(), [f.sourceHash, f.sourceHash]);
  assert.equal((await check()).snapshotHash, result.snapshotHash);
});

test('a transaction fence change rolls back the current hash instead of hiding it behind a new stamp', async t => {
  const f = await fixture(t);
  const before = readProjectContentStamp(f.store.db);
  const check = f.preflight();
  const unregister = registerProjectTransactionFence(f.store.db, () => {
    f.store.put('projects', {...f.project, name: 'Fence change', revision: 2});
  });
  try {
    const result = await check();
    assert.equal(result.status, 'stale', JSON.stringify(result));
    assert.equal(result.issues[0]?.code, 'PREFLIGHT_STALE');
    assert.deepEqual(f.hashes(), [null]);
    assert.deepEqual(readProjectContentStamp(f.store.db), before);
  } finally {unregister();}
  assert.equal((await check()).status, 'ready');
});


/** Stop the selected source's first asynchronous lookup after the timeline
 * has been read. Keep unrelated file operations and other calls live. */
async function duringSourceRead<T>(t: test.TestContext, file: string, read: () => Promise<T>, write: () => unknown): Promise<T> {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const resolve = fs.realpath;
  let armed = true;
  const guard = t.mock.method(fs, 'realpath', async (...args: Parameters<typeof resolve>) => {
    if (armed && args[0] === file) {
      armed = false;
      entered.resolve();
      await release.promise;
    }
    return Reflect.apply(resolve, fs, args);
  });
  syncBuiltinESMExports();
  let pending: Promise<T> | undefined;
  try {
    pending = read();
    await Promise.race([entered.promise, pending.then(() => assert.fail('Read finished before the controlled source lookup'))]);
    await write();
    release.resolve();
    return await pending;
  } finally {
    release.resolve();
    guard.mock.restore();
    syncBuiltinESMExports();
    await pending?.catch(() => {});
  }
}

for (const operation of ['timeline.export.preflight', 'timeline.audioPreview.plan', 'timeline.audioPreview.continuousPlan',
  'timeline.clip.loudness', 'timeline.loudness.prepare'] as const) {
  test(`${operation} tolerates a background asset registration during sampled source preparation`, {timeout: 30_000}, async t => {
    const f = await fixture(t, 1, true), {store, timeline} = f;
    const projectId = store.projectId, assetId = f.assetIds[0]!;
    const asset = store.get('assets', assetId) as {reference: {path: string}};
    const file = path.resolve(store.projectDir, asset.reference.path);
    const timelineIdentity = {projectId, timelineId: timeline.id, expectedRevision: timeline.revision};
    const observationInputs = {
      'timeline.export.preflight': {projectId, expectedRevision: timeline.revision, exportRange: {startFrame: 0, endFrame: 4}},
      'timeline.audioPreview.plan': {...timelineIdentity, startFrame: 0},
      'timeline.audioPreview.continuousPlan': {...timelineIdentity, startFrame: 0},
      'timeline.clip.loudness': {...timelineIdentity, clipId: timeline.clips[0]!.id,
        expectedAssetSha256: f.sourceHash, measurementProfile: EXPORT_LOUDNESS_PROFILE},
      'timeline.loudness.prepare': {projectId, expectedRevision: timeline.revision,
        mixProfile: TIMELINE_MIX_LOUDNESS_PROFILE, measurementProfile: EXPORT_LOUDNESS_PROFILE,
        target: {integratedLufs: -16, truePeakCeilingDbtp: -1}},
    };
    const before = readProjectContentStamp(store.db);
    const report = await duringSourceRead(t, file,
      async () => await f.services.call(operation, observationInputs[operation]) as {status?: string; snapshotHash?: string; checks?: {bytesHashed: number}},
      () => f.services.call('asset.import', {projectId, name: 'Background output.png', mimeType: 'image/png', dataBase64: png().toString('base64')}));
    assert.notEqual(readProjectContentStamp(store.db).contentToken, before.contentToken);
    assert.deepEqual(readFormat5TimelineRecord(store.db, 'project'), timeline);
    assert.deepEqual(f.hashes(), [f.sourceHash]);
    if (operation === 'timeline.export.preflight') {
      assert.equal(report.status, 'ready', JSON.stringify(report));
      assert.match(report.snapshotHash!, /^[a-f0-9]{64}$/u);
      const render = await f.services.call('timeline.render', {...observationInputs[operation], purpose: 'export',
        requestId: randomUUID(), preflightSnapshotHash: report.snapshotHash}) as {status: string};
      assert.equal(render.status, 'queued');
    } else if (operation.startsWith('timeline.audioPreview')) {
      assert.equal(report.status, 'planned');
    } else {
      assert.equal(report.status, 'ready');
      assert.equal(report.checks?.bytesHashed, 2 * f.sizeBytes, 'observation counts the two verification passes');
    }
  });
}

test('a timeline changed and restored during hash preparation is still stale', {timeout: 30_000}, async t => {
  const f = await fixture(t), {store, timeline} = f;
  const asset = store.get('assets', f.assetIds[0]!) as {reference: {path: string}};
  const check = f.preflight();
  const reply = await duringSourceRead(t, path.resolve(store.projectDir, asset.reference.path), check, () => {
    store.put('timelines', {...timeline, revision: timeline.revision + 1, clips: timeline.clips.map(clip => ({...clip, gain: 0.5}))});
    store.put('timelines', {...timeline, revision: timeline.revision + 2});
  });
  assert.equal(reply.status, 'stale', JSON.stringify(reply));
  assert.deepEqual(reply.issues.map(issue => issue.code), ['PREFLIGHT_STALE']);
  assert.equal(reply.snapshotHash, null);
  assert.deepEqual(f.hashes(), [null]);
});


for (const change of ['locator', 'file', 'missing row', 'owner', 'oversized metadata'] as const) {
  test(`preflight rejects a source change (${change}) after initial admission`, {timeout: 30_000}, async t => {
    const f = await fixture(t, 2);
    const [first, second] = f.assetIds.map(id => f.store.get('assets', id) as {
      id: string; reference: {path: string}; referenceRevision: number;
    });
    const firstFile = path.resolve(f.store.projectDir, first!.reference.path);
    const secondFile = path.resolve(f.store.projectDir, second!.reference.path);
    assert.notEqual(firstFile, secondFile);
    const result = await duringSourceRead(t, secondFile, f.preflight(), async () => {
      assert.equal(f.hashes()[0], f.sourceHash);
      if (change === 'locator') {
        const latest = f.store.get('assets', first!.id) as typeof first;
        f.store.put('assets', {...latest!, referenceRevision: latest!.referenceRevision + 1});
      } else if (change === 'missing row') {
        f.store.db.prepare('DELETE FROM project.assets WHERE id=?').run(first!.id);
      } else if (change === 'owner') {
        f.store.db.prepare("UPDATE project.assets SET data=json_set(data,'$.projectId',?) WHERE id=?")
          .run(randomUUID(), first!.id);
      } else if (change === 'oversized metadata') {
        f.store.db.prepare("UPDATE project.assets SET data=json_set(data,'$.testPadding',?) WHERE id=?")
          .run('字'.repeat(6_000), first!.id);
      } else {
        const replacement = firstFile + '.replacement';
        await writeFile(replacement, await readFile(firstFile), {mode: 0o600});
        await rename(replacement, firstFile);
      }
    });
    assert.notEqual(result.status, 'ready', JSON.stringify(result));
    assert.ok(['PREFLIGHT_STALE', 'PREFLIGHT_SOURCE_CHANGED'].includes(result.issues[0]!.code), JSON.stringify(result));
  });
}

test('reference preparation refuses oversized native asset JSON before the first file read', async t => {
  const f = await fixture(t);
  const id = f.assetIds[0]!;
  f.store.db.prepare("UPDATE project.assets SET data=json_set(data,'$.testPadding',?) WHERE id=?")
    .run('字'.repeat(6_000), id);
  await assert.rejects(prepareTimelineReferenceHashes(f.store, f.store.projectId), {code: 'TIMELINE_SOURCE_UNAVAILABLE'});
  const result = await f.preflight()();
  assert.equal(result.status, 'blocked');
  assert.deepEqual(result.issues.map(item => item.code), ['TIMELINE_SOURCE_UNAVAILABLE']);
  assert.equal(result.checks.bytesHashed, 0);
  assert.deepEqual(f.hashes(), [null]);
});


const assetRowLimits = [16_383, 16_384, 16_385] as const;

function sizedAssetJson(asset: unknown, size: number): string {
  assert.ok(asset && typeof asset === 'object');
  const base = {...asset, testPadding: ''};
  const padding = size - Buffer.byteLength(JSON.stringify(base));
  assert.ok(padding > 3);
  base.testPadding = '字'.repeat(Math.floor(padding / 3)) + 'x'.repeat(padding % 3);
  const raw = JSON.stringify(base);
  assert.equal(Buffer.byteLength(raw), size);
  return raw;
}

async function countAssetParses<T>(t: test.TestContext, raw: string, read: () => T | Promise<T>) {
  let count = 0;
  const parse = JSON.parse;
  const monitor = t.mock.method(JSON, 'parse', (...args: Parameters<typeof parse>) => {
    if (args[0] === raw) count++;
    return parse(...args);
  });
  try {
    const result = await read();
    return {result, count};
  } finally {monitor.mock.restore();}
}

test('first preflight only parses source rows inside the SQLite byte bound', async t => {
  const f = await fixture(t);
  const id = f.assetIds[0]!;
  await f.prepareAsset(id);
  const asset = f.store.get('assets', id);
  const update = f.store.db.prepare('UPDATE project.assets SET data=? WHERE id=?');
  for (const size of assetRowLimits) await t.test(`${size} bytes`, async subtest => {
    const raw = sizedAssetJson(asset, size);
    update.run(raw, id);
    const {result, count} = await countAssetParses(subtest, raw, f.preflight());
    subtest.diagnostic(`${size} bytes, JSON.parse calls: ${count}`);
    if (size <= 16_384) {
      assert.equal(result.status, 'ready');
      assert.ok(result.snapshotHash);
      assert.ok(count > 0, 'the observer must see in-bound source rows');
    } else {
      assert.equal(count, 0);
      assert.equal(result.status, 'blocked');
      assert.deepEqual(result.issues.map(issue => issue.code), ['TIMELINE_SOURCE_UNAVAILABLE']);
      assert.equal(result.snapshotHash, null);
      assert.equal(result.checks.bytesHashed, 0);
    }
  });
});

test('async admission and the decoder fence never parse oversized source rows', async t => {
  const f = await fixture(t);
  const id = f.assetIds[0]!;
  await f.prepareAsset(id);
  const asset = f.store.get('assets', id) as Parameters<typeof validatedProjectAssetSource>[1];
  const original = JSON.stringify(asset);
  const update = f.store.db.prepare('UPDATE project.assets SET data=? WHERE id=?');
  for (const size of assetRowLimits) await t.test(`${size} bytes`, async subtest => {
    const raw = sizedAssetJson(asset, size);
    update.run(original, id);
    let reached = false;
    const admission = await countAssetParses(subtest, raw, async () => {
      return admitProjectAssetSource(f.store.root, id, {beforeEffect: () => {
        // This is the callback in admitProjectAssetSource immediately after
        // resolve returns, as opposed to the callbacks inside resolve.
        const caller = new Error().stack?.split('\n')[2];
        if (!reached && caller?.includes('at admitProjectAssetSource ')) {
          reached = true;
          update.run(raw, id);
        }
      }}).then(() => null, (error: unknown) => error);
    });
    assert.ok(reached, 'the post-resolve stop must actually run');
    const fence = await countAssetParses(subtest, raw, () => {
      try {validatedProjectAssetSource(f.store.root, asset);return null;}
      catch (error) {return error;}
    });
    subtest.diagnostic(`${size} bytes, JSON.parse calls after resolve: ${admission.count}, decoder fence: ${fence.count}`);
    if (size <= 16_384) {
      assert.ifError(admission.result);
      assert.ifError(fence.result);
      assert.equal(admission.count, 2);
      assert.equal(fence.count, 1);
    } else {
      assert.equal(admission.count, 0);
      assert.equal(fence.count, 0);
      assert.equal((admission.result as {code?: string})?.code, 'MEDIA_CHANGED_DURING_READ');
      assert.equal((fence.result as {code?: string})?.code, 'MEDIA_CHANGED');
    }
  });
});
