import {assertProjectStore} from './store-runtime.ts';
import {hasSampledTimelineReferences, prepareTimelineReferenceHashes} from './timeline-reference-prepare.ts';
import {timelineExportRangeFields,isTimelineExportRangeWithinDuration} from '@mioon/contracts/timeline-export-range';
import {timelineExportRangeBoundsIssue} from './timeline-export-range.ts';
import {createTimelineExportResourceServices, readTimelineExportBasis} from './timeline-export-estimate.ts';
import {usesNativeTimelineExport} from './timeline-export-format.ts';
import type {TimelineExportResourceIssue} from '../../contracts/src/timeline-export-estimate.ts';
import {timeline4kImageStagingIssue} from './timeline-image-staging.ts';
import {timelineDeliveryNameFields} from '@mioon/contracts/timeline-delivery';
import {AppError,EXPORT_PREFLIGHT_LIMITS,timelineOutputPreset} from '@mioon/contracts';
import {createHash} from 'node:crypto';
import {readTimelinePreflightSnapshot,readOwnedTimelineAsset,prepareTimelineInputs,probeTimelineSource} from './timeline-sources.ts';
import {assertTransitionImageBudget} from './timeline-transition-filter.ts';
import {validateTimeline,validateSavedTimeline,freezeTimelineSnapshot} from './timeline-inputs.ts';
import {terminateMediaProcesses} from './media-processes.ts';
import {checkpoint,assertMediaTerminated,awaitProvider,boundedShutdown} from './operation-lifecycle.ts';
import {verifySubtitleFontResource,validateSubtitleSnapshotProfile} from './subtitle-resources.ts';
import {inspectSubtitleRenderer} from './subtitle-renderer-capability.ts';
import {TIMELINE_COLOUR_PREFLIGHT_MESSAGES} from '../../contracts/src/timeline-colour.ts';
import {createTimelineColourLutReader} from './timeline-colour-lut.ts';
import {format5ExportBlockersFromTimeline} from './format5-timeline-export.ts';
import {timelineStorageFormat,timelineStorageSchema} from './project-file/timeline-storage.ts';
import {FORMAT5_PROJECT_SCHEMA_VERSION} from './project-file/schema/databases.ts';
import {readFormat5TimelineRecord} from './project-file/format5-timeline.ts';
import {assertFormat5RenderShapeLimits, readFormat5RenderProjection} from './format5-timeline-render.ts';
import {assertFormat5PreflightRecordReadable, assertFormat5RenderSnapshotLimits, assertProjectTimelineOutputLimits} from './timeline-format5-render-limits.ts';
import type {DatabaseSync} from 'node:sqlite';
import type {TimelinePreflightSnapshot,TimelinePreflightSnapshotAsset} from './timeline-sources.ts';
import type {TimelineRecord} from './timeline-inputs.ts';

interface PreflightStore {db: DatabaseSync;root: string}
interface PreflightLimits {timeoutMs: number;sourceBytes: number;totalBytes: number}
interface PreflightProbeOptions {signal?: AbortSignal;timeout?: number;beforeSpawn?: ()=>void;beforeEffect?: ()=>void;verifiedJfif?: boolean}
interface PreflightProbeResult {probe: unknown;width: number;height: number;duration: number|null;hasVideo: boolean;hasAudio: boolean;videoStreamIndex: number|string|null;audioStreamIndex: number|string|null}
type PreflightInput = {[key: string]: unknown;projectId: string;expectedRevision: number;requestId?: string;exportSettings?: unknown;exportRange?: unknown;deliveryName?: string;preflightSnapshotHash?: string};
interface PreflightChecks {totalAssets: number;checkedAssets: number;bytesHashed: number;fullDecode: boolean;subtitles?: {profileId: string;fontVerified: boolean;inkMeasured: boolean}}
interface PreflightIssue {code: string;severity: string;message: string|undefined;assetId?: string;clipId?: string;details?: TimelineExportResourceIssue['details']}
export interface TimelinePreflightReport {projectId: string;timelineId: string|null;timelineRevision: number|null;expectedRevision: number;snapshotHash: string|null;checkedAt: string;status: string;summary: unknown;checks: PreflightChecks;issues: PreflightIssue[]}
interface PreflightServiceOptions {signal?: AbortSignal;probe?: (file: string,options: PreflightProbeOptions)=>Promise<PreflightProbeResult>;limits?: PreflightLimits;/** Trusted host fence; never accepted from RPC input. */beforeEffect?:()=>void;exportResources?: Pick<ReturnType<typeof createTimelineExportResourceServices>,'selectedIssues'>}
interface PreflightCallOptions {signal?: AbortSignal}
interface PreflightAttempt {controller: AbortController;task: Promise<unknown>|null}

const messages: Readonly<Record<string,string>>=Object.freeze({
 ...TIMELINE_COLOUR_PREFLIGHT_MESSAGES,
 EXPORT_RANGE_BOUNDS:'The export range must fit inside the saved timeline and contain at least one 30fps frame; the end is exclusive.',
 SUBTITLE_RESOURCE_UNAVAILABLE:'The bundled subtitle font is missing or does not match this rendering profile.',
 SUBTITLE_RENDERER_UNAVAILABLE:'This FFmpeg build lacks the drawtext options required for subtitles. Select a build with libfreetype and libharfbuzz.',
 TIMELINE_MISSING:'This project has no saved timeline. Add clips and save the timeline before exporting.',
 EMPTY_TIMELINE:'The saved timeline has no clips to export.',
 INVALID_TIMELINE_SNAPSHOT:'The saved timeline contains invalid or unsupported settings.',
 TIMELINE_SOURCE_UNAVAILABLE:'A referenced source is missing or is not available in this project.',
 PREFLIGHT_SOURCE_INVALID:'A source is missing or cannot be accessed safely in managed media.',
 PREFLIGHT_SOURCE_CHANGED:'A source changed or its bytes do not match the saved hash.',
 PREFLIGHT_MEDIA_INVALID:'A source has invalid or unsupported media metadata.',
 PREFLIGHT_INCOMPLETE:'The bounded media check could not finish. Export will verify the sources again.',
 PREFLIGHT_SNAPSHOT_BUDGET:'The saved metadata exceeds the bounded check budget. No media was changed.',
 PREFLIGHT_BUDGET:'The bounded file or total byte budget was reached. Export is still available.',
 PREFLIGHT_TIMEOUT:'The bounded media check reached its time limit. Export is still available.',
 PREFLIGHT_BUSY:'Timeline media is still being prepared. Check again when preparation finishes.',
 PREFLIGHT_STALE:'The saved timeline or its source metadata changed. Run the check again.',
 PLACEHOLDER_CLIP:'The export range contains a placeholder segment. Generate it or split/remove it before exporting.',
 VERSION_TOO_SHORT:'A following segment selects a version shorter than its cut. Select or lock a usable version before exporting.',
});
const issue=(code: string,severity='error'): PreflightIssue=>({code,severity,message:messages[code]});
const canonical=(v: unknown): string|undefined=>JSON.stringify(v,(_key: string,x: unknown)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
const object=(value: unknown): value is Record<string, unknown>=>(value!==null&&typeof value==='object'&&!Array.isArray(value));
export const timelineSnapshotHash=(snapshot: unknown): string=>createHash('sha256').update(canonical(snapshot) as string).digest('hex');

/** A delivery name can be chosen after checking the content and settings. */
export function sequenceExportBindingHash(snapshot: unknown): string {
 if (!object(snapshot) || !Object.hasOwn(snapshot, 'deliveryName')) return timelineSnapshotHash(snapshot);
 const {deliveryName: _name, ...binding} = snapshot;
 return timelineSnapshotHash(binding);
}
function summary(snapshot: TimelinePreflightSnapshot,rangeTailId?: string,verified?: Map<string, {hasAudio?: boolean}>): Record<string, unknown>|null{
 const t=snapshot.timeline,assets=verified??new Map(snapshot.assets.map(a=>[a.id,a])),tracks=new Map(t.tracks.map(lane=>[lane.id,lane]));
 if(!isTimelineExportRangeWithinDuration(snapshot,t.durationFrames)||!timelineOutputPreset(t)||!Number.isInteger(t.durationFrames)||t.durationFrames<0||t.durationFrames>18000)return null;
 const clips=rangeTailId===undefined?t.clips:t.clips.filter(clip=>clip.id!==rangeTailId);
 const durationFrames=rangeTailId===undefined?t.durationFrames:t.durationFrames-1;
 return {...timelineDeliveryNameFields(snapshot),...timelineExportRangeFields(snapshot),...(Object.hasOwn(snapshot,'delivery')?{delivery:snapshot.delivery}:{}),fps:t.fps,width:t.width,height:t.height,durationFrames,trackCount:t.tracks.length,clipCount:clips.length,assetCount:assets.size,
  visualClipCount:clips.filter(c=>tracks.get(c.trackId)?.kind==='video'&&!tracks.get(c.trackId)!.hidden).length,
  audibleClipCount:clips.filter(c=>tracks.has(c.trackId)&&!tracks.get(c.trackId)!.muted&&c.muted!==true&&c.gain>0&&assets.get(c.assetId)?.hasAudio===true).length,
  mutedTrackCount:t.tracks.filter(lane=>lane.muted===true).length,hiddenVideoTrackCount:t.tracks.filter(lane=>lane.kind==='video'&&lane.hidden===true).length};
}
function classify(error: unknown): [string,string]{
 const failure=error as {code?: string};
 if(Object.hasOwn(TIMELINE_COLOUR_PREFLIGHT_MESSAGES,failure.code as string))return ['blocked',failure.code as string];
 if(failure.code==='SUBTITLE_RESOURCE_UNAVAILABLE')return ['blocked','SUBTITLE_RESOURCE_UNAVAILABLE'];
 if(failure.code==='SUBTITLE_RENDERER_UNAVAILABLE')return ['blocked','SUBTITLE_RENDERER_UNAVAILABLE'];
 if(failure.code==='SUBTITLE_RENDERER_UNVERIFIED')return ['incomplete','PREFLIGHT_INCOMPLETE'];
 if(failure.code==='INSPECTION_BUDGET_EXCEEDED')return ['incomplete','PREFLIGHT_SNAPSHOT_BUDGET'];
 if(failure.code==='MANAGED_SOURCE_LIMIT'||failure.code==='PREFLIGHT_BUDGET')return ['incomplete','PREFLIGHT_BUDGET'];
 if(failure.code==='PREFLIGHT_BUSY')return ['incomplete','PREFLIGHT_BUSY'];
 if(['MEDIA_TIMEOUT','MEDIA_OUTPUT_LIMIT','MEDIA_SPAWN_FAILED','MEDIA_INVALID_CONFIGURATION','MEDIA_CANCELLED','MEDIA_PROCESS_FAILED'].includes(failure.code as string))return ['incomplete','PREFLIGHT_INCOMPLETE'];
 if(['MEDIA_MISSING','MEDIA_NOT_MEDIA','MEDIA_OUTSIDE_NOT_CONFIRMED'].includes(failure.code as string))return ['blocked','PREFLIGHT_SOURCE_INVALID'];
 if(['MEDIA_CHANGED','MEDIA_CHANGED_DURING_READ'].includes(failure.code as string))return ['blocked','PREFLIGHT_SOURCE_CHANGED'];
 if(failure.code==='MANAGED_SOURCE_INVALID')return ['blocked','PREFLIGHT_SOURCE_INVALID'];
 if(failure.code==='MANAGED_SOURCE_CHANGED')return ['blocked','PREFLIGHT_SOURCE_CHANGED'];
 if(failure.code==='PREFLIGHT_STALE')return ['stale','PREFLIGHT_STALE'];
 if(failure.code==='TIMELINE_SOURCE_UNAVAILABLE')return ['blocked','TIMELINE_SOURCE_UNAVAILABLE'];
 if(failure.code==='INVALID_TIMELINE_SNAPSHOT')return ['blocked','INVALID_TIMELINE_SNAPSHOT'];
 return ['blocked','PREFLIGHT_MEDIA_INVALID'];
}

/** Explicit check of a saved timeline. Sampled references may complete their
 * full hash in place. One attempt per service, no backlog. Actual exports recheck
 * ownership, bytes, streams and renderer rules; a report cannot promise future
 * bytes or full decode success. Owned children are joined before drain/close.
 */
export function createTimelinePreflightServices(store: PreflightStore,{signal:ownerSignal,probe=probeTimelineSource,limits=EXPORT_PREFLIGHT_LIMITS,beforeEffect:hostBeforeEffect,exportResources}: PreflightServiceOptions={}){
 assertProjectStore(store);
 const resources=exportResources??createTimelineExportResourceServices(store);
 const readSnapshot=(input: PreflightInput): {timeline: TimelineRecord|null;snapshot: TimelinePreflightSnapshot|null;rangeTailId?:string}=>{
  if(usesNativeTimelineExport(store.db)){
   const range=object(input.exportRange)?{startFrame:Number(input.exportRange.startFrame),endFrame:Number(input.exportRange.endFrame)}:null;
   const projection=readFormat5RenderProjection(store as never,range,{assertRenderLimits:true});
   if(!projection)return {timeline:null,snapshot:null};
   const legacyLimits=timelineStorageFormat(store.db,timelineStorageSchema(store.db))===FORMAT5_PROJECT_SCHEMA_VERSION;
   const snapshot=freezeTimelineSnapshot(projection.legacy,projection.assets,input.exportSettings,input,
    legacyLimits ? assertFormat5RenderSnapshotLimits : undefined) as TimelinePreflightSnapshot;
   if(legacyLimits&&projection.legacy.clips.length)assertFormat5PreflightRecordReadable(snapshot,input);
   return {timeline:projection.legacy,rangeTailId:projection.rangeTailId,snapshot};
  }
  const read=readTimelinePreflightSnapshot(store,input.projectId,input.exportSettings,input);
  // The colour plan counts images per clip; a transition shows two at once.
  if(read.snapshot)assertTransitionImageBudget(read.snapshot as never);
  return read;
 };
 const bindingHash = (snapshot: unknown): string =>
  usesNativeTimelineExport(store.db)
   ? sequenceExportBindingHash(snapshot) : timelineSnapshotHash(snapshot);
 const active=new Set<PreflightAttempt>();let stopped=false,shutdownFailure: unknown;
 async function preflight(input: PreflightInput,{signal:callSignal}: PreflightCallOptions={}): Promise<TimelinePreflightReport>{
  assertProjectStore(store);
  const workspaceBeforeEffect=()=>assertProjectStore(store);
  let hostEffectFailure:unknown;
  const beforeEffect=hostBeforeEffect?()=>{try{hostBeforeEffect();}catch(error){hostEffectFailure??=error;throw hostEffectFailure;}workspaceBeforeEffect?.();}:workspaceBeforeEffect;
  beforeEffect?.();
  const started=performance.now();
  const external=ownerSignal&&callSignal&&ownerSignal!==callSignal?AbortSignal.any([ownerSignal,callSignal]):ownerSignal||callSignal;
  checkpoint(external);if(shutdownFailure)throw shutdownFailure;if(stopped)throw new AppError('OPERATION_CANCELLED','Operation interrupted by shutdown',503);
  const report: TimelinePreflightReport={projectId:input.projectId,timelineId:null,timelineRevision:null,expectedRevision:input.expectedRevision,snapshotHash:null,
   checkedAt:new Date().toISOString(),status:'blocked',summary:null,checks:{totalAssets:0,checkedAssets:0,bytesHashed:0,fullDecode:false},issues:[]};
  if(active.size){report.status='incomplete';report.issues=[issue('PREFLIGHT_BUSY','warning')];return report;}
  let resourceWarning: TimelineExportResourceIssue|undefined;
  function reportWithResourceWarning(): TimelinePreflightReport{
   if(resourceWarning&&(report.status==='ready'||report.status==='incomplete'))report.issues.push(resourceWarning);
   return report;
  }
  // Refuse a known resource mismatch before source hashing and media probes.
  let basis;
  try{basis=readTimelineExportBasis(store,input.projectId);}
  catch(error){
   // The existing full snapshot reader owns classification of corrupt saved
   // metadata; the resource gate has no estimate for a malformed header.
   if(!(error instanceof AppError)||!['PROJECT_INVALID','INVALID_TIMELINE_SNAPSHOT'].includes(error.code))throw error;
  }
  if(basis?.revision===input.expectedRevision&&basis){
   assertProjectTimelineOutputLimits(store.db,basis,input.exportSettings);
  }
  if(basis&&basis.revision===input.expectedRevision&&basis.durationFrames>0&&
     !timelineExportRangeBoundsIssue(input,basis.durationFrames)){
   const resourceIssues=resources.selectedIssues(input,basis);
   const resourceIssue=resourceIssues.find(value=>value.severity==='error');
   if(resourceIssue){
    report.timelineId=basis.id;report.timelineRevision=basis.revision;
    report.issues=[resourceIssue];return report;
   }
   resourceWarning=resourceIssues.find(value=>value.severity==='warning');
  }
  // Format 5 placeholders and pending too-short follow versions block the exact
  // export range before any media hashing or probe work.
  const nativeTimeline=usesNativeTimelineExport(store.db);
  if(nativeTimeline){
   const format5Timeline=readFormat5TimelineRecord(store.db,'project');
   if(format5Timeline){
    report.timelineId=format5Timeline.id;report.timelineRevision=format5Timeline.revision;
    if(format5Timeline.revision!==input.expectedRevision){report.status='stale';report.issues=[issue('PREFLIGHT_STALE')];return report;}
    const requestedRange=object(input.exportRange)?{startFrame:Number(input.exportRange.startFrame),endFrame:Number(input.exportRange.endFrame)}:null;
    const blockers=format5ExportBlockersFromTimeline(store.db,format5Timeline,requestedRange);
    if(blockers.length){
     report.status='blocked';
     report.issues=blockers.slice(0,EXPORT_PREFLIGHT_LIMITS.issues).map(blocker=>({code:blocker.code,severity:'error',
       message:messages[blocker.code],clipId:blocker.clipId,...(blocker.shotTitle?{shotTitle:blocker.shotTitle}:{})}));
     return report;
    }
    if(timelineExportRangeBoundsIssue(input,format5Timeline.durationFrames)){
     report.issues=[issue('EXPORT_RANGE_BOUNDS')];return report;
    }
    if(timelineStorageFormat(store.db,timelineStorageSchema(store.db))===FORMAT5_PROJECT_SCHEMA_VERSION)assertFormat5RenderShapeLimits(format5Timeline,requestedRange);
   }
  }
  let initial,referencePreparation: Awaited<ReturnType<typeof prepareTimelineReferenceHashes>>;
  try{if(!hasSampledTimelineReferences(store,input.projectId))initial=readSnapshot(input);}
  catch(error){const failure=error as {code?:string};if(failure.code==='NOT_FOUND'||failure.code==='TIMELINE_LIMIT')throw error;const [status,code]=classify(error);report.status=status;report.issues=[issue(code,status==='incomplete'?'warning':'error')];return reportWithResourceWarning();}
  if(initial?.timeline){
   report.timelineId=initial.timeline.id;report.timelineRevision=initial.timeline.revision;
   if(initial.snapshot&&initial.timeline.revision===input.expectedRevision&&
      !timelineExportRangeBoundsIssue(input,initial.timeline.durationFrames)){
    const stagingIssue=timeline4kImageStagingIssue(initial.snapshot);
    if(stagingIssue){report.issues=[stagingIssue];return report;}
   }
  }
  const referenceController=new AbortController(),referenceSignal=external?AbortSignal.any([external,referenceController.signal]):referenceController.signal;
  const referenceEntry: PreflightAttempt={controller:referenceController,task:null};active.add(referenceEntry);
  let referenceTimedOut=false;
  const referenceTimer=setTimeout(()=>{referenceTimedOut=true;referenceController.abort();},limits.timeoutMs);
  const referenceFence=():void=>{checkpoint(referenceSignal);beforeEffect?.();};
  const referenceWork=prepareTimelineReferenceHashes(store,input.projectId,{signal:referenceSignal,beforeEffect:referenceFence,maxBytes:limits.sourceBytes,totalBytes:limits.totalBytes,preflight:true,validateSelection:saved=>{report.timelineId=typeof saved.id==='string'?saved.id:null;report.timelineRevision=typeof saved.revision==='number'?saved.revision:null;if(saved.revision!==input.expectedRevision)throw new AppError('PREFLIGHT_STALE','时间线版本已变化',409);}});
  referenceEntry.task=referenceWork.finally(()=>{clearTimeout(referenceTimer);active.delete(referenceEntry);});
  referenceEntry.task.catch(()=>{});
  try{await awaitProvider(()=>referenceEntry.task!,referenceSignal);referenceFence();referencePreparation=await referenceWork;initial=readSnapshot(input);}
  catch(error){
   checkpoint(external);if(stopped)checkpoint(referenceController.signal);if(hostEffectFailure)throw hostEffectFailure;
   const failure=error as {code?: string};if(failure.code==='NOT_FOUND'||failure.code==='TIMELINE_LIMIT')throw error;
   const [status,code]=referenceTimedOut?['incomplete','PREFLIGHT_TIMEOUT']:classify(error);
   report.status=status;report.issues=[issue(code,status==='incomplete'?'warning':'error')];
   if(failure.code?.startsWith('MEDIA_')&&initial?.snapshot){report.snapshotHash=bindingHash(initial.snapshot);report.summary=summary(initial.snapshot,initial.rangeTailId);report.checks.totalAssets=initial.snapshot.assets.length;}
   const unavailable=error as {details?:{assetId?:unknown}};
   const assetId=unavailable.details?.assetId;
   if(typeof assetId==='string'&&initial?.snapshot?.assets.some(asset=>asset.id===assetId))report.issues[0].assetId=assetId;
   return reportWithResourceWarning();
  }finally{referenceController.abort();}
  if(!initial.timeline){report.issues=[issue('TIMELINE_MISSING')];return report;}
  report.timelineId=initial.timeline.id;report.timelineRevision=initial.timeline.revision;
  report.snapshotHash=bindingHash(initial.snapshot);report.summary=summary(initial.snapshot!,initial.rangeTailId);report.checks.totalAssets=initial.snapshot!.assets.length;
  const rangeIssue=nativeTimeline?null:timelineExportRangeBoundsIssue(input,initial.timeline.durationFrames);
  if(rangeIssue){report.snapshotHash=null;report.summary=null;}
  if(initial.timeline.revision!==input.expectedRevision){report.status='stale';report.issues=[issue('PREFLIGHT_STALE')];return report;}
  if(rangeIssue){report.issues=[issue('EXPORT_RANGE_BOUNDS')];return report;}
  if(!initial.timeline.clips.length){report.issues=[issue('EMPTY_TIMELINE')];return report;}
  const validation: TimelinePreflightSnapshot=initial.snapshot!;
  const stagingIssue=timeline4kImageStagingIssue(validation);
  if(stagingIssue){report.snapshotHash=null;report.summary=null;report.issues=[stagingIssue];return report;}
  const validationTimeline: TimelineRecord=initial.timeline;
  // Early structural check shares the renderer validator. Actual stream flags
  // and durations below replace these saved values and are validated again.
  try{
   if(validateSubtitleSnapshotProfile(validation))report.checks.subtitles={profileId:(validation as TimelinePreflightSnapshot).subtitleProfile!.profileId,fontVerified:false,inkMeasured:false};
   const savedAssets=new Map<string, TimelinePreflightSnapshotAsset>(validation.assets.map((a: TimelinePreflightSnapshotAsset)=>[a.id,a]));
   const trackFn=(timeline: TimelineRecord,id: string)=>timeline.tracks.find(t=>t.id===id)!;
   validateTimeline(validationTimeline,savedAssets as unknown as ReadonlyMap<string, import('./timeline-inputs.ts').ManagedAssetRecord>,{structureOnly:true,exportRange:validation.exportRange});
   validateSavedTimeline(JSON.parse(JSON.stringify(validationTimeline)),{track:trackFn,asset:(_projectId: string,id: string)=>savedAssets.get(id)! as never,exportRange:validation.exportRange});
  }
  catch{report.issues=[issue('INVALID_TIMELINE_SNAPSHOT')];return report;}
  const remaining=limits.timeoutMs-(performance.now()-started);
  if(remaining<=0){report.status='incomplete';report.issues=[issue('PREFLIGHT_TIMEOUT','warning')];return reportWithResourceWarning();}
  if(active.size){report.status='incomplete';report.issues=[issue('PREFLIGHT_BUSY','warning')];return reportWithResourceWarning();}
  const controller=new AbortController(),signal=external?AbortSignal.any([external,controller.signal]):controller.signal;
  const entry: PreflightAttempt={controller,task:null};active.add(entry);let timedOut=false;
  const budget={sourceBytes:limits.sourceBytes,totalBytes:limits.totalBytes,bytesHashed:referencePreparation.preparedBytes};
  const timer=setTimeout(()=>{timedOut=true;controller.abort();},remaining);
  const preparation=(async()=>{
   if(report.checks.subtitles){await verifySubtitleFontResource({signal,beforeEffect});checkpoint(signal);report.checks.subtitles.fontVerified=true;await inspectSubtitleRenderer({signal,beforeEffect});checkpoint(signal);}
   const options={signal,budget,preparedSources:referencePreparation.preparedSources,beforeEffect,probe:async(file: string,probeOptions: PreflightProbeOptions)=>{beforeEffect?.();const result=await probe(file,{...probeOptions,beforeEffect});beforeEffect?.();return result;},onChecked:()=>{report.checks.checkedAssets++;}};
   return prepareTimelineInputs(initial.snapshot as never,{root:store.root,projectId:input.projectId,readAsset:(id: string)=>{beforeEffect?.();return readOwnedTimelineAsset(store.db,input.projectId,id) as unknown as import('./timeline-inputs.ts').ManagedAssetRecord|null;},
    ...options,readLut:createTimelineColourLutReader(store.db,input.projectId) as never});
  })();
  // A caller can observe its deadline, but the exact underlying preparation
  // remains owned until it settles. No new check is admitted, nor successful
  // drain/SQLite close reported, while a non-cooperative read is outstanding.
  entry.task=preparation.catch((error: {terminationUnconfirmed?: boolean})=>{if(error.terminationUnconfirmed)shutdownFailure=error;}).finally(async()=>{
   try{assertMediaTerminated(await terminateMediaProcesses({signal}));}catch(error){shutdownFailure=error;throw error;}
   finally{active.delete(entry);}
  });
  entry.task.catch((error: unknown)=>{shutdownFailure??=error;});
  const work=(async()=>{
   try{
    const verified=await awaitProvider(()=>preparation,signal);
    checkpoint(signal);beforeEffect?.();report.status='ready';report.summary=summary(initial.snapshot!,initial.rangeTailId,verified as Map<string,{hasAudio?: boolean}>);
   }catch(rawError){
    const error=rawError as {terminationUnconfirmed?: boolean;code?: string;timelineAssetId?: string};
    if(error.terminationUnconfirmed){shutdownFailure=rawError;throw rawError;}
    if(hostEffectFailure)throw hostEffectFailure;
    if((rawError as {code?:unknown})?.code==='PROJECT_STORE_UNVERIFIED')throw rawError;
    checkpoint(external);if(stopped)checkpoint(controller.signal);
    const [status,code]=timedOut?['incomplete','PREFLIGHT_TIMEOUT']:classify(rawError);
    report.status=status;report.issues=[issue(code,status==='incomplete'?'warning':'error')];
    if(initial.snapshot!.assets.some(a=>a.id===error.timelineAssetId))report.issues[0].assetId=error.timelineAssetId;
   }finally{
    clearTimeout(timer);controller.abort();
    try{assertMediaTerminated(await terminateMediaProcesses({signal}));}catch(error){shutdownFailure=error;throw error;}
   }
   checkpoint(external);if(stopped)checkpoint(controller.signal);
   report.checks.bytesHashed=budget.bytesHashed;
   // Recheck a fresh coherent snapshot only after all asynchronous reads. A
   // changed row, owner, frozen metadata or revision can never publish ready.
   let current;
   try{beforeEffect?.();current=readSnapshot(input);}
   catch{if(hostEffectFailure)throw hostEffectFailure;current=null;}
   if(!current?.snapshot||bindingHash(current.snapshot)!==report.snapshotHash){report.status='stale';report.issues=[issue('PREFLIGHT_STALE')];}
   return reportWithResourceWarning();
  })();
  return work;
 }
 const stop=(): void=>{stopped=true;for(const entry of active)entry.controller.abort();};
 ownerSignal?.addEventListener('abort',stop,{once:true});if(ownerSignal?.aborted)stop();
 async function drain(): Promise<void>{stop();await boundedShutdown(Promise.allSettled([...active].map(entry=>entry.task)),'PREFLIGHT_STOP_TIMEOUT');ownerSignal?.removeEventListener('abort',stop);if(shutdownFailure)throw shutdownFailure;}
 return {handlers:{'timeline.export.preflight':preflight},drain};
}
