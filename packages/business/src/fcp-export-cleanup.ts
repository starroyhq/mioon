import {createHash} from 'node:crypto';
import {constants, lstatSync, readdirSync, realpathSync, rmdirSync, unlinkSync} from 'node:fs';
import type {BigIntStats} from 'node:fs';
import {open} from 'node:fs/promises';
import type {FileHandle} from 'node:fs/promises';
import path from 'node:path';
import {fcpCleanupJournalSchema, fcpCleanupTaskIdSchema} from '../../contracts/src/fcp-export-recovery.ts';
import type {Allocation, FcpCleanupJournal, FcpCopySourceProof, FcpFileProof, FileIdentity} from '../../contracts/src/fcp-export-recovery.ts';
import {ensurePrivateDirectory, readPrivateFile, removePrivateFile, validateManagedDirectory, writePrivateFileAtomic} from '../../contracts/src/private-storage.ts';
import {fcpFileIdentity, fcpSourceIdentity} from './fcp-export-plan.ts';
import {canRemoveAppleDouble} from './apple-double.ts';
import {syncCopiedDirectory} from './project-file/backup.ts';

const maxBytes = 2 * 1024 * 1024;
const journalName = /^([a-f0-9-]{36})\.json$/u;

export function createFcpCleanupJournals(localDir: string, projectId: string) {
  const root = path.join(localDir, 'fcpxml-recovery-v1');
  const file = (id: string) => {
    fcpCleanupTaskIdSchema.parse(id);
    return path.join(root, `${id}.json`);
  };
  return {
    list(): string[] {
      if (!validateManagedDirectory(root, {root: localDir, private: true, allowMissing: true})) return [];
      return readdirSync(root).flatMap(name => {
        const id = journalName.exec(name)?.[1];
        return id && fcpCleanupTaskIdSchema.safeParse(id).success ? [id] : [];
      });
    },
    read(id: string): FcpCleanupJournal | null {
      const raw = readPrivateFile(file(id), {root: localDir, maxBytes, allowMissing: true});
      if (raw === null) return null;
      const journal = fcpCleanupJournalSchema.parse(JSON.parse(raw.toString()));
      if (journal.projectId !== projectId || journal.exportId !== id) throw new TypeError('Export cleanup journal belongs to another task');
      return journal;
    },
    write(journal: FcpCleanupJournal): void {
      ensurePrivateDirectory(root, {create: true});
      const encoded = JSON.stringify(fcpCleanupJournalSchema.parse(journal));
      writePrivateFileAtomic(file(journal.exportId), encoded, {root: localDir, maxBytes});
      syncCopiedDirectory(root);
      syncCopiedDirectory(localDir);
    },
    remove(id: string): void {
      if (validateManagedDirectory(root, {root: localDir, private: true, allowMissing: true})) {
        removePrivateFile(file(id), {root: localDir, maxBytes});
        syncCopiedDirectory(root);
      }
    },
  };
}

function sameDirectory(expected: FileIdentity): boolean {
  const current = lstatSync(expected.path, {bigint: true, throwIfNoEntry: false});
  return !!current?.isDirectory() && fcpFileIdentity(current) === expected.stamp && realpathSync(expected.path) === expected.path;
}

const stat = (file: string) => lstatSync(file, {bigint: true, throwIfNoEntry: false});
const sameEpoch = (a: BigIntStats, b: BigIntStats | undefined) => b?.isFile() && b.nlink === 1n &&
  fcpFileIdentity(a) === fcpFileIdentity(b) && a.size === b.size && a.ctimeNs === b.ctimeNs && a.mtimeNs === b.mtimeNs;

type PermitSource = (source: FcpCopySourceProof, beforeEffect: () => void) => Promise<{file: string; check: () => void}>;

async function hashWithPrefix(fd: FileHandle, length: number, prefixLength: number, check: () => void) {
  const hash = createHash('sha256'), buffer = Buffer.allocUnsafe(1024 * 1024);
  let prefixSha256 = prefixLength === 0 ? hash.copy().digest('hex') : '';
  for (let offset = 0; offset < length;) {
    check();
    const end = offset < prefixLength ? prefixLength : length;
    const {bytesRead} = await fd.read(buffer, 0, Math.min(buffer.length, end - offset), offset);
    if (!bytesRead) throw new Error('FCP recovery file ended during verification');
    hash.update(buffer.subarray(0, bytesRead));
    offset += bytesRead;
    if (offset === prefixLength) prefixSha256 = hash.copy().digest('hex');
  }
  return {sha256: hash.digest('hex'), prefixSha256};
}

async function proveCopiedPrefix(source: FcpCopySourceProof, length: number, sha256: string,
  permitSource: PermitSource, checkBundle: () => void): Promise<(() => void) | null> {
  const media = await permitSource(source, checkBundle);
  const matches = (info: BigIntStats | undefined) =>
    info?.isFile() && fcpSourceIdentity(info) === source.stamp && info.size === BigInt(source.size);
  const check = () => {
    media.check();
    if (!matches(stat(media.file))) throw new Error('FCP recovery source changed');
  };
  check();
  const fd = await open(media.file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!matches(await fd.stat({bigint: true}))) return null;
    // Confirm the entire original, even where timestamps cannot distinguish
    // an in-place edit on FAT. Compute the comparison prefix in the same pass.
    const hashes = await hashWithPrefix(fd, source.size, length, check);
    if (hashes.sha256 !== source.sha256 || hashes.prefixSha256 !== sha256 || !matches(await fd.stat({bigint: true}))) return null;
    check();
    return check;
  } finally {await fd.close();}
}

async function removeProvenFile(file: string, proof: FcpFileProof, guard: () => boolean, permitSource: PermitSource): Promise<void> {
  if (!guard()) return;
  const initial = stat(file);
  if (!initial?.isFile() || initial.nlink !== 1n || fcpFileIdentity(initial) !== proof.stamp || realpathSync(file) !== file) return;
  if (initial.size < BigInt(proof.size)) return;
  const longer = initial.size > BigInt(proof.size);
  if (longer && (!proof.source || initial.size > BigInt(proof.source.size))) return;
  const check = () => {if (!guard()) throw new Error('FCP recovery directory changed');};
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!sameEpoch(initial, await fd.stat({bigint: true}))) return;
    const length = Number(initial.size);
    const {sha256, prefixSha256} = await hashWithPrefix(fd, length, proof.size, check);
    if (prefixSha256 !== proof.sha256) return;
    let checkSource: (() => void) | null = null;
    if (longer) {
      checkSource = await proveCopiedPrefix(proof.source!, length, sha256, permitSource, check);
      if (!checkSource) return;
    }
    if (!sameEpoch(initial, await fd.stat({bigint: true}))) return;
    checkSource?.();
    if (!guard() ||
        !canRemoveAppleDouble(file, proof.companion) || !sameEpoch(initial, stat(file))) return;
    unlinkSync(file);
  } finally {await fd.close();}
}

/** Without a matching per-entry journal an old package can only be removed if it is already empty. */
export async function clearFcpPackage(allocation: Allocation, journal: FcpCleanupJournal | null,
  permitSource: PermitSource, signal?: AbortSignal): Promise<'cleared' | 'retained' | 'pending'> {
  const {parent, bundle} = allocation;
  const available = () => !signal?.aborted && sameDirectory(parent);
  try {
    if (!available()) return 'pending';
    if (!lstatSync(bundle.path, {throwIfNoEntry: false})) return 'cleared';
    const withinBundle = () => available() && sameDirectory(bundle);
    if (!withinBundle()) return 'retained';
    const media = journal?.media;
    const withinMedia = () => withinBundle() && !!media && sameDirectory(media);
    for (const item of journal?.files ?? []) {
      try {await removeProvenFile(path.join(bundle.path, item.file), item, item.file.startsWith('Media/') ? withinMedia : withinBundle, permitSource);}
      catch { /* Leave a file that cannot be proved through its open descriptor. */ }
    }
    if (media && withinMedia() && readdirSync(media.path).length === 0 &&
        canRemoveAppleDouble(media.path, journal?.mediaCompanion) && withinMedia()) rmdirSync(media.path);
    if (!available()) return 'pending';
    if (!withinBundle() || readdirSync(bundle.path).length !== 0 ||
        !canRemoveAppleDouble(bundle.path, journal?.bundleCompanion) || !withinBundle()) return 'retained';
    rmdirSync(bundle.path);
    syncCopiedDirectory(parent.path);
    return 'cleared';
  } catch {
    try {return available() ? 'retained' : 'pending';}
    catch {return 'pending';}
  }
}
