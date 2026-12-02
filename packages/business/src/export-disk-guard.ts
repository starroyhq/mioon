import {fstatSync} from 'node:fs';
import {dirname, sep} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {AppError} from '../../contracts/src/app-error.ts';
import {ExportVolumeUnavailable, readTimelineExportVolumes} from './export-volume-space.ts';
import type {ExportVolume, ExportVolumeLocation, TimelineExportVolumes} from './export-volume-space.ts';
import {mediaDiskWriteFailure} from './media-runtime.ts';
import {MEDIA_TERMINATION_POLICY} from './media-processes.ts';
import type {ProjectStore} from './project-file/store.ts';

const MiB = 1024 * 1024;
type Phase = 'prepare' | 'encoding' | 'merging' | 'publishing';
interface DiskDetails {
  readonly phase: Phase;
  readonly location: ExportVolumeLocation;
  readonly usedBytes: number;
  readonly availableBytes: number | null;
  readonly reserveBytes: number;
  readonly requiredBytes: number;
}

export class ExportDiskFailure extends AppError {
  declare details: DiskDetails;
  constructor(details: DiskDetails, unavailable = false) {
    super(unavailable ? 'EXPORT_DISK_SPACE_UNAVAILABLE' : 'EXPORT_DISK_SPACE_INSUFFICIENT',
      unavailable ? '无法确认导出位置的可用空间' : '导出位置的可用空间不足', 409, details);
  }
}

interface Demand {
  volume: ExportVolume;
  location: ExportVolumeLocation;
  usedBytes: number;
  remainingBytes: number;
  inFlightBytes: number;
}

export class ExportDiskBudget {
  readonly #active = new Map<object, readonly Demand[]>();

  others(owner: object, device: bigint, olderOnly: boolean): number {
    let bytes = 0;
    for (const [writer, demands] of this.#active) {
      if (writer === owner) {
        if (olderOnly) break;
        continue;
      }
      for (const demand of demands) if (demand.volume.device === device)
        bytes += demand.remainingBytes + demand.inFlightBytes;
    }
    return bytes;
  }

  set(owner: object, demands: readonly Demand[]): void { this.#active.set(owner, demands); }
  release(owner: object): void { this.#active.delete(owner); }
}

const hostBudget = new ExportDiskBudget();
interface Policy {
  readonly baseBytes: number;
  readonly burstBytes: number;
  readonly renderBytesPerSecond: number;
  readonly mergeBytesPerSecond: number;
  readonly renderPollMs: number;
  readonly mergePollMs: number;
}
const defaultPolicy: Policy = {
  baseBytes: 64 * MiB, burstBytes: 16 * MiB, renderBytesPerSecond: 64 * MiB, mergeBytesPerSecond: 256 * MiB,
  renderPollMs: 250, mergePollMs: 100,
};

export interface ExportDiskGuardOptions {
  readonly readVolumes?: (store: ProjectStore, stageDirectory?: string) => TimelineExportVolumes;
  readonly budget?: ExportDiskBudget;
  readonly policy?: Partial<Policy>;
}

interface FileUsage {size: number; allocated: number}
export type TrackExportStageFile = (fd: number) => {complete(): void; remove(): void};

export function createExportDiskGuard(store: ProjectStore, signal: AbortSignal, {
  readVolumes = readTimelineExportVolumes, budget = hostBudget, policy: overrides,
}: ExportDiskGuardOptions = {}) {
  const policy = {...defaultPolicy, ...overrides};
  const owner = {}, stop = new AbortController();
  const renderSignal = AbortSignal.any([signal, stop.signal]);
  const files = new Set<() => FileUsage>();
  let encodingWriters = 0;
  let phase: Phase = 'prepare', failure: ExportDiskFailure | undefined;
  let stageBytes = 0, outputBytes = 0, copyRemaining = 0, mp4Minimum = 0, copying = false;
  let devices: TimelineExportVolumes | undefined, volumes: TimelineExportVolumes | undefined, timer: NodeJS.Timeout | undefined;
  let stageDirectory: string | undefined, retainedStageBytes = 0;
  let lastPoll = -Infinity, lastGrowth = performance.now(), lastAllocated = 0, missed = 0;
  const growth: number[] = [];
  const pollMs = () => phase === 'prepare' || phase === 'encoding' ? policy.renderPollMs : policy.mergePollMs;
  const trackStageFile: TrackExportStageFile = fd => {
    let sealed: FileUsage | undefined;
    const read = () => {
      if (sealed) return sealed;
      const {size, blocks} = fstatSync(fd);
      return {size, allocated: Number.isFinite(blocks) ? blocks * 512 : size};
    };
    files.add(read);
    return {complete: () => { sealed = read(); }, remove: () => { files.delete(read); }};
  };

  function stopWith(error: ExportDiskFailure): never {
    failure ??= error;
    stop.abort(failure);
    throw failure;
  }

  function demands(current: TimelineExportVolumes): Demand[] {
    const native = phase !== 'publishing';
    const writers = phase === 'encoding' ? Math.max(encodingWriters, 1) : 1;
    const initialRate = phase === 'merging' ? policy.mergeBytesPerSecond : policy.renderBytesPerSecond;
    const stopSeconds = (pollMs() + MEDIA_TERMINATION_POLICY.graceMs + MEDIA_TERMINATION_POLICY.reapMs) / 1000;
    const inFlightBytes = native ? Math.ceil(Math.max(initialRate * writers, ...growth) * stopSeconds) + policy.burstBytes * writers : 0;
    const outputRemaining = phase === 'publishing' ? copyRemaining : mp4Minimum;
    const staging = {volume: current.staging, usedBytes: stageBytes, remainingBytes: 0, inFlightBytes, location: 'staging'} as const;
    const output = {volume: current.output, usedBytes: outputBytes, remainingBytes: outputRemaining, inFlightBytes: 0, location: 'output'} as const;
    if (current.staging.device !== current.output.device) return [staging, output];
    return [{...staging, location: 'shared', usedBytes: stageBytes + outputBytes, remainingBytes: outputRemaining,
      volume: {device: current.staging.device, bytes: current.staging.bytes === null || current.output.bytes === null
        ? null : Math.min(current.staging.bytes, current.output.bytes)}}];
  }

  function sample(force: boolean, entering: boolean, waiting: boolean): boolean {
    if (failure) throw failure;
    signal.throwIfAborted();
    const now = performance.now();
    if (!force && now - lastPoll < pollMs()) return true;
    lastPoll = now;
    try {
      const current = readVolumes(store, stageDirectory);
      for (const location of ['staging', 'output'] as const) {
        if (devices && devices[location].device !== current[location].device)
          throw new ExportVolumeUnavailable(location);
      }
      devices ??= current;
      volumes = current;
      if (current.staging.bytes === null || current.output.bytes === null && copying)
        throw new ExportVolumeUnavailable(current.staging.bytes === null ? 'staging' : 'output');
      stageBytes = retainedStageBytes;
      let allocated = 0;
      for (const read of files) {
        const file = read();
        stageBytes += file.size;
        allocated += file.allocated;
      }
      if (now - lastGrowth >= pollMs()) {
        growth.push(Math.max(0, allocated - lastAllocated) * 1500 / (now - lastGrowth));
        if (growth.length > 8) growth.shift();
        lastGrowth = now;
        lastAllocated = allocated;
      }
      missed = 0;
    } catch (error) {
      if (error instanceof ExportVolumeUnavailable && devices && volumes && !entering && ++missed === 1) return true;
      const location = error instanceof ExportVolumeUnavailable ? error.location : 'staging';
      const shared = devices && devices.staging.device === devices.output.device;
      return stopWith(new ExportDiskFailure({phase, location: shared ? 'shared' : location,
        usedBytes: shared ? stageBytes + outputBytes : location === 'output' ? outputBytes : stageBytes,
        availableBytes: null, reserveBytes: policy.baseBytes, requiredBytes: 0}, true));
    }
    const next = demands(volumes!);
    for (const demand of next) {
      const {volume, location, usedBytes, remainingBytes, inFlightBytes} = demand;
      if (volume.bytes === null) continue;
      // Other writers have already consumed the on-disk bytes. Only their
      // outstanding promises and the shared operating margin are outstanding.
      const others = budget.others(owner, volume.device, !entering);
      // The separate target is only observed until a copy is about to write.
      const reserveBytes = location === 'output' && !copying ? 0 : policy.baseBytes + inFlightBytes;
      const requiredBytes = remainingBytes + reserveBytes;
      if (volume.bytes >= requiredBytes + others) continue;
      if (waiting && volume.bytes >= requiredBytes) return false;
      return stopWith(new ExportDiskFailure({phase, location, usedBytes, availableBytes: volume.bytes,
        reserveBytes: reserveBytes + others, requiredBytes: requiredBytes + others}));
    }
    budget.set(owner, next);
    return true;
  }

  function arm(): void {
    clearInterval(timer);
    // Copy writes are driven by the host with an explicit check at each
    // chunk. Native writers run independently and need proactive sampling.
    if (phase === 'publishing') return;
    timer = setInterval(() => {
      try {sample(true, false, false);} catch {clearInterval(timer);}
    }, pollMs());
    timer.unref();
  }
  function bindStage(file: string, minimumMp4Bytes: number, completeBytes = 0): void {
    stageDirectory = dirname(file);
    mp4Minimum = minimumMp4Bytes;
    retainedStageBytes = completeBytes;
  }
  async function start(): Promise<void> {
    while (!sample(true, true, true)) await delay(pollMs(), undefined, {signal});
    arm();
  }

  function enter(next: Phase): void {
    phase = next;
    growth.length = 0;
    lastGrowth = performance.now();
    lastAllocated = [...files].reduce((sum, read) => sum + read().allocated, 0);
    sample(true, true, false);
    arm();
  }

  function openEncoder(): () => void {
    encodingWriters++;
    try {sample(true, true, false);} catch (error) {encodingWriters--; throw error;}
    return () => {encodingWriters--;};
  }

  function beforeCopy(remaining: number, written: number): void {
    const initial = written === 0;
    copying = true;
    copyRemaining = remaining;
    outputBytes = written;
    // Reusing the last sample avoids double counting bytes written since it:
    // keep the original promise until the next observation sees those bytes.
    const near = volumes?.output.bytes !== null &&
      (volumes?.output.bytes ?? 0) < remaining + policy.baseBytes + 16 * MiB;
    sample(initial || near || remaining === 0, initial, false);
  }

  function errorFor(error: unknown): unknown {
    if (signal.aborted) return error;
    if (failure) return failure;
    // Use real errno evidence here, rather than treating every failed native
    // operation (or the host shutting down) as a full disk.
    let cause = error;
    for (let depth = 0; depth < 4 && cause instanceof Error; depth++) {
      const code = (cause as NodeJS.ErrnoException).code;
      if (code === 'ENOSPC' || code === 'EDQUOT' || phase !== 'publishing' && mediaDiskWriteFailure(cause)) {
        const path = (cause as NodeJS.ErrnoException).path;
        const output = phase === 'publishing' && (path ? path.startsWith(store.projectDir + sep) : copying);
        stageBytes = retainedStageBytes;
        for (const read of files) {
          try { stageBytes += read().size; } catch { /* The original errno still identifies the failure. */ }
        }
        let current: TimelineExportVolumes | undefined;
        try { current = readVolumes(store, stageDirectory); } catch { /* Preserve the confirmed errno. */ }
        const shared = devices && devices.staging.device === devices.output.device;
        const availableBytes = current?.[output ? 'output' : 'staging'].bytes ?? null;
        return new ExportDiskFailure({phase, location: shared ? 'shared' : output ? 'output' : 'staging',
          usedBytes: shared ? stageBytes + outputBytes : output ? outputBytes : stageBytes,
          availableBytes, reserveBytes: policy.baseBytes, requiredBytes: output ? copyRemaining : 0});
      }
      cause = cause.cause;
    }
    return error;
  }

  return {renderSignal, bindStage, start, enter, check: () => sample(true, false, false), openEncoder, beforeCopy, trackStageFile, errorFor,
    stopPolling: () => clearInterval(timer), release: () => {clearInterval(timer); budget.release(owner);}};
}

export type ExportDiskGuard = ReturnType<typeof createExportDiskGuard>;
