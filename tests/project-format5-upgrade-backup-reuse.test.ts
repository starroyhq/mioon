import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {type TestContext} from 'node:test';
import {createProjectStore, inspectProjectFormatReadOnly, openProjectStore, previewFormat5Upgrade, restoreFormat4Backup, upgradeProjectFormatTo5}
  from '../packages/business/src/project-file/index.ts';
import type {Format5UpgradeBoundary} from '../packages/business/src/project-file/format5-upgrade.ts';
import {FORMAT_UPGRADE_BACKUP_DIRECTORY, readFormat4BackupManifest, verifyFormat4Backup} from '../packages/business/src/project-file/format4-backup.ts';
import {testEnv} from './helpers/test-env.ts';

function fixture(t: TestContext, source: 3 | 4, hasHistory = true) {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'mioon-legacy-backup-reuse-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const projectFile = path.join(root, 'Synthetic.mioon'), localDir = path.join(root, 'records');
  const historyFile = path.join(localDir, 'history.db');
  const backupRoot = path.join(localDir, FORMAT_UPGRADE_BACKUP_DIRECTORY);
  const base = {projectFile, locate: () => ({localDir, cacheDir: path.join(root, 'cache'), tempDir: path.join(root, 'temp')})};
  const old = {...base, ...(source === 4 ? {format4: {}} : {})};
  const projectId = randomUUID(), at = '2026-01-01T00:00:00Z';
  const project = {id: projectId, name: 'Synthetic', createdAt: at, updatedAt: at, revision: 1};
  const store = createProjectStore({...old, projectId, targetFormat: source});
  try {store.put('projects', project);} finally {store.close();}
  if (!hasHistory) rmSync(historyFile);
  const preview = () => previewFormat5Upgrade(projectFile, projectId, historyFile)!;
  const edit = (revision: number) => {
    const opened = openProjectStore(old);
    try {opened.put('projects', {...project, name: 'Synthetic ' + revision, revision});}
    finally {opened.close();}
  };
  const ids = () => existsSync(backupRoot) ? readdirSync(backupRoot).filter(id => !id.startsWith('.')).sort() : [];
  const inventory = (verify = true) => Object.fromEntries(ids().map(id => {
    const manifest = readFormat4BackupManifest(backupRoot, id);
    const directory = path.join(backupRoot, id);
    if (verify) verifyFormat4Backup(directory, manifest);
    const hash = createHash('sha256');
    for (const name of ['manifest.json', ...manifest.files.map(file => file.name)]) hash.update(readFileSync(path.join(directory, name)));
    return [id, hash.digest('hex')];
  }));
  function upgrade() {
    const expected = preview();
    const result = upgradeProjectFormatTo5({...base, approveUpgrade: current => {
      assert.deepEqual(current, expected);
      return true;
    }});
    try {assert.equal(result.store.db.prepare('PRAGMA project.user_version').get()?.user_version, 5);}
    finally {result.store.close();}
    return result.backupId;
  }
  function kill(boundary: Format5UpgradeBoundary) {
    const module = new URL('../packages/business/src/project-file/index.ts', import.meta.url).href;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import {writeSync} from 'node:fs';
      import path from 'node:path';
      import {upgradeProjectFormatTo5} from ${JSON.stringify(module)};
      const [projectFile, localDir, boundary] = process.argv.slice(1), root = path.dirname(localDir);
      upgradeProjectFormatTo5({projectFile, locate: () => ({localDir, cacheDir: path.join(root, 'cache'),
        tempDir: path.join(root, 'temp')}), approveUpgrade: () => true, onUpgradeBoundary(phase, observation) {
        if (phase !== boundary) return;
        if (phase === 'before-commit' || phase === 'after-commit') assert.equal(observation.projectVersion, 5);
        writeSync(1, phase);
        process.kill(process.pid, 'SIGKILL');
      }});
      assert.fail('Missing injected boundary');
    `, projectFile, localDir, boundary], {env: testEnv(), encoding: 'utf8', timeout: 15000});
    assert.ifError(child.error);
    assert.equal(child.stdout, boundary, child.stderr);
    assert.equal(child.signal, 'SIGKILL');
  }
  function integrity(committed = false) {
    const opened = openProjectStore(committed ? base : old);
    try {
      assert.equal(opened.db.prepare('PRAGMA project.user_version').get()?.user_version, committed ? 5 : source);
      for (const schema of ['project', 'main'])
        assert.equal(opened.db.prepare(`PRAGMA ${schema}.integrity_check`).get()?.integrity_check, 'ok');
    } finally {opened.close();}
  }
  return {base, old, projectFile, historyFile, backupRoot, projectId, preview, edit, ids, inventory, upgrade, kill, integrity};
}

const posix = {skip: process.platform === 'win32'};

for (const source of [3, 4] as const) for (const hasHistory of [false, true]) {
  test(`format ${source}, ${hasHistory ? 'existing' : 'initially absent'} history: crash before backup, before commit and after commit`, posix, t => {
    const f = fixture(t, source, hasHistory);
    assert.equal(f.preview().historyVersion === null, !hasHistory);
    f.kill('before-backup');
    assert.deepEqual(f.ids(), []);
    f.integrity();
    f.kill('before-commit');
    const before = f.inventory();
    assert.equal(Object.keys(before).length, 1);
    f.integrity();
    f.kill('after-commit');
    f.integrity(true);
    assert.deepEqual(f.inventory(), before);
    assert.equal(f.upgrade(), null);
    assert.deepEqual(f.inventory(), before);
  });
}

test('one to three old backups rotate at most once across repeated pre-commit crashes', posix, async t => {
  for (const size of [1, 2, 3]) await t.test(`${size} old backups`, scenario => {
    const f = fixture(scenario, size === 2 ? 4 : 3);
    const oldIds: string[] = [];
    for (let index = 0; index < size; index++) {
      f.edit(index + 2);
      f.kill('before-commit');
      const id = f.ids().find(id => !oldIds.includes(id))!;
      utimesSync(path.join(f.backupRoot, id), 1700000000 + index, 1700000000 + index);
      oldIds.push(id);
    }
    const before = f.inventory();
    f.edit(size + 2);
    f.kill('before-commit');
    const afterFirst = f.inventory();
    const newId = Object.keys(afterFirst).find(id => !Object.hasOwn(before, id));
    assert.ok(newId);
    assert.equal(Object.keys(afterFirst).length, Math.min(size + 1, 3));
    if (size === 3) assert.equal(afterFirst[oldIds[0]!], undefined);
    for (const id of oldIds.slice(size === 3 ? 1 : 0)) assert.equal(afterFirst[id], before[id]);
    for (let retry = 0; retry < 2; retry++) {
      f.integrity();
      f.kill('before-commit');
      assert.deepEqual(f.inventory(), afterFirst);
    }
    assert.equal(f.upgrade(), newId);
    assert.deepEqual(f.inventory(), afterFirst);
  });
});

for (const changeSize of [false, true]) test(`a corrupt candidate with ${changeSize ? 'changed' : 'unchanged'} size follows released rotation`, posix, t => {
  const f = fixture(t, 4);
  f.kill('before-commit');
  const firstOld = f.ids()[0]!;
  utimesSync(path.join(f.backupRoot, firstOld), 1700000000, 1700000000);
  f.edit(2);
  f.kill('before-commit');
  const secondOld = f.ids().find(id => id !== firstOld)!;
  utimesSync(path.join(f.backupRoot, secondOld), 1700000001, 1700000001);
  f.edit(3);
  f.kill('before-commit');
  const oldId = f.ids().find(id => id !== firstOld && id !== secondOld)!;
  utimesSync(path.join(f.backupRoot, oldId), 1699999999, 1699999999);
  const file = path.join(f.backupRoot, oldId, 'project.mioon'), bytes = readFileSync(file);
  bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1;
  writeFileSync(file, changeSize ? Buffer.concat([bytes, Buffer.of(1)]) : bytes);
  const corrupt = f.inventory(false);
  const newId = f.upgrade();
  assert.ok(newId && newId !== oldId);
  const after = f.inventory(false);
  assert.equal(Object.keys(after).length, changeSize ? 4 : 3);
  assert.equal(after[oldId], changeSize ? corrupt[oldId] : undefined);
  for (const id of [firstOld, secondOld]) assert.equal(after[id], corrupt[id]);
  verifyFormat4Backup(path.join(f.backupRoot, newId), readFormat4BackupManifest(f.backupRoot, newId));
});

test('history-only writes invalidate same-stamp candidates and rotate at three backups', posix, t => {
  const f = fixture(t, 4), approved = f.preview(), older: string[] = [];
  for (let round = 0; round < 3; round++) {
    f.kill('before-commit');
    const id = f.ids().find(id => !older.includes(id));
    assert.ok(id);
    utimesSync(path.join(f.backupRoot, id), 1700000000 + round, 1700000000 + round);
    older.push(id);
    const store = openProjectStore(f.old);
    try {
      store.tx(() => store.db.prepare('INSERT INTO main.project_mutation_requests(requestId,projectId,digest,response) VALUES(?,?,?,?)')
        .run(randomUUID(), f.projectId, 'a'.repeat(64), '{}'));
    } finally {store.close();}
    assert.deepEqual(f.preview(), approved);
  }
  const before = f.inventory(), fresh = f.upgrade();
  assert.ok(fresh && !older.includes(fresh));
  const after = f.inventory();
  assert.deepEqual(Object.keys(after).sort(), [...older.slice(1), fresh].sort());
  for (const id of older.slice(1)) assert.equal(after[id], before[id]);
  const manifest = readFormat4BackupManifest(f.backupRoot, fresh);
  for (const id of older.slice(1)) {
    const original = readFormat4BackupManifest(f.backupRoot, id);
    assert.equal(manifest.files[0]?.sha256, original.files[0]?.sha256);
    assert.notEqual(manifest.files[1]?.sha256, original.files[1]?.sha256);
  }
});

test('restoring the exact pair can reuse it when explicitly upgrading again', t => {
  const f = fixture(t, 3);
  const approved = f.preview();
  const first = f.upgrade();
  assert.ok(first);
  const before = f.inventory();
  restoreFormat4Backup({projectFile: f.projectFile, location: f.base.locate(), projectId: f.projectId, backupId: first,
    expected: inspectProjectFormatReadOnly(f.projectFile)});
  assert.deepEqual(f.preview(), approved);
  assert.equal(f.upgrade(), first);
  assert.deepEqual(f.inventory(), before);
});

test('reusing a backup keeps both source locks until the conversion commits', posix, t => {
  const f = fixture(t, 4);
  f.kill('before-commit');
  const before = f.inventory();
  let checked = false;
  const result = upgradeProjectFormatTo5({...f.base, approveUpgrade: () => true, onUpgradeBoundary(phase) {
    if (phase !== 'after-backup') return;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import {DatabaseSync} from 'node:sqlite';
      for (const file of process.argv.slice(1)) {
        const db = new DatabaseSync(file, {timeout: 0});
        try {assert.throws(() => db.exec('BEGIN IMMEDIATE'), error => (error.errcode & 255) === 5);}
        finally {db.close();}
      }
    `, f.projectFile, f.historyFile], {env: testEnv(), encoding: 'utf8', timeout: 10000});
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr);
    checked = true;
  }});
  result.store.close();
  assert.equal(checked, true);
  assert.deepEqual(f.inventory(), before);
});


test('a first upgrade keeps both write locks through backup publication and the conversion commit', posix, t => {
  const f = fixture(t, 4, false);
  const blocked: Format5UpgradeBoundary[] = [];
  function assertExternalWriteLockAcquisition(expected: number) {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import {DatabaseSync} from 'node:sqlite';
      const results = process.argv.slice(1).map(file => {
        const db = new DatabaseSync(file, {timeout: 0});
        try {db.exec('BEGIN IMMEDIATE; ROLLBACK'); return 0;}
        catch (error) {return error.errcode & 255;}
        finally {db.close();}
      });
      process.stdout.write(JSON.stringify(results));
    `, f.projectFile, f.historyFile], {env: testEnv(), encoding: 'utf8', timeout: 10000});
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr);
    assert.deepEqual(JSON.parse(child.stdout), [expected, expected]);
  }
  assert.deepEqual(f.ids(), []);
  const result = upgradeProjectFormatTo5({...f.base, approveUpgrade: () => true, onUpgradeBoundary(phase) {
    assertExternalWriteLockAcquisition(5); // SQLITE_BUSY
    blocked.push(phase);
  }});
  result.store.close();
  assert.ok(result.backupId);
  assert.deepEqual(blocked, ['before-backup', 'after-backup', 'before-conversion', 'after-content', 'after-structure',
    'before-version-write', 'after-version-write', 'before-commit', 'after-commit']);
  assertExternalWriteLockAcquisition(0);
});
