import json
import os
from pathlib import Path
import platform
import subprocess
import sys
import tempfile

output = Path(sys.argv[1])
output.mkdir(parents=True, exist_ok=True)
print(json.dumps({'cpuCount':len(os.sched_getaffinity(0)), 'system':platform.platform(),
     'diskFs':subprocess.check_output(['findmnt','-no','FSTYPE','--target',os.environ['RUNNER_TEMP']], text=True).strip()}))
writer = """
import os,sys
fd=os.open(sys.argv[1],os.O_CREAT|os.O_RDWR,0o600)
block=b'x'*262144
while True:
 for index in range(16):
  os.pwrite(fd,block,index*len(block))
  os.fdatasync(fd)
"""
command = ['node','--test','--test-reporter=tap','--test-timeout=600000','tests/project-format5-performance.test.ts']
def run(label, env):
    file = output/(label+'.log')
    with file.open('w') as log:
        result=subprocess.run(command, env=env, stdout=log, stderr=subprocess.STDOUT, timeout=160)
    print(json.dumps({'case':label,'code':result.returncode,'load':os.getloadavg()}),flush=True)
    return result.returncode,file.read_text()

with tempfile.TemporaryDirectory(prefix='cold-open-guard-',dir=os.environ['RUNNER_TEMP']) as temp:
    env={**os.environ,'TMPDIR':temp,'CI':'true'}
    for index in range(4):
        modes=['quiet','write-pressure'] if index%2==0 else ['write-pressure','quiet']
        for mode in modes:
            processes=[subprocess.Popen([sys.executable,'-c',writer,str(Path(temp)/f'writer-{n}')])
                       for n in range(4)] if mode=='write-pressure' else []
            try:
                status,log=run(f'{index+1:02d}-{mode}',env)
                assert status==0, '\n'.join(line for line in log.splitlines() if 'error:' in line or 'not ok' in line)
            finally:
                for process in processes:process.terminate()
                for process in processes:process.wait(timeout=10)

    helper=Path('tests/helpers/format5-performance-open.ts')
    original=helper.read_text()
    marker="  process.env.MIOON_TEST_OPEN_SYNC_PHASE = 'open';\n  try {"
    assert marker in original
    extra="""
    const extraFd = openSync(options.projectFile, 'r+');
    try { fsyncSync(extraFd); } finally { closeSync(extraFd); }
"""
    try:
        helper.write_text(original.replace(marker,marker+extra))
        status,log=run('injected-extra-sync',env)
        assert status==1 and all(f'open syncs with {size} clips: 9 > 8' in log for size in (100,500,1500))
    finally:
        helper.write_text(original)

    elapsed='if (root.startsWith("/dev/shm/")) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 440);'
    test=Path('tests/project-format5-performance.test.ts')
    source=test.read_text()
    timer='    const started = performance.now();\n    store = openProjectStore(options);'
    assert timer in source
    try:
        test.write_text(source.replace(timer,timer.replace('\n','\n    '+elapsed+'\n')))
        status,log=run('injected-reopen-delay',env)
        assert status==1 and all(f'tmpfs cold open with {size} clips' in log for size in (100,500,1500))
    finally:
        test.write_text(source)
    timer='  const started = performance.now();\n  const store = openProjectStore(options);'
    assert timer in original
    try:
        helper.write_text(original.replace(timer,timer.replace('\n','\n  '+elapsed+'\n')))
        status,log=run('injected-first-open-delay',env)
        assert status==1 and all(f'tmpfs first project open with {size} clips' in log for size in (100,500,1500))
    finally:
        helper.write_text(original)
