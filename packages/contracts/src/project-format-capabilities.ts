import {FORMAT5_RENDER_LIMITS} from './timeline-limits.ts';

/** The minimum project format that can store each capability. The file reader
 * remains responsible for admitting the project format itself. */
export const PROJECT_FORMAT_CAPABILITIES = Object.freeze({
  'timeline.render.extendedLimits': Object.freeze({minimumFormat: 6, format5Limits: FORMAT5_RENDER_LIMITS}),
  'export.resolution.2160': Object.freeze({minimumFormat: 6}),
  'clip.speed': Object.freeze({minimumFormat: 6}),
  'timeline.fps.change': Object.freeze({minimumFormat: 6}),
} as const);

export type ProjectFormatCapability = keyof typeof PROJECT_FORMAT_CAPABILITIES;

export function supportsProjectFormatCapability(format: unknown, capability: ProjectFormatCapability): boolean {
  return typeof format === 'number' && Number.isSafeInteger(format) && format >= PROJECT_FORMAT_CAPABILITIES[capability].minimumFormat;
}
