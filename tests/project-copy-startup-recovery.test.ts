import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {startServer, type ServerOptions} from './helpers/test-server.ts';
import {copyIdentity, createCopyRecords} from '../apps/server/src/project-host/copy-records.ts';
import {createCopyActionRecords} from '../apps/server/src/project-host/copy-action-records.ts';
import {inspectCopiedProjectFile} from '../packages/business/src/project-file/backup.ts';
import {openAppLibrary} from '../packages/business/src/app-db/index.ts';
import {fileIdentityOfStats} from '../packages/business/src/app-db/identity.ts';
import {isProjectFileHeld} from '../packages/business/src/project-file/index.ts';
import {AppError} from '../packages/contracts/src/app-error.ts';
import {failProjectMountRead, mountProjectVolumeFixture, projectWriteVolumeFixture} from './helpers/project-volume-fixture.ts';
import {testEnv} from './helpers/test-env.ts';

const token = 'synthetic-copy-startup-token';
type Family = 'duplicate' | 'copy-to';
function readCopyIntent(dataDir: string, operation: 'project.duplicate' | 'project.copy-to', requestId: string) {
  const intent = operation === 'project.duplicate' ? createCopyRecords(dataDir, () => {}).read(operation, requestId)
    : createCopyActionRecords(dataDir, () => {}).read(operation, requestId);
  assert.ok(intent && (intent.operation === 'project.duplicate' || intent.operation === 'project.copy-to'));
  return intent;
}
async function fixture(t: TestContext, family: Family, phase: 'captured' | 'ready' = 'captured') {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(tmpdir()), 'copy-startup-'));
  const dataDir = path.join(root, 'app'), targetDir = path.join(root, 'targets'); fs.mkdirSync(targetDir);
  const options: ServerOptions = {dataDir, port: 0, token};
  const stop = (point: string) => {if (point === phase) throw Error('stop before startup recovery');};
  let server: Awaited<ReturnType<typeof startServer>> | undefined = await startServer({...options,
    projectCopyBoundaryForTest: stop, projectCopyActionBoundaryForTest: stop});
  t.after(async () => {await server?.close(); fs.rmSync(root, {recursive: true, force: true});});
  const source = await server.projectEntries.create({name: 'Original'});
  const original = fs.readFileSync(source.projectFile), stamp = inspectCopiedProjectFile(source.projectFile);
  const requestId = randomUUID(), projectFile = path.join(targetDir, 'Copy.mioon');
  if (family === 'duplicate') {
    assert.ok(server.projectEntries.duplicate);
    await assert.rejects(server.projectEntries.duplicate({projectId: source.projectId, requestId, projectFile}), /stop before startup recovery/u);
  } else {
    assert.ok(server.projectEntries.copyTo);
    await assert.rejects(server.projectEntries.copyTo({sourceProjectId: source.projectId, sourceFile: source.projectFile,
      sourceIdentity: source.fileIdentity, sourceStamp: {contentSequence: stamp.contentSequence, contentToken: stamp.contentToken}, requestId, projectFile}), /stop before startup recovery/u);
  }
  const operation = family === 'duplicate' ? 'project.duplicate' as const : 'project.copy-to' as const;
  const record = path.join(dataDir, family === 'duplicate' ? 'project-copies' : 'project-copy-actions', `${operation}-${requestId}.json`);
  let intent = JSON.parse(fs.readFileSync(record, 'utf8'));
  if (phase === 'captured') {
    const stage = fs.mkdtempSync(path.join(targetDir, '.project-copy-'));
    fs.writeFileSync(path.join(stage, 'project.mioon'), 'owned incomplete stage');
    intent = {...intent, stageDirectory: stage, stageDirectoryIdentity: copyIdentity(stage)};
    fs.writeFileSync(record, JSON.stringify(intent));
  }
  await server.close(); server = undefined;
  return {options, source, original, record, intent, projectFile, operation, requestId,
    read: () => JSON.parse(fs.readFileSync(record, 'utf8')),
    async restart() {assert.equal(server, undefined); server = await startServer(options); return server;},
    async close() {await server?.close(); server = undefined;},
    unchanged() {assert.deepEqual(fs.readFileSync(source.projectFile), original); assert.equal(fs.existsSync(projectFile), false);},
  };
}
async function listening(server: Awaited<ReturnType<typeof startServer>>): Promise<void> {
  const response = await fetch(server.url + '/api/rpc', {method: 'POST', headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json'},
    body: JSON.stringify({operation: 'project.list', input: {}})});
  assert.equal(response.status, 200); const result = await response.json() as {ok: boolean}; assert.equal(result.ok, true);
}

test('an interrupted copy primary write still reads the previous bound continuation',
  {skip: process.platform === 'win32' ? 'Injects the POSIX atomic rename' : false}, async t => {
  const f = await fixture(t, 'duplicate'), dataDir = f.options.dataDir!;
  const files = createCopyRecords(dataDir, () => {}), intent = files.read('project.duplicate', f.requestId);
  assert.ok(intent?.stageDirectory);
  files.write(intent);
  const previous = fs.readFileSync(f.record), next = {...intent, phase: 'abandoned' as const, retainedFatStage: true as const};
  assert.equal(f.read().stageDirectory, null);
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (...args: Parameters<typeof fs.renameSync>) => {
    if (String(args[1]) === f.record) throw Error('interrupt primary write after syncing the continuation');
    return rename(...args);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => files.write(next), {reason: 'IO_ERROR'});
    assert.deepEqual(fs.readFileSync(f.record), previous);
    assert.deepEqual(files.read('project.duplicate', f.requestId), intent);
  } finally {t.mock.restoreAll(); syncBuiltinESMExports();}
  files.write(next);
  assert.deepEqual(files.read('project.duplicate', f.requestId), next);
});

for (const damage of ['missing', 'changed primary', 'corrupt'] as const) {
  test(`a ${damage} copy continuation preserves unproved stages after inline draft migration`, async t => {
    const f = await fixture(t, 'duplicate'), dataDir = f.options.dataDir!, stage = f.intent.stageDirectory as string;
    const file = path.join(stage, 'project.mioon'), identity = (entry: string) => {
      const info = fs.lstatSync(entry, {bigint: true});
      return {...fileIdentityOfStats(info), birthtimeNs: String(info.birthtimeNs)};
    };
    const fatStage = {directory: identity(stage), file: identity(file)};
    fs.writeFileSync(f.record, JSON.stringify({...f.intent, resumableFatCopy: true, fatStage}));
    assert.deepEqual(readCopyIntent(dataDir, 'project.duplicate', f.requestId).fatStage, fatStage);
    const primary = JSON.stringify({...f.intent, stageDirectory: null, stageDirectoryIdentity: null});
    assert.equal(fs.readFileSync(f.record, 'utf8'), primary);
    const work = f.record.slice(0, -'.json'.length), privateFile = path.join(work, 'source', 'unproved');
    fs.writeFileSync(privateFile, 'preserve private stage');
    const sidecar = path.join(dataDir, 'project-copy-continuations-v1', 'project-copies', path.basename(f.record));
    if (damage === 'missing') fs.unlinkSync(sidecar);
    if (damage === 'changed primary') fs.writeFileSync(f.record, primary + '\n');
    if (damage === 'corrupt') {
      fs.writeFileSync(sidecar, '{broken');
      const files = createCopyRecords(dataDir, () => {});
      assert.throws(() => files.write({...f.intent, resumableFatCopy: true, fatStage}));
      assert.equal(fs.readFileSync(sidecar, 'utf8'), '{broken');
    }
    const server = await f.restart(); await listening(server);
    assert.equal(f.read().phase, 'abandoned');
    await assert.rejects(server.projectEntries.duplicate!({projectId: f.source.projectId, requestId: f.requestId, projectFile: f.projectFile}),
      {code: 'PROJECT_COPY_INTERRUPTED'});
    assert.equal(fs.readFileSync(file, 'utf8'), 'owned incomplete stage');
    assert.equal(fs.readFileSync(privateFile, 'utf8'), 'preserve private stage');
    f.unchanged();
  });
}

for (const family of ['duplicate', 'copy-to'] as const) {
  for (const code of ['EROFS', 'EACCES', 'EPERM'] as const) {
    test(`${family} captured cleanup ${code} does not block startup and retries its abandoned stage`, async t => {
      const f = await fixture(t, family), stage = f.intent.stageDirectory as string, remove = fs.rmSync;
      let attempts = 0;
      t.mock.method(fs, 'rmSync', (...args: Parameters<typeof fs.rmSync>) => {
        if (String(args[0]) === stage) {attempts++; throw Object.assign(Error('synthetic unavailable staging directory'), {code});}
        return remove(...args);
      });
      syncBuiltinESMExports();
      try {
        await listening(await f.restart()); assert.equal(attempts, 1);
        assert.equal(f.read().phase, 'abandoned'); assert.equal(f.read().projectId, f.intent.projectId);
        assert.equal(fs.existsSync(stage), true); f.unchanged(); await f.close();
      } finally {t.mock.restoreAll(); syncBuiltinESMExports();}
      await listening(await f.restart()); assert.equal(f.read().phase, 'abandoned'); assert.equal(fs.existsSync(stage), false);
      assert.equal(f.read().contentToken, f.intent.contentToken); f.unchanged();
    });
  }

  test(`${family} failed tombstone write is skipped at startup and retried without changing its identity`, async t => {
    const f = await fixture(t, family), rename = fs.renameSync; let attempts = 0;
    t.mock.method(fs, 'renameSync', (...args: Parameters<typeof fs.renameSync>) => {
      if (String(args[1]) === f.record) {attempts++; throw Object.assign(Error('synthetic denied intent write'), {code: 'EPERM'});}
      return rename(...args);
    });
    syncBuiltinESMExports();
    try {
      await listening(await f.restart()); assert.equal(attempts, 1);
      assert.equal(f.read().phase, 'captured'); assert.equal(f.read().projectId, f.intent.projectId);
      assert.equal(fs.existsSync(f.intent.stageDirectory), true); f.unchanged(); await f.close();
    } finally {t.mock.restoreAll(); syncBuiltinESMExports();}
    await listening(await f.restart()); assert.equal(f.read().phase, 'abandoned');
    assert.equal(fs.existsSync(f.intent.stageDirectory), false); assert.equal(f.read().projectId, f.intent.projectId); f.unchanged();
  });

  test(`${family} receipt mismatch remains a startup error instead of being treated as cleanup failure`, async t => {
    const f = await fixture(t, family, 'ready'), library = openAppLibrary({dataDir: f.options.dataDir!});
    try {library.receipts.write({operation: f.operation, requestId: f.requestId, digest: 'f'.repeat(64), response: f.intent.response, createdAt: new Date().toISOString()});}
    finally {library.close();}
    await assert.rejects(f.restart(), {code: 'PROJECT_COPY_INTENT_INVALID'});
    assert.equal(f.read().phase, 'ready'); assert.equal(f.read().projectId, f.intent.projectId); f.unchanged();
  });

  test(`unknown mount table on APFS preserves an unproved legacy ${family} stage`, {skip: process.platform !== 'darwin'}, async t => {
    const f = await fixture(t, family);
    const probe = failProjectMountRead(t);
    await listening(await f.restart());
    assert.ok(probe.calls > 0);
    assert.equal(f.read().phase, 'abandoned');
    assert.equal(readCopyIntent(f.options.dataDir!, f.operation, f.requestId).retainedFatStage, true);
    assert.equal(f.read().retainedFatStage, undefined);
    assert.equal(fs.readFileSync(path.join(f.intent.stageDirectory, 'project.mioon'), 'utf8'), 'owned incomplete stage');
    f.unchanged();
  });
}

for (const format of ['APFS', 'exFAT', 'FAT32'] as const) {
  test(`unknown mount table on ${format} uses allocated staging for project copies`, {timeout: 90_000}, async t => {
    const volume = await projectWriteVolumeFixture(t, format);
    if (!volume) return;
    const {root, mount} = volume;
    const targets = path.join(mount, 'copies');
    fs.mkdirSync(targets);
    const allocatedRequests = new Set<string>();
    const observeChunk = (phase: string, input: {requestId: string}) => {
      if (phase === 'copy-build-chunk') allocatedRequests.add(input.requestId);
    };
    const probe = failProjectMountRead(t);
    const server = await startServer({dataDir: path.join(root, 'app'), projectsDir: path.join(root, 'projects'),
      port: 0, token, localDraftChannel: 'development', projectFormatForTest: 5,
      projectCopyBoundaryForTest: observeChunk, projectCopyActionBoundaryForTest: observeChunk});
    try {
      const native = server.projectEntries;
      const source = await native.create({name: 'Source'});
      const duplicate = {projectId: source.projectId, requestId: randomUUID(), projectFile: path.join(targets, 'Duplicate.mioon')};
      const duplicated = await native.duplicate!(duplicate);
      assert.deepEqual(await native.duplicate!(duplicate), duplicated);
      assert.equal(inspectCopiedProjectFile(duplicate.projectFile).projectId, duplicated.project.projectId);

      const {source: observed} = await native.observeSource!({projectFile: source.projectFile});
      assert.ok(observed);
      const copyTo = {...observed, requestId: randomUUID(), projectFile: path.join(targets, 'Copy to.mioon')};
      const copied = await native.copyTo!(copyTo);
      assert.deepEqual(await native.copyTo!(copyTo), copied);
      assert.equal(inspectCopiedProjectFile(copyTo.projectFile).projectId, copied.project.projectId);

      const windowId = randomUUID();
      await native.acquire({projectId: source.projectId, windowId});
      const saveAs = {...duplicate, windowId, requestId: randomUUID(), projectFile: path.join(targets, 'Save as.mioon')};
      const saved = await native.saveAs!(saveAs);
      assert.deepEqual(await native.saveAs!(saveAs), saved);
      native.release({windowId});
      assert.equal(saved.copy.project.projectFile, saveAs.projectFile);
      assert.deepEqual(allocatedRequests, new Set([duplicate.requestId, copyTo.requestId, saveAs.requestId]));
      assert.ok(probe.calls >= 3);
    } finally {await server.close();}
    // Save as attaches the new project to its window. Check after SQLite closes its journal.
    assert.deepEqual(fs.readdirSync(targets).filter(name => !name.startsWith('._')).sort(), ['Copy to.mioon', 'Duplicate.mioon', 'Save as.mioon']);
  });
}

for (const format of ['exFAT', 'FAT32'] as const) {
  test(`${format} project copies publish the complete allocated file and recover the original request`, {timeout: 90_000}, async t => {
    const volume = await mountProjectVolumeFixture(t, format);
    if (!volume) return;
    const trace = process.env.MIOON_FAT32_STAT_TRACE;
    const mark = (phase: string, sourceFile?: string, workerPid?: number) => {
      if (!trace) return;
      const info = sourceFile && fs.lstatSync(sourceFile,{bigint:true,throwIfNoEntry:false});
      const epochMs=Date.now();
      const hash=sourceFile && info && process.env.MIOON_FAT32_STAT_MODE==='detailed'
        && /^(?:before-rename-away|after-rename-back|after-boot-recovery|after-final-copy-to)$/u.test(phase)
        ? createHash('sha256').update(fs.readFileSync(sourceFile)).digest('hex') : undefined;
      fs.appendFileSync(trace,JSON.stringify({phase,pid:process.pid,workerPid,epochMs,hash,stat:info ? {
        dev:String(info.dev),ino:String(info.ino),size:String(info.size),birthtimeNs:String(info.birthtimeNs),
        mtimeNs:String(info.mtimeNs),ctimeNs:String(info.ctimeNs)
      } : null})+'\n');
    };
    const {root, mount} = volume;
    const projectsDir = path.join(mount, 'projects'), targets = path.join(mount, 'copies');
    fs.mkdirSync(projectsDir); fs.mkdirSync(targets);
    const sourceDirectory=path.join(projectsDir,'source');
    fs.mkdirSync(sourceDirectory);
    const dataDir = path.join(root, 'app');
    const options: ServerOptions = {dataDir, projectsDir, port: 0, token,
      localDraftChannel: 'development', projectFormatForTest: 5};
    let server: Awaited<ReturnType<typeof startServer>> | undefined, stopBeforePublish = true;
    let stopAtCapture = false;
    const close = async () => {await server?.close(); server = undefined;};
    const stop = (phase: string) => {
      if (phase === 'records-published' && stopBeforePublish) throw new Error('stop at legacy FAT intent boundary');
      if (phase === 'captured' && stopAtCapture) throw new Error('stop before the legacy FAT stage is created');
    };
    const launch = async () => {
      server = await startServer({...options, projectCopyBoundaryForTest: stop, projectCopyActionBoundaryForTest: stop});
      return server.projectEntries;
    };
    try {
      let native = await launch();
      mark('before-source-create');
      const source = await native.create({projectFile: path.join(sourceDirectory, 'Source.mioon'), name: 'Portable source'});
      mark('after-source-create',source.projectFile);
      const sourceStat = fs.lstatSync(source.projectFile, {bigint: true});
      assert.ok(sourceStat.size > 0n);
      assert.deepEqual(source.fileIdentity, fileIdentityOfStats(sourceStat));
      t.diagnostic(`FAT project identity ${format} dev=${sourceStat.dev} ino=${sourceStat.ino} size=${sourceStat.size} registeredIno=${source.fileIdentity.ino}`);
      const input = {projectId: source.projectId, requestId: randomUUID(), projectFile: path.join(targets, 'Recovered.mioon')};
      await assert.rejects(native.duplicate!(input), /stop at legacy FAT intent boundary/u);
      const record = path.join(dataDir, 'project-copies', `project.duplicate-${input.requestId}.json`);
      const intent = JSON.parse(fs.readFileSync(record, 'utf8'));
      assert.equal(intent.phase, 'records-published'); assert.equal(intent.placeholderIdentity, null);
      assert.equal(fs.existsSync(input.projectFile), false);
      assert.equal(inspectCopiedProjectFile(path.join(intent.stageDirectory, 'project.mioon')).projectId, intent.projectId);

      stopBeforePublish = false;
      const rename = fs.renameSync;
      t.mock.method(fs, 'renameSync', (...args: Parameters<typeof fs.renameSync>) => {
        if (String(args[1]) === input.projectFile) throw Object.assign(Error('simulated full FAT volume'), {code: 'ENOSPC'});
        return rename(...args);
      });
      syncBuiltinESMExports();
      try {
        await assert.rejects(native.duplicate!(input), {code: 'PROJECT_COPY_CAPACITY', status: 507});
        assert.equal(fs.existsSync(input.projectFile), false);
        assert.equal(JSON.parse(fs.readFileSync(record, 'utf8')).phase, 'records-published');
      } finally {t.mock.restoreAll(); syncBuiltinESMExports();}
      fs.writeFileSync(input.projectFile, 'unrelated file');
      await close(); native = await launch();
      await assert.rejects(native.duplicate!(input), {code: 'PROJECT_COPY_TARGET_CHANGED'});
      assert.equal(fs.readFileSync(input.projectFile, 'utf8'), 'unrelated file');
      fs.unlinkSync(input.projectFile);
      await close(); native = await launch();
      const resumed = await native.duplicate!(input);
      assert.equal(resumed.project.projectId, intent.projectId); assert.equal(resumed.contentToken, intent.contentToken);
      assert.deepEqual(await native.duplicate!(input), resumed);
      assert.equal(fs.existsSync(intent.stageDirectory), false);

      assert.ok(native.observeSource);
      const {source: observedSource} = await native.observeSource({projectFile: source.projectFile});
      assert.ok(observedSource);
      const copyTo = {...observedSource, requestId: randomUUID(), projectFile: path.join(targets, 'Selected.mioon')};
      const selected = await native.copyTo!(copyTo);
      assert.deepEqual(await native.copyTo!(copyTo), selected);
      assert.equal(inspectCopiedProjectFile(copyTo.projectFile).projectId, selected.project.projectId);

      mark('before-source-acquire',source.projectFile);
      const windowId = randomUUID(); await native.acquire({projectId: source.projectId, windowId});
      mark('after-source-acquire',source.projectFile);
      const saveAs = {...input, windowId, requestId: randomUUID(), projectFile: path.join(targets, 'Saved as.mioon')};
      const saved = await native.saveAs!(saveAs);
      assert.deepEqual(await native.saveAs!(saveAs), saved);
      mark('before-source-release',source.projectFile);
      native.release({windowId});
      const limit = performance.now() + 10_000;
      while (isProjectFileHeld(saved.copy.project.fileIdentity)) {
        assert.ok(performance.now() < limit, 'close the copied project before continuing');
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.equal(inspectCopiedProjectFile(saveAs.projectFile).projectId, saved.copy.project.projectId);
      assert.deepEqual(fs.readdirSync(targets).filter(name => !name.startsWith('._')).sort(), ['Recovered.mioon', 'Saved as.mioon', 'Selected.mioon']);

      const diskFull = {...input, requestId: randomUUID(), projectFile: path.join(targets, 'Disk full.mioon')};
      const write = fs.writeSync;
      let writeFailure = false;
      t.mock.method(fs, 'writeSync', (...args: [number, string | NodeJS.ArrayBufferView, (number | null)?, (number | BufferEncoding | null)?, (number | null)?]) => {
        if (Buffer.isBuffer(args[1]) && args[3] === 64 * 1024 && args[4] === 64 * 1024) {
          writeFailure = true; throw Object.assign(Error('simulated full volume during FAT DB write'), {code: 'ENOSPC'});
        }
        return Reflect.apply(write, fs, args);
      });
      syncBuiltinESMExports();
      try {
        await assert.rejects(native.duplicate!(diskFull), {code: 'PROJECT_COPY_CAPACITY', status: 507});
        assert.equal(writeFailure, true);
        assert.equal(fs.existsSync(diskFull.projectFile), false);
      } finally {t.mock.restoreAll(); syncBuiltinESMExports();}
      const failed = readCopyIntent(dataDir, 'project.duplicate', diskFull.requestId);
      assert.equal(failed.phase, 'captured'); assert.ok(failed.fatStage?.file); assert.ok(failed.stageDirectory);
      assert.equal(fs.existsSync(failed.stageDirectory), false, 'ordinary write failure cleans the proved partial immediately');
      await close(); native = await launch();
      assert.equal((await native.duplicate!(diskFull)).project.projectId, failed.projectId);

      await close();
      for (const family of ['duplicate', 'copy-to'] as const) {
        const request = {requestId: randomUUID(), projectFile: path.join(targets, `Half-${family}.mioon`)};
        const duplicateInput = {...request, projectId: source.projectId}, copyToInput = {...request, ...observedSource};
        const worker = new URL(family === 'duplicate' ? './fixtures/project-copy-worker.ts' : './fixtures/project-copy-action-worker.ts', import.meta.url);
        mark('before-half-worker-'+family,source.projectFile);
        const child = spawnSync(process.execPath, [worker.pathname,
          JSON.stringify({root: dataDir, input: family === 'duplicate' ? duplicateInput : copyToInput, operation: family, point: 'copy-build-chunk'})], {
          env: testEnv(), encoding: 'utf8', timeout: 40_000,
        });
        assert.equal(child.error, undefined); assert.equal(child.signal, 'SIGKILL', child.stderr);
        mark('after-half-worker-'+family,source.projectFile,child.pid);
        const partial = readCopyIntent(dataDir, `project.${family}`, request.requestId);
        assert.equal(partial.phase, 'captured'); assert.ok(partial.fatStage?.file); assert.ok(partial.stageDirectory);
        assert.equal(fs.statSync(path.join(partial.stageDirectory, 'project.mioon')).size, 64 * 1024);
        assert.equal(fs.existsSync(request.projectFile), false);
        const moveDirectory=process.env.MIOON_FAT32_RENAME_MODE==='directory';
        const original=moveDirectory?sourceDirectory:source.projectFile;
        const displaced=moveDirectory?path.join(projectsDir,'.source-displaced'):original+'.displaced';
        mark('before-rename-away',source.projectFile);
        fs.renameSync(original,displaced);
        assert.equal(fs.existsSync(source.projectFile),false);
        mark('after-rename-away',moveDirectory?path.join(displaced,'Source.mioon'):displaced);
        try {
          native = await launch();
          const invoke = () => family === 'duplicate' ? native.duplicate!(duplicateInput) : native.copyTo!(copyToInput);
          const result = await invoke();
          assert.equal(result.project.projectId, partial.projectId); assert.equal(result.contentToken, partial.contentToken);
          assert.deepEqual(await invoke(), result);
          assert.equal(fs.existsSync(partial.stageDirectory), false, 'recovery clears only the exact half-written private stage');
          await close();
        } finally {fs.renameSync(displaced,original);mark('after-rename-back',source.projectFile);}
      }

      mark('before-final-server-close',source.projectFile);
      const crash = {...input, requestId: randomUUID(), projectFile: path.join(targets, 'Crashed.mioon')};
      await close();
      mark('before-records-worker',source.projectFile);
      const worker = new URL('./fixtures/project-copy-worker.ts', import.meta.url);
      const child = spawnSync(process.execPath, [worker.pathname, JSON.stringify({root: dataDir, input: crash, point: 'records-published'})], {
        env: testEnv(), encoding: 'utf8', timeout: 40_000,
      });
      assert.equal(child.error, undefined); assert.equal(child.signal, 'SIGKILL', child.stderr);
      mark('after-records-worker',source.projectFile,child.pid);
      assert.equal(fs.existsSync(crash.projectFile), false);
      const interrupted = JSON.parse(fs.readFileSync(path.join(dataDir, 'project-copies', `project.duplicate-${crash.requestId}.json`), 'utf8'));
      native = await launch();
      mark('after-boot-recovery',source.projectFile);
      const recovered = await native.duplicate!(crash);
      assert.equal(recovered.project.projectId, interrupted.projectId); assert.equal(recovered.contentToken, interrupted.contentToken);
      assert.deepEqual(await native.duplicate!(crash), recovered);
      assert.equal(fs.existsSync(interrupted.stageDirectory), false);

      mark('after-request-recovery',source.projectFile);
      stopAtCapture = true;
      const retainedStages: Array<{family: Family; requestId: string; file: string; target: string; retry: () => Promise<unknown>}> = [];
      for (const family of ['duplicate', 'copy-to'] as const) {
        const request = {requestId: randomUUID(), projectFile: path.join(targets, `Old-${family}.mioon`)};
        const retry = () => family === 'duplicate' ? native.duplicate!({...request, projectId: source.projectId})
          : native.copyTo!({...request, ...observedSource});
        mark('before-final-copy-'+family,source.projectFile);
        await assert.rejects(retry(), /stop before the legacy FAT stage is created/u);
        mark('after-final-copy-'+family,source.projectFile);
        const namespace = family === 'duplicate' ? 'project-copies' : 'project-copy-actions';
        const record = path.join(dataDir, namespace, `project.${family}-${request.requestId}.json`);
        const old = JSON.parse(fs.readFileSync(record, 'utf8'));
        assert.equal(old.phase, 'captured'); assert.equal(old.fatStage, undefined);
        const stage = fs.mkdtempSync(path.join(targets, '.project-copy-')), file = path.join(stage, 'project.mioon');
        fs.writeFileSync(file, 'unrelated contents inside an old FAT stage');
        fs.writeFileSync(record, JSON.stringify({...old, stageDirectory: stage, stageDirectoryIdentity: copyIdentity(stage)}));
        retainedStages.push({family, requestId: request.requestId, file, target: request.projectFile, retry});
      }
      stopAtCapture = false;
      for (let restart = 0; restart < 2; restart++) {
        await close(); native = await launch();
        for (const stage of retainedStages) {
          const old = readCopyIntent(dataDir, `project.${stage.family}`, stage.requestId);
          assert.equal(old.phase, 'abandoned'); assert.equal(old.retainedFatStage, true);
          await assert.rejects(stage.retry(), {code: 'PROJECT_COPY_INTERRUPTED'});
          assert.equal(fs.readFileSync(stage.file, 'utf8'), 'unrelated contents inside an old FAT stage');
          assert.equal(fs.existsSync(stage.target), false);
        }
      }
    } catch (error) {
      // assert.rejects retains the original error in actual but TAP omits its details.
      // For crash workers, the SIGKILL assertions already include their stderr.
      const cause = error instanceof assert.AssertionError ? error.actual : error;
      if (cause instanceof AppError && cause.code === 'PROJECT_INVALID' &&
          cause.details && typeof cause.details === 'object' && 'sourceStateChanges' in cause.details) {
        t.diagnostic(`FAT copy source state ${format} ${JSON.stringify(cause.details)}`);
      }
      throw error;
    } finally {await close();}
  });
}
