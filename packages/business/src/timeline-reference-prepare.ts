import {isDeepStrictEqual} from 'node:util';
import {readBoundedProjectAsset, validAssetLocator} from './asset-reference-record.ts';
import {readTimelineStorage, timelineStorageChanged} from './project-file/timeline-storage.ts';
import type {DatabaseSync} from 'node:sqlite';
import {AppError} from '../../contracts/src/app-error.ts';
import {admitProjectAssetSource, isProjectAssetHashPreparing, prepareProjectAssetHash, registeredProjectStore, validatedProjectAssetSource} from './project-media-storage.ts';
import {sameManagedFile} from './managed-media.ts';
import type {VerifiedManagedSource} from './managed-media.ts';

/** The consumers use decoder metadata and the persisted locator, not asset
 * names or unrelated rows. Keep the reference revision even for equal bytes. */
function sourceRecord(asset: Record<string, unknown>) {
 const {id, projectId, sizeBytes, sha256, mimeType, duration, width, height, hasAudio, hasVideo,
  reference, referenceRevision, relativePath} = asset;
 return {id, projectId, sizeBytes, sha256, mimeType, duration, width, height, hasAudio, hasVideo,
  reference, referenceRevision, relativePath};
}

/** Only this timeline's bounded dependency set is prepared. Pure history and
 * coherent-snapshot readers continue to perform SQLite reads only. */
export async function prepareTimelineReferenceHashes(store: {db: DatabaseSync; root: string}, projectId: string,
 {signal, beforeEffect, clipId, maxBytes = 512 * 1024 * 1024, totalBytes = 1024 * 1024 * 1024, onBytes, validateSelection, preflight = false}: {signal?: AbortSignal; beforeEffect?: () => void; clipId?: string; maxBytes?: number; totalBytes?: number; onBytes?: (bytes:number)=>void; validateSelection?:(timeline:Record<string,unknown>)=>void; preflight?: boolean} = {}): Promise<{preparedBytes:number; preparedSources: ReadonlyMap<string, VerifiedManagedSource>}> {
 const preparedSources = new Map<string, VerifiedManagedSource>();
 const owner = registeredProjectStore(store.root);
 if (!owner) return {preparedBytes:0, preparedSources};
 if (owner.db !== store.db || owner.projectId !== projectId || store.db.isTransaction) throw new TypeError('Timeline reference preparation requires its exact owner outside a transaction');
 const before = readTimelineStorage(store.db, projectId);
 if (!before) return {preparedBytes:0, preparedSources};
 const value: unknown = before.timeline;
 if (!value || typeof value !== 'object' || !('projectId' in value) || value.projectId !== projectId || !('clips' in value) || !Array.isArray(value.clips) || value.clips.length > 100) throw new AppError('TIMELINE_SOURCE_UNAVAILABLE', '时间线素材不可用', 409);
 validateSelection?.(value as Record<string,unknown>);
 const ids = new Set<string>();
 for (const clip of value.clips) {
  if (!clip || typeof clip !== 'object' || typeof clip.id !== 'string') throw new AppError('TIMELINE_SOURCE_UNAVAILABLE', '时间线素材不可用', 409);
  // A format-5 placeholder deliberately has no source. Whole-timeline audio
  // readers skip it; render/export admission reports it as a named blocker
  // before media preparation. Never admit an arbitrary null id as a placeholder.
  if ((clip as {assetId?: unknown}).assetId === null && (clip as {sourceState?: unknown}).sourceState === 'placeholder') continue;
  if (typeof clip.assetId !== 'string') throw new AppError('TIMELINE_SOURCE_UNAVAILABLE', '时间线素材不可用', 409);
  if (clipId === undefined || clip.id === clipId) ids.add(clip.assetId);
 }
 const stale: () => never = () => {throw new AppError(preflight ? 'PREFLIGHT_STALE' : 'TIMELINE_SOURCE_UNAVAILABLE', '检查期间时间线已有变化', 409);};
 const unavailable: () => never = () => {throw new AppError('TIMELINE_SOURCE_UNAVAILABLE','时间线素材不可用',409);};
 const readAsset = (id: string): Record<string, unknown> | undefined =>
  before.format5 ? readBoundedProjectAsset(store.db, projectId, id) : owner.get('assets', id) as Record<string, unknown> | undefined;
 const expectedSources = new Map<string, ReturnType<typeof sourceRecord>>();
 const admittedFiles = new Map<string, Pick<VerifiedManagedSource, 'file' | 'info'>>();
 if (before.format5) {
  for (const id of ids) {
   const asset = readAsset(id);
   if (!asset) unavailable();
   expectedSources.set(id, sourceRecord(asset));
  }
 }
 const checkAsset = (id: string, asset: Record<string, unknown> | undefined): void => {
  if (before.format5 && (!asset || !isDeepStrictEqual(sourceRecord(asset), expectedSources.get(id)))) stale();
 };
 let expectedStamp = before.stamp;
 const checkTimeline = () => {
  const current = readTimelineStorage(store.db, projectId);
  if (!current || before.raw !== current.raw || before.format5 !== current.format5 ||
   !before.format5 && timelineStorageChanged({...before, stamp: expectedStamp}, current)) return stale();
  return current.stamp ?? undefined;
 };
 let total = 0, preparedBytes = 0;
 for (const id of ids) {
  signal?.throwIfAborted(); beforeEffect?.();
  const asset = readAsset(id);
  checkAsset(id, asset);
  if (!asset || asset.projectId !== projectId) unavailable();
  if (preflight && isProjectAssetHashPreparing(owner, id)) throw new AppError('PREFLIGHT_BUSY', '素材还在准备。', 409);
  if(asset.sha256===null){
   const {sizeBytes, mimeType} = asset;
   if(typeof sizeBytes!=='number'||!Number.isSafeInteger(sizeBytes)||sizeBytes<1||sizeBytes>maxBytes||total+sizeBytes>totalBytes)throw new AppError('PREFLIGHT_BUDGET','素材完整哈希超出本次检查预算',409);
   total+=sizeBytes;
   if(mimeType!=='video/mp4'&&mimeType!=='video/webm')unavailable();
   try {
    const prepared = await prepareProjectAssetHash(store.root, id, {signal, beforeEffect, maxBytes,
     retainSource: preflight || before.format5, ...(before.format5 ? {beforeCommit: checkTimeline}
      : {expectedContentStamp: expectedStamp ?? undefined}),
     onBytes: bytes => {preparedBytes+=bytes;if(preparedBytes>totalBytes)throw new AppError('PREFLIGHT_BUDGET','素材完整哈希超出本次检查预算',409);onBytes?.(bytes);}});
    if (preflight && prepared.source) preparedSources.set(id, prepared.source);
    expectedStamp = prepared.contentStamp;
    if (before.format5) {
     expectedSources.set(id, sourceRecord(prepared.asset));
     admittedFiles.set(id, prepared.source ?? validatedProjectAssetSource(store.root, prepared.asset));
    }
   } catch (error) {
    if ((error as {code?: string})?.code === 'PREFLIGHT_STALE') stale();
    throw error;
   }
  }else{
   const admitted = await admitProjectAssetSource(store.root,id,{signal,beforeEffect});
   if (before.format5) admittedFiles.set(id, admitted);
  }
 }
 signal?.throwIfAborted(); beforeEffect?.();
 checkTimeline();
 // Nothing after this fence awaits media. Compare the same records and files
 // that were admitted, allowing only our own exact asset hash CAS above.
 for (const [id, admitted] of admittedFiles) {
  const current = readAsset(id);
  if (!current) stale();
  checkAsset(id, current);
  const source = validatedProjectAssetSource(store.root, current);
  if (source.file !== admitted.file || !sameManagedFile(source.info, admitted.info)) stale();
 }
 return {preparedBytes, preparedSources};
}


/** A bounded, SQLite-only branch decision. Invalid records are left to each
 * operation's existing validator, preserving its refusal/error precedence. */
export function hasSampledTimelineReferences(store:{db:DatabaseSync;root:string},projectId:string,clipId?:string):boolean {
 if(!registeredProjectStore(store.root))return false;
 const stored=readTimelineStorage(store.db,projectId);
 const timeline:unknown=stored?.timeline;
 if(!timeline||typeof timeline!=='object'||!('clips' in timeline)||!Array.isArray(timeline.clips)||timeline.clips.length>100)return false;
 for(const clip of timeline.clips){
  if(!clip||typeof clip!=='object'||typeof clip.id!=='string'||typeof clip.assetId!=='string'||clipId!==undefined&&clip.id!==clipId)continue;
  const source=store.db.prepare("SELECT CASE WHEN typeof(data)='text' AND length(CAST(data AS BLOB)) BETWEEN 1 AND 16384 THEN data END AS data FROM assets WHERE id=? AND projectId=?").get(clip.assetId,projectId);
  let asset:unknown;try{asset=typeof source?.data==='string'?JSON.parse(source.data):null;}catch{continue;}
  if(asset&&typeof asset==='object'&&'projectId' in asset&&asset.projectId===projectId&&'id' in asset&&asset.id===clip.assetId&&validAssetLocator(store.db,asset)&&'sha256' in asset&&asset.sha256===null&&'mimeType' in asset&&(asset.mimeType==='video/mp4'||asset.mimeType==='video/webm'))return true;
 }
 return false;
}
