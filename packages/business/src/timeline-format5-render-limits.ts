import {AppError} from '../../contracts/src/app-error.ts';
import {FORMAT5_RENDER_LIMITS, type TimelineLimitIssue} from '../../contracts/src/timeline-limits.ts';
import {isTimelineRenderRecord} from '../../contracts/src/timeline-acknowledgement.ts';
import {FORMAT5_TIMELINE_FORMAT} from '../../contracts/src/timeline-replacement.ts';

export type {TimelineLimitIssue} from '../../contracts/src/timeline-limits.ts';
type RecordValue = Record<string, unknown>;
type RenderProjection = {durationFrames?: unknown; clips?: unknown; subtitles?: unknown};
export type Format5RenderProof = {projectId: unknown; requestId: unknown};
const object = (value: unknown): value is RecordValue => value !== null && typeof value === 'object' && !Array.isArray(value);
const count = (value: unknown): number => Array.isArray(value) ? value.length : 0;
const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));
const violation = (limit: TimelineLimitIssue['limit'], actual: unknown): TimelineLimitIssue | null =>
  typeof actual === 'number' && Number.isSafeInteger(actual) && actual > FORMAT5_RENDER_LIMITS[limit]
    ? {limit, actual, maximum: FORMAT5_RENDER_LIMITS[limit]} : null;
const labels: Record<TimelineLimitIssue['limit'], readonly [string, string]> = {
  durationFrames: ['时间线时长', ' 帧'], clips: ['片段数', ' 个'], assets: ['素材数', ' 个'],
  subtitleCues: ['字幕数', ' 条'], timelineBytes: ['时间线数据大小', ' 字节'],
  snapshotBytes: ['渲染数据大小', ' 字节'], recordBytes: ['渲染记录大小', ' 字节'],
};

export function timelineLimitError(issue: TimelineLimitIssue, proof?: Format5RenderProof): AppError {
  const [label, unit] = labels[issue.limit];
  return new AppError('TIMELINE_LIMIT', `${label}超出渲染上限（实际 ${issue.actual}${unit}，上限 ${issue.maximum}${unit}）。`, 409, {
    ...issue, maxClips: FORMAT5_RENDER_LIMITS.clips, maxDurationFrames: FORMAT5_RENDER_LIMITS.durationFrames,
    ...(proof ? {mutationOutcome: 'not_applied', operation: 'timeline.render', ...proof} : {}),
  });
}

function projectionLimit(timeline: RenderProjection, assets: number): TimelineLimitIssue | null {
  return violation('durationFrames', timeline.durationFrames)
    ?? violation('clips', count(timeline.clips))
    ?? violation('assets', assets)
    ?? violation('subtitleCues', object(timeline.subtitles) ? count(timeline.subtitles.cues) : 0)
    ?? violation('timelineBytes', bytes(timeline));
}

export function assertFormat5RenderProjectionLimits(timeline: RenderProjection, assets: number, proof?: Format5RenderProof): void {
  const issue = projectionLimit(timeline, assets);
  if (issue) throw timelineLimitError(issue, proof);
}

/** Run on the exact frozen projection, including range-compatibility clips. */
export function format5RenderSnapshotLimit(snapshot: unknown): TimelineLimitIssue | null {
  if (!object(snapshot) || !object(snapshot.timeline)) return null;
  const {timeline} = snapshot;
  return projectionLimit(timeline, count(snapshot.assets))
    ?? (Array.isArray(timeline.clips) && timeline.clips.some(clip => object(clip) && Object.hasOwn(clip, 'volumeEnvelope'))
      ? violation('snapshotBytes', bytes(snapshot)) : null);
}

export function format5RenderRecordLimit(record: unknown): TimelineLimitIssue | null {
  if (!object(record) || !object(record.snapshot)) return null;
  return format5RenderSnapshotLimit(record.snapshot) ?? violation('recordBytes', bytes(record));
}

export function assertFormat5RenderSnapshotLimits(snapshot: unknown, proof?: Format5RenderProof): void {
  const issue = format5RenderSnapshotLimit(snapshot);
  if (issue) throw timelineLimitError(issue, proof);
}

export function assertFormat5RenderRecordReadable(record: unknown, input: unknown, proof?: Format5RenderProof): void {
  const issue = format5RenderRecordLimit(record);
  if (issue) throw timelineLimitError(issue, proof);
  if (!isTimelineRenderRecord(record, input, {format: FORMAT5_TIMELINE_FORMAT})) {
    throw new AppError('INVALID_TIMELINE_SNAPSHOT', '保存的时间线含有无效或不受支持的渲染设置。', 409);
  }
}

export function assertFormat5PreflightRecordReadable(snapshot: {timeline: {id: string; projectId: string; revision: number; createdAt: string}},
  delivery: {exportSettings?: unknown; exportRange?: unknown; deliveryName?: unknown}): void {
  const {timeline} = snapshot;
  const request = {...delivery, projectId: timeline.projectId, requestId: 'render-preflight',
    expectedRevision: timeline.revision, purpose: 'export'};
  assertFormat5RenderRecordReadable({id: timeline.id, projectId: timeline.projectId, requestId: request.requestId,
    mode: 'timeline', purpose: request.purpose, timelineRevision: timeline.revision, snapshot, status: 'queued',
    assetId: null, url: null, error: null, createdAt: timeline.createdAt, updatedAt: timeline.createdAt}, request);
}
