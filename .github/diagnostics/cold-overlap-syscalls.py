from pathlib import Path
import collections
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import time

output = Path(sys.argv[1])
output.mkdir(parents=True, exist_ok=True)
writer = """
import os,sys
fd=os.open(sys.argv[1],os.O_CREAT|os.O_RDWR,0o600)
block=b'x'*262144
while True:
 for index in range(16):
  os.pwrite(fd,block,index*len(block))
  os.fdatasync(fd)
"""
orders = ('100,500,1500','500,1500,100','1500,100,500')
variants = (
    ('disk-plain', 'baseline', False, False),
    ('disk-pressure', 'baseline', True, False),
    ('disk-deferred-pressure', 'deferred', True, False),
    ('memory-deferred-pressure', 'deferred', True, True),
)
event_prefix = '# {"study":"cold-overlap"'
syscall = re.compile(r'^(\d+\.\d+) (\w+)\(.*? <([0-9.]+)>$')
def file_kind(line):
    for name in ('project.mioon-journal','history.db-journal','cache.db-journal','project.mioon','history.db','cache.db'):
        if name in line:
            return name
    return 'other'
def analyze(log, logs, dest):
    by_pid = collections.defaultdict(list)
    for log_file in logs:
        pid = int(log_file.name.split('.')[-1])
        for line in log_file.read_text().splitlines():
            match = syscall.match(line)
            if match:
                stamp, call, elapsed = match.groups()
                if call == 'openat' and not any(name in line for name in ('-journal', '.mioon', 'history.', 'cache.')):
                    continue
                by_pid[pid].append((float(stamp)*1000, call, float(elapsed)*1000, file_kind(line)))
    with dest.open('w') as handle:
        for line in log.read_text().splitlines():
            if not line.startswith(event_prefix):
                continue
            row = json.loads(line[2:])
            for event in row['events']:
                if event['label']=='child-measure':
                    event=event['child']['events'][0]
                if event['label'] not in ('first-open','reopen','reopen-close','fixture','replica-cleanup','original-cleanup'):
                    continue
                start=event['epochMs']
                end=start+event['elapsedMs']
                calls=[(call,ms,kind) for stamp,call,ms,kind in by_pid[event['pid']] if stamp >= start and stamp < end]
                if calls:
                    buckets={}
                    for call,ms,kind in calls:
                        values=buckets.setdefault(f'{call}:{kind}',[])
                        values.append(ms)
                    event['callSummary']={k:{'count':len(values),'totalMs':round(sum(values),2),'maxMs':round(max(values),2)}
                                          for k,values in buckets.items()}
                print(json.dumps({'clips':row['total'],**event}),file=handle)

with tempfile.TemporaryDirectory(prefix='cold-syscalls-', dir=os.environ['RUNNER_TEMP']) as disk:
    disk = Path(disk)
    print(json.dumps({'cpuCount':len(os.sched_getaffinity(0)),
        'diskFs':subprocess.check_output(['findmnt','-no','FSTYPE','--target',disk],text=True).strip(),
        'memoryFs':subprocess.check_output(['findmnt','-no','FSTYPE','--target','/dev/shm'],text=True).strip()}),flush=True)
    for index in range(4):
        for variant, mode, pressure, memory in variants[index:]+variants[:index]:
            name=f'{index+1:02d}-{variant}'
            with tempfile.TemporaryDirectory(prefix='mioon-open-',dir='/dev/shm' if memory else disk) as fixture:
                trace= disk/'trace'
                trace.mkdir()
                env={key:value for key,value in os.environ.items() if key not in ('NODE_OPTIONS','NODE_PATH')}
                env.update(TMPDIR=fixture,MIOON_OVERLAP_MODE=mode,MIOON_OVERLAP_ORDER=orders[index%len(orders)])
                workers=[subprocess.Popen([sys.executable,'-c',writer,str(disk/f'writer-{n}')]) for n in range(4)] if pressure else []
                log=output/(name+'.log')
                started=time.monotonic()
                try:
                    with log.open('w') as f:
                        traced=subprocess.Popen(['strace','-ff','-ttt','-T','-y','-e',
                            'trace=openat,fsync,fdatasync,unlink,unlinkat,ftruncate,fcntl','-o',str(trace/'strace'),
                            'node','--test','--test-reporter=tap','--test-timeout=600000','tests/project-format5-performance.test.ts'],
                            stdout=f,stderr=subprocess.STDOUT,env=env,start_new_session=True)
                        try:
                            status=traced.wait(timeout=165)
                        except subprocess.TimeoutExpired:
                            os.killpg(traced.pid,signal.SIGKILL)
                            traced.wait()
                            status=124
                finally:
                    for process in workers:
                        process.terminate()
                    for process in workers:
                        process.wait(timeout=5)
                sample={'round':index+1,'variant':variant,'status':status,'seconds':round(time.monotonic()-started,2),
                        'loadAverage':os.getloadavg(),'ioPressure':Path('/proc/pressure/io').read_text().splitlines()[0]}
                print(json.dumps(sample),flush=True)
                with (output/'runs.jsonl').open('a') as f:
                    print(json.dumps(sample),file=f)
                analyze(log,list(trace.glob('strace.*')),output/(name+'.jsonl'))
                for file in trace.iterdir():
                    file.unlink()
                trace.rmdir()
