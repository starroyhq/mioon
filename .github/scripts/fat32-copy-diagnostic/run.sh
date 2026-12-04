#!/bin/bash
set -euo pipefail
umask 077
base=/private/tmp/mioon-fat32-copy-source-final
mkdir -p "$base" artifacts/fat32-copy-diagnostic
out=$(cd artifacts/fat32-copy-diagnostic && pwd)
run=$(mktemp -d "$base/runner.XXXXXX")
mkdir "$run/home" "$run/tmp"
readonly helper=.github/scripts/fat32-copy-diagnostic
export HOME="$run/home" CFFIXED_USER_HOME="$run/home" TMPDIR="$run/tmp"
export MIOON_CHANNEL=development MIOON_REQUIRE_PROJECT_VOLUME_FIXTURES=1 TZ=UTC
unset NODE_OPTIONS NODE_PATH

capture_pid=
filter_pid=
mount_pid=
cleanup() {
  if [[ -s "$run/fs-usage.pid" ]]; then
    read -r traced < "$run/fs-usage.pid"
    if [[ "$traced" =~ ^[1-9][0-9]*$ ]]; then
      sudo -n /bin/kill -TERM "$traced" 2>/dev/null || true
    fi
  fi
  if [[ -n "$capture_pid" ]]; then wait "$capture_pid" 2>/dev/null || true; fi
  if [[ -n "$filter_pid" ]]; then wait "$filter_pid" 2>/dev/null || true; fi
  if [[ -n "$mount_pid" ]]; then kill "$mount_pid" 2>/dev/null || true; wait "$mount_pid" 2>/dev/null || true; fi
  /sbin/mount | awk -v prefix="$run/" 'index($3,prefix)==1 {print $3}' > "$run/mounts-left"
  while IFS= read -r mount; do
    [[ "$mount" == "$run/"* ]] || continue
    /usr/bin/hdiutil detach "$mount" > "$run/detach.log" 2>&1 ||
      /usr/bin/hdiutil detach -force "$mount" > "$run/detach.log" 2>&1 || return 1
  done < "$run/mounts-left"
  if /sbin/mount | awk -v prefix="$run/" 'index($3,prefix)==1 {found=1} END {exit !found}'; then
    printf 'cleanup=volume-still-mounted\n' >> "$out/platform.log"
    return 1
  fi
  if [[ -n "${historical:-}" ]]; then git -C "$repo" worktree remove --force "$historical" || true; fi
  rm -rf "$run"
}
trap cleanup EXIT

{
  printf 'macos=%s\nbuild=%s\narchitecture=%s\nnode=%s\n' \
    "$(sw_vers -productVersion)" "$(sw_vers -buildVersion)" "$(uname -m)" "$(node --version)"
} > "$out/platform.log"

repo=$(pwd)
historical="$run/historical"
git worktree add --detach "$historical" 6feb1a02aa6f2035f1c2bd9e91f53727c0fb03b1
(cd "$historical" && pnpm install --frozen-lockfile)
(cd "$historical" && git apply "$repo/$helper/instrument.patch")

mkfifo "$run/kernel.fifo"
: > "$run/fs-usage.pid"
python3 "$helper/filter.py" kernel < "$run/kernel.fifo" > "$out/kernel-events.tsv" &
filter_pid=$!
sudo -n /bin/sh -c 'echo "$$" > "$1"; exec /usr/bin/fs_usage -w -f filesys -t 1850' \
  sh "$run/fs-usage.pid" > "$run/kernel.fifo" 2> "$run/fs-usage.err" &
capture_pid=$!
for ((waited=0; waited<10; waited++)); do
  [[ -s "$run/fs-usage.pid" ]] && break
  /bin/kill -0 "$capture_pid" 2>/dev/null || break
  sleep 0.2
done
if [[ -s "$run/fs-usage.pid" ]] && /bin/kill -0 "$capture_pid" 2>/dev/null; then
  printf 'fs_usage=start-requested\n' >> "$out/platform.log"
else
  printf 'fs_usage=unavailable\n' >> "$out/platform.log"
fi

(
  for ((poll=0; poll<180; poll++)); do
    driver=$(/sbin/mount | awk -v prefix="$run/" '
      index($3,prefix)==1 && /\(msdos,/ {
        print "fat32_driver=" (/, fskit[,)]/ ? "fs-kit" : "no-fskit-flag")
        print "fat32_noatime=" (/, noatime[,)]/ ? "yes" : "no")
        exit
      }')
    if [[ -n "$driver" ]]; then printf '%s\n' "$driver" >> "$out/platform.log"; break; fi
    sleep 0.25
  done
) &
mount_pid=$!

for ((i=1; i<=48; i++)); do
  label=$(printf '%02d' "$i")
  raw="$run/sample-$label.log"
  mode=main
  source_tree="$repo"
  if (( i % 2 == 0 )); then mode=exact-410; source_tree="$historical"; fi
  format=FAT32
  trace_level=boundary
  if (( (i - 1) / 4 % 2 == 1 )); then trace_level=detailed; fi
  rename_mode=file
  if (( (i - 1) / 2 % 2 == 1 )); then rename_mode=directory; fi
  mode="$mode-$format-$rename_mode-$trace_level"
  touch "$out/capture-$label.jsonl"
  printf 'sample=%s\tmode=%s\tstart_utc=%s\n' "$label" "$mode" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> "$out/windows.tsv"
  status=0
  (cd "$source_tree" && /usr/bin/env "MIOON_FAT32_STAT_TRACE=$out/capture-$label.jsonl" "MIOON_FAT32_STAT_MODE=$trace_level" "MIOON_FAT32_RENAME_MODE=$rename_mode" node --test --test-concurrency=1 --test-reporter=tap --test-timeout=120000 \
    --test-name-pattern="^${format} project copies publish the complete allocated file and recover the original request$" \
    tests/project-copy-startup-recovery.test.ts) > "$raw" 2>&1 || status=$?
  printf 'sample=%s\tend_utc=%s\n' "$label" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> "$out/windows.tsv"
  python3 "$helper/filter.py" sample "$i" "$mode" "$status" "$raw" | tee -a "$out/samples.jsonl"
  awk '/^# FAT boundary [a-z-]+ [0-9]+$/ {print $4, $5}' "$raw" > "$out/boundary-$label.tsv"
  rm -f "$raw"
done

{
  cat "$out/platform.log"
  python3 - "$out/samples.jsonl" "$out/kernel-events.tsv" <<'PY'
from collections import Counter
from pathlib import Path
import json, sys
counts = Counter(json.loads(line)['outcome'] for line in Path(sys.argv[1]).read_text().splitlines())
print("samples=" + str(sum(counts.values())))
for outcome, count in sorted(counts.items()):
    print(outcome + "=" + str(count))
print("filtered-kernel-events=" + str(len(Path(sys.argv[2]).read_text().splitlines())))
PY
} | tee -a "$GITHUB_STEP_SUMMARY"
