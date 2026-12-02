import {z} from 'zod';

const bytes = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

export const exportDiskFailureDetailsSchema = z.object({
  phase: z.enum(['prepare', 'encoding', 'merging', 'publishing']),
  location: z.enum(['staging', 'output', 'shared']),
  usedBytes: bytes,
  availableBytes: bytes.nullable(),
  reserveBytes: bytes,
  requiredBytes: bytes,
}).strict();

export type ExportDiskFailureDetails = z.infer<typeof exportDiskFailureDetailsSchema>;

export const storedExportDiskFailureSchema = z.object({
  code: z.enum(['EXPORT_DISK_SPACE_INSUFFICIENT', 'EXPORT_DISK_SPACE_UNAVAILABLE']),
  message: z.string().min(1).max(600),
  retryable: z.literal(false),
}).strict();

export const disclosedExportDiskFailureSchema = storedExportDiskFailureSchema.extend({
  details: exportDiskFailureDetailsSchema,
});
