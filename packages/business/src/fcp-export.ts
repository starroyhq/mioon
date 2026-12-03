import {AsyncResource} from 'node:async_hooks';
import {createHash, randomUUID} from 'node:crypto';
import {constants, lstatSync, mkdirSync, openSync, closeSync, fstatSync, ftruncateSync, fsyncSync, realpathSync, statfsSync, writeSync} from 'node:fs';
import {open} from 'node:fs/promises';
import type {FileHandle} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {AppError} from '../../contracts/src/app-error.ts';
import {fcpExportGetOutputSchema, fcpExportResultSchema} from '../../contracts/src/fcp-export.ts';
import type {FcpExportError, FcpExportStartInput, FcpExportGetInput, FcpExportGetOutput, FcpExportPreviewInput, FcpExportCancelOutput, FcpExportCancelInput, FcpExportProgress, FcpExportResult} from '../../contracts/src/fcp-export.ts';
import type {Allocation, FcpCleanupJournal, FcpContentProof, FcpCopySourceProof, FcpFileProof, FileIdentity} from '../../contracts/src/fcp-export-recovery.ts';
import {FCPXML_EXPORT_TASK_KIND} from '../../contracts/src/project-registry.ts';
import type {FcpExportTask} from '../../contracts/src/project-registry.ts';
import type {AppOperationReceiptStore, OutsidePathConfirmationStore} from './app-db/stores.ts';
import {assertAgentTaskJobEffect, assertTaskEffectOrigin, bindAgentTaskJobInside, taskEffectOrigin} from './agent/task-effects-v2.ts';
import {fcpDisplayPath, fcpFileIdentity, FcpExportFailure, fcpMissingMarkdown, fcpSafeName, fcpSourceIdentity, planFcpExport} from './fcp-export-plan.ts';
import type {FcpMediaCopy, FcpSource} from './fcp-export-plan.ts';
import {serializeFcpXml} from './fcp-xml.ts';
import type {FcpXmlAsset} from './fcp-xml.ts';
import {discloseFcpExportTask, FCPXML_EXPORT_TASK_SQL} from './fcpxml-export-task.ts';
import {createProjectAssetReferenceServices} from './project-asset-references.ts';
import {createPreparedMediaFileFence} from './prepared-media-file.ts';
import {readFormat5TimelineRecord} from './project-file/format5-timeline.ts';
import type {ProjectStore} from './project-file/store.ts';
import {isFormat5Project} from './sequence-edit.ts';
import {clearFcpPackage, createFcpCleanupJournals} from './fcp-export-cleanup.ts';
import {captureAppleDouble, hasAppleDouble} from './apple-double.ts';

type Row = FcpExportTask & Pick<FcpExportGetOutput, 'result' | 'error'> & {cleanupPending?: true};
type Destination = {directory: FileIdentity; expires: number};
const zeroProgress = (): FcpExportProgress => ({files: 0, totalFiles: 0, bytes: 0, totalBytes: 0});
type Publication = Allocation & {xml: FileIdentity; result: FcpExportResult};
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
function fileIdentity(value: unknown): value is FileIdentity {
  return record(value) && typeof value.path === 'string' && path.isAbsolute(value.path) &&
    typeof value.device === 'string' && typeof value.inode === 'string' && typeof value.stamp === 'string';
}
function allocationShape(value: unknown): value is Allocation {
  return record(value) && fileIdentity(value.parent) && fileIdentity(value.bundle) &&
    path.dirname(value.bundle.path) === value.parent.path && path.extname(value.bundle.path) === '.fcpxmld';
}
function publicationShape(value: unknown): value is Publication {
  if (!record(value)) return false;
  const {xml, result} = value;
  return allocationShape(value) && fileIdentity(xml) &&
    xml.path === path.join(value.bundle.path, 'Info.fcpxml') && fcpExportResultSchema.safeParse(result).success;
}
const allocated = 'fcpxml.bundle.allocated';
const published = 'fcpxml.bundle.published';
const sameId = (a: FileIdentity, b: FileIdentity): boolean => a.path === b.path && a.stamp === b.stamp;
const errno = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;
const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const missing = (): AppError => new AppError('NOT_FOUND', '找不到 Final Cut Pro 导出任务。', 404);
const invalidDestination = (): AppError => new AppError('NOT_WRITABLE', '导出位置已失效，请重新选择。', 409);
const failed = (code: FcpExportError['code']): FcpExportFailure => new FcpExportFailure({code});

function inspect(file: string, kind: 'directory' | 'file'): FileIdentity {
  const info = lstatSync(file, {bigint: true});
  if ((kind === 'directory' ? !info.isDirectory() : !info.isFile()) || realpathSync(file) !== file) {
    throw failed('NOT_WRITABLE');
  }
  return {path: file, device: String(info.dev), inode: String(info.ino), stamp: fcpFileIdentity(info)};
}

function assertDirectory(expected: FileIdentity): void {
  try {if (sameId(inspect(expected.path, 'directory'), expected)) return;} catch (error) {
    if (!['ENOENT', 'EACCES', 'EPERM', 'ENOTDIR'].includes(errno(error) ?? '') && !(error instanceof FcpExportFailure)) throw error;
  }
  throw failed('NOT_WRITABLE');
}

function ensureProjectDestination(projectRoot: FileIdentity): FileIdentity {
  assertDirectory(projectRoot);
  const directory = path.join(projectRoot.path, '导出');
  if (!lstatSync(directory, {throwIfNoEntry: false}) && hasAppleDouble(directory)) throw failed('NOT_WRITABLE');
  try {mkdirSync(directory, {mode: 0o755});} catch (error) {if (errno(error) !== 'EEXIST') throw error;}
  assertDirectory(projectRoot);
  return inspect(directory, 'directory');
}

function reserveBundle(parent: FileIdentity, title: string): {allocation: Allocation; companion: FcpContentProof | null} {
  for (let suffix = 1; suffix <= 10_000; suffix++) {
    assertDirectory(parent);
    const bundle = path.join(parent.path, title + (suffix === 1 ? '' : ' ' + suffix) + '.fcpxmld');
    if (hasAppleDouble(bundle)) continue;
    try {mkdirSync(bundle, {mode: 0o700});} catch (error) {
      if (errno(error) === 'EEXIST') continue;
      throw error;
    }
    return {allocation: {parent, bundle: inspect(bundle, 'directory')}, companion: captureAppleDouble(bundle)};
  }
  throw failed('NOT_WRITABLE');
}

function fileRoom(directory: string, remaining: number): number {
  const {bavail, bsize} = statfsSync(directory, {bigint: true});
  const deficit = BigInt(remaining) - bavail * bsize;
  return deficit > 0n ? Number(deficit) : 0;
}

function errorView(error: unknown, parent: FileIdentity | undefined, remaining: number): FcpExportError {
  if (error instanceof FcpExportFailure) return error.detail;
  switch (errno(error)) {
    case 'ENOSPC': case 'EDQUOT': {
      let shortBytes: number | undefined;
      try {if (parent) shortBytes = fileRoom(parent.path, remaining) || undefined;} catch { /* The disk might have disappeared. */ }
      return {code: 'DISK_FULL', ...(shortBytes !== undefined && {values: {shortBytes}})};
    }
    case 'EACCES': case 'EPERM': case 'EROFS': case 'ENOTDIR': case 'ENOENT':
      return {code: 'NOT_WRITABLE'};
    default: return {code: 'EXPORT_FAILED'};
  }
}

const sourceFailure = (source: FcpSource): FcpExportFailure =>
  new FcpExportFailure({code: 'MEDIA_UNREADABLE', values: {file: path.basename(source.name.replaceAll('\\', '/'))}});

type FcpExportBoundary = 'allocated' | 'media-chunk' | 'missing.md' | 'manifest.json' | 'Info.fcpxml' | 'before-published';
const checkpointBytes = 16 * 1024 * 1024;

function openFcpOutput(file: string, relative: string, prove: (proof: FcpFileProof) => void, source?: FcpCopySourceProof) {
  if (hasAppleDouble(file)) throw failed('NOT_WRITABLE');
  const fd = openSync(file, 'wx', 0o644);
  const companion = captureAppleDouble(file);
  const hash = createHash('sha256');
  let size = 0;
  let recorded = -1;
  const record = () => {
    const current = fstatSync(fd, {bigint: true});
    if (current.nlink !== 1n || current.size !== BigInt(size)) return;
    const stamp = fcpFileIdentity(current);
    prove({file: relative, stamp, size, sha256: hash.copy().digest('hex'), companion, ...(source && {source})});
    recorded = size;
  };
  return {
    write(bytes: Buffer) {
      // Bind the allocated inode, including on FAT where the empty inode
      // can change on first allocation. The write replaces all allocated bytes.
      if (size === 0 && bytes.length) ftruncateSync(fd, 1);
      let offset = 0;
      while (offset < bytes.length) {
        const written = writeSync(fd, bytes, offset, bytes.length - offset, size);
        if (written === 0) throw failed('NOT_WRITABLE');
        hash.update(bytes.subarray(offset, offset + written));
        offset += written;
        size += written;
      }
      if (recorded < 0 || size - recorded >= checkpointBytes) record();
    },
    digest() {return hash.copy().digest('hex');},
    close() {
      try {if (recorded !== size) record();}
      finally {closeSync(fd);}
    },
    sync() {fsyncSync(fd);},
  };
}

async function copyFcpMedia(copy: FcpMediaCopy, destination: FileIdentity, buffer: Buffer, fence: () => void,
  sourceFence: () => void, prove: (proof: FcpFileProof) => void, written: (bytes: number) => void): Promise<void> {
  const {source} = copy;
  let input: FileHandle | undefined;
  let output: ReturnType<typeof openFcpOutput> | undefined;
  try {
    fence();
    sourceFence();
    try {
      input = await open(source.reference.file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const stats = await input.stat({bigint: true});
      if (!stats.isFile() || fcpSourceIdentity(stats) !== source.identity) throw sourceFailure(source);
    } catch {throw sourceFailure(source);}
    fence();
    sourceFence();
    assertDirectory(destination);
    const {assetId, referenceRevision, reference: {sizeBytes}} = source.reference;
    output = openFcpOutput(path.join(destination.path, copy.fileName), 'Media/' + copy.fileName, prove,
      {assetId, referenceRevision, size: sizeBytes, stamp: source.identity, sha256: copy.sha256});
    let left = sizeBytes;
    while (left > 0) {
      fence();
      sourceFence();
      const read = await input.read(buffer, 0, Math.min(left, buffer.length), null).catch(() => {throw sourceFailure(source);});
      if (!read.bytesRead) throw sourceFailure(source);
      fence();
      sourceFence();
      assertDirectory(destination);
      const bytes = buffer.subarray(0, read.bytesRead);
      output.write(bytes);
      written(read.bytesRead);
      left -= read.bytesRead;
    }
    const last = await input.stat({bigint: true}).catch(() => {throw sourceFailure(source);});
    if (fcpSourceIdentity(last) !== source.identity || output.digest() !== copy.sha256) throw sourceFailure(source);
    output.sync();
  } finally {
    try {output?.close();} finally {await input?.close();}
  }
}

export function createFcpExportServices(store: ProjectStore, options: {
  outsidePaths: Pick<OutsidePathConfirmationStore, 'list'>;
  receipts: AppOperationReceiptStore;
  assertMutationAllowed(): void;
  signal?: AbortSignal;
  freeSpaceShortfall?: typeof fileRoom;
  onOutputBoundary?: (point: FcpExportBoundary) => void;
}) {
  const references = createProjectAssetReferenceServices(store, {outsidePaths: options.outsidePaths});
  const active = new Map<string, {controller: AbortController; done: Promise<void>}>();
  const destinations = new Map<string, Destination>();
  const {db, projectId} = store;
  const journals = createFcpCleanupJournals(store.localDir, projectId);
  const owner = new AsyncResource('MioonFcpExport');
  let closing = false;
  let recovering: Promise<void> | undefined;
  const now = (): string => new Date().toISOString();
  const receiptKey = (id: string): string => projectId + ':' + id;
  const receiptDigest = (id: string): string => digest([store.projectFile, projectId, id]);
  const readAsset = (id: string): Record<string, unknown> | undefined => {
    const asset = store.get('assets', id) as Record<string, unknown> | null;
    return asset?.id === id && asset.projectId === projectId ? asset : undefined;
  };
  const permitRecoverySource = async (source: FcpCopySourceProof, beforeEffect: () => void) => {
    const {assetId, referenceRevision} = source;
    const {file} = await references.resolve(assetId, {expectedReferenceRevision: referenceRevision, beforeEffect});
    const fence = createPreparedMediaFileFence(store, file, {assetId, outsidePaths: options.outsidePaths, beforeEffect});
    return {file, check: () => {
      fence();
      if (readAsset(assetId)?.referenceRevision !== referenceRevision) throw failed('MEDIA_UNREADABLE');
    }};
  };
  function scope(id: string): void {
    if (id !== projectId) throw missing();
    if (!isFormat5Project(store)) throw new AppError('UNKNOWN_OPERATION', 'Final Cut Pro 导出仅适用于格式 5 项目。', 404);
  }
  function timelineBasis() {
    const timeline = readFormat5TimelineRecord(db, 'project');
    if (!timeline || timeline.projectId !== projectId) throw new AppError('NOT_FOUND', '找不到项目时间线。', 404);
    const project = store.get('projects', projectId) as {name?: unknown} | null;
    const projectName = typeof project?.name === 'string' ? project.name.replace(/\.fcpxmld$/iu, '') : 'Final Cut Pro';
    const destination = path.join(store.projectDir, '导出');
    return {timeline, projectName, destination};
  }
  const progressUpdate = (row: Row): void => {
    row.revision++;
    row.updatedAt = now();
    store.put('exports', row);
  };
  function readRow(id: string): Row {
    const value = store.get('exports', id);
    const task = discloseFcpExportTask(value, {id, projectId});
    if (!task) throw missing();
    const {result, error, cleanupPending} = value as Row;
    const output = fcpExportGetOutputSchema.safeParse({
      status: task.status, progress: task.progress,
      ...(task.status === 'done' ? {result} : task.status === 'failed' ? {error} : {}),
    });
    if (!output.success || task.status === 'done' && !output.data.result || task.status === 'failed' && !output.data.error) {
      throw new AppError('EXPORT_FAILED', '无法读取 Final Cut Pro 导出任务。', 409);
    }
    return {...task, ...output.data, ...(cleanupPending === true && {cleanupPending})};
  }
  function remember<T>(operation: string, id: string, response: T): void {
    options.receipts.write({operation, requestId: receiptKey(id), digest: receiptDigest(id), response, createdAt: now()});
  }
  function retained<T>(operation: string, id: string, shape: (value: unknown) => value is T): T | undefined {
    const receipt = options.receipts.read(operation, receiptKey(id));
    if (!receipt || receipt.digest !== receiptDigest(id)) return;
    return shape(receipt.response) ? receipt.response : undefined;
  }
  function forgetJournal(id: string): void {
    try {journals.remove(id);} catch { /* Recovery can retry removing a private journal. */ }
  }
  function finish(row: Row, terminal: {result: FcpExportResult} | {error: FcpExportError} | {cancelled: true}): void {
    row.status = 'result' in terminal ? 'done' : 'error' in terminal ? 'failed' : 'cancelled';
    if ('result' in terminal) row.result = terminal.result;
    else delete row.result;
    if ('error' in terminal) row.error = terminal.error;
    else delete row.error;
    progressUpdate(row);
  }

  async function run(row: Row, basis: ReturnType<typeof timelineBasis>, copyMedia: boolean, selected: FileIdentity | undefined, signal: AbortSignal): Promise<void> {
    let parent: FileIdentity | undefined;
    let allocation: Allocation | undefined;
    let journal: FcpCleanupJournal | null = null;
    let retainedPublication = false;
    const fence = (): void => {
      signal.throwIfAborted();
      options.assertMutationAllowed();
      assertAgentTaskJobEffect(db, 'export', row.id);
    };
    try {
      fence();
      const root = inspect(store.projectDir, 'directory');
      const plan = await planFcpExport({...basis, copyMedia, references, readAsset, signal, beforeEffect: fence});
      row.progress = {files: 0, totalFiles: plan.preview.mediaFiles, bytes: 0, totalBytes: plan.preview.mediaBytes};
      progressUpdate(row);
      fence();
      parent = selected ?? ensureProjectDestination(root);
      assertDirectory(parent);
      const shortBytes = (options.freeSpaceShortfall ?? fileRoom)(parent.path, row.progress.totalBytes);
      if (shortBytes > 0) throw new FcpExportFailure({code: 'DISK_FULL', values: {shortBytes}});
      const reserved = reserveBundle(parent, row.title);
      allocation = reserved.allocation;
      const tracking: FcpCleanupJournal = {version: 1, projectId, exportId: row.id, allocation, bundleCompanion: reserved.companion,
        media: null, mediaCompanion: null, files: []};
      journals.write(tracking);
      journal = tracking;
      // The released host uses its allocation receipt to recursively delete
      // the public bundle. A new in-flight export must never grant that authority.
      options.onOutputBoundary?.('allocated');
      const prove = (proof: FcpFileProof) => {
        const previous = tracking.files.findIndex(item => item.file === proof.file);
        if (previous < 0) tracking.files.push(proof);
        else tracking.files[previous] = proof;
        journals.write(tracking);
      };
      const {bundle} = allocation;
      const bundleFence = (): void => {fence(); assertDirectory(parent!); assertDirectory(bundle);};
      const assets = new Map<string, FcpXmlAsset>();
      const sourceFences = new Map<string, () => void>();
      for (const [id, asset] of plan.assets) {
        if (!asset.source) continue;
        const source = asset.source;
        const makeFence = () => createPreparedMediaFileFence(store, source.reference.file,
          {assetId: id, outsidePaths: options.outsidePaths, beforeEffect: fence});
        let checkFile: () => void;
        try {checkFile = makeFence();} catch {fence(); throw sourceFailure(source);}
        const check = (): void => {
          try {
            checkFile();
            if (readAsset(id)?.referenceRevision !== source.reference.referenceRevision ||
                fcpSourceIdentity(lstatSync(source.reference.file, {bigint: true})) !== source.identity) throw sourceFailure(source);
          } catch {fence(); throw sourceFailure(source);}
        };
        check();
        sourceFences.set(id, check);
      }
      const buffer = Buffer.allocUnsafe(plan.copies.length ? 1024 * 1024 : 0);
      if (copyMedia) {
        bundleFence();
        const media = path.join(bundle.path, 'Media');
        if (hasAppleDouble(media)) throw failed('NOT_WRITABLE');
        mkdirSync(media, {mode: 0o755});
        const destination = inspect(media, 'directory');
        tracking.media = destination;
        tracking.mediaCompanion = captureAppleDouble(media);
        journals.write(tracking);
        let lastProgress = Date.now();
        for (const copy of plan.copies) {
          await copyFcpMedia(copy, destination, buffer, bundleFence, sourceFences.get(copy.source.reference.assetId)!, prove, bytes => {
            row.progress.bytes += bytes;
            options.onOutputBoundary?.('media-chunk');
            if (Date.now() - lastProgress >= 250) {lastProgress = Date.now(); progressUpdate(row);}
          });
          row.progress.files++;
          progressUpdate(row);
        }
      }
      for (const [id, asset] of plan.assets) {
        const file = asset.bundleRelativePath ? path.join(bundle.path, asset.bundleRelativePath) : asset.source!.reference.file;
        assets.set(id, {...asset.metadata, fileUrl: pathToFileURL(file).href});
      }
      bundleFence();
      for (const check of sourceFences.values()) check();
      const manifest = {
        version: 1, fcpxmlVersion: '1.13', copyMedia, timeline: plan.preview.timeline,
        media: plan.copies.map(copy => ({file: 'Media/' + copy.fileName, sha256: copy.sha256, bytes: copy.source.reference.reference.sizeBytes})),
        missing: plan.preview.missing, approximations: plan.preview.approximations,
      };
      const write = (name: 'missing.md' | 'manifest.json' | 'Info.fcpxml', text: string): number => {
        bundleFence();
        const bytes = Buffer.from(text);
        const file = openFcpOutput(path.join(bundle.path, name), name, prove);
        try {file.write(bytes); file.sync();} finally {file.close();}
        options.onOutputBoundary?.(name);
        return bytes.length;
      };
      const written = write('missing.md', fcpMissingMarkdown(plan.preview))
        + write('manifest.json', JSON.stringify(manifest, null, 2) + '\n')
        + write('Info.fcpxml', serializeFcpXml({timeline: basis.timeline, projectName: row.title, assets}));
      const result = {bundleName: path.basename(bundle.path), displayPath: fcpDisplayPath(bundle.path),
        bytes: written + row.progress.totalBytes, missingCount: plan.preview.missing.length};
      const xml = inspect(path.join(bundle.path, 'Info.fcpxml'), 'file');
      options.onOutputBoundary?.('before-published');
      remember(published, row.id, {...allocation, xml, result});
      retainedPublication = true;
      finish(row, {result});
      forgetJournal(row.id);
    } catch (error) {
      // A terminal receipt protects a completed package even if the project
      // database failed to acknowledge its final status.
      if (retainedPublication) throw error;
      const cleanup = allocation ? await clearFcpPackage(allocation, journal, permitRecoverySource) : 'cleared';
      if (cleanup === 'pending') {
        row.cleanupPending = true;
        finish(row, {error: {code: 'NOT_WRITABLE'}});
        return;
      }
      if (cleanup === 'retained') finish(row, {error: {code: 'EXPORT_FAILED'}});
      else if (signal.aborted) finish(row, {cancelled: true});
      else finish(row, {error: errorView(error, parent, row.progress.totalBytes - row.progress.bytes)});
      forgetJournal(row.id);
    }
  }

  async function recoverPending(): Promise<void> {
    if (!isFormat5Project(store)) return;
    const interrupted = db.prepare(`SELECT id FROM exports WHERE projectId=? AND (${FCPXML_EXPORT_TASK_SQL})
        AND CASE WHEN json_valid(data) THEN json_extract(data,'$.status')='running' OR json_extract(data,'$.cleanupPending')=1 END`).all(projectId);
    let tracked: string[] = [];
    try {tracked = journals.list();} catch { /* A missing or unsafe proof grants no cleanup authority. */ }
    for (const id of new Set([...interrupted.map(record => String(record.id)), ...tracked])) {
      if (options.signal?.aborted) return;
      if (active.has(id)) continue;
      if (!discloseFcpExportTask(store.get('exports', id), {id, projectId})) continue;
      const row = readRow(id);
      const complete = retained(published, id, publicationShape);
      if (complete) {
        if (row.status !== 'done' || row.cleanupPending) {
          delete row.cleanupPending;
          finish(row, {result: complete.result});
        }
        forgetJournal(id);
        continue;
      }
      let journal: FcpCleanupJournal | null = null;
      try {journal = journals.read(id);} catch { /* Fall back to an empty legacy package only. */ }
      const partial = journal?.allocation ?? retained(allocated, id, allocationShape);
      const cleanup = partial ? await clearFcpPackage(partial, journal, permitRecoverySource, options.signal) : 'retained';
      if (options.signal?.aborted) return;
      const wasPending = row.cleanupPending;
      if (cleanup === 'pending') row.cleanupPending = true;
      else delete row.cleanupPending;
      if (row.status === 'running') finish(row, {error: {code: cleanup === 'pending' ? 'NOT_WRITABLE' : 'EXPORT_FAILED'}});
      else if (wasPending !== row.cleanupPending) {
        if (cleanup === 'retained' && row.status === 'failed') row.error = {code: 'EXPORT_FAILED'};
        progressUpdate(row);
      }
      if (cleanup !== 'pending') forgetJournal(id);
    }
  }

  function recover(): Promise<void> {
    if (closing) return Promise.resolve();
    if (!recovering) {
      recovering = recoverPending().finally(() => {recovering = undefined;});
      void recovering.catch(() => {});
    }
    return recovering;
  }

  function chooseDestination(input: {projectId: string; token: string; directory: string; device: string; inode: string}) {
    scope(input.projectId);
    let directory: FileIdentity;
    try {directory = inspect(input.directory, 'directory');} catch {throw invalidDestination();}
    if (directory.device !== input.device || directory.inode !== input.inode) throw invalidDestination();
    const time = Date.now();
    for (const [key, existing] of destinations) if (existing.expires <= time) destinations.delete(key);
    if (destinations.size >= 64) destinations.delete(destinations.keys().next().value!);
    destinations.set(input.token, {directory, expires: time + 30 * 60 * 1000});
    return {token: input.token, displayPath: fcpDisplayPath(directory.path)};
  }

  function completedBundle(input: FcpExportGetInput) {
    scope(input.projectId);
    if (readRow(input.exportId).status !== 'done') return null;
    const complete = retained(published, input.exportId, publicationShape);
    if (!complete) return null;
    try {
      assertDirectory(complete.parent);
      assertDirectory(complete.bundle);
      if (!sameId(inspect(complete.xml.path, 'file'), complete.xml)) return null;
    } catch {return null;}
    const {path: bundlePath, device, inode} = complete.bundle;
    return {path: bundlePath, device, inode};
  }

  async function preview(input: FcpExportPreviewInput, signal?: AbortSignal) {
    scope(input.projectId);
    const plan = await planFcpExport({...timelineBasis(), copyMedia: input.copyMedia, references, readAsset, signal, beforeEffect: assertTaskEffectOrigin});
    return plan.preview;
  }
  function start(input: FcpExportStartInput) {
    scope(input.projectId);
    if (input.requestId.length > 200 || input.name.length > 512) throw new AppError('VALIDATION_ERROR', '导出参数过长。', 400);
    if (closing || options.signal?.aborted) throw new AppError('EXPORT_FAILED', '项目正在关闭。', 503);
    if (taskEffectOrigin() && input.destination.kind !== 'project') throw new AppError('VALIDATION_ERROR', 'Mio 只能导出到项目的导出文件夹。', 400);
    const requestHash = digest([input.name, input.copyMedia, input.destination.kind, input.destination.kind === 'chosen' ? input.destination.token : null]);
    const accepted = db.prepare("SELECT resourceId,requestHash FROM idempotency WHERE scope='export.fcpxml.start' AND requestId=?").get(input.requestId);
    if (accepted) {
      if (accepted.requestHash !== requestHash) throw new AppError('IDEMPOTENCY_CONFLICT', '同一请求 ID 已用于不同内容。', 409);
      return {exportId: readRow(String(accepted.resourceId)).id};
    }
    const selected = input.destination.kind === 'chosen' ? destinations.get(input.destination.token) : undefined;
    if (input.destination.kind === 'chosen' && (!selected || selected.expires <= Date.now())) throw invalidDestination();
    if (active.size >= 4) throw new AppError('PROJECT_HOST_BUSY', '请等待正在运行的 Final Cut Pro 导出。', 409);
    const basis = timelineBasis();
    const id = randomUUID();
    const title = fcpSafeName(input.name.replace(/\.fcpxmld$/iu, ''), fcpSafeName(basis.projectName, 'Final Cut Pro'));
    const time = now();
    const row: Row = {id, projectId, requestId: input.requestId, title, mode: FCPXML_EXPORT_TASK_KIND,
      kind: FCPXML_EXPORT_TASK_KIND, status: 'running', progress: zeroProgress(), createdAt: time, updatedAt: time, revision: 1};
    let indexFailure: AppError | undefined;
    try {
      store.tx(() => {
        assertTaskEffectOrigin();
        store.put('exports', row);
        db.prepare("INSERT INTO idempotency VALUES('export.fcpxml.start',?,?,?)").run(input.requestId, requestHash, id);
        bindAgentTaskJobInside(db, 'export', id);
        return {exportId: id};
      });
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== 'BACKGROUND_TASK_INDEX_UNCERTAIN' ||
          db.prepare("SELECT resourceId FROM idempotency WHERE scope='export.fcpxml.start' AND requestId=?").get(input.requestId)?.resourceId !== id) throw error;
      // The project transaction committed, so the recorded task remains the
      // sole owner of this request even when the app index did not acknowledge it.
      indexFailure = error;
    }
    const controller = new AbortController();
    const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;
    const done = owner.runInAsyncScope(() => new Promise<void>(resolve => setImmediate(resolve))
      .then(() => run(row, basis, input.copyMedia, selected?.directory, signal)).finally(() => active.delete(id)));
    // The task's own terminal row is its outcome. Cancellation and drain
    // still await this exact promise when the storage owner fails.
    void done.catch(() => {});
    active.set(id, {controller, done});
    if (indexFailure) throw indexFailure;
    return {exportId: id};
  }
  function get(input: FcpExportGetInput): FcpExportGetOutput {
    scope(input.projectId);
    const {status, progress, result, error} = readRow(input.exportId);
    return {status, progress, ...(result && {result}), ...(error && {error})};
  }
  async function cancel(input: FcpExportCancelInput): Promise<FcpExportCancelOutput> {
    scope(input.projectId);
    const task = active.get(input.exportId);
    task?.controller.abort();
    await task?.done;
    const row = readRow(input.exportId);
    if (row.status === 'running') throw new AppError('EXPORT_FAILED', '导出任务的状态尚未恢复。', 409);
    return {status: row.status};
  }
  return {preview, start, get, cancel, chooseDestination, completedBundle, recover,
    isBusy: () => active.size > 0,
    async drain() {
      closing = true;
      const pending = [...active.values()];
      for (const task of pending) task.controller.abort();
      const results = await Promise.allSettled([...pending.map(task => task.done), recovering]);
      owner.emitDestroy();
      for (const outcome of results) if (outcome.status === 'rejected') throw outcome.reason;
    },
  };
}
