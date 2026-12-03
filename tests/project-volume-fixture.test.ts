import test from 'node:test';
import assert from 'node:assert/strict';
import {describeDiskImageFailure} from './helpers/project-volume-fixture.ts';

test('disk image command failures report exit status, elapsed time and bounded stderr', () => {
  const detail = describeDiskImageFailure('hdiutil create', {
    status: 1, signal: null, elapsedMs: 1101.4,
    stderr: Buffer.from('hdiutil: create failed\n' + 'x'.repeat(3000) + 'clipped details' + 'y'.repeat(3000) + 'disk arbitration error'),
  });
  assert.match(detail, /exit=1, signal=none, elapsed=1101 ms/u);
  assert.ok(detail.includes('hdiutil: create failed\\n'));
  assert.match(detail, /disk arbitration error/u);
  assert.doesNotMatch(detail, /clipped details|[\r\n]/u);
  assert.match(detail, /\(truncated\)/u);
  assert.ok(detail.length < 2200);
});

test('disk image diagnostics distinguish timeouts from normal nonzero exits', () => {
  const detail = describeDiskImageFailure('hdiutil detach', {
    status: null, signal: 'SIGTERM', elapsedMs: 20_002,
    error: new Error('spawnSync hdiutil ETIMEDOUT'), stderr: Buffer.alloc(0),
  });
  assert.match(detail, /exit=none, signal=SIGTERM, elapsed=20002 ms, error="spawnSync hdiutil ETIMEDOUT", stderr=""/u);
});
