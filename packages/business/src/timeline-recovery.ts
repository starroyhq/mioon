import {sameMediaLocator} from './asset-reference-record.ts';
import {isTimelineExportLimitCode,LEGACY_TIMELINE_LIMITS} from '@mioon/contracts/timeline-limits';
import type {MediaReference} from '../../contracts/src/media-reference.ts';
import {assertTimelineVolumeEnvelopeWorkspace,hasTimelineVolumeEnvelope,admitTimelineVolumeEnvelopeWrite,TIMELINE_VOLUME_ENVELOPE_REJECTION_CODES} from './timeline-volume-envelope-admission.ts';
import {assertTimelineAudioRoleWorkspace} from './store-capabilities.ts';
import {timelineImageResponseBudgetIssue} from './timeline-image-budget.ts';
import {validateTimelineColourBindings} from './timeline-colour-business.ts';
import {createTimelineLoudnessRecovery} from './timeline-loudness-recovery.ts';
import {TIMELINE_LOUDNESS_APPLY_OPERATION,TIMELINE_LOUDNESS_APPLY_RESPONSE_BYTES,createTimelineLoudnessApplyContracts} from '@mioon/contracts/timeline-loudness-apply';
import {readTimelineFormatProvenance} from './timeline-format-receipts.ts';
import {AppError,TIMELINE_SUBTITLE_OPERATIONS,TIMELINE_EXPORT_CAPABILITY_REJECTION_CODES,TIMELINE_RESPONSE_BYTES,TIMELINE_REPLACEMENT_RESPONSE_BYTES,TIMELINE_RENDER_RESPONSE_BYTES,TIMELINE_SHOT_SYNC_OPERATIONS,TIMELINE_SHOT_SYNC_PROOF_CODES,TIMELINE_SHOT_SYNC_RESPONSE_BYTES,TIMELINE_CROSSFADE_OPERATION,TIMELINE_CROSSFADE_PROOF_CODES,TIMELINE_CROSSFADE_RESPONSE_BYTES,TIMELINE_CLIP_GAINS_OPERATION,TIMELINE_CLIP_GAINS_PROOF_CODES,TIMELINE_CLIP_GAINS_RESPONSE_BYTES,TIMELINE_CLIP_TRANSFORM_OPERATION,TIMELINE_CLIP_TRANSFORM_PROOF_CODES,TIMELINE_CLIP_TRANSFORM_RESPONSE_BYTES,TIMELINE_CLIP_TRANSITION_OPERATION,TIMELINE_CLIP_TRANSITION_PROOF_CODES,TIMELINE_CLIP_TRANSITION_RESPONSE_BYTES,TIMELINE_SCENE_SPLIT_OPERATION,TIMELINE_SCENE_SPLIT_PROOF_CODES,TIMELINE_SCENE_SPLIT_RESPONSE_BYTES} from '@mioon/contracts';
export {TIMELINE_RESPONSE_BYTES,TIMELINE_REPLACEMENT_RESPONSE_BYTES,TIMELINE_RENDER_RESPONSE_BYTES} from '@mioon/contracts';
import {createOwnedMediaGraphReader} from './inspection.ts';
import {readTimelineStorage,timelineStorageFormat,timelineStorageSchema} from './project-file/timeline-storage.ts';
import {isTimelineMutationResponseFor, isTimelineRecordFor, isTimelineRenderRecordFor} from './timeline-record-format.ts';
import {retainedFormat5RenderLimit} from './timeline-retained-render-limit.ts';
import {timelineLimitError} from './timeline-format5-render-limits.ts';
import {canvasActiveCondition} from './canvas-active.ts';
import {INSPECTION_ROW_LIMITS} from './inspection-query.ts';
import {validateSavedTimeline} from './timeline-inputs.ts';
import {timelineOutputPreset} from '../../contracts/src/timeline-output-geometry.ts';
import {getFormat5TimelineIssue} from '../../contracts/src/project-format5.ts';
import {readFormat5TimelineRecord} from './project-file/format5-timeline.ts';
import {FORMAT5_PROJECT_SCHEMA_VERSION} from './project-file/schema/databases.ts';
import type {DatabaseSync} from 'node:sqlite';
import type {ManagedAssetRecord,TimelineClipRecord,TimelineRecord,TimelineSubtitleCueRecord} from './timeline-inputs.ts';

interface TimelineAssetRecord extends ManagedAssetRecord {path?: string;sizeBytes?: number;hasVideo?: boolean;videoStreamIndex?: number|string|null;audioStreamIndex?: number|string|null;colourProbe?: unknown;colourImageEvidence?: unknown;colourSourceIdentity?: unknown}
interface TimelineVersionRecord {id: string;projectId: string;shotId: string;assetId: string;sha256: string}
interface TimelineShotRecord {id: string;projectId: string;selectedVersionId: string|null;orderIndex: number;title?: string;timeLineTitle?: string}
interface FrozenSnapshotAsset {id: string;sha256?: string;mimeType?: string;reference?: MediaReference;referenceRevision?: number;relativePath?: string;duration?: number|null;width?: number|null;height?: number|null;hasAudio?: boolean}
interface TimelineRenderResponseLike {
 id: string;projectId: string;requestId?: string;mode?: string;purpose?: string;timelineRevision?: number;assetId?: string|null;
 snapshot: {timeline: TimelineRecord;assets: FrozenSnapshotAsset[]};
}
interface OwnedMediaGraph {
 asset(id: string): TimelineAssetRecord;
 clipSource(clip: TimelineClipRecord|Record<string, unknown>): TimelineAssetRecord;
 version(id: string,shotId?: string|null,assetId?: string|null): TimelineVersionRecord;
 legacySource(assetId: string): TimelineVersionRecord|null;
}
export interface TimelineRecoveryInput {
 projectId: string;requestId?: string;
 clipId?: string;atFrame?: number;
 [key: string]: unknown;
}
export interface TimelineRejectionState {
 operation: string;receiptAbsent: boolean;writesStarted: boolean;transactionEntered: boolean;callbackFailed: boolean;
 ownedScope?: (()=>boolean)|false;
}
export interface TimelineReceiptRow {requestHash?: string;response?: string}
export interface TimelineRecoveryBoundary {
 read(options?: {legacyMissingProject?: boolean;sourceSemantics?: boolean}): TimelineRecord|null;
 asset(id: string): TimelineAssetRecord;
 inputAsset(id: string): TimelineAssetRecord;
 clipSource(clip: TimelineClipRecord|Record<string, unknown>): TimelineAssetRecord;
 version(id: string,shotId?: string|null,assetId?: string|null): TimelineVersionRecord;
 /** The one generated version that owns an asset, or null for imports. */
 legacySource(assetId: string): TimelineVersionRecord|null;
 sources(timeline: TimelineRecord): Map<string, TimelineAssetRecord>;
 shots(): TimelineShotRecord[];
 validate(timeline: TimelineRecord): TimelineRecord;
 validateReadonly(timeline: TimelineRecord): TimelineRecord;
 restored(timeline: TimelineRecord,text: string,requireFormat?: boolean,versionRestoreAfter?: unknown): TimelineRecord;
 replay(operation: string,text: string): unknown;
 verify(operation: string,response: unknown,requestHash: string): void;
}
const asRecord=<T>(value: unknown): T=>value as T;

const clone=(value: unknown)=>JSON.parse(JSON.stringify(value));
const object=(value: unknown): boolean=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const uuid=(value: unknown): value is string=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
export const invalidTimeline: ()=>never=()=>{throw new AppError('INVALID_TIMELINE_SNAPSHOT','时间线或已保存的请求响应无效',409);};
// Shot-sync, scene-split, crossfade and clip-gain acknowledgements wrap the
// saved timeline with their outcomes; every other non-render timeline
// acknowledgement is the timeline itself.
const wrapsTimeline=(operation: string): boolean=>(TIMELINE_SHOT_SYNC_OPERATIONS as readonly string[]).includes(operation)||operation===TIMELINE_SCENE_SPLIT_OPERATION||operation===TIMELINE_CROSSFADE_OPERATION||operation===TIMELINE_CLIP_GAINS_OPERATION||operation===TIMELINE_CLIP_TRANSFORM_OPERATION||operation===TIMELINE_CLIP_TRANSITION_OPERATION;
const responseTimeline=(operation: string,response: unknown): unknown=>
 wrapsTimeline(operation)?(response as {timeline?: unknown}).timeline:response;
const unavailable: ()=>never=()=>{throw new AppError('TIMELINE_SOURCE_UNAVAILABLE','项目中的时间线或关联素材不可用',404);};
export function admitTimelineImageResponse(timeline: TimelineRecord): void{
 const issue=timelineImageResponseBudgetIssue(timeline,TIMELINE_RESPONSE_BYTES);
 if(issue)throw new AppError(issue.code,issue.message,issue.status,issue.details);
}
// History owns only editable state. Reuse this projection for travel and
// read-only eligibility inspection so an omitted historical subtitle field
// removes current cues rather than leaking them into an earlier snapshot.
export function restoreTimelineEditableSnapshot(timeline: TimelineRecord,saved: unknown,requireFormat=false): TimelineRecord{
 const record=asRecord<{tracks: TimelineRecord['tracks'];clips: TimelineRecord['clips'];durationFrames: number;subtitles?: TimelineRecord['subtitles'];format?: {fps:number;width:number;height:number}}>(saved);
 if(!object(saved)||!['tracks','clips','durationFrames'].every(key=>Object.hasOwn(saved as object,key))||Object.keys(record).some(key=>!['tracks','clips','durationFrames','subtitles','format'].includes(key)))invalidTimeline();
 const result={...timeline,tracks:record.tracks,clips:record.clips,durationFrames:record.durationFrames};
 if(Object.hasOwn(record,'format')){
  const format=record.format;
  if(!format||!object(format)||Object.keys(format).length!==3||!timelineOutputPreset(format))invalidTimeline();
  Object.assign(result,format);
 }else if(requireFormat)invalidTimeline();
 delete result.subtitles;
 if(Object.hasOwn(record,'subtitles'))result.subtitles=record.subtitles;
 return result;
}

// A version restore can introduce the first timeline. Its beforeSnapshot
// records that absence as an empty zero-track state in the restored frame.
// Undo keeps the owner's identity and uses the same entry's tracks for its
// editable empty baseline. Do not rewrite the historical sentinel.
export function projectVersionRestoreBefore(saved: unknown,afterText: unknown): unknown{
 const before=asRecord<Record<string,unknown>>(saved);
 if(!object(saved)||Object.keys(before).length!==4||before.durationFrames!==0||
  !Array.isArray(before.tracks)||before.tracks.length!==0||!Array.isArray(before.clips)||before.clips.length!==0||
  !Object.hasOwn(before,'format'))return saved;
 let decoded: unknown;try{decoded=JSON.parse(afterText as string);}catch{invalidTimeline();}
 if(!object(decoded))invalidTimeline();
 const after=asRecord<Record<string,unknown>>(decoded),preset=timelineOutputPreset(before.format);
 if(!preset||!object(after.format)||Object.keys(after.format as object).length!==3||
  timelineOutputPreset(after.format)?.id!==preset.id||!Array.isArray(after.tracks)||!after.tracks.length)invalidTimeline();
 return {...before,tracks:after.tracks};
}

const bounded=(column: string,bytes: number): string=>`CASE WHEN typeof(${column})='text' AND length(CAST(${column} AS BLOB)) BETWEEN 1 AND ${bytes} THEN ${column} END`;
const identity=(column: string): string=>`CASE WHEN typeof(${column})='text' AND length(CAST(${column} AS BLOB))=36 THEN ${column} END AS ${column}`;
const definiteRejections=new Set<string>(['AUDIO_ROLE_CLIP_UNSUPPORTED','TIMELINE_IMAGE_AGGREGATE_BUDGET','TIMELINE_COLOUR_SOURCE_MISMATCH','TIMELINE_COLOUR_LOOK_UNAVAILABLE','EXPORT_RANGE_BOUNDS','REVISION_CONFLICT','TIMELINE_REVISION_LIMIT','SOURCE_UNCHANGED','INVALID_CLIP_TYPE','SOURCE_BOUNDS',
 'SUBTITLE_LIMIT','SUBTITLE_BOUNDS','SUBTITLE_OVERLAP','SUBTITLE_NOT_FOUND','INVALID_FADE','FADE_AUDIO_UNSUPPORTED','AUDIO_HIDDEN_UNSUPPORTED','TIMELINE_LIMIT','CLIP_OVERLAP','SPLIT_BOUNDS','SPLIT_FADE_BOUNDS',
 'TIMELINE_FORMAT_UNCHANGED','TIMELINE_FORMAT_LOCKED','TIMELINE_FORMAT_TIER_MISMATCH','TIMELINE_FORMAT_SNAPSHOT_LIMIT','CLIP_LAYOUT_RECT_READ_ONLY','TIMELINE_NOT_EMPTY','MISSING_SELECTION','NOTHING_TO_UNDO','NOTHING_TO_REDO','EMPTY_TIMELINE','PREFLIGHT_STALE',...TIMELINE_EXPORT_CAPABILITY_REJECTION_CODES]);

// A proof is attached only outside the transaction after its rollback. A fresh
// receipt absence is necessary, but cannot make a post-write or scope failure
// definite. The caller marks *every* write, including legacy initialization.
export function rejectTimelineMutation(db: DatabaseSync,input: TimelineRecoveryInput,error: unknown,{receiptAbsent,writesStarted,transactionEntered,callbackFailed,operation,ownedScope=false}: TimelineRejectionState): void{
 const errorCode=(error as {code?: unknown}|undefined)?.code;
 const failure=error as AppError;
 // Envelope and export-limit proofs bind the exact project and operation
 // after rollback, with both live ownership and fresh receipt absence.
 if(typeof errorCode==='string'&&TIMELINE_VOLUME_ENVELOPE_REJECTION_CODES.includes(errorCode)||
    operation==='timeline.render'&&isTimelineExportLimitCode(errorCode)){
  try{if(typeof ownedScope==='function'&&ownedScope()&&transactionEntered&&callbackFailed&&receiptAbsent&&!writesStarted&&!db.isTransaction&&error instanceof AppError&&!db.prepare('SELECT 1 FROM timeline_requests WHERE requestId=?').get(input.requestId as string)&&ownedScope())
   failure.details={...(failure.details as Record<string,unknown>|undefined),mutationOutcome:'not_applied',operation,projectId:input.projectId,requestId:input.requestId};}catch{ /* uncertain rollback/ownership never releases a key */ }
  return;
 }
 if(operation===TIMELINE_LOUDNESS_APPLY_OPERATION)return;
 // Shot-sync proofs always bind operation and project, and only for the codes
 // the client accepts for these operations; nothing looser is attached.
 if((TIMELINE_SHOT_SYNC_OPERATIONS as readonly string[]).includes(operation)){
  if(transactionEntered&&callbackFailed&&receiptAbsent&&!writesStarted&&!db.isTransaction&&error instanceof AppError&&(TIMELINE_SHOT_SYNC_PROOF_CODES as readonly string[]).includes(error.code))
   failure.details={...(failure.details as Record<string,unknown>|undefined),mutationOutcome:'not_applied',operation,projectId:input.projectId,requestId:input.requestId};
  return;
 }
 if(operation===TIMELINE_SCENE_SPLIT_OPERATION){
  if(transactionEntered&&callbackFailed&&receiptAbsent&&!writesStarted&&!db.isTransaction&&error instanceof AppError&&(TIMELINE_SCENE_SPLIT_PROOF_CODES as readonly string[]).includes(error.code))
   failure.details={...(failure.details as Record<string,unknown>|undefined),mutationOutcome:'not_applied',operation,projectId:input.projectId,requestId:input.requestId};
  return;
 }
 if(operation===TIMELINE_CROSSFADE_OPERATION||operation===TIMELINE_CLIP_GAINS_OPERATION||operation===TIMELINE_CLIP_TRANSFORM_OPERATION||operation===TIMELINE_CLIP_TRANSITION_OPERATION){
  const codes: readonly string[]=operation===TIMELINE_CROSSFADE_OPERATION?TIMELINE_CROSSFADE_PROOF_CODES:operation===TIMELINE_CLIP_GAINS_OPERATION?TIMELINE_CLIP_GAINS_PROOF_CODES:operation===TIMELINE_CLIP_TRANSFORM_OPERATION?TIMELINE_CLIP_TRANSFORM_PROOF_CODES:TIMELINE_CLIP_TRANSITION_PROOF_CODES;
  if(transactionEntered&&callbackFailed&&receiptAbsent&&!writesStarted&&!db.isTransaction&&error instanceof AppError&&codes.includes(error.code))
   failure.details={...(failure.details as Record<string,unknown>|undefined),mutationOutcome:'not_applied',operation,projectId:input.projectId,requestId:input.requestId};
  return;
 }
 if(transactionEntered&&callbackFailed&&receiptAbsent&&!writesStarted&&!db.isTransaction&&error instanceof AppError&&definiteRejections.has(error.code))
  failure.details={...(failure.details as Record<string,unknown>|undefined),mutationOutcome:'not_applied',requestId:input.requestId,...(error.code==='AUDIO_ROLE_CLIP_UNSUPPORTED'||error.code==='TIMELINE_IMAGE_AGGREGATE_BUDGET'||error.code==='CLIP_LAYOUT_RECT_READ_ONLY'||operation==='timeline.format.set'||TIMELINE_SUBTITLE_OPERATIONS.includes(operation)||operation==='timeline.render'&&(Object.hasOwn(input,'exportRange')||TIMELINE_EXPORT_CAPABILITY_REJECTION_CODES.includes(error.code))?{operation,projectId:input.projectId}:{})};
}

export function readTimelineReceipt(db: DatabaseSync,input: TimelineRecoveryInput,operation: string): TimelineReceiptRow|undefined{
 const bytes=operation===TIMELINE_LOUDNESS_APPLY_OPERATION?TIMELINE_LOUDNESS_APPLY_RESPONSE_BYTES:operation==='timeline.render'?TIMELINE_RENDER_RESPONSE_BYTES:operation==='timeline.clip.replaceSource'?TIMELINE_REPLACEMENT_RESPONSE_BYTES:
  (TIMELINE_SHOT_SYNC_OPERATIONS as readonly string[]).includes(operation)?TIMELINE_SHOT_SYNC_RESPONSE_BYTES:operation===TIMELINE_SCENE_SPLIT_OPERATION?TIMELINE_SCENE_SPLIT_RESPONSE_BYTES:operation===TIMELINE_CROSSFADE_OPERATION?TIMELINE_CROSSFADE_RESPONSE_BYTES:operation===TIMELINE_CLIP_GAINS_OPERATION?TIMELINE_CLIP_GAINS_RESPONSE_BYTES:operation===TIMELINE_CLIP_TRANSFORM_OPERATION?TIMELINE_CLIP_TRANSFORM_RESPONSE_BYTES:operation===TIMELINE_CLIP_TRANSITION_OPERATION?TIMELINE_CLIP_TRANSITION_RESPONSE_BYTES:TIMELINE_RESPONSE_BYTES;
 const row=db.prepare(`SELECT ${bounded('requestHash',64)} AS requestHash,${bounded('response',bytes)} AS response FROM timeline_requests WHERE requestId=?`).get(input.requestId as string);
 if(row&&(typeof row.requestHash!=='string'||!/^[a-f0-9]{64}$/.test(row.requestHash)))invalidTimeline();
 return row as TimelineReceiptRow|undefined;
}

// Reads preserve stored JSON exactly. Each source gets the existing bounded
// ownership reader independently, rather than imposing the inspection-wide
// budget on a valid 100-clip edit, history entry or frozen export.
/** Format-5 native rows are projected to the renderer-facing legacy shape for
 * recovery readers that predate the sequence file. Format-5-only fields cannot
 * be reinterpreted by the Format-3/4 validator. */
function format5TimelineProjection(timeline: Record<string, unknown>): TimelineRecord {
 const {mainTrack:_mainTrack,clips,subtitles,dialogue:_dialogue,...header}=timeline;
 const rows=Array.isArray(clips)?clips:[];
 return {...header,clips:rows.map(clip=>{const source=clip as Record<string, unknown>;
  const {sourceState:_state,sequenceSource:_sequence,anchor:_anchor,...legacy}=source;return legacy as unknown as TimelineClipRecord;}),
  ...(object(subtitles)?{subtitles:{profileId:String((subtitles as Record<string,unknown>).profileId),
   ...(Object.hasOwn(subtitles as Record<string,unknown>,'basisPresetId')?{basisPresetId:(subtitles as Record<string,unknown>).basisPresetId}:{}),
   cues:(Array.isArray((subtitles as Record<string,unknown>).cues)?(subtitles as Record<string,unknown>).cues as Record<string,unknown>[]:[]).map(cue=>{
    const {anchor:_cueAnchor,dialogueRef:_dialogueRef,...legacy}=cue;return legacy as unknown as TimelineSubtitleCueRecord;})}}:{})} as unknown as TimelineRecord;
}
export function createTimelineRecoveryBoundary(db: DatabaseSync,input: TimelineRecoveryInput): TimelineRecoveryBoundary{
 // Format-scoped guard: only a format-5 project file may carry the format-5
 // clip sound flags; formats 3/4 keep the pre-card closed record shape.
 const formatRecord=(value: unknown,options?: import('../../contracts/src/timeline-replacement.ts').TimelineRecordOptions)=>
  isTimelineRecordFor(db,value,options);
 const loudnessApplyContracts=createTimelineLoudnessApplyContracts({isTimelineRecord:(value,options)=>formatRecord(value,options)});
 const guarded=<T>(fn: ()=>T): T=>{try{return fn();}catch(error){if((error as {code?: unknown}).code==='INSPECTION_UNAVAILABLE')unavailable();throw error;}};
 const graph=(): OwnedMediaGraph=>guarded(()=>createOwnedMediaGraphReader(db,input.projectId) as unknown as OwnedMediaGraph);
 const asset=(id: string): TimelineAssetRecord=>guarded(()=>graph().asset(id));
 const inputAsset=(id: string): TimelineAssetRecord=>{
  const row=db.prepare(`SELECT ${identity('projectId')} FROM assets WHERE id=?`).get(id);
  if(!row)throw new AppError('NOT_FOUND','找不到记录',404,{id});
  if(row.projectId!==input.projectId)throw new AppError('CROSS_PROJECT_REFERENCE','素材不属于此项目');
  return asset(id);
 };
 const clipSource=(clip: TimelineClipRecord|Record<string, unknown>): TimelineAssetRecord=>guarded(()=>graph().clipSource(clip as TimelineClipRecord));
 const version=(id: string,shotId?: string|null,assetId?: string|null): TimelineVersionRecord=>guarded(()=>graph().version(id,shotId,assetId));
 const legacySource=(assetId: string): TimelineVersionRecord|null=>guarded(()=>graph().legacySource(assetId));
 function sources(timeline: TimelineRecord): Map<string, TimelineAssetRecord>{
  const assets=new Map<string, TimelineAssetRecord>(),seen=new Set<string>();
  for(const clip of timeline.clips){
   // Format 5 placeholders carry no asset: they represent a shot whose version
   // is not ready yet, so there is no media source to resolve or retain.
   if(clip.assetId===null||clip.assetId===undefined||(clip as {sourceState?:unknown}).sourceState==='placeholder')continue;
   const key=JSON.stringify([clip.assetId,...['versionId','shotId','jobId'].map(field=>[Object.hasOwn(clip,field),(clip as unknown as Record<string, unknown>)[field]])]);
   if(seen.has(key))continue;
   assets.set(clip.assetId,clipSource(clip));seen.add(key);
  }
  try{validateTimelineColourBindings(db,timeline,assets as never);}catch(error){
   const failure=error as {code?: string;message?: string;status?: number};
   if(['TIMELINE_COLOUR_SOURCE_MISMATCH','TIMELINE_COLOUR_LOOK_UNAVAILABLE'].includes(failure.code as string))throw new AppError(failure.code as string,failure.message as string,failure.status);throw error;
  }
  return assets;
 }
 function validate(timeline: TimelineRecord): TimelineRecord{
  if(timelineStorageFormat(db,timelineStorageSchema(db))===FORMAT5_PROJECT_SCHEMA_VERSION&&object((timeline as unknown as Record<string,unknown>).mainTrack)){
   const issue=getFormat5TimelineIssue(timeline,{projectId:input.projectId});if(issue)invalidTimeline();return timeline;
  }
  assertTimelineAudioRoleWorkspace(db,timeline);
  assertTimelineVolumeEnvelopeWorkspace(db,timeline);
  const assets=sources(timeline);
  // Native sequence projections can include placeholders. A legacy
  // compensation still requires a playable source for each clip.
  validateSavedTimeline(timeline as unknown as import('./timeline-inputs.ts').TimelineRecord,{track:(value,id)=>{
   const track=value.tracks.find(track=>track.id===id);
   if(!track)throw new AppError('TRACK_NOT_FOUND','轨道不属于此时间线',404,{trackId:id});return track;
  },asset:(_projectId,id)=>assets.get(id)??unavailable()});
  admitTimelineImageResponse(timeline);
  admitTimelineVolumeEnvelopeWrite(timeline);
  if(!isTimelineRecordFor(db,timeline,{projectId:input.projectId}))invalidTimeline();
  return timeline;
 }
 function validateReadonly(timeline: TimelineRecord): TimelineRecord{
  if(timelineStorageFormat(db,timelineStorageSchema(db))===FORMAT5_PROJECT_SCHEMA_VERSION&&object((timeline as unknown as Record<string,unknown>).mainTrack)){
   const issue=getFormat5TimelineIssue(timeline,{projectId:input.projectId});if(issue)invalidTimeline();return timeline;
  }
  assertTimelineAudioRoleWorkspace(db,timeline);
  assertTimelineVolumeEnvelopeWorkspace(db,timeline);
  if(!isTimelineRecordFor(db,timeline,{projectId:input.projectId}))invalidTimeline();
  try{const checked=validate(clone(timeline));if(checked.durationFrames!==timeline.durationFrames)invalidTimeline();}
  catch(error){const failure=error as {code?: string};if(['TIMELINE_SOURCE_UNAVAILABLE','INSPECTION_BUDGET_EXCEEDED'].includes(failure.code as string))throw error;invalidTimeline();}
  return timeline;
 }
 function read({legacyMissingProject=false,sourceSemantics=true}: {legacyMissingProject?: boolean;sourceSemantics?: boolean}={}): TimelineRecord|null{
  if(legacyMissingProject&&!db.prepare('SELECT 1 FROM projects WHERE id=?').get(input.projectId))
   throw new AppError('NOT_FOUND','找不到记录',404,{id:input.projectId});
  graph(); // Validate the current project before any aggregate/CAS disclosure.
  if(timelineStorageFormat(db,timelineStorageSchema(db))===FORMAT5_PROJECT_SCHEMA_VERSION){
   const timeline=readFormat5TimelineRecord(db,'project');
   if(!timeline)return null;
   if(timeline.projectId!==input.projectId)unavailable();
   const issue=getFormat5TimelineIssue(timeline,{projectId:input.projectId});
   if(issue)invalidTimeline();
   // Drafts and loudness read the renderer-facing projection; export admission
   // has its own ticket boundary and never calls this reader for format 5.
   return format5TimelineProjection(timeline as unknown as Record<string,unknown>);
  }
  const stored=readTimelineStorage(db,input.projectId);
  if(!stored)return null;
  const timeline=stored.timeline as TimelineRecord;
  if(!object(timeline)||!uuid(stored.id)||stored.id!==timeline.id||stored.projectId!==input.projectId||timeline.projectId!==input.projectId)unavailable();
  assertTimelineAudioRoleWorkspace(db,timeline);
  assertTimelineVolumeEnvelopeWorkspace(db,timeline);
  if(sourceSemantics)return validateReadonly(timeline);
  // Historical render acknowledgements retain their own frozen media metadata.
  // Current structure and source ownership remain mandatory even when later
  // metadata discovery changes duration or audio flags under the same bytes.
  if(!isTimelineRecordFor(db,timeline,{projectId:input.projectId}))invalidTimeline();
  sources(timeline as unknown as TimelineRecord);return timeline as unknown as TimelineRecord;
 }
 function shots(): TimelineShotRecord[]{
  graph();
  const rows=db.prepare(`SELECT ${identity('id')},${identity('projectId')},${bounded('data',INSPECTION_ROW_LIMITS.shots)} AS data FROM shots WHERE projectId=? AND ${canvasActiveCondition(db)} LIMIT 101`).all(input.projectId);
  const values: TimelineShotRecord[]=rows.map(row=>{
   let value;try{value=JSON.parse(row.data as string);}catch{unavailable();}
   if(!object(value)||!uuid(row.id)||value.id!==row.id||row.projectId!==input.projectId||value.projectId!==input.projectId||
    !(value.selectedVersionId===null||uuid(value.selectedVersionId))||!Number.isSafeInteger(value.orderIndex)||value.orderIndex<0)unavailable();
   return value;
  });
  if(values.length>LEGACY_TIMELINE_LIMITS.maxClips)throw new AppError('TIMELINE_LIMIT',`时间线最多支持${LEGACY_TIMELINE_LIMITS.maxClips}个片段`,400);
  return values.sort((a,b)=>a.orderIndex-b.orderIndex);
 }
 function restored(timeline: TimelineRecord,text: string,requireFormat=false,versionRestoreAfter?: unknown): TimelineRecord{
  let saved;try{saved=JSON.parse(text);}catch{invalidTimeline();}
  const snapshot=versionRestoreAfter===undefined?saved:projectVersionRestoreBefore(saved,versionRestoreAfter);
  const result=restoreTimelineEditableSnapshot(timeline,snapshot,requireFormat);
  if(timelineImageResponseBudgetIssue(result,TIMELINE_RESPONSE_BYTES)||hasTimelineVolumeEnvelope(result)&&Buffer.byteLength(JSON.stringify(result))>TIMELINE_RESPONSE_BYTES){
   // History omits revision/timestamps. First check its strict structure and
   // source ownership in the smallest constructor envelope, then distinguish
   // growth caused by today's revision from malformed stored editable data.
   // This projection is verification-only: it is never returned or persisted.
   validateReadonly({...result,revision:1,updatedAt:timeline.createdAt});
   admitTimelineImageResponse(result);
   admitTimelineVolumeEnvelopeWrite(result);
  }
  validateReadonly(result);return result;
 }
 function renderRecord(response: TimelineRenderResponseLike): TimelineRenderResponseLike{
  const row=db.prepare(`SELECT ${identity('id')},${identity('projectId')},${bounded('data',TIMELINE_RENDER_RESPONSE_BYTES)} AS data FROM exports WHERE id=? AND projectId=?`).get(response.id,input.projectId);
  let current;try{current=JSON.parse(row?.data as string);}catch{unavailable();}
  if(!row||row.id!==response.id||row.projectId!==input.projectId||!isTimelineRenderRecordFor(db,current,input)||current.id!==response.id)unavailable();
  for(const field of ['id','projectId','requestId','mode','purpose','timelineRevision'])if((current as unknown as Record<string, unknown>)[field]!==(response as unknown as Record<string, unknown>)[field])invalidTimeline();
  if(JSON.stringify(current.snapshot)!==JSON.stringify(response.snapshot))invalidTimeline();
  if(current.assetId!==null)asset(current.assetId);
  return current;
 }
 function responseSources(operation: string,response: unknown,{historical=false}: {historical?: boolean}={}): TimelineRecord{
  const saved=responseTimeline(operation,response);
  assertTimelineAudioRoleWorkspace(db,saved);
  assertTimelineVolumeEnvelopeWorkspace(db,saved);
  const record=saved as TimelineRenderResponseLike&TimelineRecord;
  const timeline=operation==='timeline.render'?record.snapshot.timeline:record;
  if(operation==='timeline.render'&&historical){
   // The shared ACK validator checked frame/fade semantics against the frozen
   // asset DTO. Replaying must not substitute current duration/audio metadata.
   if(!isTimelineRecordFor(db,timeline,{projectId:input.projectId}))invalidTimeline();
   sources(timeline);
  }else validateReadonly(timeline);
  if(operation==='timeline.clip.split'){
   const left=timeline.clips.find(clip=>clip.id===input.clipId);
   const right=timeline.clips.find(clip=>clip.id!==left?.id&&clip.trackId===left?.trackId&&clip.startFrame===input.atFrame);
   if(!left||!right)return invalidTimeline();
   // The shared wire guard cannot know the source MIME. Narrow its still-image
   // alternative here: moving media must keep an exactly contiguous clock.
   const source=asset(left.assetId),still=source.mimeType.startsWith('image/');
   if(still?left.sourceInFrame!==0||right.sourceInFrame!==0:right.sourceInFrame!==left.sourceInFrame+left.durationFrames)invalidTimeline();
  }
  if(operation==='timeline.render'){
   for(const frozen of (record as TimelineRenderResponseLike).snapshot.assets){
    const source=asset(frozen.id);
    if(source.sha256!==frozen.sha256||source.mimeType!==frozen.mimeType||
     !historical&&!sameMediaLocator(source,frozen)||
     (!historical&&(['duration','width','height'].some(field=>Object.hasOwn(frozen,field)&&(source as unknown as Record<string, unknown>)[field]!==(frozen as unknown as Record<string, unknown>)[field])||
      typeof frozen.hasAudio==='boolean'&&frozen.hasAudio!==source.hasAudio)))unavailable();
   }
  }
  return timeline;
 }
 const loudnessRecovery=createTimelineLoudnessRecovery(input as never,{
  invalid:invalidTimeline,isResponse:loudnessApplyContracts.isTimelineLoudnessApplyResponse,
  readCurrent:(historical: boolean)=>read({sourceSemantics:!historical}) as never,sources:sources as never,
  readReceipt:()=>readTimelineReceipt(db,input,TIMELINE_LOUDNESS_APPLY_OPERATION) as never,
 } as never);
 function replay(operation: string,text: string): unknown{
  if(operation===TIMELINE_LOUDNESS_APPLY_OPERATION)return loudnessRecovery.replay(text);
  if(operation==='timeline.format.set')readTimelineFormatProvenance(db,input,readTimelineReceipt(db,input,operation)?.requestHash);
  let response;try{response=JSON.parse(text);}catch{invalidTimeline();}
  if(operation==='timeline.render'){
   const limit=retainedFormat5RenderLimit(db,response,{projectId:input.projectId,requestId:input.requestId,input});
   if(limit)throw timelineLimitError(limit);
  }
  if(!isTimelineMutationResponseFor(db,operation,input,response))invalidTimeline();
  const current=read({sourceSemantics:operation!=='timeline.render'});
  if(!current)return unavailable();
  const timeline=responseSources(operation,response,{historical:true});
  if(current.id!==timeline.id||current.revision<timeline.revision)invalidTimeline();
  if(operation==='timeline.render')renderRecord(response as TimelineRenderResponseLike);
  // No requirement that the historical target clip still exists, matches, or
  // occupies the current revision. Return the retained response, unchanged.
  return response;
 }
 function verify(operation: string,response: unknown,requestHash: string): void{
  if(operation===TIMELINE_LOUDNESS_APPLY_OPERATION)return loudnessRecovery.verify(response,requestHash);
  if(operation==='timeline.format.set')readTimelineFormatProvenance(db,input,requestHash);
  if(!isTimelineMutationResponseFor(db,operation,input,response))invalidTimeline();
  const current=read();if(!current)return unavailable();
  responseSources(operation,response);
  if(operation==='timeline.render'){
   const responseRecord=response as TimelineRenderResponseLike;
   if(current.id!==responseRecord.snapshot.timeline.id||JSON.stringify(renderRecord(responseRecord))!==JSON.stringify(response))invalidTimeline();
  }else if(JSON.stringify(current)!==JSON.stringify(responseTimeline(operation,response)))invalidTimeline();
  const saved=readTimelineReceipt(db,input,operation);
  if(saved?.requestHash!==requestHash||saved.response!==JSON.stringify(response))invalidTimeline();
 }
 return {read,asset,inputAsset,clipSource,version,legacySource,sources,shots,validate,validateReadonly,restored,replay,verify};
}
