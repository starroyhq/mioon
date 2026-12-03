import {recordOutputLocale} from './output-asset-names.ts';
import {assertProjectStore} from './store-runtime.ts';
import {registeredProjectStoreForDatabase} from './project-media-storage.ts';
import {prepareTimelineReferenceHashes} from './timeline-reference-prepare.ts';
import {bindAgentTaskJobInside,taskEffectOrigin} from './agent/task-effects-v2.ts';
import {assertTimelineVolumeEnvelopeWorkspace as legacyAssertVolumeWorkspace,admitTimelineVolumeEnvelopeWrite,volumeEnvelopeMutationError} from './timeline-volume-envelope-admission.ts';
import {volumeEnvelopeFieldsAfterEdit,splitVolumeEnvelopeFields} from '../../contracts/src/timeline-volume-envelope.ts';
import {ownsStoreLock} from './store-runtime.ts';
import {timelineStorageFormat,timelineStorageSchema,readTimelineStorage} from './project-file/timeline-storage.ts';
import {isTimelineMutationResponseFor} from './timeline-record-format.ts';
import {bumpFormat5ContentStampInside,deleteFormat5TimelineInside} from './project-file/format5-timeline.ts';
import {FORMAT5_PROJECT_SCHEMA_VERSION} from './project-file/schema/databases.ts';
import {assertTimelineAudioRoleWorkspace as legacyAssertAudioRoleWorkspace,usesTimelineFrameTransaction} from './store-capabilities.ts';
import {createTimelineLoudnessTransactions} from './timeline-loudness-transactions.ts';
import {hasSelectedTimelineExportRange,timelineExportRangeBoundsIssue} from './timeline-export-range.ts';
import {freezeFormat5RenderSnapshot} from './format5-timeline-render.ts';
import {createTimelineExportResourceServices, readTimelineExportBasis, timelineExportResourceError} from './timeline-export-estimate.ts';
import {projectSupports4kExport,usesNativeTimelineExport} from './timeline-export-format.ts';
import {timeline4kImageStagingIssue} from './timeline-image-staging.ts';
import {assertFormat5RenderRecordReadable,assertProjectTimelineOutputLimits,timelineLimitError} from './timeline-format5-render-limits.ts';
import {retainedFormat5RenderLimit} from './timeline-retained-render-limit.ts';
import {sequenceExportBindingHash} from './timeline-preflight.ts';
import {createAgentTimelineMoveBoundary, createAgentTimelineGainBoundary} from './agent/timeline-edit-domain.ts';
import {createSubtitleMutations} from './timeline-subtitles.ts';
import {randomUUID} from 'node:crypto';
import {AppError,sourceFrameCount,timelineOutputPreset,DEFAULT_TIMELINE_OUTPUT_PRESET,TIMELINE_SUBTITLE_PROFILE_ID,timelineFormatSchemas} from '@mioon/contracts';
import {getTimelineFormat,readTimelineFormatOwner,readTimelineFormatState,assertTimelineFormatEligible} from './timeline-format.ts';
import {canonicalFormatValue} from './timeline-format-receipts.ts';
import {CLIP_LAYOUT_PROFILE} from '../../contracts/src/timeline-clip-layout.ts';
import {TIMELINE_RELATIVE_SUBTITLE_PROFILE_ID} from '../../contracts/src/timeline-subtitle-profile.ts';
import {freezeTimelineSnapshot} from './timeline-inputs.ts';
import {removeTimelineClipWithRipple} from './timeline-ripple-remove.ts';
import {initializeProjectTimelineFormat} from './project-timeline-format.ts';
import {newTimelineRecord} from './timeline-new-record.ts';
export {TIMELINE_LIMITS} from './timeline-inputs.ts';
import {readTimelinePreflightSnapshot} from './timeline-sources.ts';
import {createTimelineReplacementBoundary} from './timeline-replacement.ts';
import {appendTimelineShots,refreshTimelineSources} from './timeline-shot-sync.ts';
import {crossfadeTimelineClips} from './timeline-crossfade.ts';
import {setTimelineClipGains} from './timeline-clip-gains.ts';
import {assertClipTransformWorkspace,setTimelineClipTransform} from './timeline-clip-transform.ts';
import {clipTransformFieldsAfterEdit,splitClipTransformFields,type ClipTransform} from '../../contracts/src/timeline-clip-transform.ts';
import {assertClipTransitionWorkspace,pruneTimelineClipTransitions,setTimelineClipTransition} from './timeline-clip-transition.ts';
import {assertTransitionImageBudget} from './timeline-transition-filter.ts';
import type {ClipTransition} from '../../contracts/src/timeline-clip-transition.ts';
import {splitTimelineAtScenes} from './timeline-scene-split.ts';
import type {TimelineSceneSplitPlan} from './timeline-scene-split.ts';
import {readSceneSplitCuts} from './scene-history.ts';
import type {TimelineShotAppendPlan,TimelineSourceRefreshPlan} from './timeline-shot-sync.ts';
import {createTimelineRecoveryBoundary as legacyRecoveryBoundary,readTimelineReceipt,rejectTimelineMutation,invalidTimeline,admitTimelineImageResponse as legacyAdmitImageResponse,TIMELINE_RESPONSE_BYTES} from './timeline-recovery.ts';
import type {DatabaseSync} from 'node:sqlite';
import {getFormat5TimelineIssue} from '../../contracts/src/project-format5.ts';
import type {Format5Timeline} from '../../contracts/src/project-format5.ts';
import type {TimelineClipRecord,TimelineRecord,TimelineTrackRecord,TimelineSubtitleCueRecord} from './timeline-inputs.ts';
import type {TimelineRecoveryBoundary,TimelineRecoveryInput,TimelineRejectionState} from './timeline-recovery.ts';
import type {ReplacementInput} from './timeline-replacement.ts';
import {isProjectStore} from './project-file/store.ts';
import type {ProjectStore} from './project-file/store.ts';
import {canonicalJson} from './project-versions/document.ts';
import type {TimelineHistoryOperation} from './timeline-history-operations.ts';

interface TimelineRectInput {x: number;y: number;width: number;height: number}
interface TimelineClipPatch {
 rect?: TimelineRectInput;startFrame?: number;durationFrames?: number;sourceInFrame?: number;gain?: number;
 fadeInFrames?: number;fadeOutFrames?: number;colour?: Record<string,unknown>|null;audioRole?: string;
 volumeEnvelope?: unknown;name?: string;trackId?: string;hidden?: boolean;muted?: boolean;
}
type TimelineMutationInput = {
 [key: string]: unknown;
 projectId: string;requestId: string;expectedRevision: number;patch: TimelineClipPatch;
 expectedProjectRevision?: number;presetId?: string;clipId?: string;trackId?: string;assetId?: string;atFrame?: number;kind?: string;
 name?: string;startFrame?: number;durationFrames?: number;sourceInFrame?: number;gain?: number;
 fadeInFrames?: number;fadeOutFrames?: number;colour?: Record<string,unknown>|null;audioRole?: string;volumeEnvelope?: unknown;
 rect?: TimelineRectInput;exportSettings?: unknown;purpose?: string;deliveryName?: string;exportRange?: unknown;
 preflightSnapshotHash?: string;versionId?: string;
};
interface TimelinePreset {id: string;fps: number;width: number;height: number}
interface TimelineStore {db: DatabaseSync;put: (table: string,value: unknown)=>unknown;tx: <T>(callback: ()=>T)=>T}
interface TimelineTransactionContext {boundary: TimelineRecoveryBoundary;requestHash: string;write: ()=>void}
interface TimelineServiceDeps {
 beforeEffect?: ()=>void;
 required: (table: string,id: string)=>void;
 check: (timeline: {revision?: number},expectedRevision: number)=>void;
 hash: (value: unknown)=>string;
 now: ()=>string;
 exportResources?: Pick<ReturnType<typeof createTimelineExportResourceServices>,'selectedIssue'>;
 exportAdmission: {render: (input: TimelineMutationInput,options: unknown,callbacks: unknown)=>unknown};
}
interface RenderAdmission {timelineId?: string;snapshotHash: string;failure?: Error|null}
interface TimelineHistoryResult {
 projectId: string;timelineId: string|null;revision: number|null;cursor: number;length: number;
 canUndo: boolean;canRedo: boolean;undoEntry: unknown;redoEntry: unknown;
}
type DomainError = Error & {code: string;status: number;details?: Record<string,unknown>};
interface TimelineWriteOptions {sourceSemantics?: boolean}
export interface AgentTimelineCompensation {kind:string;id:string;before:Record<string,unknown>|null;after:Record<string,unknown>|null}

const defaultRect=(timeline: {width: number;height: number}): TimelineRectInput=>({x:0,y:0,width:timeline.width,height:timeline.height});
const timelineFrame=({fps,width,height}: TimelineRecord)=>({fps,width,height});
const editableTimelineSnapshot=(timeline: TimelineRecord,includeFormat=false)=>clone({
 tracks:timeline.tracks,clips:timeline.clips,durationFrames:timeline.durationFrames,
 ...(Object.hasOwn(timeline,'subtitles')?{subtitles:timeline.subtitles}:{}),
 ...(includeFormat?{format:timelineFrame(timeline)}:{}),
});
function recordTimelineEditInside(db: DatabaseSync, operation: TimelineHistoryOperation, timeline: TimelineRecord, before: unknown, after: unknown): void {
 if(!db.isTransaction)throw new TypeError('Timeline history requires its content transaction');
 const position=Number(db.prepare('SELECT position FROM timeline_history_cursors WHERE projectId=?').get(timeline.projectId)?.position??0)+1;
 db.prepare('DELETE FROM timeline_history WHERE projectId=? AND position>=?').run(timeline.projectId,position);
 db.prepare('INSERT INTO timeline_history(id,projectId,position,operation,createdAt,beforeSnapshot,afterSnapshot) VALUES(?,?,?,?,?,?,?)')
  .run(randomUUID(),timeline.projectId,position,operation,timeline.updatedAt,JSON.stringify(before),JSON.stringify(after));
 db.prepare('INSERT INTO timeline_history_cursors(projectId,position) VALUES(?,?) ON CONFLICT(projectId) DO UPDATE SET position=excluded.position').run(timeline.projectId,position);
}

/** Rebuild an edited array with the original JSON for every unchanged target.
 * Native revision triggers compare json_each().value, including key order and
 * escape spelling; canonicalizing the whole aggregate would invalidate other
 * Mio targets which this restoration did not change. */
function restoredTimelineJson(db: DatabaseSync, raw: string, value: TimelineRecord): string {
 const current=JSON.parse(raw) as Record<string,unknown>, desired=value as unknown as Record<string,unknown>;
 const set=(text:string,path:string,item:unknown):string=>String(db.prepare('SELECT json_set(?,?,json(?)) value').get(text,path,JSON.stringify(item))!.value);
 const array=(path:string,items:readonly {id:string}[]):string=>{
  const old=new Map(db.prepare('SELECT value FROM json_each(?,?)').all(raw,path).map(row=>{const text=String(row.value);return [(JSON.parse(text) as {id:string}).id,text] as const;}));
  return '['+items.map(item=>{const text=old.get(item.id);return text&&canonicalJson(JSON.parse(text))===canonicalJson(item)?text:JSON.stringify(item);}).join(',')+']';
 };
 for(const key of new Set([...Object.keys(current),...Object.keys(desired)])){
  if(key==='tracks'||key==='clips'){
   const text=array(`$.${key}`,value[key]);
   raw=String(db.prepare('SELECT json_set(?,?,json(?)) value').get(raw,`$.${key}`,text)!.value);continue;
  }
  if(key==='subtitles'&&value.subtitles){
   let subtitle=String(db.prepare("SELECT COALESCE(json_extract(?,'$.subtitles'),'{}') value").get(raw)!.value);
   subtitle=set(subtitle,'$.profileId',value.subtitles.profileId);
   if(value.subtitles.basisPresetId!==undefined)subtitle=set(subtitle,'$.basisPresetId',value.subtitles.basisPresetId);
   else if(Object.hasOwn((current.subtitles??{}) as object,'basisPresetId'))subtitle=String(db.prepare("SELECT json_remove(?,'$.basisPresetId') value").get(subtitle)!.value);
   subtitle=String(db.prepare("SELECT json_set(?,'$.cues',json(?)) value").get(subtitle,array('$.subtitles.cues',value.subtitles.cues))!.value);
   raw=String(db.prepare("SELECT json_set(?,'$.subtitles',json(?)) value").get(raw,subtitle)!.value);continue;
  }
  if(!Object.hasOwn(desired,key))raw=String(db.prepare('SELECT json_remove(?,?) value').get(raw,`$.${key}`)!.value);
  else if(canonicalJson(current[key]??null)!==canonicalJson(desired[key]??null))raw=set(raw,`$.${key}`,desired[key]);
 }
 return raw;
}

/** Mio's frame undo owns the subtitle basis but only touches cues that were
 * changed by the original step. The preview and compensator share this check. */
export function restoreTimelineFrameSubtitles(timeline: TimelineRecord,profile: unknown): void {
 if(profile===null){delete timeline.subtitles;return;}
 if(!profile||typeof profile!=='object'||!timeline.subtitles)invalidTimeline();
 const {profileId,basisPresetId}=profile as {profileId:unknown;basisPresetId?:unknown};
 if(typeof profileId!=='string'||basisPresetId!==undefined&&typeof basisPresetId!=='string')invalidTimeline();
 timeline.subtitles={profileId,...(basisPresetId===undefined?{}:{basisPresetId}),cues:timeline.subtitles.cues};
}

/** Version restore owns the existing transaction; it shares the same source,
 * LUT, subtitle, geometry, byte-budget and history boundaries as normal edits. */
export function restoreProjectTimelineInside(store: ProjectStore, desired: TimelineRecord | null, {requestId,now}: {requestId:string;now:string}): void {
 if(!isProjectStore(store)||!store.db.isTransaction)throw new TypeError('Timeline restoration requires the real project transaction');
 const format5=timelineStorageFormat(store.db,timelineStorageSchema(store.db))===FORMAT5_PROJECT_SCHEMA_VERSION;
 const row=format5?undefined:store.db.prepare('SELECT id,data FROM project.timelines WHERE projectId=?').get(store.projectId);
 const stored=format5?readTimelineStorage(store.db,store.projectId):null;
 const current=format5?stored?.timeline as TimelineRecord|null??null:row?JSON.parse(String(row.data)) as TimelineRecord:null;
 if(!desired){
  if(current){
   if(format5){deleteFormat5TimelineInside(store.db,'project',current.id);bumpFormat5ContentStampInside(store.db,'project');}
   else store.db.prepare('DELETE FROM project.timelines WHERE id=?').run(current.id);
  }
  return;
 }
 if(desired.projectId!==store.projectId)throw new AppError('PROJECT_ID_MISMATCH','时间线不属于此项目',400);
 const ledger=current?0:Number(store.db.prepare("SELECT revision FROM project.agent_task_target_revisions_v2 WHERE projectId=? AND kind='timeline' AND targetId=?").get(store.projectId,store.projectId)?.revision??0);
 const revision=Math.max(current?.revision??0,current?0:desired.revision,ledger);
 if(!Number.isSafeInteger(revision)||revision>=Number.MAX_SAFE_INTEGER)throw new AppError('TIMELINE_REVISION_LIMIT','时间线版本已达到安全上限',409);
 const timeline={...desired,revision:revision+1,updatedAt:now,...(current?{createdAt:current.createdAt}:{})};
 if(format5){
  // Native rows admit placeholder clips without a managed asset; the legacy
  // media boundary would reject them. The put path and commit fence validate
  // the whole format-5 aggregate, including anchors and native row identity.
  const issue=getFormat5TimelineIssue(timeline as unknown as Format5Timeline,{projectId:store.projectId});
  if(issue)throw new AppError(issue.code,issue.message,422,{database:'project',reason:'metadata'});
 }else{
  const boundary=legacyRecoveryBoundary(store.db,{projectId:store.projectId,requestId});
  boundary.validate(timeline);legacyAdmitImageResponse(timeline);
 }
 const before=current?editableTimelineSnapshot(current,true):{tracks:[],clips:[],durationFrames:0,format:timelineFrame(timeline)};
 const after=editableTimelineSnapshot(timeline,true);
 admitTimelineVolumeEnvelopeWrite(timeline,{before,after,related:{projectId:store.projectId,requestId}});
 if(format5){
  if(current&&current.id!==timeline.id)throw new AppError('TIMELINE_IDENTITY_IMMUTABLE','时间线身份不可替换',409);
  store.put('timelines',timeline);
 }else{
  const raw=current?restoredTimelineJson(store.db,String(row!.data),timeline):canonicalJson(timeline);
  if(current&&current.id!==timeline.id)store.db.prepare('DELETE FROM project.timelines WHERE id=?').run(current.id);
  store.db.prepare('INSERT INTO project.timelines(id,projectId,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(timeline.id,store.projectId,raw);
 }
 recordTimelineEditInside(store.db,'project.version.restore',timeline,before,after);
}
// The shared wire schema admits every preset's envelope. Submitted rectangles
// still receive the legacy input-validation error against this saved pair;
// persisted corruption continues through the separate aggregate boundary.
function validateSubmittedRect(timeline: {width: number;height: number},rect: TimelineRectInput,path: string[]): void{
 if(rect.x+rect.width>timeline.width||rect.y+rect.height>timeline.height)
  throw new AppError('VALIDATION_ERROR','输入字段无效',400,{issues:[{path,message:`Rectangle must stay inside the ${timeline.width}×${timeline.height} output`}]});
}
const clone=(value: unknown)=>JSON.parse(JSON.stringify(value));

// The timeline is its own aggregate: revision checks and idempotent responses
// must be committed in the same SQLite transaction as every mutation.
export function createTimelineServices(store: TimelineStore,{required,check,hash,now,exportAdmission,exportResources,beforeEffect}: TimelineServiceDeps){
 assertProjectStore(store);
 const resources=exportResources??createTimelineExportResourceServices(store);
 const assertTimelineAudioRoleWorkspace=legacyAssertAudioRoleWorkspace;
 const assertTimelineVolumeEnvelopeWorkspace=legacyAssertVolumeWorkspace;
 const createTimelineRecoveryBoundary: (db: DatabaseSync,input: TimelineMutationInput)=>TimelineRecoveryBoundary=legacyRecoveryBoundary as never;
 // Format 3/4 responses validate the legacy record shape; a format-5 project
 // additionally allows its own muted/soundOnly clip fields but nothing else.
 const isTimelineMutationResponse: (operation: string,input: unknown,response: unknown)=>boolean=
  (operation,input,response)=>isTimelineMutationResponseFor(store.db,operation,input,response);
 const admitTimelineImageResponse=(value: unknown): void=>{legacyAdmitImageResponse(value as TimelineRecord);};
 const {db,put,tx}=store;
 // The trusted host opens the actual project format. No RPC input can opt a
 // format-3 project into writing the new geometry.
 const format4=()=>usesTimelineFrameTransaction(db);
 const format5Store=()=>isProjectStore(store)&&usesNativeTimelineExport(store.db);
 function find(projectId: string): TimelineRecord|null{
  const snapshot=readTimelineStorage(db,projectId);
  if(!snapshot)return null;
  const value=snapshot.timeline as TimelineRecord;assertTimelineAudioRoleWorkspace(db,value);return value;
 }
 function ensure(projectId: string): TimelineRecord{
  required('projects',projectId);
  const existing=find(projectId);
  if(existing)return existing;
  assertProjectStore(store);
  return put('timelines',newTimeline(projectId)) as TimelineRecord;
 }
 function newTimeline(projectId: string,preset: TimelinePreset=timelineOutputPreset(DEFAULT_TIMELINE_OUTPUT_PRESET) as TimelinePreset): TimelineRecord{
  return newTimelineRecord(projectId,preset,now);
 }
 function track(timeline: TimelineRecord,id: string): TimelineTrackRecord{
  const result=timeline.tracks.find(item=>item.id===id);
  if(!result)throw new AppError('TRACK_NOT_FOUND','轨道不属于此时间线',404,{trackId:id});
  return result;
 }
 function clip(timeline: TimelineRecord,id: string): TimelineClipRecord{
  const result=timeline.clips.find(item=>item.id===id);
  if(!result)throw new AppError('CLIP_NOT_FOUND','片段不属于此时间线',404,{clipId:id});
  return result;
 }
 function transaction<T>(operation: string,input: TimelineRecoveryInput,apply: (context: TimelineTransactionContext)=>T,boundary: TimelineRecoveryBoundary=createTimelineRecoveryBoundary(db,input as TimelineMutationInput)): T{
  assertTimelineAudioRoleWorkspace(db,input);
  assertTimelineVolumeEnvelopeWorkspace(db,input);
  assertProjectStore(store);
  const state: TimelineRejectionState={operation,receiptAbsent:false,writesStarted:false,transactionEntered:false,callbackFailed:false,ownedScope:()=>ownsStoreLock(store)};
  const write=()=>{state.writesStarted=true;};
  try{return tx(()=>{
   state.transactionEntered=true;
   try{
    const requestHash=hash({operation,input}),previous=readTimelineReceipt(db,input,operation);
    if(previous&&previous.requestHash!==requestHash)
     throw new AppError('IDEMPOTENCY_CONFLICT','同一时间线请求 ID 已用于不同内容',409,{requestId:input.requestId});
    if(previous)return boundary.replay(operation,previous.response as string) as T;
    state.receiptAbsent=true;
    assertProjectStore(store);
    return apply({boundary,requestHash,write});
   }catch(error){state.callbackFailed=true;throw error;}
  });}catch(error){rejectTimelineMutation(db,input,error,state);throw error;}
 }
 function editable(timeline: TimelineRecord,input: {expectedRevision: number}): void{
  check(timeline,input.expectedRevision);
  if(timeline.revision===Number.MAX_SAFE_INTEGER)throw new AppError('TIMELINE_REVISION_LIMIT','时间线版本已达到安全上限',409);
 }
 function currentOrEnsure(input: {projectId: string},boundary: TimelineRecoveryBoundary,write: ()=>void,{sourceSemantics=true}: TimelineWriteOptions={}): TimelineRecord{
  const current=boundary.read({legacyMissingProject:true,sourceSemantics});
  if(current)return current;
  // ensure() is itself a write on legacy projects. A later error in this
  // attempt is deliberately ineligible for pre-write rejection proof.
  write();ensure(input.projectId as string);
  const created=boundary.read();if(!created)invalidTimeline();return created;
 }
 function saveResponse(operation: string,input: TimelineRecoveryInput,requestHash: string,response: unknown,boundary: TimelineRecoveryBoundary): unknown{
  // Do not reconstruct a response from the current aggregate on retries. An
  // old successful request must return precisely its original response.
  if(!isTimelineMutationResponse(operation,input,response))invalidTimeline();
  db.prepare('INSERT INTO timeline_requests(requestId,requestHash,response) VALUES(?,?,?)').run(input.requestId as string,requestHash,JSON.stringify(response));
  if(operation==='timeline.format.set')db.prepare('INSERT INTO timeline_format_requests(requestId,projectId,input) VALUES(?,?,?)').run(input.requestId as string,input.projectId,canonicalFormatValue(input) as string);
  boundary.verify(operation,response,requestHash);
  return response;
 }
 // History owns only editable timeline state. Revisions, IDs/timestamps of the
 // aggregate, media, selected versions, jobs and exports are never restored.
 const snapshot=(timeline: TimelineRecord)=>editableTimelineSnapshot(timeline,format4());
 const cursor=(projectId: string): number=>(db.prepare('SELECT position FROM timeline_history_cursors WHERE projectId=?').get(projectId)?.position as number|undefined)??0;
 const setCursor=(projectId: string,position: number): void=>{db.prepare('INSERT INTO timeline_history_cursors(projectId,position) VALUES(?,?) ON CONFLICT(projectId) DO UPDATE SET position=excluded.position').run(projectId,position);};
 function history(projectId: string): TimelineHistoryResult{
  required('projects',projectId);
  // One SQLite statement gives even independent connections a single read
  // snapshot. Metadata reads never initialize a timeline or acquire a write lock.
  const row=db.prepare(`SELECT t.data AS timeline,COALESCE(c.position,0) AS position,
   (SELECT COUNT(*) FROM timeline_history h WHERE h.projectId=p.id) AS length,
   (SELECT json_object('id',h.id,'operation',h.operation,'createdAt',h.createdAt) FROM timeline_history h WHERE h.projectId=p.id AND h.position=c.position) AS undoEntry,
   (SELECT json_object('id',h.id,'operation',h.operation,'createdAt',h.createdAt) FROM timeline_history h WHERE h.projectId=p.id AND h.position=COALESCE(c.position,0)+1) AS redoEntry
   FROM projects p LEFT JOIN timelines t ON t.projectId=p.id LEFT JOIN timeline_history_cursors c ON c.projectId=p.id WHERE p.id=?`).get(projectId)!;
  const timeline=row.timeline?JSON.parse(row.timeline as string):null,position=row.position as number,length=row.length as number;
  return {projectId,timelineId:timeline?.id??null,revision:timeline?.revision??null,cursor:position,length,canUndo:position>0,canRedo:position<length,
   undoEntry:row.undoEntry?JSON.parse(row.undoEntry as string):null,redoEntry:row.redoEntry?JSON.parse(row.redoEntry as string):null};
 }
 function recordEdit(operation: TimelineHistoryOperation,timeline: TimelineRecord,before: unknown): void{
  recordTimelineEditInside(db,operation,timeline,before,snapshot(timeline));
 }
 function travel(operation: string,input: TimelineMutationInput,direction: number): unknown{
  return transaction(operation,input,({boundary,requestHash,write})=>{
   let timeline=boundary.read({legacyMissingProject:true});
   const empty=()=>new AppError(direction<0?'NOTHING_TO_UNDO':'NOTHING_TO_REDO',direction<0?'没有可撤销的时间线编辑':'没有可重做的时间线编辑',409);
   if(!timeline)throw empty();
   editable(timeline,input);
   const position=cursor(input.projectId),column=direction<0?'beforeSnapshot':'afterSnapshot';
   const entry=db.prepare(`SELECT operation, CASE WHEN typeof(${column})='text' AND length(CAST(${column} AS BLOB)) BETWEEN 1 AND ${TIMELINE_RESPONSE_BYTES} THEN ${column} END AS snapshot,
    CASE WHEN operation='project.version.restore' AND typeof(afterSnapshot)='text' AND length(CAST(afterSnapshot AS BLOB)) BETWEEN 1 AND ${TIMELINE_RESPONSE_BYTES} THEN afterSnapshot END AS versionRestoreAfter
    FROM timeline_history WHERE projectId=? AND position=?`).get(input.projectId,position+(direction>0?1:0));
   if(!entry)throw empty();
   const before=snapshot(timeline);
   const restoreAfter=direction<0&&entry.operation==='project.version.restore'?entry.versionRestoreAfter:undefined;
   timeline=boundary.restored(timeline,entry.snapshot as string,entry.operation==='timeline.format.set',restoreAfter);
   timeline.revision++;
   timeline.updatedAt=now();
   admitTimelineImageResponse(timeline);
   admitTimelineVolumeEnvelopeWrite(timeline,{before,after:snapshot(timeline),related:input});
   write();put('timelines',timeline);
   setCursor(input.projectId,position+direction);
   return saveResponse(operation,input,requestHash,timeline,boundary);
  });
 }
 // respond wraps the saved timeline for operations whose acknowledgement also
 // carries per-item outcomes; by default the response is the timeline itself.
 function mutate(operation: TimelineHistoryOperation,input: TimelineMutationInput,apply: (timeline: TimelineRecord,boundary: TimelineRecoveryBoundary)=>void,specialBoundary?: TimelineRecoveryBoundary,respond?: (timeline: TimelineRecord)=>unknown): unknown{
  return transaction(operation,input,({boundary,requestHash,write})=>{
   const submittedRect=operation==='timeline.clip.add'?input.rect:operation==='timeline.clip.update'?input.patch.rect:undefined;
   // Check explicit input before legacy ensure() can write an absent timeline.
   const current=submittedRect===undefined?undefined:boundary.read({legacyMissingProject:true});
   // In format 4 a rectangle saved for a stale revision may fit its original
   // frame but not the current frame. Give the caller a proven CAS rejection
   // before validating the rectangle against the newer dimensions.
   if(current&&current.revision!==input.expectedRevision&&format4())check(current,input.expectedRevision);
   if(operation==='timeline.clip.update'&&current?.clips.find(item=>item.id===input.clipId)?.layout){
    editable(current,input);
    throw new AppError('CLIP_LAYOUT_RECT_READ_ONLY','相对布局的片段请通过片段变换调整画面',409,{clipId:input.clipId});
   }
   if(submittedRect!==undefined)validateSubmittedRect((current??timelineOutputPreset(DEFAULT_TIMELINE_OUTPUT_PRESET))!,submittedRect,operation==='timeline.clip.add'?['rect']:['patch','rect']);
   const timeline=specialBoundary?boundary.read()!:(current??currentOrEnsure(input,boundary,write));
   editable(timeline,input);
   const before=snapshot(timeline);
   apply(timeline,boundary);
   boundary.validate(timeline);
   // Transitions follow their cut; an edit that leaves one without room removes it.
   pruneTimelineClipTransitions(timeline,boundary);
   timeline.revision++;
   timeline.updatedAt=now();
   admitTimelineImageResponse(timeline);
   admitTimelineVolumeEnvelopeWrite(timeline,{before,after:snapshot(timeline),related:input});
   write();put('timelines',timeline);
   recordEdit(operation,timeline,before);
   return saveResponse(operation,input,requestHash,respond?respond(timeline):timeline,boundary);
  },specialBoundary);
 }
 // One split edit, shared by the single split and the scene split: the left
 // clip is shortened in place and the right clip is inserted after it.
 function splitClip(timeline: TimelineRecord,left: TimelineClipRecord,atFrame: number,boundary: TimelineRecoveryBoundary): TimelineClipRecord{
  const end=left.startFrame+left.durationFrames;
  if(atFrame<=left.startFrame||atFrame>=end)
   throw new AppError('SPLIT_BOUNDS','分割点必须位于所选片段内部，不能位于起止帧',400,{clipId:left.id,startFrame:left.startFrame,endFrame:end,atFrame});
  const source=boundary.asset(left.assetId),leftDuration=atFrame-left.startFrame;
  const fadeInFrames=left.fadeInFrames??0,fadeOutFrames=left.fadeOutFrames??0;
  if(leftDuration<fadeInFrames||leftDuration>left.durationFrames-fadeOutFrames)
   throw new AppError('SPLIT_FADE_BOUNDS','分割点不能位于音频淡入或淡出内部；可在淡入结束或淡出开始帧分割',400,{clipId:left.id,atFrame,minFrame:left.startFrame+fadeInFrames,maxFrame:end-fadeOutFrames});
  // A still has no advancing source clock. Moving media keeps contiguous
  // source ranges; copying the complete clip also preserves frozen references.
  let envelopes;try{envelopes=splitVolumeEnvelopeFields(left as never,leftDuration as never);}
  catch{throw volumeEnvelopeMutationError('TIMELINE_VOLUME_ENVELOPE_INVALID');}
  // Each part keeps the keyframes on its side; the cut gets the interpolated value.
  const transforms=splitClipTransformFields(left as never,leftDuration);
  const right={...clone(left),...(envelopes as [unknown,unknown])[1] as object,...transforms[1],id:randomUUID(),startFrame:atFrame,durationFrames:end-atFrame,
   sourceInFrame:(source.mimeType.startsWith('image/')?0:left.sourceInFrame+leftDuration) as number} as TimelineClipRecord;
  // Preserve the original envelope at its two outer edges. Do not introduce
  // keys into legacy clips or make an omitted zero explicit at an inner edge.
  if(Object.hasOwn(left,'fadeInFrames'))right.fadeInFrames=0;
  // The new inner cut is plain; a transition stays with the outer cut.
  delete (right as TimelineClipRecord&{transitionIn?: unknown}).transitionIn;
  if(Object.hasOwn(left,'fadeOutFrames'))left.fadeOutFrames=0;
  Object.assign(left,(envelopes as [unknown,unknown])[0] as object,transforms[0]);
  left.durationFrames=leftDuration;
  timeline.clips.splice(timeline.clips.indexOf(left)+1,0,right);
  return right;
 }
 function updateClip(input: TimelineMutationInput,boundary?: TimelineRecoveryBoundary): unknown{
  return mutate('timeline.clip.update',input,timeline=>{
   const target=clip(timeline,input.clipId as string);let envelope;
   try{envelope=volumeEnvelopeFieldsAfterEdit(target as never,input.patch as never);}
   catch{throw volumeEnvelopeMutationError('TIMELINE_VOLUME_ENVELOPE_INVALID');}
   // Trims keep clip-local keyframe times; a shrink cuts keyframes past the new end.
   const transform=clipTransformFieldsAfterEdit(target as never,input.patch as {durationFrames?: number});
   Object.assign(target,input.patch,envelope,transform);
  },boundary);
 }
 function checkFormat5RenderResources(input: TimelineMutationInput): void{
  if(input.purpose!=='export')return;
  const basis=readTimelineExportBasis(store as ProjectStore,input.projectId);
  if(!basis||basis.revision!==input.expectedRevision)return;
  assertProjectTimelineOutputLimits(db,basis,input.exportSettings);
  if(basis.durationFrames===0||timelineExportRangeBoundsIssue(input,basis.durationFrames))return;
  const problem=resources.selectedIssue(input,basis);
  if(problem)throw timelineExportResourceError(problem);
 }
 function checkRenderImageStaging(snapshot: unknown): void{
  const issue=timeline4kImageStagingIssue(snapshot);
  if(issue)throw timelineExportResourceError(issue);
 }
 function renderSnapshot(input: TimelineMutationInput,boundary: TimelineRecoveryBoundary,write: ()=>void,expectedTimelineId?: string): unknown{
  // Format 5 stores native clip/cue rows; project them into the renderer's frozen
  // legacy snapshot through the TSb export ticket rules instead of the legacy
  // aggregate reader.
  if(isProjectStore(store)&&usesNativeTimelineExport(store.db)){
   checkFormat5RenderResources(input);
   const frozen=freezeFormat5RenderSnapshot(store,input);
   if(expectedTimelineId!==undefined&&(frozen as {timeline:{id:string}}).timeline.id!==expectedTimelineId)
    throw new AppError('TIMELINE_SOURCE_UNAVAILABLE','项目中的时间线或关联素材不可用',404);
   if(input.preflightSnapshotHash!==undefined&&sequenceExportBindingHash(frozen)!==input.preflightSnapshotHash)
    throw new AppError('PREFLIGHT_STALE','导出检查已过期，请重新检查已保存的时间线',409);
   checkRenderImageStaging(frozen);
   return frozen;
  }
  // Explicit settings/ranges cannot initialize a timeline. The omitted path retains
  // exactly its historical lazy-initialization and frozen projection behavior.
  const timeline=input.exportSettings===undefined&&!hasSelectedTimelineExportRange(input)?currentOrEnsure(input,boundary,write,{sourceSemantics:false}):boundary.read({legacyMissingProject:true,sourceSemantics:false});
  if(expectedTimelineId!==undefined&&timeline?.id!==expectedTimelineId)throw new AppError('TIMELINE_SOURCE_UNAVAILABLE','项目中的时间线或关联素材不可用',404);
  if(!timeline)throw new AppError('EMPTY_TIMELINE','请先向时间线添加片段');
  check(timeline,input.expectedRevision);
  boundary.validate(clone(timeline));
  if(!timeline.clips.length)throw new AppError('EMPTY_TIMELINE','请先向时间线添加片段');
  const rangeIssue=timelineExportRangeBoundsIssue(input,timeline.durationFrames);
  if(rangeIssue)throw new AppError(rangeIssue.code as string,rangeIssue.message as string,rangeIssue.status as number);
  assertProjectTimelineOutputLimits(db,timeline,input.exportSettings);
  if(input.purpose==='export'){
   const problem=resources.selectedIssue(input,timeline);
   if(problem)throw timelineExportResourceError(problem);
  }
  const frozen=freezeTimelineSnapshot(timeline,boundary.sources(timeline),input.exportSettings,input);
  // The colour plan counts images per clip; a transition shows two at once.
  assertTransitionImageBudget(frozen as never);
  checkRenderImageStaging(frozen);
  if(input.preflightSnapshotHash!==undefined){
   let current;
   try{current=readTimelinePreflightSnapshot(store,input.projectId,input.exportSettings,input).snapshot;}
   catch{throw new AppError('PREFLIGHT_STALE','导出检查已过期，请重新检查已保存的时间线',409);}
   if(!current||hash(current)!==input.preflightSnapshotHash||hash(frozen)!==input.preflightSnapshotHash)
    throw new AppError('PREFLIGHT_STALE','导出检查已过期，请重新检查已保存的时间线',409);
  }
  return frozen;
 }
 function renderFormat5(input: TimelineMutationInput,outputLocale?: unknown): unknown{
  // The legacy receipt verifier reconstructs/validates the released aggregate;
  // format 5 has its own projected snapshot, so keep the same immutable request
  // receipt shape but verify replay by the stored request hash instead.
  const rejection: TimelineRejectionState={operation:'timeline.render',receiptAbsent:false,writesStarted:false,
   transactionEntered:false,callbackFailed:false,ownedScope:()=>ownsStoreLock(store)};
  try{return tx(()=>{
   rejection.transactionEntered=true;
   const requestHash=hash({operation:'timeline.render',input});
   const previous=db.prepare('SELECT requestHash,response FROM timeline_requests WHERE requestId=?')
     .get(input.requestId as string) as {requestHash?:string;response?:string}|undefined;
   if(previous){
    if(previous.requestHash!==requestHash)throw new AppError('IDEMPOTENCY_CONFLICT','同一时间线请求 ID 已用于不同内容',409,{requestId:input.requestId});
    const accepted=JSON.parse(String(previous.response));
    const retainedLimit=retainedFormat5RenderLimit(db,accepted,{projectId:input.projectId,requestId:input.requestId,input});
    if(retainedLimit)throw timelineLimitError(retainedLimit);
    // The admission receipt stays immutable for desktop intent recovery.
    // Exact replay can also surface this job's terminal source refusal.
    if(input.purpose==='export'&&input.preflightSnapshotHash!==undefined){
     const failure=db.prepare(`SELECT json_extract(data,'$.error') AS error, json_extract(data,'$.updatedAt') AS updatedAt,
      json_extract(data,'$.renderAttemptId') AS renderAttemptId, json_extract(data,'$.audioCheck') AS audioCheck
      FROM main.exports WHERE id=? AND projectId=? AND json_extract(data,'$.requestId')=?
      AND json_extract(data,'$.status')='failed' AND json_extract(data,'$.error.code')='MANAGED_SOURCE_CHANGED'
      AND length(CAST(json_extract(data,'$.error') AS BLOB))<=4096
      AND coalesce(length(CAST(json_extract(data,'$.audioCheck') AS BLOB)),0)<=16384`)
      .get(accepted.id,input.projectId as string,input.requestId as string);
     if(typeof failure?.error==='string')return {...accepted,status:'failed',error:JSON.parse(failure.error),updatedAt:failure.updatedAt,
      ...(typeof failure.renderAttemptId==='string'?{renderAttemptId:failure.renderAttemptId}:{}),
      ...(typeof failure.audioCheck==='string'?{audioCheck:JSON.parse(failure.audioCheck)}:{})};
    }
    return accepted;
   }
   rejection.receiptAbsent=true;
   try{checkFormat5RenderResources(input);}
   catch(error){rejection.callbackFailed=true;throw error;}
   const stale = (): never => {throw new AppError('PREFLIGHT_STALE','导出检查已过期，请重新检查已保存的时间线',409,
    {mutationOutcome:'not_applied',operation:'timeline.render',projectId:input.projectId,requestId:input.requestId});};
   let frozen: unknown;
   const proof={projectId:input.projectId,requestId:input.requestId};
   try {frozen=freezeFormat5RenderSnapshot(store as unknown as Parameters<typeof freezeFormat5RenderSnapshot>[0],input,{assertRenderLimits:true,proof});}
   catch(error) {
    if(input.preflightSnapshotHash!==undefined&&error instanceof AppError&&
     ['TIMELINE_SOURCE_UNAVAILABLE','EXPORT_BLOCKED','EMPTY_TIMELINE'].includes(error.code)) stale();
    throw error;
   }
   if(input.preflightSnapshotHash!==undefined&&sequenceExportBindingHash(frozen)!==input.preflightSnapshotHash) stale();
   try{checkRenderImageStaging(frozen);}
   catch(error){rejection.callbackFailed=true;throw error;}
   const createdAt=now();
   const result={id:randomUUID(),projectId:input.projectId,requestId:input.requestId,mode:'timeline',purpose:input.purpose,
     timelineRevision:(frozen as {timeline:{revision:number}}).timeline.revision,snapshot:frozen,status:'queued',
     assetId:null,url:null,error:null,createdAt,updatedAt:createdAt};
   if(!projectSupports4kExport(db))assertFormat5RenderRecordReadable(result,input,proof);
   put('exports',result);
   recordOutputLocale(db,result.id,requestHash,outputLocale);
   bindAgentTaskJobInside(db,'export',result.id);
   db.prepare('INSERT INTO timeline_requests(requestId,requestHash,response) VALUES(?,?,?)')
     .run(input.requestId as string,requestHash,JSON.stringify(result));
   return result;
  });}catch(error){rejectTimelineMutation(db,input,error,rejection);throw error;}
 }
 function render(input: TimelineMutationInput,admission?: RenderAdmission,outputLocale?: unknown): unknown{
  return transaction('timeline.render',input,({boundary,requestHash,write})=>{
   const frozen=renderSnapshot(input,boundary,write,admission?.timelineId);
   if(admission&&hash(frozen)!==admission.snapshotHash)
    throw new AppError('EXPORT_CAPABILITY_STALE','时间线或素材元数据已变化，请重新检查当前导出配置',409);
   if(admission?.failure)throw admission.failure;
   const createdAt=now();
   const result={id:randomUUID(),projectId:input.projectId,requestId:input.requestId,mode:'timeline',purpose:input.purpose,timelineRevision:(frozen as {timeline:{revision:number}}).timeline.revision,snapshot:frozen,status:'queued',assetId:null,url:null,error:null,createdAt,updatedAt:createdAt};
   write();put('exports',result);
   recordOutputLocale(db,result.id,requestHash,outputLocale);
   bindAgentTaskJobInside(db,'export',result.id);
   const response=saveResponse('timeline.render',input,requestHash,result,boundary);

   return response;
  });
 }
 const handlers: Record<string, (input: TimelineMutationInput,options?: unknown)=>unknown>={
  // Handlers share one aggregate transaction and receipt boundary.
  ...(createSubtitleMutations(mutate) as unknown as Record<string, (input: TimelineMutationInput,options?: unknown)=>unknown>),
  'timeline.format.get':(input: TimelineMutationInput)=>getTimelineFormat(db,input,{store,frameTransaction:format4()}),
  'timeline.format.set':(input: TimelineMutationInput)=>transaction('timeline.format.set',input,({boundary,requestHash,write})=>{
   const context=readTimelineFormatOwner(db,input);
   check(context.project,input.expectedProjectRevision as number);
   const revision=context.timeline?.revision??0;
   if(revision!==input.expectedRevision)throw new AppError('REVISION_CONFLICT','时间线已有新版本，请重新读取后再修改',409,{expectedRevision:input.expectedRevision,currentRevision:revision});
   if(revision===Number.MAX_SAFE_INTEGER)throw new AppError('TIMELINE_REVISION_LIMIT','时间线版本已达到安全上限',409);
   const frameTransaction=format4();
   if(!frameTransaction&&!timelineFormatSchemas['timeline.format.set'].safeParse(input).success)
    throw new AppError('TIMELINE_FORMAT_LOCKED','此项目的画框修改需要格式 4',409);
   assertTimelineFormatEligible(readTimelineFormatState(db,input,{admission:true,context,store,frameTransaction}),frameTransaction);
   const preset=timelineOutputPreset(input.presetId)!;
   const basis=timelineOutputPreset(context.timeline??DEFAULT_TIMELINE_OUTPUT_PRESET)!;
   if((context.timeline||frameTransaction)&&basis.id===preset.id)
    throw new AppError('TIMELINE_FORMAT_UNCHANGED','时间线已使用此输出规格',409);
   if(frameTransaction&&Math.min(basis.width,basis.height)!==Math.min(preset.width,preset.height))
    throw new AppError('TIMELINE_FORMAT_TIER_MISMATCH','修改比例时必须保留当前画框的短边档位',409);
   const timeline=context.timeline??newTimeline(input.projectId,frameTransaction?basis:preset);
   const before=frameTransaction?snapshot(timeline):undefined;
   if(frameTransaction){
    for(const clip of timeline.clips)clip.layout??={profileId:CLIP_LAYOUT_PROFILE,basisPresetId:basis.id};
    if(timeline.subtitles?.profileId===TIMELINE_SUBTITLE_PROFILE_ID){
     timeline.subtitles={...timeline.subtitles,profileId:TIMELINE_RELATIVE_SUBTITLE_PROFILE_ID,basisPresetId:basis.id};
    }
   }
   timeline.fps=preset.fps;timeline.width=preset.width;timeline.height=preset.height;
   if(context.timeline){timeline.revision++;timeline.updatedAt=now();}
   if(frameTransaction){
    admitTimelineImageResponse(timeline);
    admitTimelineVolumeEnvelopeWrite(timeline,{before,after:snapshot(timeline),related:input});
    if(Buffer.byteLength(JSON.stringify(timeline))>TIMELINE_RESPONSE_BYTES)
     throw new AppError('TIMELINE_FORMAT_SNAPSHOT_LIMIT','修改画框会超过时间线保存上限',409);
   }
   boundary.validate(timeline);
   if(frameTransaction)taskEffectOrigin()?.beforeTimelineFrameWrite?.(timeline);
   write();put('timelines',timeline);
   if(frameTransaction)recordEdit('timeline.format.set',timeline,before);
   return saveResponse('timeline.format.set',input,requestHash,timeline,boundary);
  }),
  'timeline.get':(input: TimelineMutationInput)=>ensure(input.projectId),
  'timeline.history.get':(input: TimelineMutationInput)=>history(input.projectId),
  'timeline.undo':(input: TimelineMutationInput)=>travel('timeline.undo',input,-1),
  'timeline.redo':(input: TimelineMutationInput)=>travel('timeline.redo',input,1),
  'timeline.track.add':(input: TimelineMutationInput)=>mutate('timeline.track.add',input,timeline=>{
   const number=timeline.tracks.filter(item=>item.kind===input.kind).length+1;
   timeline.tracks.push({id:randomUUID(),name:input.name||`${input.kind==='video'?'Video':'Audio'} ${number}`,kind:input.kind as string,orderIndex:Math.max(-1,...timeline.tracks.map(item=>item.orderIndex))+1,hidden:false,muted:false});
  }),
  'timeline.track.update':(input: TimelineMutationInput)=>mutate('timeline.track.update',input,timeline=>{
   const lane=track(timeline,input.trackId as string);
   if(lane.kind==='audio'&&input.patch.hidden!==undefined)
    throw new AppError('AUDIO_HIDDEN_UNSUPPORTED','音频轨道不支持隐藏画面，请使用静音');
   Object.assign(lane,input.patch);
  }),
  'timeline.clip.add':(input: TimelineMutationInput)=>mutate('timeline.clip.add',input,(timeline,boundary)=>{
   const source=boundary.inputAsset(input.assetId as string);
   timeline.clips.push({id:randomUUID(),trackId:input.trackId as string,assetId:input.assetId as string,name:input.name||source.name||'Clip',startFrame:input.startFrame as number,durationFrames:input.durationFrames as number,sourceInFrame:input.sourceInFrame??0,rect:input.rect||defaultRect(timeline),gain:input.gain??1,
    ...Object.fromEntries(['fadeInFrames','fadeOutFrames','colour','audioRole','volumeEnvelope'].filter(field=>input[field]!==undefined).map(field=>[field,input[field]]))});
  }),
  'timeline.clip.update':(input: TimelineMutationInput)=>updateClip(input),
  'timeline.clip.replaceSource':(input: TimelineMutationInput)=>{
   const boundary=createTimelineReplacementBoundary(db,input as unknown as ReplacementInput);
   return mutate('timeline.clip.replaceSource',input,boundary.apply,boundary);
  },
  'timeline.clip.remove':(input: TimelineMutationInput)=>mutate('timeline.clip.remove',input,timeline=>{
   clip(timeline,input.clipId as string);
   timeline.clips=timeline.clips.filter(item=>item.id!==input.clipId);
  }),
  'timeline.clip.rippleRemove':(input: TimelineMutationInput)=>mutate('timeline.clip.rippleRemove',input,timeline=>removeTimelineClipWithRipple(timeline,input.clipId as string)),
  'timeline.clip.split':(input: TimelineMutationInput)=>mutate('timeline.clip.split',input,(timeline,boundary)=>{
   splitClip(timeline,clip(timeline,input.clipId as string),input.atFrame as number,boundary);
  }),
  'timeline.clip.splitAtScenes':(input: TimelineMutationInput)=>{
   let plan: TimelineSceneSplitPlan|undefined;
   return mutate('timeline.clip.splitAtScenes',input,(timeline,boundary)=>{
    const cuts=readSceneSplitCuts(db,input.projectId,input.assetId as string,input.resultId as string);
    plan=splitTimelineAtScenes(timeline,input.assetId as string,cuts,(piece,atFrame)=>splitClip(timeline,piece,atFrame,boundary));
   },undefined,timeline=>({operation:'timeline.clip.splitAtScenes',requestId:input.requestId,timeline,...plan}));
  },
  'timeline.clip.crossfade':(input: TimelineMutationInput)=>{
   let plan: ReturnType<typeof crossfadeTimelineClips>|undefined;
   return mutate('timeline.clip.crossfade',input,(timeline,boundary)=>{plan=crossfadeTimelineClips(timeline,boundary,input.outgoingClipId as string,input.incomingClipId as string);},undefined,
    timeline=>({operation:'timeline.clip.crossfade',requestId:input.requestId,timeline,...plan}));
  },
  'timeline.clip.setGains':(input: TimelineMutationInput)=>{
   let plan: ReturnType<typeof setTimelineClipGains>|undefined;
   return mutate('timeline.clip.setGains',input,(timeline,boundary)=>{plan=setTimelineClipGains(timeline,boundary,input.gains as {clipId: string;gain: number}[]);},undefined,
    timeline=>({operation:'timeline.clip.setGains',requestId:input.requestId,timeline,...plan}));
  },
  'timeline.clip.setTransform':(input: TimelineMutationInput)=>{
   let plan: ReturnType<typeof setTimelineClipTransform>|undefined;
   return mutate('timeline.clip.setTransform',input,(timeline,boundary)=>{
    assertClipTransformWorkspace(db);
    plan=setTimelineClipTransform(timeline,boundary,input.clipId as string,input.transform as ClipTransform|null);
   },undefined,
    timeline=>({operation:'timeline.clip.setTransform',requestId:input.requestId,timeline,...plan}));
  },
  'timeline.clip.setTransition':(input: TimelineMutationInput)=>{
   let plan: ReturnType<typeof setTimelineClipTransition>|undefined;
   return mutate('timeline.clip.setTransition',input,(timeline,boundary)=>{
    assertClipTransitionWorkspace(db);
    plan=setTimelineClipTransition(timeline,boundary,input.clipId as string,input.transition as ClipTransition|null);
   },undefined,
    timeline=>({operation:'timeline.clip.setTransition',requestId:input.requestId,timeline,...plan}));
  },
  'timeline.seed':(input: TimelineMutationInput)=>mutate('timeline.seed',input,(timeline,boundary)=>{
   if(timeline.clips.length)throw new AppError('TIMELINE_NOT_EMPTY','只有空时间线可以从镜头顺序导入',409);
   const shots=boundary.shots();
   if(!shots.length||shots.some(item=>!item.selectedVersionId))throw new AppError('MISSING_SELECTION','请先为每个镜头选择已生成的视频版本');
   const lane=timeline.tracks.filter(item=>item.kind==='video').sort((a,b)=>a.orderIndex-b.orderIndex)[0];
   if(!lane)throw new AppError('TRACK_NOT_FOUND','时间线没有视频轨道',404);
   let startFrame=0;
   for(const shot of shots){
    const version=boundary.version(shot.selectedVersionId as string,shot.id);
    if(version.projectId!==timeline.projectId||version.shotId!==shot.id)throw new AppError('INVALID_VERSION','版本不属于此镜头');
    const source=boundary.asset(version.assetId);
    if(source.sha256!==version.sha256)throw new AppError('ASSET_HASH_MISMATCH','镜头版本与素材哈希不一致',409);
    const durationFrames=sourceFrameCount(source.duration as number|null) as number|null;
    if(!Number.isSafeInteger(durationFrames)||(durationFrames as number)<1)throw new AppError('SOURCE_BOUNDS','所选版本没有有效时长');
    timeline.clips.push({id:randomUUID(),trackId:lane.id,assetId:source.id,name:shot.title,startFrame,durationFrames:durationFrames as number,sourceInFrame:0,rect:defaultRect(timeline),gain:1});
    startFrame+=durationFrames as number;
   }
  }),
  'timeline.clip.refreshSources':(input: TimelineMutationInput)=>{
   let plan: TimelineSourceRefreshPlan|undefined;
   return mutate('timeline.clip.refreshSources',input,(timeline,boundary)=>{plan=refreshTimelineSources(timeline,boundary,input.clipIds as string[]);},undefined,
    timeline=>({operation:'timeline.clip.refreshSources',requestId:input.requestId,timeline,...plan}));
  },
  'timeline.shots.append':(input: TimelineMutationInput)=>{
   let plan: TimelineShotAppendPlan|undefined;
   return mutate('timeline.shots.append',input,(timeline,boundary)=>{plan=appendTimelineShots(timeline,boundary);},undefined,
    timeline=>({operation:'timeline.shots.append',requestId:input.requestId,timeline,...plan}));
  },
  'timeline.render':(input: TimelineMutationInput,options: unknown={})=>{
   assertProjectStore(store);
   const outputLocale = (options as {outputLocale?: unknown} | null)?.outputLocale;
   if(format5Store())return renderFormat5(input,outputLocale);
   const invoke=()=>{assertProjectStore(store);beforeEffect?.();return input.exportSettings===undefined?render(input,undefined,outputLocale):exportAdmission.render(input,options,{
   prepare:()=>{
    const result=transaction<{snapshot: unknown;mode?: string;replayed?: boolean;response?: unknown}>('timeline.render',input,({boundary,write})=>({snapshot:renderSnapshot(input,boundary,write)}));
    return result.mode==='timeline'?{replayed:true,response:result}:result;
   },
   accept:(admission: RenderAdmission)=>render(input,admission,outputLocale),
  });};
   // Exact accepted requests retain their original immutable ACK even after a
   // source disappears. The existing transaction verifies hash/scope/response.
   const owner=registeredProjectStoreForDatabase(db);
   if(!owner||db.prepare('SELECT 1 FROM timeline_requests WHERE requestId=? LIMIT 1').get(input.requestId))return invoke();
   try{
    const boundary=createTimelineRecoveryBoundary(db,input),timeline=boundary.read({legacyMissingProject:true,sourceSemantics:false});
    if(!timeline)throw new AppError('EMPTY_TIMELINE','请先向时间线添加片段');
    check(timeline,input.expectedRevision);boundary.validate(clone(timeline));
    if(!timeline.clips.length)throw new AppError('EMPTY_TIMELINE','请先向时间线添加片段');
    const rangeIssue=timelineExportRangeBoundsIssue(input,timeline.durationFrames);
    if(rangeIssue)throw new AppError(rangeIssue.code as string,rangeIssue.message as string,rangeIssue.status as number);
    assertProjectTimelineOutputLimits(db,timeline,input.exportSettings);
   }catch{
    // A DB-only refusal must pass through the original transaction so its
    // not-applied proof retains the same rollback/owner/receipt evidence.
    return invoke();
   }
   const context=options!==null&&typeof options==='object'?options as {signal?:unknown}:{};
   const signal=context.signal instanceof AbortSignal?context.signal:undefined;
   return prepareTimelineReferenceHashes({db,root:owner.projectDir},input.projectId,{signal,beforeEffect,maxBytes:Number.MAX_SAFE_INTEGER,totalBytes:Number.MAX_SAFE_INTEGER}).then(()=>invoke());
  }
 };
 // Fixed backend-only Agent scope. It uses precisely the existing update,
 // history, revision and receipt transaction, with no second mutation engine.
 const moveClipInProject=(input: TimelineMutationInput,target: unknown)=>updateClip(input,createAgentTimelineMoveBoundary(db,input as never,target) as never);
 const setClipGainInProject=(input: TimelineMutationInput,target: unknown)=>updateClip(input,createAgentTimelineGainBoundary(db,input as never,target) as never);
 const createLoudnessApplyTransactions=(assertAvailable: ()=>void)=>createTimelineLoudnessTransactions({
  db,transaction,editable,snapshot,recordEdit,saveResponse,now,admitTimelineImageResponse,admitTimelineVolumeEnvelopeWrite,
  putTimeline:(value: unknown)=>{put('timelines',value);},
  error:(code: string,status=409)=>new AppError(code,'已审核的固定增益无法应用，请重新检查当前时间线',status),
  isDomainError:(error: unknown): boolean=>error instanceof AppError,
 } as never,assertAvailable);
 const initializeProjectFormat=(projectId: string,presetId: string)=>initializeProjectTimelineFormat({
  inTransaction:()=>db.isTransaction,requireProject:(id: string)=>required('projects',id),findTimeline:find,
  create:newTimeline,save:(value: unknown)=>put('timelines',value),
 } as never,projectId,presetId);
 // A task undo merges only its exact targets into the current aggregate. The
 // existing timeline boundary still validates all media, tracks and bounds;
 // unrelated edits survive and the manual history remains coherent.
 const compensateAgentTargetsInside=(projectId:string,targets:readonly AgentTimelineCompensation[]):unknown=>{
  if(!db.isTransaction)throw Error('Agent compensation requires its control transaction');
  const current=find(projectId);if(!current)throw new AppError('REVISION_CONFLICT','时间线已改变',409);
  if(current.revision===Number.MAX_SAFE_INTEGER)throw new AppError('TIMELINE_REVISION_LIMIT','时间线版本已达到安全上限',409);
  const input={projectId,requestId:`agent-compensation-${randomUUID()}`,expectedRevision:current.revision,patch:{}};
  const boundary=createTimelineRecoveryBoundary(db,input),timeline=boundary.read()!,before=snapshot(timeline);
  const frame=targets.find(target=>target.kind==='timeline'&&target.before&&Object.hasOwn(target.before,'subtitleProfile'));
  if(frame){
   if(!format4()||frame.id!==projectId||frame.before?.timelineId!==timeline.id)invalidTimeline();
   assertTimelineFormatEligible(readTimelineFormatState(db,input,{store,frameTransaction:true}),true);
  }
  for(const target of targets){
   if(target.kind==='timeline'){
    if(target.before)for(const field of ['fps','width','height'] as const){const value=target.before[field];if(typeof value!=='number')throw new AppError('INVALID_TIMELINE_SNAPSHOT','撤销数据无效',409);timeline[field]=value;}
    continue;
   }
   const field=target.kind==='timeline_clip'?'clips':target.kind==='timeline_track'?'tracks':target.kind==='timeline_subtitle'?'subtitles':null;
   if(!field)throw new AppError('INVALID_TIMELINE_SNAPSHOT','撤销目标无效',409);
   const children=field==='subtitles'?(timeline.subtitles?.cues??[]):timeline[field];
   const retained=frame
    ? children.map(child=>child.id===target.id?clone(target.before):child).filter(child=>child!==null)
    : children.filter(child=>child.id!==target.id);
   if(!frame&&target.before)retained.push(clone(target.before));
   if(field==='clips')timeline.clips=retained as TimelineClipRecord[];
   else if(field==='tracks')timeline.tracks=retained as TimelineTrackRecord[];
   else timeline.subtitles={...(timeline.subtitles??{profileId:TIMELINE_SUBTITLE_PROFILE_ID}),cues:retained as TimelineSubtitleCueRecord[]};
  }
  if(frame)restoreTimelineFrameSubtitles(timeline,frame.before!.subtitleProfile);
  boundary.validate(timeline);timeline.revision++;timeline.updatedAt=now();admitTimelineImageResponse(timeline);
  admitTimelineVolumeEnvelopeWrite(timeline,{before,after:snapshot(timeline),related:input});
  put('timelines',timeline);
  recordEdit('agent.task.undo',timeline,before);return timeline;
 };
 return {ensure,history,handlers,moveClipInProject,setClipGainInProject,createLoudnessApplyTransactions,initializeProjectFormat,compensateAgentTargetsInside};
}
