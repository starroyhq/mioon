import {readBoundedProjectAsset} from './asset-reference-record.ts';
import {createHash, randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {accessSync, constants, lstatSync, openSync, fstatSync, closeSync, fsyncSync, realpathSync, mkdirSync, unlinkSync, linkSync, renameSync, statfsSync} from 'node:fs';
import type {BigIntStats} from 'node:fs';
import {open, link} from 'node:fs/promises';
import type {FileHandle} from 'node:fs/promises';
import path from 'node:path';
import {AppError} from '../../contracts/src/app-error.ts';
import {createPrivateTemporaryDirectory,ensurePrivateDirectory,validateManagedDirectory,validateManagedFile,readPrivateFile,writePrivateFileAtomic,getWindowsManagedFileIO,PrivateStorageError} from '../../contracts/src/private-storage.ts';
import type {MediaReference} from '../../contracts/src/media-reference.ts';
import {PROJECT_OUTPUT_FOLDERS, projectOutputCompanionSchema, projectOutputOwnerSchema, projectOutputPublicationProofSchema, projectOutputPublicationReceiptSchema as receiptSchema, legacyProjectOutputPublicationReceiptSchema as legacyReceiptSchema, projectOutputRecoverySidecarSchema as recoverySidecarSchema, projectOutputPublicationIndexSchema as indexSchema} from '../../contracts/src/project-output-publication.ts';
import type {ProjectOutputOwner, ProjectOutputPublicationProof, ProjectOutputPublicationReceipt as Receipt, ProjectOutputPublicationIndex} from '../../contracts/src/project-output-publication.ts';
import {projectIdSchema as uuid} from '../../contracts/src/project-file.ts';
import {projectVideoExportBasename} from '../../contracts/src/timeline-delivery.ts';
import {isProjectStore} from './project-file/store.ts';
import type {ProjectStore} from './project-file/store.ts';
import {isProjectFileHeld} from './project-file/held-files.ts';
import {isAppLibraryHeld} from './app-db/connection.ts';
import {referenceForPublishedMedia} from './project-media-storage.ts';
import {NODE_MEDIA_FILE_SYSTEM} from './media-reference/file-system.ts';
import {hashSamples, isNotDownloaded, mediaMtimeMs, readHeader} from './media-reference/fingerprint.ts';
import {detectMediaType} from './media-reference/media-type.ts';
import {outputNeedsPrivateCopy} from './project-output-volume.ts';
import {assertProjectOutputStore, outputFileIdentity, sameOutputIdentity,isProjectOutputAdmissionFailure} from './project-output-owner.ts';
import type {OutputFileIdentity} from './project-output-owner.ts';
import {isPublishedProjectOutput} from './project-output-proof.ts';
import {canRemoveAppleDouble, captureAppleDouble, hasAppleDouble} from './apple-double.ts';
import type {AppleDoubleProof} from './apple-double.ts';

export type {ProjectOutputOwner, ProjectOutputPublicationProof};
export {isPublishedProjectOutput} from './project-output-proof.ts';
export type {PublishedProjectOutputExpectation} from './project-output-proof.ts';
export interface ProjectOutputOptions {
  readonly signal?: AbortSignal;
  readonly beforeEffect?: () => void;
  /** Optional worker fence for steady-state byte I/O. Boundaries always use beforeEffect. */
  readonly beforeChunk?: () => void;
  /** Trusted export guard. Receives the exact remaining private copy bytes. */
  readonly beforeCopyBytes?: (remaining: number, written: number) => void;
  /** The video worker is resuming a sealed result after an explicit job.reconcile. */
  readonly retryGenerationNames?: boolean;
}
type CheckOutput = (phase?: 'chunk') => void;
export interface ProjectOutputInput {
  readonly owner: ProjectOutputOwner; readonly assetId: string; readonly publicationId?: string;
  readonly targetKind: 'generated' | 'exports' | 'assets'; readonly stageFile: string;
  readonly mimeType: string; readonly sha256: string; readonly sizeBytes: number; readonly displayName?: string;
}
export interface PublishedProjectOutput {
  readonly reference: MediaReference; readonly referenceRevision: 1; readonly sha256: string;
  readonly sizeBytes: number; readonly relativePath: string; readonly publication: ProjectOutputPublicationProof;
}
type RegisterExport = (output: PublishedProjectOutput) => void;
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const extensions: Readonly<Record<string, string>> = {'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm', 'audio/wav': 'wav', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a'};
const inFlight = new WeakMap<ProjectStore, Map<string, Promise<PublishedProjectOutput>>>();
const ordinaryOutputMode = 0o666;
const privateOutputDirectory = '.mioon-export-staging';
export interface ProjectOutputPublicationTestHooks {
  readonly forceCopy?: boolean;
  readonly copyChunkBytes?: number;
  readonly fault?: (point: 'after_ordinary_choice' | 'after_intent' | 'after_target_create' | 'after_target_identity' | 'after_copy_chunk' | 'after_final' | 'after_visible_create' | 'after_install' | 'after_registered',
    proof: ProjectOutputPublicationProof, workingFile?: string) => void;
}
const testHooks = new WeakMap<ProjectStore, ProjectOutputPublicationTestHooks>();
const ownerFailures=new WeakSet<object>();
/** In-process fault injection only; never selected by an operation or env. */
export function setProjectOutputPublicationTestHooks(store: ProjectStore, hooks: ProjectOutputPublicationTestHooks): () => void {
  if (!isProjectStore(store)) throw new TypeError('An exact test project owner is required');
  if (hooks.copyChunkBytes !== undefined && (!Number.isSafeInteger(hooks.copyChunkBytes) || hooks.copyChunkBytes < 1))
    throw new RangeError('Invalid publication test chunk size');
  testHooks.set(store, hooks); return () => {if (testHooks.get(store) === hooks) testHooks.delete(store);};
}
function invalid(): never {throw new AppError('INVALID_MEDIA', '本地产物或发布回执无法验证', 409);}
type RecoveryFailure = NonNullable<Receipt['failure']>;
class UnrecoverableProjectOutput extends AppError {
  constructor(failure: RecoveryFailure | 'attempt-limit' | 'sidecar-unavailable' | 'companion-conflict', exportOutput = false) {
    const messages = {
      'stage-identity': '无法核对原任务的完整暂存文件。已有文件已保留，此任务无法恢复。',
      'target-identity': '原任务留下的文件身份不符，已保留文件并停止发布。',
      'candidate-identity': '原任务留下的文件身份不符，已保留文件并停止发布。',
      'attempt-limit': exportOutput ? '多次尝试保存时文件名都被占用。' : '多次尝试保存时文件名都被占用，已保留原任务的暂存文件。',
      'sidecar-unavailable': '无法安全写入发布恢复记录，已保留现有文件。',
      'companion-conflict': '保存位置已有同名文件的附加信息，已保留现有文件。',
    };
    const code = failure === 'companion-conflict' ? 'OUTPUT_COMPANION_CONFLICT'
      : failure === 'attempt-limit' && exportOutput ? 'EXPORT_OUTPUT_NAME_EXHAUSTED' : 'INVALID_MEDIA';
    super(code, messages[failure], 409, {publicationFailure: failure});
  }
}
export const isUnrecoverableProjectOutput = (error: unknown): error is AppError => error instanceof UnrecoverableProjectOutput;
export const isProjectOutputCompanionConflict = (error: unknown): error is AppError =>
  isUnrecoverableProjectOutput(error) && error.code === 'OUTPUT_COMPANION_CONFLICT';
function assertRecoverableReceipt(receipt: Receipt): void {
  if (receipt.failure) throw new UnrecoverableProjectOutput(receipt.failure);
}
function failRecovery(store: ProjectStore, receipt: Receipt, failure: RecoveryFailure, options: ProjectOutputOptions): never {
  writeReceipt(store, {...receipt, failure}, options);
  throw new UnrecoverableProjectOutput(failure);
}
function conflict(): never {throw new AppError('IDEMPOTENCY_CONFLICT', '产物发布身份与原请求不一致', 409);}
type VerificationPoint = 'stage-hash' | 'stage-sync' | 'copy-source' | 'copy-target' | 'final-hash' |
  'final-sync' | 'reference' | 'read-published' | 'registration' | 'registered-cleanup' | 'restore-receipt';
type MismatchField = 'identity' | 'size' | 'mtime' | 'ctime' | 'hash';
class BytesMismatch extends AppError {
  readonly field: MismatchField;
  constructor(point: VerificationPoint, field: MismatchField) {
    super('INVALID_MEDIA', `本地产物的字节或身份已改变（${point}/${field}）`, 409, {point, field});
    this.field = field;
    console.warn('Project output verification failed', {point, field});
  }
}
class CtimeChanged extends Error {
  readonly point: VerificationPoint;
  constructor(point: VerificationPoint) {super('Output ctime changed during verification'); this.point = point;}
}
const maxVerificationRetries = 2;
const defaultChunkBytes = 64 * 1024;
const exportChunkBytes = 1024 * 1024;
function bytePassChunkSize(options: ProjectOutputOptions, sizeBytes: number): number {
  // Keep both fences around each actual I/O. Larger transfers amortize the
  // same identity and path checks on large exports with a worker chunk fence.
  return options.beforeChunk && sizeBytes > exportChunkBytes ? exportChunkBytes : defaultChunkBytes;
}
function fence(store: ProjectStore, options: ProjectOutputOptions, phase?: 'chunk'): void {
  const check = phase === 'chunk' ? options.beforeChunk ?? options.beforeEffect : options.beforeEffect;
  options.signal?.throwIfAborted();try{check?.();}catch(error){if(record(error))ownerFailures.add(error);throw error;}assertProjectOutputStore(store);
}
function normalizeOutputIo(error:unknown):never{
  if(record(error)&&!ownerFailures.has(error)&&!isProjectOutputAdmissionFailure(error)&&typeof error.code==='string'&&typeof error.path==='string'){
    const unavailable=new AppError('INVALID_MEDIA','本地产物的位置或文件已不可用',409);Object.defineProperty(unavailable,'cause',{value:error});throw unavailable;
  }
  throw error;
}
function sameOwner(a: ProjectOutputOwner, b: ProjectOutputOwner): boolean {
  return a.kind === b.kind && a.id === b.id && a.requestId === b.requestId && a.inputHash === b.inputHash;
}
function keyFor(owner: ProjectOutputOwner, assetId: string): string {
  return createHash('sha256').update(JSON.stringify([owner.kind, owner.id, owner.requestId, owner.inputHash, assetId])).digest('hex');
}
function ordinaryChoicePath(store: ProjectStore, receipt: Pick<Receipt, 'proof' | 'rootIdentity'>): string {
  const {proof, rootIdentity: {dev, ino, birthtimeNs}} = receipt;
  const key = createHash('sha256').update(JSON.stringify([proof.projectId, proof.publicationId,
    keyFor(proof.owner, proof.assetId), dev, ino, birthtimeNs])).digest('hex');
  return path.join(store.tempDir, 'publication-ordinary-v1', key);
}
async function mediaReceiptNeedsPrivateCopy(store: ProjectStore, receipt: Receipt): Promise<boolean> {
  if (receipt.privateCopy) return true;
  if (receipt.phase === 'registered') return false;
  const marker = ordinaryChoicePath(store, receipt);
  if (validateManagedDirectory(marker, {root: store.tempDir, private: true, allowMissing: true})) return false;
  return outputNeedsPrivateCopy(store, assertProjectOutputStore(store));
}
function pinOrdinaryChoice(store: ProjectStore, receipt: Receipt, options: ProjectOutputOptions): void {
  checkReceiptDirectories(store, receipt, options);
  // Directory creation records the choice atomically without adding a field
  // to the strict legacy receipt or requiring links in local storage.
  const marker = ordinaryChoicePath(store, receipt);
  ensurePrivateDirectory(marker, {create: true});
  syncDirectory(path.dirname(marker));
  syncDirectory(store.tempDir);
  checkReceiptDirectories(store, receipt, options);
  testHooks.get(store)?.fault?.('after_ordinary_choice', receipt.proof);
}
function roots(store: ProjectStore, options: ProjectOutputOptions, create = false): {directory: string} {
  fence(store, options);
  const directory = path.join(store.tempDir, 'publications');
  if (create) {ensurePrivateDirectory(directory, {create: true});syncDirectory(store.tempDir);}
  if (!validateManagedDirectory(directory, {root: store.tempDir, private: true, allowMissing: !create})) return {directory};
  return {directory};
}
function syncDirectory(directory: string): void {
  if(process.platform==='win32'){getWindowsManagedFileIO().syncDirectory(directory,{root:directory,private:false});return;}
  const before = lstatSync(directory, {bigint: true}), fd = openSync(directory, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = fstatSync(fd, {bigint: true});
    if (!opened.isDirectory() || !sameOutputIdentity(outputFileIdentity(before), outputFileIdentity(opened))) invalid();
    fsyncSync(fd);
    if (!sameOutputIdentity(outputFileIdentity(opened), outputFileIdentity(lstatSync(directory, {bigint: true})))) invalid();
  } finally {closeSync(fd);}
}
function companionRecordPath(store: ProjectStore, receipt: Receipt): string {
  return path.join(store.tempDir, 'publication-companion-v1', receipt.proof.publicationId + '.json');
}
function readCompanionRecord(store: ProjectStore, receipt: Receipt): AppleDoubleProof | 'blocked' | undefined {
  if (process.platform !== 'darwin' || !receipt.targetIdentity) return;
  const raw = readPrivateFile(companionRecordPath(store, receipt), {root: store.tempDir, maxBytes: 4096, allowMissing: true});
  if (raw === null) return;
  let value: unknown;
  try {value = JSON.parse(raw.toString());} catch {return;}
  const result = projectOutputCompanionSchema.safeParse(value);
  if (result.success && result.data.attempt === receipt.attempt && result.data.relativePath === receipt.proof.relativePath &&
      sameOutputIdentity(result.data.targetIdentity, receipt.targetIdentity)) return result.data.companion;
}
function writeCompanionRecord(store: ProjectStore, receipt: Receipt, companion: AppleDoubleProof | 'blocked'): void {
  const file = companionRecordPath(store, receipt), directory = path.dirname(file);
  const entry = projectOutputCompanionSchema.parse({version: 1, attempt: receipt.attempt, relativePath: receipt.proof.relativePath,
    targetIdentity: receipt.targetIdentity, companion});
  ensurePrivateDirectory(directory, {create: true});
  writePrivateFileAtomic(file, JSON.stringify(entry), {root: store.tempDir, maxBytes: 4096});
  syncDirectory(directory);
  syncDirectory(store.tempDir);
}
function assertCompanionNotBlocked(store: ProjectStore, receipt: Receipt): void {
  if (receipt.phase !== 'registered' && readCompanionRecord(store, receipt) === 'blocked')
    throw new UnrecoverableProjectOutput('companion-conflict');
}
function stopForCompanion(store: ProjectStore, receipt: Receipt): never {
  writeCompanionRecord(store, receipt, 'blocked');
  throw new UnrecoverableProjectOutput('companion-conflict');
}
function assertCompanionRemovable(store: ProjectStore, receipt: Receipt, file: string): void {
  if (!hasAppleDouble(file)) return;
  const proof = readCompanionRecord(store, receipt);
  if (!canRemoveAppleDouble(file, proof === 'blocked' ? undefined : proof)) stopForCompanion(store, receipt);
}
function receiptDigest(raw: Buffer | string): string {
  return createHash('sha256').update(raw).digest('hex');
}
function recoverySidecar(store: ProjectStore, publicationId: string): string {
  return path.join(store.tempDir, 'publication-recovery-v1', publicationId + '.json');
}
function isSidecarAccessDenied(file: string): boolean {
  try {accessSync(file, constants.R_OK); return false;}
  catch (error) {return record(error) && ['EACCES', 'EPERM', 'ELOOP', 'ENOTDIR'].includes(String(error.code));}
}
function readRecoverySidecar(store: ProjectStore, file: string) {
  try {
    const saved = readPrivateFile(file, {root: store.tempDir, maxBytes: 4096, allowMissing: true, encoding: 'utf8'});
    if (saved === null) return {kind: 'missing' as const};
    let json: unknown;
    try {json = JSON.parse(String(saved));} catch {return {kind: 'invalid' as const};}
    const parsed = recoverySidecarSchema.safeParse(json);
    return parsed.success ? {kind: 'valid' as const, data: parsed.data} : {kind: 'invalid' as const};
  } catch (error) {
    if (!(error instanceof PrivateStorageError)) throw error;
    if (error.reason === 'SIZE_LIMIT') return {kind: 'invalid' as const};
    const refusal = error.reason === 'IO_ERROR' && isSidecarAccessDenied(file)
      ? new UnrecoverableProjectOutput('sidecar-unavailable') : error;
    return {kind: 'unavailable' as const, error: refusal};
  }
}
function quarantineRecoverySidecar(store: ProjectStore, file: string): void {
  const options = {root: store.tempDir, private: true};
  const expected = validateManagedFile(file, options)!;
  if (readRecoverySidecar(store, file).kind !== 'invalid') {
    throw new PrivateStorageError('FILE_CHANGED', 'Publication recovery record changed before quarantine.');
  }
  const directory = path.dirname(file);
  const saved = path.join(createPrivateTemporaryDirectory(directory, 'corrupt-'), path.basename(file));
  if (process.platform === 'win32') {
    getWindowsManagedFileIO().renameNoReplace(file, saved, {root: store.tempDir, expected});
  } else {
    const current = validateManagedFile(file, options)!;
    if (expected.dev !== current.dev || expected.ino !== current.ino || expected.birthtimeMs !== current.birthtimeMs ||
        expected.ctimeMs !== current.ctimeMs || expected.size !== current.size) {
      throw new UnrecoverableProjectOutput('sidecar-unavailable');
    }
    renameSync(file, saved);
  }
  syncDirectory(path.dirname(saved)); syncDirectory(directory);
}
function writeRecoverySidecar(store: ProjectStore, receipt: Receipt, file: string, raw: string): void {
  const {privateCopy, failure} = receipt;
  if (!privateCopy && !failure) return;
  const destination = recoverySidecar(store, receipt.proof.publicationId), directory = path.dirname(destination);
  const previous = readPrivateFile(file, {root: store.tempDir, maxBytes: 32768, allowMissing: true});
  const saved = readRecoverySidecar(store, destination);
  const digest = receiptDigest(raw);
  const previousDigest = previous === null ? null : receiptDigest(previous);
  // Keep proof for both sides of the write until the primary is durable. An
  // old writer that advances the primary cannot pick up another phase's proof.
  const records = saved.kind === 'valid' ? saved.data.records.filter(item => item.digest !== digest && item.digest === previousDigest) : [];
  records.push({digest, privateCopy, failure});
  try {
    if (saved.kind === 'unavailable') throw saved.error;
    ensurePrivateDirectory(directory, {create: true});
    if (saved.kind === 'invalid') quarantineRecoverySidecar(store, destination);
    writePrivateFileAtomic(destination, JSON.stringify({version: 1, records}),
      {root: store.tempDir, maxBytes: 4096, replace: saved.kind === 'valid'});
    syncDirectory(directory); syncDirectory(store.tempDir);
  } catch (error) {
    if (error instanceof PrivateStorageError && !['IO_ERROR', 'FILE_CHANGED', 'ALREADY_EXISTS', 'MISSING'].includes(error.reason)) {
      throw new UnrecoverableProjectOutput('sidecar-unavailable');
    }
    throw error;
  }
}
function writeReceipt(store: ProjectStore, receipt: Receipt, options: ProjectOutputOptions): void {
  fence(store, options); const {directory} = roots(store, options, true);
  receiptSchema.parse(receipt);
  const {privateCopy: _privateCopy, failure: _failure, ...legacy} = receipt;
  legacyReceiptSchema.parse(legacy);
  const file = path.join(directory, receipt.proof.publicationId + '.json'), raw = JSON.stringify(legacy);
  writeRecoverySidecar(store, receipt, file, raw);
  writePrivateFileAtomic(file, raw, {root: store.tempDir, maxBytes: 32768});
  syncDirectory(directory); fence(store, options);
}
function readReceipt(store: ProjectStore, owner: ProjectOutputOwner, assetId: string, options: ProjectOutputOptions): Receipt | null {
  projectOutputOwnerSchema.parse(owner); uuid.parse(assetId); fence(store, options);
  const {directory} = roots(store, options);
  if (!lstatSync(directory, {throwIfNoEntry:false})) return null;
  const raw = readPrivateFile(path.join(directory, `key-${keyFor(owner, assetId)}.json`), {root: store.tempDir, maxBytes: 4096, encoding: 'utf8', allowMissing: true});
  if (raw === null) return null;
  let index: ProjectOutputPublicationIndex;
  try {index = indexSchema.parse(JSON.parse(String(raw)));} catch {invalid();}
  if (index.projectId !== store.projectId || index.assetId !== assetId || !sameOwner(index.owner, owner)) conflict();
  const saved = readPrivateFile(path.join(directory, `${index.publicationId}.json`), {root: store.tempDir, maxBytes: 32768, allowMissing: true});
  if (saved === null) return null;
  let receipt: Receipt;
  try {receipt = receiptSchema.parse(JSON.parse(String(saved)));} catch {invalid();}
  if (receipt.proof.publicationId !== index.publicationId || receipt.proof.projectId !== store.projectId || receipt.proof.assetId !== assetId || !sameOwner(receipt.proof.owner, owner)) conflict();
  if (!receipt.privateCopy && !receipt.failure) {
    const sidecar = readRecoverySidecar(store, recoverySidecar(store, index.publicationId));
    if (sidecar.kind === 'valid') {
      const extra = sidecar.data.records.find(item => item.digest === receiptDigest(saved));
      if (extra?.privateCopy) receipt.privateCopy = true;
      if (extra?.failure) receipt.failure = extra.failure;
    }
  }
  return receipt;
}
function safeName(value: string): string {
  let name = value.normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '-').trim().replace(/^[. ]+|[. ]+$/gu, '');
  let bounded = ''; for (const character of name) {if (Buffer.byteLength(bounded + character) > 80) break; bounded += character;}
  name = bounded || 'output'; if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(name)) name = `_${name}`;
  return name;
}
function outputPath(input: Pick<ProjectOutputInput, 'targetKind' | 'owner' | 'displayName' | 'mimeType'>, publicationId: string, attempt: number): string {
  const extension = extensions[input.mimeType]; if (!extension) invalid();
  const name = input.displayName ? safeName(input.displayName) : input.owner.kind;
  return `${PROJECT_OUTPUT_FOLDERS[input.targetKind]}/${name}-${input.owner.id}-${publicationId}-${attempt}.${extension}`;
}
function nextOutputPath(store: ProjectStore, input: ProjectOutputInput, publicationId: string, attempt: number,
  abandoned: readonly string[] = []): string {
  if (input.targetKind !== 'exports' || input.owner.kind !== 'export' || input.mimeType !== 'video/mp4' || input.displayName === undefined) {
    return outputPath(input, publicationId, attempt);
  }
  const unavailable = new Set(abandoned);
  // The serial number counts occupied names, not the receipt's limit on I/O
  // retries. The exclusive create still arbitrates a file appearing after lstat.
  for (let sequence = 1; ; sequence++) {
    const candidate = `${PROJECT_OUTPUT_FOLDERS.exports}/${projectVideoExportBasename(input.displayName, sequence)}`;
    if (!unavailable.has(candidate) && !lstatSync(path.join(store.projectDir, candidate), {throwIfNoEntry: false})) return candidate;
  }
}
function ordinaryDirectory(store: ProjectStore, targetKind: ProjectOutputInput['targetKind'], options: ProjectOutputOptions, create: boolean, phase?: 'chunk'): {directory: string; identity: OutputFileIdentity} {
  fence(store, options, phase); const directory = path.join(store.projectDir, PROJECT_OUTPUT_FOLDERS[targetKind]);
  if (create) {try {mkdirSync(directory, {mode: 0o755});} catch (error) {if (!record(error) || error.code !== 'EEXIST') throw error;} fence(store, options);}
  const info = lstatSync(directory, {bigint: true});
  if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(directory) !== directory) invalid();
  if (create) {syncDirectory(store.projectDir); syncDirectory(directory);}
  return {directory, identity: outputFileIdentity(info)};
}
function checkReceiptDirectories(store: ProjectStore, receipt: Receipt, options: ProjectOutputOptions, phase?: 'chunk'): void {
  fence(store, options, phase);
  if (!sameOutputIdentity(receipt.rootIdentity, assertProjectOutputStore(store)) ||
      !sameOutputIdentity(receipt.directoryIdentity, ordinaryDirectory(store, receipt.proof.targetKind, options, false, phase).identity)) invalid();
}
function stagePath(store: ProjectStore, receipt: Pick<Receipt, 'stageRelativePath'>): string {
  const relative = receipt.stageRelativePath;
  if (path.isAbsolute(relative) || relative.split(/[\\/]/u).some(part => !part || part === '.' || part === '..')) invalid();
  return path.join(store.tempDir, relative);
}
function fileMetadata(file: string, check: () => void): BigIntStats {
  check(); const info = lstatSync(file, {bigint: true});
  if (!info.isFile() || info.isSymbolicLink() || realpathSync(file) !== file ||
      isProjectFileHeld(outputFileIdentity(info)) || isAppLibraryHeld(outputFileIdentity(info))) invalid();
  return info;
}
interface ExpectedOutputBytes {readonly sha256: string; readonly sizeBytes: number}
interface ExpectedOutputFile extends ExpectedOutputBytes {
  readonly identity?: OutputFileIdentity;
  readonly mtimeNs?: bigint;
}
function assertFileFacts(info: BigIntStats, expected: ExpectedOutputFile, point: VerificationPoint): void {
  if (expected.identity && !sameOutputIdentity(expected.identity, outputFileIdentity(info))) throw new BytesMismatch(point, 'identity');
  if (!Number.isSafeInteger(expected.sizeBytes) || info.size !== BigInt(expected.sizeBytes)) throw new BytesMismatch(point, 'size');
  if (expected.mtimeNs !== undefined && info.mtimeNs !== expected.mtimeNs) throw new BytesMismatch(point, 'mtime');
}
function pinnedFile(bytes: ExpectedOutputBytes, info: BigIntStats): ExpectedOutputFile {
  return {...bytes, identity: outputFileIdentity(info), mtimeNs: info.mtimeNs};
}
interface FileVerification {
  observe(info: BigIntStats, point: VerificationPoint): void;
  current(point: VerificationPoint, phase?: 'chunk'): BigIntStats;
}
/** A metadata change discards this entire read. Every retry compares against
 * the original identity, size and mtime and reads the expected bytes again. */
async function verifyStableFile<T>(file: string, expected: ExpectedOutputFile, check: CheckOutput, point: VerificationPoint,
  read: (verification: FileVerification) => Promise<T>): Promise<{value: T; stats: BigIntStats}> {
  const first = fileMetadata(file, check);
  assertFileFacts(first, expected, point);
  const pinned = pinnedFile(expected, first);
  for (let attempt = 0; ; attempt++) {
    const start = attempt === 0 ? first : fileMetadata(file, check);
    assertFileFacts(start, pinned, point);
    const observe = (info: BigIntStats, at: VerificationPoint): void => {
      assertFileFacts(info, pinned, at);
      if (info.ctimeNs !== start.ctimeNs) throw new CtimeChanged(at);
    };
    const current = (at: VerificationPoint, phase?: 'chunk'): BigIntStats => {
      const info = fileMetadata(file, () => check(phase));
      observe(info, at);
      return info;
    };
    try {
      const value = await read({observe, current});
      // No further effects after the reader's final named checkpoint except
      // this fence across its return to the caller.
      return {value, stats: current(point)};
    } catch (error) {
      if (!(error instanceof CtimeChanged)) throw error;
      if (attempt >= maxVerificationRetries) throw new BytesMismatch(error.point, 'ctime');
    }
  }
}
async function hashVerifiedPrefix(file: string, sizeBytes: number, check: CheckOutput,
  verification: FileVerification, point: VerificationPoint, {bytes, chunkBytes = defaultChunkBytes}: {bytes?: Buffer; chunkBytes?: number} = {}): Promise<string> {
  check(); const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    check(); verification.observe(await handle.stat({bigint: true}), point);
    const hash = createHash('sha256'), buffer = bytes ?? Buffer.alloc(chunkBytes);
    let offset = 0;
    while (offset < sizeBytes) {
      verification.current(point, 'chunk');
      const start = bytes ? offset : 0;
      const {bytesRead} = await handle.read(buffer, start, Math.min(chunkBytes, sizeBytes - offset), offset);
      check('chunk');
      if (!bytesRead) throw new BytesMismatch(point, 'size');
      hash.update(buffer.subarray(start, start + bytesRead)); offset += bytesRead;
    }
    verification.observe(await handle.stat({bigint: true}), point);
    verification.current(point);
    return hash.digest('hex');
  } finally {await handle.close();}
}
async function readVerifiedBytes(file: string, expected: ExpectedOutputBytes, check: CheckOutput,
  verification: FileVerification, point: VerificationPoint, options?: {bytes?: Buffer; chunkBytes?: number}): Promise<void> {
  if (await hashVerifiedPrefix(file, expected.sizeBytes, check, verification, point, options) !== expected.sha256) {
    throw new BytesMismatch(point, 'hash');
  }
}
async function syncVerifiedFile(file: string, check: () => void, verification: FileVerification, point: VerificationPoint): Promise<void> {
  check(); const handle = await open(file, constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    check(); verification.observe(await handle.stat({bigint: true}), point);
    verification.current(point);
    await handle.sync(); check();
    verification.observe(await handle.stat({bigint: true}), point);
    verification.current(point);
  } finally {await handle.close();}
}
async function hashFile(file: string, expected: ExpectedOutputFile, check: CheckOutput, point: VerificationPoint, chunkBytes?: number): Promise<BigIntStats> {
  const {stats} = await verifyStableFile(file, expected, check, point,
    verification => readVerifiedBytes(file, expected, check, verification, point, {chunkBytes}));
  return stats;
}
async function hashPrivateStage(store: ProjectStore, file: string, expected: ExpectedOutputFile, check: CheckOutput, options: ProjectOutputOptions): Promise<BigIntStats> {
  check();
  validateManagedDirectory(path.dirname(file), {root: store.tempDir, private: true});
  validateManagedFile(file, {root: store.tempDir, private: true, maxBytes: expected.sizeBytes});
  return hashFile(file, expected, check, 'stage-hash', bytePassChunkSize(options, expected.sizeBytes));
}
/** Re-admit a sealed result without contacting its provider. */
export async function verifyProjectOutputStage(store: ProjectStore, stageFile: string, expected: ExpectedOutputBytes & {identity: OutputFileIdentity},
  options: ProjectOutputOptions): Promise<void> {
  const stageRelativePath = path.relative(store.tempDir, stageFile).split(path.sep).join('/');
  const file = stagePath(store, {stageRelativePath});
  if (file !== stageFile) invalid();
  await hashPrivateStage(store, file, expected, phase => fence(store, options, phase), options);
}
async function verifiedRecoveryStage(store: ProjectStore, receipt: Receipt, options: ProjectOutputOptions, mtimeNs?: bigint): Promise<BigIntStats> {
  const file = stagePath(store, receipt);
  const check: CheckOutput = phase => checkReceiptDirectories(store, receipt, options, phase);
  try {
    return await hashPrivateStage(store, file, {...receipt.proof, identity: receipt.stageIdentity, mtimeNs}, check, options);
  } catch (error) {
    if (record(error) && (ownerFailures.has(error) || isProjectOutputAdmissionFailure(error))) throw error;
    const missing = record(error) && error.code === 'ENOENT' && error.path === file;
    const untrusted = error instanceof PrivateStorageError && !['IO_ERROR', 'PRIVACY_PRIMITIVES_UNAVAILABLE'].includes(error.reason);
    if (error instanceof BytesMismatch || missing || untrusted) failRecovery(store, receipt, 'stage-identity', options);
    throw error;
  }
}
function saveFinalStats(receipt: Receipt, info: BigIntStats): void {
  receipt.finalStats = {mtimeNs: String(info.mtimeNs), ctimeNs: String(info.ctimeNs)};
}
/** Copy a stage once into its exclusive target. A source ctime change calls
 * for a fresh hash of the entire source, without rewriting the target. */
async function copyVerifiedStage(stage: string, stageInfo: BigIntStats, targetFile: string, target: FileHandle,
  targetIdentity: OutputFileIdentity, expected: ExpectedOutputBytes, check: CheckOutput, afterChunk: () => void, chunkBytes = defaultChunkBytes, beforeCopyBytes?: ProjectOutputOptions['beforeCopyBytes']): Promise<void> {
  const pinned = pinnedFile(expected, stageInfo);
  let ctimeChanged = false;
  const observeSource = (info: BigIntStats): void => {
    assertFileFacts(info, pinned, 'copy-source');
    ctimeChanged ||= info.ctimeNs !== stageInfo.ctimeNs;
  };
  const ioFence = (phase?: 'chunk'): void => {
    const checkFile = () => check(phase);
    observeSource(fileMetadata(stage, checkFile));
    if (!sameOutputIdentity(targetIdentity, outputFileIdentity(fileMetadata(targetFile, checkFile)))) throw new BytesMismatch('copy-target', 'identity');
  };
  ioFence();
  const source = await open(stage, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    check(); observeSource(await source.stat({bigint: true}));
    const buffer = Buffer.alloc(chunkBytes), hash = createHash('sha256');
    let offset = 0;
    while (offset < expected.sizeBytes) {
      ioFence('chunk');
      const {bytesRead} = await source.read(buffer, 0, Math.min(buffer.length, expected.sizeBytes - offset), offset);
      ioFence('chunk');
      if (!bytesRead) throw new BytesMismatch('copy-source', 'size');
      hash.update(buffer.subarray(0, bytesRead));
      let written = 0;
      while (written < bytesRead) {
        ioFence('chunk');
        beforeCopyBytes?.(expected.sizeBytes - offset - written, offset + written);
        const {bytesWritten} = await target.write(buffer, written, bytesRead - written, offset + written);
        ioFence('chunk');
        if (!bytesWritten) throw new BytesMismatch('copy-target', 'size');
        written += bytesWritten;
      }
      offset += bytesRead;
      beforeCopyBytes?.(expected.sizeBytes - offset, offset);
      afterChunk();
    }
    observeSource(await source.stat({bigint: true}));
    ioFence();
    if (hash.digest('hex') !== expected.sha256) throw new BytesMismatch('copy-source', 'hash');
    // The target is still open for writing. Its verification epoch starts
    // after close, when the filesystem has finalized its write time.
    const targetFacts = {...expected, identity: targetIdentity};
    assertFileFacts(await target.stat({bigint: true}), targetFacts, 'copy-target');
    ioFence();
    beforeCopyBytes?.(0, expected.sizeBytes);
    await target.sync();
    ioFence();
    assertFileFacts(await target.stat({bigint: true}), targetFacts, 'copy-target');
    assertFileFacts(fileMetadata(targetFile, check), targetFacts, 'copy-target');
    if (ctimeChanged) await hashFile(stage, pinned, check, 'copy-source', chunkBytes);
  } finally {await source.close();}
}
async function verifiedFinal(store: ProjectStore, receipt: Receipt, options: ProjectOutputOptions, durable = false, mtimeNs?: bigint): Promise<PublishedProjectOutput> {
  const check: CheckOutput = phase => checkReceiptDirectories(store, receipt, options, phase);
  check(); const file = path.join(store.projectDir, receipt.proof.relativePath);
  const identity = receipt.targetIdentity ?? (receipt.mode === 'link' ? receipt.stageIdentity : undefined);
  if (!identity) invalid();
  if ((receipt.privateCopy || receipt.proof.targetKind === 'exports') && receipt.phase === 'copying') {
    reconcilePrivateInstallLink(store, receipt, file, check);
  }
  const expectedMtime = mtimeNs ?? (receipt.finalStats ? BigInt(receipt.finalStats.mtimeNs) : undefined);
  const chunkBytes = bytePassChunkSize(options, receipt.proof.sizeBytes);
  const {value, stats} = await verifyStableFile(file, {...receipt.proof, identity, mtimeNs: expectedMtime}, check, 'final-hash', async verification => {
    await readVerifiedBytes(file, receipt.proof, check, verification, 'final-hash', {chunkBytes});
    if (durable) {
      // Recovery may find a complete target whose creator died before syncing it.
      await syncVerifiedFile(file, check, verification, 'final-sync');
      syncDirectory(path.dirname(file));
      verification.current('final-sync');
    }
    if (options.beforeChunk) verification.current('reference');
    const reference = await referenceForPublishedMedia(store, file, {sha256: receipt.proof.sha256, signal: options.signal, hashChunkBytes: chunkBytes,
      beforeEffect: () => {verification.current('reference', 'chunk');}});
    verification.current('reference');
    return reference;
  });
  saveFinalStats(receipt, stats);
  return {...value, referenceRevision: 1, relativePath: receipt.proof.relativePath, publication: receipt.proof};
}
type RegistrationReceipt = Receipt & {finalStats: NonNullable<Receipt['finalStats']>; targetIdentity: OutputFileIdentity};
class RegistrationCtimeChanged extends CtimeChanged {
  readonly receipt: RegistrationReceipt;
  constructor(receipt: RegistrationReceipt) {super('registration'); this.receipt = receipt;}
}
function registrationReceipt(store: ProjectStore, proof: ProjectOutputPublicationProof, options: ProjectOutputOptions): RegistrationReceipt {
  const receipt = readReceipt(store, proof.owner, proof.assetId, options);
  if (!receipt?.finalStats || !receipt.targetIdentity || !['prepared', 'registered'].includes(receipt.phase) || !isDeepStrictEqual(receipt.proof, proof)) invalid();
  assertRecoverableReceipt(receipt);
  return {...receipt, finalStats: receipt.finalStats, targetIdentity: receipt.targetIdentity};
}
function checkRegistration(store: ProjectStore, receipt: RegistrationReceipt, options: ProjectOutputOptions): BigIntStats {
  const info = fileMetadata(path.join(store.projectDir, receipt.proof.relativePath), () => checkReceiptDirectories(store, receipt, options));
  assertFileFacts(info, {...receipt.proof, identity: receipt.targetIdentity, mtimeNs: BigInt(receipt.finalStats.mtimeNs)}, 'registration');
  if (String(info.ctimeNs) !== receipt.finalStats.ctimeNs) throw new RegistrationCtimeChanged(receipt);
  return info;
}
/** Short-transaction fence over the exact fully checked final inode. No file
 * bytes are read while SQLite owns the result registration transaction.
 * Version restore canonicalizes JSON keys; proof identity binds all fields
 * and values, independently of object property order. */
export function assertPublishedProjectOutput(store:ProjectStore,proof:ProjectOutputPublicationProof,options:ProjectOutputOptions={}):void{
  checkRegistration(store, registrationReceipt(store, proof, options), options);
}
/** Run the synchronous registration transaction first. A ctime mismatch rolls
 * it back before we read any bytes. The callback can start post-commit cleanup
 * synchronously and return its promise without putting cleanup in the retry. */
export async function registerVerifiedProjectOutputs<T>(store: ProjectStore, options: ProjectOutputOptions,
  register: () => T | Promise<T>): Promise<T> {
  if (store.db.isTransaction) throw new TypeError('Output registration must start outside SQLite transactions');
  const retriesByPublication = new Map<string, number>();
  for (;;) {
    try {return register();}
    catch (error) {
      if (!(error instanceof RegistrationCtimeChanged)) throw error;
      if (store.db.isTransaction) throw new TypeError('Output verification must run outside SQLite transactions');
      const original = error.receipt;
      // One transaction may register a batch of already published outputs.
      const id = original.proof.publicationId;
      const retries = retriesByPublication.get(id) ?? 0;
      if (retries >= maxVerificationRetries) throw new BytesMismatch('registration', 'ctime');
      retriesByPublication.set(id, retries + 1);
      const refreshed = {...original};
      await verifiedFinal(store, refreshed, options, false, BigInt(original.finalStats.mtimeNs));
      const latest = registrationReceipt(store, original.proof, options);
      if (!isDeepStrictEqual(latest, original)) conflict();
      writeReceipt(store, refreshed, options);
    }
  }
}
export async function inspectProjectOutput(store: ProjectStore, input: {owner: ProjectOutputOwner; assetId: string}, options: ProjectOutputOptions = {}): Promise<PublishedProjectOutput | null> {
  const receipt = readReceipt(store, input.owner, input.assetId, options);
  if (!receipt) return null;
  const file = path.join(store.projectDir, receipt.proof.relativePath);
  checkReceiptDirectories(store, receipt, options);
  const visible = lstatSync(file, {bigint: true, throwIfNoEntry: false});
  if (await needsNewOutputName(store, receipt, visible ?? null, options)) return null;
  if (!visible) return null;
  try {return await verifiedFinal(store, receipt, options);}
  catch (error) {if (await canReplayUnregisteredOutput(store, receipt, error, options)) return null; throw error;}
}
export async function readPublishedProjectOutput(store: ProjectStore, input: {owner: ProjectOutputOwner; assetId: string},
  options: ProjectOutputOptions & {maxBytes: number; allowPreparationReplay?: boolean}): Promise<Buffer | null> {
  const receipt = readReceipt(store, input.owner, input.assetId, options);
  if (!receipt) return null;
  const check = (): void => checkReceiptDirectories(store, receipt, options);
  const file = path.join(store.projectDir, receipt.proof.relativePath);
  check();
  const visible = lstatSync(file, {bigint: true, throwIfNoEntry: false});
  if (await needsNewOutputName(store, receipt, visible ?? null, options) || !visible) return null;
  const identity = receipt.targetIdentity ?? (receipt.mode === 'link' ? receipt.stageIdentity : undefined);
  if (!identity) invalid();
  try {
    let bytes: Buffer | undefined;
    const mtimeNs = receipt.finalStats ? BigInt(receipt.finalStats.mtimeNs) : undefined;
    const {value} = await verifyStableFile(file, {...receipt.proof, identity, mtimeNs}, check, 'read-published', async verification => {
      if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < receipt.proof.sizeBytes) invalid();
      bytes ??= Buffer.alloc(receipt.proof.sizeBytes);
      await readVerifiedBytes(file, receipt.proof, check, verification, 'read-published', {bytes});
      await referenceForPublishedMedia(store, file, {sha256: receipt.proof.sha256, signal: options.signal,
        beforeEffect: () => {verification.current('reference');}});
      return bytes;
    });
    return value;
  } catch (error) {
    if ((receipt.phase !== 'prepared' || options.allowPreparationReplay) &&
        await canReplayUnregisteredOutput(store, receipt, error, options)) return null;
    throw error;
  }
}
const publicationAttemptLimit = 16;
const attemptsExhausted = (receipt: Receipt): boolean =>
  receipt.attempt >= publicationAttemptLimit || receipt.abandoned.length >= publicationAttemptLimit;
function assertAttemptsRemain(receipt: Receipt): void {
  if (attemptsExhausted(receipt))
    throw new UnrecoverableProjectOutput('attempt-limit', receipt.proof.targetKind === 'exports');
}
function nextAttempt(store: ProjectStore, receipt: Receipt, input: ProjectOutputInput, options: ProjectOutputOptions, abandon = true): Receipt {
  assertAttemptsRemain(receipt);
  const abandoned = abandon ? [...new Set([...receipt.abandoned, receipt.proof.relativePath])] : receipt.abandoned;
  const relativePath = nextOutputPath(store, input, receipt.proof.publicationId, receipt.attempt + 1, abandoned);
  const result: Receipt = {...receipt, proof: {...receipt.proof, relativePath},
    attempt: receipt.attempt + 1, mode: 'link', phase: 'intent', targetIdentity: null, finalStats: null,
    abandoned: abandoned.filter(name => name !== relativePath)};
  delete result.failure;
  writeReceipt(store, result, options); return result;
}
/** Rollback uses filesystem proof even when the job's authority was revoked. */
function removeOwnedOutput(file: string, directoryIdentity: OutputFileIdentity, identity: OutputFileIdentity, maxLinks: bigint, verified?: BigIntStats): void {
  const directory = path.dirname(file);
  if (!verified && path.basename(directory) !== privateOutputDirectory) invalid();
  const parent = lstatSync(directory, {bigint: true, throwIfNoEntry: false});
  if (!parent?.isDirectory() || !sameOutputIdentity(directoryIdentity, outputFileIdentity(parent)) || realpathSync(directory) !== directory) invalid();
  const current = lstatSync(file, {bigint: true, throwIfNoEntry: false});
  if (!current) return;
  if (verified && (!sameOutputIdentity(identity, outputFileIdentity(current)) || current.nlink !== verified.nlink ||
      current.size !== verified.size || current.mtimeNs !== verified.mtimeNs || current.ctimeNs !== verified.ctimeNs)) {
    throw new BytesMismatch('copy-target', 'ctime');
  }
  if (!current.isFile() || current.nlink < 1n || current.nlink > maxLinks ||
      !sameOutputIdentity(identity, outputFileIdentity(current)) ||
      isProjectFileHeld(identity) || isAppLibraryHeld(identity)) invalid();
  unlinkSync(file);
  syncDirectory(directory);
}
async function reclaimLegacyOutputPrefix(store: ProjectStore, stage: string, stageInfo: BigIntStats, file: string, target: BigIntStats, receipt: Receipt,
  check: CheckOutput, options: ProjectOutputOptions): Promise<boolean> {
  if (!target.isFile() || target.nlink !== 1n || target.size > stageInfo.size) return false;
  const length = Number(target.size), chunkBytes = bytePassChunkSize(options, receipt.proof.sizeBytes);
  try {
    const source = await verifyStableFile(stage, pinnedFile(receipt.proof, stageInfo), check, 'stage-hash', async verification => {
      if (verification.current('stage-hash').ctimeNs !== stageInfo.ctimeNs) throw new BytesMismatch('stage-hash', 'ctime');
      return hashVerifiedPrefix(stage, length, check, verification, 'stage-hash', {chunkBytes});
    });
    const candidate = await verifyStableFile(file, pinnedFile({...receipt.proof, sizeBytes: length}, target), check, 'copy-target',
      verification => hashVerifiedPrefix(file, length, check, verification, 'copy-target', {chunkBytes}));
    if (source.value !== candidate.value) return false;
    const currentStage = fileMetadata(stage, check);
    assertFileFacts(currentStage, pinnedFile(receipt.proof, stageInfo), 'stage-hash');
    if (currentStage.ctimeNs !== stageInfo.ctimeNs) return false;
    // Legacy FAT copies have no companion proof. In particular, an orphan
    // beside such a file cannot be reclaimed with the verified media prefix.
    assertCompanionRemovable(store, receipt, file);
    removeOwnedOutput(file, receipt.directoryIdentity, outputFileIdentity(target), 1n, candidate.stats);
    return true;
  } catch (error) {
    if (error instanceof BytesMismatch) return false;
    throw error;
  }
}
function committedOutput(store: ProjectStore, proof: ProjectOutputPublicationProof): boolean {
  const asset: unknown = proof.targetKind === 'exports'
    ? readBoundedProjectAsset(store.db, store.projectId, proof.assetId)
    : store.get('assets', proof.assetId);
  if (proof.targetKind !== 'exports' && asset === null) return false;
  // An invalid or oversized existing row cannot authorize rollback.
  if (asset === undefined && !store.db.prepare('SELECT 1 FROM project.assets WHERE id=?').get(proof.assetId)) return false;
  if (!record(asset) || !isDeepStrictEqual(asset.publication, proof) || !isPublishedProjectOutput(asset, {
      projectId: proof.projectId, assetId: proof.assetId, owner: proof.owner, targetKind: proof.targetKind,
      sha256: proof.sha256, sizeBytes: proof.sizeBytes, mimeType: proof.mimeType,
  })) invalid();
  return true;
}
function unregisteredOutput(store: ProjectStore, receipt: Receipt): boolean {
  return receipt.phase !== 'registered' && !committedOutput(store, receipt.proof);
}
async function removeVerifiedInstalledOutput(store: ProjectStore, receipt: Receipt, file: string, identity: OutputFileIdentity,
  maxLinks: bigint, options: ProjectOutputOptions, beforeRemove?: () => void): Promise<boolean> {
  const check: CheckOutput = phase => checkReceiptDirectories(store, receipt, options, phase);
  try {
    const protectCompanion = process.platform === 'darwin' &&
      (receipt.privateCopy || await outputNeedsPrivateCopy(store, assertProjectOutputStore(store)));
    const visible = fileMetadata(file, check);
    if (visible.nlink < 1n || visible.nlink > maxLinks || !sameOutputIdentity(identity, outputFileIdentity(visible))) return false;
    const stage = stagePath(store, receipt);
    const original = await hashPrivateStage(store, stage, {...receipt.proof, identity: receipt.stageIdentity}, check, options);
    const verified = await hashFile(file, pinnedFile(receipt.proof, visible), check, 'final-hash', bytePassChunkSize(options, receipt.proof.sizeBytes));
    const current = fileMetadata(stage, check);
    assertFileFacts(current, pinnedFile(receipt.proof, original), 'stage-hash');
    if (current.ctimeNs !== original.ctimeNs || current.nlink !== original.nlink || !unregisteredOutput(store, receipt)) return false;
    if (protectCompanion) assertCompanionRemovable(store, receipt, file);
    if (beforeRemove) {
      beforeRemove();
      if (protectCompanion) assertCompanionRemovable(store, receipt, file);
    }
    removeOwnedOutput(file, receipt.directoryIdentity, identity, maxLinks, verified);
    return true;
  } catch (error) {
    if (record(error) && (ownerFailures.has(error) || isProjectOutputAdmissionFailure(error))) throw error;
    if (error instanceof BytesMismatch || record(error) && error.code === 'ENOENT' ||
        error instanceof PrivateStorageError && !['IO_ERROR', 'PRIVACY_PRIMITIVES_UNAVAILABLE'].includes(error.reason)) return false;
    throw error;
  }
}
function isUnregisteredByteMismatch(store: ProjectStore, receipt: Receipt, error: unknown): boolean {
  return error instanceof BytesMismatch && error.field !== 'ctime' && !ownerFailures.has(error) && unregisteredOutput(store, receipt);
}
async function canReplayUnregisteredOutput(store: ProjectStore, receipt: Receipt, error: unknown, options: ProjectOutputOptions): Promise<boolean> {
  if (!isUnregisteredByteMismatch(store, receipt, error)) return false;
  if (receipt.phase === 'prepared') {
    assertAttemptsRemain(receipt);
    await verifiedRecoveryStage(store, receipt, options);
  }
  return true;
}
async function needsNewOutputName(store: ProjectStore, receipt: Receipt, visible: BigIntStats | null, options: ProjectOutputOptions): Promise<boolean> {
  assertCompanionNotBlocked(store, receipt);
  if (receipt.failure) {
    if (!unregisteredOutput(store, receipt)) assertRecoverableReceipt(receipt);
  } else {
    if (!visible || !receipt.targetIdentity || sameOutputIdentity(receipt.targetIdentity, outputFileIdentity(visible)) ||
        !unregisteredOutput(store, receipt)) return false;
  }
  assertAttemptsRemain(receipt);
  await verifiedRecoveryStage(store, receipt, options);
  return true;
}
/** A caller's saved preparation can be replayed only with the exact receipt. */
export async function needsProjectOutputPreparationReplay(store: ProjectStore, proof: ProjectOutputPublicationProof, options: ProjectOutputOptions): Promise<boolean> {
  const receipt = readReceipt(store, proof.owner, proof.assetId, options);
  if (!receipt || !isDeepStrictEqual(receipt.proof, proof) || !unregisteredOutput(store, receipt)) return false;
  checkReceiptDirectories(store, receipt, options);
  const visible = lstatSync(path.join(store.projectDir, proof.relativePath), {bigint: true, throwIfNoEntry: false});
  if (visible) {
    if (await needsNewOutputName(store, receipt, visible, options)) return true;
    if (receipt.phase !== 'prepared') return false;
    try {await verifiedFinal(store, receipt, options); return false;}
    catch (error) {if (await canReplayUnregisteredOutput(store, receipt, error, options)) return true; throw error;}
  }
  assertCompanionNotBlocked(store, receipt);
  await verifiedRecoveryStage(store, receipt, options);
  return true;
}
/** Roll back a prepared FAT-media install when its caller failed before
 * publishing the business row. The sealed source and request can be reused. */
export async function discardUnregisteredFatOutput(store: ProjectStore, proof: ProjectOutputPublicationProof, beforeRemove?: () => void): Promise<void> {
  const receipt = readReceipt(store, proof.owner, proof.assetId, {});
  if (!receipt?.privateCopy || receipt.phase !== 'prepared' || receipt.failure || !receipt.targetIdentity ||
      !isDeepStrictEqual(receipt.proof, proof) || committedOutput(store, proof)) return;
  assertCompanionNotBlocked(store, receipt);
  checkReceiptDirectories(store, receipt, {});
  const file = path.join(store.projectDir, proof.relativePath);
  const pending = lstatSync(file, {bigint: true, throwIfNoEntry: false});
  if (pending && (!pending.isFile() || pending.nlink !== 1n || !sameOutputIdentity(receipt.targetIdentity, outputFileIdentity(pending)))) {
    failRecovery(store, receipt, 'target-identity', {});
  }
  if (pending) {
    if (!await removeVerifiedInstalledOutput(store, receipt, file, receipt.targetIdentity, 1n, {}, beforeRemove)) return;
  } else beforeRemove?.();
  writeReceipt(store, {...receipt, phase: 'copying', finalStats: null}, {});
}
class ExportNameOccupied extends Error {}
class ExportInstallUnresolved extends Error {
  constructor(cause: unknown) {super('The export installation outcome could not be reconciled.', {cause});}
}
export const isExportInstallUnresolved = (error: unknown): boolean => error instanceof ExportInstallUnresolved;
function linkUnavailable(error: unknown, directory: string): boolean {
  if (!record(error)) return false;
  if (['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'].includes(String(error.code))) return true;
  if (error.code !== 'EPERM') return false;
  if (process.platform === 'win32') return true;
  if (process.platform !== 'linux') return false;
  // Linux FAT and exFAT report EPERM when the filesystem has no link operation.
  const {type} = statfsSync(directory);
  return type === 0x4d44 || type === 0x2011bab0;
}
function installOutputFile(workingFile: string, file: string, directoryIdentity: OutputFileIdentity, sizeBytes: number,
  check: () => void): 'link' | 'rename' {
  try {linkSync(workingFile, file);return 'link';}
  catch (error) {
    if (record(error) && error.code === 'EEXIST') throw new ExportNameOccupied();
    if (!linkUnavailable(error, path.dirname(file))) throw error;
    if (process.platform === 'win32') {
      const rename = getWindowsManagedFileIO().renameProjectOutputNoReplace;
      if (!rename) throw error;
      const directory = path.dirname(workingFile);
      const expected = validateManagedFile(workingFile, {root: directory, private: true, maxBytes: sizeBytes});
      if (!expected) invalid();
      check();
      try {rename(workingFile, file, {root: directory, expected});}
      catch (failure) {
        if (record(failure) && failure.reason === 'ALREADY_EXISTS') throw new ExportNameOccupied();
        throw failure;
      }
    } else {
      // Where links are unavailable (e.g. macOS exFAT also rejects RENAME_EXCL),
      // the project lock excludes other Mioon writers. Require an owner-only
      // writable directory and check absence immediately before the same-volume
      // rename. A non-cooperating writer with access can still race this check.
      check();
      const directory = lstatSync(path.dirname(file), {bigint: true});
      if (!directory.isDirectory() || !sameOutputIdentity(directoryIdentity, outputFileIdentity(directory)) ||
          !process.getuid || directory.uid !== BigInt(process.getuid()) || (directory.mode & 0o022n) !== 0n) invalid();
      if (lstatSync(file, {throwIfNoEntry: false})) throw new ExportNameOccupied();
      renameSync(workingFile, file);
    }
    return 'rename';
  }
}
function privateOutputCopyPath(store: ProjectStore, receipt: Receipt): string {
  return path.join(store.projectDir, privateOutputDirectory,
    receipt.proof.publicationId + '-' + receipt.attempt + '.' + extensions[receipt.proof.mimeType]);
}
/** attempt names a slot in the current pass. Only explicit local video recovery
 * revisits previously occupied slots. Leave any visible or private file alone. */
function firstFreeGenerationReceipt(store: ProjectStore, input: ProjectOutputInput, receipt: Receipt, privateMedia: boolean): Receipt {
  const abandoned = new Set([...receipt.abandoned, receipt.proof.relativePath]);
  for (let attempt = 1; attempt <= publicationAttemptLimit; attempt++) {
    const relativePath = outputPath(input, receipt.proof.publicationId, attempt);
    const file = path.join(store.projectDir, relativePath);
    if (lstatSync(file, {throwIfNoEntry: false}) || privateMedia && hasAppleDouble(file)) continue;
    const working = privateOutputCopyPath(store, {...receipt, attempt});
    if (privateMedia && (lstatSync(working, {throwIfNoEntry: false}) || hasAppleDouble(working))) continue;
    // The unpublished-output reader still needs the other abandoned names to
    // detect ambiguous files. Only the selected empty name becomes current.
    const remaining = [...abandoned].filter(name => name !== relativePath);
    if (remaining.length >= publicationAttemptLimit) invalid();
    const result: Receipt = {...receipt, proof: {...receipt.proof, relativePath}, attempt,
      mode: 'link', phase: 'intent', targetIdentity: null, finalStats: null, abandoned: remaining};
    delete result.failure;
    return result;
  }
  throw new UnrecoverableProjectOutput('attempt-limit');
}
/** A hard-link install interrupted before unlink may leave both names.
 * Only the exact pair associated with this private receipt may be collapsed. */
function reconcilePrivateInstallLink(store: ProjectStore, receipt: Receipt, file: string, check: () => void): void {
  const final = fileMetadata(file, check);
  if (final.nlink === 1n) return;
  const identity = receipt.targetIdentity;
  if (final.nlink !== 2n || !identity || !sameOutputIdentity(identity, outputFileIdentity(final))) throw new BytesMismatch('final-hash', 'identity');
  const candidate = privateOutputCopyPath(store, receipt), directory = path.dirname(candidate);
  validateManagedDirectory(directory, {root: directory, private: true});
  const parent = lstatSync(directory, {bigint: true});
  const staged = lstatSync(candidate, {bigint: true, throwIfNoEntry: false});
  if (parent.dev !== final.dev || !staged?.isFile() || staged.nlink !== 2n ||
      !sameOutputIdentity(identity, outputFileIdentity(staged))) throw new BytesMismatch('final-hash', 'identity');
  check();
  removeOwnedOutput(candidate, outputFileIdentity(parent), identity, 2n);
  const installed = fileMetadata(file, check);
  if (installed.nlink !== 1n || !sameOutputIdentity(identity, outputFileIdentity(installed))) invalid();
}
/** Reconcile an interrupted local install before revalidating render sources.
 * A source may have disappeared while the application was closed. */
export async function reconcileInterruptedExportPublication(store: ProjectStore, owner: ProjectOutputOwner, assetId: string,
  options: ProjectOutputOptions = {}): Promise<void> {
  const receipt = readReceipt(store, owner, assetId, options);
  if (!receipt?.targetIdentity || receipt.proof.targetKind !== 'exports' || receipt.phase === 'registered') return;
  assertCompanionNotBlocked(store, receipt);
  checkReceiptDirectories(store, receipt, options);
  const file = path.join(store.projectDir, receipt.proof.relativePath), working = privateOutputCopyPath(store, receipt);
  try {
    const visible = lstatSync(file, {bigint: true, throwIfNoEntry: false});
    if (visible && sameOutputIdentity(receipt.targetIdentity, outputFileIdentity(visible)) && !committedOutput(store, receipt.proof)) {
      await removeVerifiedInstalledOutput(store, receipt, file, receipt.targetIdentity, 2n, options);
    }
  } catch (error) {
    if (isProjectOutputCompanionConflict(error)) throw error;
    throw new ExportInstallUnresolved(error);
  }
  const candidate = lstatSync(working, {bigint: true, throwIfNoEntry: false});
  if (candidate && sameOutputIdentity(receipt.targetIdentity, outputFileIdentity(candidate))) {
    checkReceiptDirectories(store, receipt, options);
    const directory = path.dirname(working);
    validateManagedDirectory(directory, {root: directory, private: true});
    removeOwnedOutput(working, outputFileIdentity(lstatSync(directory, {bigint: true})), receipt.targetIdentity, 2n);
  }
}
/** Use the verified hidden descriptor for sampling and the final name for
 * the locator. The atomic install keeps the same inode and modification time. */
async function stagedOutputReference(file: string, proof: ProjectOutputPublicationProof,
  verification: FileVerification, signal?: AbortSignal): Promise<MediaReference> {
  const info = verification.current('reference');
  if (info.nlink !== 1n || isNotDownloaded(info)) invalid();
  const source = await NODE_MEDIA_FILE_SYSTEM.open(file);
  try {
    verification.observe(await source.stat(), 'reference');
    const size = proof.sizeBytes;
    if (detectMediaType(path.basename(proof.relativePath), await readHeader(source, size, signal))?.mimeType !== proof.mimeType) invalid();
    const sampledSha256 = await hashSamples(source, size, signal);
    verification.observe(await source.stat(), 'reference');
    verification.current('reference');
    return {pathForm: 'relative', path: proof.relativePath, volume: null, sizeBytes: size,
      mtimeMs: mediaMtimeMs(info), sampledSha256, fullSha256: proof.sha256};
  } finally {await source.close();}
}
async function copyAndInstallOutput(store: ProjectStore, receipt: Receipt, stage: string, stageInfo: BigIntStats,
  options: ProjectOutputOptions, register?: RegisterExport, privateMedia = false): Promise<PublishedProjectOutput> {
  const {proof} = receipt, file = path.join(store.projectDir, proof.relativePath);
  const workingFile = privateOutputCopyPath(store, receipt), directory = path.dirname(workingFile);
  const protectCompanion = process.platform === 'darwin' &&
    (privateMedia || await outputNeedsPrivateCopy(store, assertProjectOutputStore(store)));
  checkReceiptDirectories(store, receipt, options);
  ensurePrivateDirectory(directory, {create: true});
  const directoryInfo = lstatSync(directory, {bigint: true}), directoryIdentity = outputFileIdentity(directoryInfo);
  // The candidate and the public name must share the project filesystem.
  if (directoryInfo.dev !== lstatSync(path.dirname(file), {bigint: true}).dev ||
      directoryInfo.dev !== BigInt(receipt.rootIdentity.dev)) invalid();
  const checkDirectory = (): void => {
    const parent = lstatSync(directory, {bigint: true});
    if (!parent.isDirectory() || realpathSync(directory) !== directory ||
        !sameOutputIdentity(directoryIdentity, outputFileIdentity(parent)) ||
        (process.platform !== 'win32' && ((parent.mode & 0o077n) !== 0n || parent.uid !== directoryInfo.uid))) invalid();
  };
  const check: CheckOutput = phase => {
    checkReceiptDirectories(store, receipt, options, phase);
    checkDirectory();
    if (phase !== 'chunk') validateManagedDirectory(directory, {root: directory, private: true});
  };
  // A restarted copy can dispose of only the leaf whose identity reached the
  // durable receipt. An unknown file will instead collide with exclusive open.
  const previousCandidate = lstatSync(workingFile, {bigint: true, throwIfNoEntry: false});
  if (previousCandidate) {
    if (!receipt.targetIdentity || privateMedia && !receipt.privateCopy || !previousCandidate.isFile() || previousCandidate.nlink !== 1n ||
        !sameOutputIdentity(receipt.targetIdentity, outputFileIdentity(previousCandidate))) throw new ExportNameOccupied();
    removeOwnedOutput(workingFile, directoryIdentity, receipt.targetIdentity, 1n);
  }
  const fault = (point: Parameters<NonNullable<ProjectOutputPublicationTestHooks['fault']>>[0]): void =>
    testHooks.get(store)?.fault?.(point, proof, workingFile);
  const chunkBytes = Math.min(bytePassChunkSize(options, proof.sizeBytes), testHooks.get(store)?.copyChunkBytes ?? Infinity);
  let candidateIdentity: OutputFileIdentity | undefined, installed = false;
  try {
    check();
    options.beforeCopyBytes?.(proof.sizeBytes, 0);
    const outputMode = proof.targetKind === 'assets' ? 0o644 : ordinaryOutputMode;
    const target = await open(workingFile, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, outputMode)
      .catch(error => {
        if (record(error) && error.code === 'EEXIST') throw new ExportNameOccupied();
        throw error;
      });
    try {
      const created = await target.stat({bigint: true});
      candidateIdentity = outputFileIdentity(created);
      fault('after_target_create'); check();
      const empty = fileMetadata(workingFile, check);
      if (empty.size !== 0n || empty.nlink !== 1n || !sameOutputIdentity(candidateIdentity, outputFileIdentity(empty))) {
        throw new BytesMismatch('copy-target', 'identity');
      }
      // exFAT assigns a different inode when the first cluster is allocated.
      // Allocate it on our exclusive descriptor before saving the identity;
      // the sequential copy overwrites this byte at offset zero.
      try {await target.truncate(1);}
      finally {candidateIdentity = outputFileIdentity(await target.stat({bigint: true}));}
      const allocated = fileMetadata(workingFile, check);
      if (allocated.size !== 1n || allocated.nlink !== 1n || !sameOutputIdentity(candidateIdentity, outputFileIdentity(allocated))) {
        throw new BytesMismatch('copy-target', 'identity');
      }
      receipt.targetIdentity = candidateIdentity; receipt.mode = 'copy'; receipt.phase = 'copying';
      if (privateMedia) receipt.privateCopy = true;
      writeReceipt(store, receipt, options);
      fault('after_target_identity'); check();
      await copyVerifiedStage(stage, stageInfo, workingFile, target, candidateIdentity, proof, check, () => fault('after_copy_chunk'), chunkBytes, options.beforeCopyBytes);
    } finally {await target.close();}
    const identity = candidateIdentity;
    const verify = (mtimeNs?: bigint) => verifyStableFile(workingFile, {...proof, identity, mtimeNs}, check, 'final-hash', async verification => {
      await readVerifiedBytes(workingFile, proof, check, verification, 'final-hash', {chunkBytes});
      await syncVerifiedFile(workingFile, check, verification, 'final-sync');
      syncDirectory(directory);
      return stagedOutputReference(workingFile, proof, verification, options.signal);
    });
    let verified = await verify();
    fault('after_final');

    // After the in-transaction success write the old running-row predicate
    // no longer applies. Keep the separate project and filesystem fences.
    const filesystemOnly = {signal: options.signal};
    const publicationCheck = () => checkReceiptDirectories(store, receipt, filesystemOnly);
    for (let attempt = 0; ; attempt++) {
      const {stats, value: reference} = verified, expected = pinnedFile(proof, stats);
      const published: PublishedProjectOutput = {reference, referenceRevision: 1, sha256: proof.sha256,
        sizeBytes: proof.sizeBytes, relativePath: proof.relativePath, publication: proof};
      const checkCandidate = (guard: () => void): void => {
        const pending = fileMetadata(workingFile, guard);
        assertFileFacts(pending, expected, 'registration');
        if (pending.nlink !== 1n) throw new BytesMismatch('registration', 'identity');
        if (pending.ctimeNs !== stats.ctimeNs) throw new CtimeChanged('registration');
      };
      const install = (): void => {
        checkCandidate(() => check());
        register?.(published);
        const beforeInstall = () => {
          checkCandidate(() => {publicationCheck(); checkDirectory();});
          if (protectCompanion) {
            if (lstatSync(file, {throwIfNoEntry: false})) throw new ExportNameOccupied();
            if (hasAppleDouble(file)) stopForCompanion(store, receipt);
          }
        };
        beforeInstall();
        // A public companion could change as soon as the install is visible.
        // Capture the private bytes first; rename can change the FAT inode.
        const hadCompanion = protectCompanion && hasAppleDouble(workingFile);
        const privateCompanion = hadCompanion ? captureAppleDouble(workingFile) : null;
        const mode = installOutputFile(workingFile, file, receipt.directoryIdentity, proof.sizeBytes, beforeInstall);
        installed = true;
        fault('after_visible_create');
        if (protectCompanion) {
          const companion = captureAppleDouble(file);
          if (privateCompanion && companion?.size === privateCompanion.size && companion.sha256 === privateCompanion.sha256) {
            writeCompanionRecord(store, receipt, companion);
          } else if (hadCompanion || companion || hasAppleDouble(file)) {
            stopForCompanion(store, receipt);
          }
        }
        const installedBeforeHook = fileMetadata(file, publicationCheck);
        assertFileFacts(installedBeforeHook, expected, 'registration');
        if (installedBeforeHook.nlink !== (mode === 'link' ? 2n : 1n)) throw new BytesMismatch('registration', 'identity');
        fault('after_install');
        const installedInfo = fileMetadata(file, publicationCheck);
        assertFileFacts(installedInfo, expected, 'registration');
        if (installedInfo.ctimeNs !== installedBeforeHook.ctimeNs) throw new BytesMismatch('registration', 'ctime');
        if (installedInfo.nlink !== installedBeforeHook.nlink) throw new BytesMismatch('registration', 'identity');
        if (mode === 'link') removeOwnedOutput(workingFile, directoryIdentity, identity, 2n);
        else syncDirectory(directory);
        const final = fileMetadata(file, publicationCheck);
        assertFileFacts(final, expected, 'registration');
        if (final.nlink !== 1n) throw new BytesMismatch('registration', 'identity');
        syncDirectory(path.dirname(file));
        saveFinalStats(receipt, final); receipt.phase = 'prepared';
        writeReceipt(store, receipt, filesystemOnly);
        const durable = fileMetadata(file, publicationCheck);
        assertFileFacts(durable, expected, 'registration');
        if (durable.ctimeNs !== final.ctimeNs) throw new BytesMismatch('registration', 'ctime');
        if (durable.nlink !== 1n) throw new BytesMismatch('registration', 'identity');
      };
      try {
        options.beforeCopyBytes?.(0, proof.sizeBytes);
        if (register) store.tx(install); else install();
        return published;
      } catch (error) {
        if (installed || !(error instanceof CtimeChanged)) throw error;
        if (attempt >= maxVerificationRetries) throw new BytesMismatch('registration', 'ctime');
        verified = await verify(stats.mtimeNs);
      }
    }
  } catch (error) {
    if (candidateIdentity) {
      let unresolved = false;
      let companionConflict: AppError | undefined;
      // A failed DB acknowledgement alone cannot authorize removal.
      try {
        if (installed && !isProjectOutputCompanionConflict(error) && (!register || !committedOutput(store, proof))) {
          await removeVerifiedInstalledOutput(store, receipt, file, candidateIdentity, 2n, {});
        }
      } catch (failure) {
        if (isProjectOutputCompanionConflict(failure)) companionConflict = failure;
        else {
          try {
            const visible = lstatSync(file, {bigint: true, throwIfNoEntry: false});
            unresolved = Boolean(visible && sameOutputIdentity(candidateIdentity, outputFileIdentity(visible)));
          } catch {unresolved = true;}
        }
      }
      try {removeOwnedOutput(workingFile, directoryIdentity, candidateIdentity, 2n);}
      catch { /* A replaced candidate belongs to its current owner. */ }
      if (companionConflict) throw companionConflict;
      // Recovery can reconcile the exact receipt once the owner can reopen.
      // A still-visible, uncertain install must not be called a failed export.
      if (unresolved) throw new ExportInstallUnresolved(error);
    }
    throw error;
  }
}
async function executePublication(store: ProjectStore, input: ProjectOutputInput, options: ProjectOutputOptions, register?: RegisterExport): Promise<PublishedProjectOutput> {
  if (register && (input.targetKind !== 'exports' || typeof register !== 'function')) throw new TypeError('Only exports register during publication');
  projectOutputOwnerSchema.parse(input.owner); uuid.parse(input.assetId); if (store.db.isTransaction) throw new TypeError('Output I/O must run outside SQLite transactions');
  fence(store, options);
  let receipt = readReceipt(store, input.owner, input.assetId, options);
  let privateMedia = false;
  let stageInfo: BigIntStats | undefined;
  let retryNames = Boolean(options.retryGenerationNames && input.owner.kind === 'generation' && input.targetKind === 'generated' &&
    input.mimeType === 'video/mp4' && receipt && receipt.phase !== 'registered' && attemptsExhausted(receipt));
  const retryAtFreeName = async (current: Receipt): Promise<Receipt> => {
    retryNames = false;
    if (!unregisteredOutput(store, current)) invalid();
    const result = firstFreeGenerationReceipt(store, input, current, privateMedia);
    stageInfo = await verifiedRecoveryStage(store, current, options, stageInfo?.mtimeNs);
    if (!privateMedia) pinOrdinaryChoice(store, result, options);
    writeReceipt(store, result, options);
    return result;
  };
  if (receipt) {
    if (receipt.proof.targetKind !== input.targetKind || receipt.proof.sha256 !== input.sha256 || receipt.proof.sizeBytes !== input.sizeBytes || receipt.proof.mimeType !== input.mimeType || input.publicationId && receipt.proof.publicationId !== input.publicationId) conflict();
    checkReceiptDirectories(store, receipt, options);
    assertCompanionNotBlocked(store, receipt);
    if (receipt.failure) {
      if (!unregisteredOutput(store, receipt)) assertRecoverableReceipt(receipt);
      if (!retryNames) {
        assertAttemptsRemain(receipt);
        stageInfo = await verifiedRecoveryStage(store, receipt, options);
        receipt = nextAttempt(store, receipt, input, options);
      }
    }
    if (input.targetKind !== 'exports') {
      privateMedia = await mediaReceiptNeedsPrivateCopy(store, receipt);
      checkReceiptDirectories(store, receipt, options);
      if (receipt.failure && retryNames) receipt = await retryAtFreeName(receipt);
      else if (receipt.phase === 'intent' && !privateMedia) pinOrdinaryChoice(store, receipt, options);
    }
  } else {
    const stageRelativePath = path.relative(store.tempDir, input.stageFile).split(path.sep).join('/');
    const file = stagePath(store, {stageRelativePath});
    validateManagedDirectory(path.dirname(file),{root:store.tempDir,private:true});
    validateManagedFile(file, {root: store.tempDir, private: true, maxBytes: input.sizeBytes});
    const stage = fileMetadata(file, () => fence(store, options));
    if (stage.nlink !== 1n) invalid();
    const check: CheckOutput = phase => fence(store, options, phase);
    const {stats} = await verifyStableFile(file, pinnedFile(input, stage), check, 'stage-hash', async verification => {
      await readVerifiedBytes(file, input, check, verification, 'stage-hash', {chunkBytes: bytePassChunkSize(options, input.sizeBytes)});
      await syncVerifiedFile(file, check, verification, 'stage-sync');
      syncDirectory(path.dirname(file));
      verification.current('stage-sync');
    });
    stageInfo = stats;
    const directory = ordinaryDirectory(store, input.targetKind, options, true), privateRoot = roots(store, options, true).directory;
    // The key is durable before intent. A crash between these writes reserves
    // the same publication ID without authorizing any final file.
    const keyFile = path.join(privateRoot, `key-${keyFor(input.owner, input.assetId)}.json`);
    const reserved = readPrivateFile(keyFile, {root: store.tempDir, maxBytes: 4096, encoding: 'utf8', allowMissing: true});
    const index = reserved === null ? {version: 1 as const, projectId: store.projectId, assetId: input.assetId, owner: input.owner, publicationId: input.publicationId ?? randomUUID()} : indexSchema.parse(JSON.parse(String(reserved)));
    if (index.projectId !== store.projectId || index.assetId !== input.assetId || !sameOwner(index.owner, input.owner) || input.publicationId && input.publicationId !== index.publicationId) conflict();
    indexSchema.parse(index);
    writePrivateFileAtomic(keyFile, JSON.stringify(index), {root: store.tempDir, maxBytes: 4096}); syncDirectory(privateRoot); fence(store, options);
    const proof = projectOutputPublicationProofSchema.parse({version: 1, publicationId: index.publicationId, projectId: store.projectId, assetId: input.assetId, owner: input.owner,
      targetKind: input.targetKind, relativePath: nextOutputPath(store, input, index.publicationId, 1), sha256: input.sha256, sizeBytes: input.sizeBytes, mimeType: input.mimeType});
    receipt = {version: 1, proof, stageRelativePath, stageIdentity: outputFileIdentity(stage), rootIdentity: assertProjectOutputStore(store), directoryIdentity: directory.identity,
      mode: 'link', phase: 'intent', targetIdentity: null, attempt: 1, abandoned: []};
    if (input.targetKind !== 'exports') {
      privateMedia = await mediaReceiptNeedsPrivateCopy(store, receipt);
      checkReceiptDirectories(store, receipt, options);
      if (privateMedia) receipt.privateCopy = true;
      else pinOrdinaryChoice(store, receipt, options);
    }
    writeReceipt(store, receipt, options); testHooks.get(store)?.fault?.('after_intent', proof); fence(store, options);
  }
  while (true) {
    const current = receipt, check: CheckOutput = phase => checkReceiptDirectories(store, current, options, phase), file = path.join(store.projectDir, current.proof.relativePath);
    check(); const existing = lstatSync(file, {throwIfNoEntry: false, bigint: true});
    const identity = current.targetIdentity ?? (current.mode === 'link' ? current.stageIdentity : null);
    if (retryNames && (!existing || !identity || !sameOutputIdentity(identity, outputFileIdentity(existing)))) {
      receipt = await retryAtFreeName(current);
      continue;
    }
    if (existing) {
      if (identity && sameOutputIdentity(identity, outputFileIdentity(existing))) {
        try {
          const result = await verifiedFinal(store, current, options, true);
          current.targetIdentity = identity; current.phase = current.phase === 'registered' ? 'registered' : 'prepared';
          writeReceipt(store, current, options);
          if (register) await registerVerifiedProjectOutputs(store, options, () => store.tx(() => {
            assertPublishedProjectOutput(store, current.proof, options);
            register(result);
          }));
          return result;
        }
        catch (error) {
          if (!isUnregisteredByteMismatch(store, current, error)) throw error;
          const legacyFatCopy = privateMedia && current.phase === 'copying' && current.mode === 'copy' && !current.privateCopy;
          // The older writer copied straight to the visible name. A newer
          // same-volume install was already complete when it became visible.
          if (legacyFatCopy) {
            stageInfo = await verifiedRecoveryStage(store, current, options);
            if (await reclaimLegacyOutputPrefix(store, stagePath(store, current), stageInfo, file, existing, current, check, options)) continue;
          }
          if (retryNames) {
            receipt = await retryAtFreeName(current);
            continue;
          }
          assertAttemptsRemain(current);
          stageInfo ??= await verifiedRecoveryStage(store, current, options);
        }
      } else if (current.targetIdentity || current.phase === 'prepared' || current.phase === 'registered') {
        if (unregisteredOutput(store, current)) {
          assertAttemptsRemain(current);
          stageInfo = await verifiedRecoveryStage(store, current, options);
          receipt = nextAttempt(store, current, input, options);
          continue;
        }
        invalid();
      }
      receipt = nextAttempt(store, current, input, options); continue;
    }
    if (current.phase === 'registered') invalid();
    const stage = stagePath(store, current);
    const chunkBytes = bytePassChunkSize(options, current.proof.sizeBytes);
    const expectedStage = {...current.proof, identity: current.stageIdentity, mtimeNs: stageInfo?.mtimeNs};
    stageInfo = privateMedia || current.proof.targetKind === 'exports'
      ? await verifiedRecoveryStage(store, current, options, stageInfo?.mtimeNs)
      : await hashPrivateStage(store, stage, expectedStage, check, options);
    check();
    if (current.proof.targetKind === 'exports' || privateMedia) {
      // A legacy intent may already have installed its ordinary hard link.
      // Record the private choice only once we actually take that path.
      if (privateMedia && current.phase === 'intent' && !current.privateCopy) {
        current.privateCopy = true;
        writeReceipt(store, current, options);
      }
      try {return await copyAndInstallOutput(store, current, stage, stageInfo, options, register, privateMedia);}
      catch (error) {
        if (!(error instanceof ExportNameOccupied)) throw error;
        receipt = nextAttempt(store, current, input, options, false);
        continue;
      }
    }
    const upload = current.proof.targetKind === 'assets';
    const outputMode = upload ? 0o644 : ordinaryOutputMode;
    // A hard link shares the stage's private permissions. Create generated
    // files and exports separately so the filesystem applies its usual mode.
    let targetMtime: bigint | undefined = stageInfo.mtimeNs;
    try {
      if (current.mode === 'link' && upload && !testHooks.get(store)?.forceCopy) {
        try {
          check(); await link(stage, file); check();
          current.targetIdentity = current.stageIdentity; current.phase = 'prepared';
          writeReceipt(store, current, options);
        } catch (error) {
          if (!record(error) || !['EXDEV', 'ENOTSUP', 'EOPNOTSUPP', 'EPERM'].includes(String(error.code))) throw error;
          current.mode = 'copy'; writeReceipt(store, current, options);
        }
      } else if (current.mode === 'link') {current.mode = 'copy'; writeReceipt(store, current, options);}
      if (current.mode === 'copy') {
        check(); const target = await open(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, outputMode);
        try {
          testHooks.get(store)?.fault?.('after_target_create', current.proof); check();
          const created = await target.stat({bigint: true}); check();
          current.targetIdentity = outputFileIdentity(created); current.phase = 'copying'; writeReceipt(store, current, options);
          testHooks.get(store)?.fault?.('after_target_identity', current.proof); check();
          await copyVerifiedStage(stage, stageInfo, file, target, current.targetIdentity, current.proof, check,
            () => testHooks.get(store)?.fault?.('after_copy_chunk', current.proof), chunkBytes);
          targetMtime = undefined;
        } finally {await target.close();}
      }
      const result = await verifiedFinal(store, current, options, true, targetMtime); check(); current.phase = 'prepared'; writeReceipt(store, current, options);
      testHooks.get(store)?.fault?.('after_final', current.proof); check(); return result;
    } catch (error) {
      if (record(error) && error.code === 'EEXIST') {receipt = nextAttempt(store, current, input, options); continue;}
      throw error;
    }
  }
}
export async function publishProjectOutput(store: ProjectStore, input: ProjectOutputInput, options: ProjectOutputOptions = {}, register?: RegisterExport): Promise<PublishedProjectOutput> {
  try{
  fence(store, options); const key = keyFor(input.owner, input.assetId), running = inFlight.get(store) ?? new Map<string, Promise<PublishedProjectOutput>>(); inFlight.set(store, running);
  const previous = running.get(key), result = previous ? previous.then(() => executePublication(store, input, options, register)) : executePublication(store, input, options, register);
  running.set(key, result); void result.finally(() => {if (running.get(key) === result) running.delete(key);}).catch(() => {}); return await result;
  }catch(error){return normalizeOutputIo(error);}
}
export async function markProjectOutputRegistered(store: ProjectStore, proof: ProjectOutputPublicationProof, options: ProjectOutputOptions = {}): Promise<void> {
  fence(store, options); projectOutputPublicationProofSchema.parse(proof);
  const asset: unknown = proof.targetKind === 'exports'
    ? readBoundedProjectAsset(store.db, store.projectId, proof.assetId)
    : store.get('assets', proof.assetId);
  if (!isPublishedProjectOutput(asset, {projectId: store.projectId, assetId: proof.assetId, owner: proof.owner, targetKind: proof.targetKind, sha256: proof.sha256, sizeBytes: proof.sizeBytes, mimeType: proof.mimeType}) || !record(asset) || !isDeepStrictEqual(asset.publication,proof)) invalid();
  const receipt = registrationReceipt(store, proof, options);
  // Publication already hashed and synced the complete target before the DB
  // transaction. Finish our private hard-link cleanup before yielding: once a
  // committed result is observable, this writer must not change its inode epoch.
  try {
    checkRegistration(store, receipt, options);
    receipt.phase = 'registered'; writeReceipt(store, receipt, options);
    testHooks.get(store)?.fault?.('after_registered', proof); fence(store, options);
    const before = checkRegistration(store, receipt, options);
    const stage = stagePath(store, receipt);
    if (lstatSync(stage, {throwIfNoEntry: false})) {
      const check = (): void => checkReceiptDirectories(store, receipt, options);
      const current = fileMetadata(stage, check);
      if (!sameOutputIdentity(receipt.stageIdentity, outputFileIdentity(current)) || current.nlink < 1n || current.nlink > 2n) invalid();
      unlinkSync(stage); fence(store, options); syncDirectory(path.dirname(stage));
      const after = fileMetadata(path.join(store.projectDir, proof.relativePath), check);
      assertFileFacts(after, pinnedFile(proof, before), 'registered-cleanup');
      if (sameOutputIdentity(outputFileIdentity(before), outputFileIdentity(current))) {
        if (after.nlink !== before.nlink - 1n) throw new BytesMismatch('registered-cleanup', 'identity');
        saveFinalStats(receipt, after);
        writeReceipt(store, receipt, options);
      }
    }
  } catch (error) {
    if (!(error instanceof RegistrationCtimeChanged)) throw error;
    // Recheck the committed bytes below. Keep the stage if rechecking would
    // defer its unlink until after readers could pin the final inode.
  }
  // Keep the post-registration full-byte verification. Its remaining effects
  // only update the private receipt, so concurrent readers retain a stable file.
  await verifiedFinal(store, receipt, options);
  receipt.phase = 'registered';
  writeReceipt(store, receipt, options);
}
async function restoreProjectOutputInside(store: ProjectStore, input: {asset: Record<string, unknown>; stageFile: string}, options: ProjectOutputOptions): Promise<PublishedProjectOutput> {
  const proof = projectOutputPublicationProofSchema.parse(input.asset.publication);
  if (!isPublishedProjectOutput(input.asset, {projectId: store.projectId, assetId: proof.assetId, owner: proof.owner, targetKind: 'exports'})) invalid();
  const directory = ordinaryDirectory(store, 'exports', options, false), check = (): void => {
    fence(store, options); if (!sameOutputIdentity(directory.identity, ordinaryDirectory(store, 'exports', options, false).identity)) invalid();
    const current: unknown = store.get('assets', proof.assetId); if (!record(current) || !isDeepStrictEqual(current.publication,proof)||!isPublishedProjectOutput(current,{projectId:store.projectId,assetId:proof.assetId,owner:proof.owner,targetKind:'exports'})) invalid();
  };
  const targetFile = path.join(store.projectDir, proof.relativePath); check();
  if (lstatSync(targetFile, {throwIfNoEntry: false})) throw new AppError('IDEMPOTENCY_CONFLICT', '导出文件已经存在，不能覆盖', 409);
  const relative = path.relative(store.tempDir, input.stageFile).split(path.sep).join('/'), stage = stagePath(store, {stageRelativePath: relative});
  validateManagedDirectory(path.dirname(stage),{root:store.tempDir,private:true});
  validateManagedFile(stage, {root: store.tempDir, private: true, maxBytes: proof.sizeBytes});
  const stageInfo = await hashFile(stage, proof, check, 'stage-hash'); check();
  const privateDirectory=roots(store,options,true).directory,restoreFile=path.join(privateDirectory,`restore-${proof.publicationId}.json`);
  const saved=readPrivateFile(restoreFile,{root:store.tempDir,maxBytes:32768,encoding:'utf8',allowMissing:true});
  let previous:Receipt|null=null;if(saved!==null){try{previous=receiptSchema.parse(JSON.parse(String(saved)));}catch{invalid();}if(!isDeepStrictEqual(previous.proof,proof))conflict();}
  if(previous&&previous.attempt>=16)throw new AppError('INVALID_MEDIA','本地恢复重试已达上限，请检查导出目录',409);
  const receipt:Receipt={version:1,proof,stageRelativePath:relative,stageIdentity:outputFileIdentity(stageInfo),rootIdentity:assertProjectOutputStore(store),directoryIdentity:directory.identity,
    mode:'copy',phase:'intent',targetIdentity:null,finalStats:null,attempt:(previous?.attempt??0)+1,abandoned:previous?[...previous.abandoned,previous.proof.relativePath]:[]};
  const writeRestore=():void=>{check();receiptSchema.parse(receipt);writePrivateFileAtomic(restoreFile,JSON.stringify(receipt),{root:store.tempDir,maxBytes:32768});syncDirectory(privateDirectory);check();};
  writeRestore();testHooks.get(store)?.fault?.('after_intent',proof);check();
  // Restoration has one frozen destination. Exclusive copying cannot claim a
  // concurrently recreated file, even if it contains exactly the same bytes.
  const target = await open(targetFile, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, ordinaryOutputMode);
  try {
    testHooks.get(store)?.fault?.('after_target_create',proof);check();
    const created=await target.stat({bigint:true});check();if(!created.isFile()||isProjectFileHeld(outputFileIdentity(created))||isAppLibraryHeld(outputFileIdentity(created)))invalid();
    receipt.targetIdentity=outputFileIdentity(created);receipt.phase='copying';writeRestore();testHooks.get(store)?.fault?.('after_target_identity',proof);check();
    await copyVerifiedStage(stage, stageInfo, targetFile, target, receipt.targetIdentity, proof, check,
      () => testHooks.get(store)?.fault?.('after_copy_chunk', proof));
  } finally {await target.close();}
  const {value} = await verifyStableFile(targetFile, {...proof, identity: receipt.targetIdentity!}, check, 'restore-receipt', async verification => {
    await readVerifiedBytes(targetFile, proof, check, verification, 'final-hash');
    syncDirectory(directory.directory);
    verification.current('final-sync');
    const reference = await referenceForPublishedMedia(store, targetFile, {sha256: proof.sha256, signal: options.signal,
      beforeEffect: () => {verification.current('reference');}});
    saveFinalStats(receipt, verification.current('reference'));
    receipt.phase = 'prepared';
    writeRestore();
    testHooks.get(store)?.fault?.('after_final', proof);
    verification.current('restore-receipt');
    // An explicit restore can bind a new target inode to the same frozen proof.
    const original = readReceipt(store, proof.owner, proof.assetId, options);
    if (original && isDeepStrictEqual(original.proof, proof)) {
      receipt.phase = 'registered';
      writeReceipt(store, receipt, options);
    }
    writeRestore();
    return reference;
  });
  return {...value, referenceRevision: 1, relativePath: proof.relativePath, publication: proof};
}
export async function restorePublishedProjectOutput(store:ProjectStore,input:{asset:Record<string,unknown>;stageFile:string},options:ProjectOutputOptions={}):Promise<PublishedProjectOutput>{
  try{return await restoreProjectOutputInside(store,input,options);}catch(error){return normalizeOutputIo(error);}
}
