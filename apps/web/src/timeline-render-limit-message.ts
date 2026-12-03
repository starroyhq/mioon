import {formatRenderLimitDuration,readTimelineLimitIssue} from '../../../packages/contracts/src/timeline-limits.ts';
import {message} from '../../../packages/i18n/src/index.ts';

const messages = {
  clips: 'export.limit.clips', assets: 'export.limit.assets', subtitleCues: 'export.limit.subtitleCues',
  outputEdge: 'export.limit.outputEdge', outputShortEdge: 'export.limit.outputShortEdge', bitrateKbps: 'export.limit.bitrateKbps',
} as const;

export function timelineRenderLimitMessage(error: unknown) {
  const failure = error as {code?: unknown; details?: unknown} | null;
  if (failure?.code !== 'TIMELINE_LIMIT') return undefined;
  const issue = readTimelineLimitIssue(failure.details);
  if (!issue) return undefined;
  const {limit,actual,maximum} = issue;
  if (limit === 'durationFrames') return message('export.limit.duration', {duration:formatRenderLimitDuration(actual)});
  if (Object.hasOwn(messages, limit)) return message(messages[limit as keyof typeof messages], {actual,maximum});
  return message('export.limit.content');
}
