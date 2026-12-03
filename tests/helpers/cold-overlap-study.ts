import {closeSync, fsyncSync, openSync, readFileSync, readdirSync} from 'node:fs';
import path from 'node:path';
import {performance, PerformanceObserver} from 'node:perf_hooks';
import {DatabaseSync} from 'node:sqlite';

const events: {elapsedMs: number; label: string; [key: string]: unknown}[] = [];
const gc: {start: number; elapsed: number}[] = [];
const observer = new PerformanceObserver(list => {
  for (const entry of list.getEntries()) gc.push({start: entry.startTime, elapsed: entry.duration});
});
observer.observe({entryTypes: ['gc']});
const read = (file: string) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const metric = (file: string, name: string) => Number(read(file).match(new RegExp('^' + name + ' (\\d+)', 'm'))?.[1] ?? 0);
const pressure = (name: string) => Number(read('/proc/pressure/' + name).match(/^some .* total=(\d+)/m)?.[1] ?? 0);

export function sampleOverlap() {
  const [scheduled = 0, runnable = 0] = read('/proc/thread-self/schedstat').trim().split(/\s+/).map(Number);
  const {user, system} = process.threadCpuUsage();
  const {voluntaryContextSwitches: voluntary, involuntaryContextSwitches: involuntary,
    minorPageFault: minorFault, majorPageFault: majorFault} = process.resourceUsage();
  return {cpuMs: (user + system) / 1000, scheduledMs: scheduled / 1e6, runnableMs: runnable / 1e6,
    ioPressureMs: pressure('io') / 1000, cpuPressureMs: pressure('cpu') / 1000,
    readBytes: metric('/proc/self/io', 'read_bytes:'), writeBytes: metric('/proc/self/io', 'write_bytes:'),
    dirtyKiB: Number(read('/proc/meminfo').match(/^Dirty:\s+(\d+)/m)?.[1] ?? 0),
    voluntary, involuntary, minorFault, majorFault};
}

export function event(label: string, started: number, before: ReturnType<typeof sampleOverlap>, extra: Record<string, unknown> = {}) {
  const finished = performance.now();
  const after = sampleOverlap();
  const delta = Object.fromEntries(Object.keys(before).map(key => [key, after[key as keyof typeof after] - before[key as keyof typeof before]]));
  events.push({label, pid: process.pid, epochMs: performance.timeOrigin + started, start: started, elapsedMs: finished - started, ...delta, ...extra});
}

export function flushFixture(root: string): void {
  for (const entry of readdirSync(root, {withFileTypes: true})) {
    if (entry.isDirectory()) flushFixture(path.join(root, entry.name));
    else if (entry.isFile()) {
      const fd = openSync(path.join(root, entry.name), 'r');
      try { fsyncSync(fd); } finally { closeSync(fd); }
    }
  }
  const fd = openSync(root, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

// Observe PRAGMA/journal and other SQLite phase durations without changing SQL.
const nativeExec = DatabaseSync.prototype.exec;
let slowSql: {op: string; ms: number}[] = [];
DatabaseSync.prototype.exec = function(sql: string) {
  const started = performance.now();
  try { return nativeExec.call(this, sql); }
  finally {
    const ms = performance.now() - started;
    if (ms >= 12) slowSql.push({op: sql.match(/^(PRAGMA\s+\w+(?:\.\w+)?|\w+)/i)?.[1] ?? 'sql', ms});
  }
};
export const takeSlowSql = () => { const result = slowSql; slowSql = []; return result; };
export const takeTrace = () => ({events: events.splice(0), gc: gc.splice(0)});
