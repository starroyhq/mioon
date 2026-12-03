import {createHash} from 'node:crypto';
import {closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync} from 'node:fs';
import type {BigIntStats} from 'node:fs';
import path from 'node:path';
import {isAppLibraryHeld} from './app-db/connection.ts';
import {isProjectFileHeld} from './project-file/held-files.ts';

export interface AppleDoubleProof {readonly stamp: string; readonly size: number; readonly sha256: string}

const companionPath = (file: string) => path.join(path.dirname(file), '._' + path.basename(file));
const stat = (file: string) => lstatSync(file, {bigint: true, throwIfNoEntry: false});
const identity = (info: BigIntStats) => [info.dev, info.ino, info.birthtimeNs].join(':');
const sameEpoch = (a: BigIntStats, b: BigIntStats | undefined) => b?.isFile() && b.nlink === 1n &&
  identity(a) === identity(b) && a.size === b.size && a.ctimeNs === b.ctimeNs && a.mtimeNs === b.mtimeNs;

export function hasAppleDouble(file: string): boolean {
  return process.platform === 'darwin' && stat(companionPath(file)) !== undefined;
}

/** Capture a stable identity and byte digest. The caller establishes ownership. */
export function captureAppleDouble(file: string): AppleDoubleProof | null {
  if (process.platform !== 'darwin') return null;
  const companion = companionPath(file);
  try {
    const original = stat(companion);
    if (!original?.isFile() || original.nlink !== 1n || original.size < 8n ||
        original.size > 64n * 1024n || realpathSync(companion) !== companion) return null;
    const fileIdentity = {dev: String(original.dev), ino: String(original.ino), birthtimeNs: String(original.birthtimeNs)};
    if (isProjectFileHeld(fileIdentity) || isAppLibraryHeld(fileIdentity)) return null;
    const fd = openSync(companion, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      if (!sameEpoch(original, fstatSync(fd, {bigint: true}))) return null;
      const bytes = Buffer.alloc(Number(original.size));
      for (let offset = 0; offset < bytes.length;) {
        const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
        if (!count) return null;
        offset += count;
      }
      if (bytes.readUInt32BE(0) !== 0x00051607 || bytes.readUInt32BE(4) !== 0x00020000 ||
          !sameEpoch(original, fstatSync(fd, {bigint: true})) || !sameEpoch(original, stat(companion))) return null;
      return {stamp: identity(original), size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex')};
    } finally {closeSync(fd);}
  } catch {return null;}
}

export function canRemoveAppleDouble(file: string, expected: AppleDoubleProof | null | undefined): boolean {
  if (!hasAppleDouble(file)) return true;
  if (!expected) return false;
  const current = captureAppleDouble(file);
  return current?.stamp === expected.stamp && current.size === expected.size && current.sha256 === expected.sha256;
}
