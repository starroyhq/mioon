import json
from pathlib import Path
import sys

root = Path(sys.argv[1])
cases = [
    ('one-stall', 'baseline', False),
    ('one-stall', 'candidate', True),
    ('sustained-stall', 'candidate', False),
]
for case, variant, expected in cases:
    folder = root / case
    budgets = [json.loads(line) for line in (folder / f'01-ambient-{variant}.budgets.jsonl').read_text().splitlines()]
    rounds = [json.loads(line) for line in (folder / 'rounds.jsonl').read_text().splitlines()]
    trial = next(row for row in rounds if row['variant'] == variant)
    actual = {entry['name']: entry['passed'] for entry in budgets if entry['name'].startswith('cold open with ')}
    assert len(actual) == 3, (variant, case, actual)
    assert all(passed is expected for passed in actual.values()), (variant, case, actual)
    assert (trial['status'] == 0) is expected, (variant, case, trial['status'])
    print(case, variant, actual)
