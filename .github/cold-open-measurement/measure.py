from contextlib import contextmanager
import argparse
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import time

p = argparse.ArgumentParser()
p.add_argument('--variants', default='baseline,candidate')
p.add_argument('--workers', type=int)
p.add_argument('--rounds', type=int, default=10)
p.add_argument('--conditions', default='ambient,loaded')
p.add_argument('--out', type=Path, required=True)
p.add_argument('--injection', choices=['single', 'sustained'])
p.add_argument('--record-only', action='store_true')
args = p.parse_args()
out = args.out.resolve()
out.mkdir(parents=True, exist_ok=True)
here = Path(__file__).resolve().parent
linux = platform.system() == 'Linux'
cores = sorted(os.sched_getaffinity(0)) if linux else list(range(os.cpu_count()))
workers = args.workers if args.workers is not None else len(cores)
node = shutil.which('node')
metadata = {
    'os': platform.platform(), 'cpu_count': len(cores), 'workers': workers,
    'node': subprocess.check_output([node, '--version'], text=True).strip(),
    'head': subprocess.check_output(['git','rev-parse','HEAD'], text=True).strip(),
    'runner_image': os.environ.get('ImageVersion'),
    'cpu_model': (
        next(line.partition(':')[2].strip() for line in Path('/proc/cpuinfo').read_text().splitlines() if line.startswith('model name'))
        if linux else subprocess.check_output(['sysctl', '-n', 'machdep.cpu.brand_string'], text=True).strip()),
}
(out / 'metadata.json').write_text(json.dumps(metadata, indent=2) + '\n')

def cpu_snapshot():
    if linux:
        return {
            'stat': [int(value) for value in Path('/proc/stat').read_text().splitlines()[0].split()[1:]],
            'load': os.getloadavg(),
            'cgroup': {name: Path('/sys/fs/cgroup', name).read_text().strip() for name in ('cpu.max', 'cpu.stat') if Path('/sys/fs/cgroup', name).exists()},
        }
    stats = subprocess.check_output(['top', '-l', '2', '-s', '1', '-n', '0'], text=True)
    return {'stats': [line for line in stats.splitlines() if line.startswith('CPU usage:')][-1], 'load': os.getloadavg()}

@contextmanager
def load(condition):
    children = []
    try:
        if condition == 'loaded':
            for i in range(workers):
                # One normal-priority Python spin loop per assigned logical CPU.
                command = ['python3', '-c', 'while True: pass']
                if linux:
                    command = ['taskset', '-c', str(cores[i % len(cores)])] + command
                children.append(subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
            time.sleep(0.5)
        yield
    finally:
        for child in children:
            child.terminate()
        for child in children:
            child.wait()

def run(variant, condition, i):
    env = {key: value for key, value in os.environ.items() if key not in ('NODE_PATH', 'NODE_OPTIONS', 'MIOON_PERF_RECORD_ONLY')}
    env.update(COLD_OPEN_VARIANT=variant, MIOON_PERF_EVIDENCE=str(out / f'{i:02}-{condition}-{variant}.budgets.jsonl'))
    if args.injection:
        env['COLD_OPEN_INJECTION'] = args.injection
    if args.record_only and not linux:
        # Only capture real wall and preserve actual budget result in evidence
        # even if APFS edit max outside this experiment spikes.
        env['MIOON_PERF_RECORD_ONLY'] = '1'
    test = [node, '--import', str(here / 'inspect-open.mjs'), '--test-reporter=tap', '--test-concurrency=1',
            'tests/project-format5-performance.test.ts']
    before = cpu_snapshot()
    with (out / f'{i:02}-{condition}-{variant}.tap').open('w') as tap:
        status = subprocess.run(test, env=env, stdout=tap, stderr=subprocess.STDOUT, timeout=180).returncode
    after = cpu_snapshot()
    content = tap.name
    observations = [json.loads(match.group(1)) for match in re.finditer(
        r'^# (\{"scope":"kernel-timeline-native-rows-with-terminal-fence".*)$', Path(content).read_text(), re.M)]
    record = {'round': i, 'variant': variant, 'condition': condition, 'status': status,
              'cpuBefore': before, 'cpuAfter': after, 'measurements': observations}
    with (out / 'rounds.jsonl').open('a') as f:
        f.write(json.dumps(record) + '\n')
    print(i, condition, variant, status, {item['totalClips']: item['coldOpenMs'] for item in observations}, flush=True)
    if len(observations) != 3:
        raise RuntimeError(f'missing measurements: {content}')

for i in range(1, args.rounds + 1):
    conditions = args.conditions.split(',')
    variants = args.variants.split(',')
    if i % 2 == 0:
        conditions.reverse()
        variants.reverse()
    for condition in conditions:
        with load(condition):
            for variant in variants:
                run(variant, condition, i)
