from pathlib import Path
import json
import os
import re
import shutil
from statistics import median
import subprocess
import time
import platform
import sys

root = Path(sys.argv[1])
node = shutil.which('node')
def cpu_ticks():
    stats = Path('/proc/stat')
    return list(map(int, stats.read_text().splitlines()[0].split()[1:9])) if stats.exists() else None
(root/'metadata.json').write_text(json.dumps({'platform':platform.platform(),'cores':os.cpu_count(),
    'node':subprocess.check_output([node,'--version'],text=True).strip(),'load':'no synthetic background load'}))

def measure(mode, trial):
    env = os.environ.copy()
    env.pop('MIOON_PERF_RECORD_ONLY', None)
    env.pop('NODE_OPTIONS', None)
    env.pop('NODE_PATH', None)
    budgets = root / f'{mode}-{trial}.budgets.jsonl'
    env.update(MIOON_COLD_CONTROL=mode, MIOON_PERF_EVIDENCE=str(budgets))
    name = root / f'{mode}-{trial}.tap'
    load_before = os.getloadavg()
    cpu_before = cpu_ticks()
    start = time.monotonic()
    with name.open('w') as output:
        run = subprocess.run([node,'--import',str(root/'first-open-control.mjs'),'--test-reporter=tap',
            '--test-concurrency=1','tests/project-format5-performance.test.ts'],env=env,stdout=output,stderr=subprocess.STDOUT,timeout=180)
    wall = time.monotonic()-start
    load_after = os.getloadavg()
    cpu_after = cpu_ticks()
    ticks = [b-a for a,b in zip(cpu_before,cpu_after)] if cpu_before and cpu_after else None
    idle = ticks[3]*100/sum(ticks) if ticks and sum(ticks) else None
    text = name.read_text()
    samples = [json.loads(match) for match in re.findall(r'^# (\{"scope":"kernel-timeline-native-rows-with-terminal-fence".*)$',text,re.M)]
    assert [m['totalClips'] for m in samples]==[100,500,1500], (mode,trial,run.returncode)
    duration = float(re.findall(r'^# duration_ms ([\d.]+)$',text,re.M)[-1])
    first = [json.loads(line) for line in budgets.read_text().splitlines() if '"name":"first project open' in line]
    warm = [json.loads(line) for line in budgets.read_text().splitlines() if '"name":"cold open' in line]
    matches_expected = len(warm)==3 and all(case['passed'] for case in warm)
    if mode!='baseline':
        matches_expected = matches_expected and len(first)==3 and all(f['passed']==(mode!='all') for f in first)
    matches_expected = matches_expected and (run.returncode==0)==(mode!='all')
    values = {'mode':mode, 'trial':trial, 'status':run.returncode, 'fileDurationMs':duration,'wallSeconds':wall,
        'idlePct':idle,'loadBefore':load_before,'loadAfter':load_after,'independent':[
        {'clips':m['totalClips'],'p50':m['firstOpenMs'],'samples':m['firstOpenSamplesMs']} for m in samples if 'firstOpenMs' in m],
        'reopen':warm,'firstBudgets':first,'matchesExpected':matches_expected}
    with (root/'measure.jsonl').open('a') as output:
        output.write(json.dumps(values)+'\n')
    print(mode,trial,run.returncode,round(duration),[m.get('firstOpenSamplesMs') for m in samples],flush=True)
    return values

rows=[]
for trial in range(1,7):
    order=['baseline','candidate'] if trial%2 else ['candidate','baseline']
    for mode in order:
        rows.append(measure(mode,trial))
for trial in range(1,4):
    order=['single','all'] if trial%2 else ['all','single']
    for mode in order:
        rows.append(measure(mode,trial))
for mode in ('baseline','candidate','single','all'):
    selected=[row for row in rows if row['mode']==mode]
    print(mode,'testDurationMedianMs',round(median(v['fileDurationMs'] for v in selected),1),
        'wallMedianSeconds',round(median(v['wallSeconds'] for v in selected),3),
        'load1mMedian',round(median(v['loadBefore'][0] for v in selected),2))

assert all(row['matchesExpected'] for row in rows), [(row['mode'],row['trial']) for row in rows if not row['matchesExpected']]
