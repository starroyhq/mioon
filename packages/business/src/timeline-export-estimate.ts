import {lstatSync, realpathSync, statfsSync} from 'node:fs';
import {join} from 'node:path';
import {AppError} from '../../contracts/src/app-error.ts';
import {OUTPUT_ARTIFACT_MAX_BYTES} from '../../contracts/src/output-artifact.ts';
import {PROJECT_OUTPUT_FOLDERS} from '../../contracts/src/project-output-publication.ts';
import {
  TIMELINE_EXPORT_4K_MAX_FPS, TIMELINE_EXPORT_RESOLUTIONS,TIMELINE_LEGACY_EXPORT_RESOLUTIONS,
  timelineExport4KFrameRateSupported, timelineOutputPreset,
} from '../../contracts/src/timeline-output-geometry.ts';
import {
  TIMELINE_EXPORT_DEFAULT_SETTINGS, resolveTimelineExportDelivery,
} from '../../contracts/src/timeline-export-profile.ts';
import type {TimelineExportSettings} from '../../contracts/src/timeline-export-profile.ts';
import {timelineExportEstimateSchemas} from '../../contracts/src/timeline-export-estimate.ts';
import type {
  TimelineExportEstimateResponse, TimelineExportResourceIssue, TimelineExportResourceRejection,
} from '../../contracts/src/timeline-export-estimate.ts';
import {timelineExportRangeFields} from '../../contracts/src/timeline-export-range.ts';
import type {ProjectStore} from './project-file/store.ts';
import {readTimelineHeaderStorage, readTimelineStorage} from './project-file/timeline-storage.ts';
import {outputFileIdentity, sameOutputIdentity, verifyProjectOutputStore} from './project-output-owner.ts';
import {encoderMemoryAllows, encoderResidentBytesForOutput} from './media-encoder-pool.ts';
import {timelineExportRangeBoundsIssue} from './timeline-export-range.ts';
import type {TimelineRecord} from './timeline-inputs.ts';
import {timeline4kRasterBudget} from './timeline-4k-raster-budget.ts';
import type {TimelineExportRange} from '../../contracts/src/timeline-export-range.ts';
import {assertProjectStore} from './store-runtime.ts';
import {readOwnedTimelineAsset} from './timeline-sources.ts';
import {estimateVideoPicture} from './timeline-export-picture-estimate.ts';
import {EXPORT_STAGING_DIRECTORY} from './output-artifact-storage.ts';
import {projectSupports4kExport} from './timeline-export-format.ts';

interface ExportBasis {
  readonly id: string;
  readonly revision: number;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly durationFrames: number;
}
type RasterTimeline = Pick<TimelineRecord, 'revision' | 'width' | 'height' | 'fps' | 'clips' | 'tracks'>;
interface RasterContext {
  readonly timeline: RasterTimeline;
  readonly range?: TimelineExportRange;
  readonly sourceSize: (id: string) => {width: number; height: number} | null;
}

interface ExportInput {
  readonly projectId: string;
  readonly expectedRevision?: unknown;
  readonly exportSettings?: unknown;
  readonly exportRange?: unknown;
}

export interface TimelineExportResourceOptions {
  /** Trusted service ports; never read from an RPC request. */
  availableBytes?: (store: ProjectStore) => number | null;
  stagingSpace?: (store: ProjectStore) => StagingSpace;
  memoryAllows?: (requiredBytes: number) => boolean;
}

export const invalidTimelineExportBasis = (): AppError =>
  new AppError('INVALID_TIMELINE_SNAPSHOT', '时间线包含无效的导出设置', 409);

export function readTimelineExportBasis(store: ProjectStore, projectId: string): ExportBasis | null {
  assertProjectStore(store);
  if (store.projectId !== projectId)
    throw new AppError('PROJECT_ID_MISMATCH', '项目地址与请求不一致。', 409);
  const stored = readTimelineHeaderStorage(store.db, projectId);
  if (!stored) return null;
  const value = stored.header as (ExportBasis & {projectId: string}) | null;
  // The current 30fps persistence contract is separate from the export limit.
  // Validate the existing aspect, including while #432 adds saved FPS values.
  if (!value || value.id !== stored.id || value.projectId !== projectId ||
      !Number.isSafeInteger(value.revision) || value.revision < 1 ||
      !Number.isSafeInteger(value.fps) || value.fps < 1 || value.fps > 60 ||
      !Number.isSafeInteger(value.durationFrames) || value.durationFrames < 0 ||
      !timelineOutputPreset({...value, fps: TIMELINE_EXPORT_4K_MAX_FPS})) throw invalidTimelineExportBasis();
  return {id: value.id, revision: value.revision, fps: value.fps, width: value.width,
    height: value.height, durationFrames: value.durationFrames};
}

interface StagingSpace {
  readonly stagingBytes: number | null;
  readonly sameVolume: boolean;
}
const unknownStagingSpace: StagingSpace = {stagingBytes: null, sameVolume: false};

function volumeSpace(root: string, name: string): {device: bigint; bytes: number | null} {
  const unavailable = () => new AppError('PROJECT_UNAVAILABLE', '导出位置已改变，请重新打开项目', 409);
  const check = (file: string) => {
    const stat = lstatSync(file, {bigint: true, throwIfNoEntry: false});
    if (stat && (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(file) !== file)) throw unavailable();
    return stat;
  };
  const directory = join(root, name), base = check(root), before = check(directory);
  if (!base) throw unavailable();
  let bytes: number | null = null;
  try {
    const info = statfsSync(before ? directory : root, {bigint: true});
    const free = info.bavail * info.bsize;
    if (free >= 0n) bytes = Number(free > BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Number.MAX_SAFE_INTEGER) : free);
  } catch (error) {
    if (!['ENOSYS', 'ENOTSUP', 'EOPNOTSUPP'].includes(String((error as NodeJS.ErrnoException)?.code))) throw unavailable();
  }
  const after = check(directory), baseAfter = check(root);
  const same = (a: typeof before, b: typeof before) => a && b
    ? sameOutputIdentity(outputFileIdentity(a), outputFileIdentity(b)) : a === b;
  if (!same(before, after) || !same(base, baseAfter)) throw unavailable();
  return {device: (before ?? base).dev, bytes};
}

function exportVolumeSpace(store: ProjectStore) {
  const unavailable = () => new AppError('PROJECT_UNAVAILABLE', '导出位置已改变，请重新打开项目', 409);
  try {
    const owner = verifyProjectOutputStore(store);
    const output = volumeSpace(store.projectDir, PROJECT_OUTPUT_FOLDERS.exports);
    const staging = volumeSpace(store.tempDir, EXPORT_STAGING_DIRECTORY);
    if (!sameOutputIdentity(owner, verifyProjectOutputStore(store))) throw unavailable();
    return {targetBytes: output.bytes, stagingBytes: staging.bytes, sameVolume: output.device === staging.device};
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw unavailable();
  }
}

export function timelineExportFrameRateIssue(fps: number, settings: unknown): TimelineExportResourceRejection | null {
  if ((settings as TimelineExportSettings | undefined)?.resolution !== 'short_2160' || timelineExport4KFrameRateSupported(fps))
    return null;
  return {code: 'EXPORT_4K_FPS_UNSUPPORTED', severity: 'error', message: `${fps} fps 暂不支持 4K`,
    details: {fps, maxFps: TIMELINE_EXPORT_4K_MAX_FPS}};
}

export function timelineExportResourceError(issue: TimelineExportResourceRejection): AppError {
  return new AppError(issue.code, issue.message, 409, issue.details);
}

// A content-dependent CRF estimate, calibrated at CRF 23. Each +6 CRF
// approximately halves the modeled video bitrate. Add AAC and MP4 overhead.
const CRF23_BITS_PER_PIXEL_FRAME = 0.04;
// Measured on SDR 4K with the software compositor and x264 veryfast.
const RENDER_PIXELS_PER_SECOND = 150_000_000;
const MP4_OVERHEAD = 1.01;
// Minimum actual / forecast in the retained samples: 0.922 fully
// covered, 0.780 fitted, and 0.329 when using the uncorrected full-raster
// model on letterboxed content. Reserve further margin per picture class.
const CRF_LOW_FRACTION = {full: 0.90, fitted: 0.75, fallback: 0.30} as const;

function exportStorageNeeds(outputBytes: number, pcmBytes: number, sameVolume: boolean) {
  // Segments retain H.264 + PCM until concat completes. The temporary MP4
  // then remains while publication writes a copy. These phases do not overlap.
  // Reuse the MP4 estimate for the segment video/container as a conservative
  // allowance, including its small AAC allowance.
  const concat = 2 * outputBytes + pcmBytes;
  return sameVolume ? [{location: 'shared', bytes: Math.max(concat, 2 * outputBytes)}] as const
    : [{location: 'output', bytes: outputBytes}, {location: 'staging', bytes: concat}] as const;
}

export function estimateTimelineExportRow(timeline: ExportBasis, settings: TimelineExportSettings, frames: number,
    availableBytes: number | null, memoryAllows: (requiredBytes: number) => boolean, raster?: RasterContext,
    staging: StagingSpace = unknownStagingSpace): TimelineExportEstimateResponse['estimates'][number] {
  const {effective} = resolveTimelineExportDelivery({...timeline, fps: TIMELINE_EXPORT_4K_MAX_FPS}, settings);
  const {width, height, rateControl, audioKbps} = effective;
  const pixels = width * height, duration = frames / timeline.fps;
  const picture = rateControl.mode === 'crf' && raster
    ? estimateVideoPicture(raster.timeline, effective, frames, settings.resolution === 'short_2160', raster.range, raster.sourceSize)
    : {pixels, kind: 'fallback' as const};
  const videoKbps = rateControl.mode === 'bitrate' ? rateControl.targetKbps
    : CRF23_BITS_PER_PIXEL_FRAME * picture.pixels * timeline.fps / 1000 * 2 ** ((23 - rateControl.crf) / 6);
  const estimatedBytes = Math.ceil((videoKbps + audioKbps) * 1000 / 8 * duration * MP4_OVERHEAD);
  const estimatedSeconds = frames ? 1 + pixels * frames / RENDER_PIXELS_PER_SECOND : 0;
  const issues: TimelineExportResourceIssue[] = [];
  const fpsIssue = timelineExportFrameRateIssue(timeline.fps, settings);
  if (fpsIssue) issues.push(fpsIssue);
  else if (settings.resolution === 'short_2160') {
    const budget = raster ? timeline4kRasterBudget(raster.timeline, {width, height}, raster.range) : null;
    const requiredBytes = budget?.residentBytes ?? encoderResidentBytesForOutput(width, height);
    if (budget?.unsupportedRaster) issues.push({
      code: 'EXPORT_4K_RASTER_UNSUPPORTED', severity: 'error', message: '所选范围的片段变换超出了 4K 合成可处理的像素上限',
      details: budget.unsupportedRaster,
    });
    else if (!memoryAllows(requiredBytes)) issues.push({
      code: 'EXPORT_4K_MEMORY_INSUFFICIENT', severity: 'error', message: '设备内存不足以导出 4K',
      details: {requiredBytes},
    });
  }
  const crf = rateControl.mode === 'crf';
  const lowerBoundBytes = crf ? Math.floor(estimatedBytes * CRF_LOW_FRACTION[picture.kind]) : estimatedBytes;
  if (lowerBoundBytes > OUTPUT_ARTIFACT_MAX_BYTES) issues.push({
    code: 'EXPORT_OUTPUT_TOO_LARGE', severity: 'error', message: '预计成品将超过单个文件 8 GiB 的上限',
    details: {estimatedBytes, maxBytes: OUTPUT_ARTIFACT_MAX_BYTES},
  });
  const pcmBytes = Math.ceil(duration * effective.audioSampleRate * effective.audioChannels *
    (settings.profileId === 'mp4_h264_float_checked_v2' ? 4 : 2));
  const lowerNeeds = exportStorageNeeds(lowerBoundBytes, pcmBytes, staging.sameVolume);
  const estimatedNeeds = exportStorageNeeds(estimatedBytes, pcmBytes, staging.sameVolume);
  const sharedBytes = availableBytes === null ? staging.stagingBytes : staging.stagingBytes === null
    ? availableBytes : Math.min(availableBytes, staging.stagingBytes);
  const space = {output: availableBytes, staging: staging.stagingBytes, shared: sharedBytes};
  const locations = {output: '导出位置', staging: '编码暂存位置', shared: '编码暂存和导出所在卷'};
  const insufficient = lowerNeeds.find(({location, bytes}) => bytes > (space[location] ?? Infinity));
  if (insufficient) issues.push({
    code: 'EXPORT_DISK_SPACE_INSUFFICIENT', severity: 'error', message: `${locations[insufficient.location]}的可用空间不足`,
    details: {estimatedBytes, availableBytes: space[insufficient.location]!,
      requiredBytes: insufficient.bytes, location: insufficient.location},
  });
  if (crf && !issues.length) {
    const uncertainIndex = estimatedNeeds.findIndex(({location, bytes}) => bytes > (space[location] ?? Infinity));
    if (uncertainIndex >= 0 || estimatedBytes > OUTPUT_ARTIFACT_MAX_BYTES) {
      const need = estimatedNeeds[uncertainIndex], lower = lowerNeeds[uncertainIndex];
      const location = need?.location ?? 'file-limit';
      issues.push({
        code: 'EXPORT_CRF_SIZE_UNCERTAIN', severity: 'warning',
        message: need ? `实际大小可能超出可用空间：${locations[need.location]}` : '实际成品可能超过单个文件 8 GiB 的上限',
        details: {estimatedBytes, availableBytes: need ? space[need.location] : availableBytes,
          maxBytes: OUTPUT_ARTIFACT_MAX_BYTES, lowerBoundBytes: lower?.bytes ?? lowerBoundBytes,
          warningThresholdBytes: need?.bytes ?? estimatedBytes, location},
      });
    }
  }
  return {resolution: settings.resolution, width, height, estimatedBytes, estimatedSeconds, issues};
}

function outputFrames(input: unknown, timeline: ExportBasis): number {
  const {exportRange} = timelineExportRangeFields(input);
  return exportRange ? exportRange.endFrame - exportRange.startFrame : timeline.durationFrames;
}

export function createTimelineExportResourceServices(store: ProjectStore, {
  availableBytes, stagingSpace, memoryAllows = encoderMemoryAllows,
}: TimelineExportResourceOptions = {}) {
  const readSpace = () => {
    if (!availableBytes && !stagingSpace) return exportVolumeSpace(store);
    const targetBytes = availableBytes?.(store) ?? null;
    return {targetBytes, ...(stagingSpace?.(store) ?? unknownStagingSpace)};
  };

  function rasterContext(timeline: ExportBasis, input: ExportInput): RasterContext {
    const saved = readTimelineStorage(store.db, input.projectId);
    if (!saved || saved.id !== timeline.id) throw invalidTimelineExportBasis();
    const record = saved.timeline as RasterTimeline;
    if (!record || record.revision !== timeline.revision || !Array.isArray(record.clips) || !Array.isArray(record.tracks))
      throw invalidTimelineExportBasis();
    const {exportRange} = timelineExportRangeFields(input);
    const sizes = new Map<string, ReturnType<RasterContext['sourceSize']>>();
    const sourceSize: RasterContext['sourceSize'] = id => {
      const known = sizes.get(id);
      if (known !== undefined) return known;
      let asset: ReturnType<typeof readOwnedTimelineAsset>;
      try { asset = readOwnedTimelineAsset(store.db, input.projectId, id); }
      catch (error) {
        if (!(error instanceof AppError) || error.code !== 'INSPECTION_BUDGET_EXCEEDED') throw error;
        asset = null;
      }
      const {width, height} = asset ?? {};
      const size = typeof width === 'number' && typeof height === 'number' &&
        Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0 ? {width, height} : null;
      sizes.set(id, size);
      return size;
    };
    return {timeline: record, ...(exportRange ? {range: exportRange} : {}), sourceSize};
  }

  function selectedIssues(input: ExportInput, timeline: ExportBasis): TimelineExportResourceIssue[] {
    const settings = (input.exportSettings ?? TIMELINE_EXPORT_DEFAULT_SETTINGS) as TimelineExportSettings;
    const fpsIssue = timelineExportFrameRateIssue(timeline.fps, settings);
    if (fpsIssue) return [fpsIssue];
    const raster = settings.resolution === 'short_2160' || settings.rateControl.mode === 'crf'
      ? rasterContext(timeline, input) : undefined;
    const space = readSpace();
    return estimateTimelineExportRow(timeline, settings, outputFrames(input, timeline), space.targetBytes, memoryAllows, raster, space).issues;
  }

  function selectedIssue(input: ExportInput, timeline: ExportBasis): TimelineExportResourceRejection | null {
    return selectedIssues(input, timeline).find(issue => issue.severity === 'error') ?? null;
  }

  function estimate(raw: unknown): TimelineExportEstimateResponse {
    const parsed = timelineExportEstimateSchemas['timeline.export.estimate'].safeParse(raw);
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', '导出估算参数无效', 400);
    const input = parsed.data;
    const timeline = readTimelineExportBasis(store, input.projectId);
    if (!timeline) throw new AppError('TIMELINE_MISSING', '项目还没有保存的时间线', 404);
    if (timeline.revision !== input.expectedRevision)
      throw new AppError('REVISION_CONFLICT', '时间线版本已变化，请重新估算', 409,
        {expectedRevision: input.expectedRevision, timelineRevision: timeline.revision});
    const rangeIssue = timelineExportRangeBoundsIssue(input, timeline.durationFrames);
    if (rangeIssue) throw new AppError(rangeIssue.code, rangeIssue.message, rangeIssue.status);
    const frames = outputFrames(input, timeline), space = readSpace();
    const raster = timelineExport4KFrameRateSupported(timeline.fps) ? rasterContext(timeline, input) : undefined;
    const resolutions = projectSupports4kExport(store.db) ? TIMELINE_EXPORT_RESOLUTIONS : TIMELINE_LEGACY_EXPORT_RESOLUTIONS;
    return {
      projectId: input.projectId, timelineId: timeline.id, timelineRevision: timeline.revision,
      expectedRevision: input.expectedRevision, fps: timeline.fps, availableBytes: space.targetBytes,
      estimates: resolutions.map(resolution => estimateTimelineExportRow(timeline,
        {profileId: input.profileId, rateControl: input.rateControl, resolution}, frames, space.targetBytes, memoryAllows, raster, space)),
    };
  }

  return {handlers: {'timeline.export.estimate': estimate}, selectedIssue, selectedIssues};
}
