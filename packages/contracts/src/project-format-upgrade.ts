import {z} from 'zod';
import {projectIdSchema} from './project-file.ts';
import {isSequenceEditRequestId, sequenceEditReceiptSchema} from './sequence-edit.ts';
import {timelineFpsSchema} from './timeline-fps.ts';
import {clipSpeedOperationSchema, freezeFrameOperationSchema} from './timeline-speed.ts';

const revision = z.number().int().safe().nonnegative();
const version = revision.positive();

/** K5a kernels only knew the 3 -> 4 upgrade; format 5 adds 3/4 -> 5. The
 * source/target pair is explicit so a confirmed preview cannot be replayed
 * against a different destination format. */
export const projectFormatUpgradePreviewSchema = z.object({
  projectId: projectIdSchema,
  contentSequence: revision,
  contentToken: z.string().regex(/^[0-9a-f]{32}$/u),
  projectVersion: z.union([z.literal(3), z.literal(4), z.literal(5)]),
  historyVersion: version.nullable(),
  targetProjectVersion: z.union([z.literal(4), z.literal(5), z.literal(6)]),
  targetHistoryVersion: version,
}).strict().superRefine((value, context) => {
  const expectedHistory = value.targetProjectVersion === 4 ? 12 : 13;
  if (value.targetHistoryVersion !== expectedHistory) {
    context.addIssue({code: z.ZodIssueCode.custom, message: 'Target project and history versions must pair', path: ['targetHistoryVersion']});
  }
  if (value.projectVersion >= value.targetProjectVersion) {
    context.addIssue({code: z.ZodIssueCode.custom, message: 'An upgrade must advance the project format', path: ['targetProjectVersion']});
  }
  if (value.projectVersion === 5 && value.historyVersion !== null && value.historyVersion !== expectedHistory ||
      value.projectVersion !== 5 && value.historyVersion !== null && value.historyVersion >= expectedHistory) {
    context.addIssue({code: z.ZodIssueCode.custom, message: 'An upgrade must advance the history format', path: ['historyVersion']});
  }
});
export type ProjectFormatUpgradePreview = z.infer<typeof projectFormatUpgradePreviewSchema>;
export function projectFormatUpgradeFromError(error: unknown): ProjectFormatUpgradePreview | null {
  if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'PROJECT_FORMAT_UPGRADE_REQUIRED' || !('details' in error)) return null;
  const details = error.details;
  const result = projectFormatUpgradePreviewSchema.safeParse(details && typeof details === 'object' && 'formatUpgrade' in details ? details.formatUpgrade : details);
  return result.success ? result.data : null;
}
export const projectFormatUpgradeInputSchema = z.object({preview: projectFormatUpgradePreviewSchema}).strict();
export const projectFormatUpgradeResultSchema = z.object({projectId: projectIdSchema}).strict();

const upgradeRequestId = z.string().refine(isSequenceEditRequestId, 'Invalid request id');
export const projectFormatUpgradeActionSchema = z.discriminatedUnion('kind', [
  clipSpeedOperationSchema, freezeFrameOperationSchema,
  z.object({kind: z.literal('timeline-fps'), fps: timelineFpsSchema}).strict(),
]);
export type ProjectFormatUpgradeAction = z.infer<typeof projectFormatUpgradeActionSchema>;

export const projectFormatUpgradeStatusInputSchema = z.object({projectId: projectIdSchema, requestId: upgradeRequestId}).strict();
export const projectFormatUpgradeConfirmSchema = projectFormatUpgradeStatusInputSchema.extend({
  preview: projectFormatUpgradePreviewSchema,
  action: projectFormatUpgradeActionSchema.optional(),
}).strict().superRefine((value, context) => {
  if (value.projectId !== value.preview.projectId || value.preview.projectVersion !== 5 || value.preview.targetProjectVersion !== 6) {
    context.addIssue({code: z.ZodIssueCode.custom, message: 'Expected a matching open-project upgrade preview', path: ['preview']});
  }
});
export type ProjectFormatUpgradeConfirm = z.infer<typeof projectFormatUpgradeConfirmSchema>;

const upgradeStatusFields = projectFormatUpgradeStatusInputSchema.shape;
const upgraded = {...upgradeStatusFields, projectVersion: z.literal(6)};
export const projectFormatUpgradeStatusSchema = z.discriminatedUnion('status', [
  z.object({...upgradeStatusFields, status: z.literal('unknown')}).strict(),
  z.object({...upgraded, status: z.literal('upgraded')}).strict(),
  z.object({...upgraded, status: z.literal('applied'), receipt: sequenceEditReceiptSchema}).strict(),
  z.object({...upgraded, status: z.literal('action-rejected'), error: z.object({
    code: z.string().min(1).max(200),
    message: z.string().min(1).max(2000),
    details: z.record(z.unknown()).optional(),
    retryable: z.boolean().optional(),
  }).strict()}).strict(),
  z.object({...upgraded, status: z.literal('action-not-applied')}).strict(),
]).superRefine((value, context) => {
  if (value.status === 'applied' && (value.receipt.status !== 'applied'
    || value.receipt.projectId !== value.projectId || value.receipt.requestId !== value.requestId)) {
    context.addIssue({code: z.ZodIssueCode.custom, message: 'Expected the original action receipt', path: ['receipt']});
  }
});
export type ProjectFormatUpgradeStatus = z.infer<typeof projectFormatUpgradeStatusSchema>;

export const projectFormatUpgradeFailureDetailsSchema = z.discriminatedUnion('reason', [
  z.object({reason: z.literal('BACKUP_NO_SPACE'), requiredBytes: revision, availableBytes: revision}).strict(),
  z.object({reason: z.literal('BACKUP_NOT_WRITABLE')}).strict(),
  z.object({reason: z.literal('PROJECT_IN_USE')}).strict(),
]);
export const projectFormatUpgradeProgressSchema = projectFormatUpgradeStatusInputSchema.extend({
  phase: z.literal('upgrading'),
}).strict();
export type ProjectFormatUpgradeProgress = z.infer<typeof projectFormatUpgradeProgressSchema>;

/** A bounded summary of the portable project. Local history and media paths do not cross this boundary. */
export const PROJECT_FORMAT_READ_ONLY_LIMITS = Object.freeze({items: 500, text: 256, bytes: 3 * 1024 * 1024});
const text = z.string().max(PROJECT_FORMAT_READ_ONLY_LIMITS.text);
const count = PROJECT_FORMAT_READ_ONLY_LIMITS.items;
export const projectFormatReadOnlyViewSchema = z.object({
  projectId: projectIdSchema,
  name: text,
  description: z.string().max(2000),
  projectVersion: z.union([z.literal(3), z.literal(4), z.literal(5)]),
  shots: z.array(z.object({id: projectIdSchema, title: text, orderIndex: revision, duration: z.number().nonnegative(), versionCount: revision}).strict()).max(count),
  nodes: z.array(z.object({id: projectIdSchema, label: text, type: z.enum(['text', 'image', 'video', 'audio', 'previs'])}).strict()).max(count),
  timeline: z.object({
    width: version, height: version, fps: z.number().positive(), durationFrames: revision,
    tracks: z.array(z.object({id: projectIdSchema, name: text, kind: z.enum(['video', 'audio', 'subtitle'])}).strict()).max(count),
    clips: z.array(z.object({id: projectIdSchema, name: text, trackId: projectIdSchema, startFrame: revision, durationFrames: revision}).strict()).max(count),
  }).strict().nullable(),
  truncated: z.boolean(),
}).strict();
export type ProjectFormatReadOnlyView = z.infer<typeof projectFormatReadOnlyViewSchema>;
