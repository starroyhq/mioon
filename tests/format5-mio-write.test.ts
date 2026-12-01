import {AppError} from '../packages/contracts/src/app-error.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createProjectStore} from '../packages/business/src/project-file/store.ts';
import type {ProjectStore} from '../packages/business/src/project-file/store.ts';
import {createProjectFile} from '../packages/business/src/project-file/connection.ts';
import {readFormat6UpgradeStatus} from '../packages/business/src/project-file/format6-on-demand.ts';
import {openServerTestStore} from '../packages/business/src/project-file/test-store.ts';
import {FORMAT5_PROJECT_SCHEMA_VERSION, FORMAT6_PROJECT_SCHEMA_VERSION} from '../packages/business/src/project-file/schema/databases.ts';
import {findSequenceEditReceipt} from '../packages/business/src/format5-editor-history.ts';
import {createServices} from '../packages/business/src/services.ts';
import {createSequenceInspectionService} from '../packages/business/src/format5-sequence-inspection.ts';
import {agentTaskToolCatalogProfile, FORMAT5_UNAVAILABLE_OPERATIONS} from '../packages/business/src/agent/task-tool-groups-v2.ts';
import {createAgentTaskTools, listAgentTaskTools, listAgentTaskToolsForChannel} from '../packages/business/src/agent/task-tools-v2.ts';
import {createMioJournal} from '../packages/business/src/agent/mio-journal.ts';
import {createMioRuntime} from '../packages/business/src/agent/mio-runtime.ts';
import type {TaskGateway} from '../packages/business/src/agent/task-gateway-v2.ts';
import {selectTaskModelTools} from '../packages/business/src/agent/task-context-v2.ts';
import {collectTaskProjectOverview} from '../packages/business/src/agent/task-context-observations-v2.ts';
import type {TaskProjectOverview} from '../packages/business/src/agent/task-context-observations-v2.ts';
import type {AgentTaskToolCall} from '../packages/contracts/src/agent-tasks-v2.ts';
import {sequenceInspectionSchemas} from '../packages/contracts/src/sequence-inspection.ts';
import {isSourceRangeResponse} from '../packages/contracts/src/source-range.ts';
import {schemas} from '../packages/contracts/src/index.ts';
import {operationEffects} from '../packages/contracts/src/operation-effects.ts';
import {TIMELINE_RELATIVE_SUBTITLE_PROFILE_ID, TIMELINE_SUBTITLE_PROFILE_ID} from '../packages/contracts/src/timeline-subtitle-profile.ts';
import {mediaReferenceFixture} from './helpers/media-reference-fixtures.ts';
import {authorizeTestScope, createTestAuthorizations} from './helpers/agent-authorizations.ts';
import {defaultTestAgentConfiguration} from './helpers/agent-preset-configurations.ts';
import {putTestAgentConfiguration, testAgentExecution} from './helpers/agent-settings-fixture.ts';
import {mioTestPolicy} from './helpers/mio-runtime-fixture.ts';
import {call, output} from './helpers/agent-task-runtime-fixture.ts';
import {createTestAgentSettings} from './helpers/secret-codec.ts';
import {createHash, randomUUID} from 'node:crypto';
import {format5UserUndoBlocked} from '../apps/web/src/edit-ui/session.ts';
import {setTimeout as wait} from 'node:timers/promises';
import {agentTaskJobBinding} from '../packages/business/src/agent/task-effects-v2.ts';
import {readAgentTaskChecks} from '../packages/business/src/agent/task-checks-v2.ts';
import {fcpExportStartOutputSchema} from '../packages/contracts/src/fcp-export.ts';
import {fcpxmlExportTaskSchema} from '../packages/contracts/src/project-registry.ts';
import {fcpDisplayPath} from '../packages/business/src/fcp-export-plan.ts';

const at = '2026-01-01T00:00:00.000Z';
const id = (n: number): string => `91000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const projectId = id(1), root = id(2), shotA = id(3), shotB = id(4), image = id(5), video = id(60), audio = id(61);
const assetA = id(10), imageAsset = id(11), versionA = id(20), clipA = id(30), clipB = id(31), imageClip = id(32);
const groupA = id(40), groupB = id(41), groupImage = id(42), timelineId = id(50);
const image2 = id(6), subjectId = id(90), subjectVersion = id(91);
const sha = (letter: string): string => letter.repeat(64);

export function fixture(t: test.TestContext, {withMioRuntime = false, format6 = false, allowFormatUpgrade = false, emptyTimeline = false} = {}): ProjectStore {
  const rootDir = mkdtempSync(path.join(realpathSync(tmpdir()), 'mioon-mt-read-'));
  const projectFile = path.join(rootDir, 'project.mioon');
  const locate = () => ({localDir: path.join(rootDir, 'records'), cacheDir: path.join(rootDir, 'cache'), tempDir: path.join(rootDir, 'temp')});
  const targetFormat = format6 ? FORMAT6_PROJECT_SCHEMA_VERSION : FORMAT5_PROJECT_SCHEMA_VERSION;
  const formatGate = format6 || allowFormatUpgrade ? {allowFormat6: true as const} : {};
  if (withMioRuntime) createProjectFile(projectFile, {projectId, targetFormat, ...formatGate});
  const store = withMioRuntime ? openServerTestStore({projectFile, locate, ...formatGate}, path.join(rootDir, 'app'))
    : createProjectStore({projectId, projectFile, targetFormat, locate, ...formatGate});
  t.after(() => {store.close(); rmSync(rootDir, {recursive: true, force: true});});
  const mediaBytes = Buffer.from('format5-mio-fixture-media');
  const mediaSha = createHash('sha256').update(mediaBytes).digest('hex');
  mkdirSync(path.join(rootDir, 'media'), {recursive: true});
  writeFileSync(path.join(rootDir, 'media/a.mp4'), mediaBytes);
  writeFileSync(path.join(rootDir, 'media/i.png'), mediaBytes);
  const mediaRef = mediaReferenceFixture('media/a.mp4', mediaBytes.length, mediaSha);
  const imageRef = mediaReferenceFixture('media/i.png', mediaBytes.length, mediaSha);
  const node = (nodeId: string, type: string, extra: Record<string, unknown> = {}) =>
    ({id: nodeId, projectId, type, position: {x: 0, y: 0}, createdAt: at, ...extra});
  const tracks = [{id: video, name: 'V1', kind: 'video', orderIndex: 0, hidden: false, muted: false},
    {id: audio, name: 'A1', kind: 'audio', orderIndex: 1, hidden: false, muted: false}];
  const clips = [
    {id: clipA, trackId: video, name: 'A', startFrame: 0, durationFrames: 30, sourceInFrame: 0,
      rect: {x: 0, y: 0, width: 720, height: 1280}, gain: 1, assetId: assetA, versionId: versionA, shotId: shotA,
      sourceState: 'ready', sequenceSource: {kind: 'shot', nodeId: shotA, segmentGroupId: groupA, versionMode: 'follow'}},
    {id: clipB, trackId: video, name: 'B', startFrame: 30, durationFrames: 30, sourceInFrame: 0,
      rect: {x: 0, y: 0, width: 720, height: 1280}, gain: 1, assetId: null, versionId: null, jobId: null,
      sourceState: 'placeholder', sequenceSource: {kind: 'shot', nodeId: shotB, segmentGroupId: groupB, versionMode: 'follow'}},
    {id: imageClip, trackId: video, name: 'Image', startFrame: 60, durationFrames: 30, sourceInFrame: 0,
      rect: {x: 0, y: 0, width: 720, height: 1280}, gain: 1, assetId: imageAsset, sourceState: 'ready',
      sequenceSource: {kind: 'media', nodeId: image, segmentGroupId: groupImage}},
  ];
  const timeline = {id: timelineId, projectId, revision: 1, width: 720, height: 1280, fps: 30,
    durationFrames: emptyTimeline ? 0 : 90, createdAt: at, updatedAt: at,
    mainTrack: {trackId: video, sequenceNodeId: root}, tracks, clips: emptyTimeline ? [] : clips};
  const baseline = {version: 1, board: [{nodeId: shotA, kind: 'shot', selectedVersionId: versionA},
    {nodeId: shotB, kind: 'shot', selectedVersionId: null}, {nodeId: image, kind: 'media', assetId: imageAsset}],
    track: [{nodeId: shotA, segmentGroupId: groupA, clipId: clipA, kind: 'shot', versionMode: 'follow', appliedVersionId: versionA},
      {nodeId: shotB, segmentGroupId: groupB, clipId: clipB, kind: 'shot', versionMode: 'follow', appliedVersionId: null},
      {nodeId: image, segmentGroupId: groupImage, clipId: imageClip, kind: 'media', assetId: imageAsset}]};
  store.tx(() => {
    store.put('projects', {id: projectId, name: 'MT read fixture', createdAt: at, updatedAt: at, revision: 1});
    store.put('assets', {id: assetA, projectId, name: 'a.mp4', mimeType: 'video/mp4', duration: 2, sha256: mediaSha,
      sizeBytes: mediaBytes.length, reference: mediaRef, referenceRevision: 1, hasAudio: true, hasVideo: true});
    store.put('assets', {id: imageAsset, projectId, name: 'i.png', mimeType: 'image/png', duration: null, sha256: mediaSha,
      sizeBytes: mediaBytes.length, reference: imageRef, referenceRevision: 1});
    store.put('jobs', {id: id(71), projectId, status: 'succeeded', phase: 'done', providerId: 'mock', model: 'mock', shotId: shotA,
      versionId: versionA, createdAt: at, updatedAt: at});
    store.put('versions', {id: versionA, projectId, jobId: id(71), shotId: shotA, number: 1, assetId: assetA, sha256: mediaSha, createdAt: at});
    store.put('shots', {id: shotA, projectId, title: '镜头 A', orderIndex: 0, selectedVersionId: versionA, duration: 2, revision: 1, createdAt: at, updatedAt: at});
    store.put('shots', {id: shotB, projectId, title: '镜头 B', orderIndex: 1, selectedVersionId: null, duration: 1, revision: 1, createdAt: at, updatedAt: at});
    store.put('nodes', node(root, 'sequence_root', {name: 'Film'}));
    store.put('nodes', node(image, 'image', {assetId: imageAsset}));
    // MT-5: a second material source and a subject for the new bounded actions.
    store.put('nodes', node(image2, 'image', {assetId: imageAsset, position: {x: 600, y: 0}}));
    store.db.prepare(`INSERT INTO project.subjects(id,projectId,kind,name,revision,headVersionId,createdAt,updatedAt)
      VALUES(?,?,?,?,?,?,?,?)`).run(subjectId, projectId, 'character', '阿琦', 1, subjectVersion, at, at);
    store.db.prepare(`INSERT INTO project.subject_versions(id,projectId,subjectId,number,assetId,data) VALUES(?,?,?,?,?,?)`)
      .run(subjectVersion, projectId, subjectId, 1, imageAsset, JSON.stringify({id: subjectVersion, projectId,
        subjectId, number: 1, assetId: imageAsset, sha256: mediaSha, mimeType: 'image/png', width: 1080,
        height: 1920, createdAt: at, provenance: {kind: 'user-import', versionId: null, shotId: null, jobId: null}}));
    if (!emptyTimeline) {
      store.put('edges', {id: id(80), projectId, kind: 'sequence', source: root, target: shotA, createdAt: at});
      store.put('edges', {id: id(81), projectId, kind: 'sequence', source: shotA, target: shotB, createdAt: at});
      store.put('edges', {id: id(82), projectId, kind: 'sequence', source: shotB, target: image, createdAt: at});
    }
    store.put('timelines', timeline);
    store.db.prepare('INSERT INTO project.sequence_sync_state(timelineId,projectId,sequenceNodeId,revision,baseline) VALUES(?,?,?,?,?)')
      .run(timelineId, projectId, root, 1, JSON.stringify(emptyTimeline ? {version: 1, board: [], track: []} : baseline));
  });
  return store;
}

import {previewMioSequenceAction, commitMioSequenceAction, prepareMioSequenceUndo, applyMioSequenceUndo} from '../packages/business/src/format5-mio-sequence.ts';
import type {MioSequencePlan} from '../packages/business/src/format5-mio-sequence.ts';
import {createFormat5SequenceEditService} from '../packages/business/src/format5-sequence-edit-service.ts';
import {readFormat5TimelineRecord} from '../packages/business/src/project-file/format5-timeline.ts';
import {readSequenceEditHistory} from '../packages/business/src/sequence-edit.ts';
import {sequenceSyncIntent} from '../packages/contracts/src/sequence-sync.ts';
import {mioSequenceEditSchemas} from '../packages/contracts/src/mio-sequence.ts';
import {defaultPrevisScene, PREVIS_SCENE_SCHEMA_VERSION} from '../packages/contracts/src/previs.ts';
import {MIO_DEFERRED_OPERATIONS} from '../packages/business/src/agent/task-operation-parity-v2.ts';

type LiveEdge = {id: string; data: Record<string, any>};
const liveEdges = (store: ProjectStore): LiveEdge[] => store.db.prepare(
  "SELECT id,data FROM project.edges WHERE projectId=? AND archivedAt IS NULL").all(projectId)
  .flatMap((row: any) => { try { return [{id: String(row.id), data: JSON.parse(String(row.data))}]; } catch { return []; } });
const materialEdges = (store: ProjectStore, shotId: string): LiveEdge[] => liveEdges(store)
  .filter(edge => edge.data.kind === 'reference' && edge.data.target === shotId
    && typeof edge.data.sourceAssetId === 'string')
  .sort((left, right) => Number(left.data.orderIndex ?? 0) - Number(right.data.orderIndex ?? 0));
const cardCount = (store: ProjectStore): number => store.db.prepare(`SELECT count(*) AS n FROM project.nodes
  WHERE projectId=? AND archivedAt IS NULL AND json_valid(data) AND json_extract(data,'$.type')='subject_card'`)
  .get(projectId)!.n as number;
const previsNode = (store: ProjectStore) => store.db.prepare(`SELECT id,data FROM project.nodes
  WHERE projectId=? AND archivedAt IS NULL AND json_valid(data) AND json_extract(data,'$.type')='previs'`)
  .all(projectId).flatMap((row: any) => { try { return [{id: String(row.id), value: JSON.parse(String(row.data))}]; } catch { return []; } });

const req=(n:number)=>`mt-write-request-${String(n).padStart(4,'0')}`;

test('Mio sends native clip and cue counts frozen at the start of a format-5 run', async t => {
  const store = fixture(t, {withMioRuntime: true});
  const addSubtitle = (text: string, startFrame: number) => {
    const plan = previewMioSequenceAction(store, projectId, randomUUID(), {kind: 'subtitles',
      edits: [{kind: 'add', cue: {text, startFrame, durationFrames: 10}}]}, {origin: 'user'});
    assert.equal(commitMioSequenceAction(store, plan).status, 'applied');
  };
  const split = previewMioSequenceAction(store, projectId, randomUUID(),
    {kind: 'split', clipId: clipA, offsetFrames: 10}, {origin: 'user'});
  assert.equal(commitMioSequenceAction(store, split).status, 'applied');
  addSubtitle('第一行', 0);
  const rows = store.db.prepare(`SELECT json_type(data,'$.clips') AS headerClips,
    json_type(data,'$.subtitles.cues') AS headerCues,
    (SELECT count(*) FROM project.timeline_clips WHERE timelineId=t.id) AS clips,
    (SELECT count(*) FROM project.timeline_cues WHERE timelineId=t.id) AS cues
    FROM project.timelines t WHERE t.id=?`).get(timelineId);
  assert.deepEqual({...rows}, {headerClips: null, headerCues: null, clips: 4, cues: 1});

  const totalChanges = () => store.db.prepare('SELECT total_changes() AS n').get()!.n;
  const before = totalChanges();
  store.db.exec('PRAGMA query_only=ON');
  try {
    const {clips, subtitles} = collectTaskProjectOverview(store, projectId).counts;
    assert.deepEqual({clips, subtitles}, {clips: 4, subtitles: 1});
    assert.equal(totalChanges(), before);
  } finally {store.db.exec('PRAGMA query_only=OFF');}

  const settings = await createTestAgentSettings({persistence: {load: async () => null, save: async () => {}}});
  const services = createServices(store, new Map());
  const journal = createMioJournal(store, mioTestPolicy);
  const tools = createAgentTaskTools({store, services, journal});
  const authorizations = createTestAuthorizations(store, settings);
  const counts: {clips: number; subtitles: number}[] = [];
  const gateway: TaskGateway = async function* (request): ReturnType<TaskGateway> {
    request.beforeSubmit?.();
    const {messages} = JSON.parse(request.body) as {messages: {content?: unknown}[]};
    const notice = messages.map(message => message.content).find(content =>
      typeof content === 'string' && content.includes('"kind":"mio.project.overview"'));
    assert.ok(typeof notice === 'string');
    const overview = JSON.parse(notice.slice(notice.indexOf('\n') + 1)) as {data: TaskProjectOverview};
    const {clips, subtitles} = overview.data.counts;
    counts.push({clips, subtitles});
    if (counts.length === 1) {
      addSubtitle('发送之后添加的一行', 45);
      const call = {id: 'read_native_timeline', name: 'mioon_sequence_inspect', arguments: {}};
      yield {type: 'done', output: {text: '', toolCalls: [call], providerOutput: {role: 'assistant',
        content: null, tool_calls: [{id: call.id, type: 'function',
          function: {name: call.name, arguments: JSON.stringify(call.arguments)}}]}}};
      return;
    }
    const text = '已读取项目。';
    yield {type: 'done', output: {text, toolCalls: [], providerOutput: {role: 'assistant', content: text}}};
  };
  const runtime = createMioRuntime({store, journal, policy: mioTestPolicy, tools, agentSettings: settings,
    authorizations, gateway, selfPort: () => 4318});
  try {
    await putTestAgentConfiguration(settings, {expectedRevision: 0,
      configuration: defaultTestAgentConfiguration('chat_completions'),
      secret: {action: 'replace', storage: 'persistent', value: 'SYNTHETIC_MIO_OVERVIEW'}});
    await authorizeTestScope(authorizations, 'project_agent');
    for (const text of ['读取第一次发送时的项目概览', '读取现在的项目概览']) {
      const started = await runtime.send(projectId, {requestId: randomUUID(), text,
        expectedSettingsRevision: testAgentExecution(await settings.get()).revision});
      await runtime.drain();
      const finished = runtime.get(projectId, started.run.id);
      assert.equal(finished.run.status, 'completed',
        JSON.stringify(finished.steps.map(({kind, status, error}) => ({kind, status, error}))));
    }
    assert.deepEqual(counts, [{clips: 4, subtitles: 1}, {clips: 4, subtitles: 1}, {clips: 4, subtitles: 2}]);
  } finally {
    runtime.close();
    await runtime.drain();
    tools.dispose();
    await services.drain();
    await settings.close();
  }
});

async function rejectedMioSequencePreview(store: ProjectStore, action: AgentTaskToolCall) {
  const settings = await createTestAgentSettings({persistence: {load: async () => null, save: async () => {}}});
  const services = createServices(store, new Map());
  const journal = createMioJournal(store, mioTestPolicy);
  const tools = createAgentTaskTools({store, services, journal});
  const authorizations = createTestAuthorizations(store, settings);
  const rounds: AgentTaskToolCall[][] = [
    [{id: 'load_sequence_tool', name: 'mioon_tools_load', arguments: {names: [action.name]}}],
    [action],
  ];
  const gateway: TaskGateway = async function* (request) {
    request.beforeSubmit?.();
    const toolCalls = rounds.shift() ?? [];
    const text = toolCalls.length ? '' : '请选择该镜头可用的版本。';
    const providerOutput = {role: 'assistant', content: text || null, ...(toolCalls.length ? {
      tool_calls: toolCalls.map(call => ({id: call.id, type: 'function',
        function: {name: call.name, arguments: JSON.stringify(call.arguments)}})),
    } : {})};
    yield {type: 'done', output: {text, toolCalls, providerOutput}};
  };
  const runtime = createMioRuntime({store, journal, policy: mioTestPolicy, tools, agentSettings: settings,
    authorizations, gateway, selfPort: () => 4318});
  try {
    await putTestAgentConfiguration(settings, {expectedRevision: 0,
      configuration: defaultTestAgentConfiguration('chat_completions'),
      secret: {action: 'replace', storage: 'persistent', value: 'SYNTHETIC_MIO_REPLACE_SOURCE'}});
    await authorizeTestScope(authorizations, 'project_agent');
    const timeline = store.get('timelines', timelineId);
    const history = readSequenceEditHistory(store, 'mio');
    const started = await runtime.send(projectId, {requestId: req(101), text: '检查镜头的素材替换',
      locale: 'zh-Hans', expectedSettingsRevision: testAgentExecution(await settings.get()).revision});
    await runtime.drain();
    const snapshot = runtime.get(projectId, started.run.id);
    assert.equal(snapshot.run.status, 'failed', JSON.stringify({
      reason: snapshot.run.pauseReason, steps: snapshot.steps.map(({kind, status, error}) => ({kind, status, error})),
    }));
    const step = snapshot.steps.find(candidate => candidate.toolCall?.id === action.id);
    assert.ok(step);
    assert.equal(step.status, 'failed');
    assert.deepEqual(snapshot.changes, []);
    assert.deepEqual(store.get('timelines', timelineId), timeline);
    assert.deepEqual(readSequenceEditHistory(store, 'mio'), history);
    return step;
  } finally {
    runtime.close();
    await runtime.drain();
    tools.dispose();
    await services.drain();
    await settings.close();
  }
}

test('Mio reports a foreign unadopted source version without editing the project', async t => {
  const store = fixture(t, {withMioRuntime: true});
  const foreignAsset = id(12), foreignVersion = id(21), foreignJob = id(72);
  store.tx(() => {
    store.put('assets', {id: foreignAsset, projectId, name: 'b.mp4', mimeType: 'video/mp4', duration: 4,
      sha256: sha('b'), sizeBytes: 10});
    store.put('jobs', {id: foreignJob, projectId, status: 'succeeded', phase: 'done',
      providerId: 'mock', model: 'mock', shotId: shotB, versionId: foreignVersion, createdAt: at, updatedAt: at});
    store.put('versions', {id: foreignVersion, projectId, jobId: foreignJob, shotId: shotB,
      number: 1, assetId: foreignAsset, sha256: sha('b'), createdAt: at});
  });
  const step = await rejectedMioSequencePreview(store, {id: 'switch_source', name: 'mioon_sequence_clip_edit',
    arguments: {kind: 'replace-source', clipId: clipA, assetId: foreignAsset, versionId: foreignVersion}});
  const error = {code: 'INVALID_MEDIA', message: '这个版本不属于该镜头，也没有被采纳。'};
  assert.deepEqual(step.error, error);
  assert.deepEqual(step.result, {error: {...error, details: {reason: 'VERSION_NOT_OWNED_OR_ADOPTED'}}});
});

test('Mio preserves the format 6 clock lock reason without editing the timeline', async t => {
  const store = fixture(t, {withMioRuntime: true, format6: true});
  const step = await rejectedMioSequencePreview(store, {id: 'change_clock', name: 'mioon_sequence_timeline_edit',
    arguments: {kind: 'fps-set', fps: 25}});
  const error = {code: 'TIMELINE_FPS_LOCKED', message: '有片段或字幕的时间线不能修改帧率。'};
  assert.deepEqual(step.error, error);
  assert.deepEqual(step.result, {error: {...error, details: {reason: 'TIMELINE_NOT_EMPTY'}}});
});

test('Mio write actions preview and commit the server-built envelope with origin mio', t => {
  const store=fixture(t);
  const plan=previewMioSequenceAction(store,projectId,req(1),{kind:'disconnect',fromId:shotB,toId:image});
  assert.equal(plan.envelope.origin,'mio');
  assert.equal(plan.envelope.originSide,'board');
  assert.ok(plan.planDigest.length===64);
  assert.ok(plan.summary.affected.length>=1);
  const receipt=commitMioSequenceAction(store,plan);
  assert.equal(receipt.status,'applied');
  assert.equal(receipt.projectId,projectId);
  const history=readSequenceEditHistory(store,'mio');
  assert.equal(history.undo?.actionId,receipt.actionId);
  assert.equal(history.undo?.origin,'mio');
  // D5: Mio undo addresses its own action only while it is the cursor top.
  const undo=prepareMioSequenceUndo(store,projectId,req(2),receipt.actionId);
  const undone=applyMioSequenceUndo(store,undo);
  assert.equal(undone.status,'applied');
  assert.equal(readSequenceEditHistory(store,'mio').undo,null);
});

test('Mio puts one library asset into the main track with server-expanded ids and one undo step', t => {
  const store = fixture(t);
  const clipsBefore = store.db.prepare('SELECT count(*) AS n FROM project.timeline_clips').get()!.n as number;
  const nodesBefore = store.db.prepare('SELECT count(*) AS n FROM project.nodes WHERE projectId=? AND archivedAt IS NULL').get(projectId)!.n as number;
  const plan = previewMioSequenceAction(store, projectId, req(20), {kind: 'insert-asset', assetId: imageAsset, trackId: video, startFrame: 0});
  assert.equal(plan.envelope.origin, 'mio');
  assert.equal(plan.envelope.intents[0]!.operation.kind, 'track');
  const edit = (plan.envelope.intents[0]!.operation as {kind: 'track'; edit: {kind: string; nodeAssetId?: string}}).edit;
  assert.equal(edit.kind, 'add');
  assert.equal(edit.nodeAssetId, imageAsset);
  assert.ok(plan.envelope.allocation.clips.length >= 1, 'server allocates the node and clip ids');
  const receipt = commitMioSequenceAction(store, plan);
  assert.equal(receipt.status, 'applied');
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM project.timeline_clips').get()!.n as number, clipsBefore + 1);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM project.nodes WHERE projectId=? AND archivedAt IS NULL').get(projectId)!.n as number, nodesBefore + 1);
  assert.equal(readSequenceEditHistory(store, 'mio').undo?.operation, 'timeline.clip.add');
  const undo = prepareMioSequenceUndo(store, projectId, req(21), receipt.actionId);
  assert.equal(applyMioSequenceUndo(store, undo).status, 'applied');
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM project.timeline_clips').get()!.n as number, clipsBefore);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM project.nodes WHERE projectId=? AND archivedAt IS NULL').get(projectId)!.n as number, nodesBefore);
});

test('Mio inserts a saved source range through the approval-gated timeline tool in one undo step', async t => {
  const store = fixture(t, {withMioRuntime: true});
  const services = createServices(store, new Map());
  const tools = createAgentTaskTools({store, services});
  t.after(async () => {tools.dispose(); await services.drain();});
  const timelineTool = tools.list().find(tool => tool.name === 'mioon_sequence_timeline_edit');
  assert.ok(timelineTool);
  assert.match(JSON.stringify(timelineTool.parameters), /"assetRange":/);
  const saved = await services.call('asset.range.set', {projectId, assetId: assetA, requestId: req(22),
    expectedRevision: 0, inFrame: 12, outFrame: 37});
  assert.ok(isSourceRangeResponse(saved) && saved.range);
  const input = {kind: 'insert-asset', assetId: assetA, trackId: video, startFrame: 90, assetRange: saved.range};
  assert.equal(mioSequenceEditSchemas['sequence.tool.timeline'].safeParse({...input,
    assetRange: {inFrame: 12, outFrame: 12}}).success, false);

  const before = readFormat5TimelineRecord(store.db, 'project')!;
  const prepared = tools.prepare({projectId, operation: 'sequence.tool.timeline', input});
  assert.equal(prepared.forceApproval, true);
  assert.equal(prepared.risk, 'local_reversible');
  assert.deepEqual(readFormat5TimelineRecord(store.db, 'project'), before);
  assert.ok(prepared.sequence);
  const plan = prepared.sequence.plan as MioSequencePlan;
  const receipt = commitMioSequenceAction(store, plan);
  assert.equal(receipt.status, 'applied');
  const after = readFormat5TimelineRecord(store.db, 'project')!;
  assert.equal(after.clips.length, before.clips.length + 1);
  const clip = after.clips.find(item => !before.clips.some(prior => prior.id === item.id));
  assert.ok(clip);
  assert.equal(clip.sourceInFrame, 12);
  assert.equal(clip.sourceInFrame + clip.durationFrames, 37);
  assert.equal(clip.startFrame, 90);
  assert.equal(clip.trackId, video);
  assert.equal(clip.sequenceSource?.kind, 'media');
  assert.deepEqual(commitMioSequenceAction(store, plan), receipt);
  assert.deepEqual(readFormat5TimelineRecord(store.db, 'project'), after);

  assert.equal(readSequenceEditHistory(store, 'mio').undo?.actionId, receipt.actionId);
  assert.equal(applyMioSequenceUndo(store, prepareMioSequenceUndo(store, projectId, req(23), receipt.actionId)).status, 'applied');
  assert.deepEqual(readFormat5TimelineRecord(store.db, 'project')!.clips, before.clips);
  assert.equal(readSequenceEditHistory(store, 'mio').undo, null);
  assert.deepEqual(await services.call('asset.range.get', {projectId, assetId: assetA}), saved);
});

test('Mio undo refuses a user-origin action and a stale cursor', t => {
  const store=fixture(t);
  const service=createFormat5SequenceEditService(store);
  const preview=service.preview({projectId,requestId:req(3),origin:'user',
    intents:[sequenceSyncIntent({kind:'clip-version',clipId:clipA,versionId:versionA,mode:'locked'})]}) as any;
  const receipt=service.commit({projectId,envelope:preview.envelope,expectedPlanDigest:preview.planDigest}) as any;
  assert.equal(receipt.status,'applied');
  assert.throws(()=>prepareMioSequenceUndo(store,projectId,req(4),receipt.actionId),{code:'SEQUENCE_EDIT_HISTORY_CONFLICT'});
});

test('split action allocates the right clip server-side and reports bounded impact', t => {
  const store=fixture(t);
  const plan=previewMioSequenceAction(store,projectId,req(5),{kind:'split',clipId:clipA,offsetFrames:10});
  assert.equal(plan.envelope.origin,'mio');
  assert.equal((plan.envelope as any).intents.length,1);
  assert.ok(plan.summary.counts.clips>=1);
  assert.ok(!JSON.stringify(plan.summary).includes('envelope'));
});

test('FR-A clip properties are opened as a Mio action through the same envelope', t => {
  const store=fixture(t);
  const plan=previewMioSequenceAction(store,projectId,req(6),{kind:'clip-properties',
    edits:[{clipId:clipA,patch:{name:'Mio 属性改名'}}]});
  assert.equal(plan.envelope.origin,'mio');
  assert.equal((plan.envelope as any).propertiesIntent.operation.kind,'clip-properties');
  assert.equal(plan.summary.counts.clips,1);
  const receipt=commitMioSequenceAction(store,plan);
  assert.equal(receipt.status,'applied');
  const timeline=store.get('timelines',timelineId) as any;
  assert.equal(timeline.clips.find((clip: any)=>clip.id===clipA).name,'Mio 属性改名');
  assert.equal(readSequenceEditHistory(store,'mio').undo?.origin,'mio');
  const undone=applyMioSequenceUndo(store,prepareMioSequenceUndo(store,projectId,req(7),receipt.actionId));
  assert.equal(undone.status,'applied');
  assert.equal((store.get('timelines',timelineId) as any).clips.find((clip: any)=>clip.id===clipA).name,'A');
});

test('Mio waits for approval to copy a clip as a new shot and compensates it in one step', async t => {
  const store = fixture(t, {withMioRuntime: true});
  const settings = await createTestAgentSettings({persistence: {load: async () => null, save: async () => {}}});
  const services = createServices(store, new Map());
  const journal = createMioJournal(store, mioTestPolicy);
  const tools = createAgentTaskTools({store, services, journal});
  const authorizations = createTestAuthorizations(store, settings);
  const toolName = 'mioon_sequence_clip_edit';
  const copy = call(toolName, {kind: 'copy-as-new-shot', clipId: clipA});
  const rounds = [[call('mioon_tools_load', {names: [toolName]})], [copy]];
  const gateway: TaskGateway = async function* (request) {
    request.beforeSubmit?.();
    yield {type: 'done', output: output('chat_completions', rounds.shift())};
  };
  const preparedPlans: MioSequencePlan[] = [];
  const runtime = createMioRuntime({store, journal, policy: mioTestPolicy, authorizations, gateway,
    agentSettings: settings, selfPort: () => 4318, tools: {...tools, prepare(args) {
      const prepared = tools.prepare(args);
      if (prepared.sequence?.action === 'copy-as-new-shot') preparedPlans.push(prepared.sequence.plan as MioSequencePlan);
      return prepared;
    }}});
  t.after(async () => {
    runtime.close();
    await runtime.drain();
    tools.dispose();
    await services.drain();
    await settings.close();
  });
  await putTestAgentConfiguration(settings, {expectedRevision: 0,
    configuration: defaultTestAgentConfiguration('chat_completions'),
    secret: {action: 'replace', storage: 'persistent', value: 'SYNTHETIC_MIO_COPY_SHOT'}});
  await authorizeTestScope(authorizations, 'project_agent');
  const clips = () => readFormat5TimelineRecord(store.db, 'project')?.clips;
  const before = clips();
  const started = await runtime.send(projectId, {requestId: randomUUID(), text: '把主轨片段复制成新镜头',
    locale: 'zh-Hans', expectedSettingsRevision: testAgentExecution(await settings.get()).revision});
  await runtime.drain();
  const awaiting = runtime.get(projectId, started.run.id);
  const step = awaiting.steps.find(item => item.toolCall?.id === copy.id);
  assert.ok(step);
  assert.equal(step.status, 'awaiting_approval');
  assert.equal(step.tier, 'local_reversible');
  assert.deepEqual(clips(), before);
  assert.equal(preparedPlans.length, 1);
  await runtime.action(projectId, started.run.id, {requestId: randomUUID(), action: 'approve',
    expectedRevision: awaiting.run.revision, stepId: step.id});
  await runtime.drain();
  const after = runtime.get(projectId, started.run.id);
  assert.equal(after.steps.find(item => item.id === step.id)?.status, 'completed');
  const audit = after.changes.find(change => change.stepId === step.id);
  assert.ok(audit);
  assert.equal(audit.reversible, false, 'only the unified sequence history can compensate the copy');
  assert.equal(preparedPlans.length, 2);
  const edits = preparedPlans.map(plan => {
    assert.equal(plan.envelope.requestId, step.id);
    const operation = plan.envelope.intents?.[0]?.operation;
    assert.ok(operation?.kind === 'track' && operation.edit.kind === 'copy-as-new-shot');
    return operation.edit;
  });
  assert.deepEqual(edits[0], edits[1]);
  const created = clips()?.find(clip => clip.id === edits[0]!.newClipId);
  assert.ok(created);
  assert.equal(created.sequenceSource?.nodeId, edits[0]!.copyNodeId);
  assert.equal(created.startFrame, 30);
  const history = readSequenceEditHistory(store, 'mio');
  assert.equal(history.undo?.operation, 'timeline.clip.copy-as-new-shot');
  assert.equal(history.undo?.origin, 'mio');
  const replay = commitMioSequenceAction(store, preparedPlans[1]!);
  assert.equal(replay.actionId, history.undo?.actionId);
  assert.equal(clips()?.length, (before?.length ?? 0) + 1);
  const undone = applyMioSequenceUndo(store, prepareMioSequenceUndo(store, projectId, randomUUID(), replay.actionId));
  assert.equal(undone.status, 'applied');
  assert.deepEqual(clips(), before);
  assert.equal(readSequenceEditHistory(store, 'mio').position, history.position - 1);
});

test('Mio reports the subtitle blocking a copy as a new shot before approval', async t => {
  const store = fixture(t, {withMioRuntime: true});
  const blockerText = '门外广播占了字幕。';
  const setup = (action: Parameters<typeof previewMioSequenceAction>[3]) =>
    commitMioSequenceAction(store, previewMioSequenceAction(store, projectId, randomUUID(), action, {origin: 'user'}));
  setup({kind: 'dialogue', shotId: shotA, edits: [{kind: 'add', text: '请进。'}, {kind: 'add', text: '等等我。'}]});
  setup({kind: 'dialogue', shotId: shotB, edits: [{kind: 'add', text: blockerText}]});
  const blocker = readFormat5TimelineRecord(store.db, 'project')?.subtitles?.cues.find(cue => cue.dialogueRef?.shotId === shotB);
  assert.ok(blocker);
  setup({kind: 'delete-node', nodeId: shotB});
  const timeline = readFormat5TimelineRecord(store.db, 'project');
  const history = readSequenceEditHistory(store, 'mio');

  const settings = await createTestAgentSettings({persistence: {load: async () => null, save: async () => {}}});
  const services = createServices(store, new Map());
  const journal = createMioJournal(store, mioTestPolicy);
  const tools = createAgentTaskTools({store, services, journal});
  const authorizations = createTestAuthorizations(store, settings);
  const toolName = 'mioon_sequence_clip_edit';
  const copy = call(toolName, {kind: 'copy-as-new-shot', clipId: clipA});
  const rounds = [[call('mioon_tools_load', {names: [toolName]})], [copy]];
  const gateway: TaskGateway = async function* (request) {
    request.beforeSubmit?.();
    yield {type: 'done', output: output('chat_completions', rounds.shift())};
  };
  const runtime = createMioRuntime({store, journal, policy: mioTestPolicy, authorizations, gateway,
    agentSettings: settings, selfPort: () => 4318, tools});
  t.after(async () => {
    runtime.close();
    await runtime.drain();
    tools.dispose();
    await services.drain();
    await settings.close();
  });
  await putTestAgentConfiguration(settings, {expectedRevision: 0,
    configuration: defaultTestAgentConfiguration('chat_completions'),
    secret: {action: 'replace', storage: 'persistent', value: 'SYNTHETIC_MIO_COPY_SUBTITLE_CONFLICT'}});
  await authorizeTestScope(authorizations, 'project_agent');
  const started = await runtime.send(projectId, {requestId: randomUUID(), text: '把第一段复制成新镜头',
    locale: 'zh-Hans', expectedSettingsRevision: testAgentExecution(await settings.get()).revision});
  await runtime.drain();
  const snapshot = runtime.get(projectId, started.run.id);
  const step = snapshot.steps.find(item => item.toolCall?.id === copy.id);
  assert.ok(step?.error);
  assert.equal(step.status, 'failed');
  assert.equal(snapshot.run.status, 'failed');
  assert.equal(step.error.code, 'SEQUENCE_EDIT_DIALOGUE_CONFLICT');
  assert.match(step.error.message, /副本的台词放不进去/u);
  assert.ok(step.error.message.includes(blockerText));
  assert.match(step.error.message, /(?:挪开|移开).*删掉/u);
  assert.deepEqual(step.result, {error: {...step.error, details: {dialogueConflict: {
    requiredFrames: 2, availableFrames: 0, blockerCount: 1,
    blockers: [{cueId: blocker.id, startFrame: blocker.startFrame,
      endFrame: blocker.startFrame + blocker.durationFrames, textExcerpt: blockerText}],
  }}}});
  assert.deepEqual(snapshot.changes, []);
  assert.deepEqual(readFormat5TimelineRecord(store.db, 'project'), timeline);
  assert.deepEqual(readSequenceEditHistory(store, 'mio'), history);
});

test('D5: user undo sees the Mio stack as blocked and Mio undo cannot cross a user action', async t => {
  const store=fixture(t);
  const service=createFormat5SequenceEditService(store);
  const userFirst=service.preview({projectId,requestId:req(20),origin:'user',
    propertiesIntent:{side:'timeline',operation:{kind:'clip-properties',edits:[{clipId:clipA,patch:{name:'User below'}}]}}}) as any;
  const userFirstReceipt=service.commit({projectId,envelope:userFirst.envelope,expectedPlanDigest:userFirst.planDigest}) as any;
  const tools=createAgentTaskTools({store,services:{generationAvailability:{mockAllowed:true}} as never});
  t.after(()=>tools.dispose());
  const mioAction=tools.prepare({projectId,operation:'mioon_sequence_edit',
    input:{kind:'set-mode',clipId:clipA,mode:'locked',versionId:versionA}});
  const stepId=randomUUID();
  let recorded=0;
  const outcome=await tools.execute(mioAction,{
    runId:randomUUID(),stepId,requestId:stepId,beforeEffect(){},recordInside(){recorded++;},
  });
  assert.equal((outcome.result as {status?:string}).status,'applied');
  assert.equal(recorded,1);
  const userView=readSequenceEditHistory(store,'user');
  assert.equal(userView.undo?.actionId,userFirstReceipt.actionId);
  assert.equal(userView.undoBlockedBy,'mio');
  assert.equal(format5UserUndoBlocked(userView),true);
  assert.throws(()=>service.undo({projectId,requestId:req(22),actionId:userFirstReceipt.actionId,
    expected:{position:userView.position,revision:userView.revision},origin:'user'}),
  {code:'SEQUENCE_EDIT_HISTORY_CONFLICT'});
  const mioView=readSequenceEditHistory(store,'mio');
  const mioActionId=mioView.undo?.actionId;
  assert.ok(mioActionId);
  assert.equal(mioView.undo?.origin,'mio');
  assert.equal(mioView.undoBlockedBy,null);
  // A real user action above the Mio action makes the user stack top again,
  // while the Mio stack is now blocked by a later user action.
  const userTopPreview=service.preview({projectId,requestId:req(23),origin:'user',
    propertiesIntent:{side:'timeline',operation:{kind:'clip-properties',edits:[{clipId:clipA,patch:{name:'User above'}}]}}}) as any;
  service.commit({projectId,envelope:userTopPreview.envelope,expectedPlanDigest:userTopPreview.planDigest});
  const blockedMio=readSequenceEditHistory(store,'mio');
  assert.equal(blockedMio.undoBlockedBy,'user');
  assert.throws(()=>prepareMioSequenceUndo(store,projectId,req(24),mioActionId),{code:'SEQUENCE_EDIT_HISTORY_CONFLICT'});
  const userTop=readSequenceEditHistory(store,'user');
  assert.equal(userTop.undoBlockedBy,null);
  assert.equal(userTop.undo?.origin,undefined);
});

test('MT-4 board actions are bounded server-side previews and commits', t => {
  const store=fixture(t);
  const beforeShots=(store.db.prepare('SELECT count(*) AS n FROM project.shots').get() as {n:number}).n;
  const append=previewMioSequenceAction(store,projectId,req(30),{kind:'board-shot-append',name:'Appended shot'});
  assert.equal(append.envelope.origin,'mio');
  const appendReceipt=commitMioSequenceAction(store,append);
  assert.equal(appendReceipt.status,'applied');
  assert.equal((store.db.prepare('SELECT count(*) AS n FROM project.shots').get() as {n:number}).n,beforeShots+1);
  const layout=previewMioSequenceAction(store,projectId,req(31),{kind:'board-layout-move',
    moves:[{nodeId:shotA,x:123,y:456}]});
  assert.equal(commitMioSequenceAction(store,layout).status,'applied');
  assert.deepEqual((store.get('shots',shotA) as any).position,{x:123,y:456});
  const tools=listAgentTaskTools(false,true);
  assert.equal(tools.find(tool=>tool.operation==='sequence.board.get')?.name,'mioon_sequence_board_get');
});

test('FR-B2 format change freezes layouts, commits one step and undoes the header', t => {
  const store=fixture(t);
  store.put('timelines',{...(store.get('timelines',timelineId) as any),subtitles:{profileId:TIMELINE_SUBTITLE_PROFILE_ID,cues:[]}});
  assert.throws(()=>previewMioSequenceAction(store,projectId,req(39),{kind:'format-set',presetId:'portrait_1080'}),
    {code:'TIMELINE_FORMAT_TIER_MISMATCH'});
  const plan=previewMioSequenceAction(store,projectId,req(40),{kind:'format-set',presetId:'landscape_720'});
  assert.equal(plan.envelope.origin,'mio');
  assert.equal((plan.envelope as any).formatIntent.operation.presetId,'landscape_720');
  const before=store.get('timelines',timelineId) as any;
  assert.equal(before.width,720); assert.equal(before.height,1280);
  assert.ok(before.clips.every((clip:any)=>clip.layout===undefined));
  const receipt=commitMioSequenceAction(store,plan);
  assert.equal(receipt.status,'applied');
  const replay=commitMioSequenceAction(store,plan);
  assert.equal(replay.status,'applied');
  assert.equal(replay.actionId,receipt.actionId);
  assert.equal((store.get('timelines',timelineId) as any).revision,receipt.timelineRevision);
  const after=store.get('timelines',timelineId) as any;
  assert.equal(after.width,1280); assert.equal(after.height,720);
  assert.equal(after.subtitles.profileId,TIMELINE_RELATIVE_SUBTITLE_PROFILE_ID);
  assert.equal(after.subtitles.basisPresetId,'portrait_720');
  assert.ok(after.clips.every((clip:any)=>clip.layout?.basisPresetId==='portrait_720'));
  // User stack can undo the Mio format action only after it is the top Mio action.
  const view=readSequenceEditHistory(store,'mio');
  assert.equal(view.undoBlockedBy,null);
  assert.equal(applyMioSequenceUndo(store,prepareMioSequenceUndo(store,projectId,req(41))).status,'applied');
  const restored=store.get('timelines',timelineId) as any;
  assert.equal(restored.width,720); assert.equal(restored.height,1280);
  assert.equal(restored.subtitles.profileId,TIMELINE_SUBTITLE_PROFILE_ID);
  assert.ok(restored.clips.every((clip:any)=>clip.layout===undefined));
  assert.throws(()=>previewMioSequenceAction(store,projectId,req(42),{kind:'format-set',presetId:'portrait_720'}),
    {code:'SEQUENCE_EDIT_NOOP'});
});

test('MT-5 subtitles preview, commit and one-step undo through the unified entry', t => {
  const store=fixture(t);
  const plan=previewMioSequenceAction(store,projectId,req(60),{kind:'subtitles',
    edits:[{kind:'add',cue:{text:'字幕一',startFrame:0,durationFrames:10}}]});
  assert.equal(plan.envelope.origin,'mio');
  const receipt=commitMioSequenceAction(store,plan);
  assert.equal(receipt.status,'applied');
  const changed=store.get('timelines',timelineId) as any;
  assert.equal(changed.subtitles?.cues.length,1);
  assert.equal(changed.subtitles.cues[0].text,'字幕一');
  const undone=applyMioSequenceUndo(store,prepareMioSequenceUndo(store,projectId,req(61)));
  assert.equal(undone.status,'applied');
  assert.equal((store.get('timelines',timelineId) as any).subtitles?.cues.length ?? 0,0);
});

test('write actions are bounded and reject generated ids supplied as envelopes', () => {
  assert.equal(mioSequenceEditSchemas['sequence.tool.edit'].safeParse({kind:'connect',fromId:projectId,toId:root}).success,true);
  assert.equal(mioSequenceEditSchemas['sequence.tool.edit'].safeParse({kind:'connect',fromId:projectId,toId:root,envelope:{}}).success,false);
  assert.equal(mioSequenceEditSchemas['sequence.tool.edit'].safeParse({kind:'split',clipId:projectId,offsetFrames:0}).success,false);
  assert.equal(mioSequenceEditSchemas['sequence.tool.edit'].safeParse({kind:'board-shot-append',name:'New shot'}).success,false);
  assert.equal(mioSequenceEditSchemas['sequence.tool.board'].safeParse({kind:'board-shot-append',name:'New shot'}).success,true);
  assert.equal(mioSequenceEditSchemas['sequence.tool.board'].safeParse({kind:'board-layout-move',moves:[{nodeId:projectId,x:1,y:2}]}).success,true);
  assert.equal(mioSequenceEditSchemas['sequence.tool.board'].safeParse({kind:'board-layout-move',moves:[{nodeId:projectId,x:1_000_001,y:2}]}).success,false);
  assert.equal(mioSequenceEditSchemas['sequence.tool.timeline'].safeParse({kind:'split-at-scenes',assetId:projectId,resultId:projectId}).success,true);
  const tools=listAgentTaskTools(false,true);
  assert.ok(tools.some(tool=>tool.operation==='sequence.tool.edit'&&tool.risk==='local_reversible'));
  assert.ok(tools.some(tool=>tool.operation==='sequence.tool.undo'));
  assert.equal(agentTaskToolCatalogProfile(tools),'format5');
  assert.equal(listAgentTaskTools(false,false).some(tool=>tool.operation==='sequence.tool.edit'),false);
});

test('Mio dialogue action writes the shot lines and projects their cues in one Mio step', t => {
  const store=fixture(t);
  const plan=previewMioSequenceAction(store,projectId,req(8),{kind:'dialogue',shotId:shotA,edits:[
    {kind:'add',text:'你好'},{kind:'add',text:'走吧'}]});
  assert.equal(plan.envelope.origin,'mio');
  const intent=(plan.envelope as any).dialogueIntent;
  assert.equal(intent.operation.kind,'dialogue');
  assert.equal(intent.operation.edits.length,2);
  assert.ok(intent.operation.edits.every((edit:any)=>typeof edit.line.id==='string'),'the service allocates new line ids');
  assert.ok(plan.summary.counts.other>=2,'the projected cues show up in the bounded impact');
  const receipt=commitMioSequenceAction(store,plan);
  assert.equal(receipt.status,'applied');
  let shot=store.get('shots',shotA) as any;
  assert.deepEqual(shot.dialogue.map((line:any)=>line.text),['你好','走吧']);
  const projected=()=>((store.get('timelines',timelineId) as any).subtitles?.cues??[])
    .filter((cue:any)=>cue.dialogueRef?.shotId===shotA);
  assert.equal(projected().length,2,'each line projects to a real cue');
  // Update one line through its inspected id: the cue text follows.
  const update=previewMioSequenceAction(store,projectId,req(9),{kind:'dialogue',shotId:shotA,
    edits:[{kind:'update',lineId:shot.dialogue[0].id,text:'你好啊'}]});
  commitMioSequenceAction(store,update);
  shot=store.get('shots',shotA) as any;
  assert.deepEqual(shot.dialogue.map((line:any)=>line.text),['你好啊','走吧']);
  assert.equal((projected().find((cue:any)=>cue.dialogueRef.lineId===shot.dialogue[0].id) as any).text,'你好啊');
  // Reorder through the inspected ids.
  const reorder=previewMioSequenceAction(store,projectId,req(10),{kind:'dialogue',shotId:shotA,
    edits:[{kind:'reorder',lineIds:[shot.dialogue[1].id,shot.dialogue[0].id]}]});
  commitMioSequenceAction(store,reorder);
  shot=store.get('shots',shotA) as any;
  assert.deepEqual(shot.dialogue.map((line:any)=>line.text),['走吧','你好啊']);
  // One Mio undo restores the shot lines and their cues.
  const undone=applyMioSequenceUndo(store,prepareMioSequenceUndo(store,projectId,req(11)));
  assert.equal(undone.status,'applied');
  shot=store.get('shots',shotA) as any;
  assert.deepEqual(shot.dialogue.map((line:any)=>line.text),['你好啊','走吧']);
  // Removing a line removes its cue; the reader exposes the remaining lines.
  const remove=previewMioSequenceAction(store,projectId,req(12),{kind:'dialogue',shotId:shotA,
    edits:[{kind:'remove',lineId:shot.dialogue[0].id}]});
  commitMioSequenceAction(store,remove);
  shot=store.get('shots',shotA) as any;
  assert.deepEqual(shot.dialogue.map((line:any)=>line.text),['走吧']);
  assert.equal(projected().length,1);
  const page=createSequenceInspectionService(store).handlers['sequence.inspect']({projectId}) as any;
  const segment=page.items.find((item:any)=>item.nodeId===shotA);
  assert.deepEqual(segment.dialogue.map((line:any)=>line.text),['走吧']);
});

test('Mio dialogue schema is bounded and refuses generated envelope fields', () => {
  const parse=(input:unknown)=>mioSequenceEditSchemas['sequence.tool.timeline'].safeParse(input).success;
  assert.equal(mioSequenceEditSchemas['sequence.tool.edit'].safeParse({kind:'dialogue',shotId:projectId,
    edits:[{kind:'add',text:'你好'}]}).success,false);
  assert.equal(parse({kind:'dialogue',shotId:projectId,edits:[{kind:'add',text:'你好'}]}),true);
  assert.equal(parse({kind:'dialogue',shotId:projectId,edits:[{kind:'add',text:'你好',lineId:projectId}]}),false);
  assert.equal(parse({kind:'dialogue',shotId:projectId,edits:[{kind:'add',text:'字'.repeat(82)}]}),false);
  assert.equal(parse({kind:'dialogue',shotId:projectId,edits:[{kind:'update',lineId:projectId}]}),false);
  assert.equal(parse({kind:'dialogue',shotId:projectId,edits:[]}),false);
});

test('MT-5 reference reorder sets the primary image as one Mio action and undoes it', t => {
  const store = fixture(t);
  for (const [index, source] of [image, image2].entries()) {
    const plan = previewMioSequenceAction(store, projectId, req(40 + index), {kind: 'reference-attach',
      sourceNodeId: source, shotId: shotA, role: 'reference_image'});
    assert.equal(commitMioSequenceAction(store, plan).status, 'applied');
  }
  const attached = materialEdges(store, shotA);
  assert.equal(attached.length, 2);
  assert.deepEqual(attached.map(edge => edge.data.orderIndex), [0, 1]);
  const reversed = [...attached].reverse().map(edge => edge.id);
  const plan = previewMioSequenceAction(store, projectId, req(42), {kind: 'reference-reorder',
    shotId: shotA, edgeIds: reversed});
  assert.equal(plan.envelope.origin, 'mio');
  const receipt = commitMioSequenceAction(store, plan);
  assert.equal(receipt.status, 'applied');
  assert.deepEqual(materialEdges(store, shotA).map(edge => edge.id), reversed);
  assert.equal(readSequenceEditHistory(store, 'mio').undo?.origin, 'mio');
  applyMioSequenceUndo(store, prepareMioSequenceUndo(store, projectId, req(43), receipt.actionId));
  assert.deepEqual(materialEdges(store, shotA).map(edge => edge.id), attached.map(edge => edge.id));
  // A stale list (missing one current line) is rejected instead of reordered.
  assert.throws(() => previewMioSequenceAction(store, projectId, req(44), {kind: 'reference-reorder',
    shotId: shotA, edgeIds: [attached[0]!.id]}), {code: 'SEQUENCE_EDIT_REFERENCE_INVALID'});
  assert.throws(() => previewMioSequenceAction(store, projectId, req(45), {kind: 'reference-reorder',
    shotId: shotA, edgeIds: [attached[0]!.id, attached[0]!.id]}), {code: 'SEQUENCE_EDIT_REFERENCE_INVALID'});
});

test('MT-5 subject card create, bind, lock and delete ride Mio actions', t => {
  const store = fixture(t);
  const create = previewMioSequenceAction(store, projectId, req(46), {kind: 'subject-card-create', subjectId});
  assert.equal(create.envelope.origin, 'mio');
  assert.equal(commitMioSequenceAction(store, create).status, 'applied');
  const card = store.db.prepare(`SELECT id,data FROM project.nodes WHERE projectId=? AND archivedAt IS NULL
    AND json_valid(data) AND json_extract(data,'$.type')='subject_card'`).get(projectId) as any;
  assert.ok(card);
  const cardData = JSON.parse(String(card.data));
  assert.equal(cardData.subjectId, subjectId);
  assert.deepEqual(cardData.position, {x: 940, y: 120});
  assert.equal(cardCount(store), 1);
  const binding = previewMioSequenceAction(store, projectId, req(47), {kind: 'subject-binding',
    edit: {kind: 'create', shotId: shotA, subjectId, role: 'subject'}});
  assert.equal(commitMioSequenceAction(store, binding).status, 'applied');
  const locked = previewMioSequenceAction(store, projectId, req(48), {kind: 'subject-binding',
    edit: {kind: 'set-mode', bindingId: (binding.envelope as any).subjectIntent.operation.edit.bindingId,
      bindingMode: 'locked', subjectVersionId: subjectVersion}});
  assert.equal(commitMioSequenceAction(store, locked).status, 'applied');
  const remove = previewMioSequenceAction(store, projectId, req(49), {kind: 'subject-card-delete', nodeId: card.id});
  const removed = commitMioSequenceAction(store, remove);
  assert.equal(removed.status, 'applied');
  assert.equal(cardCount(store), 0);
  const detached = store.db.prepare('SELECT bindingMode FROM project.subject_bindings WHERE subjectId=?').get(subjectId) as any;
  assert.equal(detached.bindingMode, 'detached');
  applyMioSequenceUndo(store, prepareMioSequenceUndo(store, projectId, req(50), removed.actionId));
  assert.equal(cardCount(store), 1);
  const restored = store.db.prepare('SELECT bindingMode FROM project.subject_bindings WHERE subjectId=?').get(subjectId) as any;
  assert.equal(restored.bindingMode, 'locked');
});

test('MT-5 previs create and scene save ride Mio actions', t => {
  const store = fixture(t);
  const created = previewMioSequenceAction(store, projectId, req(51), {kind: 'previs-create', label: '预演 1'});
  const receipt = commitMioSequenceAction(store, created);
  assert.equal(receipt.status, 'applied');
  const node = previsNode(store)[0]!;
  assert.equal(node.value.label, '预演 1');
  assert.equal(node.value.sceneRevision, 1);
  assert.equal(node.value.scene.figures.length, 1);
  assert.ok(node.value.position.x > 0);
  const scene = defaultPrevisScene();
  scene.figures = [...scene.figures, {id: 'f2', name: '主角', visible: true, position: [0, 0, 0],
    rotation: 0, pose: 'stand', held: null, subject: {subjectId, subjectVersionId: subjectVersion}}];
  const save = previewMioSequenceAction(store, projectId, req(52), {kind: 'previs-scene-set', nodeId: node.id,
    expectedSceneRevision: 1, scene});
  assert.equal(save.envelope.origin, 'mio');
  const saved = commitMioSequenceAction(store, save);
  assert.equal(saved.status, 'applied');
  const after = previsNode(store)[0]!.value;
  assert.equal(after.sceneRevision, 2);
  assert.equal(after.scene.schemaVersion, PREVIS_SCENE_SCHEMA_VERSION);
  assert.deepEqual(after.scene.figures[1].subject, {subjectId, subjectVersionId: subjectVersion});
  applyMioSequenceUndo(store, prepareMioSequenceUndo(store, projectId, req(53), saved.actionId));
  assert.equal(previsNode(store)[0]!.value.sceneRevision, 1);
  // A stale scene revision cannot overwrite the newer scene the model read.
  assert.throws(() => previewMioSequenceAction(store, projectId, req(54), {kind: 'previs-scene-set',
    nodeId: node.id, expectedSceneRevision: 2, scene}), {code: 'SEQUENCE_EDIT_REVISION_CONFLICT'});
});

test('MT-5 exposes the bounded generation-input read tool and the new approval tiers', t => {
  const store = fixture(t);
  assert.equal(Object.hasOwn(MIO_DEFERRED_OPERATIONS, 'sequence.generation-inputs.get'), false);
  const format5Tools = listAgentTaskTools(false, true);
  const readTool = format5Tools.find(tool => tool.operation === 'sequence.generation-inputs.get');
  assert.equal(readTool?.name, 'mioon_sequence_generation_inputs_get');
  assert.equal(readTool?.risk, 'read_only');
  const parameters = readTool?.parameters as {type: string; required: string[]; additionalProperties: boolean;
    properties: Record<string, unknown>};
  assert.deepEqual(parameters.required, ['shotId']);
  assert.equal(parameters.additionalProperties, false);
  assert.deepEqual(Object.keys(parameters.properties).sort(), ['configurationRevision', 'connectionId', 'generateAudio', 'modelEntryId', 'shotId']);
  assert.equal(listAgentTaskTools(false, false).some(tool => tool.operation === 'sequence.generation-inputs.get'), false);
  // The shared public schema still enforces the exact video-connection triple.
  assert.equal(schemas['sequence.generation-inputs.get'].safeParse({projectId, shotId: shotA}).success, true);
  assert.equal(schemas['sequence.generation-inputs.get'].safeParse({projectId, shotId: shotA,
    connectionId: projectId, configurationRevision: 1, modelEntryId: root}).success, true);
  assert.equal(schemas['sequence.generation-inputs.get'].safeParse({projectId, shotId: shotA,
    connectionId: projectId}).success, false);
  // Approval tiers: writes that change the board surface wait for approval.
  const tools = createAgentTaskTools({store, services: {generationAvailability: {
    mockAllowed: true, video: () => true, image: () => true, imageSelectionRequired: () => false}} as never});
  const prepare = (input: unknown, operation = 'sequence.tool.edit') => tools.prepare({projectId, operation,
    input: input as never});
  // The core tool no longer carries the domain groups' parameters.
  assert.throws(() => prepare({kind: 'board-shot-append', name: 'x'}), {code: 'VALIDATION_ERROR'});
  assert.throws(() => prepare({kind: 'connect', fromId: shotA, toId: shotB}, 'sequence.tool.board'),
    {code: 'VALIDATION_ERROR'});
  const reference = prepare({kind: 'reference-attach', sourceNodeId: image, shotId: shotA, role: 'reference_image'},
    'sequence.tool.reference');
  commitMioSequenceAction(store, reference.sequence!.plan as never);
  assert.equal(prepare({kind: 'reference-reorder', shotId: shotA,
    edgeIds: materialEdges(store, shotA).map(edge => edge.id)}, 'sequence.tool.reference').forceApproval, true);
  assert.equal(prepare({kind: 'subject-card-create', subjectId}, 'sequence.tool.subject').forceApproval, true);
  const cardPlan = prepare({kind: 'subject-card-create', subjectId}, 'sequence.tool.subject');
  commitMioSequenceAction(store, cardPlan.sequence!.plan as never);
  const cardId = (store.db.prepare(`SELECT id FROM project.nodes WHERE projectId=? AND archivedAt IS NULL
    AND json_valid(data) AND json_extract(data,'$.type')='subject_card'`).get(projectId) as any).id as string;
  assert.equal(prepare({kind: 'subject-card-delete', nodeId: cardId}, 'sequence.tool.subject').forceApproval, true);
  assert.equal(prepare({kind: 'previs-create', label: '预演 2'}, 'sequence.tool.previs').forceApproval, true);
  const previsPlan = prepare({kind: 'previs-create', label: '预演 3'}, 'sequence.tool.previs');
  commitMioSequenceAction(store, previsPlan.sequence!.plan as never);
  const previsId = previsNode(store)[0]!.id;
  assert.notEqual(prepare({kind: 'previs-scene-set', nodeId: previsId, expectedSceneRevision: 1,
    scene: defaultPrevisScene()}, 'sequence.tool.previs').forceApproval, true);
  // The read tool prepares as an observation without mutation targets.
  const read = tools.prepare({projectId, operation: 'sequence.generation-inputs.get', input: {shotId: shotA}});
  assert.equal(read.risk, 'read_only');
  assert.deepEqual(read.targets, []);
});

test('Mio board management actions build the same unified envelope', t => {
  const store=fixture(t);
  const created=previewMioSequenceAction(store,projectId,req(40),{kind:'board-node-create',type:'text',
    name:'Note',position:{x:10,y:20},text:'hello'});
  assert.equal(created.envelope.origin,'mio');
  const createIntent=created.envelope.intents[0]!.operation as {kind:string;nodeType?:string;text?:string};
  assert.equal(createIntent.kind,'board.node.create');
  assert.equal(createIntent.nodeType,'text');
  commitMioSequenceAction(store,created);
  const updated=previewMioSequenceAction(store,projectId,req(41),{kind:'board-shot-update',shotId:shotA,
    expectedRevision:1,patch:{title:'Renamed shot'}});
  assert.equal((updated.envelope.intents[0]!.operation as {kind:string}).kind,'board.shot.update');
  commitMioSequenceAction(store,updated);
  const nodeId=JSON.parse(String((store.db.prepare("SELECT data FROM project.nodes WHERE json_extract(data,'$.type')='text'").get() as {data:string}).data)).id as string;
  const nodeUpdate=previewMioSequenceAction(store,projectId,req(42),{kind:'board-node-update',nodeId,expectedRevision:1,
    patch:{name:'Note 2'}});
  commitMioSequenceAction(store,nodeUpdate);
  const deleted=previewMioSequenceAction(store,projectId,req(43),{kind:'delete-node',nodeId:shotB});
  commitMioSequenceAction(store,deleted);
  const restored=previewMioSequenceAction(store,projectId,req(44),{kind:'board-restore',targets:[{kind:'shot',id:shotB}]});
  commitMioSequenceAction(store,restored);
  assert.equal((store.db.prepare('SELECT archivedAt FROM project.shots WHERE id=?').get(shotB) as {archivedAt:string|null}).archivedAt,null);
  const duplicate=previewMioSequenceAction(store,projectId,req(45),{kind:'board-duplicate',targets:[{kind:'shot',id:shotA}]});
  commitMioSequenceAction(store,duplicate);
  assert.equal(mioSequenceEditSchemas['sequence.tool.board'].safeParse({kind:'board-node-create',type:'text',name:'X',
    position:{x:0,y:0}}).success,true);
});

test('FR-D track add/update are Mio sequence actions with one-step undo', t => {
  const store = fixture(t);
  const add = previewMioSequenceAction(store, projectId, req(9), {kind: 'track-add', trackKind: 'audio', name: 'Mio 轨'});
  assert.equal(add.envelope.origin, 'mio');
  assert.equal(add.envelope.originSide, 'timeline');
  assert.ok((add.envelope as any).trackIntent);
  assert.ok(add.summary.affected.length >= 1);
  const receipt = commitMioSequenceAction(store, add);
  assert.equal(receipt.operation, 'timeline.track.add');
  const timeline = store.get('timelines', timelineId) as any;
  assert.equal(timeline.tracks.some((track: any) => track.name === 'Mio 轨' && track.kind === 'audio'), true);
  assert.equal(readSequenceEditHistory(store, 'mio').undo?.actionId, receipt.actionId);
  const undo = prepareMioSequenceUndo(store, projectId, req(10), receipt.actionId);
  assert.equal(applyMioSequenceUndo(store, undo).status, 'applied');
  assert.equal((store.get('timelines', timelineId) as any).tracks.some((track: any) => track.name === 'Mio 轨'), false);

  const update = previewMioSequenceAction(store, projectId, req(11), {kind: 'track-update', trackId: audio,
    patch: {muted: true}});
  assert.equal(commitMioSequenceAction(store, update).operation, 'timeline.track.update');
  assert.equal((store.get('timelines', timelineId) as any).tracks.find((track: any) => track.id === audio).muted, true);
});

test('MT-6: a loaded domain group exposes its action with approval and Mio undo', t => {
  const store = fixture(t);
  const tools = createAgentTaskTools({store, services: {generationAvailability: {
    mockAllowed: true, video: () => true, image: () => true, imageSelectionRequired: () => false}} as never});
  const catalog = tools.list();
  const core = selectTaskModelTools(catalog);
  assert.equal(core.some(tool => tool.name === 'mioon_sequence_edit'), true);
  assert.equal(core.some(tool => tool.name === 'mioon_sequence_board_edit'), false);
  const loadStep = (names: string[]) => ({kind: 'tool' as const, status: 'completed' as const,
    toolCall: {name: 'mioon_tools_load', arguments: {names}}, result: {names}});
  const loaded = selectTaskModelTools(catalog, undefined, {steps: [loadStep(['mioon_sequence_board_edit'])] as never});
  assert.equal(loaded.some(tool => tool.name === 'mioon_sequence_board_edit'), true);
  // The loaded action goes through preview -> approval -> commit -> Mio undo.
  const prepared = tools.prepare({projectId, operation: 'sequence.tool.board',
    input: {kind: 'board-shot-append', name: 'Mio 加载后新增'}});
  assert.equal(prepared.forceApproval, true);
  const commitReceipt = commitMioSequenceAction(store, prepared.sequence!.plan as never);
  assert.equal(commitReceipt.status, 'applied');
  const countAdded = (): number => (store.db.prepare(`SELECT count(*) AS n FROM project.shots WHERE json_extract(data,'$.title')=?`).get('Mio 加载后新增') as {n: number}).n;
  assert.equal(countAdded(), 1);
  assert.equal(readSequenceEditHistory(store, 'mio').undo?.actionId, commitReceipt.actionId);
  const undo = prepareMioSequenceUndo(store, projectId, req(90), commitReceipt.actionId);
  assert.equal(applyMioSequenceUndo(store, undo).status, 'applied');
  assert.equal(countAdded(), 0);
  // A group tool is not visible before its load receipt, while the loaded
  // receipt exposes exactly that tool for the next request.
  const visible = (steps: unknown[]) => selectTaskModelTools(catalog, undefined, {steps: steps as never})
    .map(tool => tool.name);
  assert.equal(visible([]).includes('mioon_sequence_reference_edit'), false);
  assert.equal(visible([loadStep(['mioon_sequence_reference_edit'])]).includes('mioon_sequence_reference_edit'), true);
});

test('Mio mutes a clip through the loaded clip-properties group and undoes it', t => {
  const store = fixture(t);
  const plan = previewMioSequenceAction(store, projectId, req(100), {kind: 'clip-properties',
    edits: [{clipId: clipA, patch: {muted: true}}]});
  assert.equal(plan.envelope.origin, 'mio');
  assert.equal((plan.envelope as any).propertiesIntent.operation.kind, 'clip-properties');
  const receipt = commitMioSequenceAction(store, plan);
  assert.equal(receipt.status, 'applied');
  assert.equal(receipt.operation, 'timeline.clip.set-properties');
  assert.equal((store.get('timelines', timelineId) as any).clips.find((clip: any) => clip.id === clipA).muted, true);
  const undone = applyMioSequenceUndo(store, prepareMioSequenceUndo(store, projectId, req(101), receipt.actionId));
  assert.equal(undone.status, 'applied');
  assert.equal(Object.hasOwn((store.get('timelines', timelineId) as any).clips.find((clip: any) => clip.id === clipA), 'muted'), false);
});

test('Mio separates a clip sound through the loaded timeline group and undoes one step', t => {
  const store = fixture(t);
  const plan = previewMioSequenceAction(store, projectId, req(102), {kind: 'separate-sound', clipId: clipA});
  assert.equal(plan.envelope.origin, 'mio');
  assert.equal(plan.envelope.originSide, 'timeline');
  const operation = (plan.envelope as any).soundIntent.operation;
  assert.equal(operation.kind, 'separate-sound');
  assert.ok(operation.audioClipId && operation.audioTrackId);
  // Without a task language the generated clip name keeps the Simplified
  // Chinese fallback, matching the generated asset names.
  assert.equal(operation.name, 'A · 声音');
  const receipt = commitMioSequenceAction(store, plan);
  assert.equal(receipt.status, 'applied');
  assert.equal(receipt.operation, 'timeline.clip.separateSound');
  const timeline = store.get('timelines', timelineId) as any;
  const source = timeline.clips.find((clip: any) => clip.id === clipA);
  const sound = timeline.clips.find((clip: any) => clip.id === operation.audioClipId);
  assert.equal(source.muted, true);
  assert.equal(sound.soundOnly, true);
  assert.equal(sound.name, 'A · 声音');
  assert.equal(sound.assetId, source.assetId);
  assert.deepEqual(sound.anchor, {clipId: clipA, offsetFrames: 0});
  assert.equal(sound.trackId, operation.audioTrackId);
  const undone = applyMioSequenceUndo(store, prepareMioSequenceUndo(store, projectId, req(103), receipt.actionId));
  assert.equal(undone.status, 'applied');
  const restored = store.get('timelines', timelineId) as any;
  assert.equal(restored.clips.some((clip: any) => clip.id === operation.audioClipId), false);
  assert.equal(Object.hasOwn(restored.clips.find((clip: any) => clip.id === clipA), 'muted'), false);
});

test('Mio names a separated clip and a created audio track in the task language', t => {
  const english = fixture(t);
  // Occupy the only audio track so the separation has to create one, which is
  // the only path that writes a generated track name.
  const insertBed = (store: ProjectStore): void => {
    const bedAsset = id(12);
    store.tx(() => store.put('assets', {id: bedAsset, projectId, name: 'bed.wav', mimeType: 'audio/wav',
      duration: 1, sha256: sha('d'), sizeBytes: 16, hasAudio: true, hasVideo: false}));
    const insert = previewMioSequenceAction(store, projectId, req(110),
      {kind: 'insert-asset', assetId: bedAsset, trackId: audio, startFrame: 0});
    assert.equal(commitMioSequenceAction(store, insert).status, 'applied');
  };
  insertBed(english);
  // The tool host passes the task language down to the sequence preview.
  const hostTools = (store: ProjectStore) => createAgentTaskTools({store, services: {generationAvailability: {
    mockAllowed: true, video: () => true, image: () => true, imageSelectionRequired: () => false}} as never});
  const localizedPrepare = hostTools(english).prepare({projectId, operation: 'sequence.tool.timeline',
    input: {kind: 'separate-sound', clipId: clipA}, locale: 'en'});
  assert.equal(((localizedPrepare.sequence!.plan as any).envelope as any).soundIntent.operation.name, 'A · Sound');
  assert.equal(((localizedPrepare.sequence!.plan as any).envelope as any).soundIntent.operation.trackName, 'Sound');
  const englishPlan = previewMioSequenceAction(english, projectId, req(111),
    {kind: 'separate-sound', clipId: clipA}, {locale: 'en'});
  const englishOperation = (englishPlan.envelope as any).soundIntent.operation;
  assert.ok(englishOperation.createdTrackId, 'the occupied audio track forces a new one');
  assert.equal(englishOperation.name, 'A · Sound');
  assert.equal(englishOperation.trackName, 'Sound');
  assert.equal(commitMioSequenceAction(english, englishPlan).status, 'applied');
  const englishTimeline = english.get('timelines', timelineId) as any;
  assert.equal(englishTimeline.tracks.find((track: any) => track.id === englishOperation.createdTrackId).name, 'Sound');
  assert.equal(englishTimeline.clips.find((clip: any) => clip.id === englishOperation.audioClipId).name, 'A · Sound');
  // No options: the same action keeps the Simplified Chinese fallback.
  const chinese = fixture(t);
  insertBed(chinese);
  const chinesePrepare = hostTools(chinese).prepare({projectId, operation: 'sequence.tool.timeline',
    input: {kind: 'separate-sound', clipId: clipA}});
  assert.equal(((chinesePrepare.sequence!.plan as any).envelope as any).soundIntent.operation.name, 'A · 声音');
  assert.equal(((chinesePrepare.sequence!.plan as any).envelope as any).soundIntent.operation.trackName, '声音');
  const chinesePlan = previewMioSequenceAction(chinese, projectId, req(112), {kind: 'separate-sound', clipId: clipA});
  const chineseOperation = (chinesePlan.envelope as any).soundIntent.operation;
  assert.equal(chineseOperation.name, 'A · 声音');
  assert.equal(chineseOperation.trackName, '声音');
  assert.equal(commitMioSequenceAction(chinese, chinesePlan).status, 'applied');
  const chineseTimeline = chinese.get('timelines', timelineId) as any;
  assert.equal(chineseTimeline.tracks.find((track: any) => track.id === chineseOperation.createdTrackId).name, '声音');
});

test('the format-5 catalog exposes save-as-audio with the asset tier and approval', t => {
  const store = fixture(t);
  const format5Tools = listAgentTaskTools(false, true);
  const tool = format5Tools.find(item => item.operation === 'clip.audio.export');
  assert.ok(tool, 'the format-5 catalog must expose clip.audio.export');
  assert.equal(tool!.name, 'mioon_clip_audio_export');
  assert.equal(tool!.risk, 'local_irreversible');
  assert.equal(listAgentTaskTools(false, false).some(item => item.operation === 'clip.audio.export'), false,
    'format 3/4 catalogs never expose the format-5 asset task');
  const tools = createAgentTaskTools({store, services: {generationAvailability: {
    mockAllowed: true, video: () => true, image: () => true, imageSelectionRequired: () => false}} as never});
  const prepared = tools.prepare({projectId, operation: 'clip.audio.export', input: {clipId: clipA}});
  assert.equal(prepared.risk, 'local_irreversible');
  assert.equal(prepared.forceApproval, true);
  assert.equal(prepared.operation, 'clip.audio.export');
  assert.ok(prepared.input.requestId === undefined || typeof prepared.input.requestId === 'string');
  // A locale-less caller (MCP, or Mio without a task language) leaves the
  // output language unset, so the accepted task keeps the Chinese fallback.
  assert.equal(prepared.input.outputLocale, undefined);
  assert.equal(tools.prepare({projectId, operation: 'clip.audio.export', input: {clipId: clipA},
    locale: 'en'}).input.outputLocale, 'en');
  assert.equal(tools.prepare({projectId, operation: 'clip.audio.export',
    input: {clipId: clipA, outputLocale: 'ja'}, locale: 'en'}).input.outputLocale, 'ja',
  'an explicit request language is not replaced by the task language');
  // MCP derives its tool list from the shared public schemas.
  assert.ok(schemas['clip.audio.export']);
  assert.ok(schemas['clip.audio.export.get']);
});

test('Mio loads Final Cut Pro tools only on format 5 and records the confirmed project export atomically', async t => {
  const names = ['preview', 'start', 'get', 'cancel'].map(action => `mioon_export_fcpxml_${action}`);
  const catalog = listAgentTaskTools(false, true);
  for (const name of names) {
    assert.ok(catalog.some(tool => tool.name === name), name);
    for (const frame of [false, true]) assert.equal(listAgentTaskTools(frame, false).some(tool => tool.name === name), false);
  }
  const modelParameters = catalog.find(tool => tool.operation === 'export.fcpxml.start')!.parameters as {properties: Record<string, unknown>};
  assert.deepEqual(modelParameters.properties.destination, {type: 'object', properties: {kind: {type: 'string', const: 'project'}},
    required: ['kind'], additionalProperties: false});
  assert.equal(Object.hasOwn(modelParameters.properties, 'requestId'), false);
  assert.equal(Object.hasOwn(modelParameters.properties, 'projectId'), false);

  const store = fixture(t, {withMioRuntime: true}), services = createServices(store, new Map());
  const journal = createMioJournal(store, mioTestPolicy), tools = createAgentTaskTools({store, services, journal});
  const settings = await createTestAgentSettings({persistence: {load: async () => null, save: async () => {}}});
  const authorizations = createTestAuthorizations(store, settings);
  const start = {name: 'Mio Film', copyMedia: false, destination: {kind: 'project'}};
  const chosen = {...start, destination: {kind: 'chosen', token: 'synthetic-desktop-token'}};
  assert.equal(schemas['export.fcpxml.start'].safeParse({...chosen, projectId, requestId: req(188)}).success, true);
  assert.throws(() => tools.prepare({projectId, operation: names[1]!, input: chosen}), {code: 'VALIDATION_ERROR'});
  assert.throws(() => tools.prepare({projectId: randomUUID(), operation: names[1]!, input: start}), {code: 'AGENT_TASK_TOOL_FORBIDDEN'});
  const prepared = tools.prepare({projectId, operation: names[1]!, input: start});
  assert.equal(prepared.forceApproval, true);
  const rounds: AgentTaskToolCall[][] = [
    [{id: 'load_fcp', name: 'mioon_tools_load', arguments: {names}}],
    [{id: 'preview_fcp', name: names[0]!, arguments: {copyMedia: false}}],
    [{id: 'start_fcp', name: names[1]!, arguments: start}],
  ];
  const gateway: TaskGateway = async function* (request) {
    request.beforeSubmit?.();
    const toolCalls = rounds.shift() ?? [];
    const text = toolCalls.length ? '' : '已提交导出。';
    yield {type: 'done', output: {text, toolCalls, providerOutput: {role: 'assistant', content: text || null,
      ...(toolCalls.length ? {tool_calls: toolCalls.map(call => ({id: call.id, type: 'function',
        function: {name: call.name, arguments: JSON.stringify(call.arguments)}}))} : {})}}};
  };
  const runtime = createMioRuntime({store, journal, policy: mioTestPolicy, tools, agentSettings: settings,
    authorizations, gateway, selfPort: () => 4318});
  const done = async (exportId: string) => {
    let status = services.fcpExport.get({projectId, exportId});
    for (let i = 0; i < 200 && status.status === 'running'; i++) {
      await wait(10);
      status = services.fcpExport.get({projectId, exportId});
    }
    assert.equal(status.status, 'done', JSON.stringify(status));
    return status;
  };
  try {
    await putTestAgentConfiguration(settings, {expectedRevision: 0, configuration: defaultTestAgentConfiguration('chat_completions'),
      secret: {action: 'replace', storage: 'persistent', value: 'SYNTHETIC_MIO_FCP'}});
    await authorizeTestScope(authorizations, 'project_agent');
    const sent = await runtime.send(projectId, {requestId: req(189), text: '把当前成片导出到项目文件夹',
      locale: 'zh-Hans', expectedSettingsRevision: testAgentExecution(await settings.get()).revision});
    await runtime.drain();
    const pending = runtime.get(projectId, sent.run.id);
    const preview = pending.steps.find(step => step.toolCall?.id === 'preview_fcp');
    const accepted = pending.steps.find(step => step.toolCall?.id === 'start_fcp');
    assert.ok(preview?.result && typeof preview.result === 'object');
    assert.deepEqual(Reflect.get(preview.result, 'projectDestination'), {displayPath: fcpDisplayPath(path.join(store.projectDir, '导出'))});
    assert.equal(preview.status, 'completed');
    assert.equal(accepted?.status, 'awaiting_approval');
    assert.equal(accepted?.tier, 'local_irreversible');
    assert.deepEqual(store.list('exports', projectId), []);
    await runtime.action(projectId, sent.run.id, {requestId: req(190), expectedRevision: pending.run.revision, action: 'approve', stepId: accepted.id});
    await runtime.drain();
    const completed = runtime.get(projectId, sent.run.id);
    const recorded = completed.steps.find(step => step.id === accepted.id);
    const {exportId} = fcpExportStartOutputSchema.parse(recorded?.result);
    assert.equal(recorded?.status, 'completed');
    assert.deepEqual(agentTaskJobBinding(store.db, 'export', exportId), {runId: sent.run.id, projectId,
      requestId: accepted.id, stepId: accepted.id, operation: 'export.fcpxml.start'});
    assert.equal(completed.changes.filter(change => change.operation === 'export.fcpxml.start').length, 1);
    const status = await done(exportId);
    const task = fcpxmlExportTaskSchema.parse(await services.call('export.get', {exportId}));
    assert.equal(task.title, 'Mio Film');
    assert.equal(task.status, 'done');
    const project = await services.call('project.get', {projectId}) as {exports: Array<{id: string}>};
    assert.deepEqual(project.exports.find(item => item.id === exportId), task);
    assert.equal(journal.hasPendingBackground(sent.run.id), false);
    const checks = await readAgentTaskChecks(store, journal.snapshot(sent.run.id));
    const check = checks.groups.flatMap(group => group.items).find(item => item.target.id === exportId);
    assert.equal(check?.status, 'passed');
    assert.deepEqual(check.current, {status: 'done'});
    assert.doesNotMatch(JSON.stringify(journal.snapshot(sent.run.id).changes), /displayPath|requestHash|publication/u);

    const readWithMio = async (id: string) => {
      const read = tools.prepare({projectId, operation: names[2]!, input: {exportId: id}}), stepId = randomUUID();
      return (await tools.execute(read, {runId: sent.run.id, stepId, requestId: stepId, beforeEffect() {},
        recordInside() {assert.fail('An FCPXML observation must not record a mutation');}})).result;
    };
    assert.deepEqual(await readWithMio(exportId), status);
    const outside = mkdtempSync(path.join(realpathSync(tmpdir()), 'mioon-fcp-private-output-'));
    t.after(() => rmSync(outside, {recursive: true, force: true}));
    const info = lstatSync(outside, {bigint: true}), {token} = services.fcpExport.chooseDestination({projectId,
      directory: outside, device: String(info.dev), inode: String(info.ino), token: randomUUID()});
    const externalStart = services.fcpExport.start({...start, projectId, requestId: req(191), destination: {kind: 'chosen', token}});
    const external = await done(externalStart.exportId);
    assert.equal(external.result?.displayPath, fcpDisplayPath(path.join(outside, 'Mio Film.fcpxmld')));
    assert.deepEqual(await readWithMio(externalStart.exportId), {...external,
      result: {...external.result, displayPath: '[项目外路径已隐藏]'}});
  } finally {
    runtime.close();
    await runtime.drain();
    tools.dispose();
    await services.drain();
    await settings.close();
  }
});

test('Mio approval freezes the format-6 speed request, allocation and impact before committing',
  t => exerciseMioSpeedApproval(t, true));
test('Mio asks before upgrading an existing project, then applies and undoes only the approved edit',
  t => exerciseMioSpeedApproval(t, false));

async function openMioTimingRuntime(store: ProjectStore, beforeUpgrade?: () => void) {
  const settings = await createTestAgentSettings({persistence: {load: async () => null, save: async () => {}}});
  const services = createServices(store, new Map());
  const journal = createMioJournal(store, mioTestPolicy);
  let upgradeCalls = 0;
  const tools = createAgentTaskTools({store, services, journal, withFormatUpgrade(run) {
    upgradeCalls++;
    beforeUpgrade?.();
    return run();
  }});
  const authorizations = createTestAuthorizations(store, settings);
  const toolName = 'mioon_sequence_timeline_edit';
  let rounds: AgentTaskToolCall[][] = [];
  const gateway: TaskGateway = async function* (request) {
    request.beforeSubmit?.();
    const toolCalls = rounds.shift() ?? [];
    const text = toolCalls.length ? '' : '合成测试结束。';
    yield {type: 'done', output: {text, toolCalls, providerOutput: {role: 'assistant', content: text || null,
      ...(toolCalls.length ? {tool_calls: toolCalls.map(call => ({id: call.id, type: 'function',
        function: {name: call.name, arguments: JSON.stringify(call.arguments)}}))} : {})}}};
  };
  const runtime = createMioRuntime({store, journal, policy: mioTestPolicy, tools, agentSettings: settings,
    authorizations, gateway, selfPort: () => 4318});
  const close = async () => {
    runtime.close();
    await runtime.drain();
    tools.dispose();
    await services.drain();
    await settings.close();
  };
  try {
    await putTestAgentConfiguration(settings, {expectedRevision: 0,
      configuration: defaultTestAgentConfiguration('chat_completions'),
      secret: {action: 'replace', storage: 'persistent', value: 'SYNTHETIC_MIO_TIMING'}});
    await authorizeTestScope(authorizations, 'project_agent');
  } catch (error) {
    await close();
    throw error;
  }
  const settle = async (runId: string) => {await runtime.drain(); return runtime.get(projectId, runId);};
  const approveMarker = {formatUpgrade: {required: true, approval: 'once', automaticBackup: true}};
  const submit = async (arguments_: AgentTaskToolCall['arguments']) => {
    rounds = [
      [{id: 'load_timing_actions', name: 'mioon_tools_load', arguments: {names: [toolName]}}],
      [{id: 'edit_timing', name: toolName, arguments: arguments_}],
    ];
    const sent = await runtime.send(projectId, {requestId: randomUUID(), text: '调整成片时间',
      locale: 'zh-Hans', expectedSettingsRevision: testAgentExecution(await settings.get()).revision});
    const waiting = await settle(sent.run.id);
    const step = waiting.steps.find(item => item.toolCall?.id === 'edit_timing');
    assert.ok(step);
    return {waiting, step, runId: sent.run.id};
  };
  return {runtime, journal, close, submit, settle, approveMarker, upgradeCalls: () => upgradeCalls,
    projectVersion: () => store.db.prepare('PRAGMA project.user_version').get()?.user_version};
}

async function exerciseMioSpeedApproval(t: test.TestContext, format6: boolean) {
  const store = fixture(t, {withMioRuntime: true, format6, allowFormatUpgrade: true});
  const {runtime, journal, close, submit, settle, approveMarker, upgradeCalls, projectVersion} = await openMioTimingRuntime(store);
  const clips = () => (store.get('timelines', timelineId) as {clips: Record<string, unknown>[]}).clips;
  const speed = {kind: 'clip-speed', clipId: clipA, setting: {speed: {kind: 'constant', rate: {numerator: 2, denominator: 1}},
    direction: 'forward', pitchShift: false, interpolation: 'off'} as const};
  const freeze = {kind: 'freeze-frame', clipId: clipA, atFrame: 6, durationFrames: 10} as const;
  try {
    assert.equal(mioTestPolicy.policy().modes.local_reversible, 'direct');
    for (const [decision, requested, durationFrames] of [
      ['deny', speed, 15], ['deny', freeze, 10], ['stale', freeze, 10], ['approve', speed, 15], ['approve', freeze, 10],
    ] as const) {
      const baseline = clips();
      const needsUpgrade = projectVersion() === FORMAT5_PROJECT_SCHEMA_VERSION;
      const callsBefore = upgradeCalls();
      const {waiting, step, runId} = await submit(requested);
      assert.equal(waiting.run.status, 'awaiting_approval', JSON.stringify(waiting.steps.map(({status, error}) => ({status, error}))));
      assert.equal(step.tier, 'local_reversible');
      if (needsUpgrade) {
        assert.deepEqual(step.result, approveMarker);
        assert.equal(readFormat6UpgradeStatus(store, step.id).status, 'unknown');
      } else assert.equal(step.result, undefined);
      assert.equal(upgradeCalls(), callsBefore);
      assert.ok(step.display?.fields.some(field => field.property === 'durationFrames' && field.after === durationFrames));
      assert.ok(step.targets?.some(target => target.id === clipB), 'the approval sees the affected suffix');
      const evidence = (journal.step(step.id).data as {speedPlan: {
        digest: string; allocation: {clips: {clipId: string}[]; splitClips: {rightClipId: string}[]};
      }}).speedPlan;
      assert.match(evidence.digest, /^[0-9a-f]{64}$/u);
      assert.deepEqual(clips(), baseline);
      assert.equal(findSequenceEditReceipt(store, step.id), null);
      if (decision === 'stale') {
        // A change outside the target list still invalidates aggregate CAS and
        // the original plan even though the direct clip revisions did not move.
        store.put('projects', {...store.get('projects', projectId) as object, name: 'Updated fixture'});
      }
      const control = {action: decision === 'deny' ? 'deny' : 'approve', stepId: step.id,
        requestId: randomUUID(), expectedRevision: waiting.run.revision};
      await runtime.action(projectId, runId, control);
      const done = await settle(runId);
      const finished = done.steps.find(item => item.id === step.id);
      assert.ok(finished);
      if (decision !== 'approve') {
        assert.equal(finished.status, 'rejected');
        if (decision === 'stale') assert.equal(finished.error?.code, 'TARGET_CHANGED');
        assert.deepEqual(done.changes, []);
        assert.deepEqual(clips(), baseline);
        assert.equal(findSequenceEditReceipt(store, step.id), null);
        if (needsUpgrade) {
          assert.equal(projectVersion(), FORMAT5_PROJECT_SCHEMA_VERSION);
          assert.equal(readFormat6UpgradeStatus(store, step.id).status, 'unknown');
        }
        assert.equal(upgradeCalls(), callsBefore);
        continue;
      }
      assert.equal(finished.status, 'completed', JSON.stringify(finished.error));
      assert.equal(done.changes.length, 1);
      const result = finished.result as {actionId: string; speed: {durationFrames: number; movedClipIds: string[]}};
      assert.equal(result.actionId, step.id);
      assert.equal(result.speed.durationFrames, durationFrames);
      assert.ok(result.speed.movedClipIds.includes(clipB));
      assert.doesNotMatch(JSON.stringify(result), /"(?:basis|timing|outputWindow)"/u);
      const receipt = findSequenceEditReceipt(store, step.id);
      if (needsUpgrade) {
        assert.deepEqual((finished.result as {formatUpgrade: unknown}).formatUpgrade, {status: 'applied'});
        assert.deepEqual(readFormat6UpgradeStatus(store, step.id), {
          projectId, requestId: step.id, projectVersion: FORMAT6_PROJECT_SCHEMA_VERSION,
          status: 'applied', receipt: receipt?.receipt,
        });
      } else assert.equal(receipt?.inputDigest, evidence.digest);
      assert.equal(projectVersion(), FORMAT6_PROJECT_SCHEMA_VERSION);
      assert.equal(upgradeCalls(), callsBefore + Number(needsUpgrade));
      assert.equal(receipt?.receipt.actionId, step.id);
      assert.equal(readSequenceEditHistory(store, 'mio').undo?.actionId, step.id);
      if (requested.kind === 'freeze-frame') {
        assert.equal(clips().find(clip => clip.id === evidence.allocation.clips[0]?.clipId)?.durationFrames, durationFrames);
        assert.ok(clips().some(clip => clip.id === evidence.allocation.splitClips[0]?.rightClipId));
      }
      const applied = clips();
      assert.deepEqual(await runtime.action(projectId, runId, control), done);
      assert.deepEqual(clips(), applied);
      assert.deepEqual(findSequenceEditReceipt(store, step.id), receipt);
      const reversed = await runtime.action(projectId, runId, {action: 'undo_change', changeId: done.changes[0]!.id,
        requestId: randomUUID(), expectedRevision: done.run.revision});
      assert.equal(reversed.changes[0]?.status, 'reverted');
      assert.equal(readSequenceEditHistory(store, 'mio').redo?.actionId, step.id);
      assert.deepEqual(clips(), baseline);
      assert.equal(projectVersion(), FORMAT6_PROJECT_SCHEMA_VERSION);
      if (needsUpgrade) assert.equal(readFormat6UpgradeStatus(store, step.id).status, 'applied');
    }
  } finally {
    await close();
  }
}

test('Mio keeps a locked clock refusal and upgrades an empty project only on approval', async t => {
  const clock = {kind: 'fps-set', fps: 25} as const;
  const occupied = fixture(t, {withMioRuntime: true, allowFormatUpgrade: true});
  const full = await openMioTimingRuntime(occupied);
  try {
    const {step} = await full.submit(clock);
    assert.equal(step.error?.code, 'TIMELINE_FPS_LOCKED');
    assert.deepEqual((step.result as {error: {details: unknown}}).error.details, {reason: 'TIMELINE_NOT_EMPTY'});
    assert.equal(full.upgradeCalls(), 0);
    assert.equal(full.projectVersion(), FORMAT5_PROJECT_SCHEMA_VERSION);
  } finally {await full.close();}

  const empty = fixture(t, {withMioRuntime: true, allowFormatUpgrade: true, emptyTimeline: true});
  const edits = await openMioTimingRuntime(empty);
  const fps = () => readFormat5TimelineRecord(empty.db, 'project')?.fps;
  try {
    for (const action of ['deny', 'approve'] as const) {
      const {waiting, step, runId} = await edits.submit(clock);
      assert.equal(waiting.run.status, 'awaiting_approval', JSON.stringify(step.error));
      assert.deepEqual(step.result, edits.approveMarker);
      assert.equal(fps(), 30);
      assert.equal(edits.projectVersion(), FORMAT5_PROJECT_SCHEMA_VERSION);
      assert.equal(edits.upgradeCalls(), 0);
      const control = {action, stepId: step.id, expectedRevision: waiting.run.revision, requestId: randomUUID()};
      await edits.runtime.action(projectId, runId, control);
      const done = await edits.settle(runId);
      if (action === 'deny') {
        assert.equal(readFormat6UpgradeStatus(empty, step.id).status, 'unknown');
        assert.equal(edits.projectVersion(), FORMAT5_PROJECT_SCHEMA_VERSION);
        assert.equal(fps(), 30);
        assert.deepEqual(done.changes, []);
        continue;
      }
      const finished = done.steps.find(item => item.id === step.id);
      assert.equal(finished?.status, 'completed', JSON.stringify(finished?.error));
      assert.equal(edits.upgradeCalls(), 1);
      assert.equal(readFormat6UpgradeStatus(empty, step.id).status, 'applied');
      assert.equal(fps(), 25);
      assert.deepEqual(await edits.runtime.action(projectId, runId, control), done);
      assert.equal(done.changes.length, 1);
      assert.deepEqual(done.changes[0]!.targets.map(target => target.kind), ['timeline']);
      const undone = await edits.runtime.action(projectId, runId, {action: 'undo_change',
        changeId: done.changes[0]!.id, requestId: randomUUID(), expectedRevision: done.run.revision});
      assert.equal(undone.changes[0]?.status, 'reverted');
      assert.equal(fps(), 30);
      assert.equal(edits.projectVersion(), FORMAT6_PROJECT_SCHEMA_VERSION);
    }
  } finally {await edits.close();}
});

test('Mio returns the structured backup replay refusal without marking the edit unknown', async t => {
  const store = fixture(t, {withMioRuntime: true, allowFormatUpgrade: true, emptyTimeline: true});
  const details = {reason: 'BACKUP_REPLAY_MISMATCH'};
  const edits = await openMioTimingRuntime(store, () => {
    throw new AppError('PROJECT_FORMAT_BACKUP_FAILED', '无法核对这次升级留下的备份，请重新发起操作。', 409, details);
  });
  try {
    const {waiting, step, runId} = await edits.submit({kind: 'fps-set', fps: 25});
    assert.equal(step.status, 'awaiting_approval');
    await edits.runtime.action(projectId, runId, {action: 'approve', stepId: step.id,
      expectedRevision: waiting.run.revision, requestId: randomUUID()});
    const done = await edits.settle(runId);
    const finished = done.steps.find(item => item.id === step.id);
    assert.equal(finished?.status, 'failed');
    assert.equal(finished?.error?.code, 'PROJECT_FORMAT_BACKUP_FAILED');
    const result = finished?.result as {error: {details: unknown; mutationOutcome: string}; formatUpgrade: {status: string}};
    assert.deepEqual(result.error.details, details);
    assert.equal(result.error.mutationOutcome, 'not_applied');
    assert.equal(result.formatUpgrade.status, 'not_applied');
    assert.equal(edits.projectVersion(), FORMAT5_PROJECT_SCHEMA_VERSION);
    assert.deepEqual(done.changes, []);
  } finally {await edits.close();}
});

test('recording the Mio speed result and inserting a freeze share one transaction', t => {
  const store = fixture(t, {format6: true});
  const requestId = randomUUID();
  const plan = previewMioSequenceAction(store, projectId, requestId,
    {kind: 'freeze-frame', clipId: clipA, atFrame: 4}, {speedStep: {actionId: requestId}});
  const before = store.get('timelines', timelineId);
  const history = readSequenceEditHistory(store, 'mio');
  const fault = new Error('synthetic tool receipt write failure');
  assert.throws(() => commitMioSequenceAction(store, plan, {recordSpeedReceiptInside() {throw fault;}}), error => error === fault);
  assert.deepEqual(store.get('timelines', timelineId), before);
  assert.deepEqual(readSequenceEditHistory(store, 'mio'), history);
  assert.equal(findSequenceEditReceipt(store, requestId), null);
  const applied = commitMioSequenceAction(store, plan);
  assert.equal(applied.status, 'applied');
  const after = store.get('timelines', timelineId);
  assert.notDeepEqual(after, before);
  assert.deepEqual(commitMioSequenceAction(store, plan), applied);
  assert.deepEqual(store.get('timelines', timelineId), after);
});
