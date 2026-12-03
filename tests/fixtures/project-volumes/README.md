# FAT32 test image

`fat32-mbr-prefix.img.gz` contains the populated sectors of a blank 128 MiB MBR image created by macOS DiskImages. No test has mounted or written to the template. The fixture expands it to its original size with a zero-filled tail and gives the primary and backup FAT32 boot sectors the same fresh volume serial before mounting each copy.

To regenerate on macOS, run from this directory in Bash. The script checks the MBR partition and FAT32 boot records before saving the prefix.

```bash
set -euo pipefail
scratch=$(mktemp -d /private/tmp/mioon-fat32-template.XXXXXX)
trap 'rm -rf "$scratch"' EXIT
mkdir -m 700 "$scratch/home" "$scratch/tmp"
export HOME="$scratch/home" CFFIXED_USER_HOME="$scratch/home" TMPDIR="$scratch/tmp"
hdiutil create -size 128m -fs 'MS-DOS FAT32' -volname MIOONTEST \
  -layout MBRSPUD -type UDIF "$scratch/blank.dmg"
hdiutil convert "$scratch/blank.dmg" -format UDTO -o "$scratch/blank.cdr"
python3 - "$scratch/blank.cdr" <<'PY'
import gzip
import pathlib
import struct
import sys

size = 128 * 1024 * 1024
sector = 512
raw = pathlib.Path(sys.argv[1]).read_bytes()
assert len(raw) >= size and not any(raw[size:])
assert raw[510:512] == b'\x55\xaa' and raw[450] in (0x0b, 0x0c)
boot = struct.unpack_from('<I', raw, 454)[0] * sector
backup = boot + struct.unpack_from('<H', raw, boot + 50)[0] * sector
last = (len(raw[:size].rstrip(b'\0')) + sector - 1) // sector * sector
prefix = bytearray(raw[:last])
for start in (boot, backup):
    assert prefix[start + 82:start + 90] == b'FAT32   '
    struct.pack_into('<I', prefix, start + 67, 0)
pathlib.Path('fat32-mbr-prefix.img.gz').write_bytes(gzip.compress(bytes(prefix), mtime=0))
PY
```
