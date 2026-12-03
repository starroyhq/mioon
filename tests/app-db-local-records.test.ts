// The local records list of the app library (task card B1): records folders
// whose project file can no longer be found, their size, and whether a
// super-journal still needed for a rollback keeps them. Listing uses metadata.
// The super-journals and journals below are written by hand in
// SQLite's format (pager.c), as in project-file-journals.test.ts.
import test from 'node:test';
import type {TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {AppError} from '../packages/contracts/src/app-error.ts';
import {projectCacheDirSegments, projectLocalDirSegments, PROJECT_RECORDS_DIRECTORY} from '../packages/contracts/src/project-file.ts';
import type {RecentProject} from '../packages/contracts/src/project-registry.ts';
import {createProjectFile, createProjectStore, openProjectConnection} from '../packages/business/src/project-file/index.ts';
import {FORMAT6_PROJECT_SCHEMA_VERSION} from '../packages/business/src/project-file/schema/databases.ts';
import {FORMAT4_RESTORE_ACTIVE} from '../packages/business/src/project-file/format4-backup.ts';
import {hasSuperJournalInUse, openAppLibrary} from '../packages/business/src/app-db/index.ts';
import type {AppLibrary, LocalRecordsItem} from '../packages/business/src/app-db/index.ts';

const JOURNAL_MAGIC = Buffer.from([0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7]);
const SUPER_JOURNAL = 'history.db-mj0DA3D190E';

interface Setup {
  readonly root: string;
  readonly dataDir: string;
  readonly library: AppLibrary;
  /** `records/<project ID>/` with files of the given sizes, folders 0700 like the kernel's. */
  records(projectId: string, files?: Readonly<Record<string, number>>): string;
}
function setup(t: TestContext, open: ReadonlySet<string> = new Set(), backgroundBusy?: (projectId: string) => boolean, signal?: AbortSignal): Setup {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'mioon-b1-records-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const dataDir = path.join(root, 'data');
  const library = openAppLibrary({dataDir, isProjectOpen: projectId => open.has(projectId),
    ...(backgroundBusy === undefined ? {} : {isProjectBackgroundBusy: backgroundBusy}), ...(signal ? {signal} : {})});
  t.after(() => library.close());
  const records = (projectId: string, files: Readonly<Record<string, number>> = {}): string => {
    const folder = path.join(dataDir, PROJECT_RECORDS_DIRECTORY, projectId);
    mkdirSync(folder, {recursive: true, mode: 0o700});
    for (const [name, size] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(folder, name)), {recursive: true, mode: 0o700});
      writeFileSync(path.join(folder, name), Buffer.alloc(size, 0x5a));
    }
    return folder;
  };
  return {root, dataDir, library, records};
}
function appError(action: () => Promise<unknown>): Promise<AppError> {
  return action().then(() => assert.fail('expected an AppError'), (error: unknown) => {
    assert.ok(error instanceof AppError, `expected an AppError, got ${String(error)}`);
    return error;
  });
}
const registration = (projectId: string, projectFile: string, fileIdentity = {dev: '1', ino: '999999999'}): RecentProject =>
  ({projectId, projectFile, fileIdentity, name: path.basename(projectFile, '.mioon'), lastOpenedAt: null, summary: null});

/** A rollback journal: a 512-byte header (with the magic when hot), one page
 * record, and optionally the name of its super-journal at the end. */
function writeJournal(file: string, {hot = true, names}: {readonly hot?: boolean; readonly names?: string} = {}): void {
  const header = Buffer.alloc(512);
  if (hot) {
    JOURNAL_MAGIC.copy(header, 0);
    header.writeUInt32BE(1, 8);
  }
  const parts = [header, Buffer.alloc(4 + 4096 + 4, 0x5a)];
  if (names !== undefined) {
    const name = Buffer.from(names, 'utf8');
    const tail = Buffer.alloc(16);
    tail.writeUInt32BE(name.length, 0);
    tail.writeUInt32BE(name.reduce((sum, byte) => (sum + byte) >>> 0, 0), 4);
    JOURNAL_MAGIC.copy(tail, 8);
    parts.push(Buffer.from([0, 0, 0x40, 0x01]), name, tail);
  }
  writeFileSync(file, Buffer.concat(parts));
}
const writeSuperJournal = (file: string, journals: readonly string[]): void => {
  writeFileSync(file, journals.map(journal => `${journal}\u0000`).join(''));
};

test('an active format restore preserves records even after the registered project inode is gone', async t => {
  const f = setup(t), projectId = randomUUID(), folder = f.records(projectId, {'history.db': 32, [FORMAT4_RESTORE_ACTIVE]: 32});
  const error = await appError(() => f.library.localRecords.delete(projectId));
  assert.equal(error.code, 'LOCAL_RECORDS_IN_USE');
  assert.equal(readFileSync(path.join(folder, 'history.db')).length, 32);
  assert.equal(readFileSync(path.join(folder, FORMAT4_RESTORE_ACTIVE)).length, 32);
});

test('orphan list reports the physical automatic backup count and bytes without following links or opening databases', async t => {
  const f=setup(t),id=randomUUID(),first=randomUUID(),second=randomUUID(),linked=randomUUID(),folder=f.records(id,{
    'history.db':31,[`backups/${first}/project.mioon`]:17,[`backups/${second}/project.mioon`]:29,
    [`backups/${first}/receipt.json`]:11,'backups/index.json':7,'imports/project.mioon':13,
  });
  // Unindexed copies still get deleted, so they must be disclosed too. These
  // deliberately invalid bytes prove the list does not open any backup DB.
  const outside=path.join(f.root,'outside-backup.mioon');writeFileSync(outside,Buffer.alloc(4096));
  mkdirSync(path.join(folder,'backups',linked),{mode:0o700});symlinkSync(outside,path.join(folder,'backups',linked,'project.mioon'));
  const linkedDirectory=randomUUID();symlinkSync(path.join(folder,'backups',first),path.join(folder,'backups',linkedDirectory));
  const row=(await f.library.localRecords.list()).find(value=>value.projectId===id)!;
  assert.deepEqual(row.automaticBackups,{count:2,sizeBytes:46});
  assert.equal(row.sizeBytes,108);
  assert.equal(readFileSync(outside).length,4096);
  assert.equal(readFileSync(path.join(folder,'backups',first,'project.mioon')).length,17);
  const empty=randomUUID();f.records(empty,{'history.db':5});
  assert.deepEqual((await f.library.localRecords.list()).find(value=>value.projectId===empty)?.automaticBackups,{count:0,sizeBytes:0});
});

test('unreadable automatic backup metadata refuses a list instead of reporting a misleading zero count',async t=>{
  const f=setup(t),id=randomUUID(),backupId=randomUUID(),folder=f.records(id,{[`backups/${backupId}/project.mioon`]:13});
  const protectedFile=path.join(folder,'backups',backupId,'project.mioon'),original=fsPromises.lstat;
  t.mock.method(fsPromises,'lstat',async(...args:Parameters<typeof original>)=>{
    if(String(args[0])===protectedFile)throw Object.assign(new Error('private-path-must-not-leak'),{code:'EACCES'});
    return Reflect.apply(original,fsPromises,args);
  });syncBuiltinESMExports();
  try{await assert.rejects(f.library.localRecords.list(),error=>{
    assert.ok(error instanceof AppError);assert.equal(error.code,'LOCAL_RECORDS_SCAN_FAILED');assert.equal(error.status,503);
    assert.deepEqual(error.details,{projectId:id});assert.doesNotMatch(error.message,/private-path|outside-backup/);return true;
  });}finally{t.mock.restoreAll();syncBuiltinESMExports();}
  assert.equal(readFileSync(protectedFile).length,13);
});

test('confirmed records are renamed before asynchronous removal, and concurrent listing never synchronously sweeps an active delete',async t=>{
  const f=setup(t),id=randomUUID(),folder=f.records(id,{'keep':19,'imports/keep':23});
  const entered=Promise.withResolvers<'sync'|'async'>(),gate=Promise.withResolvers<void>();
  const originalSync=fs.rmSync,originalAsync=fsPromises.rm;let syncCalls=0,done=false,tombstone='';
  const owned=(file:fs.PathLike)=>String(file).startsWith(path.join(f.dataDir,PROJECT_RECORDS_DIRECTORY,`.deleting-${id}-`));
  t.mock.method(fs,'rmSync',(...args:Parameters<typeof originalSync>)=>{
    if(owned(args[0])){syncCalls++;entered.resolve('sync');}return Reflect.apply(originalSync,fs,args);
  });
  t.mock.method(fsPromises,'rm',async(...args:Parameters<typeof originalAsync>)=>{
    if(owned(args[0])){tombstone=String(args[0]);entered.resolve('async');await gate.promise;}return Reflect.apply(originalAsync,fsPromises,args);
  });syncBuiltinESMExports();
  const deleting=f.library.localRecords.delete(id).finally(()=>{done=true;});
  try{
    assert.equal(await entered.promise,'async');assert.equal(existsSync(folder),false);assert.equal(done,false);
    assert.equal(readFileSync(path.join(tombstone,'imports/keep')).length,23);
    await new Promise<void>(resolve=>setImmediate(resolve));assert.equal(done,false,'the event loop can progress while recursive removal is waiting');
    assert.deepEqual(await f.library.localRecords.list(),[]);assert.equal(syncCalls,0);assert.equal(existsSync(tombstone),true);
    gate.resolve();await deleting;assert.equal(done,true);assert.equal(existsSync(tombstone),false);
  }finally{gate.resolve();await deleting.catch(()=>{});t.mock.restoreAll();syncBuiltinESMExports();}
});

test('a tombstone recovery sweep uses asynchronous removal and retains failed cleanup under a live owner',async t=>{
  const f=setup(t),tombstone=path.join(f.dataDir,PROJECT_RECORDS_DIRECTORY,`.deleting-${randomUUID()}-${randomUUID()}`);
  mkdirSync(tombstone,{recursive:true,mode:0o700});writeFileSync(path.join(tombstone,'keep'),'confirmed but not cleaned');
  const entered=Promise.withResolvers<'sync'|'async'>(),gate=Promise.withResolvers<void>(),originalSync=fs.rmSync,originalAsync=fsPromises.rm;
  let calls=0,done=false;
  t.mock.method(fs,'rmSync',(...args:Parameters<typeof originalSync>)=>{if(String(args[0])===tombstone)entered.resolve('sync');return Reflect.apply(originalSync,fs,args);});
  t.mock.method(fsPromises,'rm',async(...args:Parameters<typeof originalAsync>)=>{
    if(String(args[0])===tombstone){calls++;entered.resolve('async');await gate.promise;throw Object.assign(new Error('synthetic private cleanup denied'),{code:'EACCES'});}
    return Reflect.apply(originalAsync,fsPromises,args);
  });syncBuiltinESMExports();
  const listing=f.library.localRecords.list().finally(()=>{done=true;});
  try{
    assert.equal(await entered.promise,'async');assert.equal(done,false);await new Promise<void>(resolve=>setImmediate(resolve));assert.equal(done,false);
    gate.resolve();assert.deepEqual(await listing,[]);assert.equal(readFileSync(path.join(tombstone,'keep'),'utf8'),'confirmed but not cleaned');
    f.library.close();await assert.rejects(f.library.localRecords.list(),{code:'APP_LIBRARY_CLOSED'});assert.equal(calls,1);
    assert.equal(readFileSync(path.join(tombstone,'keep'),'utf8'),'confirmed but not cleaned');
  }finally{gate.resolve();await listing.catch(()=>{});t.mock.restoreAll();syncBuiltinESMExports();}
});

test('records whose project file cannot be found are listed with their size, name and last location', async t => {
  const projectA = '00000000-0000-4000-8000-00000000000a', projectC = '00000000-0000-4000-8000-00000000000c';
  const projectOpen = '00000000-0000-4000-8000-00000000000e';
  const {root, dataDir, library, records} = setup(t, new Set([projectOpen]));
  // Not registered: only the project ID is known.
  const folderA = records(projectA, {'history.db': 1000, 'history.db-journal': 0, 'backups/backup-1.mioon': 500, 'imports/note.txt': 24});
  symlinkSync(path.join(root, 'outside'), path.join(folderA, 'imports', 'link'));
  writeFileSync(path.join(root, 'outside'), Buffer.alloc(10_000));
  // Registered, but the file is gone and cannot be found.
  records(projectC, {'history.db': 10});
  library.registry.upsert(registration(projectC, path.join(root, 'projects', 'Gone', 'Gone.mioon')));
  // Registered and in place.
  const present = path.join(root, 'projects', 'Present', 'Present.mioon');
  mkdirSync(path.dirname(present), {recursive: true});
  const presentId = createProjectFile(present);
  library.registry.upsert(registration(presentId, present, library.projectFileIdentity(present)!));
  records(presentId, {'history.db': 10});
  // Registered and moved: found by file identity.
  const movedFrom = path.join(root, 'projects', 'Moved', 'Moved.mioon');
  mkdirSync(path.dirname(movedFrom), {recursive: true});
  const movedId = createProjectFile(movedFrom);
  library.registry.upsert(registration(movedId, movedFrom, library.projectFileIdentity(movedFrom)!));
  renameSync(path.dirname(movedFrom), path.join(root, 'projects', 'Moved again'));
  records(movedId, {'history.db': 10});
  // Open in this process (the host says so), though its file is not found.
  records(projectOpen, {'history.db': 10});
  library.registry.upsert(registration(projectOpen, path.join(root, 'projects', 'Open', 'Open.mioon')));
  // Not records folders.
  records('notes');
  records(projectA.toUpperCase().replace('A', 'B'));
  writeFileSync(path.join(dataDir, PROJECT_RECORDS_DIRECTORY, randomUUID()), '');
  symlinkSync(folderA, path.join(dataDir, PROJECT_RECORDS_DIRECTORY, randomUUID()));

  const expected: LocalRecordsItem[] = [
    {projectId: projectA, sizeBytes: 1524, hasSuperJournal: false, hasUnfinishedTasks: false, name: null, projectFile: null,automaticBackups:{count:0,sizeBytes:0}},
    {projectId: projectC, sizeBytes: 10, hasSuperJournal: false, hasUnfinishedTasks: false, name: 'Gone', projectFile: path.join(root, 'projects', 'Gone', 'Gone.mioon'),automaticBackups:{count:0,sizeBytes:0}},
  ];
  assert.deepEqual(await library.localRecords.list(), expected);
});

test('no records folder lists nothing', async t => {
  const {library} = setup(t);
  assert.deepEqual(await library.localRecords.list(), []);
});

for (const phase of ['prepared', 'active', 'blocked'] as const) test(`unfinished ${phase} task records refuse local-record deletion without opening history`, async t => {
  const f = setup(t), projectId = randomUUID(), folder = f.records(projectId, {'history.db': 100, 'imports/kept.txt': 20});
  const entry = {projectId, projectFile: path.join(f.root, 'Absent.mioon'), kind: 'job' as const, taskId: randomUUID(), indexedAt: '2026-11-04T00:00:00.000Z',
    phase, reason: phase === 'active' ? null : 'PROJECT_MISSING', sourceHistory: 'a'.repeat(64), revision: 1, taskRevision: 1};
  f.library.taskIndex.upsert(entry);
  const rows = f.library.taskIndex.listProject(projectId), changes = f.library.db.prepare('SELECT total_changes() n').get()!.n;
  const failure = await appError(() => f.library.localRecords.delete(projectId));
  assert.deepEqual([failure.code, failure.status, failure.details], ['LOCAL_RECORDS_IN_USE', 409, {projectId}]);
  assert.equal(existsSync(path.join(folder, 'history.db')), true);
  assert.equal(lstatSync(path.join(folder, 'history.db')).size, 100);
  assert.deepEqual(f.library.taskIndex.listProject(projectId), rows);
  assert.equal(f.library.db.prepare('SELECT total_changes() n').get()!.n, changes);
});

test('a false injected work callback cannot bypass the durable index; archived and done work no longer blocks', async t => {
  const f = setup(t, new Set(), () => false), projectId = randomUUID(), folder = f.records(projectId, {'imports/fixture': 100});
  const legacy = {projectId, projectFile: path.join(f.root, 'Absent.mioon'), kind: 'export' as const, taskId: randomUUID(), indexedAt: '2026-11-04T00:00:00.000Z'};
  f.library.taskIndex.upsert(legacy);
  assert.equal((await appError(() => f.library.localRecords.delete(projectId))).code, 'LOCAL_RECORDS_IN_USE');
  f.library.taskIndex.archive(projectId, null);
  const archived = f.library.taskIndex.listProject(projectId);
  await f.library.localRecords.delete(projectId);
  assert.equal(existsSync(folder), false);
  assert.deepEqual(f.library.taskIndex.listProject(projectId), archived);
  const doneProject = randomUUID(), doneFolder = f.records(doneProject, {'imports/fixture': 10});
  const done = {...legacy, projectId: doneProject, taskId: randomUUID(), phase: 'done' as const};
  f.library.taskIndex.upsert(done);
  await f.library.localRecords.delete(doneProject);
  assert.equal(existsSync(doneFolder), false);
  assert.deepEqual(f.library.taskIndex.listProject(doneProject), []);
});

test('live in-flight work refuses deletion even before it has a durable task entry', async t => {
  const busy = new Set<string>(), f = setup(t, new Set(), id => busy.has(id)), projectId = randomUUID();
  const folder = f.records(projectId, {'imports/fixture': 10}); busy.add(projectId);
  assert.equal((await appError(() => f.library.localRecords.delete(projectId))).code, 'LOCAL_RECORDS_IN_USE');
  assert.equal(existsSync(folder), true); assert.deepEqual(f.library.taskIndex.listProject(projectId), []);
  busy.delete(projectId); await f.library.localRecords.delete(projectId); assert.equal(existsSync(folder), false);
});

test('the final synchronous deletion check sees a task introduced by the live-work observer', async t => {
  let checks = 0;
  const projectId = randomUUID(), f = setup(t, new Set(), id => {
    if (id === projectId && ++checks === 2) f.library.taskIndex.upsert({projectId,
      projectFile: path.join(f.root, 'Absent.mioon'), kind: 'job', taskId: randomUUID(), indexedAt: '2026-11-04T00:00:00.000Z'});
    return false;
  });
  const folder = f.records(projectId, {'history.db': 10});
  assert.equal((await appError(() => f.library.localRecords.delete(projectId))).code, 'LOCAL_RECORDS_IN_USE');
  assert.equal(checks, 2); assert.equal(existsSync(folder), true);
  assert.equal(f.library.taskIndex.listProject(projectId).length, 1);
});

test('super-journals retain their own protection and unverifiable history is still kept', async t => {
  const {root, library, records} = setup(t);
  // In use: history.db's journal is hot and names the super-journal.
  const inUse = randomUUID(), folderInUse = records(inUse, {'history.db': 100});
  writeSuperJournal(path.join(folderInUse, SUPER_JOURNAL), [path.join(folderInUse, 'history.db-journal'), path.join(root, 'gone', 'Film.mioon-journal')]);
  writeJournal(path.join(folderInUse, 'history.db-journal'), {names: path.join(folderInUse, SUPER_JOURNAL)});
  // Unused: the journal was never made hot (killed while writing the super-journal).
  const unused = randomUUID(), folderUnused = records(unused, {'history.db': 100});
  writeSuperJournal(path.join(folderUnused, SUPER_JOURNAL), [path.join(folderUnused, 'history.db-journal')]);
  writeJournal(path.join(folderUnused, 'history.db-journal'), {hot: false, names: path.join(folderUnused, SUPER_JOURNAL)});
  // A hot journal that names another super-journal does not count either.
  const other = randomUUID(), folderOther = records(other);
  writeSuperJournal(path.join(folderOther, SUPER_JOURNAL), [path.join(folderOther, 'history.db-journal')]);
  writeJournal(path.join(folderOther, 'history.db-journal'), {names: path.join(folderOther, 'history.db-mjCAA6C6996')});

  assert.equal(hasSuperJournalInUse(folderInUse), true);
  assert.equal(hasSuperJournalInUse(folderUnused), false);
  assert.equal(hasSuperJournalInUse(folderOther), false);
  assert.equal(hasSuperJournalInUse(path.join(root, 'missing')), false);
  const listed = new Map((await library.localRecords.list()).map(item => [item.projectId, item.hasSuperJournal]));
  assert.deepEqual(Object.fromEntries(listed), {[inUse]: true, [unused]: false, [other]: false});

  const refused = await appError(() => library.localRecords.delete(inUse));
  assert.deepEqual([refused.code, refused.status, refused.details], ['LOCAL_RECORDS_SUPER_JOURNAL', 409, {projectId: inUse}]);
  assert.ok(existsSync(path.join(folderInUse, SUPER_JOURNAL)));
  for (const id of [unused, other]) {
    const error = await appError(() => library.localRecords.delete(id));
    assert.deepEqual(error.details, {projectId: id, reason: 'PROCESSING_HISTORY_UNVERIFIED', mutationOutcome: 'not_applied'});
  }
  assert.equal(existsSync(folderUnused), true);
  assert.equal(existsSync(folderOther), true);

  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    // A super-journal that cannot be read is kept.
    chmodSync(path.join(folderInUse, SUPER_JOURNAL), 0);
    rmSync(path.join(folderInUse, 'history.db-journal'));
    assert.equal(hasSuperJournalInUse(folderInUse), true);
    chmodSync(path.join(folderInUse, SUPER_JOURNAL), 0o600);
    assert.equal(hasSuperJournalInUse(folderInUse), false);
  }
});

test('delete checks everything again and removes only an orphaned folder', async t => {
  const open = new Set<string>();
  const {root, dataDir, library, records} = setup(t, open);
  await assert.rejects(library.localRecords.delete('NOT-AN-ID'), TypeError);
  const unknown = randomUUID();
  const missing = await appError(() => library.localRecords.delete(unknown));
  assert.deepEqual([missing.code, missing.status, missing.details], ['LOCAL_RECORDS_NOT_FOUND', 404, {projectId: unknown}]);
  // A file in place of the folder is not a records folder.
  mkdirSync(path.join(dataDir, PROJECT_RECORDS_DIRECTORY), {mode: 0o700});
  writeFileSync(path.join(dataDir, PROJECT_RECORDS_DIRECTORY, unknown), '');
  assert.equal((await appError(() => library.localRecords.delete(unknown))).code, 'LOCAL_RECORDS_NOT_FOUND');

  // The project file is still where it is registered.
  const present = path.join(root, 'projects', 'Present', 'Present.mioon');
  mkdirSync(path.dirname(present), {recursive: true});
  const presentId = createProjectFile(present);
  library.registry.upsert(registration(presentId, present, library.projectFileIdentity(present)!));
  records(presentId, {'history.db': 10});
  const inUse = await appError(() => library.localRecords.delete(presentId));
  assert.deepEqual([inUse.code, inUse.status], ['LOCAL_RECORDS_IN_USE', 409]);
  // The project is open here.
  const openId = randomUUID();
  records(openId, {'imports/fixture': 10});
  open.add(openId);
  assert.equal((await appError(() => library.localRecords.delete(openId))).code, 'LOCAL_RECORDS_IN_USE');
  open.delete(openId);
  await library.localRecords.delete(openId);
  assert.equal(existsSync(path.join(dataDir, PROJECT_RECORDS_DIRECTORY, openId)), false);
  assert.ok(existsSync(path.join(dataDir, PROJECT_RECORDS_DIRECTORY, presentId)));

  // A delete that stopped after its rename leaves a hidden folder; the next list removes it.
  const tombstone = path.join(dataDir, PROJECT_RECORDS_DIRECTORY, `.deleting-${randomUUID()}-${randomUUID()}`);
  mkdirSync(path.join(tombstone, 'backups'), {recursive: true, mode: 0o700});
  writeFileSync(path.join(tombstone, 'backups', 'old.mioon'), 'x');
  await library.localRecords.list();
  assert.equal(existsSync(tombstone), false);
});

test('orphaned format 6 history blocks removal until its original task is resolved, with no app index', async t => {
  const {root, dataDir, library} = setup(t);
  const projectId = randomUUID(), taskId = randomUUID(), projectFile = path.join(root, 'Processing.mioon');
  const localDir = path.join(dataDir, ...projectLocalDirSegments(projectId));
  const locate = () => ({localDir, cacheDir: path.join(dataDir, 'cache', ...projectCacheDirSegments(projectId)), tempDir: path.join(dataDir, 'tmp', projectId)});
  const store = createProjectStore({projectFile, projectId, locate, allowFormat6: true, targetFormat: FORMAT6_PROJECT_SCHEMA_VERSION});
  store.tx(() => {
    store.put('projects', {id: projectId, name: 'Cold processing', revision: 1,
      createdAt: '2026-12-03T00:00:00.000Z', updatedAt: '2026-12-03T00:00:00.000Z'});
    store.db.prepare(`INSERT INTO timeline_processing_tasks
      (id,projectId,demandKey,kind,state,revision,requestId,input,updatedAt) VALUES (?,?,?,'reverse','running',1,?,'{}',?)`)
      .run(taskId, projectId, 'a'.repeat(64), randomUUID(), new Date().toISOString());
  });
  store.close();
  assert.equal(library.taskIndex.list().length, 0);
  const unavailable = path.join(root, 'unavailable.mioon');
  renameSync(projectFile, unavailable);
  const failure = await appError(() => library.localRecords.delete(projectId));
  assert.deepEqual(failure.details, {projectId, reason: 'PROCESSING_TASK_PENDING'});
  assert.equal(lstatSync(path.join(localDir, 'history.db')).isFile(), true);
  renameSync(unavailable, projectFile);
  const reopened = openProjectConnection({projectFile, locate, allowFormat6: true});
  try {
    assert.equal(reopened.db.prepare('SELECT id FROM timeline_processing_tasks').get()?.id, taskId);
    reopened.db.prepare("UPDATE timeline_processing_tasks SET state='failed',revision=2 WHERE id=?").run(taskId);
  } finally {reopened.close();}
  renameSync(projectFile, unavailable);
  await library.localRecords.delete(projectId);
  assert.equal(existsSync(localDir), false);
});

test('a records folder the kernel made is listed once its project file is gone, then deleted', async t => {
  const {root, dataDir, library} = setup(t);
  const projectFile = path.join(root, 'projects', 'Film', 'Film.mioon');
  mkdirSync(path.dirname(projectFile), {recursive: true});
  const projectId = createProjectFile(projectFile);
  library.registry.upsert(registration(projectId, projectFile, library.projectFileIdentity(projectFile)!));
  const connection = openProjectConnection({
    projectFile, checkCopy: library.registry.checkCopy,
    locate: id => ({
      localDir: path.join(dataDir, ...projectLocalDirSegments(id)), cacheDir: path.join(dataDir, 'cache', ...projectCacheDirSegments(id)),
      tempDir: path.join(dataDir, 'tmp', 'projects', id),
    }),
  });
  connection.db.prepare('INSERT INTO projects(id,data) VALUES(?,?)').run(projectId, '{}');
  connection.close();
  assert.deepEqual(await library.localRecords.list(), []);
  rmSync(path.dirname(projectFile), {recursive: true});
  const folder = path.join(dataDir, ...projectLocalDirSegments(projectId));
  const historySize = lstatSync(path.join(folder, 'history.db')).size;
  assert.ok(historySize > 0);
  assert.deepEqual(await library.localRecords.list(), [{projectId, sizeBytes: historySize, hasSuperJournal: false, hasUnfinishedTasks: false, name: 'Film', projectFile,automaticBackups:{count:0,sizeBytes:0}}]);
  await library.localRecords.delete(projectId);
  assert.equal(existsSync(folder), false);
  assert.deepEqual(readdirSync(path.join(dataDir, PROJECT_RECORDS_DIRECTORY)), []);
  assert.deepEqual(await library.localRecords.list(), []);
});

test('list exposes independent live and durable work protection beside a real hot super-journal', async t => {
  const live = new Set<string>(), f = setup(t, new Set(), id => live.has(id));
  const both = randomUUID(), onlyLive = randomUUID(), archived = randomUUID();
  const folder = f.records(both, {'history.db': 100}); f.records(onlyLive); f.records(archived);
  writeSuperJournal(path.join(folder, SUPER_JOURNAL), [path.join(folder, 'history.db-journal')]);
  writeJournal(path.join(folder, 'history.db-journal'), {names: path.join(folder, SUPER_JOURNAL)});
  const row = {projectId: both, projectFile: path.join(f.root, 'Gone.mioon'), kind: 'job' as const,
    taskId: randomUUID(), indexedAt: '2026-11-04T00:00:00.000Z', phase: 'blocked' as const, reason: 'SOURCE_UNAVAILABLE'};
  f.library.taskIndex.upsert(row); f.library.taskIndex.upsert({...row, projectId: archived, taskId: randomUUID(), phase: 'archived'});
  live.add(onlyLive);
  const bytes = readFileSync(path.join(folder, SUPER_JOURNAL)), indexed = f.library.taskIndex.listProject(both);
  const listed = new Map((await f.library.localRecords.list()).map(item => [item.projectId, item]));
  assert.deepEqual([listed.get(both)?.hasSuperJournal, listed.get(both)?.hasUnfinishedTasks], [true, true]);
  assert.deepEqual([listed.get(onlyLive)?.hasSuperJournal, listed.get(onlyLive)?.hasUnfinishedTasks], [false, true]);
  assert.deepEqual([listed.get(archived)?.hasSuperJournal, listed.get(archived)?.hasUnfinishedTasks], [false, false]);
  assert.equal((await appError(() => f.library.localRecords.delete(both))).code, 'LOCAL_RECORDS_IN_USE');
  assert.deepEqual(f.library.taskIndex.listProject(both), indexed);
  assert.deepEqual(readFileSync(path.join(folder, SUPER_JOURNAL)), bytes);
});

test('a closed application owner cannot sweep tombstones or delete orphan records', async t => {
  const f = setup(t), projectId = randomUUID(), folder = f.records(projectId, {'history.db': 27});
  const tombstone = path.join(f.dataDir, PROJECT_RECORDS_DIRECTORY, `.deleting-${randomUUID()}-${randomUUID()}`);
  mkdirSync(tombstone, {mode: 0o700}); writeFileSync(path.join(tombstone, 'keep'), 'previous deletion');
  f.library.close();
  await assert.rejects(f.library.localRecords.list(), {code: 'APP_LIBRARY_CLOSED'});
  await assert.rejects(f.library.localRecords.delete(projectId), {code: 'APP_LIBRARY_CLOSED'});
  assert.equal(existsSync(folder), true); assert.equal(readFileSync(path.join(folder, 'history.db')).length, 27);
  assert.equal(readFileSync(path.join(tombstone, 'keep'), 'utf8'), 'previous deletion');
});

test('backend retirement before a sweep and after the async check prevents records removal', async t => {
  const controller = new AbortController(), retired = Error('synthetic backend retired');
  let abortAtWork = false;
  const f = setup(t, new Set(), () => {if (abortAtWork) controller.abort(retired); return false;}, controller.signal);
  const id = randomUUID(), folder = f.records(id, {'keep': 13});
  abortAtWork = true;
  await assert.rejects(f.library.localRecords.delete(id), error => error === retired);
  assert.equal(existsSync(folder), true); assert.deepEqual(readdirSync(path.dirname(folder)), [id]);
  const tombstone = path.join(path.dirname(folder), `.deleting-${randomUUID()}-${randomUUID()}`);
  mkdirSync(tombstone, {mode: 0o700}); writeFileSync(path.join(tombstone, 'keep'), 'not swept');
  await assert.rejects(f.library.localRecords.list(), error => error === retired);
  await assert.rejects(f.library.localRecords.delete(id), error => error === retired);
  assert.equal(readFileSync(path.join(tombstone, 'keep'), 'utf8'), 'not swept');
  assert.equal(readFileSync(path.join(folder, 'keep')).length, 13);
});

test('the last synchronous open observer rejects an opening host without taking an exclusive project lease', async t => {
  const opening = new Set<string>(), has = opening.has.bind(opening), projectId = randomUUID(); let checks = 0;
  opening.has = id => {if (id === projectId && ++checks === 2) opening.add(id); return has(id);};
  const f = setup(t, opening), folder = f.records(projectId, {'history.db': 19});
  const failure = await appError(() => f.library.localRecords.delete(projectId));
  assert.deepEqual([failure.code, failure.status], ['LOCAL_RECORDS_IN_USE', 409]);
  assert.equal(checks, 2); assert.equal(readFileSync(path.join(folder, 'history.db')).length, 19);
  assert.deepEqual(readdirSync(path.dirname(folder)), [projectId]);
  assert.equal(f.library.registry.get(projectId), null, 'unregistered records are still a supported target, not a withExclusive lookup');
});
