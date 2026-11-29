import {isLocalRecordOperation} from '../../../packages/contracts/src/local-record-operations.ts';
import {createMioUserRules} from '@mioon/business/agent/mio-user-rules';
import {handleUserRulesHttp} from './mio-rules-http.ts';
import {MAX_WORKSPACE_PREFERENCES_BYTES} from '@mioon/business';
import {MAX_AGENT_SETTINGS_BYTES} from '@mioon/business/agent/config';
import type {PublicStorage, SecretCodec, SettingsContextOptions} from '@mioon/business/agent/settings';
import {AGENT_CREDENTIAL_ACQUIRE, sanitizeAgentSettingsError, sanitizeAgentSettingsResult} from '@mioon/business/agent/settings';
import type {TaskGateway} from '@mioon/business/agent/task-gateway-v2';
import {agentTaskFailure} from '@mioon/business/agent/task-runtime-v2';
import {listAgentTaskToolsForChannel} from '@mioon/business/agent/task-tools-v2';
import {createApplicationPolicy} from '@mioon/business/agent/application-policy-v2';
import {openAppLibrary, isAppLibraryHeld, projectFileIdentity} from '@mioon/business/app-db/index';
import {createProjectServiceApplication} from '@mioon/business/project-service-application';
import {createEditTasks} from '@mioon/business/edit-tasks';
import type {NativeAudioPreviewAuthority} from '@mioon/business/native-audio-preview';
import {boundedShutdown, assertMediaTerminated, checkpoint} from '@mioon/business/operation-lifecycle';
import {terminateMediaProcesses} from '@mioon/business/media-processes';
import {mediaExecutable} from '@mioon/business/media-environment';
import {inspectMediaTools} from '@mioon/business/media-tool-diagnostics';
import {run as runMedia} from '@mioon/business/media-runtime';
import {acquireWorkspaceLock} from '@mioon/business/workspace-lock';
import {FORMAT4_PROJECT_SCHEMA_VERSION, FORMAT6_PROJECT_SCHEMA_VERSION,
  openProjectStore, projectReadFormatOptions, recoverProjectFile} from '@mioon/business/project-file/index';
import type {Format4Options, ProjectFileFormat} from '@mioon/business/project-file/index';
import {createProviderCatalog} from '@mioon/business/provider-registry';
import {listImageProfiles} from '@mioon/business/images';
import {AppError} from '@mioon/contracts';
import {projectFormatUpgradeInputSchema} from '../../../packages/contracts/src/project-format-upgrade.ts';
import {isProjectFormatUpgradePublicOperation, projectFormatUpgradePublicSchemas, projectFormatUpgradeOperation}
  from '../../../packages/contracts/src/project-format-upgrade-public.ts';
import {confirmFormat6OnDemand, readFormat6UpgradeStatus} from '../../../packages/business/src/project-file/format6-on-demand.ts';
import {readPrivateFile, writePrivateFileAtomic, validateManagedFile, validatePrivateDirectory} from '@mioon/contracts/private-storage';
import {calculateWorkspaceScope} from '../../../packages/contracts/src/workspace-scope.ts';
import type {ProjectEntryControlPort} from '../../../packages/contracts/src/project-entry-native.ts';
import type {NativeAssetMediaPort, NativeAssetMediaRequestOptions} from '../../../packages/contracts/src/asset-media-native.ts';
import {parseProjectApiPath} from '../../../packages/contracts/src/project-file.ts';
import {agentDiagnosticSummarySchema} from '../../../packages/contracts/src/agent-diagnostic-summary.ts';
import {projectIdMismatch, isDatabaseMovedError, projectFileMoved} from './project-host/errors.ts';
import {serverAppDirectories} from './project-host/directories.ts';
import {validateApplicationStorage, createApplicationFileGuard} from './project-host/application-storage.ts';
import {createProjectHostManager} from './project-host/manager.ts';
import {createProjectBackups} from './project-host/backups.ts';
import {createProjectCopies} from './project-host/copies.ts';
import {createProjectTrash} from './project-host/trash.ts';
import type {ProjectTrashPort} from '../../../packages/contracts/src/project-trash-native.ts';
import {loadInstalledProjectTemplates} from './project-host/project-examples.ts';
import type {ProjectTemplateCatalogEntry} from './project-host/templates.ts';
import type {ProjectHostManager} from './project-host/manager.ts';
import type {InspectProject} from './project-host/host.ts';
import {composeHostedProject} from './project-host/runtime.ts';
import {handleProjectHistoryHttp} from './project-host/history-http.ts';
import type {HostedProject} from './project-host/runtime.ts';
import {createProjectCoverHttp} from './project-host/covers.ts';
import {bindProjectNativeAudio} from './project-host/native-audio.ts';
import {composeApplicationRuntime} from './application-runtime.ts';
import {createApplicationRpc} from './application-rpc.ts';
import {createInitializedProject} from './project-host/create-project.ts';
import {assertFormatUpgradeWindow, createProjectEntries, projectFormatUpgradeInUse} from './project-entries.ts';
import type {ProjectRuntimeOptions} from './project-runtime.ts';
import {createNodeProjectCatalogClient} from './project-catalog-client.ts';
import type {ProjectCatalogClient} from './project-catalog-client.ts';
import {createBackgroundCoordinator} from './project-host/background-coordinator.ts';
import {createBackgroundTaskHttp} from './project-host/background-http.ts';
import {createAgentDiagnosticsHttp} from './agent-diagnostics-http.ts';
import {createApplicationAgentHttp} from './application-agent-http.ts';
import {body, json, field} from './http-json.ts';
import {callObservedRpc} from './rpc-observation.ts';
import {createFileResponses} from './file-response.ts';
import {readApplicationWorkspaceInfo,workspaceInfoView} from './workspace-info.ts';
import {randomBytes, timingSafeEqual} from 'node:crypto';
import type {IncomingMessage, Server, ServerResponse} from 'node:http';
import type {DatabaseSync} from 'node:sqlite';
import {isAsyncFunction, isPromise} from 'node:util/types';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import packageMetadata from '../../../package.json' with {type: 'json'};
import type {ComfyTransportOptions} from '../../../packages/business/src/comfy/network.ts';
import type {ReviewedImageGatewayOptions} from '../../../packages/business/src/images/gateway.ts';
import type {ComfyModuleMode} from '../../../packages/contracts/src/comfy-availability.ts';
import type {WorkspaceInfo} from '../../../packages/contracts/src/workspace-info.ts';
export type {InspectProject} from './project-host/host.ts';
/** Trusted owner inspection, never an HTTP, CLI or environment surface. */
export type InspectApplication = <T>(read: (db: DatabaseSync) => T) => T;
const directory = path.dirname(fileURLToPath(import.meta.url));
type LocalDraftChannel = WorkspaceInfo['channel'];
type TaskFault = NonNullable<Parameters<typeof createEditTasks>[0]['fault']>;
interface SecretOperationOptions {signal?: AbortSignal | undefined; isActive?: (() => boolean) | undefined}
interface ImageSecretStorageState {readonly persistentAvailable: boolean; readonly reasonCode: 'OS_SECRET_STORE_PENDING' | 'OS_SECRET_STORE_UNAVAILABLE' | 'LINUX_BASIC_TEXT' | null}
/** Trusted utility-only codec surface; never supplied from HTTP/environment. */
interface ImageSecretCodecPort {
  storage(options?: SecretOperationOptions): ImageSecretStorageState;
  refreshStorage(options?: SecretOperationOptions): Promise<unknown>;
  encrypt(plaintext: string, options?: SecretOperationOptions): Promise<string>;
  decrypt(ciphertext: string, options?: SecretOperationOptions): Promise<string>;
}
/** Persisted Agent settings surface, whether composed locally or proxied from
 * the trusted desktop main process. It is never HTTP/environment-configurable.
 * The proxy returns already-sanitized values, hence the unknown result types;
 * createAgentTaskRuntime re-sanitizes every read at this boundary. */
interface AgentSettingsPort {
  get(options?: SettingsContextOptions & {selfPort?: number | undefined}): Promise<unknown>;
  put(input: unknown, options?: SettingsContextOptions & {selfPort?: number | undefined}): Promise<unknown>;
  [AGENT_CREDENTIAL_ACQUIRE]?(input: unknown, options?: SettingsContextOptions): Promise<unknown>;
  close(): unknown;
}
interface ImageNetworkSeam {lookup?: ReviewedImageGatewayOptions['lookup']; httpsRequest?: ReviewedImageGatewayOptions['httpsRequest']}
interface ComfyNetworkSeam {httpRequest: NonNullable<ComfyTransportOptions['httpRequest']>}
export interface ServerOptions {
  /** Desktop binds the closed-project scanner to its own utility process. */
  projectCatalogClient?: ProjectCatalogClient;
  /** Trusted in-process timing seam for a stalled filesystem fixture. */
  projectCatalogTimeoutMsForTest?: number;
  dataDir?: string;
  cacheDir?: string;
  projectsDir?: string;
  port?: number;
  distDir?: string;
  token?: string;
  agentSettings?: AgentSettingsPort;
  agentSecretCodecFactory?:(options:{directory:string;channel:LocalDraftChannel})=>Promise<{secretCodec:SecretCodec;storage:()=>PublicStorage;close:()=>void}>;
  imageSecretCodec?: ImageSecretCodecPort;
  videoSecretCodec?: ImageSecretCodecPort & {subscribeStorageAvailable?(listener: () => void): () => void};
  imageNetwork?: ImageNetworkSeam;
  comfyNetwork?: ComfyNetworkSeam;
  comfyModule?: ComfyModuleMode;
  /** Inert legacy fixture option. Frozen transport tests still pass their v1
   * deny-all sentinel; every real model request uses taskGatewayV2. */
  chatGateway?: unknown;
  taskGatewayV2?: TaskGateway;
  taskFault?: TaskFault;
  /** Trusted in-process tests only; never HTTP/environment. Receives this
   * server's InspectProject once its store is open. */
  inspectProject?: (inspect: InspectProject) => void;
  inspectApplication?: (inspect: InspectApplication) => void;
  /** Trusted in-process tests only; never HTTP/environment. Retains a real
   * window lease so a read-only baseline excludes idle-close bookkeeping. */
  retainProjectForTest?: (retain: (projectId: string) => Promise<() => void>) => void;
  /** In-process shutdown fixture only; the default still performs the real
   * SQLite backup/copy. No request or environment can select this port. */
  projectBackupCopyForTest?: Parameters<typeof createProjectBackups>[0]['copy'];
  /** Trusted test host target for fixed legacy fixtures. New projects use
   * the release default unless this option is explicitly set. */
  projectFormatForTest?: ProjectFileFormat;
  projectCopyBoundaryForTest?: Parameters<typeof createProjectCopies>[0]['onBoundary'];
  projectCopyActionBoundaryForTest?: Parameters<typeof createProjectCopies>[0]['onActionBoundary'];
  /** Main-owned OS trash and window admission, never supplied by HTTP/env. */
  projectTrash?: ProjectTrashPort;
  projectTrashBoundaryForTest?: Parameters<typeof createProjectTrash>[0]['onBoundary'];
  /** Trusted installation catalog; requests can select an ID/version, never
   * provide a template file or media allowlist. */
  projectTemplates?: readonly ProjectTemplateCatalogEntry[];
  /** Trusted installation resource root, not an HTTP/renderer path. Missing
   * resources disable examples without preventing ordinary project opens. */
  projectTemplatesDir?: string;
  localDraftChannel?: LocalDraftChannel;
  nativeAudioPreview?: NativeAudioPreviewAuthority;
}
interface ServerInstance {
  url: string;
  port: number;
  token: string;
  tokenFile: string;
  dataDir: string;
  /** Trusted utility-process capability; never dispatched from HTTP/CLI/env. */
  readonly projectEntries: ProjectEntryControlPort;
  close(): Promise<void>;
}

const validToken = (value: unknown): string => {
  if (typeof value !== 'string' || value.length < 20 || Buffer.byteLength(value, 'utf8') > 4096 || /[\r\n\0]/u.test(value)) throw Error('MIOON_TOKEN must contain at least 20 characters, at most 4096 bytes, and no line breaks or NUL bytes');
  return value;
};
const equal = (a: unknown, b: unknown): boolean => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};
const notFound = (res: ServerResponse): void => json(res, 404, {ok: false, error: {code: 'NOT_FOUND', message: '接口不存在'}});

/** One application owner, one independent library, and one kernel connection
 * per acquired project. No legacy activation, workspace DB or backup runtime. */
export async function startServer(options: ServerOptions = {}): Promise<ServerInstance> {
  const port = options.port ?? 4318, channel = options.localDraftChannel ?? 'web';
  if (!Number.isInteger(port) || port !== 0 && (port < 1024 || port > 65535)) throw Error('Invalid PORT');
  if (options.comfyNetwork !== undefined && typeof options.comfyNetwork?.httpRequest !== 'function') throw Error('Invalid local ComfyUI transport');
  if (!['load', 'skip', 'not-provided'].includes(options.comfyModule ?? 'load')) throw Error('Invalid official ComfyUI module composition');
  if (options.token !== undefined) validToken(options.token);
  const directories = serverAppDirectories(path.resolve(options.dataDir ?? path.resolve(directory, '../../../data')), {
    ...(options.cacheDir === undefined ? {} : {cacheDir: options.cacheDir}), ...(options.projectsDir === undefined ? {} : {projectsDir: options.projectsDir}),
  });
  const root = directories.dataDir, dist = path.resolve(options.distDir ?? path.resolve(directory, '../../web/dist'));
  validateApplicationStorage(directories);
  const tokenFile = path.join(root, 'access-token');
  let token = options.token;
  if (token === undefined) {
    const stored = readPrivateFile(tokenFile, {root, allowMissing: true, maxBytes: 4098, encoding: 'utf8'});
    if (stored !== null) token = validToken((stored as string).trim());
  }
  const lock = acquireWorkspaceLock(root, {allowStale: true});
  const shutdown = new AbortController();
  const files = createFileResponses({signal: shutdown.signal});
  let library: ReturnType<typeof openAppLibrary> | undefined;
  let application: Awaited<ReturnType<typeof composeApplicationRuntime>> | undefined;
  let manager: ProjectHostManager<HostedProject> | undefined;
  let background: ReturnType<typeof createBackgroundCoordinator> | undefined;
  let drainBackups: (() => Promise<void>) | undefined;
  let drainCopies: (() => Promise<void>) | undefined;
  let drainTrash: (() => Promise<void>) | undefined;
  const catalogClient = options.projectCatalogClient ?? createNodeProjectCatalogClient();
  let server: Server | undefined;
  const opened = new Map<string, HostedProject>();
  let editingWindowRegistry: ProjectRuntimeOptions['editingWindows'];
  const editingWindows: NonNullable<ProjectRuntimeOptions['editingWindows']> = {
    editingLiveness: (projectId, ownerId) => editingWindowRegistry?.editingLiveness?.(projectId, ownerId) ?? 'uncertain',
    editingOwnerAdmission: (projectId, ownerId) => editingWindowRegistry?.editingOwnerAdmission?.(projectId, ownerId) ?? false,
  };
  const selfPort = (): number | undefined => { const address = server?.address(); return address !== null && typeof address === 'object' ? address.port : undefined; };
  const listeningPort = (): number => { const result = selfPort(); if (result === undefined) throw new TypeError('The local HTTP listener is not bound to a TCP port.'); return result; };
  try {
    library = openAppLibrary({dataDir: root, signal: shutdown.signal, findMovedRoots: [directories.projectsDir], isProjectOpen: id => manager?.status(id) !== null && manager?.status(id) !== undefined,
      isProjectBackgroundBusy: id => background?.inspectProjectWork(id).mayWriteBack ?? true});
    const appLibrary = library;
    application = await composeApplicationRuntime(library, options, shutdown.signal, selfPort);
    const app = application;
    background = createBackgroundCoordinator({index: library.taskIndex, inbox: library.inbox, identity: library.projectFileIdentity,
      assertMutationAllowed: createProjectServiceApplication(appLibrary, shutdown.signal).assertMutationAllowed});
    const backgroundTasks = background;
    const backgroundHttp = createBackgroundTaskHttp(backgroundTasks);
    const assertProjectFile = createApplicationFileGuard(directories);
    const targetFormat: ProjectFileFormat = options.projectFormatForTest ?? FORMAT6_PROJECT_SCHEMA_VERSION;
    const format4: Format4Options | undefined = targetFormat === FORMAT4_PROJECT_SCHEMA_VERSION ? {} : undefined;
    const readFormat = projectReadFormatOptions(targetFormat, format4);
    const assertUpgradeMutationAllowed = createProjectServiceApplication(appLibrary, shutdown.signal).assertMutationAllowed;
    const backups = createProjectBackups({directories, registry: library.registry, identity: library.projectFileIdentity, assertProjectFile, outsidePaths: library.outsidePaths, copy: options.projectBackupCopyForTest, targetFormat});
    drainBackups = backups.drain;
    manager = createProjectHostManager({directories, registry: library.registry, identity: library.projectFileIdentity, taskIndex: library.taskIndex,
      format4, targetFormat, assertProjectFile,
      assertMutationAllowed: createProjectServiceApplication(appLibrary, shutdown.signal).assertMutationAllowed,
      hooks: [backups.hooks, backgroundTasks.hooks, {afterOpen: context => {
        try { opened.get(context.projectId)!.captureDailyVersion(); }
        catch (error) {
          // A daily version is best effort; no success mark is committed on
          // failure, so another open can retry. Never log private file text.
          const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
            ? error.code : 'PROJECT_VERSION_DAILY_CAPTURE_FAILED';
          console.warn('Project daily version:', context.projectId, code);
        }
      }}],
      openStore: options => { assertProjectFile(options.projectFile); return openProjectStore(options); },
      maintenance: {recoverProjectFile: file => { assertProjectFile(file); return recoverProjectFile(file, format4 ? {deferLegacyRecovery: true} : readFormat); }},
      recoverySnapshot: recover => assertProjectFile.withSnapshot(recover),
      factory: async context => {
        const withFormatUpgrade = <T>(run: () => T): T => {
          context.signal.throwIfAborted();
          if (targetFormat !== FORMAT6_PROJECT_SCHEMA_VERSION) throw new AppError('PROJECT_UPGRADE_UNAVAILABLE', '当前无法升级项目格式。', 409);
          assertFormatUpgradeWindow(manager!, context.projectId, 1);
          assertUpgradeMutationAllowed();
          return run();
        };
        const runtime = await composeHostedProject(context, appLibrary, app, options, selfPort, listeningPort, editingWindows, withFormatUpgrade);
        opened.set(context.projectId, runtime);
        return runtime;
      },
      onEvent: event => { try {backgroundTasks.onHostEvent(event);} finally {
        if ((event.type === 'closed' || event.type === 'open-failed') && event.projectId !== null) opened.delete(event.projectId);
      } },
    });
    backgroundTasks.bindManager(manager);
    const projects = manager;
    if (options.nativeAudioPreview) bindProjectNativeAudio(options.nativeAudioPreview, projects);
    options.inspectProject?.(manager.inspectProject);
    options.retainProjectForTest?.(async projectId => {
      shutdown.signal.throwIfAborted();
      const lease = await projects.acquire(projectId, 'window');
      return () => lease.release();
    });
    options.inspectApplication?.(<T>(read: (db: DatabaseSync) => T): T => {
      shutdown.signal.throwIfAborted();
      if (typeof read !== 'function' || isAsyncFunction(read)) throw new TypeError('Application inspection requires a synchronous callback');
      const result = read(appLibrary.db);
      if (result !== null && (typeof result === 'object' || typeof result === 'function') && typeof field(result, 'then') === 'function') {
        if (isPromise(result)) Promise.resolve(result).catch(() => {});
        throw new TypeError('Application inspection requires a synchronous callback');
      }
      return result;
    });
    if (token === undefined) { token = randomBytes(32).toString('hex'); writePrivateFileAtomic(tokenFile, token, {root, maxBytes: 4098, replace: false}); }
    const createProject = createInitializedProject({manager, registry: appLibrary.registry, directories,
      identity: appLibrary.projectFileIdentity, assertProjectFile, format4, targetFormat});
    const refreshSummaries = (): void => {
      for (const [id, runtime] of opened) {
        // A closing runtime can remain indexed while findMoved awaits I/O,
        // after its native store has already closed. Keep its cached summary.
        if (projects.status(id)?.state !== 'open') continue;
        const entry = appLibrary.registry.get(id), summary = runtime.summarize?.();
        if (entry && summary) appLibrary.registry.upsert({...entry, name: summary.name, summary: summary.summary});
      }
    };
    const projectTemplates = options.projectTemplates ?? loadInstalledProjectTemplates(options.projectTemplatesDir ?? path.join(dist, 'project-examples'));
    const copies = createProjectCopies({manager, library: appLibrary, directories, assertProjectFile, signal: shutdown.signal,
      projectTemplates, targetFormat,
      ...(options.projectCopyActionBoundaryForTest === undefined ? {} : {onActionBoundary: options.projectCopyActionBoundaryForTest}),
      ...(options.projectCopyBoundaryForTest === undefined ? {} : {onBoundary: options.projectCopyBoundaryForTest})});
    drainCopies = copies.drain;
    await copies.recover();
    const trash = createProjectTrash({manager, library: appLibrary, directories, assertProjectFile, signal: shutdown.signal,
      inspectProjectWork: backgroundTasks.inspectProjectWork, format4: readFormat,
      ...(options.projectTrash === undefined ? {} : {port: options.projectTrash}),
      ...(options.projectTrashBoundaryForTest === undefined ? {} : {onBoundary: options.projectTrashBoundaryForTest})});
    drainTrash = trash.drain;
    const nativeManager = manager;
    const withNativeMedia = async <T>(projectId:string, options:NativeAssetMediaRequestOptions|undefined,
      call:(port:NativeAssetMediaPort, options:NativeAssetMediaRequestOptions)=>Promise<T>):Promise<T> => {
      // Private document-bound calls may only retain an already open host. In
      // particular a late ticket discard must not reopen a closed project.
      const runtime = opened.get(projectId);
      if (!runtime || nativeManager.status(projectId)?.state !== 'open') throw new AppError('PROJECT_ENTRY_UNAVAILABLE', '项目入口已失效，请重新打开', 409);
      const lease = nativeManager.tryAcquireOpen(projectId, 'request');
      if (!lease) throw new AppError('PROJECT_ENTRY_UNAVAILABLE', '项目入口已失效，请重新打开', 409);
      try {
        const signal = AbortSignal.any([shutdown.signal, lease.signal, ...(options?.signal ? [options.signal] : [])]);
        signal.throwIfAborted();
        if (lease.host.runtime !== runtime) throw new AppError('PROJECT_ENTRY_UNAVAILABLE', '项目入口已失效，请重新打开', 409);
        return await call(runtime.nativeAssetMedia, {signal, beforeEffect: options?.beforeEffect});
      } finally { lease.release(); }
    };
    const nativeRelink:NativeAssetMediaPort = {
      candidate:(input,options)=>withNativeMedia(input.projectId,options,(port,fence)=>port.candidate(input,fence)),
      preview:(input,options)=>withNativeMedia(input.projectId,options,(port,fence)=>port.preview(input,fence)),
      apply:(input,options)=>withNativeMedia(input.projectId,options,(port,fence)=>port.apply(input,fence)),
      discard:async(input,options)=>{if (!opened.has(input.projectId) || nativeManager.status(input.projectId)?.state !== 'open') return;
        return withNativeMedia(input.projectId,options,(port,fence)=>port.discard(input,fence));},
    };
    const projectEntries = createProjectEntries({manager, registry: appLibrary.registry, projectsDir: directories.projectsDir, copies, trash, assertProjectFile, nativeRelink, targetFormat, catalogClient,
      assertUpgradeMutationAllowed,
      nativeFcpExportFor: runtime => runtime.project.services.fcpExport,
      catalogTimeoutMs: options.projectCatalogTimeoutMsForTest,
      updateActivity: () => {
        const active = appLibrary.taskIndex.list().filter(task => task.phase === 'prepared' || task.phase === 'active');
        return {exports: active.some(task => task.kind === 'export'),
          generations: active.some(task => task.kind === 'job' || task.kind === 'image_task' || task.kind === 'subject_variant_batch')};
      },
      markRecentOpened: (projectId, lastOpenedAt) => app.ui.markOpened(projectId, lastOpenedAt),
      templates:projectTemplates.flatMap(entry=>entry.manifest.templateId==='timeline-basics'&&entry.manifest.version===1?[{id:'timeline-basics' as const,version:1 as const}]:[]),
      copyOriginal:candidate=>{const originalPath=appLibrary.registry.copyOf(candidate),entry=originalPath?appLibrary.registry.get(candidate.projectId):null;return entry?.projectFile===originalPath?entry:null;},
      channel, signal: shutdown.signal, createProject, refreshSummaries, readScope: () => {
        const directory = validatePrivateDirectory(root), db = validateManagedFile(appLibrary.databaseFile, {root});
        const identity = projectFileIdentity(appLibrary.databaseFile);
        if (!directory || !db || !identity || !appLibrary.db.isOpen || !isAppLibraryHeld(identity, appLibrary.db)) {
          throw new AppError('PROJECT_ENTRY_UNAVAILABLE', '应用库身份不可用', 503);
        }
        return calculateWorkspaceScope({root, channel, directory, db});
      }});
    editingWindowRegistry = projectEntries;
    const userRules=createMioUserRules(library,{signal:shutdown.signal});
    const appAgentHttp = createApplicationAgentHttp(library, shutdown.signal);
    const rpc = createApplicationRpc({library, app, manager, directories, backups, withProjectRecords: backups.withProjectRecords, copies, trash, createProject, format4,
      allowFormat6: readFormat?.allowFormat6, signal: shutdown.signal, providerList: () => createProviderCatalog({root, env: channel === 'development' ? process.env : {}, mockAllowed: channel !== 'production'}).list(),
      imageProfiles: input => listImageProfiles({...app.profileDependencies, mockAllowed: channel !== 'production'}, input as never), refreshSummaries, readApplicationIdentity: () => projectEntries.readIdentity()});
    const covers = createProjectCoverHttp({directories, readProject: id => library!.registry.get(id), signal: shutdown.signal});
    const policy = createApplicationPolicy(library.agentPolicy);
    const appDiagnostics = createAgentDiagnosticsHttp({settings: app.agentSettings, authorizations: app.authorizations, tools: {list: () => listAgentTaskToolsForChannel(channel !== 'production')},
      policy: policy.policy, selfPort: listeningPort, hasProject: id => appLibrary.registry.get(id) !== null});
    const hosts = new Set<string>(), origins = new Set<string>();
    const authenticated = (req: IncomingMessage): boolean => {
      const bearer = req.headers.authorization?.replace(/^Bearer /u, '');
      const cookie = (req.headers.cookie ?? '').split(';').map(x => x.trim()).find(x => x.startsWith('mioon_session='))?.slice('mioon_session='.length);
      return equal(bearer, token) || equal(cookie, token);
    };
    const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
      let relocate: (() => void) | undefined, activeProjectId: string | undefined;
      try {
        shutdown.signal.throwIfAborted();
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'");
        if (!hosts.has(req.headers.host ?? '') || req.headers.origin && !origins.has(req.headers.origin)) return json(res, 403, {ok: false, error: {code: 'ORIGIN_REJECTED', message: '本地来源校验失败'}});
        const url = new URL(String(req.url), `http://127.0.0.1:${listeningPort()}`);
        if (url.pathname === '/health') return json(res, 200, {ok: true, service: 'mioon', version: packageMetadata.version, sqlite: process.versions.sqlite});
        if (url.pathname === '/api/login' && req.method === 'POST') {
          const input = await body(req, 4096);
          shutdown.signal.throwIfAborted();
          if (!equal(field(input, 'token'), token)) return json(res, 401, {ok: false, error: {code: 'UNAUTHORIZED', message: '访问令牌无效'}});
          res.setHeader('Set-Cookie', [`mioon_session=${token}; HttpOnly; SameSite=Strict; Path=/`, 'wb_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0']);
          return json(res, 200, {ok: true});
        }
        if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/media/')) {
          if (!authenticated(req)) return json(res, 401, {ok: false, error: {code: 'UNAUTHORIZED', message: '请使用本地访问令牌登录'}});
        }
        // The legacy selection document remains untouched in the application
        // library. No production route may read, repair or write it.
        if (url.pathname === '/api/last-project' || url.pathname.startsWith('/api/last-project/')) return json(res, 404, {ok: false, error: {code: 'NOT_FOUND', message: '接口不存在', details: {}, retryable: false}});
        if (await projectEntries.handle(req, res, url)) return;
        if (backgroundHttp(req, res, url)) return;
        const route = parseProjectApiPath(url.pathname);
        if (route) {
          if (url.searchParams.getAll('projectId').some(value => value !== route.projectId)) throw projectIdMismatch(route.projectId);
          if (route.kind === 'other' && route.segments[0] === 'format-upgrade') {
            if (url.search) throw new AppError('VALIDATION_ERROR', '项目格式请求参数无效', 400);
            const readOnly = route.segments.length === 2 && route.segments[1] === 'read-only';
            if (!readOnly && route.segments.length !== 1) return notFound(res);
            const method = readOnly ? 'GET' : 'POST';
            if (req.method !== method) {
              res.setHeader('Allow', method);
              throw new AppError('METHOD_NOT_ALLOWED', '项目格式请求方法无效', 405);
            }
            if (readOnly) return json(res, 200, {ok: true, data: projectEntries.readRegisteredFormat(route.projectId)});
            const parsed = projectFormatUpgradeInputSchema.safeParse(await body(req, 4096));
            checkpoint(shutdown.signal);
            if (!parsed.success) throw new AppError('VALIDATION_ERROR', '项目格式确认参数无效', 400);
            return json(res, 200, {ok: true, data: await projectEntries.upgradeRegisteredFormat(route.projectId, parsed.data.preview)});
          }
          if (await handleProjectHistoryHttp(projects, req, res, url, route)) return;
          let rpcBody: unknown;
          if (route.kind === 'rpc' && req.method === 'POST') {
            rpcBody = await body(req);
            // A partial body can finish after shutdown has retired the manager.
            checkpoint(shutdown.signal);
            if (field(rpcBody, 'operation') === 'project.notes.set') {
              const projectId = field(field(rpcBody, 'input'), 'projectId');
              if (projectId !== undefined && projectId !== route.projectId) throw projectIdMismatch(route.projectId);
              // A retired writer cannot open the project merely to reject it:
              // opening could otherwise create history or automatic backups.
              throw new AppError('UNKNOWN_OPERATION', '未知操作', 404);
            }
            if (isLocalRecordOperation(field(rpcBody, 'operation'))) throw new AppError('VALIDATION_ERROR', '本机记录操作需要应用地址 /api/rpc', 400);
            const operation = field(rpcBody, 'operation');
            if (typeof operation === 'string' && isProjectFormatUpgradePublicOperation(operation)) {
              const input = field(rpcBody, 'input');
              const confirmation = operation === projectFormatUpgradeOperation
                ? projectFormatUpgradePublicSchemas[operation].safeParse(input) : undefined;
              const result = confirmation ?? projectFormatUpgradePublicSchemas[operation].safeParse(input);
              if (!result.success) throw new AppError('VALIDATION_ERROR', '项目格式请求参数无效。', 400);
              if (result.data.projectId !== route.projectId) throw projectIdMismatch(route.projectId);
              if (!readFormat?.allowFormat6) throw new AppError('PROJECT_UPGRADE_UNAVAILABLE', '当前无法升级项目格式。', 409);
              const lease = await projects.acquire(route.projectId, 'request').catch(error => {
                if (error instanceof AppError && (error.code === 'PROJECT_LOCKED'
                    || error.code === 'PROJECT_UNAVAILABLE' && field(error.details, 'reason') === 'PROJECT_LOCKED')) {
                  throw projectFormatUpgradeInUse();
                }
                throw error;
              });
              try {
                checkpoint(lease.signal);
                if (lease.host.recovery) throw new AppError('PROJECT_HISTORY_DIVERGED', '请先处理本机记录。', 409);
                const current = readFormat6UpgradeStatus(lease.host.store, result.data.requestId);
                if (!confirmation?.success) return json(res, 200, {ok: true, data: current});
                if (current.status === 'unknown') {
                  assertFormatUpgradeWindow(projects, route.projectId, 0);
                  assertUpgradeMutationAllowed();
                }
                const {confirm: _confirm, ...confirmed} = confirmation.data;
                return json(res, 200, {ok: true, data: confirmFormat6OnDemand(lease.host.store, confirmed)});
              } finally { lease.release(); }
            }
          }
          const lease = await projects.acquire(route.projectId, 'request');
          activeProjectId = route.projectId;
          relocate = lease.host.relocate;
          const revoked = () => { if (!res.writableEnded) res.destroy(); };
          const release = () => { res.off('finish', release); res.off('close', release); lease.signal.removeEventListener('abort', revoked); lease.release(); };
          lease.signal.addEventListener('abort', revoked, {once: true});
          res.once('finish', release); res.once('close', release);
          if (lease.signal.aborted) revoked();
          if (res.destroyed || res.writableEnded || req.aborted) { release(); return; }
          if (!await lease.host.runtime.handle({req, res, url, route, signal: lease.signal, ...(route.kind === 'rpc' && req.method === 'POST' ? {rpcBody} : {})})) notFound(res);
          return;
        }
        if (url.pathname.startsWith('/api/projects/')) return notFound(res);
        if (await covers(req, res, url)) return;
        if (await appAgentHttp(req, res, url)) return;
        if (await handleUserRulesHttp({req,res,url,rules:userRules,signal:shutdown.signal})) return;
        if (url.pathname === '/api/agent/diagnostics') {
          const id = url.searchParams.get('projectId');
          // The synchronous lease admission must not wait for an exclusive
          // close and then reopen a project merely for diagnostics.
          const lease = id !== null && projects.status(id)?.state === 'open' ? projects.tryAcquireOpen(id, 'request') : null;
          try { await (lease && !lease.host.recovery ? lease.host.runtime.project.agentDiagnosticsHttp : appDiagnostics)(req, res, url); }
          finally { lease?.release(); }
          return;
        }
        if (await app.modelListHttp(req, res, url)) return;
        if (url.pathname === '/api/agent/settings') {
          try {
            const context = {selfPort: listeningPort()};
            if (req.method === 'GET') return json(res, 200, {ok: true, data: sanitizeAgentSettingsResult(await app.agentSettings.get(context))});
            if (req.method === 'PUT') {
              let input;
              try { input = await body(req, MAX_AGENT_SETTINGS_BYTES); }
              catch (error) { return json(res, field(error, 'status') === 413 ? 413 : 400, {ok: false, error: {code: 'AGENT_SETTINGS_VALIDATION', message: 'Agent 设置请求过大或 JSON 格式无效。', details: {}, retryable: false}}); }
              shutdown.signal.throwIfAborted();
              return json(res, 200, {ok: true, data: sanitizeAgentSettingsResult(await app.agentSettings.put(input, context))});
            }
            res.setHeader('Allow', 'GET, PUT'); return json(res, 405, {ok: false, error: {code: 'METHOD_NOT_ALLOWED', message: '请使用 GET 或 PUT'}});
          } catch (error) { const safe = sanitizeAgentSettingsError(error); return json(res, safe.status, {ok: false, error: {code: safe.code, message: safe.message, details: {}, retryable: false}}); }
        }
        if (url.pathname === '/api/images/settings' || url.pathname === '/api/images/custom-settings') { await app.imageHttp(req, res, url); return; }
        if (await app.comfyHttp(req, res, url) || await app.videoHttp(req, res, url)) return;
        if (url.pathname === '/api/workspace-info' && req.method === 'GET') return json(res, 200, {ok: true, data: await readApplicationWorkspaceInfo({directories, view:workspaceInfoView(url.searchParams), channel, version: packageMetadata.version, tools: {ffmpeg: mediaExecutable('ffmpeg'), ffprobe: mediaExecutable('ffprobe')}, signal: shutdown.signal})});
        if (url.pathname === '/api/media-tools/check' && req.method === 'POST') {
          const input = await body(req, 64);
          if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length) throw new AppError('VALIDATION_ERROR', '工具检测不接受路径或命令参数。', 400);
          return json(res, 200, {ok: true, data: await inspectMediaTools({ffmpeg: mediaExecutable('ffmpeg'), ffprobe: mediaExecutable('ffprobe')}, {execute: runMedia, signal: shutdown.signal})});
        }
        if (url.pathname === '/api/ui-preferences') {
          if (req.method === 'GET') return json(res, 200, {ok: true, data: app.ui.get()});
          if (req.method === 'PUT') return json(res, 200, {ok: true, data: app.ui.put(await body(req, 8192))});
          res.setHeader('Allow', 'GET, PUT'); return json(res, 405, {ok: false, error: {code: 'METHOD_NOT_ALLOWED', message: '请使用 GET 或 PUT'}});
        }
        if (url.pathname === '/api/ui-preferences/opened' && req.method === 'POST') {
          const input = await body(req, 1024);
          if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).join() !== 'projectId') throw new AppError('VALIDATION_ERROR', '项目打开记录参数无效', 400);
          const id = field(input, 'projectId');
          app.ui.markOpened(id);
          const preferences = app.ui.get();
          if (typeof id === 'string') {
            const entry = appLibrary.registry.get(id), lastOpenedAt = preferences.recentOpened[id];
            if (entry && lastOpenedAt) appLibrary.registry.upsert({...entry, lastOpenedAt});
          }
          return json(res, 200, {ok: true, data: preferences});
        }
        const preferences = /^\/api\/workspace-preferences\/([^/]+)$/u.exec(url.pathname);
        if (preferences) {
          let id: string;
          try { id = decodeURIComponent(preferences[1]!); } catch { throw new AppError('VALIDATION_ERROR', '项目 ID 无效', 400); }
          if (req.method === 'GET') return json(res, 200, {ok: true, data: app.preferences.get(id)});
          if (req.method === 'PUT') {
            const input = await body(req, MAX_WORKSPACE_PREFERENCES_BYTES);
            const record = input !== null && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : undefined;
            return json(res, 200, {ok: true, data: app.preferences.put(id, input, {signal: shutdown.signal})});
          }
          res.setHeader('Allow', 'GET, PUT'); return json(res, 405, {ok: false, error: {code: 'METHOD_NOT_ALLOWED', message: '请使用 GET 或 PUT'}});
        }
        if (url.pathname === '/api/rpc' && req.method === 'POST') {
          const input = await body(req) as Record<string, unknown>;
          if (!input || typeof input.operation !== 'string') throw new AppError('VALIDATION_ERROR', '缺少 operation', 400);
          const data = await callObservedRpc(req, res, rpc, input.operation, isLocalRecordOperation(input.operation) ? input.input : input.input || {});
          if (!res.destroyed && !res.writableEnded) json(res, 200, {ok: true, data});
          return;
        }
        if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/media/') || req.method !== 'GET') return notFound(res);
        const requested = decodeURIComponent(url.pathname);
        if (requested.includes('..') || requested.includes('\\')) { res.writeHead(400).end(); return; }
        const file = path.join(dist, requested === '/' ? 'index.html' : requested);
        if (!file.startsWith(dist + path.sep) && file !== dist) { res.writeHead(403).end(); return; }
        await files.send(req, res, {file, fallbackFile: path.join(dist, 'index.html'), headers: selected => ({
          'Content-Type': ({'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png'} as Readonly<Record<string, string>>)[path.extname(selected)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache',
        })});
      } catch (caught) {
        let error = caught;
        if (relocate && activeProjectId && (isDatabaseMovedError(error) || field(error, 'code') === 'PROJECT_FILE_MOVED')) { relocate(); error = projectFileMoved(activeProjectId); }
        if (res.destroyed || res.writableEnded) return;
        if (res.headersSent) { res.destroy(); return; }
        const status = typeof field(error, 'status') === 'number' ? field(error, 'status') as number : 500;
        if (status === 500) console.error('TEMP_SERVER500', error);
        json(res, status, {ok: false, error: {code: field(error, 'code') || 'INTERNAL_ERROR', message: status !== 500 ? field(error, 'message') : '操作失败，请检查输入或后端状态', details: field(error, 'details') || {}, retryable: false}});
      }
    };
    const restored = await manager.restore();
    backgroundTasks.acceptRestore(restored);
    server = http.createServer(handle);
    await new Promise<void>((resolve, reject) => { server!.once('error', reject); server!.listen(port, '127.0.0.1', resolve); });
    const actualPort = listeningPort();
    for (const hostname of ['127.0.0.1', 'localhost']) { hosts.add(`${hostname}:${actualPort}`); origins.add(`http://${hostname}:${actualPort}`); }
    let closing: Promise<void> | undefined;
    const close = (): Promise<void> => closing ??= (async () => {
      shutdown.abort();
      backgroundTasks.stop();
      const drain = new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
      const force = setTimeout(() => server?.closeAllConnections(), 3000); force.unref();
      try {
        await boundedShutdown(Promise.all([projects.closeAll(), files.close(), drain, backups.drain(), copies.drain(), trash.drain(), catalogClient.drain?.()]), 'SERVER_STOP_TIMEOUT');
        await boundedShutdown(Promise.all([terminateMediaProcesses({signal: shutdown.signal}).then(assertMediaTerminated), app.close()]), 'SERVER_STOP_TIMEOUT');
      } finally { clearTimeout(force); }
      appLibrary.close();
      if (!lock.release()) throw new Error('Application lock cleanup could not be confirmed');
    })();
    return {url: `http://127.0.0.1:${actualPort}`, port: actualPort, token, tokenFile, dataDir: root, projectEntries: projectEntries.control,
      close};
  } catch (error) {
    shutdown.abort(); catalogClient.close(); background?.stop(); server?.closeAllConnections();
    const drain = server?.listening ? new Promise<void>(resolve => server!.close(() => resolve())) : Promise.resolve();
    await boundedShutdown(Promise.all([drain, manager?.closeAll(), files.close(), drainBackups?.(), drainCopies?.(), drainTrash?.(), catalogClient.drain?.()]), 'SERVER_STOP_TIMEOUT');
    await boundedShutdown(Promise.all([terminateMediaProcesses({signal: shutdown.signal}).then(assertMediaTerminated), application?.close()]), 'SERVER_STOP_TIMEOUT');
    library?.close(); lock.release(); throw error;
  }
}
