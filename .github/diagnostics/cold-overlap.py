from itertools import cycle
from pathlib import Path
import json
import os
import signal
import subprocess
import sys
import tempfile
import time

output = Path(sys.argv[1])
output.mkdir(parents=True, exist_ok=True)
writer = """
import os,sys,time
fd=os.open(sys.argv[1],os.O_CREAT|os.O_RDWR,0o600)
block=b'x'*65536
while True:
 for index in range(64):
  os.pwrite(fd,block,index*len(block))
  os.fdatasync(fd)
  time.sleep(0.002)
"""
orders = ('100,500,1500','500,1500,100','1500,100,500')
modes = ('baseline','deferred','drained')
variants = (('plain',12,modes), ('write-pressure',4,modes[:2]))
with tempfile.TemporaryDirectory(prefix='cold-overlap-', dir=os.environ['RUNNER_TEMP']) as work:
    work = Path(work)
    for load, count, choices in variants:
        for index in range(count):
            order = orders[index // 2 % len(orders)]
            flip = index % len(choices)
            for mode in choices[flip:]+choices[:flip]:
                name=f'{load}-{index+1:02d}-{mode}'
                root=work/name
                root.mkdir()
                env={k:v for k,v in os.environ.items() if k not in ('NODE_OPTIONS','NODE_PATH')}
                env.update(TMPDIR=str(root), MIOON_OVERLAP_MODE=mode, MIOON_OVERLAP_ORDER=order)
                background = []
                if load == 'write-pressure':
                    for n in range(2):
                        background.append(subprocess.Popen([sys.executable,'-c',writer,str(root/f'writer-{n}')]))
                started=time.monotonic()
                try:
                    with (output/(name+'.log')).open('w') as log:
                        result=subprocess.run(['node','--test','--test-reporter=tap','--test-timeout=600000',
                            'tests/project-format5-performance.test.ts'],stdout=log,stderr=subprocess.STDOUT,
                            env=env, timeout=150)
                    status=result.returncode
                except subprocess.TimeoutExpired:
                    status=124
                finally:
                    for process in background:
                        process.terminate()
                    for process in background:
                        process.wait(timeout=5)
                sample={'load':load,'round':index+1,'mode':mode,'order':order,'status':status,
                        'seconds':round(time.monotonic()-started,3),'loadAverage':os.getloadavg()}
                print(json.dumps(sample),flush=True)
                with (output/'runs.jsonl').open('a') as f:
                    f.write(json.dumps(sample)+'\n')
