import type {DatabaseSync} from 'node:sqlite';
import {isTimelineRenderRecord} from '../../contracts/src/timeline-acknowledgement.ts';
import {timelineRenderDeliveryFields} from '../../contracts/src/timeline-delivery.ts';
import {FORMAT5_TIMELINE_FORMAT, isSequenceTimelineFormat} from '../../contracts/src/timeline-replacement.ts';
import {format5RenderRecordLimit, timelineLimitError, type TimelineLimitIssue} from './timeline-format5-render-limits.ts';
import {timelineRecordFormatOf} from './timeline-record-format.ts';

type Row = Record<string, unknown>;
type Identity = {id?: unknown; projectId?: unknown; requestId?: unknown; input?: unknown};
const object = (value: unknown): value is Row => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The retained exception has no write or render authority. A known numeric
 * breach is necessary, and the exact frozen shape must still validate within
 * format-5 bounds with every asset owned by the recorded project. */
export function retainedFormat5RenderLimit(db: Pick<DatabaseSync, 'prepare'>, value: unknown,
  identity: Identity = {}): TimelineLimitIssue | null {
  if (!object(value) || value.mode !== 'timeline' ||
      (identity.id !== undefined && value.id !== identity.id) ||
      (identity.projectId !== undefined && value.projectId !== identity.projectId) ||
      (identity.requestId !== undefined && value.requestId !== identity.requestId)) return null;
  // A format-6 upgrade keeps the original format-5 export receipts in history.
  if (!isSequenceTimelineFormat(timelineRecordFormatOf(db))) return null;
  const issue = format5RenderRecordLimit(value);
  if (!issue) return null;
  let input: unknown;
  try {
    input = identity.input ?? {projectId: value.projectId, requestId: value.requestId, expectedRevision: value.timelineRevision,
      purpose: value.purpose, ...timelineRenderDeliveryFields(value.snapshot)};
  } catch {return null;}
  if (isTimelineRenderRecord(value, input, {format: FORMAT5_TIMELINE_FORMAT}) ||
      !isTimelineRenderRecord(value, input, {format: FORMAT5_TIMELINE_FORMAT, retainedFormat5Render: true})) return null;
  const snapshot = value.snapshot as {assets: {id: string}[]};
  const ids = JSON.stringify(snapshot.assets.map(asset => asset.id));
  const owned = db.prepare('SELECT count(*) AS count FROM assets WHERE projectId=? AND id IN (SELECT value FROM json_each(?))')
    .get(value.projectId as string, ids)?.count;
  return owned === snapshot.assets.length ? issue : null;
}

/** Present a terminal task to read callers without publishing the rejected
 * snapshot, an output link, or an audio attempt as executable evidence. */
export function retainedFormat5RenderFailure(value: Row, issue: TimelineLimitIssue): Row {
  const {snapshot: _snapshot, renderAttemptId: _attempt, audioCheck: _check, ...record} = value;
  return {...record, status: 'failed', assetId: null, url: null,
    error: {code: 'TIMELINE_LIMIT', message: timelineLimitError(issue).message, retryable: false}};
}
