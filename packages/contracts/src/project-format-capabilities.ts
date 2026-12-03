/** The minimum project format that can store each capability. The file reader
 * remains responsible for admitting the project format itself. */
export const PROJECT_FORMAT_CAPABILITIES = Object.freeze({
  'timeline.render.extendedLimits': 6,
  'export.resolution.2160': 6,
  'clip.speed': 6,
  'timeline.fps.change': 6,
} as const);

export type ProjectFormatCapability = keyof typeof PROJECT_FORMAT_CAPABILITIES;

export function supportsProjectFormatCapability(format: unknown, capability: ProjectFormatCapability): boolean {
  return typeof format === 'number' && Number.isSafeInteger(format) && format >= PROJECT_FORMAT_CAPABILITIES[capability];
}
