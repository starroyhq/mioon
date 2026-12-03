import {readTimelineLimitIssue, type TimelineLimitIssue} from '../../../packages/contracts/src/timeline-limits.ts';
import {message} from '../../../packages/i18n/src/index.ts';

const messages = {
  durationFrames: 'export.limit.durationFrames', clips: 'export.limit.clips', assets: 'export.limit.assets',
  subtitleCues: 'export.limit.subtitleCues', timelineBytes: 'export.limit.timelineBytes',
  snapshotBytes: 'export.limit.snapshotBytes', recordBytes: 'export.limit.recordBytes',
} as const satisfies Record<TimelineLimitIssue['limit'], string>;

export function timelineRenderLimitMessage(error: unknown) {
  const failure = error as {code?: unknown; details?: unknown} | null;
  if (failure?.code !== 'TIMELINE_LIMIT') return undefined;
  const issue = readTimelineLimitIssue(failure.details);
  return issue ? message(messages[issue.limit], {actual: issue.actual, maximum: issue.maximum}) : undefined;
}
