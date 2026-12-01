import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createHeldFormat5UpgradeBackup} from '../packages/business/src/project-file/connection.ts';
import {applyFormatUpgradeEditorAction, createFormat5SequenceEditService} from '../packages/business/src/format5-sequence-edit-service.ts';
import {FORMAT_UPGRADE_BACKUP_DIRECTORY, readFormat4BackupManifest, verifyFormat4Backup} from '../packages/business/src/project-file/format4-backup.ts';
import {confirmFormat6OnDemand, createProjectStore, inspectProjectFormatReadOnly, openProjectStore, previewFormat6OnDemand,
  readFormat5TimelineRecord, readFormat6UpgradeStatus, readProjectContentStamp} from '../packages/business/src/project-file/index.ts';
import {openAppLibrary} from '../packages/business/src/app-db/index.ts';
import {captureDailyProjectVersion} from '../packages/business/src/project-versions/daily.ts';
import {createProjectVersions} from '../packages/business/src/project-versions/service.ts';
import {createWorkspacePreferences} from '../packages/business/src/workspace-preferences.ts';
import {readProjectCoverCache, writeProjectCover} from '../apps/server/src/project-host/covers.ts';
import {defaultWorkspaceState} from '../apps/web/src/workspace-state.ts';
import {durableWorkspaceState} from '../apps/web/src/workspace-preferences.ts';
import {pillowJfifFixture} from './helpers/timeline-jpeg-fixtures.ts';
import {AppError} from '../packages/contracts/src/app-error.ts';
import {testEnv} from './helpers/test-env.ts';
import type {ProjectFormatUpgradeConfirm} from '../packages/contracts/src/project-format-upgrade.ts';
import type {SequenceEditHistoryView, SequenceEditReceipt} from '../packages/contracts/src/sequence-edit.ts';

const at = '2026-01-01T00:00:00.000Z';

function fixture(t: test.TestContext) {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'mioon-on-demand-upgrade-'));
  const projectFile = path.join(root, 'Synthetic.mioon');
  const projectId = randomUUID(), timelineId = randomUUID(), filmId = randomUUID(), trackId = randomUUID();
  const localDir = path.join(root, 'records');
  const backupRoot = path.join(localDir, FORMAT_UPGRADE_BACKUP_DIRECTORY);
  const options = {projectFile, allowFormat6: true as const,
    locate: () => ({localDir, cacheDir: path.join(root, 'cache'), tempDir: path.join(root, 'temp')})};
  const store = createProjectStore({...options, projectId, targetFormat: 5});
  t.after(() => {store.close(); rmSync(root, {recursive: true, force: true});});
  const project = {id: projectId, name: 'Synthetic', createdAt: at, updatedAt: at, revision: 1};
  store.tx(() => {
    store.put('projects', project);
    store.put('nodes', {id: filmId, projectId, type: 'sequence_root', name: 'Film', position: {x: 0, y: 0}, createdAt: at});
    store.put('timelines', {id: timelineId, projectId, revision: 1, width: 1080, height: 1920, fps: 30,
      durationFrames: 0, createdAt: at, updatedAt: at, mainTrack: {trackId, sequenceNodeId: filmId},
      tracks: [{id: trackId, name: 'V1', kind: 'video', orderIndex: 0, hidden: false, muted: false}], clips: []});
    store.db.prepare('INSERT INTO project.sequence_sync_state(timelineId,projectId,sequenceNodeId,revision,baseline) VALUES(?,?,?,?,?)')
      .run(timelineId, projectId, filmId, 1, JSON.stringify({version: 1, board: [], track: []}));
  });
  const input = (action?: ProjectFormatUpgradeConfirm['action']): ProjectFormatUpgradeConfirm =>
    ({projectId, requestId: randomUUID(), preview: previewFormat6OnDemand(store)!, ...(action ? {action} : {})});
  return {root, store, input, project, projectId, options, backupRoot, localDir};
}

test('the original pair is backed up before conversion while both project write locks remain held', t => {
  const f = fixture(t), input = f.input(), stamp = readProjectContentStamp(f.store.db);
  assert.equal(readFormat6UpgradeStatus(f.store, input.requestId).status, 'unknown');
  assert.equal(existsSync(f.backupRoot), false);
  const observed: {phase: string; files: string[]; lockCodes: number[]}[] = [];
  const result = confirmFormat6OnDemand(f.store, input, undefined, phase => {
    const probe = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import {DatabaseSync} from 'node:sqlite';
      const codes = process.argv.slice(1).map(file => {
        const db = new DatabaseSync(file);
        try { db.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE; ROLLBACK'); return 0; }
        catch (error) { return error.errcode & 255; }
        finally { db.close(); }
      });
      process.stdout.write(JSON.stringify(codes));`, f.options.projectFile, path.join(f.store.localDir, 'history.db')], {env: testEnv(), encoding: 'utf8'});
    observed.push({phase, files: readdirSync(f.backupRoot), lockCodes: JSON.parse(probe.stdout)});
  });
  assert.equal(result.status, 'upgraded');
  const [backupId] = readdirSync(f.backupRoot);
  assert.ok(backupId);
  assert.deepEqual(observed, [{phase: 'upgrading', files: [backupId], lockCodes: [5, 5]}]);
  const manifest = readFormat4BackupManifest(f.backupRoot, backupId);
  verifyFormat4Backup(path.join(f.backupRoot, backupId), manifest);
  assert.equal(inspectProjectFormatReadOnly(path.join(f.backupRoot, backupId, 'project.mioon')).formatVersion, 5);
  assert.equal(previewFormat6OnDemand(f.store), null);
  assert.deepEqual(readProjectContentStamp(f.store.db), stamp);
  assert.deepEqual(confirmFormat6OnDemand(f.store, input), result);
  assert.throws(() => confirmFormat6OnDemand(f.store, {...input, action: {kind: 'timeline-fps', fps: 25}}, () => assert.fail()),
    {code: 'SEQUENCE_EDIT_REQUEST_REUSED'});
  assert.equal(readdirSync(f.backupRoot).length, 1);
});

test('the original native receipt survives lost acknowledgement, reopening and undo without reversing the upgrade', t => {
  const f = fixture(t), service = createFormat5SequenceEditService(f.store);
  const input = f.input({kind: 'timeline-fps', fps: 25});
  const result = confirmFormat6OnDemand(f.store, input, (action, requestId) => {
    assert.equal(action.kind, 'timeline-fps');
    const planned = service.preview({projectId: f.projectId, requestId, formatIntent: {side: 'timeline', operation: action}});
    assert.ok('envelope' in planned, JSON.stringify(planned));
    const receipt = service.commit({projectId: f.projectId, envelope: planned.envelope, expectedPlanDigest: planned.planDigest}) as SequenceEditReceipt;
    assert.equal(receipt.status, 'applied');
    throw new Error('Acknowledgement was interrupted');
  });
  assert.equal(result.status, 'applied');
  if (result.status !== 'applied') return;
  assert.equal(result.receipt.requestId, input.requestId);
  assert.equal(readFormat5TimelineRecord(f.store.db, 'project')?.fps, 25);
  f.store.close();
  const reopened = openProjectStore(f.options);
  try {
    assert.deepEqual(readFormat6UpgradeStatus(reopened, input.requestId), result);
    assert.deepEqual(confirmFormat6OnDemand(reopened, input, () => assert.fail()), result);
    const historyService = createFormat5SequenceEditService(reopened);
    const {position, revision} = historyService.history({projectId: f.projectId}) as SequenceEditHistoryView;
    const undo = historyService.undo({projectId: f.projectId, requestId: randomUUID(), actionId: result.receipt.actionId,
      expected: {position, revision}}) as SequenceEditReceipt;
    assert.equal(undo.status, 'applied');
    assert.equal(readFormat5TimelineRecord(reopened.db, 'project')?.fps, 30);
    assert.equal(reopened.db.prepare('PRAGMA project.user_version').get()?.user_version, 6);
    reopened.tx(() => {reopened.db.prepare('DELETE FROM main.editor_requests WHERE requestId=?').run(input.requestId);});
    assert.deepEqual(readFormat6UpgradeStatus(reopened, input.requestId), result);
  } finally {reopened.close();}
});

test('replaying a rejected original action returns its original structured reason without running it again', t => {
  const f = fixture(t), input = f.input({kind: 'timeline-fps', fps: 25});
  const error = {code: 'TIMELINE_FPS_LOCKED', message: '原操作被拒绝。', details: {reason: 'TIMELINE_NOT_EMPTY'}};
  const expected = {projectId: f.projectId, requestId: input.requestId, projectVersion: 6, status: 'action-rejected', error};
  assert.deepEqual(confirmFormat6OnDemand(f.store, input, () => {
    throw new AppError(error.code, error.message, 409, error.details);
  }), expected);
  f.store.close();
  const reopened = openProjectStore(f.options);
  try {
    assert.deepEqual(readFormat6UpgradeStatus(reopened, input.requestId), expected);
    assert.deepEqual(confirmFormat6OnDemand(reopened, input, () => assert.fail()), expected);
  } finally {reopened.close();}
});

test('an interruption before the original action commits records only the upgrade', t => {
  const f = fixture(t), input = f.input({kind: 'timeline-fps', fps: 25});
  const interrupted = new Error('Original action was interrupted');
  assert.throws(() => confirmFormat6OnDemand(f.store, input, () => {throw interrupted;}), error => error === interrupted);
  const expected = {projectId: f.projectId, requestId: input.requestId, projectVersion: 6, status: 'action-not-applied'};
  assert.deepEqual(readFormat6UpgradeStatus(f.store, input.requestId), expected);
  assert.deepEqual(confirmFormat6OnDemand(f.store, input, () => assert.fail()), expected);
  const service = createFormat5SequenceEditService(f.store);
  const later = service.preview({projectId: f.projectId, requestId: input.requestId,
    formatIntent: {side: 'timeline', operation: {kind: 'timeline-fps', fps: 60}}});
  assert.ok('envelope' in later);
  service.commit({projectId: f.projectId, envelope: later.envelope, expectedPlanDigest: later.planDigest});
  assert.deepEqual(readFormat6UpgradeStatus(f.store, input.requestId), expected);
});

test('stale approval and an unwritable backup location leave the original project unchanged', t => {
  const f = fixture(t), input = f.input();
  f.store.put('projects', {...f.project, name: 'Edited', revision: 2});
  const current = previewFormat6OnDemand(f.store)!;
  assert.notEqual(current.contentToken, input.preview.contentToken);
  assert.throws(() => confirmFormat6OnDemand(f.store, input), {code: 'PROJECT_FORMAT_UPGRADE_REQUIRED', details: {formatUpgrade: current}});
  assert.equal(existsSync(f.backupRoot), false);
  writeFileSync(f.backupRoot, 'Not a backup directory', {mode: 0o600});
  const reviewed = {...input, preview: current};
  assert.throws(() => confirmFormat6OnDemand(f.store, reviewed), {code: 'PROJECT_FORMAT_UPGRADE_FAILED', details: {reason: 'BACKUP_NOT_WRITABLE'}});
  assert.deepEqual(previewFormat6OnDemand(f.store), current);
  assert.equal(readFormat6UpgradeStatus(f.store, input.requestId).status, 'unknown');
  rmSync(f.backupRoot);
  assert.equal(confirmFormat6OnDemand(f.store, reviewed).status, 'upgraded');
});

function killDuringUpgrade(f: ReturnType<typeof fixture>, input: ProjectFormatUpgradeConfirm,
  phase: 'copy-first-block' | 'before-commit' | 'before-action' = 'before-commit'): void {
  const module = new URL('../packages/business/src/project-file/index.ts', import.meta.url).href;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import {syncBuiltinESMExports} from 'node:module';
    import path from 'node:path';
    import {confirmFormat6OnDemand, openProjectStore, registerProjectTransactionObserver} from ${JSON.stringify(module)};
    const [projectFile, localDir, raw, phase, backupRoot] = process.argv.slice(1);
    const root = path.dirname(localDir), input = JSON.parse(raw);
    const store = openProjectStore({projectFile, allowFormat6: true,
      locate: () => ({localDir, cacheDir: path.join(root, 'cache'), tempDir: path.join(root, 'temp')})});
    function stop() {
      fs.writeSync(1, phase);
      process.kill(process.pid, 'SIGKILL');
    }
    if (phase === 'copy-first-block') {
      const write = fs.writeSync;
      fs.writeSync = (fd, data, ...rest) => {
        const written = write(fd, data, ...rest);
        if (Buffer.isBuffer(data) && fs.existsSync(backupRoot)) {
          const pending = fs.readdirSync(backupRoot).find(name => name.startsWith('.pending-'));
          const copied = pending && path.join(backupRoot, pending, 'project.mioon');
          if (copied && fs.statSync(copied, {throwIfNoEntry: false})?.size > 0) stop();
        }
        return written;
      };
      syncBuiltinESMExports();
    } else if (phase === 'before-commit') {
      registerProjectTransactionObserver(store.db, () => {
        assert.equal(store.db.isTransaction, true);
        assert.equal(store.db.prepare('PRAGMA project.user_version').get().user_version, 6);
        assert.equal(store.db.prepare('SELECT version FROM project.schema_version').get().version, 6);
        stop();
      });
    }
    confirmFormat6OnDemand(store, input, input.action ? () => {
      assert.equal(phase, 'before-action');
      assert.equal(store.db.isTransaction, false);
      assert.equal(store.db.prepare('PRAGMA project.user_version').get().user_version, 6);
      stop();
    } : undefined);
    assert.fail('Upgrade stop point was not reached');
  `, f.options.projectFile, f.localDir, JSON.stringify(input), phase, f.backupRoot], {env: testEnv(), encoding: 'utf8', timeout: 10_000});
  assert.ifError(child.error);
  assert.equal(child.stdout, phase, child.stderr);
  assert.equal(child.signal, 'SIGKILL');
}

function backupInventory(root: string): Record<string, string> {
  return Object.fromEntries(readdirSync(root).sort().map(id => {
    const digest = createHash('sha256');
    for (const file of ['manifest.json', 'project.mioon', 'history.db'])
      digest.update(readFileSync(path.join(root, id, file)));
    return [id, digest.digest('hex')];
  }));
}

test('repeated pre-commit kills reuse the verified backup without evicting another slot', {skip: process.platform === 'win32'}, t => {
  const f = fixture(t);
  const input = f.input(), old = [];
  for (let index = 0; index < 3; index++) {
    const id = createHeldFormat5UpgradeBackup(f.store.db, input.preview);
    utimesSync(path.join(f.backupRoot, id), 1700000000 + index, 1700000000 + index);
    old.push(id);
  }
  const before = backupInventory(f.backupRoot);
  assert.equal(Object.keys(before).length, 3);
  f.store.close();

  killDuringUpgrade(f, input);
  const afterFirst = backupInventory(f.backupRoot);
  assert.equal(Object.keys(afterFirst).length, 3);
  assert.equal(afterFirst[old[0]!], undefined, 'only the first publication rotates the oldest backup');
  for (const id of old.slice(1)) assert.equal(afterFirst[id], before[id]);
  const published = Object.keys(afterFirst).find(id => !Object.hasOwn(before, id))!;
  const manifest = readFormat4BackupManifest(f.backupRoot, published);
  verifyFormat4Backup(path.join(f.backupRoot, published), manifest);
  assert.equal(manifest.contentToken, input.preview.contentToken);

  for (let stop = 0; stop < 2; stop++) {
    const reopened = openProjectStore(f.options);
    try {
      assert.deepEqual(previewFormat6OnDemand(reopened), input.preview);
      assert.equal(readFormat6UpgradeStatus(reopened, input.requestId).status, 'unknown');
      assert.equal(reopened.db.prepare('PRAGMA project.integrity_check').get()?.integrity_check, 'ok');
      assert.equal(reopened.db.prepare('PRAGMA main.integrity_check').get()?.integrity_check, 'ok');
    } finally {reopened.close();}
    killDuringUpgrade(f, input);
    assert.deepEqual(backupInventory(f.backupRoot), afterFirst);
  }
  const reopened = openProjectStore(f.options);
  try {
    const receipt = confirmFormat6OnDemand(reopened, input);
    assert.equal(receipt.status, 'upgraded');
    assert.deepEqual(confirmFormat6OnDemand(reopened, input), receipt);
    assert.deepEqual(backupInventory(f.backupRoot), afterFirst);
    assert.throws(() => confirmFormat6OnDemand(reopened, {...input, requestId: randomUUID()}),
      {code: 'PROJECT_FORMAT_UPGRADE_CONFLICT'});
  } finally {reopened.close();}
});

test('corrupt replay backup is preserved and cannot authorize an upgrade', {skip: process.platform === 'win32'}, t => {
  const f = fixture(t), input = f.input();
  f.store.close();
  killDuringUpgrade(f, input);
  const [id] = readdirSync(f.backupRoot);
  const file = path.join(f.backupRoot, id!, 'project.mioon'), bytes = readFileSync(file);
  bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1;
  writeFileSync(file, bytes);
  const before = backupInventory(f.backupRoot), reopened = openProjectStore(f.options);
  try {
    assert.throws(() => confirmFormat6OnDemand(reopened, input), {code: 'PROJECT_FORMAT_BACKUP_FAILED',
      details: {reason: 'BACKUP_REPLAY_MISMATCH'}});
    assert.deepEqual(previewFormat6OnDemand(reopened), input.preview);
    assert.equal(readFormat6UpgradeStatus(reopened, input.requestId).status, 'unknown');
    assert.deepEqual(backupInventory(f.backupRoot), before);
  } finally {reopened.close();}
});

test('a changed project cannot reuse the backup even with a fresh preview for that request', {skip: process.platform === 'win32'}, t => {
  const f = fixture(t), input = f.input();
  f.store.close();
  killDuringUpgrade(f, input);
  const before = backupInventory(f.backupRoot), reopened = openProjectStore(f.options);
  try {
    reopened.put('projects', {...f.project, name: 'Edited after interruption', revision: 2});
    const fresh = previewFormat6OnDemand(reopened)!;
    assert.notEqual(fresh.contentToken, input.preview.contentToken);
    assert.throws(() => confirmFormat6OnDemand(reopened, input),
      {code: 'PROJECT_FORMAT_UPGRADE_REQUIRED', details: {formatUpgrade: fresh}});
    assert.throws(() => confirmFormat6OnDemand(reopened, {...input, preview: fresh}),
      {code: 'PROJECT_FORMAT_BACKUP_FAILED', details: {reason: 'BACKUP_REPLAY_MISMATCH'}});
    assert.deepEqual(previewFormat6OnDemand(reopened), fresh);
    assert.equal(readFormat6UpgradeStatus(reopened, input.requestId).status, 'unknown');
    assert.deepEqual(backupInventory(f.backupRoot), before);
    assert.equal(confirmFormat6OnDemand(reopened, {...input, requestId: randomUUID(), preview: fresh}).status, 'upgraded');
    const after = backupInventory(f.backupRoot);
    assert.equal(Object.keys(after).length, 2);
    for (const [id, digest] of Object.entries(before)) assert.equal(after[id], digest);
  } finally {reopened.close();}
});

const posix = {skip: process.platform === 'win32'};
const digestFile = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex');
function sourceProof(f: ReturnType<typeof fixture>): {project: string; history: string} {
  // Closing a new descriptor in the owning process would drop SQLite's POSIX locks.
  const probe = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import {createHash} from 'node:crypto';
    import {readFileSync} from 'node:fs';
    for (const file of process.argv.slice(1))
      process.stdout.write(createHash('sha256').update(readFileSync(file)).digest('hex') + '\\n');
  `, f.options.projectFile, path.join(f.localDir, 'history.db')], {env: testEnv(), encoding: 'utf8', timeout: 5000});
  assert.ifError(probe.error);
  assert.equal(probe.status, 0, probe.stderr);
  const [project, history] = probe.stdout.trim().split('\n');
  assert.match(project!, /^[a-f0-9]{64}$/u);
  assert.match(history!, /^[a-f0-9]{64}$/u);
  return {project: project!, history: history!};
}
const replayMismatch = {code: 'PROJECT_FORMAT_BACKUP_FAILED', status: 409, details: {reason: 'BACKUP_REPLAY_MISMATCH'}};

function captureDaily(store: ReturnType<typeof openProjectStore>, day: number) {
  return captureDailyProjectVersion(store, {assertMutationAllowed: () => {}, now: () => new Date(Date.UTC(2026, 11, day)),
    timeZone: () => 'UTC'});
}

for (const phase of ['copy-first-block', 'before-commit', 'before-action'] as const) {
  test(`kill at ${phase}: journal recovery and repeated browsing preserve the recovered pair`, posix, t => {
    const f = fixture(t), input = f.input({kind: 'timeline-fps', fps: 25}), committed = phase === 'before-action';
    assert.ok(captureDaily(f.store, 1));
    f.store.close();
    const original = sourceProof(f);
    killDuringUpgrade(f, input, phase);
    let recovered: ReturnType<typeof sourceProof> | undefined;
    for (let reopen = 0; reopen < 3; reopen++) {
      const store = openProjectStore(f.options);
      try {
        for (const schema of ['project', 'main']) {
          assert.equal(store.db.prepare(`PRAGMA ${schema}.integrity_check`).get()?.integrity_check, 'ok');
          assert.equal(store.db.prepare(`PRAGMA ${schema}.journal_mode`).get()?.journal_mode, 'delete');
        }
        assert.equal(readFormat6UpgradeStatus(store, input.requestId).status, committed ? 'action-not-applied' : 'unknown');
        const versions = createProjectVersions(store).list({projectId: f.projectId}).versions;
        assert.equal(versions.length, 1);
        createProjectVersions(store).preview({projectId: f.projectId, versionId: versions[0]!.id});
        assert.equal(captureDaily(store, 1), null);
        const current = sourceProof(f);
        recovered ??= current;
        assert.deepEqual(current, recovered);
        if (!committed) assert.deepEqual(current, original);
      } finally {store.close();}
      assert.deepEqual(sourceProof(f), recovered);
    }
    const current = openProjectStore(f.options);
    try {
      const completed = confirmFormat6OnDemand(current, input, (action, requestId) =>
        applyFormatUpgradeEditorAction(current, action, requestId));
      assert.equal(completed.status, committed ? 'action-not-applied' : 'applied');
      if (committed) assert.deepEqual(sourceProof(f), recovered);
      assert.equal(readdirSync(f.backupRoot).length, 1);
    } finally {current.close();}
  });
}

test('refreshing the cover and browsing preferences does not invalidate the published backup', posix, t => {
  const f = fixture(t), input = f.input();
  f.store.close();
  killDuringUpgrade(f, input);
  const backup = backupInventory(f.backupRoot), store = openProjectStore(f.options), before = sourceProof(f);
  const library = openAppLibrary({dataDir: path.join(f.root, 'application')});
  try {
    const fileIdentity = library.projectFileIdentity(f.options.projectFile);
    assert.ok(fileIdentity);
    library.registry.upsert({projectId: f.projectId, projectFile: f.options.projectFile, fileIdentity,
      name: f.project.name, lastOpenedAt: at, summary: null});
    const preferences = createWorkspacePreferences(store, {application: {db: library.db, tx: library.tx,
      hasProject: projectId => library.registry.get(projectId) !== null}});
    const state = defaultWorkspaceState();
    state.editing.playhead = 25;
    state.canvas.viewport = {x: 12, y: 24, zoom: 1.25};
    const browsing = durableWorkspaceState(state);
    preferences.put(f.projectId, {expectedRevision: 0, state: browsing});
    assert.deepEqual(preferences.get(f.projectId).state, browsing);
    const source = {assetId: randomUUID(), mimeType: 'image/jpeg', sourceFingerprint: 'a'.repeat(64)} as const;
    const jpeg = pillowJfifFixture();
    writeProjectCover({cacheDir: store.cacheDir, source, jpeg});
    assert.deepEqual(readProjectCoverCache(store.cacheDir, source), jpeg);
    assert.deepEqual(sourceProof(f), before);
    assert.equal(confirmFormat6OnDemand(store, input).status, 'upgraded');
    assert.deepEqual(backupInventory(f.backupRoot), backup);
  } finally {library.close(); store.close();}
});

function assertMismatchThenFreshRequest(f: ReturnType<typeof fixture>, input: ProjectFormatUpgradeConfirm, expectedNames: string[]) {
  const store = openProjectStore(f.options), oldFiles = sourceProof(f), oldBackups = backupInventory(f.backupRoot);
  let newId: string | undefined;
  try {
    const preview = previewFormat6OnDemand(store)!;
    assert.deepEqual(preview, input.preview);
    assert.throws(() => confirmFormat6OnDemand(store, {...input, preview}), replayMismatch);
    assert.equal(readFormat6UpgradeStatus(store, input.requestId).status, 'unknown');
    assert.deepEqual(sourceProof(f), oldFiles);
    assert.deepEqual(backupInventory(f.backupRoot), oldBackups);
    assert.deepEqual(previewFormat6OnDemand(store), preview);

    const retried = confirmFormat6OnDemand(store, {...input, requestId: randomUUID(), preview});
    assert.equal(retried.status, 'upgraded');
    const after = backupInventory(f.backupRoot);
    assert.equal(Object.keys(after).length, Object.keys(oldBackups).length + 1);
    for (const [id, digest] of Object.entries(oldBackups)) assert.equal(after[id], digest);
    newId = Object.keys(after).find(id => !Object.hasOwn(oldBackups, id));
  } finally {store.close();}
  assert.ok(newId);
  const directory = path.join(f.backupRoot, newId);
  verifyFormat4Backup(directory, readFormat4BackupManifest(f.backupRoot, newId));
  assert.equal(digestFile(path.join(directory, 'history.db')), oldFiles.history);
  const history = new DatabaseSync(path.join(directory, 'history.db'), {readOnly: true});
  try {
    assert.deepEqual(history.prepare('SELECT name FROM project_versions WHERE name IS NOT NULL ORDER BY name').all()
      .map(row => row.name), expectedNames);
  } finally {history.close();}
}

for (const mutation of ['save', 'rename', 'delete'] as const) {
  test(`history-only named version ${mutation} invalidates replay, and a new ID backs up current history`, posix, t => {
    const f = fixture(t), input = f.input();
    const saved = mutation === 'save' ? null : createProjectVersions(f.store).save({projectId: f.projectId,
      name: 'Original', requestId: randomUUID()}).version;
    f.store.close();
    killDuringUpgrade(f, input);
    const [id] = readdirSync(f.backupRoot);
    const original = readFormat4BackupManifest(f.backupRoot, id!);
    if (mutation === 'save') {
      const store = openProjectStore(f.options);
      try {
        createProjectVersions(store).save({projectId: f.projectId, name: 'Added', requestId: randomUUID()});
      } finally {store.close();}
    } else {
      assert.ok(saved);
      // Current releases protect named versions from rename and delete. Build
      // a synthetic history-only counterexample and restore its exact schema.
      const db = new DatabaseSync(path.join(f.localDir, 'history.db'));
      try {
        const trigger = mutation === 'rename' ? 'immutable_project_versions' : 'retain_manual_project_versions';
        const ddl = db.prepare('SELECT sql FROM sqlite_schema WHERE type=? AND name=?').get('trigger', trigger)?.sql;
        assert.equal(typeof ddl, 'string');
        const statement = db.prepare(mutation === 'rename' ? "UPDATE project_versions SET name='Changed' WHERE id=?" :
          'DELETE FROM project_versions WHERE id=?');
        assert.throws(() => statement.run(saved.id), /PROJECT_VERSION_/);
        db.exec(`BEGIN IMMEDIATE; DROP TRIGGER ${trigger}`);
        assert.equal(statement.run(saved.id).changes, 1);
        db.exec(`${ddl}; COMMIT`);
      } finally {db.close();}
    }
    const current = sourceProof(f);
    assert.equal(current.project, original.files[0]?.sha256);
    assert.notEqual(current.history, original.files[1]?.sha256);
    assertMismatchThenFreshRequest(f, input, mutation === 'save' ? ['Added'] : mutation === 'rename' ? ['Changed'] : []);
  });
}

test('a valid but older same-project backup cannot replace the request backup', posix, t => {
  const f = fixture(t), input = f.input();
  const older = createHeldFormat5UpgradeBackup(f.store.db, input.preview);
  createProjectVersions(f.store).save({projectId: f.projectId, name: 'Present only in current history', requestId: randomUUID()});
  f.store.close();
  killDuringUpgrade(f, input);
  const id = readdirSync(f.backupRoot).find(name => name !== older);
  assert.ok(id);
  const destination = path.join(f.backupRoot, id), before = readFormat4BackupManifest(f.backupRoot, id);
  cpSync(path.join(f.backupRoot, older), destination, {recursive: true});
  const substituted = readFormat4BackupManifest(f.backupRoot, id);
  verifyFormat4Backup(destination, substituted);
  assert.equal(substituted.contentToken, before.contentToken);
  assert.equal(substituted.files[0]?.sha256, before.files[0]?.sha256);
  assert.notEqual(substituted.files[1]?.sha256, before.files[1]?.sha256);
  assertMismatchThenFreshRequest(f, input, ['Present only in current history']);
});

test('a new daily restore point is retained by a fresh request', posix, t => {
  const f = fixture(t), input = f.input();
  assert.ok(captureDaily(f.store, 1));
  f.store.close();
  killDuringUpgrade(f, input);
  const current = openProjectStore(f.options), before = sourceProof(f);
  try {
    assert.ok(captureDaily(current, 2));
    assert.equal(sourceProof(f).project, before.project);
    assert.notEqual(sourceProof(f).history, before.history);
    assert.equal(createProjectVersions(current).list({projectId: f.projectId}).versions.length, 2);
  } finally {current.close();}
  assertMismatchThenFreshRequest(f, input, []);
});
