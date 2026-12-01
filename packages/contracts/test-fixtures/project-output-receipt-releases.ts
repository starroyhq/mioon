import {z} from 'zod';

// Frozen from v0.5.0 (975b30df). v0.5.1 (1d5a1398) added only the two optional receipt fields below.
const projectIdSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);

const PROJECT_OUTPUT_FOLDERS = Object.freeze({generated: '生成', exports: '导出', assets: '素材'});
const projectOutputOwnerSchema = z.object({
  kind: z.enum(['generation', 'image', 'frame', 'scene', 'export', 'previs', 'import']),
  id: projectIdSchema,
  requestId: z.string().min(1).max(200),
  inputHash: z.string().regex(/^[0-9a-f]{64}$/u),
}).strict();

/** Portable result facts. The private intent additionally binds filesystem
 * identity; a matching name or matching bytes alone never establish ownership. */
const projectOutputPublicationProofSchema = z.object({
  version: z.literal(1), publicationId: projectIdSchema, projectId: projectIdSchema, assetId: projectIdSchema,
  owner: projectOutputOwnerSchema, targetKind: z.enum(['generated', 'exports', 'assets']),
  relativePath: z.string().min(1).max(1024),
  sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  sizeBytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/webm', 'audio/wav', 'audio/mpeg', 'audio/mp4']),
}).strict().refine(value => {
  const parts = value.relativePath.split('/');
  return parts.length === 2 && parts[0] === PROJECT_OUTPUT_FOLDERS[value.targetKind] &&
    Boolean(parts[1]) && !parts[1]!.startsWith('.') && !/[\\\0]/u.test(value.relativePath) &&
    !parts.some(part => part === '.' || part === '..');
}, 'Use the fixed ordinary project output directory.');

const identitySchema = z.object({dev:z.string().min(1).max(40),ino:z.string().min(1).max(40),birthtimeNs:z.string().min(1).max(40)}).strict();
/** Private local bookkeeping, never a public operation input. */
export const receiptV050 = z.object({
  version:z.literal(1),proof:projectOutputPublicationProofSchema,
  stageRelativePath:z.string().min(1).max(4096),stageIdentity:identitySchema,rootIdentity:identitySchema,directoryIdentity:identitySchema,
  mode:z.enum(['link','copy']),phase:z.enum(['intent','copying','prepared','registered']),targetIdentity:identitySchema.nullable(),
  finalStats:z.object({mtimeNs:z.string().min(1).max(40),ctimeNs:z.string().min(1).max(40)}).strict().nullable().optional(),
  attempt:z.number().int().min(1).max(16),abandoned:z.array(z.string().min(1).max(1024)).max(16),
}).strict();

export const receiptV051 = receiptV050.extend({
  privateCopy:z.literal(true).optional(),
  failure:z.enum(['target-identity','candidate-identity','stage-identity']).optional(),
});
