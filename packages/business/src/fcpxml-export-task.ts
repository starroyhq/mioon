import type {DatabaseSync} from 'node:sqlite';
import {AppError} from '../../contracts/src/app-error.ts';
import {fcpExportGetOutputSchema} from '../../contracts/src/fcp-export.ts';
import type {FcpExportGetOutput} from '../../contracts/src/fcp-export.ts';
import {isProjectId} from '../../contracts/src/project-file.ts';
import {FCPXML_EXPORT_TASK_KIND, fcpxmlExportTaskSchema} from '../../contracts/src/project-registry.ts';
import type {FcpExportTask} from '../../contracts/src/project-registry.ts';

type Row = Record<string, unknown>;
type MarkedTask = Row & ({mode: typeof FCPXML_EXPORT_TASK_KIND} | {kind: typeof FCPXML_EXPORT_TASK_KIND});
const object = (value: unknown): value is Row => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The legacy render worker filters these rows before reading their bodies. */
export const FCPXML_EXPORT_TASK_SQL = `CASE WHEN json_valid(data) THEN
  json_extract(data,'$.mode') IS '${FCPXML_EXPORT_TASK_KIND}' OR json_extract(data,'$.kind') IS '${FCPXML_EXPORT_TASK_KIND}' ELSE 0 END`;

const FCPXML_SCAN_BYTES = 4 * 1024 * 1024;
const boundedJson = `length(CAST(data AS BLOB)) <= ${FCPXML_SCAN_BYTES} AND json_valid(data)`;
const markedForScan = `(${FCPXML_EXPORT_TASK_SQL}) OR CASE WHEN ${boundedJson} THEN EXISTS (
  SELECT 1 FROM json_each(data) WHERE key IN ('mode','kind') AND value IS '${FCPXML_EXPORT_TASK_KIND}'
) ELSE 0 END`;

/** Check the original JSON before SQLite's first-key and JS's last-key
 * lookups can disagree. Only a validated record can settle the scan. */
export const FCPXML_EXPORT_SCAN_STATE_SQL = `CASE WHEN ${markedForScan} THEN CASE WHEN ${boundedJson} THEN CASE WHEN
  NOT EXISTS (SELECT 1 FROM json_tree(data) GROUP BY parent,key HAVING count(*)>1)
  THEN mioon_fcp_export_scan_state(id,projectId,data) ELSE 'unverified' END ELSE 'unverified' END END`;

/** Recognize either discriminator so a damaged record cannot fall through to
 * generic rendering or disclose its private publication fields. */
export function isFcpExportTaskRecord(value: unknown): value is MarkedTask {
  return object(value) && (value.mode === FCPXML_EXPORT_TASK_KIND || value.kind === FCPXML_EXPORT_TASK_KIND);
}

/** Task Center needs the task identity and progress. The dedicated FCP RPC
 * reads terminal details after verifying the publication and source owner. */
export function discloseFcpExportTask(value: unknown, identity?: {id: string; projectId?: string}): FcpExportTask | null {
  if (!isFcpExportTaskRecord(value)) return null;
  const {id, projectId, requestId, title, status, progress, revision, createdAt, updatedAt, kind, mode} = value;
  const parsed = fcpxmlExportTaskSchema.safeParse({id, projectId, requestId, title, status, progress, revision, createdAt, updatedAt, kind, mode});
  if (!parsed.success || identity && (id !== identity.id || identity.projectId !== undefined && projectId !== identity.projectId)) {
    throw new AppError('EXPORT_FAILED', '无法读取 Final Cut Pro 导出任务。', 409);
  }
  return parsed.data;
}

export type FcpExportTaskRecord = FcpExportTask & Pick<FcpExportGetOutput, 'result' | 'error'> & {cleanupPending?: true};

export function readFcpExportTaskRecord(value: unknown, identity: {id: string; projectId: string}): FcpExportTaskRecord | null {
  if (!object(value)) return null;
  const task = discloseFcpExportTask(value, identity);
  if (!task) return null;
  const {result, error, cleanupPending} = value;
  const output = fcpExportGetOutputSchema.safeParse({status: task.status, progress: task.progress,
    ...(task.status === 'done' ? {result} : task.status === 'failed' ? {error} : {})});
  if (!output.success || task.status === 'done' && !output.data.result || task.status === 'failed' && !output.data.error) {
    throw new AppError('EXPORT_FAILED', '无法读取 Final Cut Pro 导出任务。', 409);
  }
  return {...task, ...output.data, ...(cleanupPending === true && {cleanupPending: true as const})};
}

export function isInvalidFcpExportRecord(error: unknown): boolean {
  return error instanceof SyntaxError || error instanceof AppError && error.code === 'EXPORT_FAILED';
}

const scanChecks = new WeakSet<DatabaseSync>();
export function installFcpExportScanCheck(db: DatabaseSync): void {
  if (scanChecks.has(db)) return;
  db.function('mioon_fcp_export_scan_state', {deterministic: true, directOnly: true}, (id, projectId, raw) => {
    if (!isProjectId(id) || !isProjectId(projectId) || typeof raw !== 'string') return 'unverified';
    try {
      const value: unknown = JSON.parse(raw);
      if (!object(value) || Object.hasOwn(value, 'cleanupPending') && value.cleanupPending !== true) return 'unverified';
      const task = readFcpExportTaskRecord(value, {id, projectId});
      if (!task) return 'unverified';
      // A failed export's remaining cleanup only touches the destination volume.
      if (task.cleanupPending && task.status !== 'failed') return 'unverified';
      return task.status === 'running' ? 'running' : 'settled';
    } catch (error) {
      if (!isInvalidFcpExportRecord(error)) throw error;
      return 'unverified';
    }
  });
  scanChecks.add(db);
}
