import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {inspectLocation} from '../packages/business/src/media-reference/location.ts';
import {describeDiskImageFailure, mountProjectVolumeFixture} from './helpers/project-volume-fixture.ts';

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

test('a FAT32 template copy mounts as msdos and preserves bytes across reattach', {
  skip: process.platform !== 'darwin' ? 'Requires macOS disk image tools' : false,
}, async t => {
  const volume = await mountProjectVolumeFixture(t, 'FAT32');
  assert.ok(volume);
  const file = path.join(volume.mount, 'test.bin');
  const bytes = Buffer.from('FAT32 fixture round trip');
  assert.equal((await inspectLocation(file)).fileSystem, 'msdos');
  await writeFile(file, bytes, {flag:'wx'});
  volume.detach();
  await volume.reattach();
  assert.equal((await inspectLocation(file)).fileSystem, 'msdos');
  assert.deepEqual(await readFile(file), bytes);
  volume.detach();

  const fresh = await mountProjectVolumeFixture(t, 'FAT32');
  assert.ok(fresh);
  assert.equal((await inspectLocation(fresh.mount)).fileSystem, 'msdos');
  await assert.rejects(readFile(path.join(fresh.mount, 'test.bin')), {code: 'ENOENT'});
});
