import {setTimeout as delay} from 'node:timers/promises';
import {detectFatProjectVolume, isOnDarwinStartupDataVolume} from './media-reference/location.ts';
import {awaitProvider, operationCancelled} from './operation-lifecycle.ts';
import {projectStoreClosingSignal} from './project-file/store.ts';
import type {ProjectStore} from './project-file/store.ts';
import {assertProjectOutputStore, sameOutputIdentity} from './project-output-owner.ts';
import type {OutputFileIdentity} from './project-output-owner.ts';

const nativeProbeBudgetMs = 100;
const unknownRetryMs = 30_000;
interface VolumeProbe {
  readonly controller: AbortController;
  readonly foreground: Promise<boolean>;
  result?: boolean | null;
  retryAt: number;
}
const probes = new WeakMap<ProjectStore, VolumeProbe>();
const stopped = new WeakSet<ProjectStore>();

async function boundedNativeDecision(native: Promise<boolean | null>): Promise<boolean | null> {
  const timer = new AbortController();
  try {return await Promise.race([native, delay(nativeProbeBudgetMs, null, {signal: timer.signal})]);}
  finally {timer.abort();}
}

/** Begin cancellation before the host waits for its workers to drain. */
export function stopProjectOutputVolumeProbe(store: ProjectStore): void {
  stopped.add(store);
  probes.get(store)?.controller.abort();
  probes.delete(store);
}

export function outputNeedsPrivateCopy(store: ProjectStore, owner: OutputFileIdentity): Promise<boolean> {
  if (stopped.has(store)) throw operationCancelled();
  const closing = projectStoreClosingSignal(store);
  if (closing.aborted) throw operationCancelled();
  const cached = probes.get(store);
  if (cached && performance.now() < cached.retryAt) {
    return cached.result === undefined ? cached.foreground : Promise.resolve(cached.result !== false);
  }

  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, closing]);
  let releaseNative!: (result: boolean | null) => void;
  const native = new Promise<boolean | null>(resolve => {releaseNative = resolve;});
  const detected = detectFatProjectVolume(store.projectFile, {signal, beforeMountQuery: () => releaseNative(null)})
    .catch(() => null).then(result => {
      releaseNative(result);
      if (signal.aborted || probes.get(store) !== entry) return null;
      try {
        if (!sameOutputIdentity(owner, assertProjectOutputStore(store))) throw new Error('Project volume changed');
      } catch {
        controller.abort();
        probes.delete(store);
        return null;
      }
      entry.result = result;
      if (result === null) entry.retryAt = performance.now() + unknownRetryMs;
      return result;
    });

  // A matching startup device proves locality even when statfs cannot tell
  // the filesystem type. Other volumes may still be network-backed, so keep
  // their existing classification and write path.
  const local = isOnDarwinStartupDataVolume(owner.dev).then(local => local ? boundedNativeDecision(native) : detected);
  const foreground = awaitProvider(() => Promise.race([local, detected]), signal).then(result => result !== false);
  const entry: VolumeProbe = {controller, foreground, retryAt: Infinity};
  probes.set(store, entry);
  return foreground;
}
