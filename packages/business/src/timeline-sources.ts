import {allowsFrozenProjectFps} from './timeline-record-format.ts';
import type {TimelineSpeedExportSnapshot} from '../../contracts/src/timeline-speed-export.ts';
import {mediaLocatorFields, sameMediaLocator} from './asset-reference-record.ts';
import type {MediaReference} from '../../contracts/src/media-reference.ts';
import {assertVolumeEnvelopeSource} from './timeline-volume-envelope-source.ts';
import {parseTimelineAudioPreviewProbe} from './timeline-audio-preview-decoder.ts';
import {readManagedTimelineImage,validateTimelineImageSourceInterpretation} from './timeline-image-source.ts';
import path from 'node:path';
import {AppError,isTimelineSubtitleSnapshotProfile,getTimelineSubtitleIssue,isTimelineExportSnapshot} from '@mioon/contracts';
import {createOwnedMediaGraphReader} from './inspection.ts';
import {INSPECTION_ROW_LIMITS} from './inspection-query.ts';
import {readTimelineStorage} from './project-file/timeline-storage.ts';
import {validateManagedSource,verifiedManagedHash,sameManagedFile,retainManagedUnavailableCause} from './managed-media.ts';
import type {VerifiedManagedSource} from './managed-media.ts';
import {run,runStreaming,checkMediaEffect} from './media-runtime.ts';
import {parseProbeOutput,withProbePermit} from './media-probe.ts';
import {validateTimeline,freezeTimelineSnapshot} from './timeline-inputs.ts';
import {isTimelineColourSnapshot} from '../../contracts/src/timeline-colour.ts';
import {validateTimelineColourSourceInterpretation} from './timeline-colour-source.ts';
import {createTimelineColourLutReader,verifyTimelineColourLuts} from './timeline-colour-lut.ts';
import type {DatabaseSync} from 'node:sqlite';
import type {ManagedAssetRecord,TimelineClipRecord,TimelineRecord} from './timeline-inputs.ts';

interface FrozenSourceAsset {id: string;projectId?: string;sha256: string;mimeType: string;reference?: MediaReference;referenceRevision?: number;relativePath?: string;duration?: number|null;width?: number|null;height?: number|null;hasAudio?: boolean;hasVideo?: boolean}
export interface TimelinePreflightSnapshotAsset {id: string;sha256: string;mimeType: string;reference?: MediaReference;referenceRevision?: number;relativePath?: string;duration?: number|null;width?: number|null;height?: number|null;hasAudio?: boolean;hasVideo?: boolean}
export interface TimelinePreflightSnapshot {
 timeline: TimelineRecord;assets: TimelinePreflightSnapshotAsset[];
 subtitleProfile?: {profileId: string;fontSha256?: string};
 delivery?: unknown;deliveryName?: string;exportRange?: unknown;colourPlan?: unknown;speedExport?: TimelineSpeedExportSnapshot;
}
interface TimelineColourPlanRecord {profileId?: string;clips: {clipId: string;assetId: string;kind: string;assetSha256?: string;evidence?: {width: number;height: number;profileId?: string};sourceProfileId?: string;look?: unknown;range?: unknown}[]}
interface TimelineSnapshotLike {
 timeline: TimelineRecord;
 assets: FrozenSourceAsset[];
 colourPlan?: TimelineColourPlanRecord;
 subtitleProfile?: unknown;
 delivery?: unknown;
 speedExport?: TimelineSpeedExportSnapshot;
}
interface PreparedSource {
 id: string;sha256: string;mimeType: string;reference?: MediaReference;referenceRevision?: number;relativePath?: string;path: string;
 sizeBytes: number;width: number;height: number;duration: number|null;
 hasVideo: boolean;hasAudio: boolean;videoStreamIndex: number|string|null;audioStreamIndex: number|string|null;
 speedSourceIdentity?: unknown;colourSourceIdentity?: unknown;opacitySourceIdentity?: unknown;colourProbe?: unknown;colourImageEvidence?: unknown;
}
interface TimelineProbeResult {
 probe: unknown;width: number;height: number;duration: number|null;
 hasVideo: boolean;hasAudio: boolean;videoStreamIndex: number|string|null;audioStreamIndex: number|string|null;
}
interface ProbeOptions {signal?: AbortSignal;timeout?: number;beforeSpawn?: ()=>void;beforeEffect?: ()=>void;verifiedJfif?: boolean}
interface PreflightBudget {sourceBytes: number;totalBytes: number;bytesHashed: number}
interface PrepareOptions {
 root: string;projectId: string;readAsset: (id: string)=>ManagedAssetRecord|null|undefined;
 signal?: AbortSignal;budget?: PreflightBudget;
 preparedSources?: ReadonlyMap<string, VerifiedManagedSource>;
 probe?: (file: string,options: ProbeOptions)=>Promise<TimelineProbeResult>;
 onChecked?: (assetId: string)=>void;validateLinks?: (timeline: TimelineRecord)=>void;
 allowProjectFps?: boolean;beforeEffect?: ()=>void;readLut?: (value: unknown)=>unknown;retainOpacitySourceIdentity?: boolean;
}

const object=(value: unknown): boolean=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const uuid=(value: unknown): value is string=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
const fault=(code: string,message: string): Error=>Object.assign(Error(message),{code});
const invalid: ()=>never=()=>{throw fault('INVALID_TIMELINE_SNAPSHOT','Saved timeline data cannot be validated safely');};
const parse=(value: unknown)=>{try{return JSON.parse(value as string);}catch{return null;}};
const bounded=(column: string,table: 'projects'|'timelines'|'shots'): string=>`CASE WHEN typeof(${column})='text' AND length(CAST(${column} AS BLOB)) BETWEEN 1 AND ${INSPECTION_ROW_LIMITS[table]} THEN ${column} END`;
export function readOwnedTimelineAsset(db: DatabaseSync,projectId: string,id: unknown): FrozenSourceAsset|null{
 if(!uuid(id))return null;
 try{return createOwnedMediaGraphReader(db,projectId).asset(id) as unknown as FrozenSourceAsset;}catch(error){if((error as {code?: unknown}).code==='INSPECTION_BUDGET_EXCEEDED')throw error;return null;}
}
export function readTimelineSourceGraph(db: DatabaseSync,projectId: string,timeline: TimelineRecord): Map<string, PreparedSource>{
 const graph=createOwnedMediaGraphReader(db,projectId),assets=new Map<string, PreparedSource>();
 for(const clip of timeline.clips){const asset=graph.clipSource(clip as never) as unknown as PreparedSource;assets.set(asset.id,asset);}
 return assets;
}

// Recovered exports have at most 100 clips, but are not subject to the
// preflight aggregate read budget. Validate every clip before file I/O using
// the exact same independently bounded graph (4 MiB/1024 records per lineage).
// Readers are discarded between clips, preserving the resident metadata bound.
export function validateFrozenTimelineSourceGraph(db: DatabaseSync,projectId: string,timeline: TimelineRecord): void{
 const seen=new Set<string>();
 for(const clip of timeline.clips){
  const fields=['versionId','shotId','jobId'];
  if(fields.some(key=>Object.hasOwn(clip,key)&&!uuid((clip as unknown as Record<string, unknown>)[key])))throw invalid();
  const key=JSON.stringify([clip.assetId,...fields.map(field=>[Object.hasOwn(clip,field),(clip as unknown as Record<string, unknown>)[field]])]);
  if(seen.has(key))continue;
  createOwnedMediaGraphReader(db,projectId).clipSource(clip as never);seen.add(key);
 }
}

// A custom profile adds a capability await after media preparation. Recheck
// the same bounded owned graph and immutable source identity before consuming
// cached paths and again at publication. Metadata discovered by ffprobe (size,
// duration, dimensions and audio flags) is deliberately not an identity fence.
// Colour and speed rendering pin the SHA-verified file identity (including
// size/mtime/ctime) across capability, encoding and publication awaits.
export function validatePreparedTimelineSources(db: DatabaseSync,projectId: string,snapshot: TimelineSnapshotLike,prepared: Map<string, PreparedSource>,{root}: {root?: string}={}): void{
 try{
  if(snapshot?.timeline?.projectId!==projectId||!Array.isArray(snapshot.timeline.clips)||snapshot.timeline.clips.length>100||!Array.isArray(snapshot.assets)||snapshot.assets.length>100||!(prepared instanceof Map)||typeof root!=='string')throw invalid();
  validateFrozenTimelineSourceGraph(db,projectId,snapshot.timeline);
  if(prepared.size!==snapshot.assets.length)throw invalid();
  for(const frozen of snapshot.assets){
   const current=readOwnedTimelineAsset(db,projectId,frozen.id),verified: PreparedSource|undefined=prepared.get(frozen.id);
   if(!current||!verified||current.id!==frozen.id||(current as {projectId?: string}).projectId!==projectId||verified.id!==frozen.id||
    ['sha256','mimeType'].some(key=>typeof (frozen as unknown as Record<string, unknown>)[key]!=='string'||(current as unknown as Record<string, unknown>)[key]!==(frozen as unknown as Record<string, unknown>)[key]||(verified as unknown as Record<string, unknown>)[key]!==(frozen as unknown as Record<string, unknown>)[key])||
    !sameMediaLocator(current,frozen)||!sameMediaLocator(verified,frozen)||verified.path!==validateManagedSource(root,current).file)throw invalid();
   const identity=snapshot.speedExport?verified.speedSourceIdentity:snapshot.colourPlan?verified.colourSourceIdentity:null;
   if((snapshot.colourPlan||snapshot.speedExport)&&(!identity||!sameManagedFile(identity as never,validateManagedSource(root,current).info as never)))throw invalid();
  }
  if(snapshot.colourPlan){
   if(!isTimelineColourSnapshot(snapshot))throw invalid();
   verifyTimelineColourLuts(snapshot.colourPlan as never,createTimelineColourLutReader(db,projectId) as never,false);
  }
 }catch(cause){throw retainManagedUnavailableCause(fault('TIMELINE_SOURCE_UNAVAILABLE','A frozen timeline source is no longer available in this project.'),cause);}
}

// The transaction contains bounded synchronous reads only. No timeline.ensure,
// writes, write locks, asynchronous work, or unbounded JSON enters this path.
export function readTimelinePreflightSnapshot(store: {db: DatabaseSync},projectId: string,exportSettings: unknown,deliveryInput: {deliveryName?: string;exportRange?: unknown}={}): {timeline: TimelineRecord|null;snapshot: TimelinePreflightSnapshot|null}{
 const {db}=store,outer=db.isTransaction;
 if(!outer)db.exec('BEGIN DEFERRED');
 try{
  const projectRow=db.prepare(`SELECT ${bounded('data','projects')} AS data FROM projects WHERE id=?`).get(projectId);
  const project=parse(projectRow?.data);
  if(!object(project)||project.id!==projectId)throw new AppError('NOT_FOUND','找不到记录',404);
  const stored=readTimelineStorage(db,projectId);
  if(!stored)return {timeline:null,snapshot:null};
  const timeline=stored.timeline as TimelineRecord;
  if(!object(timeline)||!uuid(stored.id)||timeline.id!==stored.id||timeline.projectId!==projectId||
   !Number.isSafeInteger(timeline.revision)||timeline.revision<1||!Array.isArray(timeline.clips)||timeline.clips.length>100||
   !Array.isArray(timeline.tracks)||timeline.tracks.length>12||timeline.clips.some((c: unknown)=>!object(c)||!uuid((c as {id?: unknown}).id)||!uuid((c as {assetId?: unknown}).assetId)||!uuid((c as {trackId?: unknown}).trackId))||
   timeline.tracks.some((t: unknown)=>!object(t)||!uuid((t as {id?: unknown}).id)))throw invalid();
  allowsFrozenProjectFps(db,timeline.fps);
  if(Object.hasOwn(timeline,'subtitles')&&getTimelineSubtitleIssue(timeline.subtitles,timeline.durationFrames))throw invalid();
  let assets;
  try{assets=readTimelineSourceGraph(db,projectId,timeline);}
  catch(error){if((error as {code?: unknown}).code==='INSPECTION_BUDGET_EXCEEDED')throw error;throw fault('TIMELINE_SOURCE_UNAVAILABLE','A referenced source is unavailable in this project');}
  return {timeline,snapshot:freezeTimelineSnapshot(timeline,assets,exportSettings,deliveryInput) as TimelinePreflightSnapshot};
 }finally{if(!outer&&db.isTransaction)db.exec('COMMIT');}
}

// Both worker and preflight use one restricted local-only metadata probe. The
// allowlist includes all supported still/audio/video containers, not playlists.
export async function probeTimelineSource(file: string,{signal,timeout,beforeSpawn,beforeEffect,verifiedJfif=false}: ProbeOptions={}): Promise<TimelineProbeResult>{
 return withProbePermit(signal,async()=>{
  const output=await run('ffprobe',['-v','error','-protocol_whitelist','file,pipe',
   // Only a hash-owned, structurally admitted and decoded JFIF receives this
   // closed demuxer choice. Never admit image2 or its filename patterns globally.
   ...(verifiedJfif===true?['-format_whitelist','jpeg_pipe','-f','jpeg_pipe']:
    ['-format_whitelist','mov,matroska,mp3,wav,png_pipe,jpeg_pipe,webp_pipe']),
   '-show_format','-show_streams','-of','json',file],{signal,timeout,beforeSpawn,beforeEffect});
  checkMediaEffect(beforeEffect,signal);return parseProbeOutput(output) as TimelineProbeResult;
 });
}

// These are preparation budgets, never export limits. The render worker omits
// budget entirely and re-verifies source ownership, bytes and metadata itself.
/** Internal worker failures retain the legacy path-free error family, including
 * the final cross-source fence after later inputs have been prepared. */
function timelineInputSourceError(error:unknown,assetId:string):unknown {
 const failure=error as {timelineAssetId?:string;code?:string;message?:string};
 if(error&&typeof error==='object'){
  failure.timelineAssetId=assetId;
  if(['MEDIA_MISSING','MEDIA_OUTSIDE_NOT_CONFIRMED'].includes(failure.code as string)) {
   const wrapped = error instanceof AppError ? new AppError('MANAGED_SOURCE_INVALID',error.message,error.status,error.details)
    : Object.assign(new Error(failure.message),{code:'MANAGED_SOURCE_INVALID'});
   Object.assign(wrapped,{timelineAssetId:assetId});return retainManagedUnavailableCause(wrapped,error);
  }
  if(['MEDIA_CHANGED','MEDIA_CHANGED_DURING_READ'].includes(failure.code as string))failure.code='MANAGED_SOURCE_CHANGED';
  else if(failure.code==='MEDIA_NOT_MEDIA')failure.code='MANAGED_SOURCE_INVALID';
  if(failure.code==='MANAGED_SOURCE_CHANGED')failure.message='Export input bytes differ from frozen version hash';
 }
 return error;
}
export async function prepareTimelineInputs(snapshot: TimelineSnapshotLike,{root,projectId,readAsset,signal,budget,preparedSources,probe=probeTimelineSource,onChecked,validateLinks,beforeEffect,readLut,retainOpacitySourceIdentity=false,allowProjectFps=false}: PrepareOptions): Promise<Map<string, PreparedSource>>{
 checkMediaEffect(beforeEffect,signal);
 if(!snapshot?.timeline||!Array.isArray(snapshot.assets))throw Error('Timeline render has no frozen snapshot');
 if(snapshot.timeline.projectId!==projectId||!isTimelineSubtitleSnapshotProfile(snapshot)||!isTimelineExportSnapshot(snapshot,{allowProjectFps})||!isTimelineColourSnapshot(snapshot))throw invalid();
 if(snapshot.assets.length>100||snapshot.assets.some(a=>!object(a)||!uuid(a.id)||typeof a.mimeType!=='string'||typeof a.sha256!=='string'||!/^[a-f0-9]{64}$/.test(a.sha256))||new Set(snapshot.assets.map(a=>a.id)).size!==snapshot.assets.length)throw invalid();
 validateTimeline(snapshot.timeline,new Map(snapshot.assets.map(a=>[a.id,a])) as unknown as ReadonlyMap<string, ManagedAssetRecord>,{structureOnly:true,allowProjectFps});
 const referenced=new Set(snapshot.timeline.clips.map(clip=>clip.assetId));
 if(referenced.size!==snapshot.assets.length||snapshot.assets.some(asset=>!referenced.has(asset.id)))throw invalid();
 validateLinks?.(snapshot.timeline);
 if(snapshot.colourPlan)verifyTimelineColourLuts(snapshot.colourPlan as never,readLut as never,true);
 const assets=new Map<string, PreparedSource>();
 for(const frozen of snapshot.assets){
  checkMediaEffect(beforeEffect,signal);
  const a=readAsset(frozen.id);
  if(!a||a.projectId!==projectId||a.sha256!==frozen.sha256||a.mimeType!==frozen.mimeType||assets.has(a.id))throw fault('TIMELINE_SOURCE_UNAVAILABLE','Timeline snapshot does not match managed asset');
  try{
  if(!sameMediaLocator(frozen,a))throw fault('TIMELINE_SOURCE_UNAVAILABLE','Timeline snapshot path no longer matches managed asset');
  const maxBytes=budget?.sourceBytes??Infinity;
  checkMediaEffect(beforeEffect,signal);const source=validateManagedSource(root,a,{maxBytes});
  let hashed = preparedSources?.get(frozen.id);
  if (hashed) {
   if (hashed.sha256!==frozen.sha256 || hashed.file!==source.file || !sameManagedFile(hashed.info,source.info)) {
    throw fault('MANAGED_SOURCE_CHANGED','Timeline input bytes differ from prepared asset hash');
   }
  } else {
   if(budget&&source.info.size>budget.totalBytes-budget.bytesHashed)throw fault('PREFLIGHT_BUDGET','Preflight byte budget was reached');
   let hashEffectFailure;
   try{
    checkMediaEffect(beforeEffect,signal);
    hashed=await verifiedManagedHash(root,a,{signal,maxBytes,expected:source.info,onBytes:bytes=>{
     // Retain the backend fence rejection across managed-error sanitization.
     try{checkMediaEffect(beforeEffect,signal);}catch(error){hashEffectFailure=error;throw error;}
     if(budget){if(bytes>budget.totalBytes-budget.bytesHashed)throw fault('PREFLIGHT_BUDGET','Preflight byte budget was reached');budget.bytesHashed+=bytes;}
    }});
   }catch(error){throw hashEffectFailure??error;}
  }
  checkMediaEffect(beforeEffect,signal);
  const checkSource=()=>{checkMediaEffect(beforeEffect,signal);const latest=readAsset(frozen.id);if(!latest||latest.projectId!==projectId||latest.sha256!==a.sha256||latest.mimeType!==a.mimeType||!sameMediaLocator(latest,a)||!sameManagedFile(hashed.info,validateManagedSource(root,a,{maxBytes}).info))throw fault('MANAGED_SOURCE_CHANGED','Timeline input bytes differ from frozen asset hash');};
  checkSource();
  const imageColour: {evidence: {profileId?: string;width: number;height: number}}|null=snapshot.colourPlan?.clips.some(item=>item.assetId===a.id&&item.kind==='image')?await readManagedTimelineImage(root,a as never,{signal,beforeEffect:checkSource,expected:hashed.info},{validateSource:validateManagedSource as never,runStreaming}) as unknown as {evidence: {profileId?: string;width: number;height: number}}:null;
  checkSource();
  const media: TimelineProbeResult=await probe(hashed.file,{signal,beforeSpawn:checkSource,beforeEffect,...(imageColour?.evidence.profileId==='jfif-ycbcr8-srgb-v1'?{verifiedJfif:true}:{})});checkMediaEffect(beforeEffect,signal);checkSource();
  const automated=snapshot.timeline.clips.filter(clip=>clip.assetId===a.id&&clip.volumeEnvelope!=null);
  if(automated.length){
   // The actual probe is bracketed by managed hash/identity checks. Include
   // muted/zero-gain automation; cached hasAudio is not stream evidence.
   const audio=parseTimelineAudioPreviewProbe(JSON.stringify(media.probe));
   for(const clip of automated)assertVolumeEnvelopeSource(clip,{mimeType:a.mimeType,audio},snapshot.timeline.fps);
  }
  if(snapshot.colourPlan)for(const planned of snapshot.colourPlan.clips.filter(item=>item.assetId===a.id)){
   const clip=snapshot.timeline.clips.find(item=>item.id===planned.clipId);
   if(planned.kind==='image')validateTimelineImageSourceInterpretation({source:clip?.colour?.source,evidence:imageColour?.evidence,probe:media.probe,assetSha256:hashed.sha256,streamIndex:media.videoStreamIndex} as never);
   else validateTimelineColourSourceInterpretation({source:clip?.colour?.source,probe:media.probe,assetSha256:hashed.sha256,streamIndex:media.videoStreamIndex} as never);
  }
  assets.set(a.id,{...frozen,sizeBytes:hashed.sizeBytes,sha256:hashed.sha256,width:media.width,height:media.height,duration:media.duration as number|null,
   hasVideo:media.hasVideo,hasAudio:media.hasAudio,videoStreamIndex:media.videoStreamIndex,audioStreamIndex:media.audioStreamIndex,path:hashed.file,...(snapshot.speedExport?{speedSourceIdentity:hashed.info}:{}),...(retainOpacitySourceIdentity?{opacitySourceIdentity:hashed.info}:{}),...(snapshot.colourPlan?{colourProbe:media.probe,colourSourceIdentity:hashed.info,...(imageColour?{colourImageEvidence:imageColour.evidence}:{})}:{})} as PreparedSource);
  onChecked?.(a.id);
  }catch(error){throw timelineInputSourceError(error,a.id);}
 }
 checkMediaEffect(beforeEffect,signal);validateTimeline(snapshot.timeline,assets,{allowProjectFps});
 if(snapshot.colourPlan||snapshot.speedExport||retainOpacitySourceIdentity){
  for(const verified of assets.values()){
   try{
    checkMediaEffect(beforeEffect,signal);const current=readAsset(verified.id);
    if(!current||current.sha256!==verified.sha256||current.mimeType!==verified.mimeType||!sameMediaLocator(current,verified)||!sameManagedFile((snapshot.speedExport?verified.speedSourceIdentity:retainOpacitySourceIdentity?verified.opacitySourceIdentity:verified.colourSourceIdentity) as never,validateManagedSource(root,current).info as never))throw fault('MANAGED_SOURCE_CHANGED','A verified source changed during preparation.');
   }catch(error){throw timelineInputSourceError(error,verified.id);}
  }
  if(snapshot.colourPlan)verifyTimelineColourLuts(snapshot.colourPlan as never,readLut as never,true);
 }
 return assets;
}
