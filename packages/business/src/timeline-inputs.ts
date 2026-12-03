import {mediaLocatorFields} from './asset-reference-record.ts';
import type {MediaReference} from '../../contracts/src/media-reference.ts';
import {validateTimelineVolumeEnvelopeClip} from './timeline-volume-envelope-admission.ts';
import {volumeEnvelopeField,volumeEnvelopeSnapshotFields,isVolumeEnvelopeProcessingSnapshot} from '../../contracts/src/timeline-volume-envelope-processing.ts';
import {getTimelineAudioRoleIssue,timelineAudioRoleSnapshotFields} from '../../contracts/src/timeline-audio-role.ts';
import {isTimelineExportDuration,timelineExportRangeFields} from '@mioon/contracts/timeline-export-range';
import {LEGACY_TIMELINE_LIMITS,TIMELINE_LIMITS} from '@mioon/contracts/timeline-limits';
import {supportsProjectFormatCapability} from '@mioon/contracts/project-format-capabilities';
import {timelineDeliveryNameFields} from '@mioon/contracts/timeline-delivery';
import {projectTimelineColourPlan} from '../../contracts/src/timeline-colour.ts';
import {isClipLayoutRect, type ClipLayout} from '../../contracts/src/timeline-clip-layout.ts';
import {timelineSubtitleSnapshotFields,TIMELINE_RENDER_SUBTITLE_LIMITS} from '../../contracts/src/timeline-subtitles.ts';
import {planTimelineExportRange} from './timeline-export-range-plan.ts';
import {assertTransitionImageBudget,timelineTransitionRegions,transitionPlanSnapshot} from './timeline-transition-filter.ts';
import {AppError,sourceFrameCount,getTimelineFadeIssue,timelineOutputPreset,getTimelineSubtitleIssue,resolveTimelineExportDelivery} from '@mioon/contracts';

export interface TimelineRect {x: number;y: number;width: number;height: number}
export interface TimelineTrackRecord {id: string;name?: string;kind: string;orderIndex: number;hidden: boolean;muted: boolean}
export interface TimelineSubtitleCueRecord {id: string;text: string;startFrame: number;durationFrames: number}
export interface TimelineSubtitlesRecord {profileId: string;basisPresetId?: string;cues: TimelineSubtitleCueRecord[]}
export interface TimelineClipRecord {
 id: string;trackId: string;assetId: string;name?: string;startFrame: number;durationFrames: number;sourceInFrame: number;
 rect: TimelineRect;gain: number;layout?: ClipLayout;transform?: unknown;fadeInFrames?: number;fadeOutFrames?: number;audioRole?: string;
 colour?: Record<string, unknown>|null;volumeEnvelope?: unknown;opacityEnvelope?: unknown;
 versionId?: string;shotId?: string;jobId?: string;
 /** Format-5 only: per-clip mute of its own sound; absence means audible. */
 muted?: boolean;
 /** Format-5 only: an audio-track clip that plays a video source's sound. */
 soundOnly?: boolean;
}
export interface TimelineRecord {
 id: string;projectId: string;revision: number;fps: number;width: number;height: number;
 tracks: TimelineTrackRecord[];clips: TimelineClipRecord[];durationFrames: number;
 createdAt: string;updatedAt: string;subtitles?: TimelineSubtitlesRecord;
}
export interface ManagedAssetRecord {
 id: string;projectId?: string;sha256?: string;mimeType: string;duration: number|null;
 width?: number|null;height?: number|null;hasAudio?: boolean;hasVideo?: boolean;reference?: MediaReference;referenceRevision?: number;relativePath?: string;name?: string;
}

const integer=(value: unknown,min: number,max: number): boolean=>Number.isInteger(value)&&(value as number)>=min&&(value as number)<=max;
function invalid(message: string): never{throw Object.assign(Error(message),{code:'INVALID_TIMELINE_SNAPSHOT'});}
export const TIMELINE_PROCESSING_LIMIT_MESSAGE = `时间线最多支持 ${TIMELINE_LIMITS.maxClips} 个片段和 ${TIMELINE_LIMITS.maxMinutes} 分钟（${TIMELINE_LIMITS.maxFrames} 帧）。`;

export function assertTimelineProcessingSize(timeline: {durationFrames: number; clips: readonly unknown[]}): void {
 if(timeline.clips.length>TIMELINE_LIMITS.maxClips||timeline.durationFrames>TIMELINE_LIMITS.maxFrames){
  throw new AppError('TIMELINE_LIMIT',TIMELINE_PROCESSING_LIMIT_MESSAGE,400,{
   maxClips:TIMELINE_LIMITS.maxClips,maxDurationFrames:TIMELINE_LIMITS.maxFrames,
  });
 }
}

// Defense in depth for recovered, persisted jobs. The service performs the same
// public validation, but the renderer must never interpret arbitrary effects.
export function validateTimeline(timeline: TimelineRecord,assets: ReadonlyMap<string, ManagedAssetRecord>,
 {structureOnly=false,exportRange}: {structureOnly?: boolean;exportRange?: unknown}={}): Map<string, TimelineTrackRecord>{
 // Keep the accepted geometry closed, including readable legacy 720 records.
 if(!timelineOutputPreset(timeline))invalid('Timeline output must match a supported 720 or 1080 preset at 30 fps');
 if(!Array.isArray(timeline.tracks)||timeline.tracks.length>TIMELINE_LIMITS.maxTracks||!Array.isArray(timeline.clips)||!timeline.clips.length||timeline.clips.length>TIMELINE_LIMITS.maxClips)
  invalid(`Timeline requires 1–${TIMELINE_LIMITS.maxClips} clips and at most ${TIMELINE_LIMITS.maxTracks} tracks`);
 const tracks=new Map<string, TimelineTrackRecord>();
 for(const t of timeline.tracks){if(!t||!t.id||tracks.has(t.id)||!['video','audio'].includes(t.kind)||!Number.isInteger(t.orderIndex)||typeof t.hidden!=='boolean'||typeof t.muted!=='boolean'||(t.kind==='audio'&&t.hidden))invalid('Invalid timeline track');tracks.set(t.id,t);}
 let duration=0;const ids=new Set();
 for(const c of timeline.clips){
  if(!c||typeof c!=='object')invalid('Missing, duplicate, or unresolvable timeline clip');
  const t=tracks.get(c.trackId),a=assets.get(c.assetId);
  if(!c.id||ids.has(c.id)||!t||!a)invalid('Missing, duplicate, or unresolvable timeline clip');ids.add(c.id);
  if(!integer(c.startFrame,0,TIMELINE_LIMITS.maxFrames)||!integer(c.durationFrames,1,TIMELINE_LIMITS.maxFrames)||
     !integer(c.sourceInFrame,0,Number.MAX_SAFE_INTEGER-c.durationFrames)||c.startFrame+c.durationFrames>TIMELINE_LIMITS.maxFrames)invalid('Invalid frame range');
  const r=c.rect;
  const placement=Object.hasOwn(c,'layout')?c:{rect:r&&{x:r.x,y:r.y,width:r.width,height:r.height}};
  if(!isClipLayoutRect(placement,timeline))invalid('Invalid clip layout or rectangle');
  if(!Number.isFinite(c.gain)||c.gain<0||c.gain>2)invalid('Invalid clip gain');
  volumeEnvelopeField(c);
  if(c.volumeEnvelope!=null&&(a.mimeType?.startsWith('image/')||!structureOnly&&!a.hasAudio))invalid('Volume automation requires supported actual audio');
  const roleIssue=getTimelineAudioRoleIssue(c,a);if(roleIssue)invalid(roleIssue.message);
  const fadeIssue=getTimelineFadeIssue(c,structureOnly?{...a,hasAudio:true}:a);if(fadeIssue)invalid(fadeIssue.message);
  const isImage=a.mimeType?.startsWith('image/'),isVideo=a.mimeType?.startsWith('video/'),isAudio=['audio/wav','audio/mpeg','audio/mp4'].includes(a.mimeType);
  const soundOnly=c.soundOnly===true;
  // An audio track accepts a video source only through the explicit «sound
  // only» form; every other video-on-audio-track clip stays refused.
  if(t.kind==='video'?(soundOnly||!isImage&&!isVideo):!(soundOnly?isVideo&&a.hasAudio===true:isAudio))invalid('Asset is not supported on this track');
  if(Object.hasOwn(c,'muted')&&c.muted!==true)invalid('Invalid clip mute flag');
  if(!structureOnly&&(t.kind==='video'&&!a.hasVideo||t.kind==='audio'&&!a.hasAudio))invalid('Asset has no required media stream');
  if(isImage?c.sourceInFrame!==0:(!structureOnly&&c.sourceInFrame+c.durationFrames>(sourceFrameCount(a.duration)??0)))invalid('Clip exceeds source duration');
  for(const effect of ['transition','transitions','effects','speed','rate','opacity','blendMode'])if((c as unknown as Record<string, unknown>)[effect]!==undefined)invalid(`Unsupported timeline effect: ${effect}`);
  duration=Math.max(duration,c.startFrame+c.durationFrames);
 }
 for(const t of tracks.values()){const clips=timeline.clips.filter(c=>c.trackId===t.id).sort((a,b)=>a.startFrame-b.startFrame);for(let i=1;i<clips.length;i++)if(clips[i].startFrame<clips[i-1].startFrame+clips[i-1].durationFrames)invalid('Clips overlap on one track');}
 // A selected export may contain trailing black and silence after the last
 // retained clip when a placeholder outside the selection was omitted.
 if(!isTimelineExportDuration(duration,timeline.durationFrames,exportRange))invalid('Timeline duration does not match clips');
 if(Object.hasOwn(timeline,'subtitles')){const issue=getTimelineSubtitleIssue(timeline.subtitles,timeline.durationFrames,TIMELINE_RENDER_SUBTITLE_LIMITS);if(issue)invalid(issue.message);}
 return tracks;
}


// Keep this projection and source order identical for both new exports and
// preflight digests. Omitted legacy fields stay omitted in frozen responses.
export function freezeTimelineSnapshot(timeline: TimelineRecord,assets: ReadonlyMap<string, ManagedAssetRecord>,exportSettings: unknown,deliveryInput: {deliveryName?: string;exportRange?: unknown}={},
 assertLimits?: (snapshot: unknown)=>void){
 assertTimelineProcessingSize(timeline);
 const snapshot=JSON.parse(JSON.stringify({timeline,...volumeEnvelopeSnapshotFields(timeline),...timelineAudioRoleSnapshotFields(timeline),...timelineDeliveryNameFields(deliveryInput),...timelineExportRangeFields(deliveryInput),...(exportSettings===undefined?{}:{delivery:resolveTimelineExportDelivery(timeline,exportSettings)}),...timelineSubtitleSnapshotFields(timeline.subtitles),assets:[...new Set(timeline.clips.map(item=>item.assetId))].map(id=>{
  const source=assets.get(id);
  if(!source)throw Object.assign(Error('Timeline snapshot does not match managed asset'),{code:'TIMELINE_SOURCE_UNAVAILABLE'});
  // Early examples used null for unavailable metadata. Omit only that legacy
  // sentinel before serialization; all other supplied values remain validated.
  return {id:source.id,sha256:source.sha256,mimeType:source.mimeType,
   ...(source.duration===null?{}:{duration:source.duration}),...(source.width===null?{}:{width:source.width}),...(source.height===null?{}:{height:source.height}),
   hasAudio:typeof source.hasAudio==='boolean'?source.hasAudio:null,...mediaLocatorFields(source)};
 })}));
 const colourPlan=projectTimelineColourPlan(snapshot);
 if(colourPlan!==undefined)snapshot.colourPlan=colourPlan;
 assertLimits?.(snapshot);
 if(!isVolumeEnvelopeProcessingSnapshot(snapshot))invalid('Invalid volume envelope processing snapshot or byte budget');
 return snapshot;
}

/** Preflight and fresh enqueue share the renderer's transition and segment
 * admission. A history replay reads its existing receipt before planning. */
export function assertTimelineExportPlan(snapshot: Parameters<typeof assertTransitionImageBudget>[0] & Parameters<typeof planTimelineExportRange>[0],
 assets: ReadonlyMap<string, ManagedAssetRecord>, format?: number): void {
 assertTransitionImageBudget(snapshot);
 const maxSegments=supportsProjectFormatCapability(format,'timeline.render.extendedLimits')
  ?TIMELINE_LIMITS.maxSegments:LEGACY_TIMELINE_LIMITS.maxSegments;
 planTimelineExportRange(transitionPlanSnapshot(snapshot,timelineTransitionRegions(snapshot.timeline,assets)),maxSegments);
}

const legacySavedLimits=Object.freeze({fps:TIMELINE_LIMITS.framesPerSecond,width:1080,height:1920,tracks:TIMELINE_LIMITS.maxTracks,
 clips:LEGACY_TIMELINE_LIMITS.maxClips,durationFrames:LEGACY_TIMELINE_LIMITS.maxFrames});
const visualTypes=new Set(['image/png','image/jpeg','image/webp','video/mp4','video/webm']);
const audioTypes=new Set(['audio/mpeg','audio/wav','audio/mp4']);
export function validateSavedTimeline(timeline: TimelineRecord,{track,asset,processing=false,exportRange}: {track: (timeline: TimelineRecord,id: string)=>TimelineTrackRecord;asset: (projectId: string,assetId: string)=>ManagedAssetRecord;processing?:boolean;exportRange?:unknown}): TimelineRecord{
  const limits=processing?TIMELINE_LIMITS:LEGACY_TIMELINE_LIMITS;
  if(timeline.tracks.length>TIMELINE_LIMITS.maxTracks||timeline.clips.length>limits.maxClips)
   throw new AppError('TIMELINE_LIMIT',`时间线最多支持${TIMELINE_LIMITS.maxTracks}条轨道和${limits.maxClips}个片段`,400,
    processing?{maxClips:limits.maxClips,maxDurationFrames:limits.maxFrames}:legacySavedLimits);
  let duration=0;
  for(const item of timeline.clips){
   const lane=track(timeline,item.trackId),source=asset(timeline.projectId,item.assetId);
   const soundOnlyVideo = item.soundOnly === true && source.mimeType.startsWith('video/');
   if(!(lane.kind==='audio'?(soundOnlyVideo?source.hasAudio===true:audioTypes.has(source.mimeType)):visualTypes.has(source.mimeType))||soundOnlyVideo&&lane.kind!=='audio')
    throw new AppError('INVALID_CLIP_TYPE','视频轨道只接收图片/视频，音频轨道只接收音频',400,{clipId:item.id,trackId:lane.id,assetId:source.id});
   validateTimelineVolumeEnvelopeClip(item,source);
   const roleIssue=getTimelineAudioRoleIssue(item,source);
   if(roleIssue)throw new AppError(roleIssue.code,roleIssue.message,400,{clipId:item.id});
   const fadeIssue=getTimelineFadeIssue(item,source);
   if(fadeIssue)throw new AppError(fadeIssue.code,fadeIssue.message,400,fadeIssue.details);
   const end=item.startFrame+item.durationFrames;
   if(end>limits.maxFrames)
    throw new AppError('TIMELINE_LIMIT',`时间线总时长不能超过${limits.maxFrames}帧（${limits.maxFrames/TIMELINE_LIMITS.framesPerSecond/60}分钟）`,400,{maxDurationFrames:limits.maxFrames});
   if(source.mimeType.startsWith('image/')){
    if(item.sourceInFrame!==0)throw new AppError('SOURCE_BOUNDS','图片的素材入点必须为0',400,{clipId:item.id});
   }else{
    // A fractional final frame cannot supply a complete output frame. The tiny
    // tolerance only absorbs the binary representation of exact 30fps times.
    const sourceFrames=sourceFrameCount(source.duration)??0;
    if(sourceFrames<1||item.sourceInFrame+item.durationFrames>sourceFrames)
     throw new AppError('SOURCE_BOUNDS','素材入点和片段时长超出素材范围',400,{clipId:item.id,assetId:source.id,availableFrames:sourceFrames});
   }
   duration=Math.max(duration,end);
  }
  for(const lane of timeline.tracks){
   const clips=timeline.clips.filter(item=>item.trackId===lane.id).sort((a,b)=>a.startFrame-b.startFrame);
   for(let index=1;index<clips.length;index++){
    const previous=clips[index-1],current=clips[index];
    if(current.startFrame<previous.startFrame+previous.durationFrames)
     throw new AppError('CLIP_OVERLAP','同一轨道的片段不能重叠，可以首尾相接',409,{trackId:lane.id,clipIds:[previous.id,current.id]});
   }
  }
  if(Object.hasOwn(timeline,'subtitles')){const issue=getTimelineSubtitleIssue(timeline.subtitles,duration,processing?TIMELINE_RENDER_SUBTITLE_LIMITS:undefined);if(issue)throw new AppError(issue.code,issue.message,400,issue.details);}
  timeline.durationFrames=duration;
  return timeline;
 }
