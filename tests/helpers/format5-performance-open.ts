import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {closeSync, fdatasyncSync, fsyncSync, openSync} from 'node:fs';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {fileURLToPath} from 'node:url';
import {openProjectStore} from '../../packages/business/src/project-file/store.ts';
import {testEnv} from './test-env.ts';

export function format5PerformanceOpenOptions(root: string) {
  return {
    projectFile: path.join(root, 'project.mioon'),
    locate: () => ({localDir: path.join(root, 'records'), cacheDir: path.join(root, 'cache'), tempDir: path.join(root, 'temp')}),
  };
}

export function compileOpenSyncProbe(directory: string): string {
  const source = fileURLToPath(new URL('./format5-open-sync-probe.c', import.meta.url));
  const library = path.join(directory, 'open-sync-probe.so');
  execFileSync('cc', ['-shared', '-fPIC', '-O2', '-Wall', '-Wextra', '-Werror', '-o', library, source, '-ldl'], {env: testEnv()});
  return library;
}

export function countOpenSyncs(root: string, library: string) {
  const {NODE_OPTIONS: _options, NODE_PATH: _path, MIOON_TEST_OPEN_SYNC_PHASE: _phase, ...env} = testEnv();
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), root, 'count-syncs'], {
    env: {...env, LD_PRELOAD: library}, stdio: ['ignore', 'ignore', 'pipe', 'pipe'], timeout: 30_000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, 'the isolated Linux open sync probe must finish');
  const calls = result.output[3]?.toString('ascii') ?? '';
  assert.match(calls, /^fd[FD]+$/, 'probe must see both calibration calls and synchronous I/O from the SQLite open');
  const measured = calls.slice(2);
  return {fsync: [...measured].filter(call => call === 'F').length,
    fdatasync: [...measured].filter(call => call === 'D').length, total: measured.length};
}

function probeOpenSyncs(root: string): void {
  const options = format5PerformanceOpenOptions(root);
  const fd = openSync(options.projectFile, 'r+');
  // Prove both symbols are interposed. The parent rejects a missing handshake
  // or zero SQLite calls, so a broken probe cannot silently pass.
  process.env.MIOON_TEST_OPEN_SYNC_PHASE = 'calibrate';
  try {
    fsyncSync(fd);
    fdatasyncSync(fd);
  } finally {
    delete process.env.MIOON_TEST_OPEN_SYNC_PHASE;
    closeSync(fd);
  }
  process.env.MIOON_TEST_OPEN_SYNC_PHASE = 'open';
  try {
    const store = openProjectStore(options);
    delete process.env.MIOON_TEST_OPEN_SYNC_PHASE;
    store.close();
  } finally {
    delete process.env.MIOON_TEST_OPEN_SYNC_PHASE;
  }
}

async function measureFirstOpen(root: string): Promise<void> {
  if (!process.send) throw new Error('The parent process is required');
  const options = format5PerformanceOpenOptions(root);
  const go = once(process, 'message');
  process.send('ready');
  if ((await go)[0] !== 'open') throw new Error('Unexpected first-open command');
  const started = performance.now();
  const store = openProjectStore(options);
  const elapsed = performance.now() - started;
  store.close();
  process.send(elapsed, () => process.disconnect!());
}

if (import.meta.main) {
  const [root, mode] = process.argv.slice(2);
  if (!root) throw new Error('The persisted fixture is required');
  if (mode === 'count-syncs') probeOpenSyncs(root);
  else await measureFirstOpen(root);
}
