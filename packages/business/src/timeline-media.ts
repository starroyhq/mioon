import {timelineAudioSampleBoundary,timelineAudioSampleSpan} from '../../contracts/src/timeline-audio-clock.ts';
import {isTimelineFps} from '../../contracts/src/timeline-fps.ts';
import {assertTimelineSpeedRenderable} from '../../contracts/src/timeline-speed-render.ts';
import {assertFrozenInterpolationPhase, assertTimelineSpeedCapability, timelineSpeedExportLayout,
 type SpeedExportSnapshotContext} from './timeline-speed-export-admission.ts';
import {assertTimelineReverseProxyBindings, type TimelineReverseProxyPort} from './timeline-speed-export-proxy.ts';
import {assertTimelineOpticalProxyBindings} from './timeline-speed-export-optical.ts';
import type {TimelineOpticalProxyPort} from './timeline-processing/optical-proxy-port.ts';
import {prepareTimelineSpeedInputs, type PreparedSpeedPicture} from './timeline-speed-export-media.ts';
import {speedExportMappingError} from './timeline-speed-export-plan.ts';
import {getTimelineOpacityRenderBinding} from './timeline-opacity-render-binding.ts';
import {prepareTimelineImageLayers} from './timeline-image-staging.ts';
import {validateTimelineImageSourceInterpretation} from './timeline-image-source.ts';
import {mkdtemp,writeFile,rm,open} from 'node:fs/promises';
import {constants,mkdtempSync,openSync,fstatSync,lstatSync,closeSync,unlinkSync,rmdirSync} from 'node:fs';
import path from 'node:path';
import {run,probe} from './media.ts';
import {validateTimeline} from './timeline-inputs.ts';
import {timelineAudioSilenceFilter,timelineClipAudioFilter,timelineMixedAudioFilter} from './timeline-audio-filter-graph.ts';
import {timelineClipAudioFilterWithFps} from './timeline-audio-filter-clock.ts';
import {prepareTimelineSubtitles,timelineSubtitleFilters} from './subtitle-media.ts';
import {validateSubtitleSnapshotProfile} from './subtitle-resources.ts';
import {isTimelineExportSnapshot} from '@mioon/contracts';
import {assertTimelineExportCapability,timelineExportVideoArgs} from './timeline-export-capabilities.ts';
import {checkMediaEffect,runStreaming} from './media-runtime.ts';
import {withProbePermit} from './media-probe.ts';
import {hasUnconfirmedMediaProcesses,waitForMediaProcesses,MEDIA_TERMINATION_POLICY} from './media-processes.ts';
import {MAX_SEGMENT_ENCODERS,globalMediaEncoderPool} from './media-encoder-pool.ts';
import type {MediaEncoderSlotPool} from './media-encoder-pool.ts';
import {createTimelineFloatAudioChecker,assertTimelineFloatAudioAllowed,rememberTimelineFloatAudioFailure} from './timeline-float-audio-check.ts';
import {TIMELINE_EXPORT_FLOAT_PROFILE_ID} from '@mioon/contracts/timeline-export-float';
import {createPrivateTemporaryDirectory,validatePrivateDirectory} from '@mioon/contracts/private-storage';
import {createTimelineFloatStaging} from './timeline-float-staging.ts';
import {planTimelineExportRange,validateTimelineExportRangeOutputStart} from './timeline-export-range-plan.ts';
import {timelineExportRangeFields} from '../../contracts/src/timeline-export-range.ts';
import {isTimelineColourSnapshot,projectTimelineColourPlan,assertTimelineImageCompositorInputCount,TIMELINE_MIXED_COLOUR_RENDER_PROFILE,TIMELINE_JPEG_MIXED_COLOUR_RENDER_PROFILE} from '../../contracts/src/timeline-colour.ts';
import {prepareTimelineColourLuts,timelineColourInputFilter,TIMELINE_COLOUR_OUTPUT_FILTER,TIMELINE_COLOUR_OUTPUT_ARGS} from './timeline-colour-lut.ts';
import {validateTimelineColourSourceInterpretation} from './timeline-colour-source.ts';
import {clipLayoutFitFilter,clipRenderPlacement,clipTransformCropFilter,clipTransformLayerFilters,clipTransformOverlayPosition,clipTransformPixelCrop} from './timeline-transform-filter.ts';
import {assertTimelineTransformCapability} from './timeline-transform-capability.ts';
import {segmentTransition,timelineTransitionRegions,transitionFilters,transitionPictureRange,transitionPlanSnapshot,type TransitionLayer} from './timeline-transition-filter.ts';
import {assertTimelineTransitionCapability} from './timeline-transition-capability.ts';
import {timelinePremultipliedOverlayInputTag} from './timeline-premultiplied-overlay.ts';
import type {Stats} from 'node:fs';
import type {FileHandle} from 'node:fs/promises';
import type {ManagedAssetRecord,TimelineClipRecord} from './timeline-inputs.ts';

interface RenderColourPlanClip {clipId: string;assetId: string;kind: string;assetSha256?: string;evidence: {width: number;height: number};sourceProfileId?: string;look?: unknown;range?: unknown}
interface RenderColourPlan {profileId: string;clips: RenderColourPlanClip[]}
interface RenderDelivery {effective: {profileId?: string;width: number;height: number;scaling?: string}}
interface TimelineSnapshotLike extends SpeedExportSnapshotContext {
 assets: ManagedAssetRecord[];
 colourPlan?: RenderColourPlan;delivery?: RenderDelivery;subtitleProfile?: unknown;
}
interface RenderAsset extends ManagedAssetRecord {path?: string;videoStreamIndex?: number|string|null;audioStreamIndex?: number|string|null;colourProbe?: unknown;colourImageEvidence?: unknown}
interface RenderTimelineOptions {
 signal?: AbortSignal;beforeEncode?: ()=>void;beforeStart?:()=>void;beforeEffect?: ()=>void;readLut?: (value: unknown)=>unknown;
 /** Trusted project admission, after checking the frozen and saved clocks. */
 allowProjectFps?: boolean;
 segmentConcurrency?: number;
 encoderPool?: MediaEncoderSlotPool;
 onSegmentProgress?: (completedFrames: number,totalFrames: number)=>void;
 reverseProxy?: TimelineReverseProxyPort;
 opticalProxy?: TimelineOpticalProxyPort;
}
interface InodeIdentity {dev: number|bigint;ino: number|bigint;size: number;mtimeMs: number;ctimeMs: number}
interface ReservedEntry {fd: number;identity: Stats}
interface OwnedTimelineWork {
 work: string;effect: ()=>void;
 reserve: (file: string)=>ReservedEntry;
 openOwnedFile: (file: string)=>Promise<FileHandle>;
 writeOwnedFile: (file: string,bytes: string|Uint8Array)=>Promise<void>;
 cleanup: ()=>void;
}

const checkFloatAudio=createTimelineFloatAudioChecker({run,runStreaming,withProbePermit,checkMediaEffect,terminationMs:MEDIA_TERMINATION_POLICY.graceMs+MEDIA_TERMINATION_POLICY.reapMs});
const sameInode=(a: InodeIdentity,b: InodeIdentity): boolean=>a.dev===b.dev&&a.ino===b.ino;
const changedWork=(): Error=>Object.assign(Error('The local render staging files changed.'),{code:'INVALID_TIMELINE_SNAPSHOT'});

// Fenced attempts retain exact inode ownership, including failed/partial writes.
// This fixed flat set is bounded by <=200 segments, <=200 segment scripts,
// <=102 subtitle files and one concat list. Never scan or recursively remove
// children: replacements and files created by someone else must survive.
function ownedTimelineWork(destination: string,beforeEffect: (()=>void)|undefined,signal: AbortSignal|undefined): OwnedTimelineWork{
 checkMediaEffect(beforeEffect,signal);
 const work=mkdtempSync(path.join(path.dirname(destination),'.timeline-render-'));
 const directoryFd=openSync(work,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 const directory=fstatSync(directoryFd),files=new Map<string, ReservedEntry>();
 const ownsDirectory=()=>{try{const current=lstatSync(work);return current.isDirectory()&&!current.isSymbolicLink()&&sameInode(directory,current);}catch{return false;}};
 const ownsFile=(file: string,entry: ReservedEntry): boolean=>{try{const current=lstatSync(file);return current.isFile()&&!current.isSymbolicLink()&&current.nlink===1&&sameInode(entry.identity,current);}catch{return false;}};
 const effect=()=>{
  checkMediaEffect(beforeEffect,signal);
  if(!ownsDirectory())throw changedWork();
  for(const [file,entry] of files)if(!ownsFile(file,entry))throw changedWork();
 };
 const reserve=(file: string): ReservedEntry=>{
  effect();
  if(path.dirname(file)!==work||files.has(file)||files.size>=512)throw changedWork();
  const fd=openSync(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|(constants.O_NOFOLLOW??0),0o600);
  const entry={fd,identity:fstatSync(fd)};files.set(file,entry);return entry;
 };
 const openOwnedFile=async(file: string): Promise<FileHandle>=>{
  const entry=reserve(file);let handle: FileHandle|undefined;
  try{
   handle=await open(file,constants.O_WRONLY|(constants.O_NOFOLLOW??0));effect();
   const current=await handle.stat();effect();
   if(!current.isFile()||!sameInode(entry.identity,current))throw changedWork();
   return handle;
  }catch(error){await handle?.close().catch(()=>{});throw error;}
 };
 const writeOwnedFile=async(file: string,bytes: string|Uint8Array): Promise<void>=>{
  const handle=await openOwnedFile(file);let failure: unknown;
  try{effect();await handle.writeFile(bytes);effect();}
  catch(error){failure=error;throw error;}
  finally{await handle.close().catch(error=>{if(!failure)throw error;});}
 };
 const cleanup=(): void=>{
  try{
   for(const [file,entry] of files){if(!ownsDirectory())break;if(ownsFile(file,entry))try{unlinkSync(file);}catch{/* Preserve unknown/failed cleanup. */}}
   if(ownsDirectory())try{rmdirSync(work);}catch{/* Unknown children keep the directory. */}
  }finally{
   for(const entry of files.values())try{closeSync(entry.fd);}catch{/* Best effort exact descriptor close. */}
   try{closeSync(directoryFd);}catch{/* Best effort exact descriptor close. */}
  }
 };
 return {work,effect,reserve,openOwnedFile,writeOwnedFile,cleanup};
}
// Render both preview and export through this exact implementation. Segment at
// clip edges so each encoder opens at most 12 media inputs even on long
// compositions. PCM intermediate audio avoids encoder delay at segment edges;
// the final AAC stream is encoded once. H264 video is concatenated losslessly.
export async function renderTimeline(snapshot: TimelineSnapshotLike,assets: Map<string, RenderAsset>,destination: string,{
 signal,beforeEncode,beforeStart,beforeEffect,readLut,onSegmentProgress,reverseProxy,opticalProxy,
 allowProjectFps=false,segmentConcurrency: requestedSegmentConcurrency,encoderPool,
}: RenderTimelineOptions={}): Promise<unknown>{
 // Every project window shares one backend process and this application-wide
 // pool: two exports never start more segment encoders than the machine-wide
 // cap, and each export still uses its full segment count when uncontended.
 // One export never runs more than four segments, and never more than the
 // application-wide pool admits.
 const pool=encoderPool??globalMediaEncoderPool(),encoderOwner={};
 const segmentConcurrency=requestedSegmentConcurrency??Math.min(MAX_SEGMENT_ENCODERS,pool.limit);
 if(!Number.isInteger(segmentConcurrency)||segmentConcurrency<1||segmentConcurrency>MAX_SEGMENT_ENCODERS)throw new RangeError('Invalid timeline segment concurrency');
 // Nothing binds an opacity render: a snapshot with an opacity field is refused before any media work.
 getTimelineOpacityRenderBinding(snapshot as never,assets as never);
 checkMediaEffect(beforeEffect,signal);
 const timeline=snapshot.timeline, fps=timeline.fps;
 const retimes=Object.hasOwn(snapshot,'speedExport');
 if(!retimes)assertTimelineSpeedRenderable(timeline);
 const tracks=validateTimeline(timeline,assets,{allowProjectFps});
 if(!isTimelineFps(fps))throw changedWork();
 const seconds=(frames: number): string=>(frames/fps).toFixed(9);
 // Transitions add segment edges and reach into neighbouring clips' ranges.
 const legacyTransitions=retimes?[]:timelineTransitionRegions(timeline,assets);
 validateSubtitleSnapshotProfile(snapshot);
 if(snapshot.colourPlan&&([TIMELINE_MIXED_COLOUR_RENDER_PROFILE,TIMELINE_JPEG_MIXED_COLOUR_RENDER_PROFILE] as readonly string[]).includes(snapshot.colourPlan.profileId))projectTimelineColourPlan(snapshot as never);
 if(!isTimelineExportSnapshot(snapshot,{allowProjectFps})||!isTimelineColourSnapshot(snapshot))throw Object.assign(Error('The saved export delivery profile is invalid.'),{code:'INVALID_TIMELINE_SNAPSHOT'});
 const speed=timelineSpeedExportLayout(snapshot,assets);
 const transitions=speed?.transitions??legacyTransitions;
 const colour=snapshot.colourPlan,colourClips=new Map<string, RenderColourPlanClip>((colour?.clips??[]).map(item=>[item.clipId,item]));
 const clipPlacements=new Map(timeline.clips.map(clip=>[clip.id,clipRenderPlacement(clip,timeline,colourClips.get(clip.id)?.kind==='image'?1:undefined)]));
 if(colour)for(const item of colour.clips){const clip=timeline.clips.find(value=>value.id===item.clipId),asset=assets.get(item.assetId);
  if(item.kind==='image')validateTimelineImageSourceInterpretation({source:clip?.colour?.source,evidence:asset?.colourImageEvidence,probe:asset?.colourProbe,assetSha256:asset?.sha256,streamIndex:asset?.videoStreamIndex} as never);
  else validateTimelineColourSourceInterpretation({source:clip?.colour?.source,probe:asset?.colourProbe,assetSha256:asset?.sha256,streamIndex:asset?.videoStreamIndex} as never);}
 const delivery=snapshot.delivery,plan=speed?.segments??planTimelineExportRange(transitionPlanSnapshot({timeline,...timelineExportRangeFields(snapshot)},transitions),{allowProjectFps}),floatChecked=delivery?.effective.profileId===TIMELINE_EXPORT_FLOAT_PROFILE_ID;
 // MOV/MP4 edit lists use the movie clock. Millisecond ticks cannot represent
 // every project-frame boundary and can shorten the 48 kHz audio presentation.
 const movieClockArgs=speed?['-movie_timescale','48000']:[];
 // Never trust an earlier capability report as an admission token. Legacy and
 // omitted-settings snapshots keep their original no-probe rendering path.
 if([...clipPlacements.values()].some(placement=>placement.transform?.animated)){await assertTimelineTransformCapability({signal,beforeEffect});checkMediaEffect(beforeEffect,signal);}
 if(transitions.length){await assertTimelineTransitionCapability({signal,beforeEffect});checkMediaEffect(beforeEffect,signal);}
 if(delivery){await assertTimelineExportCapability(delivery as never,{signal,beforeEffect,...(floatChecked?{capabilityWorkRoot:path.dirname(destination)}:{})} as never);checkMediaEffect(beforeEffect,signal);}
 if(speed){
  assertFrozenInterpolationPhase(snapshot,speed);
  assertTimelineOpticalProxyBindings(snapshot,speed,opticalProxy);
  assertTimelineReverseProxyBindings(snapshot,speed,reverseProxy);
  await assertTimelineSpeedCapability(speed,{signal,beforeEffect,sources:assets});
 }
 if(delivery||plan.selected||speed)beforeEncode?.();
 checkMediaEffect(beforeEffect,signal);
 // The validated frozen snapshot owns output geometry and the fixed timebase.
 const {width,height}=timeline;
 const owned=floatChecked||colour||speed?createTimelineFloatStaging(destination as never,{signal,beforeEffect} as never,{checkMediaEffect,createPrivateTemporaryDirectory,validatePrivateDirectory} as never)
  :beforeEffect===undefined?null:ownedTimelineWork(destination,beforeEffect,signal);
 const work=owned?.work??await mkdtemp(path.join(path.dirname(destination),'.timeline-render-'));
 const segmentOwner=signal??new AbortController().signal;
 let effect=owned?.effect??beforeEffect;
 let unconfirmed=false,cleanupSignal=signal,audioCheck: Awaited<ReturnType<typeof checkFloatAudio>>|undefined,primaryFailure: unknown,colourStage: Awaited<ReturnType<typeof prepareTimelineColourLuts>>|undefined,imageStage: Awaited<ReturnType<typeof prepareTimelineImageLayers>>|undefined,premultipliedOverlayTag='';
 try{
  checkMediaEffect(effect,signal);
  if(colour){
   colourStage=await prepareTimelineColourLuts(colour as never,destination,{signal,beforeEffect:effect,readLut} as never,{checkMediaEffect,createPrivateTemporaryDirectory,validatePrivateDirectory} as never);
   effect=colourStage.effect;
   const images=colour.clips.filter(item=>item.kind==='image').map(item=>{
    const placement=clipPlacements.get(item.clipId)!,asset=assets.get(item.assetId),creativeLutPath=colourStage!.path(item.clipId);
    const crop=clipTransformPixelCrop(placement.transform,item.evidence.width as number,item.evidence.height as number);
    return {clipId:item.clipId,assetSha256:item.assetSha256,sourcePath:asset?.path,sourceWidth:item.evidence.width as number,sourceHeight:item.evidence.height as number,...(item.sourceProfileId==='jfif-ycbcr8-srgb-v1'?{jpegEvidence:item.evidence}:{}),
     width:placement.width,height:placement.height,...(crop?{crop}:{}),creativeLutPath,lookCacheKey:creativeLutPath?JSON.stringify(item.look):null};
   });
   if(images.length){imageStage=await prepareTimelineImageLayers(images as never,destination,{signal,beforeEffect:effect},{checkMediaEffect,createPrivateTemporaryDirectory,validatePrivateDirectory,run,waitForMediaProcesses} as never);effect=imageStage.effect;
    // Staged layers are premultiplied RGBA8. FFmpeg 8.1+ tags decoded PNGs as
    // straight alpha and would premultiply them again in `overlay`; declare the
    // real mode (or keep the legacy shape on tools without alpha-mode support).
    premultipliedOverlayTag=await timelinePremultipliedOverlayInputTag({signal,beforeEffect:effect});checkMediaEffect(effect,signal);}
   // An actual bounded float/colour conversion and LUT invocation, rather than
   // merely trusting the advertised filter names. No source media is consumed.
   const first=colour.clips[0],look=first?colourStage!.filter(first.clipId):'';
   await run('ffmpeg',['-hide_banner','-loglevel','error','-threads','1','-filter_threads','1','-f','lavfi','-i','color=c=black:s=16x16:r=30',
    '-vf',`${timelineColourInputFilter('limited')},${look}${TIMELINE_COLOUR_OUTPUT_FILTER}`,'-frames:v','1','-an','-f','null','-'],{timeout:15000,maxStdoutBytes:65536,maxStderrBytes:65536,signal,beforeEffect:effect});
   checkMediaEffect(effect,signal);colourStage!.verifyBytes();imageStage?.verifyBytes();beforeEncode?.();checkMediaEffect(effect,signal);
  }
  const retimed=speed&&owned?await prepareTimelineSpeedInputs(snapshot,speed,assets,owned,{signal:segmentOwner,beforeEffect:effect,beforeStart,reverseProxy,opticalProxy}):null;
  if(speed){beforeEncode?.();checkMediaEffect(effect,signal);}
  const subtitles=await prepareTimelineSubtitles(snapshot as never,work,{signal,beforeEffect:effect,...(owned?{openOwnedFile:owned.openOwnedFile,writeOwnedFile:owned.writeOwnedFile}:{})} as never);checkMediaEffect(effect,signal);
  const encodeSegment=async(segment: number,segmentSignal: AbortSignal,onStopping: ()=>void)=>{
   checkMediaEffect(effect,segmentSignal);
   const selected=plan.segments[segment],begin=selected.beginFrame,end=selected.endFrame,frames=end-begin,samples=timelineAudioSampleSpan(begin,end,fps);
   const clips=timeline.clips.filter(c=>{const range=transitionPictureRange(c as never,transitions);return range.start<=begin&&range.end>=end;}).sort((a,b)=>tracks.get(a.trackId)!.orderIndex-tracks.get(b.trackId)!.orderIndex||a.id.localeCompare(b.id));
   // This independently fences the exact PNG inputs opened by this segment,
   // not merely a nominal track count or a hidden-source descriptor.
   assertTimelineImageCompositorInputCount(clips.filter(clip=>colourClips.get(clip.id)?.kind==='image'&&!tracks.get(clip.trackId)!.hidden).length);
   const args: string[]=['-hide_banner','-loglevel','error',owned?'-y':'-n','-filter_complex_threads','1'];
   const inputs: {clip: TimelineClipRecord;asset: RenderAsset;input: number;show: boolean;audioInput: number|null;
    picture?: PreparedSpeedPicture}[]=[];
   let nextInput=0;
   for(const clip of clips){
    const asset=assets.get(clip.assetId)!,track=tracks.get(clip.trackId)!,show=track.kind==='video'&&!track.hidden,
     audio=!!asset.hasAudio&&!track.muted&&clip.muted!==true&&clip.gain>0&&clip.startFrame<=begin&&clip.startFrame+clip.durationFrames>=end;
    if(!show&&!audio)continue;
    const input=nextInput,isImage=asset.mimeType.startsWith('image/');
    if(speed&&clip.timing){
     const prepared=retimed?.get(clip.id);
     const picture=show?prepared?.video.find(value=>value.beginFrame<=begin&&value.endFrame>=end):undefined;
     if(show&&!picture)throw speedExportMappingError(clip.id,'PICTURE_WINDOW_MISSING');
     if(picture){args.push('-threads','1',...picture.inputArgs,'-i',picture.file);nextInput++;}
     let audioInput: number|null=null;
     if(audio&&clip.timing.profile!=='timeline-freeze-v1'){
      if(prepared?.audio?.samples!==timelineAudioSampleBoundary(clip.durationFrames,fps))throw speedExportMappingError(clip.id,'PCM_WINDOW_MISSING');
      // Each PCM sample frame holds two float32 values. Skip whole sample
      // frames in the private raw stream before using the shared mix graph.
      const offsetBytes=timelineAudioSampleBoundary(begin-clip.startFrame,fps)*2*Float32Array.BYTES_PER_ELEMENT;
      audioInput=nextInput++;
      args.push('-threads','1','-f','f32le','-ar','48000','-ac','2','-skip_initial_bytes',String(offsetBytes),'-i',prepared.audio.path);
     }
     if(picture||audioInput!==null)inputs.push({clip,asset,input,show,audioInput,picture});
     continue;
    }
    nextInput++;
    args.push('-threads','1');
    if(isImage)args.push('-loop','1','-framerate',String(fps));
    else args.push('-ss',seconds(clip.sourceInFrame+begin-clip.startFrame));
    // Managed images are already exact premultiplied RGBA8 at this clip's
    // rectangle. Decode/loop the private attempt-owned layer without repeating
    // float transfer, creative LUT or resize work for every timeline frame.
    const managedImage=colourClips.get(clip.id)?.kind==='image',imagePath=managedImage?imageStage?.path(clip.id):undefined;
    if(managedImage&&!imagePath)throw changedWork();
    args.push('-t',seconds(frames+1),'-i',(imagePath??asset.path) as string);
    inputs.push({clip,asset,input,show,audioInput:audio?input:null});
   }
   const filters=[`color=c=black:s=${width}x${height}:r=${fps},trim=end_frame=${frames},setpts=N/(${fps}*TB),format=${colour?'rgba':'yuv420p'}[base]`,timelineAudioSilenceFilter(samples)];
   let visual='base';const sounds=['silence'];const pairing=new Map<string, TransitionLayer>();
   for(const {clip,asset,input,show,audioInput,picture} of inputs){
    if(show){
     const {x,y,width,height,rect,transform:plan,relative}=clipPlacements.get(clip.id)!,label=`v${input}`,next=`layer${input}`;
     // rgba padding preserves the lower layers in the letterbox/pillarbox area.
     const planned=colourClips.get(clip.id),image=planned?.kind==='image';
     // A transformed clip renders its rectangle as a larger layer, then rotates,
     // scales and places it per frame; others keep the historical chain.
     const local=begin-clip.startFrame;
     const layerWidth=plan?.layerWidth??width,layerHeight=plan?.layerHeight??height,transformStage=plan?`,${clipTransformLayerFilters(plan,local,fps)}`:'';
     if(image){
      filters.push(`[${input}:v:0]format=rgba,setsar=1,fps=${fps},tpad=stop_mode=clone:stop_duration=${seconds(frames)},trim=end_frame=${frames},setpts=N/(${fps}*TB)${transformStage}${premultipliedOverlayTag}[${label}]`);
     }else{
      const colourInput=colour?`${timelineColourInputFilter(planned!.range as never)},${colourStage!.filter(clip.id)}`:'';
      // FFmpeg autorotates before the filters, so v2 fits the oriented DAR.
      const fit=relative?clipLayoutFitFilter(layerWidth,layerHeight):`scale=${layerWidth}:${layerHeight}:force_original_aspect_ratio=decrease:force_divisible_by=2`;
      const sampling=picture?`trim=start_frame=${begin-picture.beginFrame}:end_frame=${end-picture.beginFrame},settb=1/${fps},setpts=N,${picture.filterPrefix?picture.filterPrefix+',':''}`:'setpts=PTS-STARTPTS,';
      filters.push(`[${input}:${picture?.stream??asset.videoStreamIndex??'v:0'}]${sampling}${colourInput}${clipTransformCropFilter(plan,relative)}${fit},setsar=1,fps=${fps},format=rgba,pad=${layerWidth}:${layerHeight}:(ow-iw)/2:(oh-ih)/2:color=0x00000000,tpad=stop_mode=clone:stop_duration=${seconds(frames)},trim=end_frame=${frames},setpts=N/(${fps}*TB)${transformStage}[${label}]`);
     }
     const placement=`:eof_action=pass:repeatlast=0:shortest=0${colour?':format=rgb':''}${image?':alpha=premultiplied':''}`;
     const position=(shift?: string): string=>plan?clipTransformOverlayPosition(plan,rect,local,shift,fps):shift?`x='${x}+${shift}':y=${y}:eval=frame`:`x=${x}:y=${y}`;
     // Inside a transition both clips of the cut are on this track: the second
     // one to arrive places the pair; elsewhere a clip is placed as always.
     const transition=segmentTransition(transitions,clip.trackId,begin,end);
     if(!transition){filters.push(`[${visual}][${label}]overlay=${position()}${placement}[${next}]`);visual=next;}
     else{
      pairing.set(clip.id,{label,position,placement});
      const outgoing=pairing.get(transition.outgoingId),incoming=pairing.get(transition.incomingId);
      if(outgoing&&incoming){filters.push(...transitionFilters(transition,{begin,fps,width:timeline.width,below:visual,outgoing,incoming,out:next}));visual=next;}
     }
    }
    if(audioInput!==null){
     const label=`a${audioInput}`;
     if(speed&&clip.timing){filters.push(timelineClipAudioFilter(clip as never,begin,samples,audioInput));sounds.push(label);}
     else if(fps!==30){filters.push(timelineClipAudioFilterWithFps(clip as never,begin,samples,input,asset.audioStreamIndex as never,fps));sounds.push(label);}
     else{filters.push(timelineClipAudioFilter(clip as never,begin,samples,input,asset.audioStreamIndex as never));sounds.push(label);}
    }
   }
   filters.push(timelineMixedAudioFilter(sounds,samples,selected.audioOutputTrim as never));
   const captioned=timelineSubtitleFilters(subtitles,begin,end,visual);filters.push(...captioned.filters);visual=captioned.visual;
   // Scale the completed editing-canvas composition, including captions. Clip
   // rectangles, subtitle layout/cues, source sampling and audio stay untouched.
   // Delivery scaling is independent of the project's native composition size.
   const scale=delivery&&(delivery.effective.width!==width||delivery.effective.height!==height)
    ?`scale=${delivery.effective.width}:${delivery.effective.height}:flags=${delivery.effective.scaling},setsar=1,`:'';
   filters.push(`[${visual}]${scale}trim=end_frame=${frames},${selected.videoOutputTrim}setpts=N/(${fps}*TB),${colour?TIMELINE_COLOUR_OUTPUT_FILTER:'format=yuv420p'}[outv]`);
   const segmentFile=path.join(work,`segment-${String(segment).padStart(3,'0')}.mov`);
   const filterArgs=['-filter_complex',filters.join(';')];
   if(subtitles||colour){const script=path.join(work,`segment-${segment}.filter`);checkMediaEffect(effect,segmentSignal);await (owned?owned.writeOwnedFile(script,filters.join(';')):writeFile(script,filters.join(';'),{flag:'wx',mode:0o600}));checkMediaEffect(effect,segmentSignal);filterArgs.splice(0,2,'-/filter_complex',script);}
   const videoArgs=delivery?timelineExportVideoArgs(delivery as never):['-c:v','libx264','-preset','veryfast','-crf','23','-threads','2','-bf','0','-g',String(2*fps),'-pix_fmt','yuv420p','-r',String(fps),'-video_track_timescale','30000'];
   args.push(...filterArgs,'-map','[outv]','-map','[outa]',...videoArgs,...(colour?TIMELINE_COLOUR_OUTPUT_ARGS:[]),'-c:a',floatChecked||speed?'pcm_f32le':'pcm_s16le','-ar','48000','-ac','2',...movieClockArgs,'-t',seconds(selected.outputFrames),segmentFile);
   owned?.reserve(segmentFile);
   const release=await pool.acquire(segmentSignal,encoderOwner);
   try{
    beforeStart?.();await run('ffmpeg',args,{timeout:Math.max(120000,frames/fps*5000),signal:segmentSignal,ownerSignal:segmentOwner,onStopping,beforeEffect:effect});
    checkMediaEffect(effect,segmentSignal);
   }finally{release();}
   return {file:segmentFile,outputFrames:selected.outputFrames};
  };
  const ownedSegments: Awaited<ReturnType<typeof encodeSegment>>[]=new Array(plan.segments.length);
  const running=new Map<number,AbortController>();
  let nextSegment=0,completedFrames=0,failedSegment: number|undefined,segmentFailure: unknown;
  const stopSiblings=(segment: number): void=>{
   if(failedSegment!==undefined)return;
   failedSegment=segment;
   for(const [index,controller] of running)if(index!==segment)controller.abort();
  };
  const encodeNext=async()=>{
   while(failedSegment===undefined&&nextSegment<plan.segments.length){
    const index=nextSegment++,controller=new AbortController();
    running.set(index,controller);
    try{
     const result=await encodeSegment(index,AbortSignal.any([segmentOwner,controller.signal]),()=>stopSiblings(index));
     ownedSegments[index]=result;
     completedFrames+=result.outputFrames;
     onSegmentProgress?.(completedFrames,plan.outputFrames);
    }catch(error){
     stopSiblings(index);
     if(failedSegment===index)segmentFailure=error;
    }finally{running.delete(index);}
   }
  };
  // Join every worker before consuming or cleaning up any reserved output.
  await Promise.all(Array.from({length:Math.min(segmentConcurrency,plan.segments.length)},encodeNext));
  if(failedSegment!==undefined)throw segmentFailure;
  checkMediaEffect(effect,signal);
  let concatFrame=0;
  const entries=ownedSegments.map(({file,outputFrames})=>{
   const begin=concatFrame;
   concatFrame+=outputFrames;
   // The concat demuxer uses microseconds. Difference absolute boundaries
   // so the remainder from a frame duration never accumulates across cuts.
   const concatDuration=!speed&&fps===30?seconds(outputFrames):
    ((Math.round(concatFrame*1e6/fps)-Math.round(begin*1e6/fps))/1e6).toFixed(6);
   return `file '${file.replaceAll("'", "'\\''")}'\nduration ${concatDuration}`;
  });
  const list=path.join(work,'segments.txt');await (owned?owned.writeOwnedFile(list,entries.join('\n')+'\n'):writeFile(list,entries.join('\n')+'\n'));
  checkMediaEffect(effect,signal);
  if(floatChecked){audioCheck=await checkFloatAudio(list,plan.outputFrames,{signal,beforeEffect:effect as never,ownedSegments,fps});checkMediaEffect(effect,signal);assertTimelineFloatAudioAllowed(audioCheck as never);}
  // The fenced worker reserves and retains the destination inode and checks
  // it in beforeEffect. Only that owned empty output may be overwritten.
  const concatRelease=await pool.acquire(signal,encoderOwner);
  try{
   await run('ffmpeg',['-hide_banner','-loglevel','error',owned?'-y':'-n','-f','concat','-safe','0','-i',list,'-map','0:v:0','-map','0:a:0','-c:v','copy',...(colour?TIMELINE_COLOUR_OUTPUT_ARGS:[]),'-video_track_timescale','30000','-af',floatChecked?'asetpts=N/SR/TB':`apad,atrim=end_sample=${timelineAudioSampleBoundary(plan.outputFrames,fps)},asetpts=N/SR/TB`,'-c:a','aac','-b:a','128k','-ar','48000','-ac','2',...movieClockArgs,'-t',seconds(plan.outputFrames),'-movflags','+faststart',destination],{timeout:300000,signal,beforeEffect:effect});
  }finally{concatRelease();}
  checkMediaEffect(effect,signal);
  const result=await probe(destination,{signal,beforeEffect:effect}),v=result.probe.streams.find(s=>s.codec_type==='video'),a=result.probe.streams.find(s=>s.codec_type==='audio');
  checkMediaEffect(effect,signal);
  const output=delivery?.effective||{width,height};
  if(result.width!==output.width||result.height!==output.height||v?.codec_name!=='h264'||v?.r_frame_rate!==`${fps}/1`||v?.avg_frame_rate!==`${fps}/1`||Number(v?.nb_frames)!==plan.outputFrames||a?.codec_name!=='aac'||Number(a?.sample_rate)!==48000||a?.channels!==2||Math.abs(result.duration-plan.outputFrames/fps)>0.035)throw Error('Rendered timeline failed frame/duration/audio-format verification');
  if((delivery||plan.selected||speed||fps!==30)&&(result.probe.streams.length!==2||v?.sample_aspect_ratio!=='1:1'||v?.pix_fmt!=='yuv420p'||v?.has_b_frames!==0||v?.time_base!=='1/30000'||a?.time_base!=='1/48000'||a?.channel_layout!=='stereo'
   ||!Number.isFinite(Number(v?.duration))||Math.abs(Number(v.duration)-plan.outputFrames/fps)>0.00001
   ||!Number.isFinite(Number(a?.duration))||Math.abs(Number(a.duration)-plan.outputFrames/fps)>0.025
   ||!String(result.probe.format?.format_name).split(',').includes('mp4')))throw Error('Rendered timeline failed delivery-profile verification');
  validateTimelineExportRangeOutputStart(plan as never,result.probe as never);
  if(speed){
   if(Number(a?.duration_ts)!==timelineAudioSampleBoundary(plan.outputFrames,fps))
    throw speedExportMappingError(undefined, 'OUTPUT_AUDIO_DURATION_MISMATCH');
   const timestamps=await withProbePermit(signal,()=>run('ffprobe',['-v','error','-select_streams','v:0',
    '-show_entries','packet=pts','-of','csv=p=0',destination],{signal,beforeEffect:effect,maxStdoutBytes:512*1024}));
   const points=timestamps.trimEnd().split('\n');
   if(points.length!==plan.outputFrames||points.some((stamp,index)=>stamp!==String(index*1000)))
    throw speedExportMappingError(undefined, 'OUTPUT_PTS_MISMATCH');
  }
  if(colour){
   if(v?.color_primaries!=='bt709'||v?.color_transfer!=='bt709'||v?.color_space!=='bt709'||v?.color_range!=='tv')throw Object.assign(Error('The rendered SDR colour metadata does not match its frozen plan.'),{code:'TIMELINE_COLOUR_OUTPUT_INVALID'});
   colourStage!.verifyBytes();imageStage?.verifyBytes();checkMediaEffect(effect,signal);
  }
  return floatChecked?{...result,audioCheck}:result;
 }catch(error){
  primaryFailure=error;
  const ownedProcessUnconfirmed=hasUnconfirmedMediaProcesses({signal:segmentOwner});
  unconfirmed=Boolean((error as {terminationUnconfirmed?: boolean}|null|undefined)?.terminationUnconfirmed||ownedProcessUnconfirmed);
  if(ownedProcessUnconfirmed)cleanupSignal=segmentOwner;
  if(floatChecked&&audioCheck&&!signal?.aborted)rememberTimelineFloatAudioFailure(error,audioCheck as never);
  throw error;
 }
 finally{
  if(unconfirmed)void waitForMediaProcesses({signal:cleanupSignal}).then(()=>{imageStage?.cleanup();colourStage?.cleanup();return owned?owned.cleanup():rm(work,{recursive:true,force:true});}).catch(()=>{});
  else if(owned){const imageCleaned=imageStage?.cleanup()??true,colourCleaned=colourStage?.cleanup()??true,cleaned=owned.cleanup();if((floatChecked||colour||speed)&&(!cleaned||!colourCleaned||!imageCleaned)&&!primaryFailure){const failure=Object.assign(Error('The export staging cleanup could not be confirmed.'),{code:floatChecked?'EXPORT_AUDIO_STAGING_CHANGED':colour?'TIMELINE_COLOUR_RESOURCE_CHANGED':'INVALID_TIMELINE_SNAPSHOT'});if(floatChecked&&!signal?.aborted)rememberTimelineFloatAudioFailure(failure,audioCheck??null);throw failure;}}
  else await rm(work,{recursive:true,force:true});
 }
}
