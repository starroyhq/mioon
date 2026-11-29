#!/bin/bash
set -euo pipefail
suite_dir=.github/cold-open-measurement
report_dir="$RUNNER_TEMP/cold-open-evidence"
mkdir -p "$report_dir"
python3 "$suite_dir/measure.py" --out "$report_dir/matrix"
python3 "$suite_dir/measure.py" --variants baseline,candidate --rounds 1 --conditions ambient --injection single --out "$report_dir/one-stall"
python3 "$suite_dir/measure.py" --variants candidate --rounds 1 --conditions ambient --injection sustained --out "$report_dir/sustained-stall"
python3 "$suite_dir/verify-controls.py" "$report_dir"
