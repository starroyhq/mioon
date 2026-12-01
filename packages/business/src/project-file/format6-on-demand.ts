import {createHash} from 'node:crypto';
import {AppError} from '../../../contracts/src/app-error.ts';
import {projectFormatUpgradeConfirmSchema, projectFormatUpgradeStatusSchema} from '../../../contracts/src/project-format-upgrade.ts';
import type {ProjectFormatUpgradeAction, ProjectFormatUpgradeConfirm, ProjectFormatUpgradePreview,
  ProjectFormatUpgradeStatus} from '../../../contracts/src/project-format-upgrade.ts';
import {sequenceEditEnvelopeOperationName, sequenceEditReceiptSchema} from '../../../contracts/src/sequence-edit.ts';
import type {SequenceEditReceipt} from '../../../contracts/src/sequence-edit.ts';
import {sequenceEditFailureMessage} from '../format5-sequence-preview-errors.ts';
import {assertHeldFormat5UpgradeSource, createHeldFormat5UpgradeBackup} from './connection.ts';
import {readProjectContentStamp, sameContentStamp} from './content-stamp.ts';
import {FORMAT5_HISTORY_SCHEMA_VERSION, FORMAT5_PROJECT_SCHEMA_VERSION, FORMAT6_PROJECT_SCHEMA_VERSION} from './schema/databases.ts';
import {upgradeProject5To6Inside} from './schema/format6-upgrade.ts';
import {isProjectStore, registerProjectTransactionObserver} from './store.ts';
import type {ProjectStore} from './store.ts';

type ActionRejection = Extract<ProjectFormatUpgradeStatus, {status: 'action-rejected'}>;
type UpgradeBase = Pick<ActionRejection, 'projectId' | 'requestId' | 'projectVersion'>;
type UpgradeRecord = {readonly digest: string; readonly operation: string | null};
type ValidatedSequenceReceipt = ReturnType<typeof sequenceEditReceiptSchema.parse>;
type RetainedStep = 'upgrade' | 'action-receipt' | 'action-rejection';

const metadataInvalid = (): AppError =>
  new AppError('PROJECT_INVALID', '无法读取项目的升级记录。', 422, {database: 'history', reason: 'metadata'});
const requestReused = (): AppError =>
  new AppError('SEQUENCE_EDIT_REQUEST_REUSED', '这个请求编号已用于其他操作，请重新发起操作。', 409);
const projectVersion = (store: ProjectStore): unknown => store.db.prepare('PRAGMA project.user_version').get()?.user_version;

/** Bind approval to the live project content without opening a second descriptor. */
export function previewFormat6OnDemand(store: ProjectStore): ProjectFormatUpgradePreview | null {
  if (!isProjectStore(store) || projectVersion(store) !== FORMAT5_PROJECT_SCHEMA_VERSION) return null;
  if (store.db.prepare('SELECT version FROM main.schema_version').get()?.version !== FORMAT5_HISTORY_SCHEMA_VERSION) throw metadataInvalid();
  return Object.freeze({projectId: store.projectId, ...readProjectContentStamp(store.db),
    projectVersion: FORMAT5_PROJECT_SCHEMA_VERSION, historyVersion: FORMAT5_HISTORY_SCHEMA_VERSION,
    targetProjectVersion: FORMAT6_PROJECT_SCHEMA_VERSION, targetHistoryVersion: FORMAT5_HISTORY_SCHEMA_VERSION});
}

/** Blob keys keep internal receipts separate from caller-controlled text IDs. */
const retainedKey = (step: RetainedStep, requestId: string): Buffer =>
  createHash('sha256').update(`mioon.project-format-upgrade.v1\n${step}\n${requestId}`).digest();

/** A published backup survives a rolled-back schema transaction. Give each
 * request a stable directory without changing the legacy backup manifest. */
function upgradeBackupId(projectId: string, requestId: string): string {
  const bytes = createHash('sha256').update('mioon.project-format-upgrade.backup.v1\n')
    .update(JSON.stringify([projectId, requestId])).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

function retainedStep(store: ProjectStore, step: RetainedStep, requestId: string): {digest: string; response: unknown} | undefined {
  const row = store.db.prepare('SELECT projectId,digest,response FROM main.project_mutation_requests WHERE requestId=?')
    .get(retainedKey(step, requestId));
  if (!row) return undefined;
  if (row.projectId !== store.projectId || typeof row.digest !== 'string' || typeof row.response !== 'string') throw metadataInvalid();
  return {digest: row.digest, response: JSON.parse(row.response)};
}

function retainStep(store: ProjectStore, step: RetainedStep, requestId: string, digest: string, response: unknown): void {
  store.db.prepare('INSERT INTO main.project_mutation_requests(requestId,projectId,digest,response) VALUES(?,?,?,?)')
    .run(retainedKey(step, requestId), store.projectId, digest, JSON.stringify(response));
}

function upgradeRecord(store: ProjectStore, requestId: string): UpgradeRecord | undefined {
  const row = retainedStep(store, 'upgrade', requestId);
  if (!row) return undefined;
  const record = row.response as {operation?: unknown} | null;
  const operation = record?.operation;
  if (operation !== null && typeof operation !== 'string') throw metadataInvalid();
  return {digest: row.digest, operation};
}

function checkActionReceipt(store: ProjectStore, requestId: string, value: unknown): ValidatedSequenceReceipt {
  const receipt = sequenceEditReceiptSchema.safeParse(value);
  if (!receipt.success || receipt.data.projectId !== store.projectId || receipt.data.requestId !== requestId) throw metadataInvalid();
  return receipt.data;
}

function nativeActionReceipt(store: ProjectStore, requestId: string): ValidatedSequenceReceipt | undefined {
  const row = store.db.prepare('SELECT response FROM main.editor_requests WHERE requestId=? AND projectId=?').get(requestId, store.projectId);
  if (!row) return undefined;
  if (typeof row.response !== 'string') throw metadataInvalid();
  return checkActionReceipt(store, requestId, JSON.parse(row.response));
}

function retainedActionReceipt(store: ProjectStore, requestId: string, record: UpgradeRecord): ValidatedSequenceReceipt | undefined {
  const row = retainedStep(store, 'action-receipt', requestId);
  if (!row) return undefined;
  const receipt = checkActionReceipt(store, requestId, row.response);
  if (row.digest !== record.digest || receipt.operation !== record.operation) throw metadataInvalid();
  return receipt;
}

function statusAfterUpgrade(store: ProjectStore, requestId: string, record: UpgradeRecord): ProjectFormatUpgradeStatus {
  const base: UpgradeBase = {projectId: store.projectId, requestId, projectVersion: FORMAT6_PROJECT_SCHEMA_VERSION};
  if (projectVersion(store) !== base.projectVersion) throw metadataInvalid();
  if (record.operation === null) return {...base, status: 'upgraded'};
  const rejected = retainedStep(store, 'action-rejection', requestId);
  if (rejected) {
    const result = projectFormatUpgradeStatusSchema.safeParse({...base, status: 'action-rejected', error: rejected.response});
    if (rejected.digest !== record.digest || !result.success) throw metadataInvalid();
    return result.data;
  }
  const receipt = retainedActionReceipt(store, requestId, record);
  if (!receipt) return {...base, status: 'action-not-applied'};
  if (receipt.status === 'applied') return {...base, status: 'applied', receipt};
  const code = receipt.code!;
  return {...base, status: 'action-rejected', error: {code,
    message: sequenceEditFailureMessage(code, receipt.failure?.reason) ?? '原操作没有完成，请重新读取项目后再试。',
    ...(receipt.failure ? {details: receipt.failure} : {})}};
}

export function readFormat6UpgradeStatus(store: ProjectStore, requestId: string): ProjectFormatUpgradeStatus {
  if (!isProjectStore(store)) throw new TypeError('Upgrade status requires the real kernel project store');
  const record = upgradeRecord(store, requestId);
  return record ? statusAfterUpgrade(store, requestId, record) : {projectId: store.projectId, requestId, status: 'unknown'};
}

function operationName(action: ProjectFormatUpgradeAction | undefined): string | null {
  if (!action) return null;
  return sequenceEditEnvelopeOperationName(action.kind === 'timeline-fps'
    ? {intents: [], formatIntent: {side: 'timeline', operation: action}}
    : {intents: [], speedIntent: {side: 'timeline', operation: action}});
}

function originalRejection(error: unknown): ActionRejection['error'] | undefined {
  if (!(error instanceof AppError)) return undefined;
  const details = error.details && typeof error.details === 'object' && !Array.isArray(error.details)
    ? error.details as Record<string, unknown> : undefined;
  if (details?.mutationOutcome === 'unknown' || error.status >= 500) return undefined;
  const retryable = (error as AppError & {retryable?: unknown}).retryable;
  return {code: error.code, message: error.message, ...(details ? {details} : {}),
    ...(typeof retryable === 'boolean' ? {retryable} : {})};
}

/** The current host owns the write lease throughout this synchronous sequence.
 * The format-6 marker and its receipt commit together. The original edit uses
 * its own transaction and receipt, so undo only affects that edit. Replays
 * always read retained state, including after interruption between these two commits. */
export function confirmFormat6OnDemand(store: ProjectStore, input: ProjectFormatUpgradeConfirm,
  run?: (action: ProjectFormatUpgradeAction, requestId: string) => SequenceEditReceipt | ValidatedSequenceReceipt,
  onProgress?: (phase: 'upgrading') => void): ProjectFormatUpgradeStatus {
  if (!isProjectStore(store) || store.db.isTransaction) throw new TypeError('Upgrade requires the real kernel project store outside a transaction');
  const parsed = projectFormatUpgradeConfirmSchema.safeParse(input);
  if (!parsed.success || parsed.data.projectId !== store.projectId) {
    throw new AppError('PROJECT_FORMAT_UPGRADE_REQUEST_INVALID', '这份升级确认与当前项目不符。', 400);
  }
  const {requestId, preview, action} = parsed.data;
  // Parsing reconstructs the strict input and nested operation in schema order.
  const digest = createHash('sha256').update('mioon.project-format-upgrade.v1\n').update(JSON.stringify(parsed.data)).digest('hex');
  const prior = upgradeRecord(store, requestId);
  if (prior) {
    if (prior.digest !== digest) throw requestReused();
    return statusAfterUpgrade(store, requestId, prior);
  }
  if (store.historyState === 'diverged') {
    throw new AppError('PROJECT_HISTORY_DIVERGED', '项目内容与本机记录不一致，请先确认处置。', 409, {projectId: store.projectId});
  }
  if (action && !run) throw new TypeError('The confirmed upgrade has no action runner');
  const ensurePreview = (): void => {
    const current = previewFormat6OnDemand(store);
    if (!current) throw new AppError('PROJECT_FORMAT_UPGRADE_CONFLICT', '项目已经更新，请重新发起原操作。', 409);
    if (!sameContentStamp(preview, current) || preview.historyVersion !== current.historyVersion ||
        preview.targetHistoryVersion !== current.targetHistoryVersion) {
      throw new AppError('PROJECT_FORMAT_UPGRADE_REQUIRED', '项目已更改，请重新确认升级项目格式。', 409, {formatUpgrade: current});
    }
  };
  ensurePreview();
  if (action && nativeActionReceipt(store, requestId)) throw requestReused();
  const operation = operationName(action);
  const backupId = createHeldFormat5UpgradeBackup(store.db, preview, {reportStorageFailures: true,
    requestBackupId: upgradeBackupId(store.projectId, requestId)});
  try { onProgress?.('upgrading'); }
  catch { /* Losing a progress listener does not change the confirmed operation. */ }
  store.tx(() => {
    assertHeldFormat5UpgradeSource(store.db);
    ensurePreview();
    upgradeProject5To6Inside(store.db, 'project');
    retainStep(store, 'upgrade', requestId, digest, {backupId, operation});
  });
  const record = {digest, operation};
  if (action && run) {
    // Keep the native receipt within the same transaction as the original
    // action. The bounded editor receipt window can later discard its copy.
    const stopObserving = registerProjectTransactionObserver(store.db, () => {
      const receipt = nativeActionReceipt(store, requestId);
      if (receipt?.operation === operation && !retainedActionReceipt(store, requestId, record)) {
        retainStep(store, 'action-receipt', requestId, digest, receipt);
      }
    });
    try { run(action, requestId); }
    catch (error) {
      const applied = retainedActionReceipt(store, requestId, record);
      if (applied?.status !== 'applied') {
        const rejection = originalRejection(error);
        if (!rejection) throw error;
        store.tx(() => retainStep(store, 'action-rejection', requestId, digest, rejection));
      }
    } finally {stopObserving();}
  }
  return statusAfterUpgrade(store, requestId, record);
}
