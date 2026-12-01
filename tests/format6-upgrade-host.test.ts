import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {type TestContext} from 'node:test';
import {projectFormatUpgradeFromError, type ProjectFormatUpgradeAction, type ProjectFormatUpgradePreview}
  from '../packages/contracts/src/project-format-upgrade.ts';
import {startServer} from './helpers/test-server.ts';
import {createServerProject} from './helpers/project-database.ts';

const token = 'synthetic-format-upgrade-native';
type Server = Awaited<ReturnType<typeof startServer>>;

async function fixture(t: TestContext) {
  const dataDir = mkdtempSync(path.join(realpathSync(tmpdir()), 'mioon-format-upgrade-host-'));
  let server: Server | undefined;
  t.after(async () => {
    await server?.close();
    rmSync(dataDir, {recursive: true, force: true});
  });
  function seed(projectFormat: 3 | 4 | 5) {
    const {projectId, store} = createServerProject(dataDir, {projectFormat});
    store.close();
    return projectId;
  }
  async function start(projectFormatForTest?: 5, localDraftChannel: 'web' | 'development' = 'development') {
    await server?.close();
    server = await startServer({dataDir, token, port: 0, localDraftChannel,
      projectFormatForTest, comfyModule: 'skip'});
    const {markOpened, confirmFormatUpgrade, formatUpgradeStatus} = server.projectEntries;
    assert.ok(markOpened && confirmFormatUpgrade && formatUpgradeStatus);
    return {...server.projectEntries, markOpened, confirmFormatUpgrade, formatUpgradeStatus};
  }
  async function post(url: string, body: object) {
    const response = await fetch(server!.url + url, {method: 'POST',
      headers: {'content-type': 'application/json', authorization: 'Bearer ' + token}, body: JSON.stringify(body)});
    return {status: response.status, body: await response.json()};
  }
  function rpc(projectId: string, operation: string, input: object = {}) {
    return post('/api/projects/' + projectId + '/rpc', {operation, input: {projectId, ...input}});
  }
  return {start, seed, post, rpc};
}

test('a ready native window confirms its original FPS request after the other window closes', async t => {
  const f = await fixture(t);
  const previous = await f.start(5);
  const {projectId} = await previous.create({name: 'Original project', timelinePresetId: 'landscape_1080'});
  let native = await f.start();
  const windowId = randomUUID(), contextId = randomUUID(), requestId = randomUUID(), other = randomUUID();
  const owner = {projectId, windowId, contextId, requestId};
  await native.acquire({projectId, windowId});
  await native.markOpened({windowId, contextId});
  const initial = await f.rpc(projectId, 'project.get');
  assert.equal(initial.status, 200, JSON.stringify(initial.body));
  assert.equal(initial.body.data.projectFormatVersion, 5);
  assert.equal(initial.body.data.timeline.capabilities.speedRequiresUpgrade, true);
  const action = {kind: 'timeline-fps', fps: 25} as const;
  const planned = await f.rpc(projectId, 'sequence.preview', {requestId, origin: 'user',
    formatIntent: {side: 'timeline', operation: action}});
  assert.equal(planned.status, 409, JSON.stringify(planned.body));
  const preview = projectFormatUpgradeFromError(planned.body.error);
  assert.ok(preview);
  assert.equal(preview.projectVersion, 5);
  assert.equal(preview.targetProjectVersion, 6);
  assert.deepEqual(await f.rpc(projectId, 'project.get'), initial);
  assert.deepEqual(await native.formatUpgradeStatus(owner), {projectId, requestId, status: 'unknown'});

  const confirmation = {...owner, preview, action};
  await assert.rejects(async () => native.confirmFormatUpgrade({...confirmation, contextId: randomUUID()}),
    {code: 'PROJECT_ENTRY_UNAVAILABLE'});
  await native.acquire({projectId, windowId: other});
  await assert.rejects(async () => native.confirmFormatUpgrade(confirmation),
    {code: 'PROJECT_FORMAT_UPGRADE_FAILED', details: {reason: 'PROJECT_IN_USE'}});
  assert.deepEqual(await f.rpc(projectId, 'project.get'), initial);
  native.release({windowId: other, closed: true});

  await assert.rejects(async () => native.confirmFormatUpgrade({...confirmation, action: {...action, fps: 24}}),
    {code: 'SEQUENCE_EDIT_REQUEST_REUSED'});
  assert.deepEqual(await f.rpc(projectId, 'project.get'), initial);

  native = await f.start();
  await native.acquire({projectId, windowId});
  await native.markOpened({windowId, contextId});
  assert.deepEqual(await native.formatUpgradeStatus(owner), {projectId, requestId, status: 'unknown'});
  await assert.rejects(async () => native.confirmFormatUpgrade(confirmation),
    {code: 'PROJECT_FORMAT_UPGRADE_REQUEST_INVALID'});
  const replanned = await f.rpc(projectId, 'sequence.preview', {requestId, origin: 'user',
    formatIntent: {side: 'timeline', operation: action}});
  assert.equal(replanned.status, 409);
  const reconfirmation = {...confirmation, preview: projectFormatUpgradeFromError(replanned.body.error)!};
  assert.deepEqual(reconfirmation.preview, preview);

  const progress: unknown[] = [];
  const result = await native.confirmFormatUpgrade(reconfirmation, event => progress.push(event));
  assert.equal(result.status, 'applied');
  if (result.status !== 'applied') assert.fail(JSON.stringify(result));
  assert.equal(result.receipt.requestId, requestId);
  assert.deepEqual(progress, [{projectId, requestId, phase: 'upgrading'}]);
  assert.deepEqual(await native.formatUpgradeStatus(owner), result);
  assert.deepEqual(await native.confirmFormatUpgrade(confirmation, () => assert.fail('replayed progress')), result);
  await assert.rejects(async () => native.confirmFormatUpgrade({...confirmation, action: {...action, fps: 24}}),
    {code: 'SEQUENCE_EDIT_REQUEST_REUSED'});
  const upgraded = (await f.rpc(projectId, 'project.get')).body.data;
  assert.equal(upgraded.projectFormatVersion, 6);
  assert.equal(upgraded.timeline.capabilities.speed, true);
  assert.equal(upgraded.timeline.fps, 25);
});

test('an original edit refusal survives a successful format conversion and a host restart', async t => {
  const f = await fixture(t);
  const previous = await f.start(5);
  const {projectId} = await previous.create({name: 'Original project', timelinePresetId: 'landscape_1080'});
  let native = await f.start();
  const windowId = randomUUID(), contextId = randomUUID(), requestId = randomUUID();
  const owner = {projectId, windowId, contextId, requestId};
  await native.acquire({windowId, projectId});
  await native.markOpened({windowId, contextId});
  const action: ProjectFormatUpgradeAction = {kind: 'clip-speed', clipId: randomUUID(), setting: {
    speed: {kind: 'constant', rate: {numerator: 2, denominator: 1}},
    direction: 'forward', pitchShift: true, interpolation: 'off',
  }};
  const planned = await f.rpc(projectId, 'sequence.preview', {requestId, origin: 'user',
    speedIntent: {side: 'timeline', operation: action}});
  const preview = projectFormatUpgradeFromError(planned.body.error);
  assert.ok(preview, JSON.stringify(planned.body));
  const result = await native.confirmFormatUpgrade({...owner, preview, action});
  assert.equal(result.status, 'action-rejected');
  if (result.status !== 'action-rejected') assert.fail(JSON.stringify(result));
  assert.equal(result.projectVersion, 6);
  assert.equal(result.error.code, 'CLIP_NOT_FOUND', JSON.stringify(result));
  native = await f.start();
  await native.acquire({windowId, projectId});
  await native.markOpened({windowId, contextId});
  assert.deepEqual(await native.formatUpgradeStatus(owner), result);
  assert.equal((await f.rpc(projectId, 'project.get')).body.data.projectFormatVersion, 6);
});

test('the current release creates format 6 and upgrades format 3 and 4 only to format 5 on open', async t => {
  const f = await fixture(t);
  const projects = [f.seed(3), f.seed(4)];
  await f.start();
  const created = await f.post('/api/rpc', {operation: 'project.create', input: {name: 'New editing project'}});
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal((await f.rpc(created.body.data.id, 'project.get')).body.data.projectFormatVersion, 6);
  await f.start(undefined, 'web');
  for (const projectId of projects) {
    const before = await f.rpc(projectId, 'project.get');
    const preview: ProjectFormatUpgradePreview | null = projectFormatUpgradeFromError(before.body.error);
    assert.ok(preview, JSON.stringify(before.body));
    assert.equal(preview.targetProjectVersion, 5);
    const upgraded = await f.post('/api/projects/' + projectId + '/format-upgrade', {preview});
    assert.equal(upgraded.status, 200, JSON.stringify(upgraded.body));
    assert.equal((await f.rpc(projectId, 'project.get')).body.data.projectFormatVersion, 5);
  }
});
