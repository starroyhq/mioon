import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createHeldFormat5UpgradeBackup} from '../packages/business/src/project-file/connection.ts';
import {createFormat5SequenceEditService} from '../packages/business/src/format5-sequence-edit-service.ts';
import {FORMAT_UPGRADE_BACKUP_DIRECTORY, readFormat4BackupManifest, verifyFormat4Backup} from '../packages/business/src/project-file/format4-backup.ts';
import {confirmFormat6OnDemand, createProjectStore, inspectProjectFormatReadOnly, openProjectStore, previewFormat6OnDemand,
  readFormat5TimelineRecord, readFormat6UpgradeStatus, readProjectContentStamp} from '../packages/business/src/project-file/index.ts';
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
  return {store, input, project, projectId, options, backupRoot, localDir};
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

function killBeforeUpgradeCommit(f: ReturnType<typeof fixture>, input: ProjectFormatUpgradeConfirm): void {
  const module = new URL('../packages/business/src/project-file/index.ts', import.meta.url).href;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import path from 'node:path';
    import {writeSync} from 'node:fs';
    import {confirmFormat6OnDemand, openProjectStore, registerProjectTransactionObserver} from ${JSON.stringify(module)};
    const [projectFile, localDir, raw] = process.argv.slice(1);
    const root = path.dirname(localDir);
    const store = openProjectStore({projectFile, allowFormat6: true,
      locate: () => ({localDir, cacheDir: path.join(root, 'cache'), tempDir: path.join(root, 'temp')})});
    registerProjectTransactionObserver(store.db, () => {
      assert.equal(store.db.isTransaction, true);
      assert.equal(store.db.prepare('PRAGMA project.user_version').get().user_version, 6);
      writeSync(1, 'before-commit');
      process.kill(process.pid, 'SIGKILL');
    });
    confirmFormat6OnDemand(store, JSON.parse(raw));
  `, f.options.projectFile, f.localDir, JSON.stringify(input)], {env: testEnv(), encoding: 'utf8', timeout: 10_000});
  assert.ifError(child.error);
  assert.equal(child.stdout, 'before-commit', child.stderr);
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

  killBeforeUpgradeCommit(f, input);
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
    killBeforeUpgradeCommit(f, input);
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
  killBeforeUpgradeCommit(f, input);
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
  killBeforeUpgradeCommit(f, input);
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
