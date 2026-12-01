import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {mkdtempSync, readFileSync, realpathSync, readdirSync, rmSync, unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createProjectStore, type ProjectStore} from '../packages/business/src/project-file/store.ts';
import {FORMAT6_PROJECT_SCHEMA_VERSION} from '../packages/business/src/project-file/schema/databases.ts';
import {readFormat5TimelineRecord} from '../packages/business/src/project-file/format5-timeline.ts';
import {readProjectContentStamp} from '../packages/business/src/project-file/content-stamp.ts';
import {createFormat5SequenceEditService} from '../packages/business/src/format5-sequence-edit-service.ts';
import {applyCanvasPatch} from '../packages/business/src/canvas-patch.ts';
import {findSequenceEditReceipt, prepareSequenceEditHistory, readSequenceEditHistoryEntry} from '../packages/business/src/format5-editor-history.ts';
import {applyMioSequenceUndo, commitMioSequenceAction, prepareMioSequenceUndo, previewMioSequenceAction} from '../packages/business/src/format5-mio-sequence.ts';
import {applySequenceEditBaselineDelta, applySequenceEditStateDelta, applySequenceEditTimelineDelta, readSequenceSyncContext} from '../packages/business/src/format5-sequence-sync.ts';
import {applySequenceEditHistoryInside, readSequenceEditHistory} from '../packages/business/src/sequence-edit.ts';
import {sequenceSyncIntent, type SequenceSyncCommand} from '../packages/contracts/src/sequence-sync.ts';
import {createProjectAssetReferenceServices} from '../packages/business/src/project-asset-references.ts';
import {run} from '../packages/business/src/media-runtime.ts';
import {createServices} from '../packages/business/src/services.ts';
import {openAppLibrary} from '../packages/business/src/app-db/index.ts';
import {createProjectServiceApplication} from '../packages/business/src/project-service-application.ts';
import {CLIP_TRANSFORM_PROFILE} from '../packages/contracts/src/timeline-clip-transform.ts';
import {VOLUME_ENVELOPE_PROFILE, VOLUME_ENVELOPE_LIMITS} from '../packages/contracts/src/timeline-volume-envelope.ts';
import {compileClipTimeMap} from '../packages/contracts/src/timeline-clip-timing.ts';
import {TIMELINE_FPS, type TimelineFps} from '../packages/contracts/src/timeline-fps.ts';
import {instantiateSpeedPreset, timeMapPlanFrames, TIMELINE_SPEED_PRESETS} from '../packages/contracts/src/timeline-time-map.ts';
import type {Format5Clip} from '../packages/contracts/src/project-format5.ts';
import {PROJECT_READER_UPDATE_MESSAGE, PROJECT_READER_UPDATE_REQUIRED, TIMELINE_FPS_READER_FEATURE} from '../packages/contracts/src/project-reader-requirements.ts';
import type {TimeMapSpeed} from '../packages/contracts/src/timeline-time-map.ts';
import {sequenceEditSpeedIntentSchema} from '../packages/contracts/src/timeline-speed.ts';
import type {SequenceEditSpeedIntent, SpeedSetting} from '../packages/contracts/src/timeline-speed.ts';
import type {SequenceEditClipPropertiesPatch, SequenceEditHistoryView, SequenceEditReceipt} from '../packages/contracts/src/sequence-edit.ts';

const at = '2026-01-01T00:00:00.000Z';
const id = (number: number): string => `50000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const rootId = id(2), shotA = id(3), shotB = id(4), imageNode = id(5), freeImage = id(6), videoTrack2 = id(62);
const videoTrack = id(60), audioTrack = id(61);
const assetA = id(10), assetB = id(11), imageAsset = id(12), audioAsset = id(13), freeImageAsset = id(14);
const versionA = id(20), versionB = id(21), jobA = id(70), jobB = id(71);
const stillVersionA = id(24), stillJobA = id(74);
const clipA = id(30), clipB = id(31), clipImage = id(32), clipAudio = id(33), clipAudio2 = id(35), cueId = id(34);
const groupA = id(40), groupB = id(41), groupImage = id(42);
const timelineId = id(50);
const sha = (letter: string): string => letter.repeat(64);

function fixture(t: test.TestContext, fps: TimelineFps = 30, lockStillShot = false): ProjectStore {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'mioon-speed-'));
  const store = createProjectStore({projectId: id(1), projectFile: path.join(root, 'project.mioon'), targetFormat: FORMAT6_PROJECT_SCHEMA_VERSION, allowFormat6: true,
    locate: () => ({localDir: path.join(root, 'records'), cacheDir: path.join(root, 'cache'), tempDir: path.join(root, 'temp')})});
  t.after(() => {store.close(); rmSync(root, {recursive: true, force: true});});
  const projectId = store.projectId;
  const offset = 2 * fps - 60;
  const appliedVersionA = lockStillShot ? stillVersionA : versionA;
  const appliedAssetA = lockStillShot ? imageAsset : assetA;
  const versionModeA = lockStillShot ? 'locked' : 'follow';
  const node = (nodeId: string, type: string, extra: Record<string, unknown> = {}) =>
    ({id: nodeId, projectId, type, position: {x: 0, y: 0}, createdAt: at, ...extra});
  const timeline = {
    id: timelineId, projectId, revision: 1, width: 720, height: 1280, fps, durationFrames: 150 + offset,
    createdAt: at, updatedAt: at, mainTrack: {trackId: videoTrack, sequenceNodeId: rootId},
    tracks: [{id: videoTrack, name: 'V1', kind: 'video', orderIndex: 0, hidden: false, muted: false},
      {id: videoTrack2, name: 'V2', kind: 'video', orderIndex: 1, hidden: false, muted: false},
      {id: audioTrack, name: 'A1', kind: 'audio', orderIndex: 2, hidden: false, muted: false}],
    clips: [
      {id: clipA, trackId: videoTrack, name: 'Shot A', startFrame: 0, durationFrames: 2 * fps, sourceInFrame: 0,
        rect: {x: 0, y: 0, width: 720, height: 1280}, gain: 1, assetId: appliedAssetA, versionId: appliedVersionA, shotId: shotA,
        sourceState: 'ready', sequenceSource: {kind: 'shot', nodeId: shotA, segmentGroupId: groupA, versionMode: versionModeA}},
      {id: clipB, trackId: videoTrack, name: 'Shot B', startFrame: 60 + offset, durationFrames: 30, sourceInFrame: 0,
        rect: {x: 0, y: 0, width: 720, height: 1280}, gain: 1, assetId: null, versionId: null, jobId: null,
        sourceState: 'placeholder', sequenceSource: {kind: 'shot', nodeId: shotB, segmentGroupId: groupB, versionMode: 'follow'}},
      {id: clipImage, trackId: videoTrack, name: 'Image', startFrame: 90 + offset, durationFrames: 60, sourceInFrame: 0,
        rect: {x: 0, y: 0, width: 720, height: 1280}, gain: 1, assetId: imageAsset,
        sourceState: 'ready', sequenceSource: {kind: 'media', nodeId: imageNode, segmentGroupId: groupImage}},
      {id: clipAudio, trackId: audioTrack, name: 'Audio', startFrame: 65 + offset, durationFrames: 20, sourceInFrame: 0,
        rect: {x: 0, y: 0, width: 720, height: 1280}, gain: 1, assetId: audioAsset, sourceState: 'ready',
        anchor: {clipId: clipB, offsetFrames: 5}},
      {id: clipAudio2, trackId: audioTrack, name: 'Audio 2', startFrame: 120 + offset, durationFrames: 1, sourceInFrame: 0,
        rect: {x: 0, y: 0, width: 720, height: 1280}, gain: 1, assetId: audioAsset, sourceState: 'ready',
        anchor: {clipId: clipImage, offsetFrames: 30}},
    ],
    subtitles: {profileId: 'bottom_cjk_v1', cues: [{id: cueId, text: '示例', startFrame: 66 + offset, durationFrames: 2,
      anchor: {clipId: clipB, offsetFrames: 6}}]},
  };
  const baseline = {version: 1,
    board: [{nodeId: shotA, kind: 'shot', selectedVersionId: versionA}, {nodeId: shotB, kind: 'shot', selectedVersionId: null},
      {nodeId: imageNode, kind: 'media', assetId: imageAsset}],
    track: [{nodeId: shotA, segmentGroupId: groupA, clipId: clipA, kind: 'shot', versionMode: versionModeA, appliedVersionId: appliedVersionA},
      {nodeId: shotB, segmentGroupId: groupB, clipId: clipB, kind: 'shot', versionMode: 'follow', appliedVersionId: null},
      {nodeId: imageNode, segmentGroupId: groupImage, clipId: clipImage, kind: 'media', assetId: imageAsset}]};
  store.tx(() => {
    store.put('projects', {id: projectId, name: 'Synthetic speed editing', createdAt: at, updatedAt: at, revision: 1,
      ...(fps !== 30 ? {requiredReaderFeatures: [TIMELINE_FPS_READER_FEATURE]} : {})});
    store.put('assets', {id: assetA, projectId, mimeType: 'video/mp4', duration: 2, hasAudio: true, sha256: sha('a')});
    store.put('assets', {id: assetB, projectId, mimeType: 'video/mp4', duration: 3, sha256: sha('b')});
    store.put('assets', {id: imageAsset, projectId, mimeType: 'image/png', duration: null, sha256: sha('c')});
    store.put('assets', {id: audioAsset, projectId, mimeType: 'audio/wav', duration: 1, sha256: sha('d')});
    store.put('assets', {id: freeImageAsset, projectId, mimeType: 'image/png', duration: null, sha256: sha('e')});
    store.put('versions', {id: versionA, projectId, jobId: jobA, shotId: shotA, number: 1, assetId: assetA, sha256: sha('a'), createdAt: at});
    if (lockStillShot) store.put('versions', {id: stillVersionA, projectId, jobId: stillJobA, shotId: shotA,
      number: 2, assetId: imageAsset, sha256: sha('c'), createdAt: at});
    store.put('versions', {id: versionB, projectId, jobId: jobB, shotId: shotB, number: 1, assetId: assetB, sha256: sha('b'), createdAt: at});
    store.put('shots', {id: shotA, projectId, orderIndex: 0, selectedVersionId: versionA, duration: 2, createdAt: at, updatedAt: at});
    store.put('shots', {id: shotB, projectId, orderIndex: 1, selectedVersionId: null, duration: 1, createdAt: at, updatedAt: at});
    store.put('nodes', node(rootId, 'sequence_root', {name: 'Film'}));
    store.put('nodes', node(imageNode, 'image', {assetId: imageAsset}));
    store.put('nodes', node(freeImage, 'image', {assetId: freeImageAsset}));
    store.put('edges', {id: id(80), projectId, kind: 'sequence', source: rootId, target: shotA, createdAt: at});
    store.put('edges', {id: id(81), projectId, kind: 'sequence', source: shotA, target: shotB, createdAt: at});
    store.put('edges', {id: id(82), projectId, kind: 'sequence', source: shotB, target: imageNode, createdAt: at});
    store.put('timelines', timeline);
    store.db.prepare('INSERT INTO project.sequence_sync_state(timelineId,projectId,sequenceNodeId,revision,baseline) VALUES(?,?,?,?,?)')
      .run(timelineId, projectId, rootId, 1, JSON.stringify(baseline));
  });
  return store;
}

function editor(store: ProjectStore) {
  const service = createFormat5SequenceEditService(store);
  const projectId = store.projectId;
  function preview(operation: SequenceEditSpeedIntent['operation']) {
    return service.preview({projectId, requestId: randomUUID(), speedIntent: {side: 'timeline', operation}});
  }
  function apply(operation: SequenceEditSpeedIntent['operation']) {
    const reviewed = preview(operation);
    assert.ok('envelope' in reviewed, JSON.stringify(reviewed));
    const input = {projectId, envelope: reviewed.envelope, expectedPlanDigest: reviewed.planDigest};
    const receipt = service.commit(input) as SequenceEditReceipt;
    assert.equal(receipt.status, 'applied');
    return {receipt, replay: () => service.commit(input) as SequenceEditReceipt};
  }
  function properties(clipId: string, patch: SequenceEditClipPropertiesPatch) {
    const reviewed = service.preview({projectId, requestId: randomUUID(),
      propertiesIntent: {side: 'timeline', operation: {kind: 'clip-properties', edits: [{clipId, patch}]}}});
    assert.ok('envelope' in reviewed, JSON.stringify(reviewed));
    const receipt = service.commit({projectId, envelope: reviewed.envelope,
      expectedPlanDigest: reviewed.planDigest}) as SequenceEditReceipt;
    assert.equal(receipt.status, 'applied');
    return receipt;
  }
  function history(direction: 'undo' | 'redo', actionId: string) {
    const {position, revision} = service.history({projectId}) as SequenceEditHistoryView;
    const receipt = service[direction]({projectId, actionId, requestId: randomUUID(), expected: {position, revision}}) as SequenceEditReceipt;
    assert.equal(receipt.status, 'applied');
  }
  return {preview, apply, properties, history, service};
}

function saved(store: ProjectStore) {
  const timeline = readFormat5TimelineRecord(store.db, 'project');
  assert.ok(timeline);
  return timeline;
}

function state(store: ProjectStore) {
  return {
    timeline: saved(store),
    stamp: readProjectContentStamp(store.db),
    sync: store.db.prepare('SELECT revision,baseline FROM project.sequence_sync_state').get(),
    history: store.db.prepare('SELECT epoch,position,revision FROM main.editor_history_state').all(),
    actions: store.db.prepare('SELECT actionId FROM main.editor_history_entries ORDER BY position').all(),
    receipts: store.db.prepare('SELECT requestId FROM main.editor_requests ORDER BY requestId').all(),
  };
}

const constant = (numerator: number, denominator = 1): TimeMapSpeed =>
  ({kind: 'constant', rate: {numerator, denominator}});
function set(speed: TimeMapSpeed, patch: Partial<SpeedSetting> = {}, clipId = clipA): SequenceEditSpeedIntent['operation'] {
  return {kind: 'clip-speed', clipId, setting: {speed, direction: 'forward', pitchShift: false, interpolation: 'off', ...patch}};
}

function sourceFrames(store: ProjectStore, clipId = clipA): Int32Array {
  const timeline = saved(store), clip = timeline.clips.find(item => item.id === clipId);
  assert.ok(clip);
  const plan = compileClipTimeMap(clip, timeline);
  assert.ok(plan.ok, JSON.stringify(plan));
  const frames = timeMapPlanFrames(plan.value);
  assert.ok(frames.ok, JSON.stringify(frames));
  return frames.value;
}

test('the properties RPC admits blend by physical source PTS in the requested output window', async t => {
  const cases = [
    {fps: 24, admitted: [false, false, true]},
    {fps: 25, admitted: [false, false, true]},
    {fps: 30, admitted: [false, true, true]},
    {fps: 60, admitted: [true, true, true]},
  ];
  for (const {fps, admitted} of cases) {
    await t.test(`${fps} fps`, async t => {
      const store = fixture(t), references = createProjectAssetReferenceServices(store, {outsidePaths: {list: () => []}});
      const library = openAppLibrary({dataDir: path.join(store.projectDir, 'app')});
      const service = createServices(store, new Map(), {env: {}, application: createProjectServiceApplication(library, undefined, {})});
      const assetId = id(15), clipId = id(36), timeline = saved(store);
      const preview = (operation: SequenceEditSpeedIntent['operation']) => service.call('sequence.preview', {
        projectId: store.projectId, requestId: randomUUID(), speedIntent: {side: 'timeline', operation},
      }) as Promise<Record<string, unknown>>;
      try {
        const file = path.join(store.projectDir, 'phase-source.mp4');
        await run('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-n', '-filter_threads', '1',
          '-f', 'lavfi', '-i', `testsrc2=s=64x64:r=${fps}`, '-frames:v', String(fps * 2), '-c:v', 'libx264',
          '-threads:v', '1', '-pix_fmt', '+yuv420p', '-preset', 'ultrafast', '-qp', '0', '-video_track_timescale', '30000', file]);
        const {reference} = await references.referenceForImport(file);
        const sha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
        store.tx(() => store.put('assets', {id: assetId, projectId: store.projectId, name: 'Phase source', mimeType: 'video/mp4',
          duration: 2, hasAudio: false, reference: {...reference, fullSha256: sha256}, referenceRevision: 1,
          sha256, sizeBytes: reference.sizeBytes}));
        await service.call('sequence.history.get', {projectId: store.projectId});
        for (const [index, durationFrames] of [22, 27, 45].entries()) {
          const clip = {id: clipId, trackId: videoTrack2, name: 'Phase source', startFrame: 0, durationFrames,
            sourceInFrame: 0, rect: {x: 0, y: 0, width: 720, height: 1280}, gain: 1, assetId,
            sourceState: 'ready', anchor: null};
          store.tx(() => store.put('timelines', {...timeline, clips: [...timeline.clips, clip]}));
          const curve: TimeMapSpeed = {kind: 'curve', interpolation: 'log-pchip-v1', presetId: 'custom', points: [
            {sourceFrame: 0, rate: {numerator: 1, denominator: 4}},
            {sourceFrame: durationFrames, rate: {numerator: 2, denominator: 1}},
          ]};
          const before = state(store);
          const result = await preview(set(curve, {interpolation: 'blend'}, clipId));
          if (admitted[index]) assert.ok('envelope' in result, JSON.stringify(result));
          else assert.deepEqual(result, {ok: false, code: 'INTERPOLATION_UNAVAILABLE', ids: [clipId]});
          assert.deepEqual(state(store), before);
        }
      } finally {
        await service.drain();
        library.close();
      }
    });
  }
});

test('the properties RPC checks the actual owned pixel format for blend before returning an envelope', async t => {
  const store = fixture(t), references = createProjectAssetReferenceServices(store, {outsidePaths: {list: () => []}});
  const library = openAppLibrary({dataDir: path.join(store.projectDir, 'app')});
  const service = createServices(store, new Map(), {env: {}, application: createProjectServiceApplication(library, undefined, {})});
  const assetId = id(15), clipId = id(36), timeline = saved(store);
  const clip = {id: clipId, trackId: videoTrack2, name: 'Standalone video', startFrame: 0, durationFrames: 60,
    sourceInFrame: 0, rect: {x: 0, y: 0, width: 720, height: 1280}, gain: 1, assetId,
    sourceState: 'ready', anchor: null};
  const preview = (operation: SequenceEditSpeedIntent['operation']) => service.call('sequence.preview', {
    projectId: store.projectId, requestId: randomUUID(), speedIntent: {side: 'timeline', operation},
  }) as Promise<Record<string, unknown>>;
  try {
    for (const pixel of ['yuv420p10le', 'yuv420p'] as const) {
      const file = path.join(store.projectDir, pixel + '.mp4');
      await run('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-n', '-filter_threads', '1', '-noauto_conversion_filters',
        '-f', 'lavfi', '-i', 'nullsrc=s=64x64:r=30,format=' + pixel, '-frames:v', '60', '-c:v', 'libx264', '-threads:v', '1',
        '-pix_fmt', '+' + pixel, '-preset', 'ultrafast', '-qp', '0', file]);
      const {reference} = await references.referenceForImport(file);
      const sha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
      store.tx(() => {
        store.put('assets', {id: assetId, projectId: store.projectId, name: 'Standalone video', mimeType: 'video/mp4', duration: 2, hasAudio: false,
          reference: {...reference, fullSha256: sha256}, referenceRevision: pixel === 'yuv420p' ? 2 : 1, sha256, sizeBytes: reference.sizeBytes});
        if (pixel === 'yuv420p10le') store.put('timelines', {...timeline, clips: [...timeline.clips, clip]});
      });
      const before = state(store);
      const result = await preview(set(constant(1, 2), {interpolation: 'blend'}, clipId));
      if (pixel === 'yuv420p') assert.ok('envelope' in result, JSON.stringify(result));
      else assert.deepEqual(result, {ok: false, code: 'UNSUPPORTED_FORMAT', ids: [clipId]});
      assert.ok('envelope' in await preview(set(constant(2), {interpolation: 'blend'}, clipId)),
        'fast-only clips do not enter the blend probe');
      assert.deepEqual(state(store).timeline, before.timeline);
      assert.deepEqual(state(store).actions, before.actions);
      assert.deepEqual(state(store).receipts, before.receipts);
      if (pixel === 'yuv420p') {
        unlinkSync(file);
        assert.deepEqual(await preview(set(constant(1, 2), {interpolation: 'blend'}, clipId)),
          {ok: false, code: 'SPEED_SOURCE_NOT_READY', ids: [clipId]});
      }
    }
  } finally {
    await service.drain();
    library.close();
  }
});

test('identity and repeated identical speed edits are zero-write operations', t => {
  const store = fixture(t), api = editor(store);
  const noop = {ok: false, code: 'SEQUENCE_EDIT_NOOP', ids: [clipA],
    messageKey: 'editUi.error.SEQUENCE_EDIT_NOOP', message: '这次操作和当前状态相同，无需再次提交。'};
  const before = state(store);
  assert.deepEqual(api.preview(set(constant(1))), noop);
  assert.deepEqual(state(store), before);
  const speed = set(constant(3, 2));
  api.apply(speed);
  const committed = state(store);
  assert.deepEqual(api.preview(speed), noop);
  assert.deepEqual(state(store), committed);
});

test('integer project clocks persist through two-times speed, default freeze, replay and history', async t => {
  const previous = process.env.MIOON_FORMAT6_DEV;
  process.env.MIOON_FORMAT6_DEV = '1';
  t.after(() => {
    if (previous === undefined) delete process.env.MIOON_FORMAT6_DEV;
    else process.env.MIOON_FORMAT6_DEV = previous;
  });
  for (const fps of TIMELINE_FPS) await t.test(`${fps} fps`, t => {
    const store = fixture(t, fps), api = editor(store);
    const before = saved(store);
    const speed = api.apply(set(constant(2)));
    const sped = saved(store);
    const clip = sped.clips.find(item => item.id === clipA)!;
    assert.equal(clip.durationFrames, fps);
    assert.equal(clip.sourceSpanFrames, 2 * fps);
    assert.equal(clip.timing?.profile, 'timeline-speed-v1');
    assert.deepEqual(clip.timing.basis.sourceFps, {fpsNumerator: fps, fpsDenominator: 1});
    assert.deepEqual(clip.timing.basis.outputFps, clip.timing.basis.sourceFps);
    assert.equal(compileClipTimeMap(clip, {fps: fps === 30 ? 24 : 30}).ok, false);

    const freeze = api.apply({kind: 'freeze-frame', clipId: clipA, atFrame: fps - 1});
    const frozen = saved(store);
    const still = frozen.clips.find(item => item.timing?.profile === 'timeline-freeze-v1')!;
    assert.equal(still.durationFrames, 2 * fps);
    assert.equal(still.timing?.profile, 'timeline-freeze-v1');
    assert.equal(still.timing.sourceFrame, 2 * (fps - 1));
    assert.deepEqual(new Set(sourceFrames(store, still.id)), new Set([2 * (fps - 1)]));
    assert.equal(frozen.subtitles?.cues[0].startFrame, fps + 2 * fps + 6);
    assert.deepEqual(speed.replay(), speed.receipt);
    assert.deepEqual(freeze.replay(), freeze.receipt);
    assert.deepEqual(saved(store), frozen);

    api.history('undo', freeze.receipt.actionId);
    assert.deepEqual(saved(store).clips, sped.clips);
    api.history('undo', speed.receipt.actionId);
    assert.deepEqual(saved(store).clips, before.clips);
    api.history('redo', speed.receipt.actionId);
    api.history('redo', freeze.receipt.actionId);
    assert.equal(saved(store).fps, fps);
    assert.deepEqual(saved(store).clips, frozen.clips);
  });
});

test('native and Mio placement project a standalone range inward on all four project clocks', async t => {
  const previous = process.env.MIOON_FORMAT6_DEV;
  process.env.MIOON_FORMAT6_DEV = '1';
  t.after(() => {
    if (previous === undefined) delete process.env.MIOON_FORMAT6_DEV;
    else process.env.MIOON_FORMAT6_DEV = previous;
  });
  for (const [fps, inFrame, length] of [[24, 1, 23], [25, 1, 24], [30, 1, 30], [60, 2, 60]] as const) {
    await t.test(`${fps} fps`, t => {
      const store = fixture(t, fps), api = editor(store);
      const action = {kind: 'insert-asset', assetId: assetA, trackId: videoTrack2, startFrame: 0,
        assetRange: {inFrame: 1, outFrame: 31}} as const;
      const plan = previewMioSequenceAction(store, store.projectId, randomUUID(), action);
      const committed = commitMioSequenceAction(store, plan);
      const overlay = saved(store).clips.find(clip => clip.trackId === videoTrack2)!;
      assert.equal(overlay.sourceInFrame, inFrame);
      assert.equal(overlay.durationFrames, length);
      assert.deepEqual(commitMioSequenceAction(store, plan), committed);

      const native = api.service.preview({projectId: store.projectId, requestId: randomUUID(), intents: [
        {side: 'timeline', operation: {kind: 'track', edit: {...action, trackId: null}}},
      ]});
      assert.ok('envelope' in native, JSON.stringify(native));
      const nativeReceipt = api.service.commit({projectId: store.projectId, envelope: native.envelope,
        expectedPlanDigest: native.planDigest}) as SequenceEditReceipt;
      assert.equal(nativeReceipt.status, 'applied');
      const inserted = saved(store).clips.find(clip => clip.trackId === videoTrack && clip.assetId === assetA && clip.id !== clipA)!;
      assert.equal(inserted.sourceInFrame, inFrame);
      assert.equal(inserted.durationFrames, length);

      assert.throws(() => previewMioSequenceAction(store, store.projectId, randomUUID(),
        {...action, trackId: null, assetRange: {inFrame: 1, outFrame: 61}}), {code: 'SOURCE_BOUNDS'});
      if (fps < 30) assert.throws(() => previewMioSequenceAction(store, store.projectId, randomUUID(),
        {...action, trackId: null, assetRange: {inFrame: 1, outFrame: 2}}), {code: 'INVALID_CLIP_FRAMES'});
    });
  }
});

test('eight constant rates preserve source range and carry suffix clips and anchors', async t => {
  const rates = [[1, 10, 600], [1, 4, 240], [1, 2, 120], [11, 10, 55], [3, 2, 40], [2, 1, 30], [4, 1, 15], [10, 1, 6]];
  for (const [numerator, denominator, frames] of rates) {
    await t.test(`${numerator}/${denominator}`, t => {
      const store = fixture(t), api = editor(store);
      const receipt = api.apply(set(constant(numerator, denominator), {interpolation: 'blend'})).receipt;
      const timeline = saved(store);
      const clip = timeline.clips.find(item => item.id === clipA)!;
      assert.equal(clip.durationFrames, frames);
      assert.equal(clip.sourceInFrame, 0);
      assert.equal(clip.sourceSpanFrames, 60);
      assert.equal(clip.timing?.profile, 'timeline-speed-v1');
      assert.equal(clip.timing.interpolation, numerator < denominator ? 'blend' : 'off');
      assert.equal(timeline.clips.find(item => item.id === clipB)!.startFrame, frames);
      assert.equal(timeline.clips.find(item => item.id === clipImage)!.startFrame, frames + 30);
      assert.equal(timeline.clips.find(item => item.id === clipAudio)!.startFrame, frames + 5);
      assert.equal(timeline.clips.find(item => item.id === clipAudio2)!.startFrame, frames + 60);
      assert.equal(timeline.subtitles?.cues[0].startFrame, frames + 6);
      assert.equal(receipt.history.position, 1);
    });
  }
});

test('all eight shared presets pass preview and retain their absolute curve points', async t => {
  assert.equal(TIMELINE_SPEED_PRESETS.length, 8);
  for (const {id: presetId} of TIMELINE_SPEED_PRESETS) {
    await t.test(presetId, t => {
      const store = fixture(t), api = editor(store);
      const speed = instantiateSpeedPreset(presetId, 0, 60);
      assert.ok(speed.ok);
      if (presetId === 'none') {
        const preview = api.preview(set(speed.value));
        assert.ok('code' in preview);
        assert.equal(preview.code, 'SEQUENCE_EDIT_NOOP');
        return;
      }
      api.apply(set(speed.value));
      const timing = saved(store).clips.find(item => item.id === clipA)?.timing;
      assert.equal(timing?.profile, 'timeline-speed-v1');
      assert.deepEqual(timing.basis.speed, speed.value);
      assert.equal(sourceFrames(store).length, timing.outputWindow.toFrame);
    });
  }
});

test('two direction flips restore exactly the original samples and sound settings leave the window alone', t => {
  const store = fixture(t), api = editor(store);
  const rate = constant(3, 2);
  api.apply(set(rate));
  const forward = sourceFrames(store);
  const timing = saved(store).clips.find(item => item.id === clipA)!.timing;
  api.apply(set(rate, {direction: 'reverse'}));
  const reverse = sourceFrames(store);
  assert.equal(reverse[0], 59);
  assert.equal(reverse.length, forward.length);
  assert.notDeepEqual(reverse, forward);
  api.apply(set(rate, {direction: 'forward', pitchShift: true}));
  assert.deepEqual(sourceFrames(store), forward);
  const current = saved(store).clips.find(item => item.id === clipA)!.timing;
  assert.equal(current?.profile, 'timeline-speed-v1');
  assert.equal(timing?.profile, 'timeline-speed-v1');
  assert.deepEqual(current.basis, timing.basis);
  const before = current;
  api.apply(set(rate, {pitchShift: false, interpolation: 'optical'}));
  const after = saved(store).clips.find(item => item.id === clipA)!.timing;
  assert.equal(after?.profile, 'timeline-speed-v1');
  assert.deepEqual(after, {...before, pitchShift: false});
});

test('freeze inserts one locked silent row at the first, middle and last playable frame', async t => {
  for (const atFrame of [0, 24, 59]) {
    await t.test(String(atFrame), t => {
      const store = fixture(t), api = editor(store);
      const before = saved(store);
      const request = api.apply({kind: 'freeze-frame', clipId: clipA, atFrame});
      const timeline = saved(store);
      const pieces = timeline.clips.filter(clip => clip.sequenceSource?.nodeId === shotA);
      assert.equal(pieces.length, atFrame === 0 ? 2 : 3);
      const frozen = pieces.find(clip => clip.timing?.profile === 'timeline-freeze-v1');
      assert.ok(frozen);
      assert.deepEqual(frozen.timing, {profile: 'timeline-freeze-v1', sourceFrame: atFrame, sourceVersionId: versionA, sourceSha256: sha('a')});
      assert.equal(frozen.startFrame, atFrame);
      assert.equal(frozen.durationFrames, 60);
      assert.equal(frozen.muted, true);
      assert.equal(frozen.sourceSpanFrames, 1);
      assert.equal(frozen.sequenceSource?.kind === 'shot' && frozen.sequenceSource.versionMode, 'locked');
      assert.equal(timeline.clips.find(clip => clip.id === clipB)?.startFrame, 120);
      assert.equal(timeline.clips.find(clip => clip.id === clipAudio)?.startFrame, 125);
      assert.equal(timeline.subtitles?.cues[0].startFrame, 126);
      const inserted = state(store);
      assert.deepEqual(request.replay(), request.receipt);
      assert.deepEqual(state(store), inserted);
      api.history('undo', request.receipt.actionId);
      assert.deepEqual(saved(store).clips, before.clips);
      api.history('redo', request.receipt.actionId);
      assert.deepEqual(saved(store).clips, timeline.clips);
    });
  }
});

const overlayId = id(91), overlayNeighbourId = id(92);
const anchoredOverlay: Format5Clip = {
  id: overlayId, trackId: videoTrack2, name: 'Anchored overlay', assetId: assetA, sourceState: 'ready',
  startFrame: 8, durationFrames: 60, sourceInFrame: 0, gain: 1, rect: {x: 0, y: 0, width: 720, height: 1280},
  anchor: {clipId: clipA, offsetFrames: 8},
};

test('anchored auxiliary freeze preserves valid host offsets at the start, middle and end', async t => {
  const scenarios = [
    ...[8, 29, 67].map(atFrame => ({atFrame, ownerId: clipA, ownerStart: 0, ownerEnd: 60})),
    {atFrame: 85, ownerId: clipB, ownerStart: 60, ownerEnd: 90},
  ];
  for (const {atFrame, ownerId, ownerStart, ownerEnd} of scenarios) {
    await t.test(String(atFrame), t => {
      const store = fixture(t), api = editor(store), original = saved(store);
      const startFrame = ownerStart + 8;
      const overlay = {...anchoredOverlay, startFrame, anchor: {clipId: ownerId, offsetFrames: 8}};
      store.tx(() => store.put('timelines', {...original, clips: [...original.clips, overlay]}));
      const before = state(store);
      const request = api.apply({kind: 'freeze-frame', clipId: overlayId, atFrame, durationFrames: 5});
      const after = state(store);
      const excludedOverlay = (clips: Format5Clip[]) => clips.filter(clip => clip.trackId !== videoTrack2);
      assert.deepEqual(excludedOverlay(after.timeline.clips), excludedOverlay(before.timeline.clips));
      assert.deepEqual(after.timeline.subtitles, before.timeline.subtitles);
      assert.deepEqual(after.sync, before.sync);
      const parts = after.timeline.clips.filter(clip => clip.trackId === videoTrack2);
      const sourceFrame = atFrame - startFrame;
      const windows: [number, number, number][] = atFrame === startFrame
        ? [[startFrame, 5, 0], [startFrame + 5, 60, 0]]
        : [[startFrame, sourceFrame, 0], [atFrame, 5, sourceFrame], [atFrame + 5, 60 - sourceFrame, sourceFrame]];
      assert.deepEqual(parts.map(clip => [clip.startFrame, clip.durationFrames, clip.sourceInFrame]), windows);
      assert.deepEqual(parts.map(clip => clip.anchor), windows.map(([start]) => start < ownerEnd
        ? {clipId: ownerId, offsetFrames: start - ownerStart} : null));
      const frozen = parts.find(clip => clip.timing?.profile === 'timeline-freeze-v1');
      assert.ok(frozen);
      assert.deepEqual(frozen.timing, {profile: 'timeline-freeze-v1', sourceFrame, sourceVersionId: null, sourceSha256: sha('a')});
      assert.equal(frozen.muted, true);
      assert.equal(after.actions.length, before.actions.length + 1);
      assert.deepEqual(request.replay(), request.receipt);
      assert.deepEqual(state(store), after);
      api.history('undo', request.receipt.actionId);
      assert.deepEqual(saved(store).clips, before.timeline.clips);
      api.history('redo', request.receipt.actionId);
      assert.deepEqual(saved(store).clips, after.timeline.clips);
    });
  }
});

test('an auxiliary freeze overlapping another clip on its track is rejected without writes', t => {
  const store = fixture(t), api = editor(store), original = saved(store);
  store.tx(() => store.put('timelines', {...original, clips: [...original.clips, anchoredOverlay,
    {...anchoredOverlay, id: overlayNeighbourId, startFrame: 71, durationFrames: 5, anchor: null}]}));
  const before = state(store);
  const preview = api.preview({kind: 'freeze-frame', clipId: overlayId, atFrame: 29, durationFrames: 5});
  assert.ok('code' in preview);
  assert.equal(preview.code, 'SEQUENCE_EDIT_ANCHOR_CONFLICT');
  assert.equal(preview.ids.length, 2);
  assert.ok(preview.ids.includes(overlayNeighbourId));
  assert.deepEqual(state(store), before);
});

test('timing of an auxiliary clip does not ripple the main track, and overlap is rejected atomically', t => {
  const store = fixture(t), api = editor(store);
  const before = state(store);
  api.apply(set(constant(2), {}, clipAudio));
  const after = state(store);
  assert.deepEqual(after.timeline.clips.filter(clip => clip.trackId === videoTrack), before.timeline.clips.filter(clip => clip.trackId === videoTrack));
  assert.equal(after.timeline.clips.find(clip => clip.id === clipAudio)?.durationFrames, 10);
  const preview = api.preview(set(constant(1, 10), {}, clipAudio));
  assert.ok('code' in preview);
  assert.equal(preview.code, 'SEQUENCE_EDIT_ANCHOR_CONFLICT');
  assert.deepEqual(new Set(preview.ids), new Set([clipAudio, clipAudio2]));
  assert.deepEqual(state(store), after);
});

test('a main-track speed change that would overlap a subtitle writes nothing', t => {
  const store = fixture(t), api = editor(store);
  const freeCue = id(89);
  const timeline = saved(store);
  store.tx(() => store.put('timelines', {...timeline, subtitles: {...timeline.subtitles!,
    cues: [...timeline.subtitles!.cues, {id: freeCue, text: 'Independent', startFrame: 36, durationFrames: 2, anchor: null}]}}));
  const before = state(store);
  const preview = api.preview(set(constant(2)));
  assert.ok('code' in preview);
  assert.equal(preview.code, 'SEQUENCE_EDIT_ANCHOR_CONFLICT');
  assert.deepEqual(new Set(preview.ids), new Set([freeCue, cueId]));
  assert.deepEqual(state(store), before);
});

test('static images and placeholders return their specific explicit failures', t => {
  const store = fixture(t), api = editor(store);
  for (const [clipId, code] of [[clipImage, 'SPEED_NOT_SUPPORTED'], [clipB, 'SPEED_SOURCE_NOT_READY']]) {
    assert.deepEqual(api.preview(set(constant(2), {}, clipId)), {ok: false, code, ids: [clipId]});
  }
});

test('ordinary splits preserve still-image source positions on both tracks and advance video', async t => {
  const cases = [
    {name: 'main-track still', assetId: imageAsset, trackId: videoTrack, sourceAtCut: 0, shotBacked: false},
    {name: 'auxiliary still', assetId: imageAsset, trackId: videoTrack2, sourceAtCut: 0, shotBacked: false},
    {name: 'main-track video', assetId: assetB, trackId: videoTrack, sourceAtCut: 45, shotBacked: false},
    {name: 'main-track shot locked to a PNG while the board selects video',
      assetId: imageAsset, trackId: videoTrack, sourceAtCut: 0, shotBacked: true},
    {name: 'main-track shot following a video', assetId: assetA, trackId: videoTrack, sourceAtCut: 45, shotBacked: true},
  ];
  for (const {name, assetId, trackId, sourceAtCut, shotBacked} of cases) {
    await t.test(name, t => {
      const lockStillShot = shotBacked && assetId === imageAsset;
      const store = fixture(t, 30, lockStillShot), api = editor(store), projectId = store.projectId;
      const preview = (command: SequenceSyncCommand) => {
        const plan = api.service.preview({projectId, requestId: randomUUID(), intents: [sequenceSyncIntent(command)]});
        assert.ok('envelope' in plan, JSON.stringify(plan));
        return {projectId, envelope: plan.envelope, expectedPlanDigest: plan.planDigest};
      };
      if (!shotBacked) {
        const insert = preview({kind: 'insert-asset', assetId, trackId: trackId === videoTrack ? null : trackId, startFrame: 0});
        assert.equal((api.service.commit(insert) as SequenceEditReceipt).status, 'applied');
      }
      // The preloaded shot cases have no preceding editor action to initialize history.
      api.service.history({projectId});
      const before = state(store);
      const original = before.timeline.clips.find(clip => clip.trackId === trackId && clip.startFrame === 0 && clip.assetId === assetId);
      assert.ok(original);
      assert.equal(original.durationFrames, shotBacked ? 60 : 90);
      assert.equal(original.sourceInFrame, 0);
      if (shotBacked) {
        assert.equal(original.id, clipA);
        assert.equal(original.sequenceSource?.kind, 'shot');
        assert.equal(original.versionId, lockStillShot ? stillVersionA : versionA);
      }

      const rightClipId = randomUUID();
      const command = {kind: 'clip-split', clipId: original.id, offsetFrames: 45, rightClipId} as const;
      if (assetId === imageAsset) {
        const invalid = api.service.preview({projectId, requestId: randomUUID(),
          intents: [sequenceSyncIntent({...command, rightSourceInFrame: 45})]});
        assert.ok('code' in invalid);
        assert.equal(invalid.code, 'SOURCE_BOUNDS');
      }
      const split = preview(command);
      assert.deepEqual(state(store), before, 'preview leaves timeline and history unchanged');
      const receipt = api.service.commit(split) as SequenceEditReceipt;
      assert.equal(receipt.status, 'applied');
      const after = state(store);
      assert.equal(after.timeline.clips.length, before.timeline.clips.length + 1);
      assert.equal(after.timeline.durationFrames, before.timeline.durationFrames);
      assert.equal(after.actions.length, before.actions.length + 1);
      assert.equal(after.receipts.length, before.receipts.length + 1);
      const left = after.timeline.clips.find(clip => clip.id === original.id);
      const right = after.timeline.clips.find(clip => clip.id === rightClipId);
      assert.deepEqual(left, {...original, durationFrames: 45});
      const rightFrames = {id: rightClipId, startFrame: 45, durationFrames: original.durationFrames - 45, sourceInFrame: sourceAtCut};
      if (shotBacked) {
        assert.partialDeepStrictEqual(right, {...rightFrames, trackId, assetId, versionId: original.versionId,
          sequenceSource: original.sequenceSource});
      } else {
        assert.deepEqual(right, {...original, ...rightFrames,
          ...(original.anchor ? {anchor: {clipId: original.anchor.clipId, offsetFrames: 45}} : {})});
      }

      assert.deepEqual(api.service.commit(split), receipt);
      assert.deepEqual(state(store), after, 'replaying the commit does not add history or mutate the split');
      api.history('undo', receipt.actionId);
      assert.deepEqual(saved(store).clips, before.timeline.clips);
      const undone = state(store);
      assert.deepEqual(api.service.commit(split), receipt);
      assert.deepEqual(state(store), undone, 'replaying the commit does not redo an undone split');
      api.history('redo', receipt.actionId);
      assert.deepEqual(saved(store).clips, after.timeline.clips);
    });
  }
});

test('separated audio inherits the mapped source window and a frozen clip cannot be unmuted', t => {
  const store = fixture(t), api = editor(store);
  api.apply(set(constant(1, 2), {direction: 'reverse'}));
  const before = saved(store).clips.find(clip => clip.id === clipA)!;
  const reviewed = api.service.preview({projectId: store.projectId, requestId: randomUUID(),
    soundIntent: {side: 'timeline', operation: {kind: 'separate-sound', clipId: clipA}}});
  assert.ok('envelope' in reviewed, JSON.stringify(reviewed));
  api.service.commit({projectId: store.projectId, envelope: reviewed.envelope, expectedPlanDigest: reviewed.planDigest});
  const timeline = saved(store);
  const separated = timeline.clips.find(clip => clip.soundOnly);
  assert.ok(separated);
  assert.deepEqual(separated.timing, before.timing);
  assert.equal(separated.sourceInFrame, before.sourceInFrame);
  assert.equal(separated.sourceSpanFrames, before.sourceSpanFrames);
  assert.equal(separated.durationFrames, before.durationFrames);
  assert.equal(timeline.clips.find(clip => clip.id === clipA)!.muted, true);

  api.history('undo', reviewed.envelope.actionId);
  const firstSourceFrame = sourceFrames(store)[0];
  api.apply({kind: 'freeze-frame', clipId: clipA, atFrame: 0});
  const frozen = saved(store).clips.find(clip => clip.timing?.profile === 'timeline-freeze-v1')!;
  assert.equal(frozen.sourceInFrame, firstSourceFrame);
  const unmute = api.service.preview({projectId: store.projectId, requestId: randomUUID(),
    propertiesIntent: {side: 'timeline', operation: {kind: 'clip-properties', edits: [{clipId: frozen.id, patch: {muted: false}}]}}});
  assert.ok('code' in unmute);
  assert.equal(unmute.code, 'SEQUENCE_EDIT_CLIP_PROPERTIES_INVALID');
});

test('following versions are checked against the visible source window, including the last output interval', t => {
  const store = fixture(t), api = editor(store);
  const shortVersion = id(22), fittingVersion = id(23);
  store.tx(() => {
    for (const [versionId, assetId, jobId, frames] of [[shortVersion, id(15), id(72), 59], [fittingVersion, id(16), id(73), 45]] as const) {
      store.put('assets', {id: assetId, projectId: store.projectId, mimeType: 'video/mp4', duration: frames / 30, sha256: sha('f')});
      store.put('versions', {id: versionId, projectId: store.projectId, shotId: shotA, assetId, jobId,
        number: 2, sha256: sha('f'), createdAt: at});
    }
  });
  function run(operation: unknown): SequenceEditReceipt {
    const reviewed = api.service.preview({projectId: store.projectId, requestId: randomUUID(), intents: [operation]});
    assert.ok('envelope' in reviewed, JSON.stringify(reviewed));
    const receipt = api.service.commit({projectId: store.projectId, envelope: reviewed.envelope,
      expectedPlanDigest: reviewed.planDigest}) as SequenceEditReceipt;
    assert.equal(receipt.status, 'applied');
    return receipt;
  }
  const follow = (versionId: string, frames: number) => run({side: 'board', operation: {
    kind: 'board-version', nodeId: shotA, version: {id: versionId, sourceFrames: frames},
  }});
  api.apply(set(constant(10)));
  const first = saved(store).clips.find(clip => clip.id === clipA)!;
  assert.equal(first.durationFrames, 6);
  const rejected = follow(shortVersion, 59);
  assert.equal(rejected.warnings?.[0]?.code, 'SOURCE_TOO_SHORT');
  assert.equal(saved(store).clips.find(clip => clip.id === clipA)?.versionId, versionA);
  run({side: 'timeline', operation: {kind: 'track', edit: {kind: 'trim', clipId: clipA, durationFrames: 4}}});
  const trimmed = saved(store).clips.find(clip => clip.id === clipA)!;
  assert.equal(trimmed.sourceSpanFrames, 40);
  follow(fittingVersion, 45);
  const result = saved(store).clips.find(clip => clip.id === clipA)!;
  assert.equal(result.versionId, fittingVersion);
  assert.deepEqual(result.timing, trimmed.timing);
});

test('shortening a speed clip clips its volume envelope and interpolates the new endpoint', t => {
  const store = fixture(t), api = editor(store);
  const volumeEnvelope = {profileId: VOLUME_ENVELOPE_PROFILE,
    points: [{frame: 0, multiplier: 1}, {frame: 20, multiplier: 0.5}, {frame: 60, multiplier: 0}]};
  api.properties(clipA, {volumeEnvelope});
  const shortened = api.apply(set(constant(2)));
  const clip = saved(store).clips.find(item => item.id === clipA)!;
  assert.equal(clip.durationFrames, 30);
  assert.deepEqual(clip.volumeEnvelope, {...volumeEnvelope,
    points: [{frame: 0, multiplier: 1}, {frame: 20, multiplier: 0.5}, {frame: 30, multiplier: 0.375}]});
  api.history('undo', shortened.receipt.actionId);
  assert.deepEqual(saved(store).clips.find(item => item.id === clipA)?.volumeEnvelope, volumeEnvelope);
});

test('a long retimed clip keeps effects when edited, replaced and separated', t => {
  const store = fixture(t), api = editor(store);
  const longClip = id(91), longAsset = id(18), replacementAsset = id(19);
  const timeline = saved(store);
  const source: Format5Clip = {id: longClip, trackId: videoTrack2, name: 'Long video', assetId: longAsset,
    sourceState: 'ready', sourceInFrame: 0, startFrame: 0, durationFrames: 2_000, gain: 1, anchor: null,
    rect: {x: 0, y: 0, width: timeline.width, height: timeline.height}};
  store.tx(() => {
    for (const [assetId, letter] of [[longAsset, 'f'], [replacementAsset, '9']]) {
      store.put('assets', {id: assetId, projectId: store.projectId, mimeType: 'video/mp4', duration: 70, hasAudio: true, sha256: sha(letter)});
    }
    store.put('timelines', {...timeline, durationFrames: source.durationFrames, clips: [...timeline.clips, source]});
  });
  const transform = {profileId: CLIP_TRANSFORM_PROFILE, keyframes: [{frame: 0, x: 0, y: 0, scale: 1}],
    rotation: 0, crop: {left: 0, top: 0, right: 0, bottom: 0}};
  const volumeEnvelope = {profileId: VOLUME_ENVELOPE_PROFILE, points: [{frame: 0, multiplier: 1}, {frame: 2_000, multiplier: 0}]};
  api.properties(longClip, {transform, volumeEnvelope});

  api.apply(set(constant(1, 10), {}, longClip));
  const slowed = saved(store).clips.find(clip => clip.id === longClip)!;
  assert.equal(slowed.durationFrames, 20_000);
  assert.ok(slowed.durationFrames > VOLUME_ENVELOPE_LIMITS.frames);
  assert.deepEqual(slowed.volumeEnvelope, volumeEnvelope);
  assert.deepEqual(slowed.transform, transform);
  const editedTransform = {...transform, keyframes: [...transform.keyframes, {frame: 19_000, x: 10, y: 0, scale: 1}]};
  const editedEnvelope = {...volumeEnvelope, points: [...volumeEnvelope.points, {frame: 19_000, multiplier: 0.5}]};
  api.properties(longClip, {transform: editedTransform, volumeEnvelope: editedEnvelope});
  api.properties(longClip, {sourceReplacement: {assetId: replacementAsset}});

  const replaced = saved(store).clips.find(clip => clip.id === longClip)!;
  assert.equal(replaced.assetId, replacementAsset);
  assert.deepEqual(replaced.timing, slowed.timing);
  assert.deepEqual(replaced.transform, editedTransform);
  assert.deepEqual(replaced.volumeEnvelope, editedEnvelope);
  const reviewed = api.service.preview({projectId: store.projectId, requestId: randomUUID(),
    soundIntent: {side: 'timeline', operation: {kind: 'separate-sound', clipId: longClip}}});
  assert.ok('envelope' in reviewed, JSON.stringify(reviewed));
  api.service.commit({projectId: store.projectId, envelope: reviewed.envelope, expectedPlanDigest: reviewed.planDigest});
  const separated = saved(store).clips.find(clip => clip.soundOnly && clip.assetId === replacementAsset);
  assert.ok(separated);
  assert.equal(separated.durationFrames, 20_000);
  assert.deepEqual(separated.timing, replaced.timing);
  assert.deepEqual(separated.volumeEnvelope, editedEnvelope);

  api.apply(set(constant(4, 21), {}, longClip));
  const shortened = saved(store).clips.find(clip => clip.id === longClip)!;
  assert.equal(shortened.durationFrames, 10_500);
  assert.deepEqual(shortened.volumeEnvelope, {...volumeEnvelope,
    points: [...volumeEnvelope.points, {frame: 10_500, multiplier: 0.25}]});
});

test('a held future format 6 project refuses patches, history and receipt replay without writes', t => {
  const store = fixture(t), db = store.db, projectId = store.projectId, api = editor(store);
  const {operation: mioOperation} = sequenceEditSpeedIntentSchema.parse({side: 'timeline', operation: set(constant(1, 2))});
  const mioPlan = previewMioSequenceAction(store, projectId, randomUUID(), mioOperation);
  const mioReceipt = commitMioSequenceAction(store, mioPlan);
  assert.equal(mioReceipt.status, 'applied');
  const {receipt, replay} = api.apply(set(constant(2)));
  const undo = {projectId, actionId: receipt.actionId, requestId: randomUUID(),
    expected: {position: receipt.history.position, revision: receipt.history.revision}};
  const undone = api.service.undo(undo) as SequenceEditReceipt;
  assert.equal(undone.status, 'applied');
  const redo = {...undo, requestId: randomUUID(),
    expected: {position: undone.history.position, revision: undone.history.revision}};
  const entry = readSequenceEditHistoryEntry(store, receipt.actionId);
  assert.ok(entry);
  const oldContext = readSequenceSyncContext(store);
  const mioUndo = prepareMioSequenceUndo(store, projectId, randomUUID(), mioReceipt.actionId);
  const preview = api.preview(set(constant(3, 2)));
  assert.ok('envelope' in preview);
  const confirm = {projectId, envelope: preview.envelope, expectedPlanDigest: preview.planDigest};

  // A raw fixture write represents a later reader on a still-held project.
  db.exec('BEGIN');
  db.prepare("UPDATE project.projects SET data=json_set(data,'$.requiredReaderFeatures',json(?)) WHERE id=?")
    .run(JSON.stringify(['future-speed-fixture-v1', TIMELINE_FPS_READER_FEATURE]), projectId);
  db.prepare("UPDATE project.timelines SET data=json_set(data,'$.fps',24) WHERE id=?").run(timelineId);
  db.exec('COMMIT');
  const appError = {code: PROJECT_READER_UPDATE_REQUIRED, message: PROJECT_READER_UPDATE_MESSAGE, status: 409};
  const historyFile = db.prepare('PRAGMA database_list').all().find(row => row.name === 'main')?.file;
  assert.equal(typeof historyFile, 'string');
  const writes = () => db.prepare('SELECT total_changes() AS changes').get()?.changes;
  const before = {project: readFileSync(store.projectFile), history: readFileSync(historyFile as string),
    files: readdirSync(store.root).sort(), historyFiles: readdirSync(store.localDir).sort(), writes: writes()};

  for (const attempt of [
    () => api.preview(set(constant(2))),
    () => api.service.commit(confirm),
    replay,
    () => api.service.undo(undo),
    () => api.service.redo(redo),
    () => api.service.history({projectId}),
    () => readSequenceEditHistory(store),
    () => prepareSequenceEditHistory(store),
    () => readSequenceEditHistoryEntry(store, receipt.actionId),
    () => findSequenceEditReceipt(store, receipt.requestId),
    () => previewMioSequenceAction(store, projectId, randomUUID(), {kind: 'replace-source', clipId: randomUUID(), assetId: randomUUID()}),
    () => commitMioSequenceAction(store, mioPlan),
    () => prepareMioSequenceUndo(store, projectId, randomUUID(), mioReceipt.actionId),
    () => applyMioSequenceUndo(store, mioUndo),
    () => readSequenceSyncContext(store),
  ]) assert.throws(attempt, appError);

  let entered = false;
  assert.throws(() => store.tx(() => {entered = true;}), appError);
  assert.equal(entered, false);

  db.exec('BEGIN');
  try {
    const canvasPatch = {version: 1, rows: [], guards: [], anchors: [], order: null, dependencyDigest: sha('a')} as const;
    assert.throws(() => applyCanvasPatch(store, canvasPatch, canvasPatch, at), appError);
    assert.throws(() => applySequenceEditStateDelta(store, entry.afterPatch, oldContext), appError);
    assert.throws(() => applySequenceEditTimelineDelta(store, entry.afterPatch.timeline, oldContext), appError);
    assert.throws(() => applySequenceEditBaselineDelta(store, entry.afterPatch.timeline.baseline, oldContext), appError);
    assert.throws(() => applySequenceEditHistoryInside(store, 'undo', undo, () => {entered = true;}), appError);
    assert.equal(entered, false);
    assert.equal(writes(), before.writes);
  } finally {db.exec('ROLLBACK');}
  assert.deepEqual(readFileSync(store.projectFile), before.project);
  assert.deepEqual(readFileSync(historyFile as string), before.history);
  assert.deepEqual(readdirSync(store.root).sort(), before.files);
  assert.deepEqual(readdirSync(store.localDir).sort(), before.historyFiles);
});
