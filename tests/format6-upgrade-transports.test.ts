import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdtemp, readFile, realpath, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import type {Readable} from 'node:stream';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {ClientError, createClient, discoverSchema, modelOperationDefinition} from '@mioon/client';
import {mediaExecutable} from '../packages/business/src/media-environment.ts';
import {projectRpcPath} from '../packages/contracts/src/project-file.ts';
import {projectFormatUpgradeFromError} from '../packages/contracts/src/project-format-upgrade.ts';
import type {ProjectFormatUpgradePreview} from '../packages/contracts/src/project-format-upgrade.ts';
import {projectFormatUpgradeOperation, projectFormatUpgradeReadOperation} from '../packages/contracts/src/project-format-upgrade-public.ts';
import type {SequenceEditEnvelope, SequenceEditReceipt} from '../packages/contracts/src/sequence-edit.ts';
import {testEnv} from './helpers/test-env.ts';
import {startServer} from './helpers/test-server.ts';

const execute = promisify(execFile);
const repo = fileURLToPath(new URL('..', import.meta.url));
const token = 'synthetic-upgrade-transport-test-token';

function transportEnv(url: string): Record<string, string> {
  const env: Record<string, string> = {...testEnv(), MIOON_BASE_URL: url, MIOON_TOKEN: token};
  delete env.MIOON_CONNECTION_FILE;
  delete env.MIOON_TOKEN_FILE;
  return env;
}

type ResponseEnvelope = {ok: true; data: unknown} | {
  ok: false; error: {code: string; message: string; details: Record<string, unknown>};
};

async function runCli(env: Record<string, string>, operation: string, input: Record<string, unknown>): Promise<ResponseEnvelope> {
  const args = [path.join(repo, 'apps/cli/src/index.ts'), ...operation.split('.'), '--input', JSON.stringify(input)];
  try {
    const {stdout} = await execute(process.execPath, args, {cwd: repo, env, encoding: 'utf8', timeout: 20_000});
    const result = JSON.parse(stdout) as ResponseEnvelope;
    assert.equal(result.ok, true, stdout);
    return result;
  } catch (error) {
    const failure = error as {code?: unknown; stdout?: unknown};
    if (typeof failure.code !== 'number' || typeof failure.stdout !== 'string' || failure.stdout.length === 0) throw error;
    const result = JSON.parse(failure.stdout) as ResponseEnvelope;
    assert.equal(result.ok, false, failure.stdout);
    return result;
  }
}

async function runMcp(mcp: Client, operation: string, input: Record<string, unknown>): Promise<ResponseEnvelope> {
  const result = await mcp.callTool({name: operation.replaceAll('.', '_'), arguments: input}, undefined, {timeout: 20_000});
  const envelope = result.structuredContent as ResponseEnvelope;
  assert.equal(Boolean(result.isError), !envelope.ok, JSON.stringify(result));
  return envelope;
}

function upgradePreview(result: ResponseEnvelope, projectId: string): ProjectFormatUpgradePreview {
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.error.code, 'PROJECT_FORMAT_UPGRADE_REQUIRED');
  const preview = projectFormatUpgradeFromError(result.error);
  assert.ok(preview);
  assert.equal(preview.projectId, projectId);
  assert.equal(preview.projectVersion, 5);
  assert.equal(preview.targetProjectVersion, 6);
  return preview;
}

test('project upgrade client binds the explicit confirmation and looks up an uncertain result by the original ID', async () => {
  const env = transportEnv('http://127.0.0.1:23456');
  const projectId = randomUUID(), requestId = randomUUID();
  const preview = {projectId, contentSequence: 2, contentToken: '4'.repeat(32),
    projectVersion: 5, historyVersion: 13, targetProjectVersion: 6, targetHistoryVersion: 13};
  const input = {projectId, requestId, preview, confirm: true};
  const receipt = {projectId, requestId, projectVersion: 6, status: 'upgraded'};
  const requests: {path: string; body: unknown}[] = [];
  let response: Response | undefined;
  const client = createClient({env, reportSubmissionRejections: true, fetchImpl: async (url, options) => {
    requests.push({path: new URL(String(url)).pathname, body: JSON.parse(String(options?.body)) as unknown});
    if (!response) throw new Error('Synthetic lost upgrade response');
    return response;
  }});

  assert.throws(() => modelOperationDefinition(projectFormatUpgradeOperation), /Unknown built-in model operation/);
  const definition = discoverSchema({operation: projectFormatUpgradeOperation});
  assert.ok('effects' in definition);
  assert.equal(definition.requiresRequestId, true);
  assert.equal(definition.effects.destructive, true);
  assert.match(definition.description, /询问用户/);
  await assert.rejects(client.rpc(projectFormatUpgradeOperation, {...input, confirm: false}), {code: 'VALIDATION_ERROR'});
  await assert.rejects(client.rpc(projectFormatUpgradeOperation, {...input, projectId: randomUUID()}), {code: 'VALIDATION_ERROR'});
  assert.equal(requests.length, 0);

  await assert.rejects(client.rpc(projectFormatUpgradeOperation, input), error => {
    assert.ok(error instanceof ClientError);
    assert.equal(error.code, 'BACKEND_UNAVAILABLE');
    assert.match(JSON.stringify(error.details), /project\.format\.upgrade\.get/);
    assert.partialDeepStrictEqual(error.details, {operation: projectFormatUpgradeOperation, projectId, requestId, submissionMayHaveSucceeded: true});
    return true;
  });
  assert.deepEqual(requests, [{path: projectRpcPath(projectId), body: {operation: projectFormatUpgradeOperation, input}}]);

  response = Response.json({ok: true, data: receipt});
  assert.deepEqual(await client.rpc(projectFormatUpgradeReadOperation, {projectId, requestId}), receipt);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1]?.body, {operation: projectFormatUpgradeReadOperation, input: {projectId, requestId}});

  response = Response.json({ok: true, data: {...receipt, requestId: randomUUID()}});
  await assert.rejects(client.rpc(projectFormatUpgradeReadOperation, {projectId, requestId}), {code: 'BACKEND_PROTOCOL_ERROR'});
  response = Response.json({ok: true, data: {...receipt, projectId: randomUUID()}});
  await assert.rejects(client.rpc(projectFormatUpgradeOperation, input), {code: 'BACKEND_PROTOCOL_ERROR'});

  const space = {reason: 'BACKUP_NO_SPACE', requiredBytes: 256, availableBytes: 128};
  response = Response.json({ok: false, error: {code: 'PROJECT_FORMAT_UPGRADE_FAILED',
    message: '磁盘空间不足，无法写入原格式备份。', details: space}}, {status: 507});
  await assert.rejects(client.rpc(projectFormatUpgradeOperation, input), {code: 'PROJECT_FORMAT_UPGRADE_FAILED', details: space});
});

type SavedProject = {projectFormatVersion: number; timeline: {fps: number; clips: {id: string; durationFrames: number; timing?: object}[]}};
type ActionPreview = {envelope: SequenceEditEnvelope; planDigest: string};

test('CLI and MCP report the upgrade requirement and only upgrade after an explicit call', {timeout: 90_000}, async t => {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), 'mioon-format-upgrade-transports-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const options = {dataDir: root, token, port: 0, localDraftChannel: 'development' as const};
  const legacy = await startServer({...options, projectFormatForTest: 5});
  const setup = createClient({env: transportEnv(legacy.url)});
  let clockProjectId: string, speedProjectId: string, clipId: string, originalDuration: number;
  try {
    ({projectId: clockProjectId} = await legacy.projectEntries.create({name: 'Synthetic upgrade clock'}));
    ({projectId: speedProjectId} = await legacy.projectEntries.create({name: 'Synthetic upgrade speed'}));
    const file = path.join(root, 'synthetic.mp4');
    await execute(mediaExecutable('ffmpeg'), ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=128x72:r=30',
      '-t', '2', '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p', file], {env: testEnv(), timeout: 15_000});
    const projectId = speedProjectId;
    const asset = await setup.rpc<{id: string; referenceRevision: number}>('asset.import', {
      projectId, name: 'Synthetic clip.mp4', mimeType: 'video/mp4', dataBase64: (await readFile(file)).toString('base64'),
    });
    await setup.rpc('asset.media.prepare', {projectId, purpose: 'timeline',
      assets: [{assetId: asset.id, referenceRevision: asset.referenceRevision}]});
    const insert = await setup.rpc<ActionPreview>('sequence.timeline.edit', {
      projectId, kind: 'insert-asset', assetId: asset.id, trackId: null, startFrame: 0,
    });
    await setup.rpc('sequence.action.commit', {projectId, envelope: insert.envelope, expectedPlanDigest: insert.planDigest});
    const saved = await setup.rpc<SavedProject>('project.get', {projectId});
    assert.equal(saved.projectFormatVersion, 5);
    assert.equal(saved.timeline.clips.length, 1);
    ({id: clipId, durationFrames: originalDuration} = saved.timeline.clips[0]!);
  } finally {
    await legacy.close();
  }

  const server = await startServer({...options, projectFormatForTest: undefined});
  const mcp = new Client({name: 'format-upgrade-regression', version: '1.0.0'});
  try {
    const env = transportEnv(server.url);
    const client = createClient({env});
    const get = (projectId: string) => client.rpc<SavedProject>('project.get', {projectId});
    const transport = new StdioClientTransport({command: process.execPath,
      args: [path.join(repo, 'apps/mcp/src/index.ts')], cwd: repo, env, stderr: 'pipe'});
    (transport.stderr as Readable | null)?.resume();
    await mcp.connect(transport);
    const operations = [...(await mcp.listTools()).tools];
    const confirmTool = operations.find(tool => tool.name === 'project_format_upgrade');
    const lookupTool = operations.find(tool => tool.name === 'project_format_upgrade_get');
    assert.equal(confirmTool?.annotations?.destructiveHint, true);
    assert.equal(lookupTool?.annotations?.readOnlyHint, true);

    const clockAction = {projectId: clockProjectId, kind: 'fps-set', fps: 25};
    const speedAction = {projectId: speedProjectId, kind: 'clip-speed', clipId,
      setting: {speed: {kind: 'constant', rate: {numerator: 2, denominator: 1}}, direction: 'forward',
        pitchShift: true, interpolation: 'off'}};
    const beforeClock = await get(clockProjectId);
    const beforeSpeed = await get(speedProjectId);
    const clockPreview = upgradePreview(await runCli(env, 'sequence.timeline.edit', clockAction), clockProjectId);
    const speedPreview = upgradePreview(await runMcp(mcp, 'sequence.timeline.edit', speedAction), speedProjectId);
    assert.deepEqual(await get(clockProjectId), beforeClock);
    assert.deepEqual(await get(speedProjectId), beforeSpeed);

    const clockRequest = {projectId: clockProjectId, requestId: randomUUID()};
    const speedRequest = {projectId: speedProjectId, requestId: randomUUID()};
    const clockConfirmation = {...clockRequest, preview: clockPreview, confirm: true};
    const speedConfirmation = {...speedRequest, preview: speedPreview, confirm: true};
    const clockUpgrade = await runCli(env, projectFormatUpgradeOperation, clockConfirmation);
    const speedUpgrade = await runMcp(mcp, projectFormatUpgradeOperation, speedConfirmation);
    assert.deepEqual(clockUpgrade, {ok: true, data: {...clockRequest, projectVersion: 6, status: 'upgraded'}});
    assert.deepEqual(speedUpgrade, {ok: true, data: {...speedRequest, projectVersion: 6, status: 'upgraded'}});
    assert.deepEqual(await runMcp(mcp, projectFormatUpgradeReadOperation, clockRequest), clockUpgrade);
    assert.deepEqual(await runCli(env, projectFormatUpgradeReadOperation, speedRequest), speedUpgrade);
    assert.deepEqual(await runCli(env, projectFormatUpgradeOperation, clockConfirmation), clockUpgrade);

    const upgradedClock = await get(clockProjectId), upgradedSpeed = await get(speedProjectId);
    assert.equal(upgradedClock.projectFormatVersion, 6);
    assert.equal(upgradedClock.timeline.fps, 30);
    assert.equal(upgradedSpeed.projectFormatVersion, 6);
    assert.equal(upgradedSpeed.timeline.clips[0]?.durationFrames, originalDuration);
    assert.equal(upgradedSpeed.timeline.clips[0]?.timing, undefined);

    for (const action of [clockAction, speedAction]) {
      const pending = await runMcp(mcp, 'sequence.timeline.edit', action);
      assert.equal(pending.ok, true, JSON.stringify(pending));
      const plan = pending.data as ActionPreview;
      const applied = await runCli(env, 'sequence.action.commit', {projectId: action.projectId,
        envelope: plan.envelope, expectedPlanDigest: plan.planDigest});
      assert.equal(applied.ok, true, JSON.stringify(applied));
      assert.equal((applied.data as SequenceEditReceipt).status, 'applied');
    }
    assert.equal((await get(clockProjectId)).timeline.fps, 25);
    assert.equal((await get(speedProjectId)).timeline.clips[0]?.durationFrames, originalDuration / 2);
  } finally {
    await mcp.close();
    await server.close();
  }
});
