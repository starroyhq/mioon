import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {existsSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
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
import {readTimelineHeaderStorage, readTimelineStorage} from '../packages/business/src/project-file/timeline-storage.ts';
import {createServices} from '../packages/business/src/services.ts';
import {createTimelineExportResourceServices, estimateTimelineExportRow} from '../packages/business/src/timeline-export-estimate.ts';
import {legacyTimelineOutputIssue} from '../packages/business/src/timeline-export-format.ts';
import {assertFormat5RenderSnapshotLimits} from '../packages/business/src/timeline-format5-render-limits.ts';
import type {TimelineRecord} from '../packages/business/src/timeline-inputs.ts';
import {estimateVideoPicture} from '../packages/business/src/timeline-export-picture-estimate.ts';
import {EXPORT_STAGING_DIRECTORY} from '../packages/business/src/output-artifact-storage.ts';
import {createTimelinePreflightServices} from '../packages/business/src/timeline-preflight.ts';
import {png} from './helpers/timeline-image-fixtures.ts';

const bitrate = {mode: 'bitrate', targetKbps: 4000} as const;
const exportSettings = {profileId: 'mp4_h264_v1', resolution: 'short_2160', rateControl: bitrate} as const;
const crf = {mode: 'crf', quality: 'standard'} as const;
const legacySettings = {...exportSettings, resolution: 'short_1080'} as const;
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

test('estimate is a version-bound read of the four format-4 tiers and an optional exact export range', async t => {
  const f = await fixture(t, {availableBytes: () => 2 ** 40});
  const before = f.snapshot();
  const result = await f.services.call('timeline.export.estimate', f.estimateInput) as TimelineExportEstimateResponse;
  assert.ok(timelineExportEstimateResponseSchema.safeParse(result).success);
  assert.deepEqual(result.estimates.map(({resolution}) => resolution), ['native', 'short_360', 'short_720', 'short_1080']);
  assert.equal(result.availableBytes, 2 ** 40);
  const full = result.estimates.at(-1)!;
  assert.deepEqual([full.width, full.height], [1080, 1920]);
  assert.equal(full.estimatedBytes, Math.ceil((4_000 + 128) * 1000 / 8 * 3 * 1.01));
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
  const f = await fixture(t, {availableBytes: () => availableBytes});
  const before = f.snapshot();
  const estimate = await f.services.call('timeline.export.estimate', f.estimateInput) as TimelineExportEstimateResponse;
  const expected = estimate.estimates.at(-1)!.issues[0]!;
  assert.equal(expected.code, 'EXPORT_DISK_SPACE_INSUFFICIENT');
  assert.deepEqual(expected.details, {estimatedBytes: estimate.estimates.at(-1)!.estimatedBytes, availableBytes,
    location: 'output', requiredBytes: estimate.estimates.at(-1)!.estimatedBytes});
  const preflightInput = {...f.binding, exportSettings: legacySettings};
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
  const accepted = await f.services.call('timeline.render', request);
  assert.equal(f.probes, 1);
  availableBytes = 0;
  assert.deepEqual(await f.services.call('timeline.render', request), accepted);
  assert.equal(f.probes, 1, 'an exact accepted receipt wins over current disk space');
});

test('the 4K raster budget still accounts for the saved transform and available memory', async t => {
  const f = await fixture(t);
  await f.services.call('timeline.clip.setTransform', {
    ...f.binding, requestId: randomUUID(), clipId: f.clipId, transform: {
      profileId: CLIP_TRANSFORM_PROFILE, crop: {left: 0, right: 0, top: 0, bottom: 0},
      rotation: 45, keyframes: [{frame: 0, x: 0, y: 0, scale: 8}],
    },
  });
  const timeline = readTimelineStorage(f.store.db, f.binding.projectId)!.timeline as TimelineRecord;
  const raster = {timeline, sourceSize: () => ({width: 16, height: 16})};
  assert.equal(estimateTimelineExportRow(timeline, exportSettings, 90, null, alwaysFits, raster).issues[0]?.code,
    'EXPORT_4K_RASTER_UNSUPPORTED');
  assert.deepEqual(estimateTimelineExportRow(timeline, legacySettings, 90, null, () => false, raster).issues, []);
  assert.equal(estimateTimelineExportRow(timeline, exportSettings, 90, null, () => false).issues[0]?.code,
    'EXPORT_4K_MEMORY_INSUFFICIENT');
  assert.equal(f.probes, 0);
});

test('the frozen format-5 output gate accepts precisely 2520 pixels and 8000 kbps', () => {
  const edge = {width: 2520, height: 1080};
  const effective = {...edge, rateControl: {mode:'bitrate',targetKbps:8000}};
  assert.doesNotThrow(() => assertFormat5RenderSnapshotLimits({timeline:edge,delivery:{effective}}));
  for (const [changed,details] of [
    [{...effective,width:2521},{limit:'outputEdge',actual:2521,maximum:2520}],
    [{...effective,rateControl:{mode:'bitrate',targetKbps:8001}},{limit:'bitrateKbps',actual:8001,maximum:8000}],
  ] as const) {
    assert.deepEqual(legacyTimelineOutputIssue(edge,undefined,changed),details);
    assert.throws(() => assertFormat5RenderSnapshotLimits({timeline:edge,delivery:{effective:changed}}),
      (error: unknown) => {
        const failure=error as {code:string;status:number;details:typeof details & {allowed:number}};
        assert.equal(failure.code,'TIMELINE_LIMIT');
        assert.equal(failure.status,409);
        assert.deepEqual([failure.details.limit,failure.details.actual,failure.details.allowed],
          [details.limit,details.actual,details.maximum]);
        return true;
      });
  }
  assert.deepEqual(legacyTimelineOutputIssue({width:1080,height:1080},exportSettings),
    {limit:'outputShortEdge',actual:2160,maximum:1080});
});

test('a CRF space warning survives preflight and allows an exact export request and replay', async t => {
  let availableBytes = 2 ** 40;
  const space = () => availableBytes;
  const f = await fixture(t, {availableBytes: space, memoryAllows: alwaysFits});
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
    lowerBoundBytes: availableBytes, warningThresholdBytes: estimatedBytes, location: 'output'});

  const input = {...f.binding, exportSettings: {...legacySettings,rateControl:crf}};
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

  const request = {...input, requestId: randomUUID(), purpose: 'export', preflightSnapshotHash: report.snapshotHash};
  const accepted = await f.services.call('timeline.render', request) as {status: string};
  assert.equal(accepted.status, 'queued');
  assert.equal(f.probes, 1);
  availableBytes--;
  assert.deepEqual(await f.services.call('timeline.render', request), accepted);
  assert.equal(f.probes, 1, 'a finalized request is replayed even after the available space drops');
  const rejection = {...request, requestId: randomUUID()};
  await assert.rejects(f.services.call('timeline.render', rejection), (error: unknown) =>
    (error as {code?: string}).code === 'EXPORT_DISK_SPACE_INSUFFICIENT' &&
    hasRequestNotAppliedProof(error, rejection, {operation: 'timeline.render'}));
  assert.equal(f.probes, 1);
});

test('uncertain-layout CRF uses its calibrated floor and warns up to the estimate', () => {
  const basis = {id: randomUUID(), revision: 1, width: 1920, height: 1080, fps: 30, durationFrames: 90};
  const row = (frames: number, free: number | null) => estimateTimelineExportRow(basis, crfSettings, frames, free, alwaysFits);
  const estimatedBytes = row(90, null).estimatedBytes;
  const floor = Math.floor(estimatedBytes * 0.30);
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
  assert.deepEqual(row(Math.ceil(firstOverEstimate / 0.30), null).issues.map(issue => issue.code), ['EXPORT_OUTPUT_TOO_LARGE']);
});

test('storage gates the segment and MP4 peak for both profiles on shared and separate volumes', () => {
  const basis = {id: randomUUID(), revision: 1, width: 1920, height: 1080, fps: 30, durationFrames: 90};
  for (const [profileId, pcmSampleBytes] of [['mp4_h264_v1', 2], ['mp4_h264_float_checked_v2', 4]] as const) {
    const settings = {...exportSettings, profileId};
    const row = (available: number, stagingBytes: number, sameVolume: boolean) =>
      estimateTimelineExportRow(basis, settings, 90, available, alwaysFits, undefined, {stagingBytes, sameVolume});
    const {estimatedBytes} = row(Infinity, Infinity, false);
    const peak = 2 * estimatedBytes + 3 * 48000 * 2 * pcmSampleBytes;
    assert.deepEqual(row(estimatedBytes, peak, false).issues, []);
    assert.deepEqual(row(peak, peak, true).issues, []);
    for (const [available, stagingBytes, sameVolume, location, requiredBytes] of [
      [estimatedBytes - 1, peak, false, 'output', estimatedBytes],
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
  assert.equal(long.issues[0]?.code, 'EXPORT_OUTPUT_TOO_LARGE');
  assert.deepEqual(long.issues[0]?.details, {estimatedBytes: long.estimatedBytes, maxBytes: OUTPUT_ARTIFACT_MAX_BYTES});
});

test('preflight reports the 8 GiB cap before probing media', async t => {
  const f = await fixture(t, {availableBytes: () => 2 ** 40});
  // A saved duration beyond the editor limit makes the cap reachable in this
  // synthetic fixture without encoding hours of footage.
  f.store.db.prepare("UPDATE project.timelines SET data=json_set(data,'$.durationFrames',?) WHERE projectId=?")
    .run(4 * 60 * 60 * 30, f.binding.projectId);
  const input = {...f.binding, exportSettings: {...legacySettings, rateControl: {mode: 'bitrate', targetKbps: 8000}}};
  const report = await f.services.call('timeline.export.preflight', input) as {
    status: string; issues: {code: string; details: {estimatedBytes: number; maxBytes: number}}[];
    checks: {checkedAssets: number};
  };
  assert.ok(isExportPreflightResponse(report, input));
  assert.equal(report.status, 'blocked');
  const issue = report.issues[0]!;
  assert.equal(issue.code, 'EXPORT_OUTPUT_TOO_LARGE');
  assert.equal(issue.details.maxBytes, OUTPUT_ARTIFACT_MAX_BYTES);
  assert.ok(issue.details.estimatedBytes > issue.details.maxBytes);
  assert.equal(report.checks.checkedAssets, 0);
  assert.equal(f.probes, 0);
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
