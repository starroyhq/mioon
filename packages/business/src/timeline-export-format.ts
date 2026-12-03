import type {DatabaseSync} from 'node:sqlite';
import {AppError} from '../../contracts/src/app-error.ts';
import {LEGACY_TIMELINE_DELIVERY_LIMITS,timelineDeliveryGeometry,type TimelineOutputResolution} from '../../contracts/src/timeline-output-geometry.ts';
import {timelineStorageFormat,timelineStorageSchema} from './project-file/timeline-storage.ts';

export const EXPORT_2160_CAPABILITY = 'export.resolution.2160';

/** The first project format whose readers understand 4K export records. */
export function projectSupports4kExport(db: DatabaseSync): boolean {
  return timelineStorageFormat(db,timelineStorageSchema(db)) >= 6;
}

type Limit = keyof typeof LEGACY_TIMELINE_DELIVERY_LIMITS;
export type LegacyTimelineOutputIssue = {limit:Limit;actual:number;maximum:number};
type Geometry = {width?:unknown;height?:unknown};
type DeliverySettings = {resolution?:TimelineOutputResolution;rateControl?:{mode?:unknown;targetKbps?:unknown}};
type EffectiveDelivery = Geometry & Pick<DeliverySettings,'rateControl'>;
const finiteDimension = (value: unknown): number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0;
const over = (limit: Limit, actual: number): LegacyTimelineOutputIssue|null => {
  const maximum = LEGACY_TIMELINE_DELIVERY_LIMITS[limit];
  return actual > maximum ? {limit,actual,maximum} : null;
};

/** For an early check, project the chosen size from the native ratio. The
 * write gate calls this again on the exact frozen delivery. */
export function legacyTimelineOutputIssue(timeline: Geometry, settings?: unknown, effective?: unknown): LegacyTimelineOutputIssue|null {
  const requested = settings as DeliverySettings|undefined, saved = effective as EffectiveDelivery|undefined;
  const resolution = requested?.resolution ?? 'native';
  const output = saved ?? timelineDeliveryGeometry({...timeline,fps:30},resolution) ?? timeline;
  const width = finiteDimension(output.width), height = finiteDimension(output.height);
  const bitrates = [requested?.rateControl,saved?.rateControl].map(rate => rate?.mode === 'bitrate' ? finiteDimension(rate.targetKbps) : 0);
  return over('outputEdge',Math.max(width,height)) ??
    // Square 4K has a 2160px long edge, which fits the older ultrawide long edge.
    over('outputShortEdge',Math.max(Math.min(width,height),resolution==='short_2160'?2160:0)) ??
    over('bitrateKbps',Math.max(...bitrates));
}

const units = {outputEdge:'最长边',outputShortEdge:'短边',bitrateKbps:'码率'} as const;
export function assertProjectTimelineOutputLimits(db: DatabaseSync,timeline: Geometry,settings?: unknown,effective?: unknown): void {
  if (projectSupports4kExport(db)) return;
  const issue=legacyTimelineOutputIssue(timeline,settings,effective);
  if (!issue) return;
  const unit=issue.limit==='bitrateKbps'?'kbps':'像素';
  throw new AppError('TIMELINE_LIMIT', `导出${units[issue.limit]}为 ${issue.actual} ${unit}，超过 ${issue.maximum} ${unit}的上限。`,409,
    {...issue,allowed:issue.maximum,requiredCapability:EXPORT_2160_CAPABILITY});
}
