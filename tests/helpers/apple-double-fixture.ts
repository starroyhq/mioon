import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {testEnv} from './test-env.ts';

export function nativeAppleDoubleFixture(file: string, value: string): string {
  const result = spawnSync('/usr/bin/xattr', ['-w', 'org.mioon.test-publication', value, file], {
    encoding: 'utf8', timeout: 10_000, env: testEnv(),
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const companion = path.join(path.dirname(file), '._' + path.basename(file));
  assert.ok(existsSync(companion), 'xattr must create a native FAT companion');
  return companion;
}

export function appleDoubleFixture(file: string): string {
  const companion = path.join(path.dirname(file), '._' + path.basename(file));
  if (!existsSync(companion)) {
    const bytes = Buffer.alloc(26);
    bytes.writeUInt32BE(0x00051607, 0);
    bytes.writeUInt32BE(0x00020000, 4);
    writeFileSync(companion, bytes, {flag: 'wx'});
  }
  return companion;
}

export function rewriteAppleDoubleFixture(companion: string): void {
  const bytes = readFileSync(companion);
  bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0xff;
  writeFileSync(companion, bytes, {flag: 'r+'});
}
