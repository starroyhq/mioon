import {lstatSync, realpathSync, statfsSync} from 'node:fs';
import {join, sep} from 'node:path';
import {AppError} from '../../contracts/src/app-error.ts';
import {PROJECT_OUTPUT_FOLDERS} from '../../contracts/src/project-output-publication.ts';
import {EXPORT_STAGING_DIRECTORY} from './output-artifact-storage.ts';
import type {ProjectStore} from './project-file/store.ts';
import {outputFileIdentity, sameOutputIdentity, verifyProjectOutputStore} from './project-output-owner.ts';

export type ExportVolumeLocation = 'staging' | 'output' | 'shared';
export interface ExportVolume {
  readonly device: bigint;
  readonly bytes: number | null;
}
export interface TimelineExportVolumes {
  readonly staging: ExportVolume;
  readonly output: ExportVolume;
}

export class ExportVolumeUnavailable extends AppError {
  readonly location: ExportVolumeLocation;
  constructor(location: ExportVolumeLocation) {
    super('PROJECT_UNAVAILABLE', '导出位置已改变，请重新打开项目', 409);
    this.location = location;
  }
}

export function readTimelineExportVolumes(store: ProjectStore, stageDirectory?: string): TimelineExportVolumes {
  const freeByDevice = new Map<bigint, number | null>();
  const volume = (root: string, name: string, location: 'staging' | 'output', work?: string): ExportVolume => {
    const unavailable = () => new ExportVolumeUnavailable(location);
    const check = (file: string) => {
      const stat = lstatSync(file, {bigint: true, throwIfNoEntry: false});
      if (stat && (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(file) !== file)) throw unavailable();
      return stat;
    };
    try {
      const directory = join(root, name), base = check(root), before = check(directory), workBefore = work ? check(work) : undefined;
      if (!base || work && (!before || !workBefore || !work.startsWith(directory + sep))) throw unavailable();
      const device = (workBefore ?? before ?? base).dev;
      if (!freeByDevice.has(device)) {
        let bytes: number | null = null;
        try {
          const info = statfsSync(work ?? (before ? directory : root), {bigint: true});
          const free = info.bavail * info.bsize;
          if (free >= 0n) bytes = Number(free > BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Number.MAX_SAFE_INTEGER) : free);
        } catch (error) {
          if (!['ENOSYS', 'ENOTSUP', 'EOPNOTSUPP'].includes(String((error as NodeJS.ErrnoException)?.code))) throw error;
        }
        freeByDevice.set(device, bytes);
      }
      const after = check(directory), baseAfter = check(root);
      const same = (a: typeof before, b: typeof before) => a && b
        ? sameOutputIdentity(outputFileIdentity(a), outputFileIdentity(b)) : a === b;
      if (!same(before, after) || !same(base, baseAfter) || work && !same(workBefore, check(work))) throw unavailable();
      return {device, bytes: freeByDevice.get(device)!};
    } catch {
      throw unavailable();
    }
  };
  try {
    const owner = verifyProjectOutputStore(store);
    const staging = volume(store.tempDir, EXPORT_STAGING_DIRECTORY, 'staging', stageDirectory);
    const output = volume(store.projectDir, PROJECT_OUTPUT_FOLDERS.exports, 'output');
    if (!sameOutputIdentity(owner, verifyProjectOutputStore(store))) throw new ExportVolumeUnavailable('shared');
    return {staging, output};
  } catch (error) {
    if (error instanceof ExportVolumeUnavailable) throw error;
    throw new ExportVolumeUnavailable('shared');
  }
}
