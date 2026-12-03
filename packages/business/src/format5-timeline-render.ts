/** FR-B: render/export projection for a format-5 project.
 *
 * The renderer consumes the legacy frozen snapshot shape while format 5 stores
 * native clip/cue rows. This projects the assembled row timeline into that
 * shape, strips the format-5-only fields the frozen schema does not allow, and
 * refuses placeholders / pending too-short versions through the TSb export
 * ticket rules before any media metadata is frozen.
 */
import {createHash} from 'node:crypto';
import {AppError} from '../../contracts/src/app-error.ts';
import type {Format5Cue, Format5Timeline} from '../../contracts/src/project-format5.ts';
import {getFormat5TimelineIssue} from '../../contracts/src/project-format5.ts';
import type {TimelineRecord, TimelineClipRecord, TimelineSubtitleCueRecord} from './timeline-inputs.ts';
import {assertTimelineExportPlan,assertTimelineProcessingSize,freezeTimelineSnapshot} from './timeline-inputs.ts';
import type {ManagedAssetRecord} from './timeline-inputs.ts';
import {readFormat5TimelineRecord} from './project-file/format5-timeline.ts';
import {readBoundedProjectAsset} from './asset-reference-record.ts';
import {mediaReferenceSchema} from '../../contracts/src/media-reference.ts';
import {format5ExportBlockersFromTimeline, type Format5ExportRange} from './format5-timeline-export.ts';
import {timelineExportRangeBoundsIssue} from './timeline-export-range.ts';
import {assertFormat5RenderProjectionLimits, assertFormat5RenderSnapshotLimits, assertReleasedRenderRangeLimit, type Format5RenderProof} from './timeline-format5-render-limits.ts';
import {timelineRecordFormatOf} from './timeline-record-format.ts';
import {supportsProjectFormatCapability} from '@mioon/contracts/project-format-capabilities';
import type {ProjectStore} from './project-file/store.ts';

type Row = Record<string, unknown>;
const sha256 = (value: unknown): boolean => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);
const mediaMime = (value: unknown): boolean => typeof value === 'string' &&
  ['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/webm', 'audio/wav', 'audio/mpeg', 'audio/mp4'].includes(value);
/** Format-5 assets are native project rows, so render reads that same owned
 * row instead of the legacy inspection graph (which is scoped to released
 * formats). The locator still has to be one the project file already admits. */
function readFormat5Asset(store: ProjectStore, assetId: string): ManagedAssetRecord | null {
  const value = readBoundedProjectAsset(store.db, store.projectId, assetId);
  if (!value || !sha256(value.sha256) || !mediaMime(value.mimeType)) return null;
  if (value.duration !== undefined && value.duration !== null && (typeof value.duration !== 'number' || !Number.isFinite(value.duration))) return null;
  const reference = value.reference === undefined ? null : value.reference;
  if (reference !== null) {
    const parsed = mediaReferenceSchema.safeParse(reference);
    if (!parsed.success || parsed.data.fullSha256 !== value.sha256 || parsed.data.sizeBytes !== value.sizeBytes) return null;
  } else if (typeof value.relativePath !== 'string' || !value.relativePath.startsWith('media/')) return null;
  return {...value, id: assetId} as unknown as ManagedAssetRecord;
}
export interface Format5RenderProjection {
  readonly format5: Format5Timeline;
  readonly legacy: TimelineRecord;
  readonly assets: ReadonlyMap<string, ManagedAssetRecord>;
  readonly rangeTailId?: string;
}
function stripClip(clip: Format5Timeline['clips'][number]): TimelineClipRecord {
  const {sourceState: _state, sequenceSource: _sequence, anchor: _anchor, ...legacy} = clip as TimelineClipRecord & Row;
  return legacy as TimelineClipRecord;
}
function stripCue(cue: Format5Cue): TimelineSubtitleCueRecord {
  const {anchor: _anchor, dialogueRef: _dialogue, ...legacy} = cue as unknown as TimelineSubtitleCueRecord & Row;
  return legacy as TimelineSubtitleCueRecord;
}
function exportRange(input: {exportRange?: unknown}): {startFrame: number; endFrame: number} | null {
  if (input.exportRange === undefined) return null;
  return input.exportRange as {startFrame: number; endFrame: number};
}

function deriveRangeTailId(timeline: Format5Timeline, endFrame: number, omittedClipId: string): string {
  // The frozen clips are a subset of the saved clips before this frame is added.
  const usedIds = new Set(timeline.clips.map(clip => clip.id.toLowerCase()));
  for (let attempt = 0; ; attempt++) {
    const identity = ['format5-export-range-tail', timeline.id, timeline.revision, endFrame, omittedClipId, attempt];
    const bytes = createHash('sha256').update(JSON.stringify(identity)).digest().subarray(0, 16);
    bytes[6] = (bytes[6]! & 0x0f) | 0x80;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const id = [bytes.subarray(0, 4), bytes.subarray(4, 6), bytes.subarray(6, 8), bytes.subarray(8, 10), bytes.subarray(10)]
      .map(part => part.toString('hex')).join('-');
    if (!usedIds.has(id)) return id;
  }
}

function format5RenderShape(timeline: Format5Timeline, range: Format5ExportRange | null) {
  const {mainTrack: _mainTrack, clips, subtitles, ...header} = timeline as Format5Timeline & Row;
  const selected = range ? clips.filter(clip => clip.sourceState !== 'placeholder'
    || clip.startFrame < range.endFrame && clip.startFrame + clip.durationFrames > range.startFrame) : clips;
  const selectedEnd = range && !timelineExportRangeBoundsIssue({exportRange: range}, timeline.durationFrames) ? range.endFrame : 0;
  const legacyClips = selected.map(stripClip);
  const lastClipEnd = selected.length === clips.length ? timeline.durationFrames
    : selected.reduce((end, clip) => Math.max(end, clip.startFrame + clip.durationFrames), 0);
  const cueEnd = Math.max(lastClipEnd, selectedEnd);
  let rangeTailId: string | undefined;
  if (selectedEnd > lastClipEnd) {
    const omitted = clips.find(clip => clip.sourceState === 'placeholder' && clip.startFrame >= selectedEnd);
    const donor = legacyClips.find(clip => typeof clip.assetId === 'string');
    if (omitted && donor) {
      // Released readers require a real source on each clip and the duration
      // to equal the last clip end. Add one frame only for those readers.
      // exportRange determines the rendered content and excludes this frame.
      const {trackId, assetId, name, sourceInFrame, rect, layout, colour, soundOnly, versionId, shotId, jobId} = donor;
      rangeTailId = deriveRangeTailId(timeline, selectedEnd, omitted.id);
      legacyClips.push({id: rangeTailId, trackId, assetId, name, startFrame: selectedEnd, durationFrames: 1,
        sourceInFrame, rect, gain: 0,
        ...(layout === undefined ? {} : {layout}), ...(colour === undefined ? {} : {colour}),
        ...(soundOnly === undefined ? {} : {soundOnly}), ...(versionId === undefined ? {} : {versionId}),
        ...(shotId === undefined ? {} : {shotId}), ...(jobId === undefined ? {} : {jobId})});
    }
  }
  const durationFrames = rangeTailId === undefined ? cueEnd : cueEnd + 1;
  const cues = (subtitles?.cues ?? []).filter(cue => cue.startFrame < cueEnd).map(cue =>
    stripCue({...cue, durationFrames: Math.min(cue.durationFrames, cueEnd - cue.startFrame)}));
  const legacy: TimelineRecord = {...header, durationFrames, clips: legacyClips,
    ...(subtitles && cues.length ? {subtitles: {profileId: subtitles.profileId,
      ...(subtitles.basisPresetId !== undefined ? {basisPresetId: subtitles.basisPresetId} : {}), cues}} : {})} as TimelineRecord;
  return {legacy, rangeTailId};
}

function assertShapeLimits(legacy: TimelineRecord, proof?: Format5RenderProof): void {
  const assets = new Set(legacy.clips.map(clip => clip.assetId).filter(id => typeof id === 'string'));
  assertFormat5RenderProjectionLimits(legacy, assets.size, proof);
}

/** This part of export checking runs even when sources still need hashing. */
export function assertFormat5RenderShapeLimits(timeline: Format5Timeline, range: Format5ExportRange | null, format: number,
  proof?: Format5RenderProof): void {
  if (supportsProjectFormatCapability(format, 'timeline.render.extendedLimits')) {
    assertTimelineProcessingSize(timeline);
    return;
  }
  assertReleasedRenderRangeLimit(range?.endFrame, proof);
  assertShapeLimits(format5RenderShape(timeline, null).legacy, proof);
}

/** Pure projection read; no file/probe work and no write. */
export function readFormat5RenderProjection(store: ProjectStore, range: Format5ExportRange | null = null,
  options?: {assertRenderLimits?: true; proof?: Format5RenderProof; expectedRevision?: number}): Format5RenderProjection | null {
  const timeline = readFormat5TimelineRecord(store.db, 'project');
  if (!timeline) return null;
  if (options?.expectedRevision !== undefined && options.expectedRevision !== timeline.revision) {
    throw new AppError('REVISION_CONFLICT', '时间线已有新版本，请重新读取后再修改', 409,
      {expectedRevision: options.expectedRevision, currentRevision: timeline.revision});
  }
  const format = timelineRecordFormatOf(store.db);
  if (options?.assertRenderLimits) assertFormat5RenderShapeLimits(timeline, range, format, options.proof);
  const {legacy, rangeTailId} = format5RenderShape(timeline, range);
  if (options?.assertRenderLimits && range && !supportsProjectFormatCapability(format, 'timeline.render.extendedLimits')) {
    assertShapeLimits(legacy, options.proof);
  }
  const assets = new Map<string, ManagedAssetRecord>();
  for (const clip of legacy.clips) {
    // A format-5 placeholder has no source yet. The render/export admission
    // boundary reports it as a named blocker before this projection is frozen;
    // the projection itself must not turn every whole-timeline read into 404.
    if ((clip as {assetId?: unknown}).assetId === null) continue;
    if (typeof clip.assetId !== 'string') throw new AppError('TIMELINE_SOURCE_UNAVAILABLE', '时间线还有未生成片段，不能导出。', 409, {clipId: clip.id});
    if (!assets.has(clip.assetId)) {
      const asset = readFormat5Asset(store, clip.assetId);
      if (!asset) throw new AppError('TIMELINE_SOURCE_UNAVAILABLE', '时间线素材不可用。', 409, {clipId: clip.id});
      assets.set(clip.assetId, asset as unknown as ManagedAssetRecord);
    }
  }
  return {format5: timeline, legacy, assets, rangeTailId};
}

/** Audio-only projection. It validates the whole format-5 aggregate, then omits
 * placeholders (they have no source to decode) instead of rejecting the entire
 * timeline. Single-clip loudness still validates its selected clip's own source;
 * mix/preview audio reads the remaining real clips and treats placeholder spans
 * as silence. Render/export keeps the stricter projection above. */
export function readFormat5AudioProjection(store: ProjectStore): {legacy: TimelineRecord; assets: ReadonlyMap<string, ManagedAssetRecord>} | null {
  const timeline = readFormat5TimelineRecord(store.db, 'project');
  if (!timeline) return null;
  const issue = getFormat5TimelineIssue(timeline, {projectId: store.projectId});
  if (issue) throw new AppError('TIMELINE_SOURCE_UNAVAILABLE', '时间线数据不可用。', 409, {clipIds: issue.ids ?? []});
  const {mainTrack: _mainTrack, clips, subtitles, ...header} = timeline as Format5Timeline & Row;
  const ready = clips.filter(clip => clip.sourceState !== 'placeholder' && clip.assetId !== null);
  const legacyClips = ready.map(stripClip);
  const cues = subtitles?.cues.map(stripCue) ?? [];
  // The audio range ends at the last clip that actually has a source. A trailing
  // placeholder is silence and must not make the mix decoder reject a timeline
  // whose final audible frame is earlier.
  const durationFrames = ready.reduce((end, clip) => Math.max(end, clip.startFrame + clip.durationFrames), 0);
  const legacy: TimelineRecord = {...header, durationFrames, clips: legacyClips,
    ...(subtitles && cues.length ? {subtitles: {profileId: subtitles.profileId,
      ...(subtitles.basisPresetId !== undefined ? {basisPresetId: subtitles.basisPresetId} : {}), cues}} : {})} as TimelineRecord;
  const assets = new Map<string, ManagedAssetRecord>();
  for (const clip of ready) {
    if (typeof clip.assetId !== 'string') throw new AppError('TIMELINE_SOURCE_UNAVAILABLE', '时间线素材不可用。', 409, {clipId: clip.id});
    if (!assets.has(clip.assetId)) {
      const asset = readFormat5Asset(store, clip.assetId);
      if (!asset) throw new AppError('TIMELINE_SOURCE_UNAVAILABLE', '时间线素材不可用。', 409, {clipId: clip.id});
      assets.set(clip.assetId, asset as unknown as ManagedAssetRecord);
    }
  }
  return {legacy, assets};
}

/** Freeze the legacy render snapshot, refusing blocked exports first. */
export function freezeFormat5RenderSnapshot(store: ProjectStore, input: {
  readonly expectedRevision?: number;
  readonly exportSettings?: unknown;
  readonly exportRange?: unknown;
  readonly deliveryName?: string;
  readonly preflightSnapshotHash?: string;
} = {}, options?: {assertRenderLimits: true; proof?: Format5RenderProof}): unknown {
  const range = exportRange(input);
  const projection = readFormat5RenderProjection(store, range, {...options, expectedRevision: input.expectedRevision});
  if (!projection) throw new AppError('EMPTY_TIMELINE', '请先向时间线添加片段', 409);
  const timeline = projection.format5;
  const rangeIssue = timelineExportRangeBoundsIssue(input, timeline.durationFrames);
  if (rangeIssue) throw new AppError(rangeIssue.code, rangeIssue.message, rangeIssue.status);
  const blockers = format5ExportBlockersFromTimeline(store.db, timeline, range);
  if (blockers.length) {
    const placeholder = blockers.find(blocker => blocker.code === 'PLACEHOLDER_CLIP');
    throw new AppError('EXPORT_BLOCKED', placeholder?.shotTitle
      ? `镜头「${placeholder.shotTitle}」还没生成，先补上素材再导出。`
      : '时间线还有未生成片段或待选版本的片段，不能导出。', 409, {blockers});
  }
  if (!projection.legacy.clips.length) throw new AppError('EMPTY_TIMELINE', '请先向时间线添加片段', 409);
  const format = timelineRecordFormatOf(store.db);
  const extended = supportsProjectFormatCapability(format, 'timeline.render.extendedLimits');
  const frozen = freezeTimelineSnapshot(projection.legacy, projection.assets, input.exportSettings, input,
    options?.assertRenderLimits && !extended ? snapshot => assertFormat5RenderSnapshotLimits(snapshot, options.proof) : undefined);
  assertTimelineExportPlan(frozen as never,projection.assets,format);
  return frozen;
}
