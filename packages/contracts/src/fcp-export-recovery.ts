import path from 'node:path';
import {z} from 'zod';

const identity = z.object({path: z.string().refine(path.isAbsolute), device: z.string(), inode: z.string(), stamp: z.string()}).strict();
const allocation = z.object({parent: identity, bundle: identity}).strict().refine(({parent, bundle}) =>
  path.dirname(bundle.path) === parent.path && path.extname(bundle.path) === '.fcpxmld');
const contentProof = z.object({stamp: z.string(), size: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u)}).strict();
export const fcpCleanupTaskIdSchema = z.string().uuid();
const copySourceProof = contentProof.extend({
  assetId: fcpCleanupTaskIdSchema, referenceRevision: z.number().int().nonnegative(),
});
const fileProof = contentProof.extend({file: z.string().regex(/^(?:Info\.fcpxml|missing\.md|manifest\.json|Media\/[^/\\:\x00]+)$/u),
  companion: contentProof.nullable(), source: copySourceProof.optional(),
}).refine(({file, source, size}) => !source || file.startsWith('Media/') && size <= source.size);

/** Application-private proof. The legacy allocation, publication and task shapes stay separate. */
export const fcpCleanupJournalSchema = z.object({version: z.literal(1), projectId: fcpCleanupTaskIdSchema, exportId: fcpCleanupTaskIdSchema,
  allocation, bundleCompanion: contentProof.nullable(), media: identity.nullable(), mediaCompanion: contentProof.nullable(),
  files: z.array(fileProof)}).strict().refine(({allocation, media, files}) =>
  (!media || media.path === path.join(allocation.bundle.path, 'Media')) &&
  files.every(({file}) => !file.startsWith('Media/') || media && !['.', '..'].includes(file.slice('Media/'.length))) &&
  new Set(files.map(({file}) => file)).size === files.length);
export type Allocation = z.infer<typeof allocation>;
export type FileIdentity = z.infer<typeof identity>;
export type FcpContentProof = z.infer<typeof contentProof>;
export type FcpCopySourceProof = z.infer<typeof copySourceProof>;
export type FcpFileProof = z.infer<typeof fileProof>;
export type FcpCleanupJournal = z.infer<typeof fcpCleanupJournalSchema>;
