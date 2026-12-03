import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {ensurePrivateDirectory, readPrivateFile, writePrivateFileAtomic} from '../../contracts/src/private-storage.ts';
import {exportDiskFailureDetailsSchema, storedExportDiskFailureSchema} from '../../contracts/src/timeline-export-disk-error.ts';
import type {ExportDiskFailureDetails} from '../../contracts/src/timeline-export-disk-error.ts';
import type {ProjectStore} from './project-file/store.ts';
import {verifyProjectOutputStore} from './project-output-owner.ts';

const directoryName = 'export-disk-failures';
const maxBytes = 2048;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const sha256 = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function scope(store: ProjectStore, row: Record<string, unknown>) {
  const {id} = row;
  const error = storedExportDiskFailureSchema.safeParse(row.error);
  if (typeof id !== 'string' || !uuid.test(id) || row.projectId !== store.projectId ||
      row.mode !== 'timeline' || row.status !== 'failed' || row.assetId !== null || row.url !== null ||
      typeof row.requestId !== 'string' || typeof row.createdAt !== 'string' || typeof row.updatedAt !== 'string' ||
      !error.success) return;
  const binding = sha256([row.projectId, id, row.requestId, row.purpose, row.timelineRevision, row.createdAt,
    row.updatedAt, row.renderAttemptId ?? null, error.data]);
  return {binding, file: join(store.localDir, directoryName, id + '.json')};
}

/** The task and the app-local diagnostic have independent lifetimes. A
 * missing receipt or an I/O error can only remove the supplementary details. */
export function writeExportDiskFailureDetails(store: ProjectStore, row: Record<string, unknown>, details: ExportDiskFailureDetails): boolean {
  try {
    const target = scope(store, row), validated = exportDiskFailureDetailsSchema.safeParse(details);
    if (!target || !validated.success) return false;
    verifyProjectOutputStore(store);
    const value = {version: 1, binding: target.binding, details: validated.data, checksum: sha256([target.binding, validated.data])};
    ensurePrivateDirectory(join(store.localDir, directoryName), {create: true});
    writePrivateFileAtomic(target.file, JSON.stringify(value), {root: store.localDir, maxBytes});
    return true;
  } catch {
    return false;
  }
}

export function readExportDiskFailureDetails(store: ProjectStore, row: Record<string, unknown>): ExportDiskFailureDetails | undefined {
  try {
    const target = scope(store, row);
    if (!target) return;
    verifyProjectOutputStore(store);
    const raw = readPrivateFile(target.file, {root: store.localDir, maxBytes, encoding: 'utf8', allowMissing: true});
    if (typeof raw !== 'string') return;
    const value: unknown = JSON.parse(raw);
    if (!object(value) || Object.keys(value).length !== 4 || value.version !== 1 || value.binding !== target.binding) return;
    const details = exportDiskFailureDetailsSchema.safeParse(value.details);
    if (details.success && value.checksum === sha256([target.binding, details.data])) return details.data;
  } catch {
    // The persisted task remains readable when local diagnostics are lost.
  }
}
