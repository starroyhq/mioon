import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';
import {setTimeout as pause} from 'node:timers/promises';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {mediaEnvironment, mediaExecutable} from '../packages/business/src/media-environment.ts';
import {run} from '../packages/business/src/media-runtime.ts';
import {FORMAT5_PROJECT_SCHEMA_VERSION} from '../packages/business/src/project-file/schema/databases.ts';
import {sequenceExportBindingHash} from '../packages/business/src/timeline-preflight.ts';
import {createClient} from '../packages/client/src/index.ts';
import {publicValue} from '@mioon/contracts';
import {exportPreflightResponseSchema} from '../packages/contracts/src/export-preflight.ts';
import {projectApiPath, projectRpcPath} from '../packages/contracts/src/project-file.ts';
import type {SequenceEditEnvelope} from '../packages/contracts/src/sequence-edit.ts';
import {TIMELINE_EXPORT_DEFAULT_SETTINGS} from '../packages/contracts/src/timeline-export-profile.ts';
import {startServer, type InspectProject} from './helpers/test-server.ts';
import {prepareDowngradeRelease} from './helpers/release-downgrade-fixture.ts';
import {projectLocation, serverAppDirectories} from '../apps/server/src/project-host/directories.ts';
import {createProjectFile} from '../packages/business/src/project-file/index.ts';
import {openServerTestStore} from '../packages/business/src/project-file/test-store.ts';
import {createServices} from '../packages/business/src/services.ts';
import {readMioProjectImportDependencies} from '../packages/business/src/agent/mio-project-import-dependencies.ts';

const execute = promisify(execFile);
const repo = path.resolve(import.meta.dirname, '..');
type ExportRecord = {id: string; status: string; assetId: string | null; url: string | null; error: unknown};
type RenderEnvelope = {ok: true; data: unknown} | {ok: false; error: {code: string; details: unknown}};

const cases = [
  {route: 'direct sequence insertion', prepared: false, endFrame: 30, issue: null},
  {route: 'library placement with source preparation', prepared: true, endFrame: 30, issue: null},
  {route: 'direct sequence insertion with an invalid export range', prepared: false, endFrame: 61, issue: 'EXPORT_RANGE_BOUNDS'},
] as const;

for (const {route, prepared, endFrame, issue} of cases) {
  test(`first and repeated preflight agree after ${route}`, async t => {
    const root = await mkdtemp(path.join(await realpath(tmpdir()), 'mioon-preflight-cold-'));
    let server: Awaited<ReturnType<typeof startServer>> | undefined;
    t.after(async () => {
      try {await server?.close();}
      finally {await rm(root, {recursive: true, force: true});}
    });
    const file = path.join(root, 'source.mp4');
    const hasPlaceholderOutsideRange = !prepared && !issue;
    const audio = hasPlaceholderOutsideRange
      ? ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2', '-c:a', 'aac']
      : ['-an'];
    await run('ffmpeg', ['-v', 'error', '-nostdin', '-n', '-f', 'lavfi', '-i', 'testsrc2=s=64x64:r=30:d=2',
      ...audio, '-c:v', 'libx264', '-preset', 'ultrafast', '-threads:v', '1', '-pix_fmt', 'yuv420p', file],
    {timeout: 30_000, maxStdoutBytes: 0, maxStderrBytes: 65_536});
    const bytes = await readFile(file);
    let inspect!: InspectProject;
    server = await startServer({dataDir: path.join(root, 'app'), port: 0, comfyModule: 'skip',
      localDraftChannel: 'development', projectFormatForTest: FORMAT5_PROJECT_SCHEMA_VERSION,
      inspectProject: read => {inspect = read;}});
    const {rpc} = createClient({env: {MIOON_BASE_URL: server.url, MIOON_TOKEN: server.token}});
    const {id: projectId} = await rpc<{id: string}>('project.create', {name: 'Cold preflight'});
    const {id: assetId} = await rpc<{id: string}>('asset.import', {projectId, name: 'Source.mp4',
      mimeType: 'video/mp4', dataBase64: bytes.toString('base64')});
    const reference = () => inspect(projectId, db => db.prepare(`SELECT
      json_extract(data, '$.sha256') AS sha256, json_extract(data, '$.referenceRevision') AS revision,
      contentSequence, contentToken FROM project.assets CROSS JOIN project.project_file WHERE id=?`).get(assetId));
    const imported = reference();
    assert.ok(imported);
    assert.equal(imported.sha256, null, 'ordinary MP4 import leaves a sampled reference');
    if (prepared) {
      await rpc('asset.media.prepare', {projectId, purpose: 'timeline',
        assets: [{assetId, referenceRevision: imported.revision}]});
    }
    async function apply(operation: string, intent: Record<string, unknown>) {
      const plan = await rpc<{envelope: SequenceEditEnvelope; planDigest: string}>(operation, {projectId, ...intent});
      const receipt = await rpc<{status: string}>('sequence.action.commit', {
        projectId, envelope: plan.envelope, expectedPlanDigest: plan.planDigest,
      });
      assert.equal(receipt.status, 'applied');
    }
    await apply('sequence.board.edit', {kind: 'board-root-create', name: 'Synthetic sequence', position: {x: 0, y: 0}});
    await apply('sequence.timeline.edit', {kind: 'insert-asset', assetId, trackId: null, startFrame: 0});
    if (hasPlaceholderOutsideRange) {
      await apply('sequence.board.edit', {kind: 'board-shot-append', name: 'Unfinished shot'});
    }
    const {projectFormatVersion, timeline} = await rpc<{projectFormatVersion: number;
      timeline: {id: string; revision: number; clips: {assetId: string}[]}}>('project.get', {projectId});
    assert.equal(projectFormatVersion, FORMAT5_PROJECT_SCHEMA_VERSION);
    assert.deepEqual(timeline.clips.map(clip => clip.assetId), hasPlaceholderOutsideRange ? [assetId, null] : [assetId]);
    const before = reference();
    assert.ok(before);
    if (prepared) assert.match(String(before.sha256), /^[a-f0-9]{64}$/u);
    else assert.equal(before.sha256, null);
    const input = {projectId, expectedRevision: timeline.revision, exportSettings: TIMELINE_EXPORT_DEFAULT_SETTINGS,
      exportRange: {startFrame: 2, endFrame}};
    const preflight = async () => exportPreflightResponseSchema.parse(await rpc('timeline.export.preflight', input));
    const first = await preflight();
    const afterFirst = reference();
    const repeated = await preflight();
    assert.equal(first.status, issue ? 'blocked' : 'ready', JSON.stringify({before, afterFirst, first, repeated}));
    assert.equal(repeated.status, first.status);
    assert.deepEqual(first.issues.map(value => value.code), issue ? [issue] : [], JSON.stringify({before, afterFirst, first, repeated}));
    assert.deepEqual(repeated.issues, first.issues);
    assert.equal(first.timelineId, timeline.id);
    assert.equal(first.timelineRevision, timeline.revision);
    assert.equal(repeated.snapshotHash, first.snapshotHash);
    assert.deepEqual(repeated.summary, first.summary);
    if (issue) assert.equal(first.snapshotHash, null);
    else assert.match(String(first.snapshotHash), /^[a-f0-9]{64}$/u);
    assert.equal(first.checks.checkedAssets, issue ? 0 : 1);
    assert.equal(repeated.checks.checkedAssets, first.checks.checkedAssets);
    assert.ok(afterFirst);
    assert.equal(afterFirst.revision, before.revision);
    if (!issue) {
      assert.match(String(afterFirst.sha256), /^[a-f0-9]{64}$/u);
      if (prepared) assert.deepEqual(afterFirst, before);
      else {
        assert.equal(afterFirst.contentSequence, Number(before.contentSequence) + 1);
        assert.notEqual(afterFirst.contentToken, before.contentToken);
      }
    }
    assert.deepEqual(reference(), afterFirst);

    if (hasPlaceholderOutsideRange) await t.test('desktop delivery accepts the freshly checked range and a new name', async () => {
      assert.ok(server);
      const origin = server.url, token = server.token;
      const root = origin + projectApiPath(projectId, 'local-delivery');
      type Intent = {intentId: string; outcome: {status: string; code?: string}};
      type Envelope = {projectId: string; workspaceScope: string; instanceId: string; intentRevision: number;
        draftRevision: number; draft: {draftId: string; raw: {deliveryName: string}} | null; intent: Intent | null};
      const delivery = async <T>(route: string, method = 'GET', data?: unknown) => {
        const response = await fetch(root + route, {method, headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json'},
          ...(data === undefined ? {} : {body: JSON.stringify(data)}), signal: AbortSignal.timeout(15_000)});
        const reply = await response.json() as {ok: boolean; data: T};
        assert.equal(response.status, 200, JSON.stringify(reply));
        assert.equal(reply.ok, true);
        return reply.data;
      };
      const chosen = {startFrame: 2, endFrame: 30};
      const exportSettings = {...TIMELINE_EXPORT_DEFAULT_SETTINGS, rateControl: {mode: 'bitrate', targetKbps: 2000}};
      const checked = exportPreflightResponseSchema.parse(await rpc('timeline.export.preflight',
        {...input, exportSettings, exportRange: chosen, deliveryName: 'Name at check'}));
      assert.equal(checked.status, 'ready', JSON.stringify(checked));
      assert.ok(checked.snapshotHash);
      const original = await delivery<Envelope>(`?projectId=${projectId}`);
      const binding = {projectId, workspaceScope: original.workspaceScope, instanceId: original.instanceId};
      const draftName = {deliveryName: 'Name after check'};
      const draft = await delivery<Envelope>('/draft', 'PUT', {...binding, expectedDraftRevision: original.draftRevision,
        draftId: randomUUID(), timelineId: timeline.id, baseRevision: timeline.revision, raw: draftName});
      assert.ok(draft.draft);
      const intentId = randomUUID();
      const prepared = await delivery<Envelope>('/prepare', 'POST', {...binding, expectedIntentRevision: draft.intentRevision,
        expectedIntentId: draft.intent?.intentId ?? null, intentId, timelineId: timeline.id, baseRevision: timeline.revision,
        draft: {draftId: draft.draft.draftId, raw: draft.draft.raw, revision: draft.draftRevision},
        input: {...input, ...draftName, exportSettings, exportRange: chosen, purpose: 'export',
          requestId: randomUUID(), preflightSnapshotHash: checked.snapshotHash}});
      const accepted = await delivery<{envelope: Envelope; response: {snapshot: {
        deliveryName: string; exportRange: unknown; timeline: {clips: {assetId: string}[]}}}}>('/execute', 'POST',
        {...binding, intentId, expectedIntentRevision: prepared.intentRevision});
      assert.equal(accepted.envelope.intent?.outcome.status, 'accepted', JSON.stringify(accepted.envelope.intent?.outcome));
      assert.equal(accepted.response.snapshot.deliveryName, draftName.deliveryName);
      assert.deepEqual(accepted.response.snapshot.exportRange, chosen);
      assert.deepEqual(accepted.response.snapshot.timeline.clips.map(clip => clip.assetId), [assetId]);
    });

    async function finishExport(exportId: string): Promise<ExportRecord> {
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        const value = await rpc<ExportRecord>('export.get', {exportId}, {projectId});
        if (value.status === 'succeeded' || value.status === 'failed') return value;
        await pause(25);
      }
      assert.fail('Export did not finish');
    }

    if (hasPlaceholderOutsideRange) await t.test('selection includes trailing black before a detached overlay placeholder', {timeout: 180_000}, async sub => {
      // Retain only [0,30) with content. The removed main clip used to own the
      // overlay, which stays at [60,90) when detached by the sequence action.
      const read = () => rpc<{timeline: {revision: number; durationFrames: number; tracks: {id: string; name: string}[];
        clips: {id: string; startFrame: number; durationFrames: number; sourceState: string; anchor?: unknown}[];
        capabilities: {speed: boolean}}}>('project.get', {projectId});
      const initial = (await read()).timeline;
      for (const clip of [...initial.clips].reverse()) await apply('sequence.action.edit', {kind: 'remove', clipId: clip.id});
      for (const [startFrame, outFrame] of [[0, 30], [30, 60]]) {
        await apply('sequence.timeline.edit', {kind: 'insert-asset', assetId, trackId: null, startFrame,
          assetRange: {inFrame: 0, outFrame}});
      }
      const tail = (await read()).timeline.clips.find(clip => clip.startFrame === 30);
      assert.ok(tail);
      await apply('sequence.timeline.edit', {kind: 'track-add', trackKind: 'video', name: 'Overlay'});
      const track = (await read()).timeline.tracks.find(item => item.name === 'Overlay');
      assert.ok(track);
      await apply('sequence.preview', {requestId: randomUUID(), generateIntent: {side: 'timeline',
        operation: {kind: 'generate-placeholder', placement: {kind: 'track', trackId: track.id, startFrame: 60},
          settings: {requestId: randomUUID(), providerId: 'mock', region: 'local', model: 'mock-motion-v1',
            prompt: 'Synthetic overlay', aspectRatio: '9:16', duration: 1},
          shotId: randomUUID(), clipId: randomUUID(), title: 'Overlay placeholder'}}});
      await apply('sequence.action.edit', {kind: 'remove', clipId: tail.id});
      const saved = (await read()).timeline;
      const {capabilities, ...legacyTimeline} = saved;
      assert.deepEqual(capabilities, {speed: false});
      assert.equal(saved.durationFrames, 90);
      assert.deepEqual(saved.clips.map(clip => [clip.startFrame, clip.durationFrames, clip.sourceState, clip.anchor]),
        [[0, 30, 'ready', undefined], [60, 30, 'placeholder', null]]);

      const request = {...input, expectedRevision: saved.revision, exportRange: {startFrame: 0, endFrame: 45},
        exportSettings: {...input.exportSettings, resolution: 'short_360'}};
      const check = async (startFrame: number, endFrame: number) => exportPreflightResponseSchema.parse(
        await rpc('timeline.export.preflight', {...request, exportRange: {startFrame, endFrame}}));
      assert.deepEqual((await check(0, 91)).issues.map(issue => issue.code), ['EXPORT_RANGE_BOUNDS']);
      assert.deepEqual((await check(90, 91)).issues.map(issue => issue.code), ['EXPORT_RANGE_BOUNDS']);
      assert.equal((await check(0, 61)).status, 'blocked', 'an overlapping overlay placeholder cannot be rendered');
      const checked = await check(0, 45);
      assert.equal(checked.status, 'ready', JSON.stringify(checked));
      assert.equal(checked.summary?.clipCount, 1);
      assert.equal(checked.summary?.durationFrames, 45);
      assert.ok(checked.snapshotHash);
      assert.equal((await check(0, 45)).snapshotHash, checked.snapshotHash);
      const renderInput = {...request, purpose: 'export', requestId: randomUUID(), preflightSnapshotHash: checked.snapshotHash};
      const queued = await rpc<ExportRecord & {snapshot: {timeline: {durationFrames: number;
        clips: {id: string; assetId: string; startFrame: number; durationFrames: number}[]}; assets: {id: string}[]}}>('timeline.render', renderInput);
      assert.equal(queued.snapshot.timeline.durationFrames, 46);
      assert.deepEqual(queued.snapshot.timeline.clips.map(clip => [clip.assetId, clip.startFrame, clip.durationFrames]),
        [[assetId, 0, 30], [assetId, 45, 1]]);
      const [kept, compatibility] = queued.snapshot.timeline.clips;
      assert.equal(kept?.id, saved.clips[0]?.id);
      assert.ok(compatibility);
      assert.match(compatibility.id, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
      assert.ok(!saved.clips.some(clip => clip.id.toLowerCase() === compatibility.id));
      assert.deepEqual(queued.snapshot.assets.map(asset => asset.id), [assetId]);
      const final = await finishExport(queued.id);
      assert.equal(final.status, 'succeeded', JSON.stringify(final.error));
      const storedSnapshot = inspect(projectId, db => db.prepare(
        "SELECT json_extract(data, '$.snapshot') AS snapshot FROM main.exports WHERE id=?").get(queued.id)?.snapshot);
      assert.equal(typeof storedSnapshot, 'string');
      assert.equal(sequenceExportBindingHash(JSON.parse(String(storedSnapshot))), checked.snapshotHash);
      assert.ok(final.assetId);
      const output = inspect(projectId, db => db.prepare(
        "SELECT json_extract(data, '$.reference.path') AS relative FROM project.assets WHERE id=?").get(final.assetId));
      assert.equal(typeof output?.relative, 'string');
      const dir = inspect(projectId, db => path.dirname(String(db.prepare('PRAGMA database_list').all()
        .find(row => row.name === 'project')?.file)));
      const file = path.join(dir, String(output?.relative));
      const outputBytes = await readFile(file);
      const frames = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream=nb_frames', '-of', 'csv=p=0', file],
      {timeout: 15_000, maxStdoutBytes: 1024, maxStderrBytes: 4096});
      assert.equal(Number(frames), 45);
      const black = await execute(mediaExecutable('ffmpeg'),
        ['-v', 'info', '-nostdin', '-i', file, '-vf', 'blackdetect=d=0.4:pix_th=0.1', '-an', '-f', 'null', '-'],
        {env: mediaEnvironment(), timeout: 15_000, maxBuffer: 16_384});
      assert.match(black.stderr, /black_start:1(?:\.0+)? black_end:1\.4[0-9]+/u);
      const silence = await execute(mediaExecutable('ffmpeg'),
        ['-v', 'info', '-nostdin', '-i', file, '-af', 'silencedetect=n=-60dB:d=0.4', '-vn', '-f', 'null', '-'],
        {env: mediaEnvironment(), timeout: 15_000, maxBuffer: 16_384});
      const silenceStart = Number(silence.stderr.match(/silence_start: ([\d.]+)/u)?.[1]);
      assert.ok(silenceStart >= 0.99 && silenceStart <= 1.01, silence.stderr);
      assert.match(silence.stderr, /silence_end: 1\.5[\d]* /u);
      assert.deepEqual((await read()).timeline, saved);

      // Replace the checked bytes at their original locator. Both the accepted
      // response and the terminal row must still be readable by the releases.
      const source = inspect(projectId, db => db.prepare(
        "SELECT json_extract(data, '$.reference.path') AS relative FROM project.assets WHERE id=?").get(assetId));
      assert.equal(typeof source?.relative, 'string');
      const replacement = Buffer.from(bytes);
      replacement[replacement.length - 1] = replacement[replacement.length - 1]! ^ 0xff;
      const changedFile = path.join(root, 'changed-source.mp4');
      await writeFile(changedFile, replacement);
      await rename(changedFile, path.join(dir, String(source?.relative)));
      const failedInput = {...renderInput, requestId: randomUUID()};
      const acceptedFailure = await rpc<ExportRecord>('timeline.render', failedInput);
      const failed = await finishExport(acceptedFailure.id);
      assert.equal(failed.status, 'failed');
      assert.deepEqual(failed.error, {code: 'MANAGED_SOURCE_CHANGED', message: '导出素材文件已更改。请重新链接或重新导入素材，再导出。', retryable: false});
      const {id: unrelatedAsset} = await rpc<{id: string}>('asset.import', {projectId, name: 'Unused.mp4',
        mimeType: 'video/mp4', dataBase64: bytes.toString('base64')});
      assert.notEqual(unrelatedAsset, assetId);

      const projectFile = inspect(projectId, db => String(db.prepare('PRAGMA database_list').all().find(row => row.name === 'project')?.file));
      const locate = () => projectLocation(serverAppDirectories(path.join(root, 'app')), projectId);
      // The generated overlay's shot reaches a separate, pre-existing refusal
      // before Mio gets to the export rows. Scan the exact durable exports
      // and acknowledgements in a second store with only their catalog rows.
      const evidence = inspect(projectId, db => ({
        project: db.prepare('SELECT data FROM project.projects WHERE id=?').get(projectId)!,
        assets: db.prepare('SELECT data FROM project.assets').all(),
        exports: db.prepare('SELECT id,data FROM main.exports WHERE id IN (?,?)').all(final.id, failed.id),
        receipts: db.prepare('SELECT requestId,requestHash,response FROM main.timeline_requests WHERE requestId IN (?,?)')
          .all(renderInput.requestId, failedInput.requestId),
      }));
      const scanRoot = path.join(root, 'scan-fixture');
      await mkdir(scanRoot);
      const scanFile = path.join(scanRoot, 'Scan.mioon');
      const scanOptions = {projectFile: scanFile, locate: () => projectLocation(serverAppDirectories(scanRoot), projectId)};
      createProjectFile(scanFile, {projectId, targetFormat: FORMAT5_PROJECT_SCHEMA_VERSION});
      const scannerFixture = openServerTestStore(scanOptions, scanRoot);
      try {
        scannerFixture.tx(() => {
          scannerFixture.put('projects', JSON.parse(String(evidence.project.data)));
          for (const asset of evidence.assets) scannerFixture.put('assets', JSON.parse(String(asset.data)));
          for (const exported of evidence.exports) scannerFixture.db.prepare('INSERT INTO main.exports(id,projectId,data) VALUES(?,?,?)')
            .run(exported.id!, projectId, exported.data!);
          for (const receipt of evidence.receipts) scannerFixture.db.prepare('INSERT INTO main.timeline_requests(requestId,requestHash,response) VALUES(?,?,?)')
            .run(receipt.requestId!, receipt.requestHash!, receipt.response!);
        });
      } finally {scannerFixture.close();}
      assert.ok(server);
      await server.close();
      server = undefined;
      const verify = async (open: typeof openServerTestStore, assemble: typeof createServices,
        scan: typeof readMioProjectImportDependencies, expectedTimeline: typeof legacyTimeline,
        expectedFailureReplay: ExportRecord) => {
        const store = open({projectFile, locate}, path.join(root, 'app'));
        const rows = () => store.db.prepare('SELECT id,data FROM main.exports ORDER BY id').all();
        const receipts = () => store.db.prepare('SELECT requestId,requestHash,response FROM main.timeline_requests ORDER BY requestId').all();
        const before = {rows: rows(), receipts: receipts()};
        let services: ReturnType<typeof createServices> | undefined;
        try {
          services = assemble(store, new Map());
          const detail = await services.call('project.get', {projectId}) as {timeline: unknown; exports: ExportRecord[]};
          assert.deepEqual(detail.timeline, expectedTimeline);
          for (const expected of [final, failed]) {
            assert.deepEqual(detail.exports.find(exported => exported.id === expected.id), expected);
            assert.deepEqual(await services.call('export.get', {exportId: expected.id}), expected);
          }
          assert.deepEqual(await services.call('timeline.render', renderInput), queued);
          assert.deepEqual(await services.call('timeline.render', failedInput), expectedFailureReplay);
          assert.deepEqual({rows: rows(), receipts: receipts()}, before);
          if (assemble === createServices) await sub.test('live failure is disclosed only for the exact bounded row', async () => {
            const original = before.rows.find(row => row.id === failed.id)?.data;
            const acknowledgement = before.receipts.find(row => row.requestId === failedInput.requestId)?.response;
            assert.equal(typeof original, 'string');
            assert.equal(typeof acknowledgement, 'string');
            const publicAcknowledgement = JSON.stringify(publicValue(JSON.parse(String(acknowledgement))));
            assert.equal(JSON.stringify(acceptedFailure), publicAcknowledgement);
            assert.equal(JSON.stringify(await services!.call('timeline.render', failedInput)), JSON.stringify(failed));
            const terminal = JSON.parse(String(original)) as ExportRecord;
            const update = store.db.prepare('UPDATE main.exports SET data=? WHERE id=?');
            const damaged = [
              {...terminal, requestId: randomUUID()},
              {...terminal, error: {code: 'EXPORT_FAILED', message: 'Other failure'}},
              {...terminal, error: {code: 'MANAGED_SOURCE_CHANGED', message: '界'.repeat(1400)}},
              {...terminal, audioCheck: {padding: '界'.repeat(5500)}},
            ];
            try {
              for (const row of damaged) {
                const bytes = JSON.stringify(row);
                update.run(bytes, failed.id);
                assert.equal(JSON.stringify(await services!.call('timeline.render', failedInput)), publicAcknowledgement);
                assert.equal(rows().find(row => row.id === failed.id)?.data, bytes);
                assert.deepEqual(receipts(), before.receipts);
              }
            } finally {update.run(original!, failed.id);}
            assert.deepEqual({rows: rows(), receipts: receipts()}, before);
          });
        } finally {try {await services?.drain();} finally {store.close();}}
        const scanStore = open(scanOptions, scanRoot);
        try {
          assert.deepEqual(scan(scanStore, unrelatedAsset), {status: 'clear'});
          assert.deepEqual(scan(scanStore, assetId), {status: 'referenced', source: 'main.timeline_requests.response'});
          assert.deepEqual(scan(scanStore, final.assetId!), {status: 'referenced', source: 'main.exports.data'});
        } finally {scanStore.close();}
      };
      for (const tag of ['v0.5.0', 'v0.5.1'] as const) await sub.test(tag, async () => {
        const releaseRoot = path.join(root, tag);
        await mkdir(releaseRoot);
        const prior = prepareDowngradeRelease(releaseRoot, tag);
        const {openServerTestStore: open} = await prior.load('packages/business/src/project-file/test-store.ts') as {openServerTestStore: typeof openServerTestStore};
        const {createServices: assemble} = await prior.load('packages/business/src/services.ts') as {createServices: typeof createServices};
        const {readMioProjectImportDependencies: scan} = await prior.load('packages/business/src/agent/mio-project-import-dependencies.ts') as
          {readMioProjectImportDependencies: typeof readMioProjectImportDependencies};
        // Previous releases return the same stored timeline without the read-only capability.
        await verify(open, assemble, scan, legacyTimeline, acceptedFailure);
      });
      await verify(openServerTestStore, createServices, readMioProjectImportDependencies, saved, failed);
      assert.deepEqual(await readFile(file), outputBytes);
    });

    if (prepared) await t.test('format 5 render replay, revision rejection and worker failure agree across HTTP, CLI, and MCP', {timeout: 90_000}, async () => {
      assert.ok(server);
      assert.ok(first.snapshotHash);
      const {url, token} = server;
      const env = {...mediaEnvironment(), MIOON_BASE_URL: url, MIOON_TOKEN: token};
      const request = {...input, purpose: 'export', requestId: randomUUID(), preflightSnapshotHash: first.snapshotHash,
        deliveryName: 'Renamed after check'};
      const callHttp = async (body: unknown, operation = 'timeline.render') => {
        const response = await fetch(url + projectRpcPath(projectId), {
          method: 'POST', redirect: 'error', headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json'},
          body: JSON.stringify({operation, input: body}), signal: AbortSignal.timeout(15_000),
        });
        return {status: response.status, envelope: await response.json() as RenderEnvelope};
      };
      const callCli = async (body: unknown, command = ['timeline', 'render']) => {
        const runCli = execute(process.execPath, ['apps/cli/src/index.ts', ...command, '--input', JSON.stringify(body)],
          {cwd: repo, env, timeout: 15_000});
        return runCli.then(({stdout}) => ({code: 0, envelope: JSON.parse(stdout) as unknown}), (error: unknown) => {
          if (!(error instanceof Error) || !('code' in error) || typeof error.code !== 'number' ||
            !('stdout' in error) || typeof error.stdout !== 'string' || !error.stdout) throw error;
          return {code: error.code, envelope: JSON.parse(error.stdout) as unknown};
        });
      };
      const client = new Client({name: 'format5-render-preflight-test', version: '1.0.0'});
      const transport = new StdioClientTransport({command: process.execPath, args: ['apps/mcp/src/index.ts'], cwd: repo, env});
      const callMcp = async (body: Record<string, unknown>, name = 'timeline_render') => {
        const result = await client.callTool({name, arguments: body}, undefined, {timeout: 15_000});
        assert.ok(Array.isArray(result.content));
        const block = result.content[0];
        assert.ok(block?.type === 'text');
        assert.deepEqual(JSON.parse(block.text), result.structuredContent);
        return {isError: Boolean(result.isError), envelope: result.structuredContent};
      };
      const exportRows = () => inspect(projectId, db => db.prepare('SELECT id FROM main.exports ORDER BY id').all());
      const receipt = (requestId: string) => inspect(projectId, db => db.prepare('SELECT response FROM main.timeline_requests WHERE requestId=?').get(requestId));
      try {
        await client.connect(transport);
        const accepted = await callHttp(request);
        assert.equal(accepted.status, 200);
        assert.equal(accepted.envelope.ok, true);
        const originalReceipt = receipt(request.requestId);
        assert.ok(originalReceipt);
        assert.deepEqual(await callCli(request), {code: 0, envelope: accepted.envelope});
        assert.deepEqual(await callMcp(request), {isError: false, envelope: accepted.envelope});
        assert.deepEqual(await callHttp(request), accepted);
        assert.deepEqual(receipt(request.requestId), originalReceipt);
        const exportsBeforeRejection = exportRows();
        assert.equal(exportsBeforeRejection.length, 1);
        const wrong = {...request, requestId: randomUUID(), preflightSnapshotHash: '0'.repeat(64)};
        const rejected = await callHttp(wrong);
        assert.equal(rejected.status, 409);
        assert.deepEqual(rejected.envelope.ok ? null : rejected.envelope.error.code, 'PREFLIGHT_STALE');
        assert.deepEqual(rejected.envelope.ok ? null : rejected.envelope.error.details, {
          operation: 'timeline.render', mutationOutcome: 'not_applied', projectId, requestId: wrong.requestId,
        });
        assert.deepEqual(await callCli(wrong), {code: 3, envelope: rejected.envelope});
        assert.deepEqual(await callMcp(wrong), {isError: true, envelope: rejected.envelope});
        assert.equal(receipt(wrong.requestId), undefined);
        assert.deepEqual(exportRows(), exportsBeforeRejection);
        const changedSettings = await callHttp({...wrong, preflightSnapshotHash: request.preflightSnapshotHash,
          exportSettings: {...request.exportSettings, rateControl: {mode: 'bitrate', targetKbps: 2000}}});
        assert.equal(changedSettings.status, 409);
        assert.deepEqual(changedSettings.envelope, rejected.envelope);
        assert.equal(receipt(wrong.requestId), undefined);
        assert.deepEqual(exportRows(), exportsBeforeRejection);
        const stale = {...request, requestId: randomUUID(), expectedRevision: request.expectedRevision + 1};
        const http = await callHttp(stale);
        const cli = await callCli(stale);
        const mcp = await callMcp(stale);
        assert.equal(http.status, 409);
        assert.ok(!http.envelope.ok);
        assert.equal(http.envelope.error.code, 'REVISION_CONFLICT');
        assert.deepEqual(http.envelope.error.details, {expectedRevision: stale.expectedRevision, currentRevision: request.expectedRevision});
        assert.equal(receipt(stale.requestId), undefined);
        assert.deepEqual(exportRows(), exportsBeforeRejection);
        assert.deepEqual({cli, mcp}, {
          cli: {code: 3, envelope: http.envelope},
          mcp: {isError: true, envelope: http.envelope},
        });
        const reissued = await callHttp({...request, requestId: wrong.requestId});
        assert.equal(reissued.status, 200);
        assert.ok(receipt(wrong.requestId), 'a refused snapshot did not consume the request ID');
        inspect(projectId, db => db.prepare(`UPDATE project.assets
          SET data=json_set(data, '$.referenceRevision', json_extract(data, '$.referenceRevision') + 1)
          WHERE id=?`).run(assetId));
        assert.equal((await preflight()).status, 'ready');
        const staleSource = await callHttp({...request, requestId: randomUUID()});
        assert.equal(staleSource.status, 409);
        assert.equal(staleSource.envelope.ok ? null : staleSource.envelope.error.code, 'PREFLIGHT_STALE');
        assert.deepEqual(await callHttp(request), accepted, 'an exact replay keeps its receipt after the source record changes');
        for (const row of exportRows()) await finishExport(String(row.id));

        const floatSettings = {...request.exportSettings, profileId: 'mp4_h264_float_checked_v2'};
        const fresh = exportPreflightResponseSchema.parse(await rpc('timeline.export.preflight',
          {...input, exportSettings: floatSettings}));
        assert.equal(fresh.status, 'ready');
        const retry = {...request, exportSettings: floatSettings, requestId: randomUUID(), preflightSnapshotHash: fresh.snapshotHash};
        const rawSource = () => inspect(projectId, db => db.prepare('SELECT data FROM project.assets WHERE id=?').get(assetId)?.data);
        const savedSource = rawSource();
        assert.equal(typeof savedSource, 'string');
        const directory = inspect(projectId, db => path.dirname(String(db.prepare('PRAGMA database_list').all()
          .find(row => row.name === 'project')?.file)));
        const sourceFile = path.join(directory, JSON.parse(String(savedSource)).reference.path);
        const replacement = path.join(directory, 'replacement.mp4');
        await run('ffmpeg', ['-v', 'error', '-nostdin', '-n', '-f', 'lavfi', '-i', 'color=c=blue:s=64x64:r=30:d=2',
          '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-threads:v', '1', replacement],
        {timeout: 30_000, maxStdoutBytes: 0, maxStderrBytes: 65_536});
        await rename(replacement, sourceFile);
        const assets = () => inspect(projectId, db => db.prepare('SELECT id FROM project.assets ORDER BY id').all());
        const mediaFiles = async () => (await readdir(root, {recursive: true})).filter(name => name.endsWith('.mp4')).sort();
        const beforeAssets = assets(), beforeFiles = await mediaFiles(), beforeExports = exportRows().length;
        assert.equal(rawSource(), savedSource);
        const changed = await callHttp(retry);
        assert.equal(changed.status, 200);
        assert.ok(changed.envelope.ok);
        const queued = changed.envelope.data as ExportRecord;
        assert.equal(queued.status, 'queued');
        const storedReceipt = receipt(retry.requestId);
        const failed = await finishExport(queued.id);
        assert.equal(failed.status, 'failed');
        assert.equal(failed.assetId, null);
        assert.equal(failed.url, null);
        assert.deepEqual(failed.error, {code: 'MANAGED_SOURCE_CHANGED', message: '导出素材文件已更改。请重新链接或重新导入素材，再导出。', retryable: false});
        const args = {projectId, exportId: queued.id};
        for (const [payload, fromHttp, fromCli, fromMcp] of [
          [args, 'export.get', ['export', 'get'], 'export_get'],
          [retry, 'timeline.render', ['timeline', 'render'], 'timeline_render'],
        ] as const) {
          const result = await callHttp(fromHttp === 'export.get' ? {exportId: queued.id} : payload, fromHttp);
          assert.equal(result.status, 200);
          assert.ok(result.envelope.ok);
          const record = result.envelope.data as ExportRecord;
          assert.equal(record.id, failed.id);
          assert.deepEqual(record, failed);
          assert.deepEqual(await callCli(payload, [...fromCli]), {code: 0, envelope: result.envelope});
          assert.deepEqual(await callMcp(payload, fromMcp), {isError: false, envelope: result.envelope});
        }
        assert.deepEqual(receipt(retry.requestId), storedReceipt, 'replay leaves the admitted response immutable');
        assert.equal(exportRows().length, beforeExports + 1);
        assert.equal(rawSource(), savedSource);
        assert.deepEqual(assets(), beforeAssets);
        assert.deepEqual(await mediaFiles(), beforeFiles);
      } finally {
        await client.close();
      }
    });
  });
}
