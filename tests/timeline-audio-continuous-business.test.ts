import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, createHash} from 'node:crypto';
import {lstat, mkdir, mkdtemp, realpath, rename, rm, utimes, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {readFormat5AudioProjection} from '../packages/business/src/format5-timeline-render.ts';
import {createInspectionServices} from '../packages/business/src/inspection.ts';
import {validateManagedSource, verifiedManagedHash} from '../packages/business/src/managed-media.ts';
import {FORMAT5_PROJECT_SCHEMA_VERSION} from '../packages/business/src/project-file/schema/databases.ts';
import {createProjectStore} from '../packages/business/src/project-file/store.ts';
import {referenceForPublishedMedia, registerProjectMediaStore} from '../packages/business/src/project-media-storage.ts';
import {createProjectAudioSnapshotStamp, createTimelineAudioContinuousServices} from '../packages/business/src/timeline-audio-continuous.ts';
import {TIMELINE_LIMITS} from '../packages/contracts/src/timeline-limits.ts';

interface BusinessClip {id: string; trackId: string; assetId: string; startFrame: number; durationFrames: number; sourceInFrame: number; gain: number; [key: string]: unknown}
interface BusinessTrack {id: string; orderIndex: number; kind: string; hidden: boolean; muted: boolean; [key: string]: unknown}
interface BusinessAsset {id: string; projectId: string; sha256: string; sizeBytes: number; duration: number; mimeType: string; hasAudio: boolean; relativePath: string; [key: string]: unknown}
interface BusinessSnapshot {timeline: {id: string; projectId: string; revision: number; fps: number; durationFrames: number; tracks: BusinessTrack[]; clips: BusinessClip[]; [key: string]: unknown}; assets: BusinessAsset[]}
interface BusinessInfo {dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number}
interface BusinessOpen {sourceInFrame: number; frameCount: number; trimStartFrame: number}
interface BusinessCalls {hashes: number; probes: number; opens: BusinessOpen[]; reads: number; closed: number; active: number; peak: number}
interface BusinessInput {projectId: string; timelineId: string; expectedRevision: number; startFrame: number}
interface BusinessBlock extends BusinessInput {planHash: string; sessionId: string; generation: number; sequence: number; blockStartFrame: number}
interface BusinessCursor {done: Promise<void>; read(samples: number): Promise<Buffer>; close(): Promise<void>}
interface BusinessDecoder {probe: () => Promise<{sizeBytes: number; durationSeconds: number}>; open: (...args: never[]) => BusinessCursor}
interface BusinessService {handlers: Record<string, (input: unknown) => Promise<{planHash: string; [key: string]: unknown}>>; consumeBlock(value: BusinessBlock, options: unknown): Promise<{pcm: Buffer; details: Record<string, unknown>}>; retireSessionById(id: string): Promise<void>; drain(): Promise<void>}
interface BusinessFixture {service: BusinessService; input: BusinessInput; plan: {planHash: string}; block: BusinessBlock; snapshot: BusinessSnapshot; info: BusinessInfo; calls: BusinessCalls; decoder: BusinessDecoder; consume(value?: BusinessBlock, context?: Record<string, unknown>): Promise<{pcm: Buffer; details: Record<string, unknown>}>}
const sha = (value: string): string => createHash('sha256').update(value).digest('hex');
const tick = (): Promise<void> => new Promise<void>(resolve => setImmediate(resolve));
async function fixture(t: TestContext, {durationFrames = 750, trackCount = 1, runtime: overrides = {}}: {durationFrames?: number; trackCount?: number; runtime?: Record<string, unknown>} = {}): Promise<BusinessFixture> {
  const db = new DatabaseSync(':memory:'), projectId = randomUUID(), timelineId = randomUUID(), assetId = randomUUID();
  const tracks: BusinessTrack[] = Array.from({length: trackCount}, (_, orderIndex) => ({id: randomUUID(), orderIndex, kind: 'audio', hidden: false, muted: false}));
  const snapshot: BusinessSnapshot = {timeline: {id: timelineId, projectId, revision: 1, fps: 30, durationFrames, tracks,
    clips: tracks.map((track, index) => ({id: randomUUID(), trackId: track.id, assetId, startFrame: 0,
      durationFrames, sourceInFrame: index, gain: 1}))},
  assets: [{id: assetId, projectId, sha256: sha('test asset'), sizeBytes: 4096, duration: 600, mimeType: 'audio/wav', hasAudio: true, relativePath: 'media/owned.wav'}]};
  if (durationFrames === 18000) for (const clip of snapshot.timeline.clips) clip.sourceInFrame = 0;
  const info: BusinessInfo = {dev: 1, ino: 2, size: 4096, mtimeMs: 3, ctimeMs: 4}, calls: BusinessCalls = {hashes: 0, probes: 0, opens: [], reads: 0, closed: 0, active: 0, peak: 0};
  const probe = {sizeBytes: info.size, durationSeconds: 600};
  const decoder: BusinessDecoder = {async probe() {calls.probes++; return probe;}, open(_file: unknown, _source: unknown, unit: BusinessOpen, options: {onDecodedBytes?: (bytes: number) => void}) {
    calls.opens.push({...unit}); calls.active++; calls.peak = Math.max(calls.peak, calls.active);
    let consumed = unit.trimStartFrame * 1600, closed = false;
    return {done: Promise.resolve(), async read(samples: number) {
      calls.reads++; options.onDecodedBytes?.(samples * 8); const pcm = Buffer.alloc(samples * 8);
      for (let index = 0; index < samples; index++) {
        const sample = ((unit.sourceInFrame * 1600 + consumed + index) % 128) / 1024;
        pcm.writeFloatLE(sample, index * 8); pcm.writeFloatLE(-sample, index * 8 + 4);
      }
      consumed += samples; return pcm;
    }, async close() {if (!closed) {closed = true; calls.closed++; calls.active--;}}};
  }};
  const service = createTimelineAudioContinuousServices({db, root: '/owned'}, {runtime: {
    assertOrdinaryWorkspace() {}, ownsLock: () => true, readSavedTimeline: () => snapshot,
    validateSource: () => ({file: '/owned/media/owned.wav', info: {...info}}),
    hash: async (_root: string, asset: BusinessAsset, options: {beforeEffect(): void; onBytes(bytes: number): void}) => {calls.hashes++; options.beforeEffect(); options.onBytes(asset.sizeBytes);
      return {file: '/owned/media/owned.wav', sha256: asset.sha256, sizeBytes: asset.sizeBytes, info: {...info}};},
    decoder, boundedShutdown: async (work: unknown) => work, ...overrides,
  } as never});
  t.after(async () => {await service.drain(); db.close();});
  const input: BusinessInput = {projectId, timelineId, expectedRevision: 1, startFrame: 0};
  const plan = await (service.handlers['timeline.audioPreview.continuousPlan'] as (value: unknown) => Promise<{planHash: string}>)(input);
  const block: BusinessBlock = { ...input, planHash: plan.planHash, sessionId: randomUUID(), generation: 1, sequence: 1, blockStartFrame: 0};
  const consume = async (value: BusinessBlock = block, context: Record<string, unknown> = {}): Promise<{pcm: Buffer; details: Record<string, unknown>}> => service.consumeBlock(value, {consume: async ({pcm}: {pcm: Buffer}, details: unknown) => ({pcm, details}), ...context} as never);
  return {service, input, plan, block, snapshot, info, calls, decoder, consume};
}

test('25-second playback crosses twelve pull boundaries with one decoder and two hashes', async (t: TestContext) => {
  const f = await fixture(t); let frames = 0, sequence = 0;
  for (let blockStartFrame = 0; blockStartFrame < 750; blockStartFrame += 60) {
    const {pcm, details} = await f.consume({...f.block, sequence: ++sequence, blockStartFrame});
    assert.equal(details.startFrame, blockStartFrame); assert.equal(details.endFrame, Math.min(blockStartFrame + 60, 750));
    assert.equal(pcm.length, (details.endFrame - blockStartFrame) * 12800);
    assert.equal(pcm.readFloatLE(0), 0); assert.equal(pcm.readFloatLE(4), 0);
    frames += pcm.length / 12800;
  }
  assert.equal(frames, 750); assert.equal(f.calls.opens.length, 1); assert.equal(f.calls.hashes, 2); assert.equal(f.calls.probes, 1);
  assert.equal(f.calls.active, 0); assert.equal(f.calls.reads, 13);
});

test('ten-minute single segment is admitted, pulled in 300 bounded buffers and released', async (t: TestContext) => {
  const f = await fixture(t, {durationFrames: 18000}); let samples = 0, largest = 0;
  for (let index = 0; index < 300; index++) {
    const {pcm} = await f.consume({...f.block, sequence: index + 1, blockStartFrame: index * 60});
    samples += pcm.length / 8; largest = Math.max(largest, pcm.length);
  }
  assert.equal(samples, 28_800_000); assert.equal(largest, 768000); assert.equal(f.calls.hashes, 2);
  assert.equal(f.calls.opens.length, 1); assert.equal(f.calls.active, 0);
  t.diagnostic(JSON.stringify({sampleFrames: samples, largestMixedPcmBytes: largest, hashPasses: f.calls.hashes, decoderRuns: f.calls.opens.length}));
});

test('continuous preview pulls the final block of a 30-minute project with 300 saved clips', async (t: TestContext) => {
  const f = await fixture(t), {maxFrames, maxClips} = TIMELINE_LIMITS;
  const timeline = f.snapshot.timeline, durationFrames = maxFrames / maxClips;
  const first = {...timeline.clips[0], durationFrames};
  timeline.durationFrames = maxFrames;
  timeline.clips = Array.from({length: maxClips}, (_, index) => ({
    ...first, id: randomUUID(), startFrame: index * durationFrames,
  }));
  const startFrame = maxFrames - 60, input = {...f.input, startFrame};
  const readPlan = f.service.handlers['timeline.audioPreview.continuousPlan'];
  const plan = await readPlan(input);
  assert.equal(plan.durationFrames, maxFrames);
  const {pcm, details} = await f.consume({...f.block, ...input, planHash: plan.planHash, blockStartFrame: startFrame});
  assert.equal(details.endFrame, maxFrames);
  assert.equal(pcm.length, 768000);
  assert.equal(f.calls.hashes, 2);
  assert.deepEqual(f.calls.opens, [{sourceInFrame: 0, frameCount: durationFrames, trimStartFrame: durationFrames - 60}]);

  timeline.clips[0].durationFrames = 1;
  timeline.clips.push({...first, id: randomUUID(), startFrame: 1, durationFrames: durationFrames - 1});
  await assert.rejects(readPlan(input), {code: 'AUDIO_PREVIEW_INVALID_SNAPSHOT'});
  timeline.clips.pop();
  timeline.clips[0].durationFrames = durationFrames;
  timeline.durationFrames++;
  timeline.clips.at(-1)!.durationFrames++;
  await assert.rejects(readPlan(input), {code: 'AUDIO_PREVIEW_INVALID_SNAPSHOT'});
});

test('pause makes no source progress and seek restarts at original composition boundary', async (t: TestContext) => {
  const f = await fixture(t); await f.consume(); const reads = f.calls.reads;
  await tick(); await tick(); assert.equal(f.calls.reads, reads);
  const next = {...f.block, generation: 2, sequence: 2, blockStartFrame: 321};
  await f.consume(next);
  assert.equal(f.calls.opens.length, 2); assert.equal(f.calls.closed, 1);
  assert.deepEqual(f.calls.opens[1], {sourceInFrame: 0, frameCount: 750, trimStartFrame: 321});
  assert.equal(f.calls.hashes, 2, 'Same exact source identity reuses completed hash proof');
  await assert.rejects(f.consume({...next, sequence: 3, generation: 1, blockStartFrame: 381}), {code: 'AUDIO_PREVIEW_STALE'});
});

test('all muted/image edges remain decoder restart boundaries and fades retain the clip clock', async (t: TestContext) => {
  const f = await fixture(t, {durationFrames: 150, trackCount: 2});
  f.snapshot.timeline.tracks[1].muted = true;
  Object.assign(f.snapshot.timeline.clips[0], {fadeInFrames: 90, fadeOutFrames: 60, gain: 2});
  Object.assign(f.snapshot.timeline.clips[1], {startFrame: 45, durationFrames: 30});
  const plan = await f.service.handlers['timeline.audioPreview.continuousPlan'](f.input);
  const first = await f.consume({...f.block, planHash: plan.planHash});
  assert.equal(f.calls.opens.length, 2);
  assert.deepEqual(f.calls.opens.slice(0, 2), [{sourceInFrame: 0, frameCount: 45, trimStartFrame: 0}, {sourceInFrame: 45, frameCount: 30, trimStartFrame: 0}]);
  const sample = 59 * 1600 + 13, value = (sample % 128) / 1024;
  assert.ok(Math.abs(first.pcm.readFloatLE(sample * 8) - value * 2 * sample / (90 * 1600)) < 2e-7);
  await f.consume({...f.block, planHash: plan.planHash, sequence: 2, blockStartFrame: 60});
  assert.deepEqual(f.calls.opens.at(-1), {sourceInFrame: 75, frameCount: 75, trimStartFrame: 0});
});

test('continuous playback voices exclude muted clips and their decoders stay closed', async (t: TestContext) => {
  const f = await fixture(t, {durationFrames: 120});
  const first = f.snapshot.timeline.clips[0];
  Object.assign(first, {durationFrames: 60, muted: true});
  const second = {...first, id: randomUUID(), startFrame: 60};
  delete (second as {muted?: boolean}).muted;
  f.snapshot.timeline.clips.push(second);
  const plan = await f.service.handlers['timeline.audioPreview.continuousPlan'](f.input);
  const muted = await f.consume({...f.block, planHash: plan.planHash, sequence: 1, blockStartFrame: 0});
  assert.equal(muted.pcm.length, 60 * 12800);
  assert.equal(muted.pcm.readFloatLE(8), 0, 'the muted clip stays silent');
  assert.equal(f.calls.opens.length, 0, 'the muted clip never opened a decoder');
  const audible = await f.consume({...f.block, planHash: plan.planHash, sequence: 2, blockStartFrame: 60});
  assert.notEqual(audible.pcm.readFloatLE(8), 0, 'the unmuted clip keeps playing');
  assert.equal(f.calls.opens.length, 1, 'only the unmuted clip opened a decoder');
  assert.deepEqual(f.calls.opens[0], {sourceInFrame: 0, frameCount: 60, trimStartFrame: 0});
  assert.equal(f.calls.active, 0);
});

test('reverse clip UUIDs at a same-track boundary never replace an unconsumed cursor or repeat a segment', async (t: TestContext) => {
  const f = await fixture(t, {durationFrames: 150}), first = f.snapshot.timeline.clips[0];
  Object.assign(first, {id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', durationFrames: 75});
  f.snapshot.timeline.clips.push({...first, id: '00000000-0000-4000-8000-000000000001', startFrame: 75, gain: 0.5});
  const plan = await f.service.handlers['timeline.audioPreview.continuousPlan'](f.input);
  for (let index = 0; index < 3; index++) {
    const startFrame = index * 60, {pcm, details} = await f.consume({...f.block, planHash: plan.planHash,
      sequence: index + 1, blockStartFrame: startFrame});
    for (let at = 0; at < pcm.length / 8; at++) {
      const globalSample = startFrame * 1600 + at, second = globalSample >= 75 * 1600;
      const sourceSample = second ? globalSample - 75 * 1600 : globalSample;
      const expected = (sourceSample % 128) / 1024 * (second ? 0.5 : 1);
      assert.equal(pcm.readFloatLE(at * 8), expected);
      assert.equal(pcm.readFloatLE(at * 8 + 4), expected === 0 ? 0 : -expected);
    }
    assert.equal(details.endFrame, Math.min(startFrame + 60, 150));
  }
  assert.deepEqual(f.calls.opens, [
    {sourceInFrame: 0, frameCount: 75, trimStartFrame: 0},
    {sourceInFrame: 0, frameCount: 75, trimStartFrame: 0},
  ], 'Each saved original segment opens once, including the block spanning frame75');
  assert.equal(f.calls.hashes, 2); assert.equal(f.calls.probes, 1); assert.equal(f.calls.active, 0); assert.equal(f.calls.peak, 1);
});

test('twelve simultaneous voices use at most twelve cursors and preserve over-full floating mix', async (t: TestContext) => {
  const f = await fixture(t, {trackCount: 12});
  const {pcm} = await f.consume();
  assert.equal(f.calls.peak, 12); assert.equal(f.calls.hashes, 2); assert.equal(pcm.length, 768000);
  const at = 127; let expected = 0;
  for (let voice = 0; voice < 12; voice++) expected += ((voice * 1600 + at) % 128) / 1024;
  assert.ok(Math.abs(pcm.readFloatLE(at * 8) - expected) < 2e-6);
  await f.service.retireSessionById(f.block.sessionId); assert.equal(f.calls.active, 0);
  await assert.rejects(f.consume(), {code: 'AUDIO_PREVIEW_STALE'});
});

test('saved revision and exact source stat changes reject publication without stale mix', async (t: TestContext) => {
  for (const change of ['revision', 'stat']) {
    const f = await fixture(t); await f.consume();
    if (change === 'revision') f.snapshot.timeline.revision++; else f.info.ctimeMs++;
    let published = false;
    await assert.rejects(f.consume({...f.block, sequence: 2, blockStartFrame: 60}, {consume: async () => {published = true;}}),
      (error: unknown) => ['AUDIO_PREVIEW_REVISION_CONFLICT', 'AUDIO_PREVIEW_STALE'].includes((error as {code?: string}).code as string));
    assert.equal(published, false);
  }
});

async function format5SnapshotFixture(t: TestContext, longTimeline = false) {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), 'mioon-continuous-format5-'));
  const projectFile = path.join(root, 'audio.mioon');
  const store = createProjectStore({projectId: randomUUID(), projectFile, targetFormat: FORMAT5_PROJECT_SCHEMA_VERSION,
    locate: () => ({localDir: path.join(root, 'history'), cacheDir: path.join(root, 'cache'), tempDir: path.join(root, 'temp')})});
  const {db, projectId} = store, unregister = registerProjectMediaStore(store);
  let service: ReturnType<typeof createTimelineAudioContinuousServices> | undefined;
  t.after(async () => {
    try {await service?.drain();}
    finally {unregister(); store.close(); await rm(root, {recursive: true, force: true});}
  });
  const time = new Date('2026-01-01T00:00:00.000Z'), at = time.toISOString();
  const durationFrames = 240, duration = durationFrames / 30, sampleRate = 48_000;
  const bytes = Buffer.alloc(44 + duration * sampleRate * 2);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sampleRate, 24); bytes.writeUInt32LE(sampleRate * 2, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(bytes.length - 44, 40);
  const media = path.join(root, 'media'), file = path.join(media, 'owned.wav');
  await mkdir(media, {mode: 0o700});
  await writeFile(file, bytes, {mode: 0o600});
  await utimes(file, time, time);
  const reference = await referenceForPublishedMedia(store, file);
  const timelineId = randomUUID(), clipId = randomUUID(), assetId = randomUUID(), rootId = randomUUID();
  const mainTrack = {id: randomUUID(), name: 'Main', kind: 'video', orderIndex: 0, hidden: false, muted: false};
  const track = {id: randomUUID(), name: 'Audio', kind: 'audio', orderIndex: 1, hidden: false, muted: false};
  const timelineFrames = longTimeline ? TIMELINE_LIMITS.maxFrames : durationFrames;
  const clipCount = longTimeline ? TIMELINE_LIMITS.maxClips : 1;
  const clipFrames = timelineFrames / clipCount;
  store.tx(() => {
    store.put('projects', {id: projectId, name: 'Snapshot stamp', revision: 1, createdAt: at, updatedAt: at});
    store.put('nodes', {id: rootId, projectId, type: 'sequence_root', name: 'Sequence', position: {x: 0, y: 0}, createdAt: at});
    store.put('assets', {id: assetId, projectId, mimeType: 'audio/wav', name: 'Synthetic source', duration,
      hasAudio: true, hasVideo: false, createdAt: at, ...reference});
    store.put('timelines', {id: timelineId, projectId, revision: 1, fps: 30, width: 720, height: 1280,
      mainTrack: {trackId: mainTrack.id, sequenceNodeId: rootId}, tracks: [mainTrack, track], durationFrames: timelineFrames, createdAt: at, updatedAt: at,
      clips: Array.from({length: clipCount}, (_, index) => ({id: index === 0 ? clipId : randomUUID(), trackId: track.id,
        name: 'Audio', startFrame: index * clipFrames, sourceInFrame: 0, durationFrames: clipFrames,
        rect: {x: 0, y: 0, width: 720, height: 1280}, gain: 1, assetId, sourceState: 'ready', anchor: null}))});
    db.prepare('INSERT INTO project.sequence_sync_state(timelineId,projectId,sequenceNodeId,revision,baseline) VALUES(?,?,?,?,?)')
      .run(timelineId, projectId, rootId, 1, JSON.stringify({version: 1, board: [], track: []}));
  });
  const calls = {snapshots: 0, sourceChecks: 0, reads: 0};
  let beforeDecode: (() => void | Promise<void>) | undefined;
  const readStamp = createProjectAudioSnapshotStamp(db, FORMAT5_PROJECT_SCHEMA_VERSION);
  const owned = service = createTimelineAudioContinuousServices(store, {runtime: {
    assertOrdinaryWorkspace() {}, ownsLock: () => true, readSnapshotStamp: readStamp,
    readSavedTimeline: () => {
      calls.snapshots++;
      const snapshot = readFormat5AudioProjection(store);
      return snapshot && {timeline: snapshot.legacy, assets: [...snapshot.assets.values()]};
    },
    validateSource: (...args) => {calls.sourceChecks++; return validateManagedSource(...args);},
    hash: verifiedManagedHash,
    decoder: {
      probe: async () => ({streamIndex: 0, codecName: 'pcm_s16le', sampleRate, channels: 1, channelLayout: 'mono',
        layoutOrigin: 'pcm-wav-channel-count', audioDurationSeconds: duration, durationSeconds: duration,
        container: 'wav', sizeBytes: bytes.length}),
      open: () => ({done: Promise.resolve(), async read(samples) {
        calls.reads++;
        await beforeDecode?.();
        return Buffer.alloc(samples * 8);
      }, async close() {}}),
    },
    boundedShutdown: async work => work,
  }});
  const startFrame = longTimeline ? timelineFrames - 60 : 0;
  const input = {projectId, timelineId, expectedRevision: 1, startFrame};
  const readPlan = () => owned.handlers['timeline.audioPreview.continuousPlan'](input);
  const plan = await readPlan();
  const sessionId = randomUUID();
  const consume = (sequence: number, publish?: () => void) => owned.consumeBlock({...input, planHash: plan.planHash,
    generation: 1, sessionId, sequence, blockStartFrame: startFrame + (sequence - 1) * 60}, {consume: async ({pcm}) => {publish?.(); return pcm;}});
  return {db, projectId, projectFile, clipId, assetId, calls, readStamp, readPlan, plan, consume,
    onDecode: (callback: typeof beforeDecode) => {beforeDecode = callback;},
    async replaceSourceIdentity() {
      const previous = await lstat(file);
      const replacement = path.join(media, 'replacement.wav');
      await writeFile(replacement, bytes, {mode: 0o600});
      await utimes(replacement, time, time);
      await rename(replacement, file);
      const next = await lstat(file);
      assert.equal(next.size, previous.size);
      assert.equal(next.mtimeMs, previous.mtimeMs);
      assert.notEqual(next.ino, previous.ino);
    }};
}

test('continuous audio and Mio inspection can read a long format-5 timeline with SQLite writes disabled', async t => {
  const f = await format5SnapshotFixture(t, true);
  const changes = () => f.db.prepare('SELECT total_changes() AS n').get()!.n;
  const before = changes();
  f.db.exec('PRAGMA query_only=ON');
  try {
    assert.equal((await f.readPlan()).durationFrames, TIMELINE_LIMITS.maxFrames);
    assert.equal((await f.consume(1)).length, 768_000);
    const inspect = createInspectionServices({db: f.db}).handlers['timeline.inspect']!;
    const read = inspect({projectId: f.projectId}) as {durationFrames: number; clips: unknown[]};
    assert.equal(read.durationFrames, TIMELINE_LIMITS.maxFrames);
    assert.equal(read.clips.length, TIMELINE_LIMITS.maxClips);
    assert.equal(changes(), before);
  } finally {f.db.exec('PRAGMA query_only=OFF');}
});

test('format-5 audio snapshot reuses the saved proof only when the attached DB is unchanged and in autocommit', async t => {
  const f = await format5SnapshotFixture(t);
  const planReads = f.calls.snapshots;
  await f.consume(1);
  assert.equal(f.calls.snapshots, planReads + 1);
  const sourceChecks = f.calls.sourceChecks;
  await f.consume(2);
  assert.equal(f.calls.snapshots, planReads + 1);
  assert.ok(f.calls.sourceChecks > sourceChecks);

  f.db.exec('BEGIN DEFERRED');
  try {
    assert.equal(f.readStamp(), undefined);
    await f.consume(3);
    assert.ok(f.calls.snapshots > planReads + 2, 'Every fence in a transaction must re-read the saved state');
  } finally {f.db.exec('ROLLBACK');}
  const transactionReads = f.calls.snapshots;
  await f.consume(4);
  assert.equal(f.calls.snapshots, transactionReads + 1);
});

for (const writer of ['same connection', 'external connection'] as const) {
  test(`format-5 audio snapshot refuses a same-revision edit during decode from ${writer}`, async t => {
    const f = await format5SnapshotFixture(t);
    await f.consume(1);
    if (writer === 'external connection') {
      // The production owner holds an exclusive SQLite lock. Release that
      // lock on this isolated attachment to exercise data_version with a real writer.
      f.db.exec('PRAGMA project.locking_mode=NORMAL');
      f.db.prepare('SELECT id FROM project.timelines').get();
    }
    const stamp = f.readStamp(), {snapshots} = f.calls;
    let editFailure: unknown;
    f.onDecode(() => {
      try {
        const remote = writer === 'external connection' ? new DatabaseSync(f.projectFile) : undefined;
        try {
          const db = remote ?? f.db, table = remote ? 'timeline_clips' : 'project.timeline_clips';
          assert.equal(db.prepare(`UPDATE ${table} SET data=json_set(data,'$.gain',0.25) WHERE id=?`).run(f.clipId).changes, 1);
        } finally {remote?.close();}
        assert.notEqual(f.readStamp(), stamp);
      } catch (error) {editFailure = error; throw error;}
    });
    let publication = 0;
    try {await assert.rejects(f.consume(2, () => {publication++;}), {code: 'AUDIO_PREVIEW_STALE'});}
    finally {assert.ifError(editFailure);}
    assert.equal(f.calls.reads, 2);
    assert.ok(f.calls.snapshots > snapshots);
    assert.equal(publication, 0);
  });
}

test('format-5 audio snapshot still refuses a changed source inode without a DB write', async t => {
  const f = await format5SnapshotFixture(t);
  await f.consume(1);
  const stamp = f.readStamp(), {snapshots, sourceChecks} = f.calls;
  f.onDecode(f.replaceSourceIdentity);
  let publication = 0;
  await assert.rejects(f.consume(2, () => {publication++;}), {code: 'AUDIO_PREVIEW_STALE'});
  assert.equal(f.calls.reads, 2);
  assert.equal(f.readStamp(), stamp);
  assert.equal(f.calls.snapshots, snapshots);
  assert.ok(f.calls.sourceChecks > sourceChecks);
  assert.equal(publication, 0);
});

test('format-5 audio snapshot revalidates the asset locator even when the plan hash is unchanged', async t => {
  const f = await format5SnapshotFixture(t);
  await f.consume(1);
  const stamp = f.readStamp();
  // The reference revision is part of the managed locator, outside the PCM plan digest.
  assert.equal(f.db.prepare("UPDATE project.assets SET data=json_set(data,'$.referenceRevision',2) WHERE id=?").run(f.assetId).changes, 1);
  assert.notEqual(f.readStamp(), stamp);
  assert.equal((await f.readPlan()).planHash, f.plan.planHash);
  const {snapshots, sourceChecks} = f.calls;
  let publication = 0;
  await assert.rejects(f.consume(2, () => {publication++;}), {code: 'AUDIO_PREVIEW_STALE'});
  assert.ok(f.calls.snapshots > snapshots);
  assert.equal(f.calls.sourceChecks, sourceChecks);
  assert.equal(publication, 0);
});

test('sequence replay rejects while forward and initial gaps tolerate pre-send cancellation', async (t: TestContext) => {
  const f = await fixture(t);
  await f.consume(); const opens = f.calls.opens.length;
  await assert.rejects(f.consume(), {code: 'AUDIO_PREVIEW_STALE'});
  await f.consume({...f.block, sequence: 3, blockStartFrame: 60});
  assert.equal(f.calls.opens.length, opens);
  const delayed = await fixture(t);
  await delayed.consume({...delayed.block, generation: 3, sequence: 5, blockStartFrame: 120});
  assert.equal(delayed.calls.opens[0].trimStartFrame, 120);
});

test('abort retains the active resource until consumer settles; next generation waits exact cleanup', async (t: TestContext) => {
  const f = await fixture(t), entered = Promise.withResolvers<void>(), closing = Promise.withResolvers<void>();
  let resources: Promise<void> | undefined, consumerSignal: AbortSignal | undefined;
  const first = f.consume(f.block, {onResourceSettlement: (value: Promise<void>) => {resources = value;}, consume: async (_pcm: unknown, context: {signal: AbortSignal; beforeEffect(): void}) => {
    consumerSignal = context.signal; entered.resolve(undefined); await closing.promise; context.beforeEffect();
  }});
  const rejected = assert.rejects(first); await entered.promise;
  let settled = false; resources!.then(() => {settled = true;});
  const next = f.consume({...f.block, generation: 2, sequence: 2, blockStartFrame: 321});
  await tick(); assert.equal(consumerSignal!.aborted, true); assert.equal(settled, false); assert.equal(f.calls.opens.length, 1);
  closing.resolve(undefined); await rejected; await next;
  assert.equal(settled, true); assert.equal(f.calls.opens.length, 2); assert.equal(f.calls.closed, 1);
});

test('rapid seeks retain one active consumer and only the latest pending intent', async (t: TestContext) => {
  const f = await fixture(t), entered = Promise.withResolvers<void>(), closing = Promise.withResolvers<void>();
  const first = f.consume(f.block, {consume: async (_pcm: unknown, context: {beforeEffect(): void}) => {entered.resolve(undefined); await closing.promise; context.beforeEffect();}});
  const firstRejected = assert.rejects(first); await entered.promise;
  const second = f.consume({...f.block, generation: 2, sequence: 2, blockStartFrame: 120});
  const secondRejected = assert.rejects(second, {code: 'OPERATION_CANCELLED'});
  const third = f.consume({...f.block, generation: 3, sequence: 3, blockStartFrame: 240});
  const thirdRejected = assert.rejects(third, {code: 'OPERATION_CANCELLED'});
  const latest = f.consume({...f.block, generation: 4, sequence: 4, blockStartFrame: 360});
  await secondRejected; await thirdRejected;
  assert.equal(f.calls.opens.length, 1, 'No pending seek has acquired source PCM/process capacity');
  closing.resolve(undefined); await firstRejected; const result = await latest;
  assert.equal(result.details.startFrame, 360); assert.equal(f.calls.opens.length, 2); assert.equal(f.calls.peak, 1);
});

test('seek generations cannot reset the cumulative actually decoded prefix work budget', async (t: TestContext) => {
  const f = await fixture(t, {durationFrames: 18000});
  for (let generation = 1; generation <= 48; generation++)
    await f.consume({...f.block, generation, sequence: generation, blockStartFrame: 17900});
  await assert.rejects(f.consume({...f.block, generation: 49, sequence: 49, blockStartFrame: 17900}), {code: 'AUDIO_PREVIEW_BUDGET'});
  assert.equal(f.calls.opens.length, 48); assert.equal(f.calls.active, 0);
});

test('fifty pause cancellations during active prefetch remain bounded and can resume a ten-minute source', async (t: TestContext) => {
  const f = await fixture(t, {durationFrames: 18000}); await f.consume();
  const original = f.decoder.open;
  let reading: {promise: Promise<void>; resolve: (value?: void) => void} | undefined, cancelPrefetch = true;
  f.decoder.open = ((...args: never[]) => {
    const cursor = original(...args), cancelled = Promise.withResolvers<void>();
    return {...cursor, async read(samples: number) {
      const pcm = await cursor.read(samples);
      if (!cancelPrefetch) return pcm;
      reading!.resolve(undefined); await cancelled.promise; throw Object.assign(Error('cancelled'), {code: 'OPERATION_CANCELLED'});
    }, async close() {cancelled.resolve(undefined); await cursor.close();}};
  }) as never;
  // Replace the already-open initial cursor on the first explicit generation.
  for (let index = 0; index < 50; index++) {
    reading = Promise.withResolvers<void>(); const abort = new AbortController();
    const pending = f.consume({...f.block, generation: index + 2, sequence: index + 2, blockStartFrame: 60}, {signal: abort.signal});
    const rejected = assert.rejects(pending, {code: 'OPERATION_CANCELLED'});
    await reading!.promise; abort.abort(); await rejected;
    assert.equal(f.calls.active, 0, 'Cancelled cursor closed before another prefetch');
  }
  cancelPrefetch = false;
  const resumed = await f.consume({...f.block, generation: 52, sequence: 52, blockStartFrame: 60});
  assert.equal(resumed.details.startFrame, 60); assert.equal(f.calls.peak, 1); assert.equal(f.calls.hashes, 2);
});

test('a pre-try saved-snapshot failure cannot leave a settled active slot blocking later generations', async (t: TestContext) => {
  const f = await fixture(t); await f.consume(); f.snapshot.timeline.revision = 2;
  const failed = f.consume({...f.block, generation: 1, sequence: 2, blockStartFrame: 60});
  const failedExpected = assert.rejects(failed, {code: 'AUDIO_PREVIEW_REVISION_CONFLICT'});
  const abort = new AbortController();
  const cancelled = f.consume({...f.block, generation: 2, sequence: 3, blockStartFrame: 120}, {signal: abort.signal});
  const cancelledExpected = assert.rejects(cancelled); abort.abort(); await failedExpected; await cancelledExpected;
  f.snapshot.timeline.revision = 1;
  const result = await f.consume({...f.block, generation: 3, sequence: 4, blockStartFrame: 180});
  assert.equal(result.details.startFrame, 180);
});

test('source/hash admission and restored rejection happen before any source I/O or payload getters', async (t: TestContext) => {
  const f = await fixture(t); f.snapshot.assets[0].sizeBytes = 512 * 1024 * 1024 + 1;
  await assert.rejects(f.service.handlers['timeline.audioPreview.continuousPlan'](f.input), {code: 'AUDIO_PREVIEW_SOURCE_LIMIT'});
  assert.equal(f.calls.hashes, 0); assert.equal(f.calls.opens.length, 0);
  const db = new DatabaseSync(':memory:'); let accessed = false;
  const forbidden = createTimelineAudioContinuousServices({db, root: '/restored'}, {runtime: {
    assertOrdinaryWorkspace() {throw Object.assign(Error('restored'), {code: 'RESTORE_OPERATION_UNAVAILABLE'});},
  } as never});
  await assert.rejects(forbidden.handlers['timeline.audioPreview.continuousPlan']({get projectId(): string {accessed = true; return randomUUID();}}), {code: 'RESTORE_OPERATION_UNAVAILABLE'});
  assert.equal(accessed, false); db.close();
});

test('native resource registration precedes all source effects and failed registration starts no work', async (t: TestContext) => {
  const f = await fixture(t), registrationFailure = Error('Synthetic registration rejected');
  await assert.rejects(f.consume(f.block, {onResourceSettlement() {
    assert.equal(f.calls.hashes, 0); assert.equal(f.calls.opens.length, 0); throw registrationFailure;
  }}), (error: unknown) => error === registrationFailure);
  assert.equal(f.calls.hashes, 0); assert.equal(f.calls.opens.length, 0);
  let resource: Promise<void> | undefined;
  await f.consume(f.block, {onResourceSettlement(value: Promise<void>) {assert.equal(f.calls.hashes, 0); resource = value;}});
  await resource; assert.equal(f.calls.hashes, 2);
});
