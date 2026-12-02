import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';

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
