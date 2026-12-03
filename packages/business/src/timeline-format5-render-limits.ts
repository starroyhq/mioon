import type {DatabaseSync} from 'node:sqlite';
import {AppError} from '../../contracts/src/app-error.ts';
import {FORMAT5_RENDER_LIMITS, formatRenderLimitDuration, type TimelineLimitIssue} from '../../contracts/src/timeline-limits.ts';
import {EXPORT_2160_CAPABILITY,legacyTimelineOutputIssue,projectSupports4kExport} from './timeline-export-format.ts';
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
const outputLabels = {outputEdge:'最长边',outputShortEdge:'短边',bitrateKbps:'码率'} as const;
const outputLimit = (limit: TimelineLimitIssue['limit']): limit is keyof typeof outputLabels => Object.hasOwn(outputLabels,limit);
const countLabels = {clips: ['片段','个'], assets: ['素材','个'], subtitleCues: ['字幕','条']} as const;

function limitMessage({limit,actual,maximum}: TimelineLimitIssue): string {
  if (outputLimit(limit)) {
    const unit = limit === 'bitrateKbps' ? 'kbps' : '像素';
    return `导出${outputLabels[limit]}为 ${actual} ${unit}，超过 ${maximum} ${unit}的上限。`;
  }
  if (limit === 'durationFrames') return `时间线长 ${formatRenderLimitDuration(actual)}，超过 10 分钟的上限，请缩短后再试。`;
  if (limit === 'clips' || limit === 'assets' || limit === 'subtitleCues') {
    const [label,unit] = countLabels[limit];
    return `时间线有 ${actual} ${unit}${label}，超过 ${maximum} ${unit}的上限。`;
  }
  return '时间线内容超出上限，请减少片段或字幕后再试。';
}

export function outputLimitDetails(issue: TimelineLimitIssue): {allowed:number;requiredCapability:typeof EXPORT_2160_CAPABILITY} | undefined {
  if (outputLimit(issue.limit)) return {allowed:issue.maximum,requiredCapability:EXPORT_2160_CAPABILITY};
}

export function timelineLimitError(issue: TimelineLimitIssue, proof?: Format5RenderProof): AppError {
  const output = outputLimitDetails(issue);
  return new AppError('TIMELINE_LIMIT', limitMessage(issue), 409, {
    ...issue,
    ...(output ? {...output,mutationOutcome:'not_applied'} : {}),
    maxClips: FORMAT5_RENDER_LIMITS.clips, maxDurationFrames: FORMAT5_RENDER_LIMITS.durationFrames,
    ...(proof ? {mutationOutcome: 'not_applied', operation: 'timeline.render', ...proof} : {}),
  });
}

export function assertProjectTimelineOutputLimits(db: DatabaseSync,timeline: {width?:unknown;height?:unknown},
  settings?:unknown,proof?:Format5RenderProof): void {
  if(projectSupports4kExport(db))return;
  const issue=legacyTimelineOutputIssue(timeline,settings);
  if(issue)throw timelineLimitError(issue,proof);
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
  const delivery = object(snapshot.delivery) ? snapshot.delivery : null;
  return legacyTimelineOutputIssue(timeline,delivery?.exportSettings,delivery?.effective)
    ?? projectionLimit(timeline, count(snapshot.assets))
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
