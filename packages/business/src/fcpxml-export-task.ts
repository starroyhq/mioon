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

/** Filter candidates in SQLite, then reuse the dedicated reader's complete
 * validation before excluding them from a pending or dependency scan. */
export const FCPXML_EXPORT_DONE_SQL = `CASE WHEN length(CAST(data AS BLOB)) <= 4194304 AND json_valid(data) THEN CASE WHEN
  json_extract(data,'$.status') IS 'done'
  AND json_extract(data,'$.mode') IS '${FCPXML_EXPORT_TASK_KIND}'
  AND json_extract(data,'$.kind') IS '${FCPXML_EXPORT_TASK_KIND}'
  AND NOT EXISTS (
    SELECT 1 FROM json_each(data) WHERE key IN ('id','projectId','status','mode','kind','revision')
    GROUP BY key HAVING count(*)>1
  ) THEN mioon_fcp_export_done(id,projectId,data) ELSE 0 END ELSE 0 END`;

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

const completionChecks = new WeakSet<DatabaseSync>();
export function installFcpExportDoneCheck(db: DatabaseSync): void {
  if (completionChecks.has(db)) return;
  db.function('mioon_fcp_export_done', {deterministic: true, directOnly: true}, (id, projectId, raw) => {
    if (!isProjectId(id) || !isProjectId(projectId) || typeof raw !== 'string') return 0;
    try {
      return readFcpExportTaskRecord(JSON.parse(raw), {id, projectId})?.status === 'done' ? 1 : 0;
    } catch (error) {
      if (!isInvalidFcpExportRecord(error)) throw error;
      return 0;
    }
  });
  completionChecks.add(db);
}
