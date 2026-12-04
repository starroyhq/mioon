import {createHash, randomUUID} from 'node:crypto';
import {AsyncLocalStorage} from 'node:async_hooks';
import {realpathSync} from 'node:fs';
import path from 'node:path';
import {AppError} from '../../contracts/src/app-error.ts';
import {assetImportSchema, assetMediaRecordSchema, toAssetMediaDto} from '../../contracts/src/asset-media.ts';
import {projectOutputPublicationProofSchema} from '../../contracts/src/project-output-publication.ts';
import {publishProjectOutput,inspectProjectOutput,assertPublishedProjectOutput,markProjectOutputRegistered,registerVerifiedProjectOutputs,discardUnregisteredFatOutput,needsProjectOutputPreparationReplay,isProjectOutputCompanionConflict} from './project-output-publication.ts';
import type {PublishedProjectOutput,ProjectOutputOwner,ProjectOutputPublicationProof} from './project-output-publication.ts';
import {projectMediaPath} from '../../contracts/src/project-file.ts';
import {ensurePrivateDirectory, readPrivateFile, writePrivateFileAtomic} from '../../contracts/src/private-storage.ts';
import {createProjectAssetReferenceServices} from './project-asset-references.ts';
import type {OutsidePathConfirmationStore} from './app-db/stores.ts';
import {isProjectStore} from './project-file/store.ts';
import {assertProjectStore} from './store-runtime.ts';
import type {ProjectStore} from './project-file/store.ts';
import {probe} from './media.ts';
import {createPreparedMediaFileFence} from './prepared-media-file.ts';
import {decodeMediaUpload} from './media-upload.ts';
import {checkMediaStatus, computeFullSha256} from './media-reference/index.ts';
import {isAppLibraryHeld} from './app-db/connection.ts';
import {isProjectFileHeld} from './project-file/held-files.ts';
import {isFileInDirectory, isInsideRealDirectory, resolveReferencePath} from './media-reference/paths.ts';
import {taskEffectOrigin} from './agent/task-effects-v2.ts';
import {mioTable} from './agent/mio-table-layout.ts';
import {checkpoint} from './operation-lifecycle.ts';
import type {ManagedAssetImportOptions} from './managed-asset-import.ts';
import {readMioTargetRevision} from './agent/mio-target-revisions.ts';
import type {MediaFile} from './media-reference/index.ts';
import type {ProbeResult} from './media-probe.ts';

type Row = Record<string, unknown>;
const object = (v: unknown): v is Row => v !== null && typeof v === 'object' && !Array.isArray(v);
const extensions: Readonly<Record<string, string>> = {'image/png':'png','image/jpeg':'jpg','image/webp':'webp','video/mp4':'mp4','video/webm':'webm','audio/wav':'wav','audio/mpeg':'mp3','audio/mp4':'m4a'};
function conflict(): never {throw new AppError('IDEMPOTENCY_CONFLICT', '同一请求 ID 已用于不同内容', 409);}
const importsInFlight = new WeakMap<ProjectStore, Map<string, Promise<unknown>>>();

export interface ReferencedAssetFilePreparation {readonly media: MediaFile; readonly metadata: ProbeResult; readonly assertCurrent: () => void}
export interface ReferencedAssetProjectImportContext {
  readonly store: ProjectStore; readonly inputDigest: string;
  beforeEffect(): void; preparedFile(value: ReferencedAssetFilePreparation): void; preparedAsset(value: Row): void;
  reused(asset: Row, receipt: Row): void; createdInside(asset: Row, receipt: Row): void;
}
const projectImportContexts = new AsyncLocalStorage<ReferencedAssetProjectImportContext>();
/** Trusted private bridge; no RPC input or environment can choose this context. */
export function withReferencedAssetProjectImportContext<T>(context: ReferencedAssetProjectImportContext, execute: () => T): T {
  assertProjectStore(context.store); return projectImportContexts.run(context, execute);
}
function referencedAssetProjectImportContext(store: ProjectStore, inputDigest: string): ReferencedAssetProjectImportContext | undefined {
  const context = projectImportContexts.getStore();
  if (context && (context.store !== store || context.inputDigest !== inputDigest)) throw new AppError('AGENT_TASK_INVALID_TARGET', '项目导入上下文无效', 409);
  return context;
}
/** The ordinary writer and trusted project preparation share exactly the same
 * S1 reference, probe and stream checks. This function never registers assets. */
export async function prepareReferencedAssetImportFile(store: ProjectStore, file: string, options: {
  assetId: string; outsidePaths: Pick<OutsidePathConfirmationStore, 'list'>; signal?: AbortSignal; beforeEffect: () => void; declared?: string;
}): Promise<ReferencedAssetFilePreparation> {
  const {signal, beforeEffect, outsidePaths, assetId, declared} = options;
  const references = createProjectAssetReferenceServices(store, {outsidePaths});
  const prepared = await references.referenceForImport(file, {signal, beforeEffect}); beforeEffect();
  if (declared && declared !== prepared.type.mimeType) throw new AppError('INVALID_MEDIA', '文件类型与实际内容不符');
  const sourceFence = createPreparedMediaFileFence(store, prepared.file, {assetId, outsidePaths, beforeEffect});
  const access = {projectDir: store.projectDir, projectFile: store.projectFile,
    mayReadOutside: (candidate: string) => outsidePaths.list(store.projectId).some(value => isFileInDirectory(value.directory, candidate)),
    isHeld: (identity: {dev: string; ino: string}) => isProjectFileHeld(identity) || isAppLibraryHeld(identity)};
  const metadata = await probe(prepared.file, {signal, beforeEffect: sourceFence}); sourceFence();
  const status = await checkMediaStatus(access, prepared.reference, {signal, beforeEffect: sourceFence}); sourceFence();
  if (status.status !== 'online' || !status.readable) throw new AppError('MEDIA_CHANGED_DURING_READ', '读取期间素材已变化', 409, {assetId, reason: null});
  if (prepared.reference.fullSha256) await computeFullSha256(access, prepared.reference, {signal, beforeEffect: sourceFence});
  sourceFence();
  if (prepared.type.kind === 'audio' ? (!metadata.hasAudio || metadata.hasVideo || !(metadata.duration > 0)) : !metadata.hasVideo) throw new AppError('INVALID_MEDIA', '无法解码素材或媒体类型不符');
  return {media: prepared, metadata, assertCurrent: sourceFence};
}

/** Project imports have one location: a reference. Upload publications are
 * exclusive and are never removed on failure; only registered assets are served.
 * The private receipt binds a request before any project-file effect. */
export function createReferencedAssetImportHandler(store: ProjectStore, options: ManagedAssetImportOptions & {outsidePaths: OutsidePathConfirmationStore}) {
  assertProjectStore(store);
  const receipts = path.join(store.tempDir, 'asset-imports');
  ensurePrivateDirectory(receipts, {create: true});
  // RPC and trusted chooser requests can use different handler instances for
  // the same owner. Serialize their shared durable receipt across both paths.
  const running = importsInFlight.get(store) ?? new Map<string, Promise<unknown>>();
  importsInFlight.set(store, running);
  return (raw: Row, context: {signal?: AbortSignal} = {}): Promise<unknown> => {
    const input = assetImportSchema.parse(raw);
    const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const projectImport = referencedAssetProjectImportContext(store, digest);
    const importOrigin = taskEffectOrigin();
    const replayKey = input.requestId ?? (importOrigin?.importHandle ? `selected:${importOrigin.importHandle}` : undefined);
    const key = replayKey ? createHash('sha256').update(replayKey).digest('hex') : randomUUID();
    let activeAssetId: string | undefined;
    let effectFailure: unknown;
    let discardUpload: (() => Promise<void>) | undefined;
    const normalize = async (error: unknown): Promise<never> => {
      try {await discardUpload?.();}
      catch (rollback) {if (isProjectOutputCompanionConflict(rollback)) throw rollback;}
      if (error === effectFailure && effectFailure !== undefined) throw error;
      if (error instanceof AppError) {
        if (activeAssetId && ['MEDIA_MISSING', 'MEDIA_CHANGED', 'MEDIA_NOT_MEDIA', 'MEDIA_OUTSIDE_NOT_CONFIRMED', 'MEDIA_CHANGED_DURING_READ'].includes(error.code)) {
          const details = object(error.details) ? error.details : {};
          const reason = error.code === 'MEDIA_OUTSIDE_NOT_CONFIRMED' || error.code === 'MEDIA_CHANGED_DURING_READ' ? null :
            typeof details.reason === 'string' ? details.reason : error.code === 'MEDIA_MISSING' ? 'not-found' : 'content';
          throw new AppError(error.code, error.message, error.status, {assetId: activeAssetId, reason});
        }
        throw error;
      }
      if (object(error) && (error.code === 'PROJECT_STORE_UNVERIFIED' || error.terminationUnconfirmed || typeof error.code === 'string' && error.code.startsWith('AGENT_TASK_'))) throw error;
      checkpoint(context.signal ?? options.signal);
      throw new AppError('INVALID_MEDIA', '无法读取或解码素材，请检查文件');
    };
    const execute = async (): Promise<unknown> => {
      const signal = context.signal ?? options.signal, origin = importOrigin;
      let admittedProject: {createdAt: unknown} | undefined;
      const fence = (): void => {
        checkpoint(signal);
        try {assertProjectStore(store); options.beforeEffect(); origin?.beforeEffect(); projectImport?.beforeEffect();}
        catch (error) {effectFailure = error; throw error;}
        if (!isProjectStore(store) || store.projectId !== input.projectId) throw new AppError('NOT_FOUND', '找不到项目', 404);
        // Recheck the physical row after native awaits: a lookup by SQL id
        // alone does not prove that its JSON still belongs to the admitted owner.
        const row: unknown = store.db.prepare("SELECT id,CASE WHEN typeof(data)='text' AND length(CAST(data AS BLOB)) BETWEEN 1 AND 16384 THEN data END AS data FROM projects WHERE id=?").get(input.projectId);
        if (row === undefined && !admittedProject) options.required('projects', input.projectId);
        let project: unknown;
        try {project = object(row) && typeof row.data === 'string' ? JSON.parse(row.data) as unknown : undefined;} catch {project = undefined;}
        if (!object(row) || !object(project) || row.id !== input.projectId || project.id !== row.id ||
            admittedProject && project.createdAt !== admittedProject.createdAt) throw new AppError('INVALID_MEDIA', '素材或项目身份已改变', 409);
        admittedProject ??= {createdAt: project.createdAt};
        options.required('projects', input.projectId);
      };
      fence();
      const receiptFile = path.join(receipts, `${key}.json`);
      const saved = readPrivateFile(receiptFile, {root: receipts, allowMissing: true, maxBytes: 32 * 1024, encoding: 'utf8'});
      let receipt: Row;
      if (saved !== null) {
        const value: unknown = JSON.parse(String(saved));
        if (!object(value)) conflict();
        if (value.version !== 1 || value.projectId !== store.projectId || typeof value.assetId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u.test(value.assetId) || !Number.isSafeInteger(value.attempt) || Number(value.attempt)<0 || Number(value.attempt)>16 || value.digest !== digest) conflict();
        receipt = value;
      } else {
        receipt = {version: 1, projectId: store.projectId, assetId: randomUUID(), digest, attempt: 0, phase: 'intent'};
        writePrivateFileAtomic(receiptFile, JSON.stringify(receipt), {root: receipts, maxBytes: 32 * 1024});
      }
      const assetId = String(receipt.assetId);
      const rememberUpload = (proof: ProjectOutputPublicationProof): void => {
        if (proof.projectId !== store.projectId || proof.assetId !== assetId || proof.targetKind !== 'assets' ||
            proof.owner.kind !== 'import' || proof.owner.id !== assetId || proof.owner.requestId !== (replayKey ?? assetId) ||
            proof.owner.inputHash !== digest) conflict();
        discardUpload = () => discardUnregisteredFatOutput(store, proof, () => {
          delete receipt.asset;
          receipt.phase = 'intent';
          writePrivateFileAtomic(receiptFile, JSON.stringify(receipt), {root: receipts, maxBytes: 32 * 1024});
        });
      };
      activeAssetId = assetId;
      const existing: unknown = store.get('assets', assetId);
      if (existing) {
        if (!object(existing) || existing.projectId !== store.projectId) conflict();
        projectImport?.reused(existing, receipt);
        return existing;
      }
      const refuseRetiredPath = (): void => {
        if ('sourcePath' in input && (receipt.phase === 'registered' || readMioTargetRevision(store.db, store.projectId, 'asset', assetId) !== undefined)) {
          throw new AppError('IDEMPOTENCY_CONFLICT', '原请求的素材登记已移除，不能重新创建', 409);
        }
      };
      refuseRetiredPath();
      let asset: Row;
      let publication:PublishedProjectOutput|undefined;
      if (object(receipt.asset) && !('sourcePath' in input)) {
        const proof = projectOutputPublicationProofSchema.safeParse(receipt.asset.publication);
        if (proof.success) {
          rememberUpload(proof.data);
          if (receipt.phase === 'prepared' && await needsProjectOutputPreparationReplay(store, proof.data, {signal,beforeEffect:fence})) {
            fence();
            delete receipt.asset;
            receipt.phase = 'intent';
            writePrivateFileAtomic(receiptFile, JSON.stringify(receipt), {root: receipts, maxBytes: 32 * 1024});
          }
        }
      }
      if (object(receipt.asset)) {
        asset = receipt.asset;
        projectImport?.preparedAsset(asset);
        const reference = assetMediaRecordSchema.parse(Object.fromEntries(Object.entries(asset).filter(([key]) => key !== 'url'))).reference;
        const local = resolveReferencePath(store.projectDir, reference);
        if (!local) throw new AppError('MEDIA_MISSING', '素材文件不可用', 404, {assetId, reason: 'other-platform'});
        const permission = (): void => {
          fence();
          if (!isInsideRealDirectory(realpathSync(store.projectDir), realpathSync(local)) &&
              !options.outsidePaths.list(store.projectId).some(value => isFileInDirectory(value.directory, realpathSync(local)))) throw new AppError('MEDIA_OUTSIDE_NOT_CONFIRMED', '素材目录尚未确认', 403, {assetId, reason: null});
        };
        const access = {projectDir: store.projectDir, projectFile: store.projectFile,
          mayReadOutside: (candidate: string) => options.outsidePaths.list(store.projectId).some(value => isFileInDirectory(value.directory, candidate)),
          isHeld: (identity: {dev: string; ino: string}) => isProjectFileHeld(identity) || isAppLibraryHeld(identity)};
        const state = await checkMediaStatus(access, reference, {signal, beforeEffect: permission}); permission();
        if (state.status !== 'online' || !state.readable) throw new AppError('MEDIA_CHANGED', '素材与已接受的导入不一致', 409, {assetId, reason: 'content'});
        if (reference.fullSha256) await computeFullSha256(access, reference, {signal, beforeEffect: permission});
      } else {
        let file: string;
        let declared: string | undefined;
        if ('sourcePath' in input) file = input.sourcePath;
        else {
          declared = input.mimeType;
          const bytes = decodeMediaUpload(input.dataBase64, declared);
          const stage = path.join(receipts, `${assetId}.${extensions[declared]}`);
          const owner:ProjectOutputOwner={kind:'import',id:assetId,requestId:replayKey??assetId,inputHash:digest};
          const savedPublication=await inspectProjectOutput(store,{owner,assetId},{signal,beforeEffect:fence});fence();
          if(!savedPublication){
            const priorStage=readPrivateFile(stage,{root:receipts,maxBytes:30*1024*1024,allowMissing:true});
            if(priorStage!==null&&(!Buffer.isBuffer(priorStage)||!priorStage.equals(bytes)))throw new AppError('INVALID_MEDIA','已接受上传的私有暂存已改变',409);
            if(priorStage===null)writePrivateFileAtomic(stage,bytes,{root:receipts,maxBytes:30*1024*1024,replace:false});
            const decoded=await probe(stage,{signal,beforeEffect:fence});fence();
            if(declared.startsWith('audio/')?(!decoded.hasAudio||decoded.hasVideo||!(decoded.duration>0)):!decoded.hasVideo)throw new AppError('INVALID_MEDIA','无法解码素材或媒体类型不符');
          }
          publication=await publishProjectOutput(store,{owner,assetId,targetKind:'assets',stageFile:stage,mimeType:declared,sha256:createHash('sha256').update(bytes).digest('hex'),sizeBytes:bytes.length,displayName:input.name},{signal,beforeEffect:fence});
          rememberUpload(publication.publication);fence();
          file=path.join(store.projectDir,publication.relativePath);
        }
        const preparation = await prepareReferencedAssetImportFile(store, file, {assetId, outsidePaths: options.outsidePaths, signal, beforeEffect: fence, ...(declared ? {declared} : {})}); fence();
        const {media: prepared, metadata} = preparation;
        projectImport?.preparedFile(preparation);
        asset = {id: assetId, projectId: store.projectId, name: input.name ?? path.basename(file).slice(0,200).replace(/[\uD800-\uDBFF]$/u,''), mimeType: prepared.type.mimeType,
          reference: prepared.reference, referenceRevision: 1, sizeBytes: prepared.reference.sizeBytes, sha256: prepared.reference.fullSha256,
          ...(publication?{publication:publication.publication}:{}),
          width: metadata.width, height: metadata.height, duration: metadata.duration, hasVideo: metadata.hasVideo, hasAudio: metadata.hasAudio,
          url: projectMediaPath(store.projectId, assetId), provenance: 'user-import', createdAt: options.now()};
        receipt.asset = asset; receipt.phase = 'prepared';
        writePrivateFileAtomic(receiptFile, JSON.stringify(receipt), {root: receipts, maxBytes: 32 * 1024});
      }
      const {url: _url, ...record} = asset;
      assetMediaRecordSchema.parse(record);
      if (asset.id !== assetId || asset.projectId !== store.projectId) conflict();
      fence();
      const proof = projectOutputPublicationProofSchema.safeParse(asset.publication);
      const commit = () => store.tx(() => {
        fence();
        if (projectImport) {
          const current = store.get('assets', assetId);
          if (current) {if (!object(current) || current.projectId !== store.projectId) conflict(); projectImport.reused(current, receipt); return current;}
        }
        refuseRetiredPath();
        if (proof.success) assertPublishedProjectOutput(store, proof.data, {signal, beforeEffect: fence});
        const value = store.put('assets', asset);
        if (origin?.importHandle) {
          const changed = store.db.prepare(`UPDATE ${mioTable(store.db, 'imports')} SET status='imported',assetId=? WHERE id=? AND projectId=? AND status='importing'`).run(assetId, origin.importHandle, store.projectId);
          if (changed.changes !== 1) throw new AppError('AGENT_TASK_UNKNOWN_RESULT', '导入受理记录已改变', 409);
        }
        if (projectImport) try {projectImport.createdInside(value, receipt);} catch (error) {effectFailure = error; throw error;}
        // The Mio transaction observer records this result before the outer
        // RPC projection. Give it the same path-free asset DTO, not a reference
        // whose path its older narrow projector would merely remove.
        return origin?.importHandle ? toAssetMediaDto(value) : value;
      });
      const register = () => {
        const result = commit();
        fence(); receipt.phase = 'registered';
        writePrivateFileAtomic(receiptFile, JSON.stringify(receipt), {root: receipts, maxBytes: 32 * 1024});
        return proof.success ? markProjectOutputRegistered(store, proof.data, {signal, beforeEffect: fence}).then(() => result) : result;
      };
      return proof.success ? registerVerifiedProjectOutputs(store, {signal, beforeEffect: fence}, register) : register();
    };
    const pending = running.get(key);
    if (pending) return pending.then(() => execute()).catch(normalize);
    const operation = execute().catch(normalize); running.set(key, operation);
    void operation.finally(() => {if (running.get(key) === operation) running.delete(key);}).catch(() => {});
    return operation;
  };
}
