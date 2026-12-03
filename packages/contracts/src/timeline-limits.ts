import {LEGACY_TIMELINE_DELIVERY_LIMITS} from './timeline-output-geometry.ts';

/** Editing limits for the native format-5 tables. Render records retain the
 * narrower limits of the released readers. */
export const FORMAT5_LIMITS = Object.freeze({
  mainTrackClips:500, otherTrackClips:1000, subtitleCues:1000, tracks:12,
  durationFrames:300000, timelineBytes:8*1024*1024, baselineBytes:512*1024,
  historyEntryBytes:4*1024*1024, historyEntries:200, historyBytes:128*1024*1024,
  receiptRows:65536, receiptBytes:32*1024*1024, receiptResponseBytes:64*1024,
});

export const FORMAT5_RENDER_LIMITS = Object.freeze({
  ...LEGACY_TIMELINE_DELIVERY_LIMITS,
  durationFrames: 18_000, clips: 100, assets: 100, subtitleCues: 100,
  timelineBytes: 256 * 1024, snapshotBytes: 256 * 1024, recordBytes: 4 * 1024 * 1024,
});
export type TimelineLimitIssue = {limit: keyof typeof FORMAT5_RENDER_LIMITS; actual: number; maximum: number};

export function formatRenderLimitDuration(frames: number): string {
  const seconds = Math.ceil(frames / 30);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Read only the bounded numeric detail, never arbitrary backend prose. */
export function readTimelineLimitIssue(value: unknown): TimelineLimitIssue | null {
  if (!value || typeof value !== 'object') return null;
  const {limit, actual, maximum} = value as Partial<TimelineLimitIssue>;
  if (typeof limit !== 'string' || !Object.hasOwn(FORMAT5_RENDER_LIMITS, limit) ||
      typeof actual !== 'number' || !Number.isSafeInteger(actual) ||
      maximum !== FORMAT5_RENDER_LIMITS[limit] || actual <= maximum) return null;
  return {limit, actual, maximum};
}
