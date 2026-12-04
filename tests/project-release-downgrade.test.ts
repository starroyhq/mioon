import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {execFileSync, spawnSync} from 'node:child_process';
import {existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {startServer, type ServerOptions} from './helpers/test-server.ts';
import {testEnv} from './helpers/test-env.ts';
import {format5RenderLimitRoundTrip, hostRecordRoundTrip, processingRecordDowngrade, rangeRecordRoundTrip} from './helpers/release-downgrade-host.ts';
import {prepareDowngradeRelease, previousStableReleaseTag} from './helpers/release-downgrade-fixture.ts';
import {failProjectMountRead, projectWriteVolumeFixture} from './helpers/project-volume-fixture.ts';
import {nativeAppleDoubleFixture, rewriteAppleDoubleFixture} from './helpers/apple-double-fixture.ts';
import {projectOutputCompanionSchema} from '../packages/contracts/src/project-output-publication.ts';
import {png, pngChunk} from './helpers/timeline-image-fixtures.ts';
import {mp4HeaderFixture} from './helpers/media-reference-fixtures.ts';
import {createProjectFile, FORMAT5_PROJECT_SCHEMA_VERSION, openProjectStore} from '../packages/business/src/project-file/index.ts';
import {mediaMtimeMs} from '../packages/business/src/media-reference/fingerprint.ts';
import type {ProjectCopyInput, ProjectCopyResponse, ProjectCopyToInput, ProjectTemplateInput, projectCopySourceSchema} from '../packages/contracts/src/project-copies.ts';
import type {ProjectTemplateCatalogEntry} from '../apps/server/src/project-host/templates.ts';
import {ensureProjectRow} from '../apps/server/src/project-host/project-initialization.ts';
import {projectLocation, serverAppDirectories} from '../apps/server/src/project-host/directories.ts';
import * as currentPublications from '../packages/business/src/project-output-publication.ts';
import type {ProjectOutputInput, ProjectOutputOwner, PublishedProjectOutput} from '../packages/business/src/project-output-publication.ts';
import {registerProjectMediaStore} from '../packages/business/src/project-media-storage.ts';
import {createOutputArtifactStage, writeOutputArtifact} from '../packages/business/src/output-artifact-storage.ts';
import type {OutputArtifact} from '../packages/contracts/src/output-artifact.ts';

type Release = ReturnType<typeof prepareDowngradeRelease>;
type ProjectCopySource = ReturnType<typeof projectCopySourceSchema.parse>;
type Start = typeof startServer;
type Server = Awaited<ReturnType<Start>>;
type Schema = {parse(value: unknown): unknown};
type Volume = 'APFS' | 'unidentified APFS' | 'exFAT' | 'FAT32' | 'Linux';
type Family = 'duplicate' | 'copyTo' | 'instantiateTemplate';
const operations = {
  duplicate: 'project.duplicate', copyTo: 'project.copy-to', instantiateTemplate: 'project.template.instantiate',
} as const;
const phases = ['prepared', 'captured', 'ready', 'records-prepared', 'records-published', 'project-published', 'registered', 'completed'] as const;
const bytes = png({extra: [pngChunk('tEXt', Buffer.alloc(80_000, 0x61))]});
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');

function templateFixture(root: string): ProjectTemplateCatalogEntry {
  const directory = path.join(root, 'catalog');
  mkdirSync(path.join(directory, 'media'), {recursive: true});
  const project = path.join(directory, 'template.mioon'), media = path.join(directory, 'media', 'scene.png');
  const projectId = createProjectFile(project, {targetFormat: FORMAT5_PROJECT_SCHEMA_VERSION});
  writeFileSync(media, bytes);
  const store = openProjectStore({projectFile: project, locate: () => ({
    localDir: path.join(root, 'source-local'), cacheDir: path.join(root, 'source-cache'), tempDir: path.join(root, 'source-temp'),
  })});
  try {
    ensureProjectRow(store, {name: 'Fixture source', description: ''});
    store.put('assets', {id: randomUUID(), projectId, name: 'Example.png', mimeType: 'image/png',
      sizeBytes: bytes.length, sha256: digest(bytes), referenceRevision: 1, reference: {pathForm: 'relative', path: 'media/scene.png',
        volume: null, sizeBytes: bytes.length, mtimeMs: mediaMtimeMs(lstatSync(media, {bigint: true})),
        sampledSha256: digest(bytes), fullSha256: digest(bytes)}});
  } finally {store.close();}
  const projectBytes = readFileSync(project);
  return {directory, manifest: {templateId: 'downgrade-example', version: 1,
    projectFile: {path: 'template.mioon', sizeBytes: projectBytes.length, sha256: digest(projectBytes)},
    assets: [{path: 'media/scene.png', sizeBytes: bytes.length, sha256: digest(bytes)}]}};
}

type CopyRequest = {family: 'duplicate'; input: ProjectCopyInput}
  | {family: 'copyTo'; input: ProjectCopyToInput}
  | {family: 'instantiateTemplate'; input: ProjectTemplateInput};
type DiskIdentity = {dev: string; ino: string};
type CopyCase = CopyRequest & {
  boundary: string;
  requestId: string;
  projectId: string;
  contentToken: string;
  projectFile: string;
  occupant?: {file: string; device: bigint; inode: bigint; birthtime: bigint};
  legacySignedFile?: {file: string; dev: bigint; ino: bigint; birthtimeNs: bigint; bytes: Buffer; directoryMismatch: boolean};
  movedLegacyExample?: {stageDirectory: string; files: string[]; snapshot: ReturnType<typeof snapshotExample>};
};

const priorInterrupted = {code: 'PROJECT_COPY_INTERRUPTED'};
const earlyCopy = (boundary: string) => ['prepared', 'captured', 'copy-build-chunk'].includes(boundary);
const mayEndInterrupted = (item: CopyCase) => earlyCopy(item.boundary) || item.family === 'instantiateTemplate'
  && ['ready', 'records-prepared', 'records-published', 'directory-placeholder'].includes(item.boundary);
const foreignContents = 'not created by the publisher';
type LegacyFailure = 'fileIdentity.ino' | 'project.fileIdentity.ino' | 'placeholderIdentity.ino'
  | 'template/target-changed' | 'copy-target/identity' | 'final-hash/identity';

function legacyFailure(error: unknown): LegacyFailure | undefined {
  const rejected = error as {name?: string; code?: string; details?: {point?: string; field?: string; reason?: string; path?: string};
    issues?: {code: string; validation?: string; path: string[]}[]};
  const issue = rejected.issues?.[0];
  if (rejected.name === 'ZodError' && rejected.issues?.length === 1 && issue?.code === 'invalid_string' && issue.validation === 'regex') {
    const field = issue.path.join('.');
    if (field === 'fileIdentity.ino' || field === 'project.fileIdentity.ino' || field === 'placeholderIdentity.ino') return field;
  }
  if (rejected.code === 'INVALID_MEDIA' && rejected.details?.field === 'identity') {
    if (rejected.details.point === 'copy-target') return 'copy-target/identity';
    if (rejected.details.point === 'final-hash') return 'final-hash/identity';
  }
  if (rejected.code === 'PROJECT_TEMPLATE_INVALID' && rejected.details?.reason === 'target-changed'
    && rejected.details.path === 'media/scene.png') return 'template/target-changed';
}

function signedStat(file: string, recorded: DiskIdentity | null | undefined) {
  const info = lstatSync(file, {bigint: true, throwIfNoEntry: false});
  return info && recorded && info.ino < 0n && recorded.dev === String(info.dev)
    && recorded.ino === String(BigInt.asUintN(64, info.ino)) ? info : undefined;
}

function snapshotExample(files: readonly string[]) {
  return files.map(file => {
    const stat = lstatSync(file, {bigint: true});
    const {dev, ino, birthtimeNs, mode, size} = stat;
    // Refuse a replacement link even when its referent has the same bytes.
    assert.ok(stat.isDirectory() || stat.isFile());
    return {dev, ino, birthtimeNs, mode, size, content: stat.isDirectory() ? readdirSync(file).sort() : readFileSync(file)};
  });
}

function usesLegacyFat(release: Release, volume: Volume): boolean {
  return release.tag === 'v0.5.0' && (volume === 'exFAT' || volume === 'FAT32');
}

function invokeCopy(server: Server, request: CopyRequest): Promise<ProjectCopyResponse> {
  switch (request.family) {
    case 'duplicate': return server.projectEntries.duplicate!(request.input);
    case 'copyTo': return server.projectEntries.copyTo!(request.input);
    case 'instantiateTemplate': return server.projectEntries.instantiateTemplate!(request.input);
  }
}

async function copyCase(server: Server, dataDir: string, root: string, volume: Volume, releaseTag: string, source: {projectId: string},
  copySource: ProjectCopySource, oldSchemas: {duplicate: Schema; action: Schema}, arm: (requestId: string, point: string) => void): Promise<CopyCase[]> {
  const cases: CopyCase[] = [];
  const families: readonly Family[] = ['duplicate', 'copyTo', 'instantiateTemplate'];
  for (const family of families) {
    const stops: {boundary: string; leaveOccupant?: true}[] = phases.map(boundary => ({boundary}));
    if (family === 'instantiateTemplate') {
      stops.push({boundary: 'directory-placeholder'});
      if (releaseTag === 'v0.5.0') stops.push({boundary: 'ready', leaveOccupant: true});
    } else if (volume === 'unidentified APFS' || volume === 'exFAT' || volume === 'FAT32') stops.push({boundary: 'copy-build-chunk'});
    for (const {boundary, leaveOccupant} of stops) {
      // Each operation has an independent destination on the tested volume.
      const targets = path.join(root, family + '-' + boundary + (leaveOccupant ? '-foreign' : ''));
      mkdirSync(targets);
      const requestId = randomUUID(), projectFile = family === 'instantiateTemplate'
        ? path.join(targets, 'Example', 'Example.mioon') : path.join(targets, 'Copy.mioon');
      let request: CopyRequest;
      if (family === 'instantiateTemplate') request = {family, input: {templateId: 'downgrade-example', templateVersion: 1, name: 'Example', parentDir: targets, requestId}};
      else if (family === 'copyTo') request = {family, input: {...copySource, projectFile, requestId}};
      else request = {family, input: {projectId: source.projectId, projectFile, requestId}};

      const invoke = () => invokeCopy(server, request);
      if (boundary === 'completed') await invoke();
      else {
        arm(requestId, boundary);
        await assert.rejects(invoke(), /Synthetic release interruption/u);
      }
      const group = family === 'duplicate' ? 'project-copies' : 'project-copy-actions';
      const record = path.join(dataDir, group, operations[family] + '-' + requestId + '.json');
      const saved = readFileSync(record), raw = JSON.parse(saved.toString('utf8')) as
        {projectId: string; contentToken: string; phase: string; targetDirectory?: string | null; stageDirectory: string | null;
          stageIdentity: DiskIdentity | null; stageDirectoryIdentity: DiskIdentity | null};
      const schema = family === 'duplicate' ? oldSchemas.duplicate : oldSchemas.action;
      assert.deepEqual(saved, Buffer.from(JSON.stringify(archivedRecord(schema, raw, family + ' copy intent ' + boundary))), family + ' ' + boundary);
      const item: CopyCase = {...request, boundary, requestId, projectId: raw.projectId, contentToken: raw.contentToken, projectFile};
      if (volume === 'exFAT' && releaseTag === 'v0.5.0') {
        const candidate = existsSync(projectFile) ? projectFile : raw.stageDirectory && path.join(raw.stageDirectory, 'project.mioon');
        const info = candidate ? signedStat(candidate, raw.stageIdentity) : undefined;
        if (candidate && info) {
          const {dev, ino, birthtimeNs} = info;
          item.legacySignedFile = {file: candidate, dev, ino, birthtimeNs, bytes: readFileSync(candidate),
            directoryMismatch: !!raw.stageDirectory && !!signedStat(raw.stageDirectory, raw.stageDirectoryIdentity)};
        }
        if (family === 'instantiateTemplate' && boundary === 'project-published' && raw.phase === 'project-published'
          && candidate === projectFile && info?.isFile() && raw.stageDirectory && raw.targetDirectory === path.dirname(projectFile)
          && raw.stageDirectoryIdentity && !lstatSync(raw.stageDirectory, {throwIfNoEntry: false})) {
          const directory = lstatSync(raw.targetDirectory, {bigint: true});
          if (directory.isDirectory() && String(directory.dev) === raw.stageDirectoryIdentity.dev
            && String(BigInt.asUintN(64, directory.ino)) === raw.stageDirectoryIdentity.ino) {
            const {localDir} = projectLocation(serverAppDirectories(dataDir), item.projectId);
            const media = path.join(raw.targetDirectory, 'media');
            const files = [raw.targetDirectory, projectFile, media, path.join(media, 'scene.png'), localDir, path.join(localDir, 'history.db')];
            item.movedLegacyExample = {stageDirectory: raw.stageDirectory, files, snapshot: snapshotExample(files)};
          }
        }
      }
      if (leaveOccupant) {
        assert.equal(raw.phase, 'captured');
        assert.equal(raw.stageDirectory, null);
        const [stage, ...siblings] = readdirSync(targets).filter(name => name.startsWith('.project-copy-'));
        assert.ok(stage);
        assert.deepEqual(siblings, []);
        const file = path.join(targets, stage, 'foreign.txt');
        writeFileSync(file, foreignContents, {flag: 'wx'});
        const {dev: device, ino: inode, birthtimeNs: birthtime} = lstatSync(file, {bigint: true});
        item.occupant = {file, device, inode, birthtime};
      }
      cases.push(item);
    }
  }
  return cases;
}

async function replayCopies(t: TestContext, server: Server, cases: readonly CopyCase[], priorFailures?: ReadonlyMap<Family, LegacyFailure>): Promise<Map<string, ProjectCopyResponse>> {
  const completed = new Map<string, ProjectCopyResponse>();
  for (const item of cases) {
    const invoke = () => invokeCopy(server, item);
    try {
      const response = await invoke();
      assert.equal(item.occupant, undefined, 'must not publish a ready template with a foreign leaf');
      assert.equal(response.project.projectId, item.projectId);
      assert.equal(response.contentToken, item.contentToken);
      assert.deepEqual(await invoke(), response, 'exact request replay');
      if (item.family === 'instantiateTemplate') {
        assert.deepEqual(readFileSync(path.join(path.dirname(item.projectFile), 'media', 'scene.png')), bytes);
      }
      completed.set(item.requestId, response);
    } catch (error) {
      const rejected = legacyFailure(error);
      const safeFatRefusal = rejected === 'placeholderIdentity.ino' && priorFailures?.get(item.family) === rejected
        && ['ready', 'records-prepared', 'records-published'].includes(item.boundary);
      const interrupted = mayEndInterrupted(item) && (error as {code?: string}).code === priorInterrupted.code;
      const signed = item.legacySignedFile;
      // A signed legacy stat cannot match the unsigned spelling of the same
      // inode in the new receipt. The pure old writer must also refuse it.
      const signature = error as {code?: string; message?: string};
      const baseline = priorFailures?.get(item.family);
      const moved = item.movedLegacyExample;
      if (moved && baseline === 'project.fileIdentity.ino' && signature.code === 'PROJECT_COPY_TARGET_CHANGED'
        && signature.message === '项目复制暂存目录已改变。') {
        // v0.5.0 compares the signed inode, misses the already moved example,
        // and looks for the stage at its old path.
        assert.equal(lstatSync(moved.stageDirectory, {throwIfNoEntry: false}), undefined);
        assert.deepEqual(snapshotExample(moved.files), moved.snapshot);
        t.diagnostic('Downgraded v0.5.0 declines the moved exFAT example without modifying it');
      } else if (signed && (baseline === 'project.fileIdentity.ino' || baseline === 'template/target-changed') &&
          signature.code === 'PROJECT_COPY_TARGET_CHANGED' && [
            '准备好的项目文件已被替换。',
            '已复制的项目被移动、替换或移除，未重新创建。',
            '已复制项目的位置或身份已改变，未重新创建。',
            ...(signed.directoryMismatch ? ['复制的暂存目录身份已改变。', '项目复制暂存目录已改变。'] : []),
          ].includes(signature.message ?? '')) {
        const current = lstatSync(signed.file, {bigint: true});
        assert.deepEqual([current.dev, current.ino, current.birthtimeNs], [signed.dev, signed.ino, signed.birthtimeNs]);
        assert.deepEqual(readFileSync(signed.file), signed.bytes);
        if (signed.file !== item.projectFile) assert.equal(existsSync(item.projectFile), false);
      } else if ((!safeFatRefusal && !interrupted) || existsSync(item.projectFile)) throw error;
      if (priorFailures && !['registered', 'completed'].includes(item.boundary)) {
        await assert.rejects(server.projectEntries.acquire({projectId: item.projectId, windowId: randomUUID()}), {code: 'PROJECT_NOT_FOUND'});
      }
    }
    if (item.occupant) {
      const {file, device, inode, birthtime} = item.occupant, found = lstatSync(file, {bigint: true});
      assert.equal(found.dev, device);
      assert.equal(found.ino, inode);
      assert.equal(found.birthtimeNs, birthtime);
      assert.equal(readFileSync(file, 'utf8'), foreignContents);
      assert.equal(existsSync(path.join(path.dirname(item.projectFile), 'foreign.txt')), false);
    }
  }
  return completed;
}

async function verifyHost(server: Server, projectId: string, token: string): Promise<void> {
  const response = await fetch(server.url + '/api/rpc', {method: 'POST',
    headers: {authorization: 'Bearer ' + token, 'content-type': 'application/json'},
    body: JSON.stringify({operation: 'project.list', input: {}})});
  assert.equal(response.status, 200);
  assert.equal((await response.json() as {ok: boolean}).ok, true);
  const windowId = randomUUID();
  try {assert.equal((await server.projectEntries.acquire({projectId, windowId})).project.projectId, projectId);}
  finally {server.projectEntries.release({windowId});}
}

async function pureLegacyCopyBaseline(t: TestContext, startOlder: Start, options: ServerOptions, base: string, targets: string) {
  const failures = new Map<Family, LegacyFailure>(), projectsDir = path.join(base, 'legacy-projects');
  mkdirSync(projectsDir);
  const server = await startOlder({...options, projectsDir, dataDir: path.join(base, 'legacy-app')});
  let openFailure: LegacyFailure | undefined;
  try {
    const health = await server.projectEntries.create({projectFile: path.join(projectsDir, 'Independent.mioon'), name: 'Independent'});
    await verifyHost(server, health.projectId, options.token!);
    const source = await server.projectEntries.create({projectFile: path.join(projectsDir, 'Source.mioon'), name: 'Legacy source'});
    const {source: observed} = await server.projectEntries.observeSource!({projectFile: source.projectFile});
    assert.ok(observed);
    const file = path.join(targets, 'LegacyOpen.mioon');
    try {
      const created = await server.projectEntries.create({projectFile: file, name: 'Legacy FAT'});
      await verifyHost(server, created.projectId, options.token!);
    } catch (error) {
      if (legacyFailure(error) !== 'fileIdentity.ino') throw error;
      openFailure = 'fileIdentity.ino';
      t.diagnostic('Pure v0.5.0 FAT project registry rejects fileIdentity.ino');
    }
    for (const family of ['duplicate', 'copyTo', 'instantiateTemplate'] as const) {
      const requestId = randomUUID();
      const name = 'Legacy-' + family;
      const projectFile = family === 'instantiateTemplate' ? path.join(targets, name, name + '.mioon') : path.join(targets, name + '.mioon');
      const request: CopyRequest = family === 'duplicate' ? {family, input: {projectId: source.projectId, projectFile, requestId}}
        : family === 'copyTo' ? {family, input: {...observed, projectFile, requestId}}
        : {family, input: {templateId: 'downgrade-example', templateVersion: 1, name, parentDir: targets, requestId}};
      try {await invokeCopy(server, request);}
      catch (error) {
        const failure = legacyFailure(error);
        if (failure !== 'placeholderIdentity.ino' && failure !== 'project.fileIdentity.ino'
          && (family !== 'instantiateTemplate' || failure !== 'template/target-changed')) throw error;
        assert.equal(existsSync(projectFile), false);
        failures.set(family, failure);
        t.diagnostic('Pure v0.5.0 ' + family + ' rejects ' + failure);
      }
    }
    await verifyHost(server, health.projectId, options.token!);
  } finally {await server.close();}
  return {openFailure, failures};
}

async function copyRoundTrip(t: TestContext, release: Release, base: string, targets: string, volume: Volume): Promise<void> {
  const loadServer = await release.load('apps/server/src/index.ts') as {startServer: Start};
  const {projectCopyIntentSchema: duplicate} = await release.load('packages/contracts/src/project-copy-records.ts') as {projectCopyIntentSchema: Schema};
  const {projectCopyActionIntentSchema: action} = await release.load('packages/contracts/src/project-copy-action-records.ts') as {projectCopyActionIntentSchema: Schema};
  const token = randomUUID(), options: ServerOptions = {dataDir: path.join(base, 'app'), projectsDir: targets, token, port: 0,
    localDraftChannel: 'development', projectFormatForTest: FORMAT5_PROJECT_SCHEMA_VERSION, comfyModule: 'skip', projectTemplates: [templateFixture(base)]};
  const baseline = usesLegacyFat(release, volume) ? await pureLegacyCopyBaseline(t, loadServer.startServer, options, base, targets) : undefined;
  const fault = new Map<string, string>();
  const stop = (point: string, input: {requestId: string}) => {
    if (fault.get(input.requestId) === point) throw Error('Synthetic release interruption ' + point);
  };
  const probe = volume === 'unidentified APFS' ? failProjectMountRead(t) : undefined;
  let current = await startServer({...options, projectCopyBoundaryForTest: stop, projectCopyActionBoundaryForTest: stop});
  const source = await current.projectEntries.create({projectFile: path.join(targets, 'Existing.mioon'), name: 'Existing'});
  const independent = await current.projectEntries.create({projectFile: path.join(base, 'Other.mioon'), name: 'Other project'});
  let cases: CopyCase[];
  try {
    const {source: observed} = await current.projectEntries.observeSource!({projectFile: source.projectFile});
    assert.ok(observed);
    cases = await copyCase(current, options.dataDir!, targets, volume, release.tag, source, observed, {duplicate, action}, (id, point) => {fault.set(id, point);});
  } finally {await current.close();}
  const original = readFileSync(source.projectFile);
  const prior = await loadServer.startServer(options);
  let replayed: Map<string, ProjectCopyResponse>;
  try {
    await verifyHost(prior, independent.projectId, token);
    try {await verifyHost(prior, source.projectId, token);}
    catch (error) {
      if (baseline?.openFailure !== 'fileIdentity.ino' || legacyFailure(error) !== baseline.openFailure) throw error;
      t.diagnostic('Downgraded v0.5.0 reproduces its FAT registry failure and still serves the independent project');
    }
    replayed = await replayCopies(t, prior, cases, baseline?.failures);
    await verifyHost(prior, independent.projectId, token);
  } finally {await prior.close();}
  current = await startServer(options);
  try {
    await verifyHost(current, source.projectId, token);
    const resumed = await replayCopies(t, current, cases);
    for (const item of cases) if (!mayEndInterrupted(item)) assert.ok(resumed.has(item.requestId));
    for (const [id, result] of replayed) assert.deepEqual(resumed.get(id), result);
    if (probe) assert.ok(probe.calls > 0);
  } finally {await current.close();}
  assert.deepEqual(readFileSync(source.projectFile), original);
  if (process.platform === 'darwin') await verifyCrashedTemplate(release, options, base, targets, action);
  if (release.tag === 'v0.5.0') await verifyMovedTemplate(release, options, base, targets, action);
}

async function verifyCrashedTemplate(release: Release, options: ServerOptions, base: string, targets: string, schema: Schema): Promise<void> {
  const parentDir = path.join(targets, 'template-crash');
  mkdirSync(parentDir);
  const dataDir = path.join(base, 'crash-app');
  const isolated = {...options, dataDir};
  const input = {templateId: 'downgrade-example', templateVersion: 1, name: 'Interrupted',
    parentDir, requestId: randomUUID()};
  const child = [
    'import {startServer} from ' + JSON.stringify(new URL('./helpers/test-server.ts', import.meta.url).href),
    'import {interruptTemplateWrite} from ' + JSON.stringify(new URL('./helpers/template-write-fault.ts', import.meta.url).href),
    'const server = await startServer(' + JSON.stringify(isolated) + ')',
    'interruptTemplateWrite(' + JSON.stringify(parentDir) + ', () => process.kill(process.pid, "SIGKILL"))',
    'try { await server.projectEntries.instantiateTemplate(' + JSON.stringify(input) + ') } finally { await server.close() }',
  ].join('\n');
  const stopped = spawnSync(process.execPath, ['--input-type=module', '--eval', child],
    {env: testEnv(), encoding: 'utf8', timeout: 90_000});
  assert.equal(stopped.error, undefined);
  assert.equal(stopped.signal, 'SIGKILL', stopped.stderr);
  const [stage, ...siblings] = readdirSync(parentDir).filter(name => name.startsWith('.project-copy-'));
  assert.ok(stage);
  assert.deepEqual(siblings, []);
  const partial = path.join(parentDir, stage, 'media', 'scene.png'), payload = readFileSync(partial);
  assert.ok(payload.length > 0 && payload.length < bytes.length);
  const foreign = path.join(parentDir, stage, 'foreign.txt');
  writeFileSync(foreign, 'not created by the publisher', {flag: 'wx'});
  const file = path.join(dataDir, 'project-copy-actions', 'project.template.instantiate-' + input.requestId + '.json');
  const raw = readFileSync(file), parsed = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
  assert.deepEqual(raw, Buffer.from(JSON.stringify(schema.parse(parsed))));
  assert.equal(parsed.phase, 'captured');
  assert.equal(parsed.stageDirectory, null);
  assert.equal(parsed.stageDirectoryIdentity, null);
  const {startServer: startOlder} = await release.load('apps/server/src/index.ts') as {startServer: Start};
  let completed: ProjectCopyResponse | undefined;
  for (const launch of [startOlder, startServer]) {
    const server = await launch(isolated);
    try {
      try {
        const result = await server.projectEntries.instantiateTemplate!(input);
        assert.equal(result.project.projectId, parsed.projectId);
        assert.equal(result.contentToken, parsed.contentToken);
        assert.deepEqual(readFileSync(path.join(parentDir, input.name, 'media', 'scene.png')), bytes);
        if (completed) assert.deepEqual(result, completed);
        completed = result;
      } catch (error) {
        assert.equal((error as {code?: string}).code, priorInterrupted.code);
        assert.equal(completed, undefined);
        assert.equal(existsSync(path.join(parentDir, input.name)), false);
        assert.deepEqual(readFileSync(partial), payload);
      }
    }
    finally {await server.close();}
    assert.equal(readFileSync(foreign, 'utf8'), 'not created by the publisher');
  }
}

async function verifyMovedTemplate(release: Release, options: ServerOptions, base: string, targets: string, schema: Schema): Promise<void> {
  const parentDir = path.join(targets, 'template-moved'), dataDir = path.join(base, 'moved-app');
  mkdirSync(parentDir);
  const isolated = {...options, dataDir};
  const input = {templateId: 'downgrade-example', templateVersion: 1, name: 'Moved example', parentDir, requestId: randomUUID()};
  const target = path.join(parentDir, input.name);
  const child = [
    'import {startServer} from ' + JSON.stringify(new URL('./helpers/test-server.ts', import.meta.url).href),
    'import fs from "node:fs"; import path from "node:path"; import {syncBuiltinESMExports} from "node:module";',
    'const server = await startServer(' + JSON.stringify(isolated) + ')',
    'const rename = fs.renameSync; const target = ' + JSON.stringify(target),
    'fs.renameSync = (from, to) => { rename(from, to); if (to === target && path.basename(from).startsWith(".project-copy-")) process.kill(process.pid, "SIGKILL"); };',
    'syncBuiltinESMExports();',
    'try { await server.projectEntries.instantiateTemplate(' + JSON.stringify(input) + ') } finally { await server.close() }',
  ].join('\n');
  const stopped = spawnSync(process.execPath, ['--input-type=module', '--eval', child], {env: testEnv(), encoding: 'utf8', timeout: 90000});
  assert.equal(stopped.error, undefined);
  assert.equal(stopped.signal, 'SIGKILL', stopped.stderr);
  const record = path.join(dataDir, 'project-copy-actions', 'project.template.instantiate-' + input.requestId + '.json');
  const raw = readFileSync(record), intent = JSON.parse(raw.toString('utf8'));
  assert.deepEqual(raw, Buffer.from(JSON.stringify(schema.parse(intent))));
  assert.equal(intent.phase, 'captured');
  assert.equal(intent.stageDirectory, null);
  const {localDir} = projectLocation(serverAppDirectories(dataDir), intent.projectId);
  const project = path.join(target, input.name + '.mioon'), asset = path.join(target, 'media', 'scene.png'), history = path.join(localDir, 'history.db');
  const preserved = [project, asset, history].map(file => ({file, bytes: readFileSync(file), identity: lstatSync(file, {bigint: true})}));
  assert.deepEqual(preserved[1]!.bytes, bytes);
  const {startServer: startOlder} = await release.load('apps/server/src/index.ts') as {startServer: Start};
  for (const launch of [startOlder, startServer]) {
    const server = await launch(isolated);
    try {
      await assert.rejects(server.projectEntries.instantiateTemplate!(input), priorInterrupted);
      await assert.rejects(server.projectEntries.acquire({projectId: intent.projectId, windowId: randomUUID()}), {code: 'PROJECT_NOT_FOUND'});
    } finally {await server.close();}
    for (const {file, bytes: original, identity} of preserved) {
      const actual = lstatSync(file, {bigint: true});
      assert.deepEqual([actual.dev, actual.ino, actual.birthtimeNs], [identity.dev, identity.ino, identity.birthtimeNs]);
      assert.deepEqual(readFileSync(file), original);
    }
  }
}

type PublicationApi = Pick<typeof currentPublications, 'publishProjectOutput' | 'readPublishedProjectOutput' |
  'assertPublishedProjectOutput' | 'markProjectOutputRegistered' | 'setProjectOutputPublicationTestHooks' | 'registerVerifiedProjectOutputs'>;
type MediaCase = {input: ProjectOutputInput; bytes: Buffer; state: 'intent' | 'copying' | 'prepared' | 'registered'; artifact?: OutputArtifact; priorPath?: string};
const outputKinds: readonly {kind: ProjectOutputOwner['kind']; target: ProjectOutputInput['targetKind']; mime: 'video/mp4' | 'image/png'}[] = [
  {kind: 'generation', target: 'generated', mime: 'video/mp4'},
  {kind: 'image', target: 'generated', mime: 'image/png'},
  {kind: 'import', target: 'assets', mime: 'image/png'},
  {kind: 'export', target: 'exports', mime: 'video/mp4'},
  {kind: 'previs', target: 'generated', mime: 'image/png'},
];

async function publicationRoundTrip(t: TestContext, release: Release, base: string, projectDirectory: string, volume: Volume): Promise<void> {
  const prior = await release.load('packages/business/src/project-output-publication.ts') as PublicationApi;
  const {openProjectStore: openOldProject} = await release.load('packages/business/src/project-file/index.ts') as {openProjectStore: typeof openProjectStore};
  const {registerProjectMediaStore: registerOldStore} = await release.load('packages/business/src/project-media-storage.ts') as
    {registerProjectMediaStore: typeof registerProjectMediaStore};
  const {projectOutputPublicationReceiptSchema: receiptSchema, projectOutputPublicationIndexSchema: indexSchema} =
    await release.load('packages/contracts/src/project-output-publication.ts') as
      {projectOutputPublicationReceiptSchema: Schema; projectOutputPublicationIndexSchema: Schema};
  const {outputArtifactSchema} = await release.load('packages/contracts/src/output-artifact.ts') as {outputArtifactSchema: Schema};
  const {readOutputArtifact: readPriorArtifact} = await release.load('packages/business/src/output-artifact-storage.ts') as
    {readOutputArtifact: typeof import('../packages/business/src/output-artifact-storage.ts').readOutputArtifact};
  const oldKernel = await release.load('packages/business/src/project-file/index.ts') as
    {createProjectFile: typeof createProjectFile};
  mkdirSync(projectDirectory);
  const projectFile = path.join(projectDirectory, 'Media.mioon');
  const projectId = createProjectFile(projectFile, {targetFormat: FORMAT5_PROJECT_SCHEMA_VERSION});
  const locate = () => ({
    localDir: path.join(base, 'media-local'), cacheDir: path.join(base, 'media-cache'), tempDir: path.join(base, 'media-temp'),
  });
  const open = {projectFile, locate};
  const ledger = path.join(locate().tempDir, 'publications');
  const cases: MediaCase[] = [];
  const first = openProjectStore(open), releaseFirst = registerProjectMediaStore(first);
  try {
    ensureProjectRow(first, {name: 'Media fixture', description: ''});
    const stages = path.join(first.tempDir, 'verified-artifacts');
    mkdirSync(stages, {mode: 0o700});
    const mp4 = Buffer.concat([mp4HeaderFixture('Synthetic video'), Buffer.alloc(81_920, 0x23)]);
    for (const {kind, target, mime} of outputKinds) {
      const payload = mime === 'video/mp4' ? mp4 : bytes;
      for (const state of ['intent', 'copying', 'prepared', 'registered'] as const) {
        const owner = {kind, id: randomUUID(), requestId: randomUUID(), inputHash: digest(payload)};
        const artifactKind = kind === 'generation' || kind === 'export' ? kind : undefined;
        const stageFile = artifactKind ? createOutputArtifactStage(first, owner, artifactKind) : path.join(stages, randomUUID() + '.png');
        writeFileSync(stageFile, payload, {mode: 0o600, flag: 'wx'});
        const artifact = artifactKind ? writeOutputArtifact(first, {owner, kind: artifactKind, sourceIdentity: owner.inputHash, stageFile,
          info: {sha256: owner.inputHash, sizeBytes: payload.length, width: 16, height: 16, duration: 1, hasVideo: true, hasAudio: false}}, () => {}) : undefined;
        if (artifact) {
          const raw = readFileSync(path.join(path.dirname(stageFile), 'complete.json'));
          assert.deepEqual(raw, Buffer.from(JSON.stringify(outputArtifactSchema.parse(JSON.parse(raw.toString('utf8'))))));
        }
        const input: ProjectOutputInput = {owner, assetId: artifact?.assetId ?? randomUUID(), publicationId: artifact?.publicationId ?? randomUUID(),
          targetKind: target, stageFile, mimeType: mime, sha256: owner.inputHash, sizeBytes: payload.length};
        const ordinary = volume === 'APFS' && target !== 'exports';
        const seen: string[] = [];
        const stop = currentPublications.setProjectOutputPublicationTestHooks(first, {forceCopy: true, fault(point, proof, workingFile) {
          if (point === 'after_intent' || point === 'after_target_identity' || point === 'after_final' || point === 'after_registered') {
            readReleaseReceipt(ledger, proof.publicationId, receiptSchema, ordinary);
            seen.push(point);
          }
          if (point === 'after_target_create' && ordinary) {
            assert.equal(workingFile, undefined, 'ordinary project volume writes directly to the reserved name');
          }
          if (state === 'intent' && point === 'after_intent' || state === 'copying' && point === 'after_target_identity') {
            throw Error('Synthetic release interruption at output ' + state);
          }
        }});
        try {
          if (state === 'intent' || state === 'copying') {
            await assert.rejects(currentPublications.publishProjectOutput(first, input), /Synthetic release interruption/u);
          }
          else {
            const response = await currentPublications.publishProjectOutput(first, input);
            if (state === 'registered') await registerResult(first, currentPublications, response);
          }
          assert.ok(seen.includes('after_intent'));
          if (state !== 'intent') assert.ok(seen.includes('after_target_identity'));
          if (state === 'prepared' || state === 'registered') assert.ok(seen.includes('after_final'));
          if (state === 'registered') assert.ok(seen.includes('after_registered'));
        } finally {stop();}
        cases.push({input, bytes: payload, state, ...(artifact ? {artifact} : {})});
      }
    }
  } finally {releaseFirst(); first.close();}

  for (const name of readdirSync(ledger).filter(name => name.startsWith('key-'))) {
    const raw = readFileSync(path.join(ledger, name));
    assert.deepEqual(raw, Buffer.from(JSON.stringify(indexSchema.parse(JSON.parse(raw.toString('utf8'))))));
  }
  const foreignFiles = new Map<string, {dev: bigint; ino: bigint; bytes: Buffer}>();
  const baselineResults = new Map<ProjectOutputOwner['kind'], Set<LegacyFailure>>();
  let baselineStore: ReturnType<typeof openProjectStore> | undefined, releaseBaseline: (() => void) | undefined;
  const runBaseline = async ({input, bytes: payload}: MediaCase, expected: LegacyFailure): Promise<boolean> => {
    const observed = baselineResults.get(input.owner.kind) ?? new Set<LegacyFailure>();
    baselineResults.set(input.owner.kind, observed);
    if (observed.has(expected)) return true;
    if (!baselineStore) {
      const folder = path.join(path.dirname(projectDirectory), 'legacy-media');
      mkdirSync(folder);
      const file = path.join(folder, 'Media.mioon');
      oldKernel.createProjectFile(file, {targetFormat: FORMAT5_PROJECT_SCHEMA_VERSION});
      baselineStore = openOldProject({projectFile: file, locate: () => ({
        localDir: path.join(base, 'legacy-media-local'), cacheDir: path.join(base, 'legacy-media-cache'), tempDir: path.join(base, 'legacy-media-temp'),
      })});
      releaseBaseline = registerOldStore(baselineStore);
      const {ensureProjectRow: oldEnsureProjectRow} = await release.load('apps/server/src/project-host/project-initialization.ts') as
        {ensureProjectRow: typeof ensureProjectRow};
      oldEnsureProjectRow(baselineStore, {name: 'Legacy media', description: ''});
      mkdirSync(path.join(baselineStore.tempDir, 'verified-artifacts'), {mode: 0o700});
    }
    // These are independent old-version writes. A driver can expose the new
    // inode during a write or only after its descriptor closes.
    for (let sample = 0; sample < 3; sample++) {
      const stageFile = path.join(baselineStore.tempDir, 'verified-artifacts', randomUUID() + '.stage');
      writeFileSync(stageFile, payload, {mode: 0o600, flag: 'wx'});
      const owner = {...input.owner, id: randomUUID(), requestId: randomUUID()}, assetId = randomUUID();
      try {
        await prior.publishProjectOutput(baselineStore, {...input, owner, assetId, stageFile, publicationId: randomUUID()});
      } catch (error) {
        const failure = legacyFailure(error);
        if (failure !== 'copy-target/identity' && failure !== 'final-hash/identity') throw error;
        assert.equal(baselineStore.get('assets', assetId), null);
        assert.deepEqual(readFileSync(stageFile), payload);
        if (!observed.has(failure)) t.diagnostic('Pure v0.5.0 ' + owner.kind + ' publication on ' + volume + ' rejects ' + failure);
        observed.add(failure);
        if (failure === expected) return true;
      }
    }
    return false;
  };
  const old = openOldProject(open), releaseOld = registerOldStore(old);
  try {
    for (const scenario of cases) {
      const {input, state, artifact, bytes: payload} = scenario;
      if (artifact) assert.deepEqual(readPriorArtifact(old, artifact.owner, artifact.kind, artifact.sourceIdentity), artifact);
      const proof = readReleaseReceipt(ledger, input.publicationId!, receiptSchema).proof;
      if (state === 'prepared' || state === 'registered') {
        assert.deepEqual(await prior.readPublishedProjectOutput(old, input, {maxBytes: payload.length}), payload);
      } else if (state === 'intent' && input.targetKind !== 'exports') {
        // A byte-identical occupant is still a different file. The archived
        // publisher must leave it untouched and use the existing retry proof.
        const foreign = path.join(old.projectDir, proof.relativePath);
        writeFileSync(foreign, payload, {flag: 'wx'});
        const info = lstatSync(foreign, {bigint: true});
        foreignFiles.set(foreign, {dev: info.dev, ino: info.ino, bytes: payload});
      }
      try {
        const response = await prior.publishProjectOutput(old, input);
        assert.equal(response.publication.publicationId, input.publicationId);
        scenario.priorPath = response.relativePath;
        if (state !== 'registered') await registerResult(old, prior, response);
      } catch (error) {
        // v0.5.0 does not know FAT first allocation changes an inode. The
        // new version must resume that original request using its sealed bytes.
        const failure = legacyFailure(error);
        if (!usesLegacyFat(release, volume) || (state !== 'intent' && state !== 'copying') || input.targetKind === 'exports' ||
          (failure !== 'copy-target/identity' && failure !== 'final-hash/identity') || !await runBaseline(scenario, failure)) throw error;
        assert.equal(old.get('assets', input.assetId), null);
        assert.deepEqual(readFileSync(input.stageFile), payload);
        const residue = readReleaseReceipt(ledger, input.publicationId!, receiptSchema);
        const file = path.join(old.projectDir, residue.proof.relativePath), info = lstatSync(file, {bigint: true});
        const leftover = readFileSync(file);
        assert.deepEqual(leftover, payload.subarray(0, leftover.length));
        assert.ok(leftover.length < payload.length || failure === 'final-hash/identity');
        foreignFiles.set(file, {dev: info.dev, ino: info.ino, bytes: leftover});
      }
    }
  } finally {releaseBaseline?.(); baselineStore?.close(); releaseOld(); old.close();}

  const reopened = openProjectStore(open), releaseNew = registerProjectMediaStore(reopened);
  try {
    for (const {input, bytes: payload, priorPath} of cases) {
      const result = await currentPublications.publishProjectOutput(reopened, input);
      if (priorPath) assert.equal(result.relativePath, priorPath);
      else await registerResult(reopened, currentPublications, result);
      assert.equal(result.publication.publicationId, input.publicationId);
      assert.equal(result.publication.assetId, input.assetId);
      assert.deepEqual(await currentPublications.readPublishedProjectOutput(reopened, input, {maxBytes: payload.length}), payload);
      const proof = readReleaseReceipt(ledger, input.publicationId!, receiptSchema).proof;
      assert.equal(proof.relativePath, result.relativePath);
      assert.equal(foreignFiles.has(path.join(reopened.projectDir, result.relativePath)), false);
    }
    assert.equal(reopened.list('assets', projectId).length, cases.length);
    for (const [file, expected] of foreignFiles) {
      const actual = lstatSync(file, {bigint: true});
      assert.equal(actual.dev, expected.dev);
      assert.equal(actual.ino, expected.ino);
      assert.deepEqual(readFileSync(file), expected.bytes);
    }
  } finally {releaseNew(); reopened.close();}
}

async function publicationFailureRoundTrip(release: Release, base: string): Promise<void> {
  const prior = await release.load('packages/business/src/project-output-publication.ts') as PublicationApi;
  const {openProjectStore: openOldProject} = await release.load('packages/business/src/project-file/index.ts') as
    {openProjectStore: typeof openProjectStore};
  const {registerProjectMediaStore: registerOldStore} = await release.load('packages/business/src/project-media-storage.ts') as
    {registerProjectMediaStore: typeof registerProjectMediaStore};
  const {projectOutputPublicationReceiptSchema: receiptSchema} =
    await release.load('packages/contracts/src/project-output-publication.ts') as {projectOutputPublicationReceiptSchema: Schema};
  const directory = path.join(base, 'publication-failures');
  mkdirSync(directory);
  const projectFile = path.join(directory, 'Failures.mioon');
  createProjectFile(projectFile, {targetFormat: FORMAT5_PROJECT_SCHEMA_VERSION});
  const locate = () => ({localDir: path.join(directory, 'local'), cacheDir: path.join(directory, 'cache'),
    tempDir: path.join(directory, 'temp')});
  const open = {projectFile, locate};
  const ledger = path.join(locate().tempDir, 'publications');
  const inputs = new Map<'stage-identity' | 'attempt-limit', ProjectOutputInput>();
  const occupied: string[] = [];
  const payload = Buffer.concat([mp4HeaderFixture('Synthetic video'), Buffer.alloc(81_920, 0x23)]);
  // These releases read the same receipt but still report the legacy code.
  const priorAttemptLimitCode = ['v0.5.0', 'v0.5.1', 'v0.5.2'].includes(release.tag)
    ? 'INVALID_MEDIA' : 'EXPORT_OUTPUT_NAME_EXHAUSTED';

  const current = openProjectStore(open), unregister = registerProjectMediaStore(current);
  try {
    ensureProjectRow(current, {name: 'Publication failures', description: ''});
    for (const failure of ['stage-identity', 'attempt-limit'] as const) {
      const owner = {kind: 'export' as const, id: randomUUID(), requestId: randomUUID(), inputHash: digest(payload)};
      const stageFile = createOutputArtifactStage(current, owner, 'export');
      writeFileSync(stageFile, payload, {mode: 0o600, flag: 'wx'});
      const input: ProjectOutputInput = {owner, stageFile, targetKind: 'exports', mimeType: 'video/mp4',
        sha256: owner.inputHash, sizeBytes: payload.length, publicationId: randomUUID(), assetId: randomUUID()};
      inputs.set(failure, input);
      const stop = currentPublications.setProjectOutputPublicationTestHooks(current, {fault(point, proof) {
        if (point !== 'after_intent') return;
        if (failure === 'stage-identity') throw Error('Synthetic stage interruption');
        assert.match(proof.relativePath, /-1\.mp4$/u);
        for (let attempt = 1; attempt <= 16; attempt++) {
          const target = path.join(directory, proof.relativePath.replace(/-1\.mp4$/u, '-' + attempt + '.mp4'));
          writeFileSync(target, foreignContents, {flag: 'wx'});
          occupied.push(target);
        }
      }});
      try {
        if (failure === 'stage-identity') {
          await assert.rejects(currentPublications.publishProjectOutput(current, input), /Synthetic stage interruption/u);
          unlinkSync(stageFile);
        } else {
          await assert.rejects(currentPublications.publishProjectOutput(current, input),
            {code: 'EXPORT_OUTPUT_NAME_EXHAUSTED', details: {publicationFailure: failure}});
        }
      } finally {stop();}
      if (failure === 'stage-identity') {
        await assert.rejects(currentPublications.publishProjectOutput(current, input), {code: 'INVALID_MEDIA', details: {publicationFailure: failure}});
        const raw = readFileSync(path.join(ledger, input.publicationId! + '.json'));
        const extra = readFileSync(path.join(current.tempDir, 'publication-recovery-v1', input.publicationId! + '.json'), 'utf8');
        assert.ok((JSON.parse(extra) as {records: {digest: string; failure?: string}[]}).records.some(
          record => record.digest === digest(raw) && record.failure === failure), 'failure sidecar is bound to the released receipt');
      }
      readReleaseReceipt(ledger, input.publicationId!, receiptSchema);
      assert.equal(current.get('assets', input.assetId), null);
    }
  } finally {unregister(); current.close();}

  for (const [openStore, register, publisher, attemptLimitCode] of [
    [openOldProject, registerOldStore, prior, priorAttemptLimitCode],
    [openProjectStore, registerProjectMediaStore, currentPublications, 'EXPORT_OUTPUT_NAME_EXHAUSTED'],
  ] as const) {
    const store = openStore(open), unregisterStore = register(store);
    try {
      for (const [failure, input] of inputs) {
        const before = readFileSync(path.join(ledger, input.publicationId! + '.json'));
        const code = failure === 'attempt-limit' ? attemptLimitCode : 'INVALID_MEDIA';
        await assert.rejects(publisher.publishProjectOutput(store, input), {code, details: {publicationFailure: failure}});
        assert.equal(store.get('assets', input.assetId), null);
        assert.deepEqual(readFileSync(path.join(ledger, input.publicationId! + '.json')), before, failure + ' replay receipt');
      }
      for (const target of occupied) assert.equal(readFileSync(target, 'utf8'), foreignContents);
    } finally {unregisterStore(); store.close();}
  }
}

function archivedRecord(schema: Schema, value: unknown, label: string): unknown {
  try {return schema.parse(value);}
  catch (error) {
    const {issues} = error as {issues?: {path: (string | number)[]; keys?: string[]; code: string}[]};
    const fields = issues?.flatMap(({path: keys, keys: unexpected, code}) => unexpected?.length
      ? unexpected.map(key => [...keys, key].join('.'))
      : [(keys.join('.') || '(whole record)') + ' (' + code + ')']);
    throw Error('previous release rejected ' + label + (fields?.length ? ': ' + fields.join(', ') : ''), {cause: error});
  }
}

function readReleaseReceipt(ledger: string, id: string, schema: Schema, ordinaryWrite = false): {proof: {relativePath: string}} {
  const raw = readFileSync(path.join(ledger, id + '.json'), 'utf8');
  const parsed = JSON.parse(raw) as {proof?: {owner?: {kind?: string}}; phase?: string};
  const content = archivedRecord(schema, parsed, 'publication receipt ' + parsed.proof?.owner?.kind + '/' + parsed.phase) as
    {proof: {relativePath: string}; phase: string; finalStats?: unknown};
  const {finalStats, ...base} = content;
  // The released writer appends finalStats the first time it verifies an
  // output. Once it reads back a receipt, the schema supplies the key order.
  const schemaOrder = JSON.stringify(content), firstWriteOrder = JSON.stringify({...base, finalStats});
  if (ordinaryWrite) {
    assert.equal(Object.hasOwn(content, 'privateCopy'), false);
    assert.equal(raw, content.phase === 'registered' ? schemaOrder : firstWriteOrder, 'released ordinary receipt bytes');
  } else assert.ok(raw === schemaOrder || raw === firstWriteOrder, 'released receipt byte shape');
  return content;
}

async function registerResult(store: ReturnType<typeof openProjectStore>, publisher: PublicationApi, output: PublishedProjectOutput): Promise<void> {
  const {relativePath: _relativePath, ...stored} = output, proof = output.publication;
  await publisher.registerVerifiedProjectOutputs(store, {}, () => store.tx(() => {
    publisher.assertPublishedProjectOutput(store, proof);
    store.put('assets', {id: proof.assetId, projectId: store.projectId, name: 'Fixture output', mimeType: proof.mimeType, ...stored,
      width: 16, height: 16, createdAt: '2026-01-01T00:00:00.000Z', provenance: proof.targetKind === 'exports' ? 'export' : 'generated'});
  }));
  await publisher.markProjectOutputRegistered(store, proof);
}

const volumes: readonly Volume[] = process.platform === 'darwin' ? ['APFS', 'unidentified APFS', 'exFAT', 'FAT32'] : ['Linux'];
test('downgrade selects the stable tag reachable through a merge parent and skips the checkout tag', t => {
  const folder = mkdtempSync(path.join(realpathSync(tmpdir()), 'mioon-downgrade-git-'));
  t.after(() => rmSync(folder, {recursive: true, force: true}));
  const git = (...args: string[]) => execFileSync('git', ['-C', folder,
    '-c', 'user.name=Release fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], {env: testEnv()});
  const commit = (subject: string) => git('commit', '--quiet', '--allow-empty', '-m', subject);

  git('init', '--quiet', '--initial-branch=main');
  commit('Earlier stable release');
  git('tag', 'v0.9.0');
  git('branch', 'feature');
  commit('Latest stable release');
  git('tag', 'v0.10.0');
  commit('Prerelease');
  git('tag', 'v0.11.0-rc.1');

  git('switch', '--quiet', 'feature');
  commit('Feature change');
  git('merge', '--quiet', '--no-ff', '-m', 'Sync main', 'main');
  assert.equal(previousStableReleaseTag(folder), 'v0.10.0');

  git('tag', 'v0.11.0');
  assert.equal(previousStableReleaseTag(folder), 'v0.10.0');
});

test('persisted projects and publications survive a round trip through the last stable release', {
  timeout: 8 * 60_000, skip: process.platform === 'win32' ? 'Uses APFS and FAT disk images or a Linux host' : false,
}, async t => {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'mioon-release-downgrade-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const release = prepareDowngradeRelease(root);
  t.diagnostic('Previous stable release ' + release.tag + ' ' + release.revision);
  for (const volume of volumes) await t.test(volume, async sub => {
    const base = path.join(root, volume.replaceAll(' ', '-')), targets = path.join(base, 'projects');
    mkdirSync(base);
    const mounted = volume === 'exFAT' || volume === 'FAT32' ? await projectWriteVolumeFixture(sub, volume) : undefined;
    if ((volume === 'exFAT' || volume === 'FAT32') && !mounted) return;
    const projects = mounted?.mount ?? targets;
    mkdirSync(projects, {recursive: true});
    await copyRoundTrip(sub, release, base, projects, volume);
    await publicationRoundTrip(sub, release, base, path.join(projects, 'media-project'), volume);
  });
});

test('private AppleDouble proof on exFAT survives both published project readers', {
  timeout: 180_000, skip: process.platform !== 'darwin' ? 'Requires a macOS exFAT disk image' : false,
}, async t => {
  const volume = await projectWriteVolumeFixture(t, 'exFAT');
  if (!volume) return;
  const projectFile = path.join(volume.mount, 'Companion.mioon');
  const projectId = createProjectFile(projectFile, {targetFormat: FORMAT5_PROJECT_SCHEMA_VERSION});
  const options = {projectFile, locate: () => ({
    localDir: path.join(volume.root, 'local'), cacheDir: path.join(volume.root, 'cache'), tempDir: path.join(volume.root, 'publication-temp'),
  })};
  const store = openProjectStore(options), unregister = registerProjectMediaStore(store);
  const stageFile = path.join(store.tempDir, 'companion.png');
  const publicationId = randomUUID(), assetId = randomUUID();
  const input: ProjectOutputInput = {assetId, publicationId, targetKind: 'generated', mimeType: 'image/png', stageFile,
    sizeBytes: bytes.length, sha256: digest(bytes), owner: {kind: 'image', id: randomUUID(), requestId: randomUUID(), inputHash: digest(bytes)}};
  let companion = '', output!: PublishedProjectOutput;
  try {
    ensureProjectRow(store, {name: 'Companion downgrade'});
    writeFileSync(stageFile, bytes, {mode: 0o600});
    const stop = currentPublications.setProjectOutputPublicationTestHooks(store, {fault(point, proof, workingFile) {
      if (point === 'after_target_identity') nativeAppleDoubleFixture(workingFile!, 'before install');
      if (point === 'after_visible_create') companion = path.join(volume.mount, path.dirname(proof.relativePath), '._' + path.basename(proof.relativePath));
    }});
    try {output = await currentPublications.publishProjectOutput(store, input);} finally {stop();}
  } finally {unregister();store.close();}
  assert.ok(companion);
  const temp = options.locate().tempDir, ledger = path.join(temp, 'publications');
  const journal = path.join(temp, 'publication-companion-v1', publicationId + '.json');
  const journalBytes = readFileSync(journal);
  const proof = projectOutputCompanionSchema.parse(JSON.parse(journalBytes.toString()));
  const {dev, ino, birthtimeNs} = lstatSync(companion, {bigint: true});
  const companionBytes = readFileSync(companion);
  assert.deepEqual(proof.companion, {
    stamp: [dev, ino, birthtimeNs].join(':'),
    size: companionBytes.length, sha256: digest(companionBytes),
  });
  const sourceBytes = readFileSync(path.join(ledger, publicationId + '.json'));
  for (const tag of ['v0.5.0', 'v0.5.1'] as const) await t.test(tag, async () => {
    const root = path.join(volume.root, tag);
    mkdirSync(root);
    const release = prepareDowngradeRelease(root, tag);
    const {openProjectStore: openOld} = await release.load('packages/business/src/project-file/index.ts') as {openProjectStore: typeof openProjectStore};
    const {registerProjectMediaStore: registerOld} = await release.load('packages/business/src/project-media-storage.ts') as
      {registerProjectMediaStore: typeof registerProjectMediaStore};
    const {projectOutputPublicationReceiptSchema: oldReceipt} = await release.load('packages/contracts/src/project-output-publication.ts') as
      {projectOutputPublicationReceiptSchema: Schema};
    const publisher = await release.load('packages/business/src/project-output-publication.ts') as PublicationApi;
    const old = openOld(options), close = registerOld(old);
    try {
      assert.equal(old.projectId, projectId);
      assert.ok(old.get('projects', projectId));
      assert.deepEqual(readReleaseReceipt(ledger, publicationId, oldReceipt).proof, output.publication);
      assert.deepEqual(await publisher.readPublishedProjectOutput(old, input, {maxBytes: bytes.length}), bytes);
    } finally {close();old.close();}
    assert.deepEqual(readFileSync(journal), journalBytes);
    assert.deepEqual(readFileSync(path.join(ledger, publicationId + '.json')), sourceBytes);
  });

  rewriteAppleDoubleFixture(companion);
  const changed = readFileSync(companion), file = path.join(volume.mount, output.relativePath);
  const reopened = openProjectStore(options), release = registerProjectMediaStore(reopened);
  try {
    await assert.rejects(currentPublications.discardUnregisteredFatOutput(reopened, output.publication), {code: 'OUTPUT_COMPANION_CONFLICT'});
    await assert.rejects(currentPublications.publishProjectOutput(reopened, input), {code: 'OUTPUT_COMPANION_CONFLICT'});
    assert.equal(reopened.get('assets', assetId), null);
    assert.deepEqual(readFileSync(file), bytes);
    assert.deepEqual(readFileSync(companion), changed);
    assert.deepEqual(readFileSync(path.join(ledger, publicationId + '.json')), sourceBytes);
    assert.equal(projectOutputCompanionSchema.parse(JSON.parse(readFileSync(journal, 'utf8'))).companion, 'blocked');
  } finally {release();reopened.close();}
});

test('the last stable release reads failed publication records', {
  timeout: 90_000, skip: process.platform === 'win32' ? 'Uses native publication fixtures' : false,
}, async t => {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'mioon-release-publication-failure-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  await publicationFailureRoundTrip(prepareDowngradeRelease(root), root);
});

test('the last stable release reads current hosted task records', {
  timeout: 4 * 60_000, skip: process.platform !== 'darwin' ? 'Runs in the macOS publication gate' : false,
}, async t => {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'mioon-release-task-downgrade-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const release = prepareDowngradeRelease(root);
  t.diagnostic('Previous stable release ' + release.tag + ' ' + release.revision);
  await hostRecordRoundTrip(t, release, root);
});

test('the last stable release opens the v4 app library after format-6 timeline processing', {
  timeout: 90_000, skip: process.platform !== 'darwin' ? 'Runs in the macOS publication gate' : false,
}, async t => {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'mioon-release-processing-downgrade-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const release = prepareDowngradeRelease(root);
  t.diagnostic('Previous stable release ' + release.tag + ' ' + release.revision);
  await processingRecordDowngrade(release, root);
});

test('a ranged export with a black tail survives a round trip through the last stable release', {
  timeout: 180_000, skip: process.platform !== 'darwin' ? 'Runs in the macOS publication gate' : false,
}, async t => {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'mioon-release-range-downgrade-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const release = prepareDowngradeRelease(root);
  await rangeRecordRoundTrip(t, release, root);
});

test('format-5 render limits preserve released readers and recover historical oversized rows', {
  timeout: 180_000, skip: process.platform !== 'darwin' ? 'Runs in the macOS publication gate' : false,
}, async t => {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'mioon-release-render-limit-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  await format5RenderLimitRoundTrip(t, prepareDowngradeRelease(root), root);
});

test('ordinary APFS publications survive round trips through released v0.5.0 and v0.5.1', {
  timeout: 3 * 60_000, skip: process.platform !== 'darwin' ? 'Requires the ordinary macOS APFS publication route' : false,
}, async t => {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'mioon-ordinary-release-downgrade-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  for (const tag of ['v0.5.0', 'v0.5.1']) await t.test(tag, async sub => {
    const base = path.join(root, tag);
    mkdirSync(base);
    const release = prepareDowngradeRelease(base, tag);
    sub.diagnostic('Released source ' + release.tag + ' ' + release.revision);
    await publicationRoundTrip(sub, release, base, path.join(base, 'media-project'), 'APFS');
  });
});
