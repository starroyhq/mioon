import {testEnv} from './helpers/test-env.ts';
import type {TypedStore, TypedServices, TypedCall} from './helpers/strict-service-responses.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync, mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync, unlinkSync, renameSync,
  symlinkSync, lstatSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as pause} from 'node:timers/promises';
import {openServerTestStore, openStore} from '../packages/business/src/project-file/test-store.ts';
import {createProjectFile} from '../packages/business/src/project-file/connection.ts';
import {FORMAT5_HISTORY_SCHEMA_VERSION, FORMAT5_PROJECT_SCHEMA_VERSION} from '../packages/business/src/project-file/schema/databases.ts';
import {setProjectOutputPublicationTestHooks} from '../packages/business/src/project-output-publication.ts';
import {ownsStoreLock} from '../packages/business/src/store-runtime.ts';
import {createServices} from '../packages/business/src/services.ts';
import {renderMockImagePng, validatePng} from '../packages/business/src/images/png.ts';
import {IMAGE_FIXED_OPTIONS, IMAGE_MODELS, imageGroupResponseSchema, imageReceiptSchema, imageTaskResponseSchema} from '../packages/contracts/src/images.ts';
import {mediaReferenceSchema} from '../packages/contracts/src/media-reference.ts';
import {errorView} from './helpers/test-error.ts';
import {schemaObjects, withoutForeignKeys, withoutProcessTargetRevisions} from './helpers/project-database.ts';
import {leaveLegacyPublication} from './helpers/legacy-project-output-fixture.ts';
import {mountProjectVolumeFixture} from './helpers/project-volume-fixture.ts';
import {nativeAppleDoubleFixture} from './helpers/apple-double-fixture.ts';
import {prepareDowngradeRelease} from './helpers/release-downgrade-fixture.ts';

interface RecoveryInput {projectId: string; name: string; providerId: string; model: string; prompt: string;
  options: Record<string, unknown>; requestId: string; [key: string]: unknown}
interface RecoveryTaskView {id: string; state: string; revision: number; [key: string]: unknown}
interface Acknowledge {id: string; groupId: string; requestId: string; revision: number; state: string;
  response?: Acknowledge; items?: Acknowledge[]; taskId?: string; cancelled?: boolean; [key: string]: unknown}
interface RecoveryFixture {readonly root: string; readonly project: {id: string}; readonly other: {id: string};
  readonly store: TypedStore; readonly services: TypedServices; readonly calls: number;
  setFault(fault: (label: string, context: unknown) => void): void;
  input(patch?: Record<string, unknown>): RecoveryInput;
  call(operation: string, input: unknown, context?: unknown): Promise<Acknowledge>;
  row(id: string): Record<string, unknown> | undefined;
  restart(): Promise<void>;
  get(id: string): Promise<RecoveryTaskView>;
  recovery(task: {id: string; revision: number}, patch?: Record<string, unknown>): Record<string, unknown>}
type Deferred = {promise: Promise<unknown>; resolve: (value?: unknown) => void; reject: (error?: unknown) => void};
interface FixtureOptions {autoRun?: boolean; generate?: (input: RecoveryInput, options: {beforeDispatch: () => void}) => Promise<unknown>}

const repo = fileURLToPath(new URL('..', import.meta.url));
const code = (expected: string) => (error: unknown) => {const failure = errorView(error); return failure.code === expected && !JSON.stringify(error).includes('PRIVATE_SENTINEL');};
const inputFor = (projectId: string, patch: Record<string, unknown> = {}): RecoveryInput => ({projectId, name: 'Recovery image', providerId: 'mock',
  model: IMAGE_MODELS.mock, prompt: 'Synthetic restart and fencing acceptance.', options: {...IMAGE_FIXED_OPTIONS},
  requestId: randomUUID(), ...patch});
let pngPromise: Promise<Buffer> | undefined;
const png = () => pngPromise ??= renderMockImagePng();
const deferred = (): Deferred => {let resolve: Deferred['resolve'] = () => {}, reject: Deferred['reject'] = () => {}; const promise = new Promise<unknown>((yes, no) => {resolve = yes; reject = no;}); return {promise, resolve, reject};};
const byName = (a: {name: string}, b: {name: string}): number => a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
const snapshot = (db: DatabaseSync): string => JSON.stringify(schemaObjects(db).filter(({type}) => type === 'table').sort(byName)
  .map(({name}) => [name, db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all()]));
const count = (db: DatabaseSync, table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as {n: number}).n;
async function until<T>(check: () => T | false | Promise<T | false>, label: string): Promise<T> {
  const end = Date.now() + 10_000;
  while (Date.now() < end) {const value = await check(); if (value) return value; await pause(5);}
  assert.fail(`Timed out waiting for ${label}`);
}
// Another project lives in a store of its own: a store holds one project.
async function foreignProject(t: import('node:test').TestContext): Promise<{id: string}> {
  const root = mkdtempSync(path.join(tmpdir(), 'mioon-image-recovery-foreign-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const store = (openStore(root) as unknown as TypedStore), services = (createServices(store, new Map()) as unknown as TypedServices);
  try {return await services.call('project.create', {name: 'Foreign project'}) as {id: string};}
  finally {await services.drain(); store.close();}
}
async function fixture(t: import('node:test').TestContext, {autoRun = true, generate}: FixtureOptions = {}): Promise<RecoveryFixture> {
  const root = mkdtempSync(path.join(tmpdir(), 'mioon-image-recovery-'));
  let store: TypedStore | undefined, services: TypedServices | undefined, calls = 0, fault: (label: string, context: unknown) => void = () => {};
  const generator = async (input: RecoveryInput, options: {beforeDispatch: () => void}) => {
    calls++;
    if (generate) return generate(input, options);
    options.beforeDispatch(); return {bytes: await png()};
  };
  function start() {
    store = (openStore(root) as unknown as TypedStore);
    services = (createServices(store!, new Map(), {env: {}, imageOptions: {autoRun, generate: generator, fault: (label: string, context: unknown) => fault(label, context)}} as never) as unknown as TypedServices);
  }
  start();
  t.after(async () => {try {await services!.drain();} finally {store!.close(); rmSync(root, {recursive: true, force: true});}});
  const project = await services!.call('project.create', {name: 'Image recovery project'}) as {id: string};
  const other = await foreignProject(t);
  const f: RecoveryFixture = {root, project, other, get store() {return store!;}, get services() {return services!;}, get calls() {return calls;},
    setFault(fn) {fault = fn;}, input: patch => inputFor(project.id, patch), call: ((op: string, input: unknown) => (services)!.call(op, input)) as RecoveryFixture['call'],
    row: (id: string) => store!.db.prepare('SELECT * FROM image_tasks WHERE id=?').get(id) as Record<string, unknown> | undefined,
    async restart() {await services!.drain(); store!.close(); start();},
    get: (id: string) => services!.call('image.task.get', {projectId: project.id, taskId: id}) as Promise<RecoveryTaskView>,
    recovery: (task: { id: unknown; revision: unknown; }, patch: Record<string,unknown> = {}) => ({projectId: project.id, taskId: task.id, expectedRevision: task.revision, requestId: randomUUID(), ...patch}),
  };
  return f;
}
const state = (f: RecoveryFixture, id: string, expected: string) => until(async () => {const value = await f.get(id); return value.state === expected && value;}, `${id} -> ${expected}`);

for (const format of ['exFAT', 'FAT32'] as const) test(`image companion conflict on ${format} is terminal and readable after downgrade`, {
  timeout: 120_000,
}, async t => {
  const volume = await mountProjectVolumeFixture(t, format);
  if (!volume) return;
  const projectFile = path.join(volume.mount, 'Film.mioon');
  const projectId = createProjectFile(projectFile, {targetFormat: FORMAT5_PROJECT_SCHEMA_VERSION});
  const options = {projectFile, locate: () => ({localDir: path.join(volume.root, 'local'),
    cacheDir: path.join(volume.root, 'cache'), tempDir: path.join(volume.root, 'publication-temp')})};
  const app = path.join(volume.root, 'app'), request = inputFor(projectId);
  const bytes = await png();
  const metadata = {...await validatePng(bytes), isMock: true, providerRequestId: null, usage: null};
  const store = openServerTestStore(options, app);
  let visible = '', companion = '', edited!: Buffer, generated = 0;
  const services = createServices(store, new Map(), {env: {}, imageOptions: {
    generate: async (_input, {beforeDispatch}) => {
      generated++;
      assert.ok(typeof beforeDispatch === 'function', 'Missing dispatch fence');
      beforeDispatch();
      return {bytes, metadata};
    },
    fault(point) {
      if (point !== 'after_media_publication') return;
      companion = nativeAppleDoubleFixture(visible, 'external edit during image registration');
      edited = readFileSync(companion);
      throw Error('Stop before image registration');
    },
  }});
  setProjectOutputPublicationTestHooks(store, {fault(point, proof, workingFile) {
    if (point === 'after_target_identity') nativeAppleDoubleFixture(workingFile!, 'before install');
    if (point === 'after_visible_create') visible = path.join(volume.mount, proof.relativePath);
  }});
  const trigger = (opened: typeof store) => opened.db.prepare(
    "SELECT sql FROM main.sqlite_schema WHERE name='image_task_state_transitions'").get()?.sql;
  const originalTrigger = trigger(store);
  let ack!: ReturnType<typeof imageTaskResponseSchema.parse>, failed!: typeof ack;
  const assertPreserved = (opened: typeof store) => {
    assert.deepEqual(readFileSync(visible), bytes);
    assert.deepEqual(readFileSync(companion), edited);
    assert.equal(opened.list('assets').length, 0);
    assert.equal(count(opened.db, 'image_versions'), 0);
    assert.equal(trigger(opened), originalTrigger);
  };
  try {
    await services.call('project.create', {name: 'Companion conflict'});
    ack = imageTaskResponseSchema.parse(await services.call('image.generate', request));
    failed = await until(async () => {
      const value = imageTaskResponseSchema.parse(await services.call('image.task.get', {projectId, taskId: ack.id}));
      return value.state === 'failed' && value;
    }, 'companion conflict');
    assert.equal(failed.errorCode, 'OUTPUT_COMPANION_CONFLICT');
    assert.equal(failed.versionId, null);
    assert.equal(generated, 1);
    assert.equal(imageGroupResponseSchema.parse(await services.call('image.group.get', {projectId, groupId: ack.groupId})).activeTaskId, null);
    await assert.rejects(services.call('image.task.recoverResult', {projectId, taskId: ack.id,
      expectedRevision: failed.revision, requestId: randomUUID()}), {code: 'OUTPUT_COMPANION_CONFLICT'});
    assertPreserved(store);
  } finally {await services.drain();store.close();}

  const verify = async (open: typeof openServerTestStore, assemble: typeof createServices) => {
    const opened = open(options, app), reader = assemble(opened, new Map());
    try {
      assert.deepEqual(await reader.call('image.task.get', {projectId, taskId: ack.id}), failed);
      assert.deepEqual(await reader.call('image.generate', request), ack);
      assertPreserved(opened);
    } finally {await reader.drain();opened.close();}
  };
  for (const tag of ['v0.5.0', 'v0.5.1'] as const) await t.test(tag, async () => {
    const root = path.join(volume.root, tag);
    mkdirSync(root);
    const release = prepareDowngradeRelease(root, tag);
    const {openServerTestStore: open} = await release.load('packages/business/src/project-file/test-store.ts') as
      {openServerTestStore: typeof openServerTestStore};
    const {createServices: assemble} = await release.load('packages/business/src/services.ts') as {createServices: typeof createServices};
    await verify(open, assemble);
  });
  await verify(openServerTestStore, createServices);
});

test('a v0.5.0 exFAT image residue is preserved when recovering an exact stage or ending a lost result', {timeout: 120_000}, async t => {
  const volume = await mountProjectVolumeFixture(t, 'exFAT');
  if (!volume) return;
  const bytes = await png();
  const metadata = {...await validatePng(bytes), isMock: true, providerRequestId: null, usage: null};
  for (const stage of ['available', 'missing'] as const) await t.test(stage, async () => {
    const projectDir = path.join(volume.mount, stage), projectFile = path.join(projectDir, 'Film.mioon');
    mkdirSync(projectDir);
    const projectId = createProjectFile(projectFile, {targetFormat: FORMAT5_PROJECT_SCHEMA_VERSION});
    const scratch = path.join(volume.root, stage);
    const open = () => openServerTestStore({projectFile, locate: () => ({localDir: path.join(scratch, 'local'),
      cacheDir: path.join(scratch, 'cache'), tempDir: path.join(scratch, 'temp')})}, path.join(scratch, 'app'));
    let calls = 0, store = open();
    const start = () => createServices(store, new Map(), {env: {}, imageOptions: {generate: async (_input, {beforeDispatch}) => {
      calls++;
      assert.ok(typeof beforeDispatch === 'function');
      beforeDispatch();
      return {bytes, metadata};
    }}});
    let services = start();
    const reopen = async () => {
      await services.drain();
      store.close();
      store = open();
      services = start();
    };
    const get = async (taskId: string) => imageTaskResponseSchema.parse(await services.call('image.task.get', {projectId, taskId}));
    const imageRow = (id: string) => store.db.prepare('SELECT input, snapshot, stagedReceipt FROM image_tasks WHERE id=?').get(id);
    const format = () => ({
      project: store.db.prepare('PRAGMA project.user_version').get()?.user_version,
      history: store.db.prepare('SELECT version FROM main.schema_version').get()?.version,
      schema: schemaObjects(store.db).filter(value => value.schema !== 'temp'),
    });
    const projectStamp = () => store.db.prepare('SELECT projectId,contentSequence,contentToken FROM project.project_file').get()!;
    try {
      await services.call('project.create', {name: 'Legacy recovery'});
      const request = inputFor(projectId);
      let legacy: ReturnType<typeof leaveLegacyPublication> | undefined;
      const remove = setProjectOutputPublicationTestHooks(store, {fault(point, proof) {
        if (point !== 'after_intent' || proof.owner.kind !== 'image') return;
        legacy = leaveLegacyPublication(store, proof, bytes);
        throw Error('Reproduce the v0.5.0 copy identity mismatch');
      }});
      let accepted: ReturnType<typeof imageTaskResponseSchema.parse>;
      let local: ReturnType<typeof imageTaskResponseSchema.parse>;
      try {
        accepted = imageTaskResponseSchema.parse(await services.call('image.generate', request));
        local = await until(async () => {const current = await get(accepted.id); return current.state === 'local_result_error' && current;}, 'legacy image local result');
      } finally {remove();}
      assert.ok(legacy);
      legacy.assertRetained();
      assert.equal(local.errorCode, 'IMAGE_RESULT_INVALID');
      const originalRow = imageRow(accepted.id), originalFormat = format(), originalStamp = projectStamp();
      assert.ok(typeof originalRow?.stagedReceipt === 'string');
      const originalReceipt = imageReceiptSchema.parse(JSON.parse(originalRow.stagedReceipt));
      if (stage === 'missing') unlinkSync(legacy.stageFile);
      assert.equal(originalFormat.project, FORMAT5_PROJECT_SCHEMA_VERSION);
      assert.equal(originalFormat.history, FORMAT5_HISTORY_SCHEMA_VERSION);

      await reopen();
      assert.deepEqual(await get(accepted.id), local);
      assert.deepEqual(await services.call('image.generate', request), accepted);
      const recovery = {projectId, taskId: accepted.id, expectedRevision: local.revision, requestId: randomUUID()};
      const recoveryAck = imageTaskResponseSchema.parse(await services.call('image.task.recoverResult', recovery));
      assert.equal(recoveryAck.state, 'persisting');
      const expectedState = stage === 'available' ? 'succeeded' : 'failed';
      const finished = await until(async () => {const current = await get(accepted.id); return current.state === expectedState && current;}, 'terminal old image recovery');
      assert.equal(finished.errorCode, stage === 'missing' ? 'IMAGE_OUTPUT_RECOVERY_FAILED' : null);
      assert.equal(finished.versionId, stage === 'missing' ? null : originalReceipt.versionId);
      assert.equal(finished.dispatched, true);
      assert.equal(finished.revision, recoveryAck.revision + 1);
      const group = imageGroupResponseSchema.parse(await services.call('image.group.get', {projectId, groupId: accepted.groupId}));
      assert.equal(group.activeTaskId, null);
      assert.equal(group.headVersionId, finished.versionId);
      assert.deepEqual(imageRow(accepted.id), originalRow);
      assert.deepEqual(format(), originalFormat);
      const finishedStamp = projectStamp();
      assert.equal(finishedStamp.projectId, originalStamp.projectId);
      assert.ok(Number(finishedStamp.contentSequence) > Number(originalStamp.contentSequence), 'releasing the group is a normal project edit');
      if (stage === 'available') {
        assert.equal(count(store.db, 'assets'), 1);
        assert.equal(count(store.db, 'image_versions'), 1);
        const asset = store.get('assets', originalReceipt.assetId);
        assert.ok(asset && typeof asset === 'object' && 'reference' in asset);
        const reference = mediaReferenceSchema.parse(asset.reference);
        assert.equal(reference.fullSha256, originalReceipt.sha256);
        const published = path.join(projectDir, reference.path);
        assert.notEqual(published, legacy.target);
        assert.deepEqual(readFileSync(published), bytes);
      } else {
        assert.equal(count(store.db, 'assets'), 0);
        assert.equal(count(store.db, 'image_versions'), 0);
      }
      assert.equal(calls, 1);
      legacy.assertOriginalFile();

      await reopen();
      assert.deepEqual(await get(accepted.id), finished);
      assert.deepEqual(await services.call('image.task.recoverResult', recovery), recoveryAck);
      assert.deepEqual(await services.call('image.generate', request), accepted);
      await assert.rejects(services.call('image.task.recoverResult', {...recovery, requestId: randomUUID(), expectedRevision: finished.revision}),
        stage === 'missing' ? {code: 'IMAGE_OUTPUT_RECOVERY_FAILED', message: /无法核实原任务的文件身份。已有文件已保留/u} : {code: 'IMAGE_STATE_CONFLICT'});
      assert.deepEqual(imageRow(accepted.id), originalRow);
      assert.deepEqual(format(), originalFormat);
      assert.deepEqual(projectStamp(), finishedStamp);
      assert.equal(calls, 1);
      legacy.assertOriginalFile();
    } finally {
      await services.drain();
      store.close();
    }
  });
});

test('synthetic exception before request receipt rolls back all admission rows and dispatch remains zero', async t => {
  const f = await fixture(t), before = snapshot(f.store.db), input = f.input();
  f.setFault(label => {if (label === 'before_request_receipt') throw Error('synthetic pre-commit fault');});
  await assert.rejects(f.call('image.generate', input), /synthetic pre-commit fault/);
  await pause(0);
  assert.equal(snapshot(f.store.db), before); assert.equal(f.calls, 0);
  assert.equal(await f.call('image.request.get', {projectId: f.project.id, requestId: input.requestId}), null);
  assert.deepEqual((readdirSync(path.join(f.root, 'media')) as unknown), []);
  f.setFault(() => {}); await f.restart();
  assert.equal(((await f.call('image.task.list', {projectId: f.project.id})).items)!.length, 0); assert.equal(f.calls, 0);
});

test('unknown acceptance ACK is recovered by request lookup; exact replay never enqueues and restart requires explicit cancellation', async t => {
  const f = await fixture(t), input = f.input();
  f.setFault(label => {if (label === 'after_acceptance') throw Error('synthetic lost ACK');});
  await assert.rejects(f.call('image.generate', input), /synthetic lost ACK/);
  f.setFault(() => {});
  const before = snapshot(f.store.db), changes = f.store.db.prepare('SELECT total_changes() AS n').get()!.n;
  const receipt = await f.call('image.request.get', {projectId: f.project.id, requestId: input.requestId});
  assert.equal((receipt.response)!.state, 'queued'); assert.equal(f.calls, 0);
  assert.deepEqual(await f.call('image.generate', input), receipt.response); await pause(0);
  assert.equal(snapshot(f.store.db), before); assert.equal(f.store.db.prepare('SELECT total_changes() AS n').get()!.n, changes);
  assert.equal(f.calls, 0);
  await f.restart();
  // No renderer instance or original browser session is needed for discovery.
  const discovered = (await f.call('image.task.list', {projectId: f.project.id})).items;
  assert.equal((discovered)!.length, 1); assert.equal((discovered)![0].state, 'interrupted_before_dispatch');
  assert.deepEqual((await f.call('image.request.get', {projectId: f.project.id, requestId: input.requestId})).response, receipt.response);
  assert.deepEqual(await f.call('image.generate', input), receipt.response); assert.equal(f.calls, 0);
  const cancelled = await f.call('image.task.cancelQueued', f.recovery((discovered)![0]));
  assert.equal(cancelled.state, 'cancelled_before_dispatch'); assert.equal(f.calls, 0);
});

for (const phase of ['after_dispatch_fence', 'after_result_manifest', 'after_result_receipt', 'after_media_publication', 'before_result_commit'])
  test(`synthetic exception at ${phase} preserves ambiguity or local output, and recovery never regenerates`, async t => {
    const f = await fixture(t), input = f.input();
    f.setFault(label => {if (label === phase) throw Error('PRIVATE_SENTINEL synthetic checkpoint fault');});
    const ack = await f.call('image.generate', input), expected = phase === 'after_dispatch_fence' ? 'outcome_unknown' : 'local_result_error';
    const failed = await state(f, ack.id, expected);
    assert.equal(f.calls, 1); assert.equal(failed.versionId, null); assert.equal(failed.dispatched, true);
    assert.ok(!JSON.stringify(failed).includes('PRIVATE_SENTINEL')); assert.equal(count(f.store.db, 'assets'), 0); assert.equal(count(f.store.db, 'image_versions'), 0);
    const before = snapshot(f.store.db);
    assert.deepEqual((await f.call('image.request.get', {projectId: f.project.id, requestId: input.requestId})).response, ack);
    assert.deepEqual(await f.call('image.generate', input), ack); assert.equal(snapshot(f.store.db), before);
    f.setFault(() => {}); await f.restart();
    const current = await f.get(ack.id); assert.equal(current.state, expected); assert.equal(f.calls, 1);
    if (phase === 'after_dispatch_fence') {
      await assert.rejects(f.call('image.task.recoverResult', f.recovery(current)), code('IMAGE_RESULT_INVALID'));
      await assert.rejects(f.call('image.task.cancelQueued', f.recovery(current)), code('IMAGE_STATE_CONFLICT'));
      assert.equal(f.calls, 1); return;
    }
    const recoveryInput = f.recovery(current), recoveryAck = await f.call('image.task.recoverResult', recoveryInput);
    assert.equal(recoveryAck.state, 'persisting');
    assert.deepEqual(await f.call('image.task.recoverResult', recoveryInput), recoveryAck);
    await assert.rejects(f.call('image.task.cancelQueued', {...recoveryInput, requestId: randomUUID()}), code('IMAGE_REVISION_CONFLICT'));
    await assert.rejects(f.call('image.task.recoverResult', {...recoveryInput, requestId: randomUUID()}), code('IMAGE_REVISION_CONFLICT'));
    const result = await state(f, ack.id, 'succeeded');
    assert.equal(f.calls, 1); assert.equal(count(f.store.db, 'assets'), 1); assert.equal(count(f.store.db, 'image_versions'), 1);
    assert.deepEqual(await f.call('image.task.recoverResult', recoveryInput), recoveryAck, 'historical local-recovery response retained');
    const version = ((await f.call('image.version.list', {projectId: f.project.id, groupId: ack.groupId})).items)![0];
    assert.equal(version.id, result.versionId); assert.equal(version.number, 1);
    assert.ok(typeof version.assetId==='string');
    const asset = JSON.parse(String(f.store.db.prepare('SELECT data FROM assets WHERE id=?').get(version.assetId)!.data)) as Record<string, unknown>;
    const reference = mediaReferenceSchema.parse(asset.reference);assert.equal(reference.pathForm,'relative');assert.match(reference.path,/^生成\//u);
    assert.deepEqual(readFileSync(path.join(f.root, reference.path)), await png());
    await f.restart(); assert.equal((await f.get(ack.id)).versionId, result.versionId); assert.equal(f.calls, 1);
    assert.equal(count(f.store.db, 'image_versions'), 1);
  });

for (const variant of ['owner-root', 'owner-directory', 'task-deleted', 'task-reassigned', 'group-reassigned', 'input-changed', 'revision-advanced'])
  test(`await boundary fences ${variant} and prevents foreign writes or late private file publication`, async t => {
    const gate = deferred(), entered = deferred();
    const f = await fixture(t, {generate: async (_input, {beforeDispatch}) => {beforeDispatch(); entered.resolve(); return gate.promise;}});
    const ack = await f.call('image.generate', f.input()); await entered.promise;
    const db = f.store.db;
    if (variant === 'owner-root') {Object.defineProperty(f.store,'root',{value:`${f.root}/lost-owner`});t.after(()=>Object.defineProperty(f.store,'root',{value:f.root}));}
    if (variant === 'owner-directory') {Object.defineProperty(f.store,'projectDir',{value:`${f.root}/lost-owner`});t.after(()=>Object.defineProperty(f.store,'projectDir',{value:f.root}));}
    const observe = async () => {
      const before = snapshot(db), changes = db.prepare('SELECT total_changes() AS n').get()!.n;
      gate.resolve({bytes: await png()});
      // Give the live worker its normal continuation before Stop, so shutdown is
      // not the reason an ownership/revision defect appears to be fenced.
      await pause(100);
      assert.equal(snapshot(db), before);
      // Joining the owned worker also rules out a later publication after return.
      await f.services.drain();
      assert.equal(snapshot(db), before); assert.equal(db.prepare('SELECT total_changes() AS n').get()!.n, changes);
    };
    if (variant.startsWith('owner-')) await observe();
    else await withoutForeignKeys(db, async () => {
      // Rows that leave or belong to a project this store does not hold. Foreign
      // keys stay off until the worker is joined, so a write past the fence shows
      // in the snapshot instead of failing on a foreign key.
      db.exec('PRAGMA ignore_check_constraints=ON; DROP TRIGGER immutable_image_task_identity; DROP TRIGGER image_task_state_transitions; DROP TRIGGER immutable_image_group_identity; DROP TRIGGER retain_image_tasks;');
      if (variant === 'task-deleted') db.prepare('DELETE FROM image_tasks WHERE id=?').run(ack.id);
      if (variant === 'task-reassigned') withoutProcessTargetRevisions(db, ['image_tasks'], () =>
        db.prepare('UPDATE image_tasks SET projectId=? WHERE id=?').run(f.other.id, ack.id));
      if (variant === 'group-reassigned') db.prepare('UPDATE image_groups SET projectId=? WHERE id=?').run(f.other.id, ack.groupId);
      if (variant === 'input-changed') db.prepare('UPDATE image_tasks SET input=? WHERE id=?').run(JSON.stringify({...JSON.parse((f.row(ack.id))!.input as string), prompt: 'Foreign replacement'}), ack.id);
      if (variant === 'revision-advanced') db.prepare('UPDATE image_tasks SET revision=revision+1 WHERE id=?').run(ack.id);
      await observe();
    });
    assert.equal(f.calls, 1); assert.deepEqual((readdirSync(path.join(f.root, 'media')) as unknown), []);
    assert.equal(existsSync(path.join(f.root,'.mioon-store','tmp','image-staging')), false);
    if (variant.startsWith('owner-')) assert.equal(ownsStoreLock(f.store), false);

  });

for (const dispatched of [false, true]) test(`bounded Stop joins a noncooperative generator and fences late callbacks (${dispatched ? 'after' : 'before'} dispatch)`, async t => {
  const gate = deferred(), entered = deferred(); let callback: () => void;
  const f = await fixture(t, {generate: async (_input, {beforeDispatch}) => {
    callback = beforeDispatch; if (dispatched) beforeDispatch(); entered.resolve(); return gate.promise;
  }});
  const ack = await f.call('image.generate', f.input()); await entered.promise;
  const queued = await f.call('image.generate', f.input({name: 'Still queued'}));
  const started = Date.now(); await f.services.drain();
  assert.ok(Date.now() - started < 2500, 'noncooperative adapter must not consume the five-second shutdown deadline');
  const current = await f.get(ack.id);
  assert.equal(current.state, dispatched ? 'outcome_unknown' : 'interrupted_before_dispatch');
  assert.equal((await f.get(queued.id)).state, 'queued'); assert.equal(f.calls, 1);
  const before = snapshot(f.store.db);
  assert.throws(() => callback(), code('IMAGE_SERVICE_STOPPED'));
  gate.resolve({bytes: await png()}); await pause(20);
  assert.equal(snapshot(f.store.db), before); assert.equal(f.calls, 1);
  assert.equal(count(f.store.db, 'assets'), 0); assert.deepEqual((readdirSync(path.join(f.root, 'media')) as unknown), []);
  await assert.rejects(f.call('image.generate', f.input()), code('IMAGE_SERVICE_STOPPED'));
  await f.restart(); assert.equal((await f.get(queued.id)).state, 'interrupted_before_dispatch'); assert.equal(f.calls, 1);
});

test('cancellation while another task owns the worker removes only the undispatched task and never calls its generator', async t => {
  const gate = deferred(), entered = deferred();
  const f = await fixture(t, {generate: async (_input, {beforeDispatch}) => {beforeDispatch(); entered.resolve(); return gate.promise;}});
  const first = await f.call('image.generate', f.input()); await entered.promise;
  const second = await f.call('image.generate', f.input({name: 'Cancel queued only'}));
  const cancelled = await f.call('image.task.cancelQueued', f.recovery(second));
  assert.equal(cancelled.state, 'cancelled_before_dispatch'); assert.equal(cancelled.dispatched, false);
  gate.resolve({bytes: await png()}); await state(f, first.id, 'succeeded'); await pause(10);
  assert.equal((await f.get(second.id)).state, 'cancelled_before_dispatch'); assert.equal(f.calls, 1); assert.equal(count(f.store.db, 'assets'), 1);
});

test('an unregistered image with an intact stage completes once under a new name after its target is replaced', async t => {
  const f = await fixture(t), input = f.input();
  f.setFault(label => {if (label === 'after_media_publication') throw Error('synthetic result pause');});
  const ack = await f.call('image.generate', input), paused = await state(f, ack.id, 'local_result_error');
  f.setFault(() => {});
  const stage = imageReceiptSchema.parse(JSON.parse(String(f.row(ack.id)?.stagedReceipt)));
  const directory = path.join(f.root, '生成'), [name] = readdirSync(directory);
  assert.ok(name);
  const target = path.join(directory, name), original = target + '.original';
  renameSync(target, original);
  const foreignBytes = Buffer.from('Synthetic unrelated file');
  writeFileSync(target, foreignBytes, {flag: 'wx', mode: 0o600});
  const foreign = lstatSync(target, {bigint: true});
  const request = f.recovery(paused), accepted = await f.call('image.task.recoverResult', request);
  assert.equal(accepted.state, 'persisting');
  await state(f, ack.id, 'succeeded');
  const asset = f.store.db.prepare('SELECT data FROM assets WHERE id=?').get(stage.assetId);
  assert.ok(asset);
  const reference = mediaReferenceSchema.parse(JSON.parse(String(asset.data)).reference);
  assert.equal(reference.pathForm, 'relative');
  const file = path.join(f.root, reference.path);
  assert.notEqual(file, target);
  assert.deepEqual(readFileSync(file), await png());
  const retained = lstatSync(target, {bigint: true});
  assert.deepEqual([retained.dev, retained.ino, retained.birthtimeNs], [foreign.dev, foreign.ino, foreign.birthtimeNs]);
  assert.deepEqual(readFileSync(target), foreignBytes);
  assert.deepEqual(readFileSync(original), await png());
  assert.deepEqual(await f.call('image.task.recoverResult', request), accepted);
  assert.deepEqual(await f.call('image.generate', input), ack);
  assert.equal(count(f.store.db, 'assets'), 1);
  assert.equal(count(f.store.db, 'image_versions'), 1);
  assert.equal(f.calls, 1);
});

for (const variant of ['staged-symlink', 'directory-symlink', 'receipt-identity', 'receipt-path', 'oversized-receipt'])
  test(`local recovery rejects ${variant}, retains evidence and does not delete foreign bytes`, async t => {
    const f = await fixture(t);
    f.setFault(label => {if (label === 'after_result_receipt') throw Error('synthetic result pause');});
    const ack = await f.call('image.generate', f.input()), local = await state(f, ack.id, 'local_result_error'); f.setFault(() => {});
    const row = f.row(ack.id), receipt = JSON.parse((row)!.stagedReceipt as string), directory = path.join(f.root,'.mioon-store','tmp','image-staging');
    const external = mkdtempSync(path.join(tmpdir(), 'mioon-image-foreign-')); t.after(() => rmSync(external, {recursive: true, force: true}));
    const foreign = path.join(external, `${ack.id}.png`), foreignBytes = Buffer.from('PRIVATE_SENTINEL retained foreign file');
    writeFileSync(foreign, foreignBytes, {mode: 0o600});
    if (variant === 'staged-symlink') {unlinkSync(path.join(directory, `${ack.id}.png`)); symlinkSync(foreign, path.join(directory, `${ack.id}.png`));}
    if (variant === 'directory-symlink') {renameSync(directory, path.join(f.root, 'original-image-staging')); symlinkSync(external, directory);}
    if (variant.startsWith('receipt-') || variant === 'oversized-receipt') {
      f.store.db.exec('PRAGMA ignore_check_constraints=ON; DROP TRIGGER immutable_image_task_identity; DROP TRIGGER image_task_state_transitions;');
      const bad = variant === 'receipt-identity' ? {...receipt, projectId: f.other.id} : variant === 'receipt-path' ? {...receipt, assetId: '../foreign'} : {...receipt, private: 'PRIVATE_SENTINEL'.repeat(400)};
      f.store.db.prepare('UPDATE image_tasks SET stagedReceipt=? WHERE id=?').run(JSON.stringify(bad), ack.id);
      const before = snapshot(f.store.db);
      await assert.rejects(f.call('image.task.recoverResult', f.recovery(local)), code('IMAGE_RECORD_INVALID'));
      await assert.rejects(f.get(ack.id), code('IMAGE_RECORD_INVALID')); assert.equal(snapshot(f.store.db), before);
    } else {
      const input = f.recovery(local), accepted = await f.call('image.task.recoverResult', input);
      assert.equal(accepted.state, 'persisting'); await state(f, ack.id, 'local_result_error');
    }
    assert.deepEqual(readFileSync(foreign), foreignBytes); assert.equal(f.calls, 1);
    assert.equal(count(f.store.db, 'assets'), 0); assert.equal(count(f.store.db, 'image_versions'), 0);
    if (variant === 'staged-symlink') assert.equal(lstatSync(path.join(directory, `${ack.id}.png`)).isSymbolicLink(), true);
    if (variant === 'directory-symlink') assert.equal(lstatSync(directory).isSymbolicLink(), true);
  });

function childEnvironment() {
  const env = {...testEnv()};
  for (const key of Object.keys(env)) if (/^(?:MIOON_|RUNWAY|ARK_|VEO_|GEMINI_|GOOGLE_|MINIMAX_|VIDU_|OPENAI_|ANTHROPIC_|AZURE_|AWS_|NODE_OPTIONS$|HTTPS?_PROXY$|ALL_PROXY$)/i.test(key)) delete env[key];
  return {...env,};
}
async function child(script: string, args: string[], expectedCode: number|undefined = 0) {
  const process = spawn(globalThis.process.execPath, ['--input-type=module', '-e', script, ...args],
    {cwd: repo, env: childEnvironment(), stdio: ['ignore', 'pipe', 'pipe']});
  let stdout = '', stderr = '';
  process.stdout.setEncoding('utf8').on('data', bytes => {stdout += bytes;}); process.stderr.setEncoding('utf8').on('data', bytes => {stderr = (stderr + bytes).slice(-10_000);});
  const timer = setTimeout(() => process.kill('SIGKILL'), 20_000);
  try {
    const [exitCode, signal] = await new Promise<([code: number | null, signal: NodeJS.Signals | null])>((resolve, reject) => {process.once('error', reject); process.once('close', (...result) => resolve(result));});
    assert.equal(signal, null, stderr); assert.equal(exitCode, expectedCode, stdout + stderr); return stdout;
  } finally {clearTimeout(timer);}
}
const childImports = `
  import {openStore} from './packages/business/src/project-file/test-store.ts';
  import {createServices} from './packages/business/src/services.ts';
  import {renderMockImagePng} from './packages/business/src/images/png.ts';
  import {appendFileSync,readFileSync,existsSync} from 'node:fs';
  import path from 'node:path';
  import {randomUUID} from 'node:crypto';
  const [root,encoded,phase]=process.argv.slice(1), input=JSON.parse(encoded), counter=path.join(root,'synthetic-adapter-calls');
  const store=openStore(root);
`;

for (const phase of ['after_dispatch_fence', 'after_result_manifest']) test(`actual process exit at ${phase} restarts without automatic generation or invented result`, async t => {
  const root = mkdtempSync(path.join(tmpdir(), 'mioon-image-crash-')); t.after(() => rmSync(root, {recursive: true, force: true}));
  const store = (openStore(root) as unknown as TypedStore), services = (createServices(store, new Map(), {env: {}, imageOptions: {autoRun: false}}) as unknown as TypedServices);
  const project = await services.call('project.create', {name: 'Actual process crash'}), input = inputFor(project.id);
  await services.drain(); store.close();
  const crash = childImports + `
    const services=createServices(store,new Map(),{env:{},imageOptions:{generate:async(_input,{beforeDispatch})=>{
      appendFileSync(counter,'call\\n',{mode:0o600});beforeDispatch();return {bytes:await renderMockImagePng()};
    },fault:label=>{if(label===phase)process.exit(73);}}});
    await services.call('image.generate',input);
    await new Promise(()=>{});
  `;
  await child(crash, [root, JSON.stringify(input), phase], 73);
  assert.equal(readFileSync(path.join(root, 'synthetic-adapter-calls'), 'utf8'), 'call\n');
  // Read the evidence through a store that leaves the crashed process's lock for the next owner.
  const evidence = openStore(root);
  try {
    const raw = evidence.db.prepare('SELECT * FROM image_tasks WHERE requestId=?').get(input.requestId);
    assert.equal((raw)!.state, 'dispatching'); assert.equal((raw)!.dispatched, 1); assert.equal((raw)!.stagedReceipt, null);
    assert.equal(count(evidence.db, 'assets'), 0); assert.equal(count(evidence.db, 'image_versions'), 0);
    assert.equal(existsSync(path.join(root,'.mioon-store','tmp','image-staging', `${(raw)!.id}.json`)), phase === 'after_result_manifest');
  } finally {evidence.close();}
  // This is a new OS process and exclusive owner, not the original worker's catch path.
  const recover = childImports + `
    const services=createServices(store,new Map(),{env:{},imageOptions:{generate:async()=>{
      appendFileSync(counter,'unexpected-call\\n',{mode:0o600});throw Error('recovery invoked provider');
    }}});
    const receipt=await services.call('image.request.get',{projectId:input.projectId,requestId:input.requestId});
    const listing=await services.call('image.task.list',{projectId:input.projectId});
    const task=listing.items[0], raw=store.db.prepare('SELECT * FROM image_tasks WHERE id=?').get(task.id);
    const initial={state:task.state,stagedReceipt:raw.stagedReceipt!==null,assets:store.db.prepare('SELECT count(*) n FROM assets').get().n};
    let outcome,errorCode=null;
    try{
      outcome=await services.call('image.task.recoverResult',{projectId:input.projectId,taskId:task.id,expectedRevision:task.revision,requestId:randomUUID()});
      const deadline=Date.now()+10000;
      while(Date.now()<deadline){const current=await services.call('image.task.get',{projectId:input.projectId,taskId:task.id});if(current.state==='succeeded'){outcome=current;break;}await new Promise(r=>setTimeout(r,5));}
    }catch(error){errorCode=error.code;}
    const final=await services.call('image.task.get',{projectId:input.projectId,taskId:task.id});
    const result={receipt,listing,initial,final,errorCode,calls:readFileSync(counter,'utf8'),versions:store.db.prepare('SELECT count(*) n FROM image_versions').get().n};
    await services.drain();store.close();process.stdout.write(JSON.stringify(result));
  `;
  const result = JSON.parse(await child(recover, [root, JSON.stringify(input), phase]));
  assert.equal(result.receipt.response.state, 'queued'); assert.equal(result.receipt.response.revision, 1);
  assert.equal(result.listing.items.length, 1); assert.equal(result.calls, 'call\n'); assert.equal(result.initial.assets, 0);
  if (phase === 'after_dispatch_fence') {
    assert.equal(result.initial.state, 'outcome_unknown'); assert.equal(result.initial.stagedReceipt, false);
    assert.equal(result.errorCode, 'IMAGE_RESULT_INVALID'); assert.equal(result.final.state, 'outcome_unknown'); assert.equal(result.versions, 0);
  } else {
    assert.equal(result.initial.state, 'local_result_error'); assert.equal(result.initial.stagedReceipt, true);
    assert.equal(result.errorCode, null); assert.equal(result.final.state, 'succeeded'); assert.equal(result.versions, 1);
    assert.ok(existsSync(path.join(root,'.mioon-store','tmp','image-staging', `${result.final.id}.json`)), 'durable manifest is retained after recovery');
  }
});
