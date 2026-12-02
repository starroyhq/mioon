import {lstatSync, readdirSync, rmdirSync} from 'node:fs';
import path from 'node:path';
import {AppError} from '../../../../packages/contracts/src/app-error.ts';
import {projectCopyIntentSchema as copyIntentSchema} from '../../../../packages/contracts/src/project-copy-records.ts';
import type {ProjectCopyIntent} from '../../../../packages/contracts/src/project-copy-records.ts';
import {ensurePrivateDirectory} from '../../../../packages/contracts/src/private-storage.ts';
import {syncCopiedDirectory, validateProjectCopyStagingDirectory} from '../../../../packages/business/src/project-file/backup.ts';
import {requiresAllocatedProjectVolumeIdentity} from '../../../../packages/business/src/media-reference/location.ts';
import {fileIdentityOfStats} from '../../../../packages/business/src/app-db/identity.ts';
import {createCopyIntentFiles} from './copy-intent-files.ts';

const LIMIT = 2 * 1024 * 1024;
export type CopyIntent = ProjectCopyIntent;
export const copyFailure = (code: string, message: string, status = 409): AppError => new AppError(code, message, status);
export function copyIdentity(file: string): {dev: string; ino: string} | null {
  const info = lstatSync(file, {bigint: true, throwIfNoEntry: false});
  return info && !info.isSymbolicLink() && (info.isFile() || info.isDirectory()) ? fileIdentityOfStats(info) : null;
}
export function sameCopyIdentity(a: {dev: string; ino: string} | null, b: {dev: string; ino: string} | null): boolean {
  return a !== null && b !== null && a.dev === b.dev && a.ino === b.ino;
}
/** Old receipts stored only dev/ino for empty public placeholders. Leave
 * POSIX entries in place since those values can have been recycled. */
export function isWindowsCopyPlaceholder(file: string, identity: CopyIntent['placeholderIdentity']): boolean {
  if (process.platform !== 'win32' || !identity) return false;
  const info = lstatSync(file, {bigint: true, throwIfNoEntry: false});
  return !!info?.isFile() && info.size === 0n && info.nlink === 1n &&
    sameCopyIdentity(fileIdentityOfStats(info), identity);
}

/** A legacy stage on FAT or an unidentified volume has no proof of the
 * entries it owns. rmdir atomically refuses a nonempty directory, including
 * one populated during recovery. */
export async function recoverLegacyFatCopyStage(target: string, directory: string, identity: CopyIntent['stageDirectoryIdentity'],
  assertAllowed: () => void): Promise<'non-fat' | 'cleared' | 'retained'> {
  const needsAllocatedIdentity = await requiresAllocatedProjectVolumeIdentity(target);
  assertAllowed();
  if (!needsAllocatedIdentity) return 'non-fat';
  try {
    if (!lstatSync(directory, {throwIfNoEntry: false})) return 'cleared';
    const info = validateProjectCopyStagingDirectory(directory);
    if (!sameCopyIdentity(fileIdentityOfStats(info), identity)) return 'retained';
    rmdirSync(directory);
    syncCopiedDirectory(path.dirname(directory));
    return 'cleared';
  } catch {
    return 'retained';
  }
}

export function createCopyRecords(dataDir: string, assertAllowed: () => void) {
  const files = createCopyIntentFiles<CopyIntent>(dataDir, 'project-copies', LIMIT, assertAllowed, (raw, operation, requestId) => {
    const value = copyIntentSchema.parse(raw);
    if (value.operation !== operation || value.input.requestId !== requestId
      || value.stageDirectory !== null && (path.dirname(value.stageDirectory) !== path.dirname(value.input.projectFile)
        || !path.basename(value.stageDirectory).startsWith('.project-copy-'))) throw Error('intent binding');
    return value;
  }, ({fatStage: _stage, resumableFatCopy: _resume, retainedFatStage: _retained, ...legacy}) => legacy);
  const {root} = files;
  const read = (operation: CopyIntent['operation'], requestId: string): CopyIntent | null => {
    try {return files.read(operation, requestId);} catch (cause) {
      const error = copyFailure('PROJECT_COPY_INTENT_INVALID', '项目复制恢复记录无效，未更改源或目标。'); error.cause = cause; throw error;
    }
  };
  return {...files, read,
    list(): CopyIntent[] {
      if (!lstatSync(root, {throwIfNoEntry: false})) return [];
      ensurePrivateDirectory(root);
      return readdirSync(root).filter(name => /^(?:project\.duplicate|project\.save-as)-[a-f0-9-]{36}\.json$/u.test(name))
        .map(name => {
          const operation = name.startsWith('project.duplicate-') ? 'project.duplicate' : 'project.save-as';
          return read(operation, name.slice(operation.length + 1, -5))!;
        });
    },
  };
}
