import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {closeSync, existsSync, ftruncateSync, openSync, readdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {
  EXPORT_PREFLIGHT_LIMITS, hasRequestNotAppliedProof, isExportPreflightResponse, isTimelineExportEstimateResponse, operationEffect,
  TIMELINE_EXPORT_DEFAULT_SETTINGS, timelineExportEstimateResponseSchema,
} from '@mioon/contracts';
import {CLIP_TRANSFORM_PROFILE} from '../packages/contracts/src/timeline-clip-transform.ts';
import {OUTPUT_ARTIFACT_MAX_BYTES} from '../packages/contracts/src/output-artifact.ts';
import {PROJECT_OUTPUT_FOLDERS} from '../packages/contracts/src/project-output-publication.ts';
import type {TimelineExportEstimateResponse} from '../packages/contracts/src/timeline-export-estimate.ts';
import {openStore} from '../packages/business/src/project-file/test-store.ts';
import {readTimelineHeaderStorage} from '../packages/business/src/project-file/timeline-storage.ts';
import {createServices} from '../packages/business/src/services.ts';
import {createTimelineExportResourceServices, estimateTimelineExportRow} from '../packages/business/src/timeline-export-estimate.ts';
import {estimateVideoPicture} from '../packages/business/src/timeline-export-picture-estimate.ts';
import {EXPORT_STAGING_DIRECTORY} from '../packages/business/src/output-artifact-storage.ts';
import {createTimelinePreflightServices} from '../packages/business/src/timeline-preflight.ts';
import {createExportDiskGuard, ExportDiskBudget} from '../packages/business/src/export-disk-guard.ts';
import {startWorker} from '../packages/business/src/jobs.ts';
import {createAgentTaskTools} from '../packages/business/src/agent/task-tools-v2.ts';
import {setProjectOutputPublicationTestHooks} from '../packages/business/src/project-output-publication.ts';
import {png} from './helpers/timeline-image-fixtures.ts';

const bitrate = {mode: 'bitrate', targetKbps: 4000} as const;
const exportSettings = {profileId: 'mp4_h264_v1', resolution: 'short_2160', rateControl: bitrate} as const;
const crf = {mode: 'crf', quality: 'standard'} as const;
const crfSettings = {...exportSettings, rateControl: crf};
const alwaysFits = () => true;
const estimatedVideoPixels = (...args: Parameters<typeof estimateVideoPicture>) => estimateVideoPicture(...args).pixels;

async function fixture(t: test.TestContext, {availableBytes, memoryAllows}: {
  availableBytes?: () => number | null;
  memoryAllows?: (requiredBytes: number) => boolean;
} = {}) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'mioon-4k-estimate-'));
  const store = openStore(root, 4);
  let probes = 0;
  const services = createServices(store, new Map(), {exportOptions: {
    availableBytes, memoryAllows: memoryAllows ?? alwaysFits,
    inspect: async () => {probes++;return {status: 'available', code: 'EXPORT_CAPABILITY_AVAILABLE'};},
  }});
  t.after(async () => {await services.drain();store.close();rmSync(root, {recursive: true, force: true});});
  const project = await services.call('project.create', {name: 'Synthetic 4K estimate'}) as {id: string};
  const projectId = project.id;
  const initial = await services.call('timeline.get', {projectId}) as {revision: number; tracks: {id: string}[]};
  const bytes = png({width: 16, height: 16}), assetId = randomUUID(), relativePath = `media/${assetId}.png`;
  writeFileSync(join(root, relativePath), bytes, {mode: 0o600});
  store.put('assets', {id: assetId, projectId, name: 'Synthetic pixels', mimeType: 'image/png', relativePath,
    sha256: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.length,
    width: 16, height: 16, duration: 0, hasAudio: false, createdAt: new Date().toISOString()});
  const timeline = await services.call('timeline.clip.add', {projectId, expectedRevision: initial.revision,
    requestId: randomUUID(), trackId: initial.tracks[0]!.id, assetId, startFrame: 0, durationFrames: 90,
  }) as {id: string; revision: number; clips: {id: string}[]};
  const binding = {projectId, expectedRevision: timeline.revision};
  const estimateInput = {...binding, profileId: exportSettings.profileId, rateControl: bitrate};
  const snapshot = () => ({
    timeline: readTimelineHeaderStorage(store.db, projectId),
    renders: store.db.prepare('SELECT count(*) AS count FROM exports').get()?.count,
    receipts: store.db.prepare('SELECT count(*) AS count FROM timeline_requests').get()?.count,
  });
  return {root, store, services, binding, estimateInput, clipId: timeline.clips[0]!.id, snapshot, get probes() {return probes;}};
}

test('estimate is a version-bound read of all five tiers and an optional exact export range', async t => {
  const f = await fixture(t, {availableBytes: () => 2 ** 40});
  const before = f.snapshot();
  const result = await f.services.call('timeline.export.estimate', f.estimateInput) as TimelineExportEstimateResponse;
  assert.ok(timelineExportEstimateResponseSchema.safeParse(result).success);
  assert.deepEqual(result.estimates.map(({resolution}) => resolution), ['native', 'short_360', 'short_720', 'short_1080', 'short_2160']);
  assert.equal(result.availableBytes, 2 ** 40);
  const full = result.estimates.at(-1)!;
  assert.deepEqual([full.width, full.height], [2160, 3840]);
  assert.equal(full.estimatedBytes, Math.ceil((16_000 + 128) * 1000 / 8 * 3 * 1.01));
  assert.ok(full.estimatedSeconds > 0);
  assert.deepEqual(full.issues, []);

  const rangeResult = await f.services.call('timeline.export.estimate', {...f.estimateInput,
    profileId: 'mp4_h264_float_checked_v2', exportRange: {startFrame: 30, endFrame: 60},
  }) as TimelineExportEstimateResponse;
  assert.equal(rangeResult.estimates.at(-1)!.estimatedBytes, Math.ceil(full.estimatedBytes / 3));
  assert.ok(rangeResult.estimates.at(-1)!.estimatedSeconds < full.estimatedSeconds);
  await assert.rejects(f.services.call('timeline.export.estimate', {...f.estimateInput,
    exportRange: {startFrame: 30, endFrame: 91}}), {code: 'EXPORT_RANGE_BOUNDS'});
  await assert.rejects(f.services.call('timeline.export.estimate', {...f.estimateInput,
    expectedRevision: f.binding.expectedRevision + 1}), {code: 'REVISION_CONFLICT'});
  await assert.rejects(f.services.call('timeline.export.estimate', {...f.estimateInput,
    destination: '/app-private'}), {code: 'VALIDATION_ERROR'});
  assert.equal(f.probes, 0);
  assert.equal(operationEffect('timeline.export.estimate').readOnly, true);
  assert.equal(operationEffect('timeline.export.estimate').localProcess, false);
  assert.deepEqual(f.snapshot(), before);
});

test('resource blocks agree across estimates, preflight and direct admission without probing or queuing', async t => {
  let availableBytes = 1;
  let withinMemoryBudget = true;
  const f = await fixture(t, {availableBytes: () => availableBytes, memoryAllows: () => withinMemoryBudget});
  const before = f.snapshot();
  const estimate = await f.services.call('timeline.export.estimate', f.estimateInput) as TimelineExportEstimateResponse;
  const expected = estimate.estimates.at(-1)!.issues[0]!;
  assert.equal(expected.code, 'EXPORT_DISK_SPACE_INSUFFICIENT');
  assert.deepEqual(expected.details, {estimatedBytes: estimate.estimates.at(-1)!.estimatedBytes, availableBytes,
    location: 'output', requiredBytes: 8});
  const preflightInput = {...f.binding, exportSettings};
  const preflight = await f.services.call('timeline.export.preflight', preflightInput) as {status: string;issues: unknown[];checks: {checkedAssets: number}};
  assert.ok(isExportPreflightResponse(preflight, preflightInput));
  assert.equal(preflight.status, 'blocked');
  assert.deepEqual(preflight.issues, [expected]);
  assert.equal(preflight.checks.checkedAssets, 0);
  const request = {...preflightInput, requestId: randomUUID(), purpose: 'export'};
  await assert.rejects(f.services.call('timeline.render', request), (error: unknown) => {
    const failure = error as {code: string;details: Record<string, unknown>};
    return failure.code === expected.code && hasRequestNotAppliedProof(error, request, {operation: 'timeline.render'}) &&
      failure.details.estimatedBytes === estimate.estimates.at(-1)!.estimatedBytes && failure.details.availableBytes === availableBytes;
  });
  assert.equal(f.probes, 0);
  assert.deepEqual(f.snapshot(), before);
  availableBytes = 2 ** 40;
  withinMemoryBudget = false;
  const lowMemory = await f.services.call('timeline.export.preflight', preflightInput) as {status: string;issues: {code: string}[]};
  assert.equal(lowMemory.status, 'blocked');
  assert.equal(lowMemory.issues[0]?.code, 'EXPORT_4K_MEMORY_INSUFFICIENT');
  assert.deepEqual(f.snapshot(), before);
  withinMemoryBudget = true;
  const accepted = await f.services.call('timeline.render', request);
  assert.equal(f.probes, 1);
  availableBytes = 0;
  assert.deepEqual(await f.services.call('timeline.render', request), accepted);
  assert.equal(f.probes, 1, 'an exact accepted receipt wins over current disk space');
});

test('a saved transform beyond the 4K raster bound blocks preflight before a process can start', async t => {
  const f = await fixture(t, {availableBytes: () => 2 ** 40});
  const {timeline} = await f.services.call('timeline.clip.setTransform', {
    ...f.binding, requestId: randomUUID(), clipId: f.clipId, transform: {
      profileId: CLIP_TRANSFORM_PROFILE, crop: {left: 0, right: 0, top: 0, bottom: 0},
      rotation: 45, keyframes: [{frame: 0, x: 0, y: 0, scale: 8}],
    },
  }) as {timeline: {revision: number}};
  const expectedRevision = timeline.revision;
  const estimate = await f.services.call('timeline.export.estimate', {...f.estimateInput, expectedRevision}) as TimelineExportEstimateResponse;
  const raster = estimate.estimates.at(-1)!.issues[0]!;
  assert.equal(raster.code, 'EXPORT_4K_RASTER_UNSUPPORTED');
  assert.deepEqual(estimate.estimates.find(row => row.resolution === 'short_1080')?.issues, []);
  const preflightInput = {projectId: f.binding.projectId, expectedRevision, exportSettings};
  const preflight = await f.services.call('timeline.export.preflight', preflightInput) as {status: string;issues: unknown[]};
  assert.ok(isExportPreflightResponse(preflight, preflightInput));
  assert.equal(preflight.status, 'blocked');
  assert.deepEqual(preflight.issues, [raster]);
  await assert.rejects(f.services.call('timeline.render', {...preflightInput, requestId: randomUUID(), purpose: 'export'}),
    {code: 'EXPORT_4K_RASTER_UNSUPPORTED'});
  assert.equal(f.probes, 0);
});

test('a CRF space warning survives preflight and allows an exact export request and replay', async t => {
  let availableBytes = 2 ** 40;
  let memoryAllows = true;
  const space = () => availableBytes;
  const f = await fixture(t, {availableBytes: space, memoryAllows: () => memoryAllows});
  const estimateInput = {...f.estimateInput, rateControl: crf};
  const baseline = await f.services.call('timeline.export.estimate', estimateInput) as TimelineExportEstimateResponse;
  // The fixture is a square image inside a portrait canvas (fitted CRF).
  availableBytes = Math.floor(baseline.estimates.at(-1)!.estimatedBytes * 0.75);
  const result = await f.services.call('timeline.export.estimate', estimateInput) as TimelineExportEstimateResponse;
  assert.ok(isTimelineExportEstimateResponse(result, estimateInput));
  const {estimatedBytes, issues} = result.estimates.at(-1)!;
  assert.equal(issues.length, 1);
  const warning = issues[0]!;
  assert.equal(warning.code, 'EXPORT_CRF_SIZE_UNCERTAIN');
  assert.equal(warning.severity, 'warning');
  assert.ok(estimatedBytes > availableBytes);
  assert.deepEqual(warning.details, {estimatedBytes, availableBytes, maxBytes: OUTPUT_ARTIFACT_MAX_BYTES,
    lowerBoundBytes: 8, warningThresholdBytes: estimatedBytes, location: 'output'});

  const input = {...f.binding, exportSettings: crfSettings};
  const report = await f.services.call('timeline.export.preflight', input) as {status: string; issues: unknown[]; snapshotHash: string; checks: {checkedAssets: number}};
  assert.ok(isExportPreflightResponse(report, input), JSON.stringify(report));
  assert.equal(report.status, 'ready', JSON.stringify(report));
  assert.equal(report.checks.checkedAssets, 1);
  assert.deepEqual(report.issues, [warning]);
  assert.equal(isExportPreflightResponse({...report, issues: [{code: warning.code, severity: warning.severity, message: warning.message}]}, input), false);
  assert.equal(isExportPreflightResponse({...report, issues: [{...warning, severity: 'error'}]}, input), false);

  const constrained = createTimelinePreflightServices(f.store, {
    exportResources: createTimelineExportResourceServices(f.store, {availableBytes: space, memoryAllows: alwaysFits}),
    limits: {...EXPORT_PREFLIGHT_LIMITS, totalBytes: 1},
  });
  t.after(() => constrained.drain());
  const incomplete = await constrained.handlers['timeline.export.preflight'](input);
  assert.ok(isExportPreflightResponse(incomplete, input));
  assert.equal(incomplete.status, 'incomplete');
  assert.deepEqual(incomplete.issues.map(issue => issue.code), ['PREFLIGHT_BUDGET', warning.code]);
  assert.deepEqual(incomplete.issues[1], warning);

  memoryAllows = false;
  const blocked = await f.services.call('timeline.export.preflight', input) as {status: string; issues: {code: string}[]};
  assert.equal(blocked.status, 'blocked');
  assert.deepEqual(blocked.issues.map(issue => issue.code), ['EXPORT_4K_MEMORY_INSUFFICIENT']);
  memoryAllows = true;
  const request = {...input, requestId: randomUUID(), purpose: 'export', preflightSnapshotHash: report.snapshotHash};
  const accepted = await f.services.call('timeline.render', request) as {status: string};
  assert.equal(accepted.status, 'queued');
  assert.equal(f.probes, 1);
  availableBytes = 7;
  assert.deepEqual(await f.services.call('timeline.render', request), accepted);
  assert.equal(f.probes, 1, 'a finalized request is replayed even after the available space drops');
  const rejection = {...request, requestId: randomUUID()};
  await assert.rejects(f.services.call('timeline.render', rejection), (error: unknown) =>
    (error as {code?: string}).code === 'EXPORT_DISK_SPACE_INSUFFICIENT' &&
    hasRequestNotAppliedProof(error, rejection, {operation: 'timeline.render'}));
  assert.equal(f.probes, 1);
});

test('CRF warnings remain advisory even far above the output limit', () => {
  const basis = {id: randomUUID(), revision: 1, width: 1920, height: 1080, fps: 30, durationFrames: 90};
  const row = (frames: number, free: number | null) => estimateTimelineExportRow(basis, crfSettings, frames, free, alwaysFits);
  const estimatedBytes = row(90, null).estimatedBytes;
  const floor = 8;
  assert.deepEqual(row(0, 0).issues, []);
  assert.deepEqual(row(90, estimatedBytes).issues, []);
  assert.deepEqual(row(90, floor).issues.map(issue => issue.code), ['EXPORT_CRF_SIZE_UNCERTAIN']);
  assert.deepEqual(row(90, floor - 1).issues.map(issue => [issue.code, issue.severity]), [['EXPORT_DISK_SPACE_INSUFFICIENT', 'error']]);

  const cap = OUTPUT_ARTIFACT_MAX_BYTES;
  const firstOverEstimate = Math.floor(90 * cap / estimatedBytes) + 1;
  const overEstimate = row(firstOverEstimate, null);
  assert.ok(overEstimate.estimatedBytes > cap);
  assert.deepEqual(overEstimate.issues.map(issue => [issue.code, issue.severity]), [['EXPORT_CRF_SIZE_UNCERTAIN', 'warning']]);
  assert.deepEqual(row(firstOverEstimate, cap).issues.map(issue => issue.code), ['EXPORT_CRF_SIZE_UNCERTAIN']);
  assert.deepEqual(row(Math.ceil(firstOverEstimate / 0.30), null).issues.map(issue => issue.code), ['EXPORT_CRF_SIZE_UNCERTAIN']);
});

test('storage gates the segment and MP4 peak for both profiles on shared and separate volumes', () => {
  const basis = {id: randomUUID(), revision: 1, width: 1920, height: 1080, fps: 30, durationFrames: 90};
  for (const [profileId, pcmSampleBytes] of [['mp4_h264_v1', 2], ['mp4_h264_float_checked_v2', 4]] as const) {
    const settings = {...exportSettings, profileId};
    const row = (available: number, stagingBytes: number, sameVolume: boolean) =>
      estimateTimelineExportRow(basis, settings, 90, available, alwaysFits, undefined, {stagingBytes, sameVolume});
    const {estimatedBytes} = row(Infinity, Infinity, false);
    const peak = 8 + 3 * 48000 * 2 * pcmSampleBytes;
    assert.deepEqual(row(estimatedBytes, peak, false).issues, []);
    assert.deepEqual(row(peak, peak, true).issues, []);
    for (const [available, stagingBytes, sameVolume, location, requiredBytes] of [
      [7, peak, false, 'output', 8],
      [estimatedBytes, peak - 1, false, 'staging', peak],
      [peak - 1, peak, true, 'shared', peak],
    ] as const) {
      const issue = row(available, stagingBytes, sameVolume).issues[0]!;
      assert.equal(issue.code, 'EXPORT_DISK_SPACE_INSUFFICIENT');
      assert.deepEqual(issue.details, {location, estimatedBytes, requiredBytes, availableBytes: requiredBytes - 1});
    }
  }
});

test('future FPS and the artifact size cap have separate details and do not affect other tiers', () => {
  const basis = {id: randomUUID(), revision: 1, width: 1920, height: 1080, fps: 30, durationFrames: 90};
  for (const fps of [24, 25, 30]) {
    assert.deepEqual(estimateTimelineExportRow({...basis, fps}, exportSettings, fps, null, alwaysFits).issues, []);
  }
  const at60 = estimateTimelineExportRow({...basis, fps: 60}, exportSettings, 60, null, alwaysFits);
  assert.equal(at60.issues[0]?.code, 'EXPORT_4K_FPS_UNSUPPORTED');
  assert.deepEqual(at60.issues[0]?.details, {fps: 60, maxFps: 30});
  assert.deepEqual(estimateTimelineExportRow({...basis, fps: 60}, TIMELINE_EXPORT_DEFAULT_SETTINGS, 60, null, alwaysFits).issues, []);
  // Reach the cap independently of the current ten-minute timeline editor.
  const long = estimateTimelineExportRow(basis, {...exportSettings, rateControl: {mode: 'bitrate', targetKbps: 8000}},
    60 * 60 * basis.fps, 2 ** 40, alwaysFits);
  assert.ok(long.estimatedBytes > OUTPUT_ARTIFACT_MAX_BYTES);
  assert.deepEqual(long.issues, []);
});

test('space lookup does not create the export folder or follow a substituted symlink', {skip: process.platform === 'win32'}, async t => {
  const f = await fixture(t);
  const outputFolder = join(f.store.projectDir, PROJECT_OUTPUT_FOLDERS.exports);
  assert.equal(existsSync(outputFolder), false);
  const valid = await f.services.call('timeline.export.estimate', f.estimateInput) as TimelineExportEstimateResponse;
  assert.ok(valid.availableBytes === null || valid.availableBytes >= 0);
  assert.equal(existsSync(outputFolder), false);
  const staging = join(f.store.tempDir, EXPORT_STAGING_DIRECTORY);
  assert.equal(existsSync(staging), false);
  symlinkSync(f.store.projectDir, staging, 'dir');
  await assert.rejects(f.services.call('timeline.export.estimate', f.estimateInput), {code: 'PROJECT_UNAVAILABLE'});
  rmSync(staging);
  symlinkSync(f.store.tempDir, outputFolder, 'dir');
  await assert.rejects(f.services.call('timeline.export.estimate', f.estimateInput),
    (error: unknown) => (error as {code: string}).code === 'PROJECT_UNAVAILABLE' && !String(error).includes(f.root));
});

test('CRF picture estimate weights visible coverage over the selected frames and falls back for uncertain geometry', () => {
  const output = {width: 2160, height: 3840};
  const video = {id: 'video', kind: 'video', orderIndex: 0, hidden: false, muted: false};
  const wide = {id: 'wide', trackId: video.id, assetId: 'wide', startFrame: 0, durationFrames: 60, sourceInFrame: 0,
    rect: {x: 0, y: 0, width: 1080, height: 1920}, gain: 1};
  const tall = {...wide, id: 'tall', assetId: 'tall', startFrame: 60};
  const timeline = {width: 1080, height: 1920, fps: 30, tracks: [video], clips: [wide, tall]};
  const sourceSize = (id: string) => id === 'wide' ? {width: 1280, height: 720} : {width: 720, height: 1280};
  const fullPixels = output.width * output.height;
  const fittedPixels = output.width ** 2 * 720 / 1280;
  const wanted = fittedPixels + (fullPixels - fittedPixels) / 6;
  const approx = (got: number, want: number) => assert.ok(Math.abs(got - want) < 1e-6, `${got} vs ${want}`);
  approx(estimatedVideoPixels(timeline, output, 60, true, {startFrame: 0, endFrame: 60}, sourceSize), wanted);
  approx(estimatedVideoPixels(timeline, output, 60, true, {startFrame: 30, endFrame: 90}, sourceSize), (wanted + fullPixels) / 2);
  assert.equal(estimatedVideoPixels(timeline, output, 60, true, {startFrame: 60, endFrame: 120}, sourceSize), fullPixels);
  assert.deepEqual(estimateVideoPicture(timeline, output, 120, true, undefined, () => null), {pixels: fullPixels, kind: 'fallback'});
  assert.deepEqual(estimateVideoPicture(timeline, output, 60, true, {startFrame: 60, endFrame: 120}, sourceSize),
    {pixels: fullPixels, kind: 'full'});
  assert.equal(estimateVideoPicture(timeline, output, 60, true, {startFrame: 0, endFrame: 60}, sourceSize).kind, 'fitted');
  const overlap = {...timeline, tracks: [video, {...video, id: 'overlay', orderIndex: 1}],
    clips: [wide, {...tall, trackId: 'overlay', startFrame: 50}]};
  assert.equal(estimatedVideoPixels(overlap, output, 110, true, undefined, sourceSize), fullPixels);
  const resized = {...timeline, width: 720, height: 1280, clips: [
    {...wide, rect: {x: 0, y: 0, width: 720, height: 1280}}]};
  const resizedOutput = {width: 1080, height: 1920};
  const resizedPixels = resizedOutput.width * resizedOutput.height;
  const resizedPicture = resizedOutput.width ** 2 * 720 / 1280;
  approx(estimatedVideoPixels(resized, resizedOutput, 60, false, undefined, sourceSize),
    resizedPicture + (resizedPixels - resizedPicture) / 9);
  const transformed = {...timeline, clips: [{...wide, transform: {rotation: 30}}, tall]};
  assert.equal(estimatedVideoPixels(transformed, output, 120, true, undefined, sourceSize), fullPixels);
});

const smallDiskPolicy = {baseBytes: 16, burstBytes: 40, renderBytesPerSecond: 0, mergeBytesPerSecond: 0,
  renderPollMs: 10, mergePollMs: 10};
const volume = (device: bigint, bytes: number | null) => ({device, bytes});

test('disk guard shares frozen-volume promises and lets a blocked writer proceed after release', async t => {
  const {store} = await fixture(t);
  const budget = new ExportDiskBudget();
  const readVolumes = () => ({staging: volume(1n, 90), output: volume(1n, 90)});
  const make = () => {
    const guard = createExportDiskGuard(store, new AbortController().signal, {budget, readVolumes, policy: smallDiskPolicy});
    t.after(guard.release);
    return guard;
  };
  const first = make(), second = make();
  await first.start();
  let started = false;
  const waiting = second.start().then(() => {started = true;});
  await delay(25);
  assert.equal(started, false);
  assert.equal(first.renderSignal.aborted, false, 'a new writer does not stop an older task');
  first.release();
  await waiting;
  assert.equal(started, true);
  assert.equal(second.renderSignal.aborted, false);
});

test('disk guard stops the native lane on a free-space drop and accounts for owned staging bytes', async t => {
  const {root, store} = await fixture(t);
  let stagingBytes = 80;
  const owner = new AbortController();
  const guard = createExportDiskGuard(store, owner.signal, {budget: new ExportDiskBudget(), policy: smallDiskPolicy,
    readVolumes: () => ({staging: volume(1n, stagingBytes), output: volume(2n, 100)})});
  t.after(guard.release);
  const fd = openSync(join(root, 'synthetic-stage'), 'wx');
  t.after(() => closeSync(fd));
  const usage = guard.trackStageFile(fd);
  await guard.start();
  guard.enter('encoding');
  ftruncateSync(fd, 32);
  const stopped = new Promise<void>(resolve => guard.renderSignal.addEventListener('abort', () => resolve(), {once: true}));
  stagingBytes = 15;
  await Promise.race([stopped, delay(1000)]);
  assert.equal(guard.renderSignal.aborted, true);
  assert.equal(owner.signal.aborted, false);
  assert.deepEqual(guard.errorFor(new Error('child stop')), guard.renderSignal.reason);
  assert.deepEqual(guard.renderSignal.reason.details,
    {phase: 'encoding', location: 'staging', usedBytes: 32, availableBytes: 15, reserveBytes: 56, requiredBytes: 56});
  usage.remove();
});

test('disk guard budgets the exact unpublished remainder on a separate destination volume', async t => {
  const {store} = await fixture(t);
  let outputBytes = 144;
  const guard = createExportDiskGuard(store, new AbortController().signal, {budget: new ExportDiskBudget(), policy: smallDiskPolicy,
    readVolumes: () => ({staging: volume(1n, 1000), output: volume(2n, outputBytes)})});
  t.after(guard.release);
  await guard.start();
  guard.enter('merging');
  guard.enter('publishing');
  guard.beforeCopy(128, 0);
  outputBytes = 80;
  guard.beforeCopy(64, 64);
  outputBytes = 20;
  assert.throws(() => guard.beforeCopy(32, 96), {code: 'EXPORT_DISK_SPACE_INSUFFICIENT', details: {
    phase: 'publishing', location: 'output', usedBytes: 96, availableBytes: 20, reserveBytes: 16, requiredBytes: 48,
  }});
});

test('runtime space failure is terminal, readable by export.get and Mio task.wait, and replays the accepted record', async t => {
  const {store, services, binding} = await fixture(t, {availableBytes: () => 2 ** 40});
  const input = {...binding, requestId: randomUUID(), purpose: 'export', exportSettings};
  const queued = await services.call('timeline.render', input) as {id: string; status: string};
  assert.equal(queued.status, 'queued');
  const tools = createAgentTaskTools({store, services});
  t.after(() => tools.dispose());
  const worker = startWorker(store, services, new Map(), {exportDisk: {budget: new ExportDiskBudget(), policy: smallDiskPolicy,
    readVolumes: () => ({staging: volume(1n, 5), output: volume(1n, 5)})}});
  t.after(() => worker.stop());
  await worker.tick();
  const row = await services.call('export.get', {exportId: queued.id}) as {status: string; error: {code: string; details: unknown}};
  assert.equal(row.status, 'failed');
  assert.equal(row.error.code, 'EXPORT_DISK_SPACE_INSUFFICIENT');
  assert.deepEqual(row.error.details,
    {phase: 'prepare', location: 'shared', usedBytes: 0, availableBytes: 5, reserveBytes: 56, requiredBytes: 64});
  const wait = tools.prepare({projectId: binding.projectId, operation: 'mioon_task_wait', input: {kind: 'export', id: queued.id}});
  const receipt = await tools.execute(wait, {runId: randomUUID(), stepId: randomUUID(), requestId: randomUUID(),
    beforeEffect: () => {}, recordInside: () => assert.fail('wait is read-only')});
  assert.deepEqual((receipt.result as {error: unknown}).error, row.error);
  assert.deepEqual(await services.call('timeline.render', input), queued);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM exports').get()?.n, 1);
});

test('worker shutdown during guarded admission keeps the original task queued', async t => {
  const {store, services, binding} = await fixture(t, {availableBytes: () => 2 ** 40});
  const input = {...binding, requestId: randomUUID(), purpose: 'export', exportSettings};
  const queued = await services.call('timeline.render', input) as {id: string};
  const budget = new ExportDiskBudget();
  const readVolumes = () => ({staging: volume(1n, 100), output: volume(1n, 100)});
  const active = createExportDiskGuard(store, new AbortController().signal, {budget, policy: smallDiskPolicy, readVolumes});
  t.after(active.release);
  await active.start();
  let observed!: () => void;
  const waiting = new Promise<void>(resolve => {observed = resolve;});
  const worker = startWorker(store, services, new Map(), {exportDisk: {budget, policy: smallDiskPolicy,
    readVolumes: () => {observed();return readVolumes();}}});
  t.after(() => worker.stop());
  await waiting;
  await worker.stop();
  const row = await services.call('export.get', {exportId: queued.id}) as {status: string; error: unknown};
  assert.equal(row.status, 'queued');
  assert.equal(row.error, null);
  assert.deepEqual(await services.call('timeline.render', input), queued);
});

test('CI-only: a destination that fills mid-copy fails after real encoding and reclaims only owned output', {timeout: 120_000, skip: process.env.GITHUB_ACTIONS !== 'true'}, async t => {
  const {store, services, binding} = await fixture(t, {availableBytes: () => 2 ** 40});
  let free = 8 * 1024 * 1024;
  let candidate: string | undefined;
  const clear = setProjectOutputPublicationTestHooks(store, {copyChunkBytes: 128, fault(point, _proof, workingFile) {
    if (point === 'after_copy_chunk') {free = 0; candidate = workingFile;}
  }});
  t.after(clear);
  const input = {...binding, requestId: randomUUID(), purpose: 'export', exportSettings: {...exportSettings, resolution: 'short_360'}};
  const queued = await services.call('timeline.render', input) as {id: string};
  const worker = startWorker(store, services, new Map(), {exportDisk: {budget: new ExportDiskBudget(), policy: smallDiskPolicy,
    readVolumes: () => ({staging: volume(1n, 256 * 1024 * 1024), output: volume(2n, free)})}});
  t.after(() => worker.stop());
  await worker.tick();
  const row = await services.call('export.get', {exportId: queued.id}) as {status: string; error: {code: string; details: Record<string, unknown>}};
  assert.equal(row.status, 'failed', JSON.stringify(row.error));
  assert.equal(row.error.code, 'EXPORT_DISK_SPACE_INSUFFICIENT');
  assert.equal(row.error.details.phase, 'publishing');
  assert.equal(row.error.details.location, 'output');
  assert.equal(row.error.details.availableBytes, 0);
  assert.equal(row.error.details.usedBytes, 128);
  assert.ok(Number(row.error.details.requiredBytes) > 16);
  assert.ok(candidate && !existsSync(candidate), 'private candidate is removed');
  assert.deepEqual(readdirSync(join(store.projectDir, PROJECT_OUTPUT_FOLDERS.exports)), []);
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM assets WHERE json_extract(data,'$.provenance')='export'").get()?.n, 0);
  assert.deepEqual(await services.call('timeline.render', input), queued);
});

test('disk guard tolerates one missed reading and reports a sustained unavailable destination', async t => {
  const {store} = await fixture(t);
  let outputBytes: number | null = 1000;
  const guard = createExportDiskGuard(store, new AbortController().signal, {budget: new ExportDiskBudget(), policy: smallDiskPolicy,
    readVolumes: () => ({staging: volume(1n, 1000), output: volume(2n, outputBytes)})});
  t.after(guard.release);
  await guard.start();
  guard.enter('publishing');
  guard.beforeCopy(128, 0);
  outputBytes = null;
  guard.beforeCopy(64, 64);
  assert.equal(guard.renderSignal.aborted, false);
  assert.throws(() => guard.beforeCopy(0, 128), {code: 'EXPORT_DISK_SPACE_UNAVAILABLE', details: {
    phase: 'publishing', location: 'output', usedBytes: 128, availableBytes: null, reserveBytes: 16, requiredBytes: 0,
  }});
});
