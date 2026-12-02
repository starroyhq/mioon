import {createHash} from 'node:crypto';
import {lstatSync, readdirSync, rmdirSync} from 'node:fs';
import path from 'node:path';
import {ensurePrivateDirectory, readPrivateFile, validateManagedDirectory, writePrivateFileAtomic} from '../../../../packages/contracts/src/private-storage.ts';
import {syncCopiedDirectory} from '../../../../packages/business/src/project-file/backup.ts';

type CopyIntentKey = {operation: string; input: {requestId: string}; phase: string; stageDirectory: string | null;
  digest: string; projectId: string; contentToken: string};
type CopyIntentStage = {stageDirectory: string | null; stageDirectoryIdentity: unknown};
const workGuard = 'continuation-v1';
const key = (operation: string, requestId: string) => `${operation}-${requestId}`;
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const exists = (file: string) => Boolean(lstatSync(file, {throwIfNoEntry: false}));
const isPreparation = ({phase}: CopyIntentKey) => ['prepared', 'captured', 'abandoned'].includes(phase);
const isUnpublishedTemplate = ({operation, phase}: CopyIntentKey) =>
  operation === 'project.template.instantiate' && (phase === 'ready' || phase === 'records-published');

/** The released reader scans only the legacy receipt directories. A pending
 * continuation never gives it authority over a stage on the project volume.
 * It also skips cleanup of private work with an unrecognized child. */
export function createCopyIntentFiles<T extends CopyIntentKey>(dataDir: string, namespace: string, maxBytes: number, assertAllowed: () => void,
  decode: (raw: unknown, operation: T['operation'], requestId: string) => T, legacyFields: (value: T) => CopyIntentStage) {
  const root = path.join(dataDir, namespace);
  const continuations = path.join(dataDir, 'project-copy-continuations-v1', namespace);
  const maxContinuationBytes = 2 * maxBytes + 256;
  const work = (operation: string, requestId: string) => path.join(root, key(operation, requestId));
  const primary = (operation: string, requestId: string) => `${work(operation, requestId)}.json`;
  const sidecar = (operation: string, requestId: string) => path.join(continuations, `${key(operation, requestId)}.json`);
  const readPrimary = (operation: T['operation'], requestId: string): Buffer | null => {
    const bytes = readPrivateFile(primary(operation, requestId), {root, maxBytes, allowMissing: true});
    if (bytes === null || Buffer.isBuffer(bytes)) return bytes;
    throw Error('invalid copy intent bytes');
  };
  const legacyView = (value: T) => {
    const fields = legacyFields(value);
    // The old template installer can rename an entire prepared directory. Only
    // expose a result once that directory has already been published.
    if (isUnpublishedTemplate(value)) {
      return {...fields, phase: 'captured', stageDirectory: null, stageDirectoryIdentity: null,
        stageIdentity: null, historyIdentity: null, recordsIdentity: null, placeholderIdentity: null,
        directoryPlaceholderIdentity: null, response: null};
    }
    return isPreparation(value) ? {...fields, stageDirectory: null, stageDirectoryIdentity: null} : fields;
  };
  const readEntries = (operation: T['operation'], requestId: string) => {
    const saved = readPrivateFile(sidecar(operation, requestId), {root: continuations, maxBytes: maxContinuationBytes, encoding: 'utf8', allowMissing: true});
    if (saved === null) return [];
    const envelope = JSON.parse(String(saved));
    if (envelope?.version !== 1 || Object.keys(envelope).length !== 2 || !Array.isArray(envelope.records)
      || envelope.records.length === 0 || envelope.records.length > 2) throw Error('invalid copy continuation');
    const records: unknown[] = envelope.records;
    const entries = records.map(entry => {
      if (!entry || typeof entry !== 'object' || !('intent' in entry) || !('primarySha256' in entry)
        || Object.keys(entry).length !== 2) throw Error('invalid copy continuation entry');
      const intent = decode(entry.intent, operation, requestId), serialized = JSON.stringify(intent);
      const primaryBytes = Buffer.from(JSON.stringify(legacyView(intent))), primarySha256 = digest(primaryBytes);
      if (Buffer.byteLength(serialized) > maxBytes || entry.primarySha256 !== primarySha256) throw Error('invalid copy continuation binding');
      return {primarySha256, primaryBytes, intent};
    });
    if (entries.length === 2 && entries[0]!.primarySha256 === entries[1]!.primarySha256) throw Error('ambiguous copy continuation');
    return entries;
  };

  const readContinuation = (raw: Buffer, operation: T['operation'], requestId: string): T | null => {
    try {
      const sha256 = digest(raw);
      return readEntries(operation, requestId).find(entry => entry.primarySha256 === sha256 && raw.equals(entry.primaryBytes))?.intent ?? null;
    } catch {
      // Corruption, absence and a changed primary all provide zero proof.
      return null;
    }
  };

  const write = (value: T): void => {
    assertAllowed();
    const {operation, input: {requestId}} = value;
    const intent = decode(value, operation, requestId);
    const serialized = JSON.stringify(intent);
    if (Buffer.byteLength(serialized) > maxBytes) throw Error('copy intent exceeds its safe size limit');
    const legacy = JSON.stringify(legacyView(intent));
    ensurePrivateDirectory(root, {create: true});
    const target = primary(operation, requestId), previous = readPrimary(operation, requestId);
    const directory = work(operation, requestId), guard = path.join(directory, workGuard);
    const legacyBytes = Buffer.from(legacy);
    const guarded = exists(guard) && previous !== null && readContinuation(previous, operation, requestId) !== null;
    if (legacy !== serialized || guarded) {
      const entries = readEntries(operation, requestId);
      if (entries.some(entry => entry.intent.projectId !== intent.projectId || entry.intent.contentToken !== intent.contentToken
        || entry.intent.digest !== intent.digest)) throw Error('copy continuation belongs to another request');
      if ((isPreparation(intent) || isUnpublishedTemplate(intent)) && !guarded) {
        ensurePrivateDirectory(guard, {create: true});
        syncCopiedDirectory(directory);
        syncCopiedDirectory(root);
      }
      ensurePrivateDirectory(continuations, {create: true});
      // A crash between these writes can leave the previous primary in
      // place. Keep its exact proof alongside the next one until then.
      const primarySha256 = digest(legacyBytes), previousDigest = previous === null ? null : digest(previous);
      const records = entries.filter(entry => entry.primarySha256 === previousDigest && entry.primarySha256 !== primarySha256
        && previous?.equals(entry.primaryBytes)).map(entry => ({primarySha256: entry.primarySha256, intent: entry.intent}));
      records.push({primarySha256, intent});
      const record = JSON.stringify({version: 1, records});
      writePrivateFileAtomic(sidecar(operation, requestId), record, {root: continuations, maxBytes: maxContinuationBytes});
      syncCopiedDirectory(continuations);
      syncCopiedDirectory(path.dirname(continuations));
      syncCopiedDirectory(dataDir);
    }
    if (!previous?.equals(legacyBytes)) {
      writePrivateFileAtomic(target, legacyBytes, {root, maxBytes});
      syncCopiedDirectory(root);
    }
  };

  return {root, work, write,
    read(operation: T['operation'], requestId: string): T | null {
      if (!exists(primary(operation, requestId))) return null;
      const bytes = readPrimary(operation, requestId);
      if (bytes === null) throw Error('missing copy intent');
      const saved = decode(JSON.parse(bytes.toString('utf8')), operation, requestId);
      if (JSON.stringify(legacyFields(saved)) !== JSON.stringify(saved)) {
        // Older 0.5.1 test builds wrote the continuation inline.
        try {write(saved);} catch { /* Keep the validated draft readable and retry migration on the next access. */ }
        return saved;
      }
      const continuation = readContinuation(bytes, operation, requestId);
      if (continuation) return continuation;
      if (isPreparation(saved) && saved.stageDirectory === null && saved.phase !== 'abandoned'
        && exists(path.join(work(operation, requestId), workGuard))) {
        const abandoned = {...saved, phase: 'abandoned'};
        try {write(abandoned);} catch { /* The in-memory tombstone still keeps this request from touching the protected work. */ }
        return abandoned;
      }
      return saved;
    },
    authorizeWorkCleanup(value: T, known: readonly string[]): boolean {
      const {operation, input: {requestId}} = value, directory = work(operation, requestId);
      if (readdirSync(directory).some(name => !known.includes(name) && name !== workGuard)) return false;
      const guard = path.join(directory, workGuard);
      if (!exists(guard)) return true;
      const raw = readPrimary(operation, requestId);
      if (raw === null) return false;
      const continuation = readContinuation(raw, operation, requestId);
      if (!continuation || JSON.stringify(continuation) !== JSON.stringify(decode(value, operation, requestId))) return false;
      validateManagedDirectory(guard, {root, private: true});
      rmdirSync(guard);
      return true;
    },
  };
}
