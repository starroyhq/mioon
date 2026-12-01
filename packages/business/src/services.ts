import {createFcpExportServices} from './fcp-export.ts';
import {createPremiereExportServices} from './premiere-export.ts';
import {discloseEditorExportTask} from './fcpxml-export-task.ts';
import type {AppOperationReceiptStore} from './app-db/stores.ts';
import {mioTable} from './agent/mio-table-layout.ts';
import {createProjectBackgroundState} from './background-task-state.ts';
import {createTimelineProcessingService} from './timeline-processing/service.ts';
import type {ProcessingServiceOptions} from './timeline-processing/service.ts';
import {isTimelineProcessingOperation, timelineProcessingSchemas, timelineProcessingResponseSchemas} from '../../contracts/src/timeline-processing.ts';
import {readTimelinePreviewMedia} from './timeline-preview-media.ts';
import {createWorkspaceConfiguration} from './workspace-configuration.ts';
import {isProjectStore} from './project-file/store.ts';
import type {ProjectStore} from './project-file/store.ts';
import {usesTimelineFrameTransaction} from './store-capabilities.ts';
import {currentProjectRecord,mutateProjectRecord} from './project-record-mutations.ts';
import {testProjectServiceApplication} from './project-service-application.ts';
import {registerProjectMediaStore, registeredProjectAssetReferences} from './project-media-storage.ts';
import {createAssetMediaServices} from './asset-media-services.ts';
import {projectAssetFrameRateView} from './project-asset-frame-rate.ts';
import {isS1PublicOperation,s1PublicOperationSchemas} from '../../contracts/src/asset-generation.ts';
import {mediaUnavailableError} from '../../contracts/src/media-reference-errors.ts';
import {isAssetMediaOperation, assetMediaEffects} from '../../contracts/src/asset-media.ts';
import type {OutsidePathConfirmationStore} from './app-db/stores.ts';
import {createExportControlServices} from './export-controls.ts';
import {getClipAudioExport,startClipAudioExport} from './clip-audio-export.ts';
import {createTaskDispositionServices} from './task-dispositions.ts';
import {createManagedAssetImportHandler} from './managed-asset-import.ts';
import {bindAgentTaskJobInside,assertAgentTaskJobEffect,assertTaskEffectOrigin,setAgentTaskJobStopper,withAgentTaskJobOrigin} from './agent/task-effects-v2.ts';
import {freezeStoryboardOutputGeometry} from './storyboard-output.ts';
import {AgentAuthorizationError} from './agent/authorizations.ts';
import type {AgentAuthorizations} from './agent/authorizations.ts';
import {createProjectHomeServices} from './project-home.ts';
import {assertCanvasTargetActive,hasCanvasArchives,isCanvasEdgeHidden,listActiveCanvasRecords} from './canvas-active.ts';
import {hasRetainedCanvasDependency} from './canvas-retained.ts';
import type {CanvasArchiveTable} from './project-file/schema/domains/canvas.ts';
import {createMutationReplay} from './mutation-replay.ts';
import {createTimelineImageSourceServices} from './timeline-image-source.ts';
import {createLookPackInspectionServices,assertLookPackInspectInput} from './look-pack-inspection.ts';
import {createLutResourceServices} from './lut-resources.ts';
import {createTimelineColourSourceServices,createTimelineColourSourceProbe} from './timeline-colour-source.ts';
import {createTimelineLoudnessApplyServices} from './timeline-loudness-apply.ts';
import {readFormat5AudioProjection} from './format5-timeline-render.ts';
import {createTimelineAudioPreviewServices} from './timeline-audio-preview.ts';
import {createTimelineAudioPreviewDecoder} from './timeline-audio-preview-decoder.ts';
import {createProjectAudioSnapshotStamp, createTimelineAudioContinuousServices} from './timeline-audio-continuous.ts';
import {FORMAT5_PROJECT_SCHEMA_VERSION, FORMAT6_PROJECT_SCHEMA_VERSION} from './project-file/schema/databases.ts';
import {timelineStorageFormat, timelineStorageSchema} from './project-file/timeline-storage.ts';
import {createTimelineAudioContinuousDecoder} from './timeline-audio-continuous-decoder.ts';
import {createTimelineAudioPreviewCoordinator} from './timeline-audio-preview-coordinator.ts';
import {validateTimeline} from './timeline-inputs.ts';
import {assertFloatTimelineExportRead} from './timeline-float-outcome.ts';
import {randomUUID,createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {parse,AppError,publicValue,findModelCapabilities,getGenerationIssue,getSubjectGenerationSnapshotIssue} from '@mioon/contracts';
import {operationEffect} from '@mioon/contracts';
import type {OperationName} from '@mioon/contracts';
import {generationServiceUnavailable,isMockGenerationProvider,normalizedCapabilities,usesInputProfiles} from './provider-registry.ts';
import type {Provider} from './provider-registry.ts';
import {videoBindingCapabilities} from '../../contracts/src/video-providers.ts';
import {FORMAT5_MOCK_INPUT_CONFIGURATION_REVISION,FORMAT5_MOCK_INPUT_CONNECTION_ID,FORMAT5_MOCK_INPUT_MODEL_ENTRY_ID} from '../../contracts/src/sequence-inspection.ts';
import {getCapabilityProfile} from '../../contracts/src/generation-input-profiles.ts';
import type {VideoExecutionBinding} from '../../contracts/src/video-providers.ts';
import {getWan30Capability,isWan30Binding,resolveWanGenerationParameters} from '../../contracts/src/wan-video.ts';
import {isSeedance25Binding} from '../../contracts/src/seedance-video.ts';
import {generationAspectRatioSchema,generationFixedAspectRatioSchema} from '../../contracts/src/generation-aspect.ts';
import type {GenerationAspectRatio,GenerationAspectSource} from '../../contracts/src/generation-aspect.ts';
import {DEFAULT_TIMELINE_OUTPUT_PRESET,timelineOutputRatio} from '../../contracts/src/timeline-output-geometry.ts';
import type {VideoGenerationSettings} from './video/generation.ts';
import {isVideoBindingHistoryUnavailable} from './video/settings-v2.ts';
import {videoCredentialDiagnostic} from './video/credential.ts';
import type {VideoResultCredentialRecovery} from '../../contracts/src/video-credential-diagnostic.ts';
import {generationImageServiceSchemas} from '../../contracts/src/generation-image-services.ts';
import type {GenerationImageServiceOperation} from '../../contracts/src/generation-image-services.ts';
import {createConfiguredVideoProvider} from './video/runtime.ts';
import {listVideoConnections,readVideoBinding,sameVideoExecutionDomain,prepareConfiguredVideoInputs} from './video/generation.ts';
import {retainProviderHttpFailure} from './providers/live-common.ts';
import {prepareGenerationInputs,generationReferenceSelection,readGenerationAsset,assertGenerationReferenceIds,assertGenerationShotOwnership,assertGenerationJobOwnership,currentGenerationClaim,hasSubjectGeneration,validateSubjectGenerationOwnership,assertSubjectGenerationSelection,assertSubjectGenerationRequestVacant,readGenerationLinkedJob,readGenerationLinkedJobForDisclosure} from './generation-inputs.ts';
import type {GenerationAsset,GenerationJob,GenerationRecord,GenerationShot,GenerationSource,GenerationSubjectGraph} from './generation-inputs.ts';
import {createTimelineServices} from './timeline.ts';
import {readTimelineFormatOwner} from './timeline-format.ts';
import {createTimelineExportAdmissionServices} from './timeline-export-admission.ts';
import {createFormat5SequenceEditService} from './format5-sequence-edit-service.ts';
import {assertSequenceSpeedMedia} from './format5-sequence-sync.ts';
import {previewMioSequenceAction,commitMioSequenceAction} from './format5-mio-sequence.ts';
import {sequenceEditFailureMessage} from './format5-sequence-preview-errors.ts';
import {mioSequenceEditSchemas} from '../../contracts/src/mio-sequence.ts';
import type {MioSequenceAction} from '../../contracts/src/mio-sequence.ts';
import type {MioSequencePlan} from './format5-mio-sequence.ts';

import {format5GenerationSource,format5LegacyGenerationSource,planFormat5GenerationInputs,readFormat5GenerationInputView} from './format5-reference-inputs.ts';
import type {Format5LegacyGenerationService} from './format5-reference-inputs.ts';
import {assertFormat5DialogueSubmittable,freezeFormat5Dialogue,planFormat5DialogueGeneration} from './format5-dialogue-generation.ts';
import {createSequenceInspectionService} from './format5-sequence-inspection.ts';
import {createTimelinePreflightServices} from './timeline-preflight.ts';
import type {TimelineReverseProxyPort} from './timeline-speed-export-proxy.ts';
import type {TimelineOpticalProxyPort} from './timeline-processing/optical-proxy-port.ts';
import {createExportSamplePeakServices} from './export-sample-peak.ts';
import {createExportSamplePeakDecoder} from './export-sample-peak-decoder.ts';
import {createExportLoudnessServices} from './export-loudness.ts';
import {createExportLoudnessDecoder} from './export-loudness-decoder.ts';
import {createTimelineClipLoudnessServices} from './timeline-clip-loudness.ts';
import {createTimelineClipLoudnessDecoder} from './timeline-clip-loudness-decoder.ts';
import {createTimelineMixLoudnessServices} from './timeline-mix-loudness.ts';
import {createTimelineMixLoudnessDecoder} from './timeline-mix-loudness-decoder.ts';
import {ownsStoreLock,assertProjectStore} from './store-runtime.ts';
import type {Store} from './store-contract.ts';
import {isTimelineRenderRecordFor} from './timeline-record-format.ts';
import {readOwnedTimelineAsset,readTimelinePreflightSnapshot,readTimelineSourceGraph} from './timeline-sources.ts';
import {validateManagedSource,verifiedManagedHash} from './managed-media.ts';
import {run,runStreaming,runStreamingWithBackpressure,checkMediaEffect} from './media-runtime.ts';
import {withProbePermit} from './media-probe.ts';
import {terminateMediaProcesses,waitForMediaProcesses} from './media-processes.ts';
import {createReferenceServices} from './references.ts';
import {createInspectionServices,createOwnedMediaGraphReader} from './inspection.ts';
import {createLocalMutationServices} from './local-mutations.ts';
import {createSourceRangeServices} from './source-ranges.ts';
import {createSubjectServices} from './subjects.ts';
import {createAssetAnnotationServices} from './asset-annotations.ts';
import {createAssetDispositionServices} from './asset-dispositions.ts';
import {createWaveformServices} from './waveforms.ts';
import {createImageServices} from './images.ts';
import {createFrameServices} from './frames.ts';
import {createSceneServices} from './scene-tasks.ts';
import {createSubjectVariantServices} from './subject-variants.ts';
import {createPrevisServices} from './previs.ts';
import {createPrevisPublicationServices} from './previs-publication.ts';
import {createCanvasEditing, isCanvasEditingWrite} from './canvas-editing.ts';
import {assertFormat5LegacyWriteAllowed, assertLegacyCanvasWriteAllowed, createSequenceEditing, isFormat5Project} from './sequence-edit.ts';
import {isSequenceEditingOperation, isSequenceEditingWrite} from '../../contracts/src/sequence-editing.ts';
import {isCanvasEditingOperation} from '../../contracts/src/canvas-editing.ts';
import type {CanvasEditBase, CanvasTargetExpectation} from '../../contracts/src/canvas-editing.ts';
import {readProjectContentStamp} from './project-file/content-stamp.ts';
import {registerProjectOutputAdmission} from './project-output-owner.ts';
import {isPrevisPublicationOperation,previsPublicationSchemas,previsPublicationEffects} from '../../contracts/src/previs-publication.ts';
import {isSubjectVersionHidden} from './subject-variant-visibility.ts';
import {validateImageConsumption} from './image-consumption.ts';
import {awaitProvider,boundedShutdown,checkpoint} from './operation-lifecycle.ts';
import {recordOutputLocale} from './output-asset-names.ts';
import type {OutputLocale} from '../../contracts/src/output-locale.ts';

export type ServiceRow=Record<string, unknown>;
/** Minimum store identity accepted by createServices and startWorker. */
export interface ServiceStore extends Pick<Store, 'db' | 'root'> {}
export interface HandlerCallContext { readonly signal?: AbortSignal; readonly [key: string]: unknown }
export interface ServiceHandlerContext { readonly signal?: AbortSignal | null; readonly outputLocale?: OutputLocale; readonly [key: string]: unknown }
export type ServiceHandler=(input: never,context?: ServiceHandlerContext)=>unknown;
export type ServiceHandlers=Record<string,(input: never,context?: ServiceHandlerContext)=>unknown>;
/** Application-owned services are injected when composing a project runtime.
 * A project file must never construct a legacy workspace backup/configuration
 * lifecycle under its content directory. */
export interface ServiceApplicationPorts {
 outsidePaths: OutsidePathConfirmationStore;
 receipts: AppOperationReceiptStore;
 configuration: ReturnType<typeof createWorkspaceConfiguration>;
 assertMutationAllowed(): void;
}
export interface CreateServicesOptions {
 deferBackgroundRecovery?: boolean;
 processing?: Pick<ProcessingServiceOptions, 'enabled' | 'cache' | 'scheduler' | 'previewRenderer'>;
 application?: ServiceApplicationPorts;
 videoSettings?: VideoGenerationSettings;
 videoFetch?: typeof fetch;
 env?: NodeJS.ProcessEnv;
 signal?: AbortSignal;
 profileNow?: ()=>number;
 /** Host-owned release policy; it cannot be set by a request. */
 mockAllowed?: boolean;
 imageOptions?: Parameters<typeof createImageServices>[1];
 frameOptions?: Parameters<typeof createFrameServices>[1];
 sceneOptions?: Parameters<typeof createSceneServices>[1];
 exportOptions?: Omit<NonNullable<Parameters<typeof createTimelineExportAdmissionServices>[1]>, 'reverseProxy' | 'opticalProxy'>;
 /** Optional trusted port for service fixtures. */
 reverseProxy?: TimelineReverseProxyPort;
 agentAuthorizations?: AgentAuthorizations | null;
 readRecentOpened?: ()=>Readonly<Record<string,string>>;
 assertMutationAllowed?: ()=>void;
}
type AudioPreviewService=ReturnType<typeof createTimelineAudioPreviewCoordinator>;
type InspectionService=ReturnType<typeof createInspectionServices>;
type OriginalVideoCredentialRejection={credentialRef:string;connectionRevision:number};
type VideoResultCredentialState={
 originalResultCredentialRejected?:OriginalVideoCredentialRejection|null;
 resultCredentialRecovery?:VideoResultCredentialRecovery;
};
type GenerationResultProvider=Pick<Provider,'capabilities'|'poll'|'download'> & {
 resultCredentialState?(): VideoResultCredentialState;
};
/** Ordinary backend surface returned by createServices. */
export interface OrdinaryServices {
 activateBackground: ()=>void;
 fcpExport: ReturnType<typeof createFcpExportServices>;
 readonly timelineProcessingEnabled: boolean;
 readonly timelineProcessing?: Pick<ReturnType<typeof createTimelineProcessingService>, 'preview' | 'reverseProxy'>;
 premiereExport: ReturnType<typeof createPremiereExportServices>;
 handlers: ServiceHandlers;
 call: (operation: string,input: unknown,context?: ServiceHandlerContext)=>Promise<unknown>;
 drain: ()=>Promise<void>;
 isQuiescent: ()=>boolean;
 isBusy: ()=>boolean;
 configuration: ReturnType<typeof createWorkspaceConfiguration>;
 generationAvailability: Readonly<{
  mockAllowed: boolean;
  image(providerId?:string,model?:string):boolean;
  imageSelectionRequired():boolean;
  video(providerId?:string,model?:string):boolean;
 }>;
 /** Runs inside an already-open sequence-editing transaction (no nested tx). */
 createGenerationJobInside: (input: GenerationSubmitInput)=>unknown;
 assertMutationAllowed(): void;
 audioPreview: AudioPreviewService;
 reverseProxy?: TimelineReverseProxyPort;
 opticalProxy?: TimelineOpticalProxyPort;
 saveGenerationGuarded: (job: JobRecord,patch: ServiceRow)=>ServiceRow|null;
 validateGenerationDispatch: (job: JobRecord)=>unknown;
 resolveGenerationProvider?: (job: JobRecord)=>Provider|undefined;
 resolveGenerationResultProvider?: (job: JobRecord,signal?: AbortSignal)=>GenerationResultProvider|undefined;
 updateShotInProject: (projectId: string,input: unknown)=>Promise<unknown>;
 moveTimelineClipInProject: (projectId: string,input: unknown,target: unknown)=>unknown;
 setTimelineClipGainInProject: (projectId: string,input: unknown,target: unknown)=>unknown;
 compensateAgentTimelineInside:ReturnType<typeof createTimelineServices>['compensateAgentTargetsInside'];
 required: (table: string,id: string)=>ServiceRow;
 check: (value: ServiceRow,revision: unknown)=>void;
 event: (job: ServiceRow,entry: ServiceRow)=>void;
 saveJob: (job: JobRecord,patch: ServiceRow)=>ServiceRow;
 createJob: (input: GenerationSubmitInput,retrySnapshot?: JobRecord|null,retryOfJobId?: string|null)=>JobRecord;
 publicValue: typeof publicValue;
 inspection: InspectionService;
 imageApproval: (input: unknown)=>unknown;
 imageRejection: (input: unknown)=>unknown;
 generationImageServices: (operation: string, input: unknown, outputLocale?: OutputLocale)=>unknown;
}
export interface ShotRecord extends ServiceRow {
 id: string;
 projectId: string;
 revision: number;
 parameters: ServiceRow;
 referenceAssetIds: unknown[];
 lastFrameAssetId?: string|null;
 selectedVersionId?: string|null;
 orderIndex?: number;
}
export interface JobRecord extends ServiceRow {
 id: string;
 projectId: string;
 shotId: string;
 requestId: string;
 requestHash: string;
 providerId: string;
 model: string;
 revision: number;
 status: string;
 phase?: string|null;
 snapshot: ServiceRow;
 providerJobId?: string|null;
 providerAcceptedAt?: string;
 originalResultCredentialRejected?: OriginalVideoCredentialRejection|null|true;
 resultCredentialRecovery?: VideoResultCredentialRecovery;
 retryOfJobId?: string|null;
 submissionCount?: number;
}
export interface GenerationSubmitInput {
 connectionId?: string;
 configurationRevision?: number;
 modelEntryId?: string;
 shotId: string;
 expectedRevision: number;
 requestId: string;
 providerId: string;
 model?: string;
 aspectSource?: GenerationAspectSource;
 parameters?: ServiceRow;
 subjectVersionId?: string;
 videoInput?: unknown;
 retryOfJobId?: string|null;
 readonly [key: string]: unknown;
}
const isRecord=(value: unknown): value is ServiceRow=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const property=(value: unknown,key: string): unknown=>isRecord(value)?value[key]:undefined;
const stringValue=(value: unknown): string|undefined=>typeof value==='string'?value:undefined;
const recordValue=(value: unknown): ServiceRow|null=>isRecord(value)?value:null;
const arrayValue=(value: unknown): unknown[]=>Array.isArray(value)?value:[];

export const now=(): string=>new Date().toISOString();
export function canonical(v: unknown): string {return JSON.stringify(v,(_key: string,x: unknown)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x) as string;}
export const hash=(v: unknown): string=>createHash('sha256').update(canonical(v)).digest('hex');
export function createServices(inputStore: ServiceStore,providers: ReadonlyMap<string,Provider>,
 {application,env=process.env,signal:ownerSignal,profileNow=Date.now,mockAllowed=true,imageOptions,frameOptions,sceneOptions,exportOptions,reverseProxy: injectedReverseProxy,agentAuthorizations,readRecentOpened,assertMutationAllowed,videoSettings,videoFetch,deferBackgroundRecovery=false,processing: processingOptions}: CreateServicesOptions={}): OrdinaryServices {
 assertProjectStore(inputStore);
 const store = inputStore;
 const backgroundTasks=createProjectBackgroundState(store);
 const kernelProjectId=inputStore.projectId;
 application??=testProjectServiceApplication(store,env);
 if(!application||typeof application.assertMutationAllowed!=='function')throw new TypeError('Project services require explicit application configuration and write admission.');
 const applicationPorts=application;
 const active=new Set<Promise<unknown>>();let shutdownFailure: unknown;
 const {db,root,get,list,put,tx}=store;
 const canvasEditing = isProjectStore(store) ? createCanvasEditing(store, {clipboardOwner: applicationPorts.outsidePaths}) : undefined;
 // Format-5 board sequence edits share the same service boundary and the
 // same application mutation admission as canvas edits.
 const sequenceEditing = isProjectStore(store) ? createSequenceEditing(store) : undefined;
 const configuration=application.configuration;
 const assertApplicationMutationAllowed=()=>application.assertMutationAllowed();
 const editorExportOptions={outsidePaths:applicationPorts.outsidePaths,receipts:applicationPorts.receipts,signal:ownerSignal,
  assertMutationAllowed:()=>{assertApplicationMutationAllowed();assertMutationAllowed?.();}};
 const fcpExport=createFcpExportServices(store,editorExportOptions);
 const premiereExport=createPremiereExportServices(store,editorExportOptions);
 const editorExports=[fcpExport,premiereExport];
 const recoverEditorExports=():void=>{for(const exporter of editorExports)exporter.recover();};
 if(!deferBackgroundRecovery)recoverEditorExports();
 const processing = isProjectStore(store) && processingOptions ? createTimelineProcessingService(store, {
  ...processingOptions, ...(ownerSignal ? {ownerSignal} : {}),
  beforeEffect: () => {assertApplicationMutationAllowed(); assertMutationAllowed?.();},
 }) : undefined;
 const reverseProxy = processing?.reverseProxy ?? injectedReverseProxy;
 const opticalProxy = processing?.opticalProxy;
 const configurationHandlers={
  'workspace.settings.get':()=>configuration.get(),
  'workspace.settings.set':(input:never)=>{assertApplicationMutationAllowed();return configuration.set(input);},
 };
 const required=(t: string,id: string): ServiceRow=>{const v=get(t,id);if(!v)throw new AppError('NOT_FOUND','找不到记录',404,{id});return v as ServiceRow;};
 const liveCanvas=(table: CanvasArchiveTable,projectId: string)=>listActiveCanvasRecords(db,table,projectId,()=>list(table,projectId));
 const projectHome=createProjectHomeServices(store,{readRecentOpened});
 const luts=createLutResourceServices(store,{signal:ownerSignal,runtime:{ownsLock:()=>ownsStoreLock(store),assertReadable:()=>assertProjectStore(store),assertImportAllowed:()=>assertProjectStore(store)}});
 const lookPacks=createLookPackInspectionServices(store,{signal:ownerSignal,runtime:{ownsLock:()=>ownsStoreLock(store),assertReadable:()=>assertProjectStore(store)}});
 const check=(v: ServiceRow,rev: unknown): void=>{if(v.revision!==rev)throw new AppError('REVISION_CONFLICT','内容已有新版本，请重新读取后再修改',409,{entityId:v.id,expectedRevision:rev,currentRevision:v.revision,current:publicValue(v)});};
 const dedupe=(scope: string,requestId: string,requestHash: string,table: string): ServiceRow|null=>{
  const r=db.prepare(scope==='generation'?`SELECT CASE WHEN typeof(requestHash)='text' AND length(CAST(requestHash AS BLOB))=64 THEN requestHash END AS requestHash,CASE WHEN typeof(resourceId)='text' AND length(CAST(resourceId AS BLOB))=36 THEN resourceId END AS resourceId FROM idempotency WHERE scope=? AND requestId=?`:'SELECT * FROM idempotency WHERE scope=? AND requestId=?').get(scope,requestId);
  if(!r)return null;
  if(r.requestHash!==requestHash)throw new AppError('IDEMPOTENCY_CONFLICT','同一请求 ID 已用于不同内容',409,{requestId});
  return required(table,r.resourceId as string);
 };
 const idem=(scope: string,key: string,h: string,id: string): void=>{db.prepare('INSERT INTO idempotency VALUES(?,?,?,?)').run(scope,key,h,id);};
 const event=(job: ServiceRow,entry: ServiceRow): void=>{db.prepare('INSERT INTO job_events(jobId,event,createdAt) VALUES(?,?,?)').run(job.id as string,JSON.stringify(entry),now());};
 const saveJob=(job: JobRecord,patch: ServiceRow): ServiceRow=>{

  const save=():ServiceRow=>{
   const current=required('jobs',job.id);
   const currentRevision=typeof current.revision==='number'?current.revision:0,jobRevision=typeof job.revision==='number'?job.revision:0;
   if(currentRevision!==jobRevision)return current;
   const result: ServiceRow={...current,...patch,revision:currentRevision+1,updatedAt:now()};put('jobs',result);event(result,{status:result.status,phase:result.phase,error:result.error});return result;
  };return db.isTransaction?save():tx(save);
 };
 const profilePolicy=usesInputProfiles(providers),currentProfileDate=()=>new Date(profileNow()).toISOString().slice(0,10);
 const runtimeEnv=configuration.environment();
 const capabilitiesFor=(provider: Provider,asOf=currentProfileDate())=>normalizedCapabilities(provider,runtimeEnv,0,{asOf,requireInputProfiles:profilePolicy||usesInputProfiles(provider)});
 const format5MockLegacyService=(): Format5LegacyGenerationService=>{
  const profile=getCapabilityProfile('mock','mock-motion-v1','local');
  if(!profile)throw new AppError('INPUT_PROFILE_UNAVAILABLE','Mock 输入档案不可用',409);
  return {providerId:'mock',modelId:'mock-motion-v1',modelName:'Mock · simulated motion',
    profileId:profile.profileId,profileVersion:profile.profileVersion,
    roles:Object.fromEntries(Object.entries(profile.inputs.roles).map(([role,value])=>[role,
      {implemented:value.implemented,max:value.max}])),
    maxReferences:profile.inputs.maxReferences,combinations:profile.inputs.combinations,
    distinctAssetsRequired:profile.inputs.distinctAssetsRequired};
 };
 const videoConnections=()=>listVideoConnections(videoSettings,currentProfileDate());
 const availableProviders=()=>[...providers.values()].filter(provider=>mockAllowed||!isMockGenerationProvider(provider));
 const videoAvailable=(providerId?:string,model?:string):boolean=>{
  if(availableProviders().some(provider=>{
   if(providerId!==undefined&&provider.id!==providerId)return false;
   const capabilities=capabilitiesFor(provider);
   return capabilities.enabled&&capabilities.configured&&(model===undefined||provider.capabilities.models.some(candidate=>(typeof candidate==='string'?candidate:candidate.id)===model));
  }))return true;
  return videoConnections().some(connection=>(providerId===undefined||connection.providerId===providerId)&&connection.models.some(({entry,capabilities})=>
   (model===undefined||entry.modelId===model)&&capabilities.enabled&&capabilities.configured&&capabilities.inputProfileEvaluations.every(evaluation=>evaluation.ok)));
 };
 const assertMockAllowed=(providerId:string):void=>{
  const provider=providers.get(providerId);
  if(!mockAllowed&&(providerId==='mock'||(provider&&isMockGenerationProvider(provider))))throw generationServiceUnavailable();
 };
 const configuredVideoProviders=new Map<string,ReturnType<typeof createConfiguredVideoProvider>>();
 const configuredProvider=(binding:VideoExecutionBinding,settings:VideoGenerationSettings)=>{
  const key=canonical(binding);let provider=configuredVideoProviders.get(key);
  if(!provider){provider=createConfiguredVideoProvider({root,binding,acquireCredential:()=>settings.acquire(binding,ownerSignal),...(videoFetch?{fetchImpl:videoFetch}:{})});configuredVideoProviders.set(key,provider);}
  return provider;
 };
 const boundProvider=(binding:VideoExecutionBinding)=>{
  if(!videoSettings)throw new AppError('VIDEO_SETTINGS_UNAVAILABLE','视频连接设置不可用。',409);
  try {videoSettings.assertBinding(binding);} catch (error) {
   if(isVideoBindingHistoryUnavailable(error))throw new AppError('VIDEO_SETTINGS_UNAVAILABLE','原任务绑定的视频连接历史不可用。',409);
   throw error;
  }
  return configuredProvider(binding,videoSettings);
 };
 const resolveGenerationProvider=(job:JobRecord):Provider|undefined=>{
  const binding=readVideoBinding(job.snapshot);
  if(!binding)return providers.get(job.providerId);
  if(binding.providerId!==job.providerId||binding.model.modelId!==job.model)throw new AppError('VIDEO_BINDING_INVALID','任务身份与连接绑定不一致。');
  return boundProvider(binding);
 };
 const resolveGenerationResultProvider=(job:JobRecord,signal?:AbortSignal):GenerationResultProvider|undefined=>{
  const knownId=job.providerJobId;
  const selected=readVideoBinding(job.snapshot);
  const acquireResultCredential=videoSettings?.acquireResultCredential;
  if(!knownId||!selected||!videoSettings?.replacementForResult||!acquireResultCredential)return resolveGenerationProvider(job);
  const binding=selected;
  if(binding.providerId!==job.providerId||binding.model.modelId!==job.model)throw new AppError('VIDEO_BINDING_INVALID','任务身份与连接绑定不一致。');
  let replacement:ReturnType<NonNullable<VideoGenerationSettings['replacementForResult']>>;
  try {replacement=videoSettings.replacementForResult(binding);}
  catch(error){
   if(isVideoBindingHistoryUnavailable(error))throw new AppError('VIDEO_SETTINGS_UNAVAILABLE','原任务绑定的视频连接历史不可用。',409);
   throw error;
  }
  if(replacement)currentGenerationClaim(db,job);
  const readSignal=ownerSignal&&signal?AbortSignal.any([ownerSignal,signal]):ownerSignal??signal;
  // A separate provider keeps cached observations in the replacement account.
  // Its outward surface admits only the persisted task ID and read operations.
  const provider=replacement&&createConfiguredVideoProvider({
   root,binding,acquireCredential:()=>acquireResultCredential.call(videoSettings,binding,replacement,readSignal),
   ...(videoFetch?{fetchImpl:videoFetch}:{}),
  });
  const previousRejection=job.originalResultCredentialRejected;
  const originalIdentity={credentialRef:binding.credentialRef,connectionRevision:binding.configurationRevision};
  const matchesOriginal=previousRejection&&previousRejection!==true&&
   previousRejection.credentialRef===originalIdentity.credentialRef&&previousRejection.connectionRevision===originalIdentity.connectionRevision;
  let originalRejection:VideoResultCredentialState['originalResultCredentialRejected']=previousRejection&&!matchesOriginal?null:undefined;
  // Only a rejection of this exact original credential can skip it, and only
  // when an eligible replacement actually exists. A resumed original lookup
  // must go to the provider even inside the cache interval of the denied GET.
  let usingReplacement=Boolean(provider&&matchesOriginal),refreshOriginal=Boolean(previousRejection);
  let recovery:VideoResultCredentialRecovery|undefined;
  const rejected=(error:unknown):boolean=>{
   const status=property(error,'httpStatus');
   return (status===401||status===403)&&property(error,'code')===`PROVIDER_HTTP_${status}`;
  };
  const taskMissing=(error:unknown):boolean=>property(error,'code')==='PROVIDER_TASK_NOT_FOUND';
  const originalUnavailable=()=>new AppError('VIDEO_CREDENTIAL_UNAVAILABLE','原密钥没有权限查询这个任务。请在原连接保存原账户的密钥。',409);
  async function observe<T>(id:string,read:(source:GenerationResultProvider)=>Promise<T>):Promise<T>{
   if(id!==knownId)throw new AppError('TASK_ID_CONFLICT','已知供应商任务 ID 不可替换',409);
   if(!usingReplacement){
    try{
     const original=boundProvider(binding);
     if(refreshOriginal){original.invalidateTaskObservation(id);refreshOriginal=false;}
     const value=await read(original);
     if(previousRejection||originalRejection)originalRejection=null;
     return value;
    }
    catch(error){
     if(taskMissing(error)){
      if(previousRejection||originalRejection)originalRejection=null;
      throw retainProviderHttpFailure(error,new AppError('VIDEO_TASK_NOT_FOUND','服务商找不到这个任务。',404));
     }
     const denied=rejected(error);
     if(denied)originalRejection=originalIdentity;
     const cause=videoCredentialDiagnostic(error)?.cause;
     if(!denied&&
        cause!=='VIDEO_SETTINGS_CORRUPT'&&cause!=='VIDEO_SETTINGS_NOT_CONFIGURED'&&
        cause!=='VIDEO_CREDENTIAL_INVALID'&&cause!=='VIDEO_CREDENTIAL_UNAVAILABLE')throw error;
     if(!provider)throw denied?retainProviderHttpFailure(error,originalUnavailable()):error;
    }
   }
   if(!provider)throw originalUnavailable();
   try{
    checkpoint(readSignal);
    const value=await read(provider);
    usingReplacement=true;
    return value;
   }
   catch(error){
    if(rejected(error))throw retainProviderHttpFailure(error,new AppError('VIDEO_REPLACEMENT_NOT_AUTHORIZED','新密钥也没有权限查询这个任务。',409));
    if(taskMissing(error))
     throw retainProviderHttpFailure(error,new AppError('VIDEO_TASK_NOT_FOUND_WITH_REPLACEMENT','新密钥查不到原任务。请使用原账户密钥，或到原服务商获取结果。',409));
    throw error;
   }
  }
  return {
   capabilities:configuredProvider(binding,videoSettings).capabilities,
   poll:(id,context)=>observe(id,source=>source.poll(id,context)),
   async download(id,destination,context){
    const result=await observe(id,source=>source.download(id,destination,context));
    if(usingReplacement&&replacement)recovery={connectionRevision:replacement.connectionRevision,recoveredAt:now()};
    return result;
   },
   resultCredentialState:()=>({
    ...(originalRejection!==undefined?{originalResultCredentialRejected:originalRejection}:{}),
    ...(recovery?{resultCredentialRecovery:recovery}:{}),
   }),
  };
 };
 const bindingRole=(bindings: unknown,index: number): unknown=>Array.isArray(bindings)?property(bindings[index],'role'):undefined;
 const hasLastFrameRole=(value: unknown): boolean=>Array.isArray(value)&&value.some(reference=>property(reference,'role')==='last_frame');
 const validateProvider=(source: GenerationSource,providerId: string,requestedModel: string|undefined,parameters: ServiceRow|undefined,projectId: string,frozen=false,subjectGraph: GenerationSubjectGraph|null=null,aspect?: {input:GenerationSubmitInput;ratio:GenerationAspectRatio})=>{
  const binding=readVideoBinding(source);
  const requireSupportedAspect=(model:string,ratios:unknown)=>{
   if(!aspect)return;
   const supportedAspectRatios=[...new Set(arrayValue(ratios).filter((ratio):ratio is GenerationAspectRatio=>generationAspectRatioSchema.options.some(value=>value===ratio)))];
   if(supportedAspectRatios.includes(aspect.ratio))return;
   const {input,ratio}=aspect,project=input.aspectSource?.kind==='project';
   throw new AppError(project?'PROJECT_ASPECT_UNSUPPORTED':'GENERATION_ASPECT_UNSUPPORTED',
    project?'所选模型不支持项目画幅，请明确选择支持的画幅后再确认':'所选模型不支持本次生成画幅，请明确选择支持的画幅后再确认',400,
    {requestId:input.requestId,shotId:input.shotId,projectId,providerId,model,supportedAspectRatios,...(project?{projectAspectRatio:ratio}:{aspectRatio:ratio})});
  };
  if(source.videoInput!==undefined&&!binding)throw new AppError('UNSUPPORTED_INPUT_ROLE',providerId==='ark'?'Seedance 图片输入需要明确的 Seedance 2.5 连接。':'Wan 图片输入需要明确的 Wan 3.0 连接。');
  if(binding){
   if(binding.providerId!==providerId||requestedModel!==undefined&&requestedModel!==binding.model.modelId)throw new AppError('VIDEO_BINDING_INVALID','请求模型与所选连接不一致。');
   const p=boundProvider(binding),c=videoBindingCapabilities(binding,{asOf:currentProfileDate()});
   if(!c.configured)throw new AppError('VIDEO_SETTINGS_INCOMPLETE','请先配置此连接的输出域名。',409);
   requireSupportedAspect(binding.model.modelId,c.modelCapabilities[0]?.aspectRatios);
   const prepared=prepareConfiguredVideoInputs({source:{...source,parameters},binding,projectId,readAsset:id=>subjectGraph?subjectGraph.asset(id):readGenerationAsset(db,id,projectId),frozen,asOf:currentProfileDate()});
   const executionConnectionName=frozen?source.executionConnectionName:videoSettings?.list().find(view=>view.configuration.id===binding.connectionId)?.configuration.name;
   return {p,model:binding.model.modelId,assets:prepared.assets,referenceAssetIds:prepared.assets.map(asset=>asset.id),capabilities:c,inputFields:{...prepared.fields,...(typeof executionConnectionName==='string'?{executionConnectionName}:{})}};
  }
  const p=providers.get(providerId);if(!p)throw new AppError('PROVIDER_NOT_FOUND','供应商不存在');
  const c=capabilitiesFor(p),models=Array.isArray(property(c,'models'))?property(c,'models') as unknown[]:[],first=models[0],
   model=requestedModel||(typeof first==='string'?first:stringValue(property(first,'id')));
  if(!model)throw new AppError('UNSUPPORTED_PARAMETERS','供应商没有可用模型');
  const profiled=profilePolicy||usesInputProfiles(p);
  if(hasSubjectGeneration(source)&&!profiled)throw new AppError('INPUT_PROFILE_UNAVAILABLE','主体参考需要服务器已注册的精确输入规范',400);
  const selection=generationReferenceSelection(source,{frozen});
  const assets=selection.ids.map((id,index)=>{
   const asset=subjectGraph?subjectGraph.asset(id):profiled?readGenerationAsset(db,id,projectId):validateImageConsumption(db,required('assets',id) as unknown as {id: string; provenance?: unknown},projectId);
   const role=frozen?bindingRole(source.referenceBindings,index):selection.references?.[index]?.role;
   return (selection.ids.length===2||role==='subject_reference')&&role&&!Object.hasOwn(asset,'role')?{...asset,role}:asset;
  });
  if(hasSubjectGeneration(source)&&!['ark','mock'].includes(providerId))throw new AppError('UNSUPPORTED_INPUT_ROLE','此供应商尚未实现主体参考视频输入',400,{providerId,model});
  const hasLastFrame=(frozen?hasLastFrameRole(source.referenceBindings):hasLastFrameRole(selection.references))||source.lastFrameAssetId!=null;
  if(hasLastFrame&&!['ark','mock'].includes(providerId))throw new AppError('UNSUPPORTED_INPUT_ROLE','此供应商尚未实现首尾帧输入；不会忽略尾帧',400,{providerId,model});
  // Environment adapters still enforce their independently configured credentials.
  if(!p.capabilities.enabled||!p.capabilities.configured)throw new AppError('PROVIDER_DISABLED','所选生成服务不可用，请先配置并启用生成服务。',403,{providerId,status:property(c,'status'),configuration:property(c,'configuration')});
  if(property(source.capabilities,'region')&&property(c,'region')!==property(source.capabilities,'region'))throw new AppError('PROVIDER_REGION_CHANGED','供应商账户区域已更改，请恢复此任务原有区域后继续',409);
  const {inputProfiles: _ignoredProfiles,...legacyCapabilities}=c;
  if(aspect){
   const advertisedModel=findModelCapabilities(legacyCapabilities,model);
   if(!advertisedModel)throw new AppError('UNSUPPORTED_MODEL','此供应商不支持所选模型',400,{providerId,model});
   const exactModel=profiled?findModelCapabilities(c,model):advertisedModel;
   const supported=exactModel&&arrayValue(exactModel.aspectRatios).filter(ratio=>ratio!=='adaptive'&&arrayValue(advertisedModel.aspectRatios).includes(ratio));
   requireSupportedAspect(model,supported);
  }
  const subjectMode=hasSubjectGeneration(source);
  const prepare=(sourceValue: GenerationSource,capabilities: ServiceRow)=>prepareGenerationInputs({source:sourceValue,projectId,providerId,model,capabilities,readAsset:(id: string)=>subjectGraph?subjectGraph.asset(id):readGenerationAsset(db,id,projectId),asOf:property(c,'profileEvaluationDate'),frozen});
  let prepared: ReturnType<typeof prepareGenerationInputs>|null=subjectMode?prepare({...source,parameters},c as unknown as ServiceRow):null;
  const snapshot={...source,model,referenceAssetIds:selection.ids,referenceAssets:frozen?source.referenceAssets:assets,parameters,...(subjectMode&&prepared?{providerId,...prepared.fields}:{})};
  const issue=getGenerationIssue(snapshot,legacyCapabilities);if(issue)throw new AppError(issue.code,issue.message,400,{providerId,model});
  if(p.validate){try{p.validate(snapshot);}catch(error){throw new AppError(stringValue(property(error,'code'))||'UNSUPPORTED_PARAMETERS',stringValue(property(error,'message'))||'此供应商不支持所选参数',400,{providerId,model});}}
  prepared??=profiled?prepare({...source,parameters},c as unknown as ServiceRow):null;
  return {p,model,assets:prepared?.assets||assets,referenceAssetIds:selection.ids,capabilities:c,inputFields:prepared?.fields};
 };
 function replaySubjectJob(job: JobRecord,input: GenerationSubmitInput,retryOfJobId: string|null=null): JobRecord {
  if(job.requestId!==input.requestId||job.requestHash!==hash(input)||job.shotId!==input.shotId||job.providerId!==input.providerId||input.model!==undefined&&job.model!==input.model||job.retryOfJobId!==retryOfJobId||
   property(job.snapshot,'shotRevision')!==input.expectedRevision||property(property(job.snapshot,'subjectReference'),'subjectVersionId')!==input.subjectVersionId)throw new AppError('INVALID_REFERENCE_MANIFEST','任务身份与原始主体参考请求不一致',409);
  validateSubjectGenerationOwnership(db,job);
  return job;
 }
 // Use only while checking a new request before any job or receipt writes.
 // Preserve structured errors without modifying a shared settings error object.
 const rejectGenerationAdmission=(error: unknown): never=>{
  if(!(error instanceof Error))throw error;
  const code=property(error,'code'),status=property(error,'status'),details=property(error,'details');
  if(typeof code!=='string'||typeof status!=='number'||details!==undefined&&!isRecord(details)||property(details,'mutationOutcome')!==undefined)throw error;
  throw new AppError(code,error.message,status,{...details,mutationOutcome:'not_applied'});
 };
 const checkGenerationAdmission=<T>(check: ()=>T): T=>{
  try{return check();}catch(error){return rejectGenerationAdmission(error);}
 };
 const resolveGenerationAspect=(input: GenerationSubmitInput,shot: ShotRecord): GenerationAspectRatio|undefined=>{
  const source=input.aspectSource;
  if(!source)return;
  if(source.kind==='explicit')return source.aspectRatio;
  if(source.kind==='shot'){
   const ratio=generationFixedAspectRatioSchema.safeParse(shot.aspectRatio);
   if(!ratio.success)throw new AppError('UNSUPPORTED_PARAMETERS','镜头画幅无效');
   return ratio.data;
  }
  const {timeline}=readTimelineFormatOwner(db,{projectId:shot.projectId});
  const projectAspectRatio=timelineOutputRatio(timeline??DEFAULT_TIMELINE_OUTPUT_PRESET);
  if(!projectAspectRatio)throw new AppError('TIMELINE_STATE_UNAVAILABLE','无法确认项目画幅',409);
  const timelineRevision=timeline?.revision??0;
  if(source.expectedTimelineRevision!==timelineRevision||source.aspectRatio!==projectAspectRatio)
   throw new AppError('PROJECT_ASPECT_CHANGED','项目画幅已改变，请重新确认生成',409,{requestId:input.requestId,shotId:shot.id,projectId:shot.projectId,projectAspectRatio,timelineRevision});
  return projectAspectRatio;
 };
 const prepareJobDraft=(input: GenerationSubmitInput,retrySnapshot: JobRecord|null=null)=>checkGenerationAdmission(()=>{
  const shot=required('shots',input.shotId) as ShotRecord;
  if(!isRecord(shot))throw new AppError('NOT_FOUND','找不到记录',404);
  const archiveAware=hasCanvasArchives(db);
  if(archiveAware){assertGenerationShotOwnership(db,shot);assertCanvasTargetActive(db,'shots',shot.id);}
  const format5Project=isProjectStore(store)&&isFormat5Project(store);
  // Format 5 generation inputs come from the board reference lines; a client
  // supplied explicit manifest would bypass the unified sequence transaction.
  if(format5Project&&!retrySnapshot&&(input.videoInput!==undefined||input.subjectVersionId!==undefined))
   throw new AppError('UNSUPPORTED_OPERATION','格式 5 的生成输入由画板引用线决定，请使用统一序列入口。',409,{use:'sequence.preview/commit'});
  if(!retrySnapshot)check(shot,input.expectedRevision);
  if(!archiveAware&&(profilePolicy||usesInputProfiles(providers.get(input.providerId))||input.subjectVersionId!==undefined||input.connectionId))assertGenerationShotOwnership(db,shot);
  assertMockAllowed(input.providerId);
  let source: GenerationSource=retrySnapshot||shot as unknown as GenerationSource,subjectGraph: GenerationSubjectGraph|null=null;
  if(!retrySnapshot&&input.videoInput!==undefined)source={...source,videoInput:input.videoInput};
  let subjectMode=input.subjectVersionId!==undefined||hasSubjectGeneration(source);
  let referenceConnections: unknown;
  if(subjectMode){
   subjectGraph=createOwnedMediaGraphReader(db,shot.projectId) as unknown as GenerationSubjectGraph;
   if(retrySnapshot){
    const retrySource=retrySnapshot as unknown as GenerationSource;
    const issue=getSubjectGenerationSnapshotIssue(retrySource,{projectId:shot.projectId,requireProfilePin:true});if(issue)throw new AppError(issue.code,issue.message,400);
    subjectGraph.validateSubjectReference(property(retrySource,'subjectReference'));
    if(input.subjectVersionId!==property(property(retrySource,'subjectReference'),'subjectVersionId'))throw new AppError('INVALID_REFERENCE_MANIFEST','重试必须保留原始主体版本',409);
    referenceConnections=property(retrySource,'referenceConnections');
   }else{
    assertSubjectGenerationSelection(db,shot);
    if(isSubjectVersionHidden(db,input.subjectVersionId as string))throw new AppError('SUBJECT_VERSION_HIDDEN','这个版本属于已撤销的补角度批次，已隐藏',409);
    const subjectReference=subjectGraph.subjectReference(input.subjectVersionId as string),version=subjectReference.subjectVersion;
    referenceConnections=[];
    source={...shot,subjectReference,referenceAssetIds:[version.assetId],referenceConnections,referenceBindings:[{role:'subject_reference',assetId:version.assetId,sha256:version.sha256}]};
   }
  }else referenceConnections=source.videoInput!==undefined?(retrySnapshot?property(retrySnapshot,'referenceConnections'):[]):format5Project?(retrySnapshot?property(retrySnapshot,'referenceConnections')??[]:[]):(retrySnapshot?property(retrySnapshot,'referenceConnections'):undefined)??(!retrySnapshot?references.snapshot(shot as never):[]);
  const executionBinding=retrySnapshot?readVideoBinding(retrySnapshot):input.connectionId?videoSettings?.select(input.connectionId,input.configurationRevision!,input.modelEntryId!):null;
  if(input.connectionId&&!executionBinding)throw new AppError('VIDEO_SETTINGS_UNAVAILABLE','所选视频连接不可用。',409);
  if(executionBinding)source={...source,executionBinding};
  // RI-a: a new format-5 generation reads the live board reference lines and
  // freezes the actual request; a retry keeps the original snapshot untouched.
  let format5Input: ReturnType<typeof format5GenerationSource>|null=null;
  let format5Dialogue: ReturnType<typeof planFormat5DialogueGeneration>|null=null;
  if(format5Project&&!retrySnapshot&&!executionBinding&&input.providerId==='mock'){
   // The built-in Mock adapter has no video connection. Use the same reviewed
   // profile for the board plan/freeze so the client projection and the job
   // snapshot cannot disagree (WT-3-04); subject slots use the real materialized
   // subject reference so the Mock adapter can verify the frozen version.
   const legacyService=format5MockLegacyService();
   const plan=planFormat5GenerationInputs(store,shot.id,{legacyService});
   const subjectEntry=plan.entries.find(entry=>entry.status==='used'&&entry.role==='subject_reference');
   if(subjectEntry){
    if(!subjectEntry.subjectVersionId)throw new AppError('INVALID_REFERENCE_MANIFEST','主体生成缺少冻结版本',400);
    subjectGraph=createOwnedMediaGraphReader(db,shot.projectId) as unknown as GenerationSubjectGraph;
    const subjectReference=subjectGraph.subjectReference(subjectEntry.subjectVersionId),version=subjectReference.subjectVersion;
    source={...shot,subjectReference,referenceAssetIds:[version.assetId],lastFrameAssetId:null,
      referenceConnections:[],referenceBindings:[{role:'subject_reference',assetId:version.assetId,sha256:version.sha256}]};
    subjectMode=true;
   }else{
    const legacySource=format5LegacyGenerationSource(plan,legacyService);
    source={...shot,referenceAssetIds:[...legacySource.referenceAssetIds],
      lastFrameAssetId:legacySource.lastFrameAssetId,referenceConnections:[]};
    format5Input=legacySource;
   }
   referenceConnections=[];
   if(subjectEntry)format5Input=format5LegacyGenerationSource(plan,legacyService);
  }
  if(format5Project&&!retrySnapshot&&executionBinding){
   const plan=planFormat5GenerationInputs(store,shot.id,{binding:executionBinding});
   format5Input=format5GenerationSource(plan,executionBinding);
   source={...source,referenceAssetIds:[...format5Input.referenceAssetIds],lastFrameAssetId:format5Input.lastFrameAssetId,
    ...(format5Input.videoInput?{videoInput:format5Input.videoInput}:{})};
   referenceConnections=[];
  }
  const ratio=retrySnapshot?undefined:resolveGenerationAspect(input,shot);
  if(ratio&&ratio!=='adaptive')source={...source,aspectRatio:ratio};
  let parameters:unknown=(retrySnapshot?property(retrySnapshot,'parameters'):undefined)||{...(isRecord(shot.parameters)?shot.parameters:{}),...input.parameters};
  const wanCapability=executionBinding?.providerId==='wan'?getWan30Capability(executionBinding.model.modelId,executionBinding.region,executionBinding.model.templateId):undefined;
  // Missing historical parameters must not borrow the current shot's preferences during retry validation.
  if(wanCapability&&executionBinding)parameters=retrySnapshot?property(retrySnapshot,'parameters'):resolveWanGenerationParameters(executionBinding.model,wanCapability.defaults,{aspectRatio:source.aspectRatio,parameters});
  const takesRequestAspect=executionBinding&&(isWan30Binding(executionBinding)||isSeedance25Binding(executionBinding));
  if(ratio&&takesRequestAspect){
   if(input.parameters?.aspectRatio!==undefined&&input.parameters.aspectRatio!==ratio)
    throw new AppError('UNSUPPORTED_PARAMETERS','本次生成参数的画幅与已选择的来源不一致');
   parameters={...recordValue(parameters),aspectRatio:ratio};
  }
  // DL-b: the shot's dialogue lines join the exact outgoing prompt. A service
  // without a reviewed speaking capability sends no dialogue; a prompt that
  // would exceed the model limit rejects the whole generation (no truncation).
  if(format5Project&&!retrySnapshot&&executionBinding){
   // The explicit "生成声音" switch wins; without it the shot's dialogue already
   // opened it in the shared UI default, and the same default is applied here so
   // Mio-initiated generations agree with the checkbox.
   const requestedGenerateAudio=executionBinding.model.audio==='optional'&&isRecord(parameters)&&typeof parameters.generateAudio==='boolean'
    ?parameters.generateAudio:undefined;
   format5Dialogue=planFormat5DialogueGeneration(store,shot.id,{binding:executionBinding,
    basePrompt:typeof shot.prompt==='string'?shot.prompt:'',
    ...(requestedGenerateAudio!==undefined?{generateAudio:requestedGenerateAudio}:{})});
   assertFormat5DialogueSubmittable(format5Dialogue);
   if(format5Dialogue.status==='used'&&format5Dialogue.lines.length>0)
    source={...source,prompt:format5Dialogue.prompt};
   if(format5Dialogue.audioRequest)parameters={...recordValue(parameters),...format5Dialogue.audioRequest};
  }
  const {model,assets,referenceAssetIds,capabilities,inputFields}=validateProvider({...source,referenceConnections},input.providerId,input.model,isRecord(parameters)?parameters:undefined,shot.projectId,Boolean(retrySnapshot),subjectGraph,ratio?{input,ratio}:undefined);
  return {shot,subjectMode,source,referenceConnections,model,assets,referenceAssetIds,capabilities,inputFields,parameters,format5Input,format5Dialogue};
 });
 const createGenerationJobInside=(input: GenerationSubmitInput,retrySnapshot: JobRecord|null=null,retryOfJobId: string|null=null,referenceBasis: ReadonlyMap<string,string>|null=null,outputLocale?: OutputLocale): JobRecord=>{
  assertApplicationMutationAllowed();assertMutationAllowed?.();
  const requestHash=hash(input),prior=dedupe('generation',input.requestId,requestHash,'jobs');
  if(prior){const priorJob=prior as JobRecord;return input.subjectVersionId!==undefined||hasSubjectGeneration(priorJob.snapshot)?replaySubjectJob(priorJob,input,retryOfJobId):priorJob;}
  if(referenceBasis)checkGenerationAdmission(()=>{
   for(const [id,raw] of referenceBasis)if(JSON.stringify(required('assets',id))!==raw)throw new AppError('REFERENCE_CHANGED','确认后的素材引用已改变，请重新确认',409);
  });
  assertSubjectGenerationRequestVacant(db,input);
  const {shot,subjectMode,source,referenceConnections,model,assets,referenceAssetIds,capabilities,inputFields,parameters,format5Input,format5Dialogue}=prepareJobDraft(input,retrySnapshot);
  const format5InputSnapshot=format5Input?{format5ReferenceInputs:format5Input.freeze,
   ...(format5Input.freeze.mode==='references'?{referenceAssetIds:[...format5Input.referenceAssetIds],lastFrameAssetId:null}
    :format5Input.freeze.actual.lastFrameAssetId===null?{lastFrameAssetId:null}:{})}:{};
  // The frozen dialogue prompt is the raw text the adapter sends; a retry keeps
  // this snapshot untouched and never re-composes after the shot changed.
  const format5DialogueSnapshot=format5Dialogue?{format5Dialogue:freezeFormat5Dialogue(format5Dialogue),
   ...(format5Dialogue.status==='used'&&format5Dialogue.lines.length>0?{prompt:format5Dialogue.prompt}:{})}:{};
  const format5Snapshot={...format5InputSnapshot,...format5DialogueSnapshot};
  const snapshot: ServiceRow=retrySnapshot??{shotId:shot.id,shotRevision:shot.revision,title:shot.title,prompt:shot.prompt,referenceAssetIds:[...referenceAssetIds],...(shot.lastFrameAssetId!=null?{lastFrameAssetId:shot.lastFrameAssetId}:{}),referenceAssets:(assets as GenerationAsset[]).map(a=>({id:a.id,...(kernelProjectId?{projectId:a.projectId,reference:a.reference,referenceRevision:a.referenceRevision}:{relativePath:a.relativePath}),mimeType:a.mimeType,sha256:a.sha256,width:a.width,height:a.height,...(Object.hasOwn(a,'role')?{role:a.role}:{}),...(inputFields?{sizeBytes:a.sizeBytes}:{})})),referenceConnections,aspectRatio:source.aspectRatio,duration:shot.duration,providerId:input.providerId,model,parameters,capabilities,...(inputFields||{}),...(subjectMode?{subjectReference:property(source,'subjectReference')}:{}),...format5Snapshot};
  const job: JobRecord={id:randomUUID(),projectId:shot.projectId,shotId:shot.id,requestId:input.requestId,requestHash,providerId:input.providerId,model,revision:1,status:'queued',phase:'waiting',progress:0,snapshot,providerJobId:null,submissionCount:0,error:null,createdAt:now(),updatedAt:now(),versionId:null,cancelScope:null,retryOfJobId};
  put('jobs',job);idem('generation',input.requestId,requestHash,job.id);event(job,{status:'queued'});bindAgentTaskJobInside(db,'job',job.id);
  recordOutputLocale(db,job.id,requestHash,outputLocale);
  // Board-derived format-5 subject inputs are frozen from the binding, not an
  // explicit `subjectVersionId`; only the explicit-subject request path owns a
  // subject replay identity.
  if(subjectMode&&input.subjectVersionId!==undefined)replaySubjectJob(job,input,retryOfJobId);
  return job;
 };
 const createJob=(input: GenerationSubmitInput,retrySnapshot: JobRecord|null=null,retryOfJobId: string|null=null,referenceBasis: ReadonlyMap<string,string>|null=null,outputLocale?: OutputLocale): JobRecord=>tx(()=>createGenerationJobInside(input,retrySnapshot,retryOfJobId,referenceBasis,outputLocale));
 const exportAdmission=createTimelineExportAdmissionServices(store,{...exportOptions,signal:ownerSignal,hash,reverseProxy,opticalProxy});
 // The UI sequence service intentionally has no generation-submit port: the
  // timeline placement only adds the placeholder and opens the panel; the panel's
  // Generate button goes through the reviewed board generation path. Mio's
  // approved action supplies the submit port at its own commit call.
  const sequenceEdit=createFormat5SequenceEditService(store, {clipboardOwner: applicationPorts.outsidePaths});
  const sequenceActionInput=(input: ServiceRow): {projectId:string;action:ServiceRow}=>{
    if(!isProjectStore(store)||!isFormat5Project(store))throw new AppError('UNKNOWN_OPERATION','未知操作',404);
    const projectId=stringValue(input.projectId);
    if(projectId!==store.projectId)throw new AppError('PROJECT_ID_MISMATCH','项目地址与请求不一致。',409);
    const {projectId:_address,...action}=input;
    return {projectId,action};
  };
  const sequenceMediaOptions=({signal}: ServiceHandlerContext)=>({signal:signal??undefined,
    beforeEffect:()=>{assertApplicationMutationAllowed();assertMutationAllowed?.();}});
  const previewSequenceAction=(operation: keyof typeof mioSequenceEditSchemas)=>async(input: ServiceRow, context: ServiceHandlerContext={})=>{
    const {projectId,action}=sequenceActionInput(input);
    const parsed=mioSequenceEditSchemas[operation].safeParse(action);
    if(!parsed.success)throw new AppError('VALIDATION_ERROR','序列动作参数无效，请按 schema 使用列出的动作和目标字段。',400);
    const plan=previewMioSequenceAction(store as ProjectStore,projectId,randomUUID(),parsed.data as MioSequenceAction,{origin:'user'});
    const fence=await assertSequenceSpeedMedia(store as ProjectStore,plan.envelope,sequenceMediaOptions(context),plan.planDigest);
    fence?.();
    return {projectId,envelope:plan.envelope,planDigest:plan.planDigest,summary:plan.summary};
  };
  const assertExternalSequenceOrigin=(envelope: unknown):void=>{
    if(property(envelope,'origin')!=='mio')return;
    if(property(envelope,'speedIntent')){
      throw new AppError('SEQUENCE_EDIT_CONTRACT_INVALID','外部变速编辑必须从用户动作提交。',409);
    }
    if(property(property(property(envelope,'formatIntent'),'operation'),'kind')==='timeline-fps'){
      throw new AppError('SEQUENCE_EDIT_CONTRACT_INVALID','外部帧率编辑必须从用户动作提交。',409);
    }
  };
 const sequenceInspection=createSequenceInspectionService(store);
 const timeline=createTimelineServices(store as unknown as Parameters<typeof createTimelineServices>[0],{required,check,hash,now,exportAdmission,reverseProxy,opticalProxy,beforeEffect:()=>{assertApplicationMutationAllowed();assertMutationAllowed?.();}} as Parameters<typeof createTimelineServices>[1]);
 const assertOrdinaryObservation=():void=>{assertProjectStore(store);assertTaskEffectOrigin();};
 const preflight=createTimelinePreflightServices(store,{signal:ownerSignal,beforeEffect:assertTaskEffectOrigin,reverseProxy,opticalProxy});
 const samplePeak=createExportSamplePeakServices(store,{signal:ownerSignal,runtime:{
  assertOrdinaryWorkspace:assertOrdinaryObservation,
  ownsLock:()=>ownsStoreLock(store),isTimelineRenderRecord:(value: unknown, input: Readonly<Record<string, unknown>>) => isTimelineRenderRecordFor(db,value,input),
  readOwnedAsset:(projectId: string,assetId: string)=>readOwnedTimelineAsset(db,projectId,assetId),
  validateSource:validateManagedSource,hash:verifiedManagedHash,
  decode:createExportSamplePeakDecoder({run,runStreaming,withProbePermit,checkMediaEffect}),
  terminate:(signal?: AbortSignal)=>terminateMediaProcesses({signal}),waitForClose:(signal?: AbortSignal)=>waitForMediaProcesses({signal}),boundedShutdown,
 }});
 const loudness=createExportLoudnessServices(store,{signal:ownerSignal,runtime:{
  assertOrdinaryWorkspace:assertOrdinaryObservation,
  ownsLock:()=>ownsStoreLock(store),isTimelineRenderRecord:(value: unknown, input: Readonly<Record<string, unknown>>) => isTimelineRenderRecordFor(db,value,input),
  readOwnedAsset:(projectId: string,assetId: string)=>readOwnedTimelineAsset(db,projectId,assetId),
  validateSource:validateManagedSource,hash:verifiedManagedHash,
  decode:createExportLoudnessDecoder({run,runStreaming,withProbePermit,checkMediaEffect}),
  terminate:(signal?: AbortSignal)=>terminateMediaProcesses({signal}),waitForClose:(signal?: AbortSignal)=>waitForMediaProcesses({signal}),boundedShutdown,
 }});
 const readSavedTimeline=(projectId: string)=>{
  // Format 5 stores native rows; the preflight reader is a Format-3/4 aggregate.
  if(isProjectStore(store)&&isFormat5Project(store)){
   const projection=readFormat5AudioProjection(store);
   if(!projection)return null;
   return {timeline:projection.legacy,assets:[...projection.assets.values()]};
  }
  const outer=db.isTransaction;if(!outer)db.exec('BEGIN DEFERRED');
  try{const {timeline:value}=readTimelinePreflightSnapshot(store,projectId,undefined);if(!value)return null;
   const assets=readTimelineSourceGraph(db,projectId,value);validateTimeline(value,assets,{structureOnly:true});
   return {timeline:value,assets:[...assets.values()]};
  }finally{if(!outer&&db.isTransaction)db.exec('COMMIT');}
 };
 const clipLoudness=createTimelineClipLoudnessServices(store,{signal:ownerSignal,runtime:{
  assertOrdinaryWorkspace:assertOrdinaryObservation,ownsLock:()=>ownsStoreLock(store),
  readSavedTimeline,
  validateSource:validateManagedSource,hash:verifiedManagedHash,
  decode:createTimelineClipLoudnessDecoder({run,runStreaming,withProbePermit,checkMediaEffect}),
  terminate:(signal?: AbortSignal)=>terminateMediaProcesses({signal}),waitForClose:(signal?: AbortSignal)=>waitForMediaProcesses({signal}),boundedShutdown,
 }});
 const mixLoudness=createTimelineMixLoudnessServices(store,{signal:ownerSignal,runtime:{
  assertOrdinaryWorkspace:assertOrdinaryObservation,ownsLock:()=>ownsStoreLock(store),
  readSavedTimeline,
  validateSource:validateManagedSource,hash:verifiedManagedHash,
  decode:createTimelineMixLoudnessDecoder({run,runStreaming,withProbePermit,checkMediaEffect}),
  terminate:(signal?: AbortSignal)=>terminateMediaProcesses({signal}),waitForClose:(signal?: AbortSignal)=>waitForMediaProcesses({signal}),boundedShutdown,
 }});
 const assertLoudnessApplyAvailable=(): void=>{checkpoint(ownerSignal);if(!ownsStoreLock(store))throw new AppError('EDIT_TASK_OWNER_REQUIRED','只有持有工作区锁的后端可以应用增益',403);};
 const loudnessApply=createTimelineLoudnessApplyServices({
  measurement:mixLoudness as unknown as Parameters<typeof createTimelineLoudnessApplyServices>[0]['measurement'],transactions:timeline.createLoudnessApplyTransactions(assertLoudnessApplyAvailable),assertAvailable:assertLoudnessApplyAvailable,
 });
 const speedAudioPreview=isProjectStore(store)&&timelineStorageFormat(db,timelineStorageSchema(db))===FORMAT6_PROJECT_SCHEMA_VERSION;
 const readSavedAudioTimeline=(projectId: string, previewSpeed=false)=>{
  // Audio readers must not use the render projection: a format-5 placeholder
  // has no source, but it must not make every other clip unreadable.
  if(isProjectStore(store)&&isFormat5Project(store)){
   const projection=readFormat5AudioProjection(store,{previewSpeed});
   return projection?{timeline:projection.legacy,assets:[...projection.assets.values()]}:null;
  }
  const outer=db.isTransaction;if(!outer)db.exec('BEGIN DEFERRED');
  try{const timeline=readTimelinePreflightSnapshot(store,projectId,undefined).timeline;if(!timeline)return null;
   const assets=readTimelineSourceGraph(db,projectId,timeline);validateTimeline(timeline,assets,{structureOnly:true});
   return {timeline,assets:[...assets.values()]};
  }finally{if(!outer&&db.isTransaction)db.exec('COMMIT');}
 };
 const audioPreviewV1=createTimelineAudioPreviewServices(store,{signal:ownerSignal,runtime:{
  assertOrdinaryWorkspace:assertOrdinaryObservation,ownsLock:()=>ownsStoreLock(store),
  readSavedTimeline:(projectId: string)=>readSavedAudioTimeline(projectId,speedAudioPreview),
  validateSource:validateManagedSource,hash:verifiedManagedHash,speedPreview:speedAudioPreview,reverseProxy,
  decode:createTimelineAudioPreviewDecoder({run,runStreaming,withProbePermit,checkMediaEffect}),
  terminate:(signal?: AbortSignal)=>terminateMediaProcesses({signal}),waitForClose:(signal?: AbortSignal)=>waitForMediaProcesses({signal}),boundedShutdown,
 }});
 const continuousAudio=createTimelineAudioContinuousServices(store,{signal:ownerSignal,runtime:{
  assertOrdinaryWorkspace:assertOrdinaryObservation,ownsLock:()=>ownsStoreLock(store),
  readSavedTimeline:(projectId: string)=>readSavedAudioTimeline(projectId,speedAudioPreview),
  ...(isFormat5Project(store) ? {readSnapshotStamp:createProjectAudioSnapshotStamp(db,
    speedAudioPreview ? FORMAT6_PROJECT_SCHEMA_VERSION : FORMAT5_PROJECT_SCHEMA_VERSION)} : {}),
  validateSource:validateManagedSource,hash:verifiedManagedHash,speedPreview:speedAudioPreview,reverseProxy,
  decoder:createTimelineAudioContinuousDecoder({run,runStreamingWithBackpressure,withProbePermit,checkMediaEffect}),boundedShutdown,
 }});
 const audioPreview=createTimelineAudioPreviewCoordinator(audioPreviewV1 as unknown as Parameters<typeof createTimelineAudioPreviewCoordinator>[0],continuousAudio as unknown as Parameters<typeof createTimelineAudioPreviewCoordinator>[1],AppError);
 const imageColourSource=createTimelineImageSourceServices(store,{signal:ownerSignal,runtime:{validateSource:validateManagedSource,runStreaming,waitForMediaProcesses,
  assertOrdinaryWorkspace:assertOrdinaryObservation,ownsLock:()=>ownsStoreLock(store),
  readOwnedAsset:(projectId: string,assetId: string)=>readOwnedTimelineAsset(db,projectId,assetId),
 }});
 const colourSource=createTimelineColourSourceServices(store,{signal:ownerSignal,runtime:{
  assertOrdinaryWorkspace:assertOrdinaryObservation,ownsLock:()=>ownsStoreLock(store),
  readOwnedAsset:(projectId: string,assetId: string)=>readOwnedTimelineAsset(db,projectId,assetId),
  validateSource:validateManagedSource,hash:verifiedManagedHash,
  probe:createTimelineColourSourceProbe({run,withProbePermit,checkMediaEffect}),
  terminate:(signal?: AbortSignal)=>terminateMediaProcesses({signal}),waitForClose:(signal?: AbortSignal)=>waitForMediaProcesses({signal}),boundedShutdown,
 }});
 const references=createReferenceServices(store as never,{required,check,hash,now} as Parameters<typeof createReferenceServices>[1]);
 const inspection=createInspectionServices(store);
 const localMutations=createLocalMutationServices(store,{check,canonical,now,references,
  format5:isProjectStore(store)&&isFormat5Project(store)});
 const sourceRanges=createSourceRangeServices(store,{canonical});
 const assetAnnotations=createAssetAnnotationServices(store,{mutate:createMutationReplay(store,{canonical}),error:(...args)=>new AppError(...args as [string,string,number?,unknown?])});
 const assetDispositions=createAssetDispositionServices(store,{canonical});
 const subjects=createSubjectServices(store,{canonical,now});
 const waveforms=createWaveformServices(store,{signal:ownerSignal});
 const images=createImageServices(store,{...imageOptions,mockAllowed,deferRecovery:deferBackgroundRecovery||imageOptions?.deferRecovery,signal:ownerSignal});
 const generationAvailability=Object.freeze({mockAllowed,image:images.available,imageSelectionRequired:images.selectionRequired,video:videoAvailable});
 const frames=createFrameServices(store,{...frameOptions,deferRecovery:deferBackgroundRecovery||frameOptions?.deferRecovery,signal:ownerSignal} as Parameters<typeof createFrameServices>[1]);
 const scenes=createSceneServices(store,{...sceneOptions,deferRecovery:deferBackgroundRecovery||sceneOptions?.deferRecovery,signal:ownerSignal});
 // Registered after images: finished variant images become subject versions in
 // the image service's publishing transaction.
 const subjectVariants=createSubjectVariantServices(store,{deferRecovery:deferBackgroundRecovery,mockAllowed});
 const activateBackground=():void=>{images.activateBackground();frames.activateBackground();scenes.activateBackground();subjectVariants.activateBackground();recoverEditorExports();processing?.activate();backgroundTasks.refresh();};
 const previs=createPrevisServices(store,{now});
 // Read disclosure verifies only retained subject ownership/provenance. It
 // never evaluates current provider lifecycle, quota, enabled state or POST policy.
 function subjectDisclosure(table: string,value: ServiceRow,projectId?: string,exportId?: string): ServiceRow {
  if(table==='exports')assertFloatTimelineExportRead(db,value,{...(exportId===undefined?{}:{rowIdentity:{id:exportId,...(projectId===undefined?{}:{projectId})}}),isTimelineRenderRecord:(value: unknown, input: Readonly<Record<string, unknown>>) => isTimelineRenderRecordFor(db,value,input),readOwnedAsset:(owner: string,id: string)=>readOwnedTimelineAsset(db,owner,id)});
  if(table==='jobs'&&hasSubjectGeneration(value.snapshot)){
   if(projectId!==undefined&&value.projectId!==projectId)throw new AppError('INVALID_GENERATION_OWNERSHIP','任务的项目归属已改变',409);
   validateSubjectGenerationOwnership(db,value as unknown as GenerationJob);
  }else if(table==='versions'){
   if(projectId!==undefined&&value.projectId!==projectId)throw new AppError('INVALID_GENERATION_OWNERSHIP','版本的项目归属已改变',409);
   const subjectVersion=hasSubjectGeneration(value.snapshot);
   const job=value.jobId?(subjectVersion?readGenerationLinkedJob(db,value.jobId as string):readGenerationLinkedJobForDisclosure(db,value.jobId as string,value.projectId as string,value)):null;
   if(subjectVersion||hasSubjectGeneration(job?.snapshot)){
    if(!job||canonical(value.snapshot)!==canonical(job.snapshot))throw new AppError('INVALID_REFERENCE_MANIFEST','版本与任务的主体参考快照不一致',409);
    const graph=validateSubjectGenerationOwnership(db,job as unknown as GenerationJob);
    graph.version(value.id as string,value.shotId as string,value.assetId as string);
   }
  }
  return value;
 }
 // Retain the source row identity when disclosing exports; a decoded body
 // must not borrow another export's valid request receipt. No write/normalization.
 const discloseExport=(row:ServiceRow,id:string,projectId?:string):ServiceRow=>
  discloseEditorExportTask(row,{id,projectId})??subjectDisclosure('exports',row,projectId,id);
 const exportValues=(projectId: string): ServiceRow[]=>db.prepare('SELECT id,projectId,data FROM exports WHERE projectId=?').all(projectId)
  .map(row=>discloseExport(JSON.parse(String(row.data)) as ServiceRow,String(row.id),String(row.projectId)));
 const handlers: ServiceHandlers={
 ...configurationHandlers,
 ...(createExportControlServices(store,{signal:ownerSignal}).handlers),
 ...(createTaskDispositionServices(store,{ownsLock:()=>ownsStoreLock(store),isReadOnly:()=>false,signal:ownerSignal}).handlers),
  ...luts.handlers,
  ...lookPacks.handlers,
  ...frames.handlers,
  ...scenes.handlers,
  ...images.handlers,
  ...preflight.handlers,
  ...samplePeak.handlers,
  ...loudness.handlers,
  ...mixLoudness.handlers,
  ...clipLoudness.handlers,
  ...loudnessApply.handlers,
  ...audioPreview.handlers,
  ...colourSource.handlers,
  ...imageColourSource.handlers,
  ...exportAdmission.handlers,
  ...waveforms.handlers,
  ...sourceRanges.handlers,
  ...assetDispositions.handlers,
  ...assetAnnotations.handlers,
  ...subjects.handlers,
  ...subjectVariants.handlers,
  ...previs.handlers,
  ...inspection.handlers,
  ...timeline.handlers,
  ...sequenceInspection.handlers,
  'clip.audio.export':(input: ServiceRow)=>startClipAudioExport(store,input),
  'export.fcpxml.preview':(input:never,context?:ServiceHandlerContext)=>fcpExport.preview(input,context?.signal??undefined),
  'export.fcpxml.start':fcpExport.start,
  'export.fcpxml.get':fcpExport.get,
  'export.fcpxml.cancel':fcpExport.cancel,
  'export.premiere.preview':(input:never,context?:ServiceHandlerContext)=>premiereExport.preview(input,context?.signal??undefined),
  'export.premiere.start':premiereExport.start,
  'export.premiere.get':premiereExport.get,
  'export.premiere.cancel':premiereExport.cancel,
  'clip.audio.export.get':(input: ServiceRow)=>getClipAudioExport(store,input),
  'sequence.preview':(input: ServiceRow,context: ServiceHandlerContext={})=>{
    assertExternalSequenceOrigin(input);
    return sequenceEdit.previewForProperties((input.speedIntent?{...input,origin:'user'}:input) as never,
      sequenceMediaOptions(context));
  },
  'sequence.action.edit':previewSequenceAction('sequence.tool.edit'),
  'sequence.board.edit':previewSequenceAction('sequence.tool.board'),
  'sequence.reference.edit':previewSequenceAction('sequence.tool.reference'),
  'sequence.subject.edit':previewSequenceAction('sequence.tool.subject'),
  'sequence.previs.edit':previewSequenceAction('sequence.tool.previs'),
  'sequence.timeline.edit':previewSequenceAction('sequence.tool.timeline'),
  'sequence.clip.edit':previewSequenceAction('sequence.tool.clip'),
  'sequence.action.commit':async(input: ServiceRow,context: ServiceHandlerContext={})=>{
    if(!isProjectStore(store)||!isFormat5Project(store))throw new AppError('UNKNOWN_OPERATION','未知操作',404);
    const projectId=stringValue(input.projectId);
    if(projectId!==store.projectId)throw new AppError('PROJECT_ID_MISMATCH','项目地址与请求不一致。',409);
    const envelope=input.envelope as {projectId?:unknown};
    if(!envelope||envelope.projectId!==store.projectId)throw new AppError('PROJECT_ID_MISMATCH','项目地址与序列动作不一致。',409);
    assertExternalSequenceOrigin(envelope);
    const plan={envelope:input.envelope,planDigest:stringValue(input.expectedPlanDigest),summary:{action:'commit',affected:[],counts:{nodes:0,edges:0,clips:0,other:0},warnings:0}} as MioSequencePlan;
    const fence=await assertSequenceSpeedMedia(store,plan.envelope,sequenceMediaOptions(context),plan.planDigest);
    fence?.();
    const receipt=commitMioSequenceAction(store,plan,{generationSubmit:(generationInput:unknown)=>createGenerationJobInside(generationInput as GenerationSubmitInput)});
    const message=receipt.status==='not_applied'&&receipt.code?sequenceEditFailureMessage(receipt.code,receipt.failure?.reason):undefined;
    return message?{...receipt,message}:receipt;
  },
  'sequence.commit':async(input: ServiceRow,context: ServiceHandlerContext={})=>{
    assertExternalSequenceOrigin(input.envelope);
    if(isProjectStore(store)&&input.projectId===store.projectId){
      const fence=await assertSequenceSpeedMedia(store,input.envelope as Parameters<typeof assertSequenceSpeedMedia>[1],
        sequenceMediaOptions(context),stringValue(input.expectedPlanDigest));
      fence?.();
    }
    return sequenceEdit.commit(input as never);
  },
  'sequence.board.get':(input: ServiceRow)=>sequenceEdit.board(input as never),
  'sequence.generation-inputs.get':(input: ServiceRow)=>{
   if(!isProjectStore(store)||!isFormat5Project(store))throw new AppError('UNKNOWN_OPERATION','未知操作',404);
   const projectId=stringValue(input.projectId);
   if(projectId!==store.projectId)throw new AppError('PROJECT_ID_MISMATCH','项目地址与请求不一致。',409);
   const shotId=stringValue(input.shotId) as string;
   required('shots',shotId);
   const connectionId=stringValue(input.connectionId);
   const configurationRevision=typeof input.configurationRevision==='number'?input.configurationRevision:undefined;
   const modelEntryId=stringValue(input.modelEntryId);
   if(connectionId===undefined&&configurationRevision===undefined&&modelEntryId===undefined)
     return readFormat5GenerationInputView(store,shotId);
   // The built-in Mock provider has no configured video connection; the client
   // still needs the same live projection/footer as any selected service.
   if(connectionId===FORMAT5_MOCK_INPUT_CONNECTION_ID&&configurationRevision===FORMAT5_MOCK_INPUT_CONFIGURATION_REVISION
     &&modelEntryId===FORMAT5_MOCK_INPUT_MODEL_ENTRY_ID){
    // Mock has no configured video connection; resolve its roles and limits
    // from the exact reviewed profile the job freeze also uses.
    const legacyService=format5MockLegacyService();
    const generateAudio=typeof input.generateAudio==='boolean'?input.generateAudio:undefined;
    return readFormat5GenerationInputView(store,shotId,{legacyService,...(generateAudio!==undefined?{generateAudio}:{})});
   }
   if(!connectionId||configurationRevision===undefined||!modelEntryId)
     throw new AppError('VALIDATION_ERROR','生成服务选择不完整。',400);
   const binding=videoSettings?.select(connectionId,configurationRevision,modelEntryId);
   if(!binding)throw new AppError('VIDEO_SETTINGS_UNAVAILABLE','所选视频连接不可用。',409);
   const generateAudio=typeof input.generateAudio==='boolean'?input.generateAudio:undefined;
   return readFormat5GenerationInputView(store,shotId,{binding,
    ...(generateAudio!==undefined?{generateAudio}:{})});
  },
  ...references.handlers,
  ...localMutations.handlers,
  ...projectHome.handlers,
  'agent.authorization.list':(input: ServiceRow)=>{if(!agentAuthorizations)throw new AgentAuthorizationError('AGENT_AUTHORIZATION_UNAVAILABLE');return agentAuthorizations.list(input);},
  'agent.authorization.grant':(input: ServiceRow)=>{if(!agentAuthorizations)throw new AgentAuthorizationError('AGENT_AUTHORIZATION_UNAVAILABLE');return agentAuthorizations.grant(input);},
  'agent.authorization.revoke':(input: ServiceRow)=>{if(!agentAuthorizations)throw new AgentAuthorizationError('AGENT_AUTHORIZATION_UNAVAILABLE');return agentAuthorizations.revoke(input);},
  'project.create':(input: ServiceRow)=>tx(()=>{if(kernelProjectId&&get('projects',kernelProjectId))throw new AppError('PROJECT_FILE_SINGLE_PROJECT','一个项目文件只能保存一个项目',409);const project=put('projects',{id:kernelProjectId??randomUUID(),name:input.name,description:input.description||'',revision:1,createdAt:now(),updatedAt:now()});if(input.timelinePresetId!==undefined)timeline.initializeProjectFormat(project.id,stringValue(input.timelinePresetId) as never);return project;}),
  'project.list':()=>list('projects').map(currentProjectRecord).sort((a,b)=>stringValue(property(b,'updatedAt'))?.localeCompare(stringValue(property(a,'updatedAt'))||'')||0),
  'project.get':(input: ServiceRow)=>tx(()=>{
   const projectId=stringValue(input.projectId) as string,project=currentProjectRecord(required('projects',projectId));
   const currentTimeline=timeline.read(projectId),timelineHistory=timeline.history(projectId);
   const contents=['assets','shots','nodes','edges','jobs','versions','exports'].map(t=>{
    if(t==='exports')return [t,exportValues(projectId).sort((a,b)=>String(a.createdAt??'').localeCompare(String(b.createdAt??'')))];
    const values=t==='shots'||t==='nodes'||t==='edges'?liveCanvas(t,projectId):list(t,projectId);
    const disclosed=values.map(value=>{
     const row=value as ServiceRow;
     return subjectDisclosure(t,t==='assets'?projectAssetFrameRateView(db,row):row,projectId);
    });
    return [t,disclosed.sort(t==='shots'?(a: ServiceRow,b: ServiceRow)=>(Number(a.orderIndex)||0)-(Number(b.orderIndex)||0):(a: ServiceRow,b: ServiceRow)=>String(a.createdAt??'').localeCompare(String(b.createdAt??'')))];
   });
   const values=Object.fromEntries(contents);
   let canvasEditBase: CanvasEditBase|undefined;
   if (hasCanvasArchives(db)) {
    const ledger=new Map(db.prepare(`SELECT kind,targetId,revision FROM project.agent_task_target_revisions_v2
      WHERE projectId=? AND kind IN ('shot','node','edge')`).all(projectId).map(entry=>[`${entry.kind}:${entry.targetId}`,entry.revision]));
    const kinds={shots:'shot',nodes:'node',edges:'edge'} as const;
    const targets=Object.entries(kinds).flatMap(([table,kind])=>(values[table] as ServiceRow[]).map(row=>{
     const id=String(row.id),revision=ledger.get(`${kind}:${id}`);
     if(typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<1)
      throw new AppError('CANVAS_EDIT_CONFLICT','画布对象的修订无法验证。',409,{id});
     return {kind,id,revision} satisfies CanvasTargetExpectation;
    }));
    canvasEditBase={...readProjectContentStamp(db),targets};
   }
   return {project,timelineFrameTransaction:usesTimelineFrameTransaction(db),timeline:currentTimeline,timelineHistory,...values,...(canvasEditBase?{canvasEditBase}:{})};
  }),
  'asset.import':createManagedAssetImportHandler(inputStore,{required,now,signal:ownerSignal,outsidePaths:application.outsidePaths,beforeEffect:()=>{assertApplicationMutationAllowed();assertMutationAllowed?.();}}) as ServiceHandler,
  'asset.list':(input: ServiceRow)=>{
   const projectId=stringValue(input.projectId) as string;
   required('projects',projectId);
   return list('assets',projectId).map(asset=>projectAssetFrameRateView(db,asset as ServiceRow));
  },
  'edge.create':(input: ServiceRow)=>tx(()=>{
   if(isProjectStore(store))assertLegacyCanvasWriteAllowed(store,'edge');
   const projectId=stringValue(input.projectId) as string;
   required('projects',projectId);
   for(const id of [input.source,input.target]){
    const targetId=String(id),shot=get('shots',targetId),table=shot?'shots':'nodes';
    const target=(shot||get(table,targetId)) as ServiceRow|null;
    if(!target||target.projectId!==projectId)throw new AppError('INVALID_EDGE','只能连接同项目的节点');
    assertCanvasTargetActive(db,table,targetId);
   }
   if(input.source===input.target)throw new AppError('INVALID_EDGE','不能连接到自身');
   const existing=liveCanvas('edges',projectId).find(edge=>property(edge,'kind')!=='reference'&&property(edge,'source')===input.source&&property(edge,'target')===input.target) as ServiceRow|undefined;
   return existing||put('edges',{id:randomUUID(),...input,kind:'decorative'});
  }),
  'edge.delete':(input: ServiceRow)=>tx(()=>{
   if(isProjectStore(store))assertLegacyCanvasWriteAllowed(store,'edge');
   const edgeId=stringValue(input.edgeId) as string,edge=required('edges',edgeId);
   if(isCanvasEdgeHidden(db,edge))throw new AppError('CANVAS_TARGET_ARCHIVED','画布对象已删除，请先恢复。',409,{id:edgeId});
   if(edge.kind==='reference')throw new AppError('REFERENCE_CONNECTED','首帧参考连线会影响生成输入；请使用 reference.detach 按镜头版本断开',409,{edgeId});
   if(hasRetainedCanvasDependency(db,kernelProjectId??String(edge.projectId),[{kind:'edge',id:edgeId}]))
    throw new AppError('CANVAS_HISTORY_DEPENDENCY','画布历史仍引用这条连线，请通过画布删除。',409,{edgeId});
   db.prepare('DELETE FROM edges WHERE id=?').run(edgeId);return {deleted:true};
  }),
  'provider.list':()=>{const asOf=currentProfileDate();return availableProviders().map(provider=>capabilitiesFor(provider,asOf));},
  'video.connection.list':videoConnections,
  'generation.submit':async(input: GenerationSubmitInput,{outputLocale}: ServiceHandlerContext={})=>{
   if(!kernelProjectId)return createJob(input,null,null,null,outputLocale);
   // Exact replay needs no fresh filesystem admission and never creates a
   // second provider job after an acknowledgement was lost.
   const requestHash=hash(input),prior=dedupe('generation',input.requestId,requestHash,'jobs');if(prior)return input.subjectVersionId!==undefined||hasSubjectGeneration(prior.snapshot)?replaySubjectJob(prior as JobRecord,input):prior;
   // Preserve existing pure metadata/ownership/profile error precedence before
   // observing disk state. The same rules are rechecked inside the short tx.
   const draft=prepareJobDraft(input),shot=draft.shot,ids=(draft.assets as GenerationAsset[]).map(asset=>asset.id);
   for(const audio of arrayValue(property(draft.inputFields,'referenceAudios'))){const id=stringValue(property(audio,'id'));if(id)ids.push(id);}
   const references=registeredProjectAssetReferences(root);if(!references)throw new TypeError('Reference admission requires the exact project owner');
   const basis=new Map<string,string>(),confirmed=[];
   try{
    for(const id of ids){
     const asset=required('assets',id);if(asset.projectId!==shot.projectId||typeof asset.sha256!=='string'||!/^[a-f0-9]{64}$/u.test(asset.sha256))throw new AppError('REFERENCE_CHANGED','参考素材缺少已登记的完整哈希',409);
     const state=await references.inspect(id,{signal:ownerSignal});checkpoint(ownerSignal);
     if(state.status!=='online'||!state.readable){const code=state.status==='missing'?'MEDIA_MISSING':!state.readable?'MEDIA_OUTSIDE_NOT_CONFIRMED':'MEDIA_CHANGED';throw mediaUnavailableError(code,id,code==='MEDIA_OUTSIDE_NOT_CONFIRMED'?null:state.status==='missing'?'not-found':'content');}
     await references.resolve(id,{signal:ownerSignal,expectedReferenceRevision:Number(asset.referenceRevision)});checkpoint(ownerSignal);
     basis.set(id,JSON.stringify(asset));confirmed.push({assetId:id,referenceRevision:asset.referenceRevision,sha256:asset.sha256});
    }
    if(input.referenceRevisions&&canonical(input.referenceRevisions)!==canonical(confirmed))throw new AppError('REFERENCE_CHANGED','确认中的素材引用修订已改变，请重新确认',409);
   }catch(error){
    // An overlapping invocation could have committed the same request while
    // filesystem checks were awaiting. Keep its outcome uncertain here.
    let accepted: ServiceRow|null;
    try{accepted=dedupe('generation',input.requestId,requestHash,'jobs');}catch{throw error;}
    if(accepted)throw error;
    rejectGenerationAdmission(error);
   }
   return createJob(input,null,null,basis,outputLocale);
  },
  'job.get':(input: ServiceRow)=>subjectDisclosure('jobs',required('jobs',stringValue(input.jobId) as string)),
  'job.list':(input: ServiceRow)=>{required('projects',stringValue(input.projectId) as string);return list('jobs',stringValue(input.projectId)).map(value=>subjectDisclosure('jobs',value as ServiceRow,stringValue(input.projectId)));},
  'job.retry':(input: ServiceRow,{outputLocale}: ServiceHandlerContext={})=>{
   const old=required('jobs',stringValue(input.jobId) as string) as JobRecord,subjectMode=hasSubjectGeneration(old.snapshot);
   if(subjectMode)validateSubjectGenerationOwnership(db,old);
   const subjectReference=property(old.snapshot,'subjectReference');
   const binding=readVideoBinding(old.snapshot);
   const newInput: GenerationSubmitInput={shotId:old.shotId,expectedRevision:Number(property(old.snapshot,'shotRevision')),requestId:stringValue(input.requestId) as string,providerId:old.providerId,model:old.model,parameters:recordValue(property(old.snapshot,'parameters'))??undefined,retryOfJobId:old.id,...(binding?{connectionId:binding.connectionId,configurationRevision:binding.configurationRevision,modelEntryId:binding.model.id}:{}),...(old.snapshot.videoInput!==undefined?{videoInput:old.snapshot.videoInput}:{}),...(subjectMode?{subjectVersionId:stringValue(property(subjectReference,'subjectVersionId'))}:{})};
   const prior=dedupe('generation',newInput.requestId,hash(newInput),'jobs');if(prior){const priorJob=prior as JobRecord;return subjectMode||hasSubjectGeneration(priorJob.snapshot)?replaySubjectJob(priorJob,newInput,old.id):priorJob;}
   if(old.status!=='failed')throw new AppError('UNSAFE_RETRY','只有明确失败的任务可重新提交；未知提交结果须先对账',409);
   const activeChild=list('jobs',old.projectId).find(child=>property(child,'retryOfJobId')===old.id&&['queued','submitting','running','downloading','submission_unknown'].includes(String(property(child,'status'))));
   if(activeChild)throw new AppError('RETRY_ALREADY_ACTIVE','该失败任务已有重试正在处理，请查询已有任务',409,{jobId:property(activeChild,'id')});
   if(newInput.requestId===old.requestId)throw new AppError('NEW_REQUEST_REQUIRED','重试必须使用新的请求 ID',409);
   if(profilePolicy||usesInputProfiles(providers.get(old.providerId)))assertGenerationJobOwnership(db,old);
   return createJob(newInput,old.snapshot as unknown as JobRecord,old.id,null,outputLocale);
  },
  'job.cancel':(input: ServiceRow)=>{
   const j=required('jobs',stringValue(input.jobId) as string) as JobRecord;
   if(hasSubjectGeneration(j.snapshot))currentGenerationClaim(db,j);
   if(['succeeded','failed','cancelled'].includes(j.status))return subjectDisclosure('jobs',j);
   if(j.status==='queued'&&j.phase==='connection_required'&&j.providerJobId==null&&j.submissionCount===0){
    const cancelled=saveGenerationGuarded(j,{status:'cancelled',phase:'cancelled_before_dispatch',cancelScope:null,error:null,nextPollAt:0});
    if(!cancelled)throw new AppError('GENERATION_STATE_CHANGED','任务状态已更改，请刷新后再试',409);
    return subjectDisclosure('jobs',cancelled);
   }
   return subjectDisclosure('jobs',saveJob(j,{status:'cancelled',phase:'local_wait_stopped',cancelScope:'local_only',error:{code:'LOCAL_WAIT_STOPPED',message:'已停止本地等待；供应商任务未确认取消，可能仍会完成或计费',retryable:true}}));
  },
  'job.reconcile':async (input: ServiceRow,{signal:callSignal=ownerSignal}: ServiceHandlerContext={})=>{
   checkpoint(callSignal);
   const j=required('jobs',stringValue(input.jobId) as string) as JobRecord,subjectMode=hasSubjectGeneration(j.snapshot),
    context={jobId:j.id,requestId:j.requestId,providerRegion:property(j.snapshot,'capabilities')&&property(property(j.snapshot,'capabilities'),'region'),providerAcceptedAt:stringValue(j.providerAcceptedAt),signal:callSignal};
   const claim=()=>{if(subjectMode)currentGenerationClaim(db,j);};claim();
   // Paid task observation is not gated by current source availability or a new
   // provider profile. Identity is rechecked after awaits; disclosure is checked
   // only after safe progress is saved, and cannot authorize another submission.
   const disclose=(value: ServiceRow)=>subjectDisclosure('jobs',value);
   if((j.status==='running'||j.status==='downloading')&&j.providerJobId&&
      (j.phase==='connection_required'||j.phase==='connection_retrying')){
    if(input.providerJobId&&input.providerJobId!==j.providerJobId)throw new AppError('TASK_ID_CONFLICT','已知供应商任务 ID 不可替换',409);
    if(j.nextPollAt===0||j.phase==='connection_retrying'&&typeof j.nextPollAt==='number'&&j.nextPollAt<=Date.now())return disclose(j);
    const scheduled=saveGenerationGuarded(j,{nextPollAt:0});
    if(!scheduled)throw new AppError('GENERATION_STATE_CHANGED','任务状态已更改，请刷新后再试',409);
    return disclose(scheduled);
   }
   if(['succeeded','failed','queued','submitting'].includes(j.status)||
      (j.status==='cancelled'&&j.phase==='cancelled_before_dispatch'&&j.providerJobId==null&&j.submissionCount===0)){
    if(input.providerJobId)throw new AppError('INVALID_RECONCILIATION_STATE','当前任务状态不允许绑定供应商任务',409);
    return disclose(j);
   }
   if(input.providerJobId&&j.providerJobId&&input.providerJobId!==j.providerJobId)throw new AppError('TASK_ID_CONFLICT','已知供应商任务 ID 不可替换',409);
   if(input.providerJobId){
    const requested=String(input.providerJobId);
    const owner=list('jobs').find(other=>property(other,'id')!==j.id&&property(other,'providerId')===j.providerId&&property(other,'providerJobId')===requested&&sameVideoExecutionDomain(property(other,'snapshot'),j.snapshot));if(owner)throw new AppError('TASK_ID_CONFLICT','供应商任务已属于另一个本地任务，不能替换其参数快照',409);
    if(j.providerId==='mock'){const own=await awaitProvider(()=>{const mock=providers.get('mock');if(!mock)throw new AppError('PROVIDER_NOT_FOUND','供应商不存在');return mock.reconcile(j.requestId,context);},callSignal);checkpoint(callSignal);claim();if(!isRecord(own)||own.providerJobId!==requested)throw new AppError('TASK_ID_CONFLICT','模拟任务 ID 与此提交请求不匹配',409);}
   }
   const knownId=j.providerJobId;
   const original=knownId?undefined:resolveGenerationProvider(j);
   const p:GenerationResultProvider|undefined=knownId?resolveGenerationResultProvider(j,callSignal??undefined):original;
   if(!p)throw new AppError('PROVIDER_NOT_FOUND','供应商不存在');
   const snapshotCapabilities=property(j.snapshot,'capabilities');
   if(property(snapshotCapabilities,'region')&&p.capabilities.region!==property(snapshotCapabilities,'region'))throw new AppError('PROVIDER_REGION_CHANGED','供应商账户区域已更改，请恢复此任务原有区域后继续',409);
   const id=knownId||stringValue(input.providerJobId);
   let found=id?{providerJobId:id}:null;
   if(!found&&original){
    const result=await awaitProvider(()=>original.reconcile(j.requestId,context),callSignal);
    if(isRecord(result)&&typeof result.providerJobId==='string')found={providerJobId:result.providerJobId};
   }
   checkpoint(callSignal);claim();
   if(!found)return disclose(saveJob(j,{status:'submission_unknown',phase:'reconciliation_required',error:{code:'SUBMISSION_UNKNOWN',message:'无法确认是否已被受理；不会自动重新提交。请在供应商后台核实已有任务 ID',retryable:true}}));
   try {await awaitProvider(()=>p.poll(found.providerJobId,context),callSignal);}
   catch(error){
    checkpoint(callSignal);claim();
    const credentialState=p.resultCredentialState?.();
    if(credentialState?.originalResultCredentialRejected!==undefined)saveGenerationGuarded(j,credentialState);
    throw error;
   }
   checkpoint(callSignal);claim();
   const competing=list('jobs').find(other=>property(other,'id')!==j.id&&property(other,'providerId')===j.providerId&&property(other,'providerJobId')===found.providerJobId&&sameVideoExecutionDomain(property(other,'snapshot'),j.snapshot));if(competing)throw new AppError('TASK_ID_CONFLICT','供应商任务已由另一个本地任务占用',409);
   return disclose(saveJob(j,{...p.resultCredentialState?.(),status:'running',phase:'polling',providerJobId:found.providerJobId,error:null,cancelScope:null}));
  },
  'version.list':(input: ServiceRow)=>{const s=required('shots',stringValue(input.shotId) as string);return list('versions',stringValue(s.projectId)).filter(v=>property(v,'shotId')===s.id).map(value=>subjectDisclosure('versions',value as ServiceRow,stringValue(s.projectId))).sort((a,b)=>(Number(a.number)||0)-(Number(b.number)||0));},
  'export.create':(input: ServiceRow,{outputLocale}: ServiceHandlerContext={})=>tx(()=>{const h=hash(input),prior=dedupe('export',stringValue(input.requestId) as string,h,'exports');if(prior)return prior;required('projects',stringValue(input.projectId) as string);const shots=liveCanvas('shots',stringValue(input.projectId) as string).sort((a: unknown,b: unknown)=>(Number(property(a,'orderIndex'))||0)-(Number(property(b,'orderIndex'))||0));if(!shots.length||shots.some((s: unknown)=>!property(s,'selectedVersionId')))throw new AppError('MISSING_SELECTION','请为每个镜头选择已生成的视频版本');const versions=shots.map((s: unknown): ServiceRow=>{const shot=s as ServiceRow;const version=required('versions',String(property(shot,'selectedVersionId')));return version;});const e={id:randomUUID(),projectId:stringValue(input.projectId),requestId:stringValue(input.requestId),status:'queued',outputGeometry:freezeStoryboardOutputGeometry(db,stringValue(input.projectId) as string),orderedVersionIds:versions.map(v=>v.id),snapshot:versions.map(v=>({versionId:v.id,assetId:v.assetId,sha256:v.sha256,shotId:v.shotId})),assetId:null,url:null,error:null,createdAt:now(),updatedAt:now()};put('exports',e);bindAgentTaskJobInside(db,'export',e.id);idem('export',stringValue(input.requestId) as string,h,String(e.id));recordOutputLocale(db,e.id,h,outputLocale);return e;}),
  'export.get':(input: ServiceRow)=>discloseExport(required('exports',String(input.exportId)),String(input.exportId)),
 } as unknown as ServiceHandlers;
 // Public handlers are the same invocation boundary as RPC. Raw internal
 // mutation closures remain protected at their shared transaction precondition.
 if(isProjectStore(store)){
  // Internal services and Mio retain record-only rename with the exact project
  // receipt. Physical folder/file rename and application HTTP admission belong
  // to the host's exclusive lifecycle; the registry refreshes this saved name.
  handlers['project.rename']=(input:never)=>mutateProjectRecord(store,'project.rename',input);
 }
 const domainHandlers: ServiceHandlers={...handlers};
 const removeJobStopper=setAgentTaskJobStopper(db,'job',(runId,stepId)=>{
  for(const row of db.prepare(`SELECT j.id,j.projectId FROM jobs j JOIN ${mioTable(db,'origins')} o ON o.kind='job' AND o.jobId=j.id AND o.projectId=j.projectId WHERE o.runId=? AND (? IS NULL OR o.stepId=?) AND json_valid(j.data) AND json_extract(j.data,'$.status')='queued'`).all(runId,stepId??null,stepId??null))withAgentTaskJobOrigin(db,'job',String(row.id),()=>domainHandlers['job.cancel']!({jobId:String(row.id)} as never));
 });
 const removeExportStopper=setAgentTaskJobStopper(db,'export',(runId,stepId)=>{
  for(const row of db.prepare(`SELECT e.id,e.projectId FROM exports e JOIN ${mioTable(db,'origins')} o ON o.kind='export' AND o.jobId=e.id AND o.projectId=e.projectId WHERE o.runId=? AND (? IS NULL OR o.stepId=?) AND json_valid(e.data) AND json_extract(e.data,'$.status')='queued'`).all(runId,stepId??null,stepId??null))withAgentTaskJobOrigin(db,'export',String(row.id),()=>domainHandlers['export.cancel']!({projectId:String(row.projectId),exportId:String(row.id)} as never));
 });

 async function call(op: string,input: unknown,context: ServiceHandlerContext={}): Promise<unknown> {
  if(op==='project.notes.set')throw new AppError('UNKNOWN_OPERATION','未知操作',404);
  // FR-0: one-time gate for every legacy writer that would bypass the unified
  // format-5 transaction. Reads and format 3/4 projects are untouched.
  if(isProjectStore(store))assertFormat5LegacyWriteAllowed(store,op);
  if(op==='lut.look.inspect')assertLookPackInspectInput(input);
  const {signal:callSignal}=context;
  const signal: AbortSignal|undefined=ownerSignal&&callSignal&&ownerSignal!==callSignal?AbortSignal.any([ownerSignal,callSignal]):(ownerSignal||callSignal)??undefined;
  checkpoint(signal);
  const operation: Promise<unknown>=(async()=>{
   if (isTimelineProcessingOperation(op)) {
    if (!processing) throw new AppError('UNKNOWN_OPERATION', '未知操作', 404);
    const parsed = timelineProcessingSchemas[op].safeParse(input);
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', '变速任务参数无效。', 400);
    const approved = typeof context.beforeEffect === 'function' ? context.beforeEffect as () => void : undefined;
    const result = await ({
     'timeline.preview.media': (value: {projectId: string; clipId: string}) => {
      if (!processing.enabled() || !isProjectStore(store)) throw new AppError('SPEED_PROCESSING_UNAVAILABLE', '当前项目的变速预览不可用。', 409);
      approved?.();
      return readTimelinePreviewMedia(store, value, processing.preview);
     },
     'timeline.processing.list': processing.list,
     'timeline.processing.inspect': processing.inspect,
     'timeline.processing.wait': (value: never) => processing.wait(value, signal),
     'timeline.processing.retry': (value: never) => processing.retry(value, approved),
     'timeline.processing.cancel': (value: never) => processing.cancel(value, approved),
     'timeline.processing.cache.get': processing.cacheGet,
     'timeline.processing.cache.clear': (value: never) => processing.cacheClear(value, approved),
    } as const)[op](parsed.data as never);
    checkpoint(signal);
    return timelineProcessingResponseSchemas[op].parse(result);
   }
   if (isSequenceEditingOperation(op)) {
    if (!sequenceEditing) throw new AppError('UNKNOWN_OPERATION', '未知操作', 404);
    const authorize = (): void => { checkpoint(signal); assertApplicationMutationAllowed(); assertMutationAllowed?.(); };
    return sequenceEditing.call(op, input, isSequenceEditingWrite(op) ? authorize : undefined);
   }
   if (isCanvasEditingOperation(op)) {
    if (!canvasEditing) throw new AppError('UNKNOWN_OPERATION', '未知操作', 404);
    const authorize = (): void => { checkpoint(signal); assertApplicationMutationAllowed(); assertMutationAllowed?.(); };
    return canvasEditing.call(op, input, isCanvasEditingWrite(op) ? authorize : op === 'canvas.copy.snapshot' ? assertApplicationMutationAllowed : undefined);
   }
   if(isAssetMediaOperation(op)){
    const effect=assetMediaEffects[op];if(effect.databaseWrite||effect.fileWrite||effect.localProcess){assertApplicationMutationAllowed();assertMutationAllowed?.();}
    return createAssetMediaServices(store,{outsidePaths:applicationPorts.outsidePaths,signal,...(effect.databaseWrite||effect.fileWrite||effect.localProcess?{beforeEffect:()=>{assertApplicationMutationAllowed();assertMutationAllowed?.();}}:{})}).call(op,input);
   }
   if(isPrevisPublicationOperation(op)){
    if(!isProjectStore(store))throw new AppError('NOT_FOUND','找不到项目',404);
    const parsed=previsPublicationSchemas[op].safeParse(input);if(!parsed.success)throw new AppError('VALIDATION_ERROR','预演发布参数无效');
    const effect=previsPublicationEffects[op];
    const beforeEffect=():void=>{checkpoint(signal);if(effect.databaseWrite||effect.fileWrite){assertApplicationMutationAllowed();assertMutationAllowed?.();}};
    beforeEffect();const publication=createPrevisPublicationServices(store,{now,signal,beforeEffect});
    return publicValue(await publication.handlers[op](parsed.data));
   }
   if(Object.hasOwn(inspection.handlers,op))return inspection.handlers[op](input as never);
   const schemaResult=isS1PublicOperation(op)?s1PublicOperationSchemas[op].safeParse(input):null;if(schemaResult&&!schemaResult.success)throw new AppError('VALIDATION_ERROR','操作参数无效');const parsed=schemaResult?.success?schemaResult.data:parse(op as OperationName,input);const effect=operationEffect(op);if(op!=='workspace.settings.set'&&(effect.databaseWrite||effect.fileWrite||effect.localProcess)){assertApplicationMutationAllowed();assertMutationAllowed?.();}const result=await domainHandlers[op](parsed as never,{signal,...(context.outputLocale?{outputLocale:context.outputLocale}:{})});checkpoint(signal);
   return publicValue(result);
  })();
  active.add(operation);
  try{return await operation;}catch(error){if(property(error,'terminationUnconfirmed'))shutdownFailure=error;throw error;}finally{active.delete(operation);}
 }
 // Drain async RPC work before closing SQLite. Rejection is a settled operation;
 // an unbounded filesystem operation is a shutdown failure, never a safe close.
 const removeProjectMedia=registerProjectMediaStore(store,application?{outsidePaths:application.outsidePaths}:{});
 const removeOutputAdmission=isProjectStore(store)?registerProjectOutputAdmission(store,()=>{checkpoint(ownerSignal);assertApplicationMutationAllowed();assertMutationAllowed?.();}):()=>{};
 if (!deferBackgroundRecovery) processing?.activate();
 const drain=async(): Promise<void>=>{
  removeJobStopper();removeExportStopper();
  // Derived cache work may outlive its quick queued RPC acknowledgement. Stop
  // and join its explicit owner before SQLite can close, including late decode.
  const ownerDrains=[...editorExports.map(exporter=>exporter.drain()),waveforms.drain(),preflight.drain(),images.drain(),frames.drain(),scenes.drain(),subjectVariants.drain(),exportAdmission.drain(),samplePeak.drain(),loudness.drain(),mixLoudness.drain(),clipLoudness.drain(),audioPreview.drain(),colourSource.drain(),imageColourSource.drain(), ...(processing ? [processing.close()] : [])];
  const results=await boundedShutdown(Promise.allSettled([...ownerDrains,...active]),'SERVICE_STOP_TIMEOUT');
  if(shutdownFailure)throw shutdownFailure;
  for(const result of results.slice(0,ownerDrains.length))if(result.status==='rejected')throw result.reason;
  removeProjectMedia();
  removeOutputAdmission();
 };
 // Backend-only scoped entry, deliberately absent from handlers/RPC discovery.
 // It shares the same parsed input, handler, transaction and response journal.
 async function updateShotInProject(projectId: string,input: unknown): Promise<unknown> {
  checkpoint(ownerSignal);
  if(typeof projectId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u.test(projectId))throw new AppError('VALIDATION_ERROR','项目范围无效');
  return publicValue(await localMutations.updateShotInProject(projectId,parse('shot.update',input) as Parameters<typeof localMutations.updateShotInProject>[1]));
 }
 // Backend-only reviewed startFrame move; not part of handlers or discovery.
 function moveTimelineClipInProject(projectId: string,input: unknown,target: unknown): unknown {
  checkpoint(ownerSignal);
  if(projectId!==property(input,'projectId')||projectId!==property(target,'projectId'))throw new AppError('VALIDATION_ERROR','项目范围无效');
  return publicValue(timeline.moveClipInProject(parse('timeline.clip.update',input) as never,target));
 }
 // Backend-only reviewed gain. The fixed boundary reuses the same clip update transaction.
 function setTimelineClipGainInProject(projectId: string,input: unknown,target: unknown): unknown {
  checkpoint(ownerSignal);
  if(projectId!==property(input,'projectId')||projectId!==property(target,'projectId'))throw new AppError('VALIDATION_ERROR','项目范围无效');
  return publicValue(timeline.setClipGainInProject(parse('timeline.clip.update',input) as never,target));
 }
 // Only queued/new provider dispatch uses lifecycle validation. Paid task
 // polling, download and reconciliation deliberately never call this boundary.
 function validateGenerationDispatch(job: JobRecord): unknown {
  if(hasCanvasArchives(db)){assertGenerationJobOwnership(db,job);assertCanvasTargetActive(db,'shots',job.shotId);}
  if(kernelProjectId)for(const frozen of [...(Array.isArray(job.snapshot.referenceAssets)?job.snapshot.referenceAssets:[]),...(Array.isArray(job.snapshot.referenceAudios)?job.snapshot.referenceAudios:[])]){if(!isRecord(frozen))throw new AppError('REFERENCE_CHANGED','参考素材冻结无效',409);const asset=required('assets',String(frozen.id));if(asset.projectId!==job.projectId||asset.referenceRevision!==frozen.referenceRevision||asset.sha256!==frozen.sha256||canonical(asset.reference)!==canonical(frozen.reference))throw new AppError('REFERENCE_CHANGED','参考素材引用与冻结任务不一致',409);}
  assertAgentTaskJobEffect(db,'job',job.id);
  const binding=readVideoBinding(job.snapshot);
  if(binding){
   currentGenerationClaim(db,job);resolveGenerationProvider(job);
   const graph=hasSubjectGeneration(job.snapshot)?validateSubjectGenerationOwnership(db,job):null;
   return prepareConfiguredVideoInputs({source:job.snapshot,binding,projectId:job.projectId,readAsset:id=>graph?graph.asset(id):readGenerationAsset(db,id,job.projectId),frozen:true,asOf:currentProfileDate()});
  }
  const provider=providers.get(job.providerId);
  assertMockAllowed(job.providerId);
  const subjectMode=hasSubjectGeneration(job.snapshot);
  if(!profilePolicy&&!usesInputProfiles(provider)&&!subjectMode)return null;
  const subjectGraph=subjectMode?validateSubjectGenerationOwnership(db,job):null;
  currentGenerationClaim(db,job);
  if(!provider||provider.id!==job.providerId)throw new AppError('PROVIDER_NOT_FOUND','供应商不存在');
  const capabilities=capabilitiesFor(provider);
  if(property(job.snapshot,'providerId')!==job.providerId||property(job.snapshot,'model')!==job.model)throw new AppError('INVALID_REFERENCE_MANIFEST','任务身份与冻结快照不一致');
  return prepareGenerationInputs({source:job.snapshot as GenerationSource,projectId:job.projectId,providerId:job.providerId,model:job.model,capabilities,readAsset:(id: string)=>subjectGraph?subjectGraph.asset(id):readGenerationAsset(db,id,job.projectId),asOf:capabilities.profileEvaluationDate,frozen:true});
 }
 // Limit this ownership fence to unaccepted claims and restart classification.
 // Policy rejection must not authorize writing a foreign or replaced record.
 let invalidGenerationReported=false;
 function saveGenerationGuarded(job: JobRecord,patch: ServiceRow): ServiceRow|null {

  const hasVideoBinding=job.snapshot!==null&&typeof job.snapshot==='object'&&Object.hasOwn(job.snapshot,'executionBinding');
  if(!profilePolicy&&!usesInputProfiles(providers.get(job.providerId))&&!hasSubjectGeneration(job.snapshot)&&!hasVideoBinding)return saveJob(job,patch);
  return tx(()=>{
   let current: ServiceRow;try{current=currentGenerationClaim(db,job);}catch{
    if(!invalidGenerationReported){invalidGenerationReported=true;console.error('Skipped invalid local generation record.');}
    return null;
   }
   return saveJob(current as JobRecord,patch);
  });
 }
 const isBusy=():boolean=>active.size>0||editorExports.some(exporter=>exporter.isBusy())||images.isBusy()||frames.isBusy()||scenes.isBusy()||backgroundTasks.snapshot().some(task=>task.keepAlive);
 const assertImageMutationAllowed=():void=>{checkpoint(ownerSignal);assertApplicationMutationAllowed();assertMutationAllowed?.();};
 const generationImageServices=(operation:string,input:unknown,outputLocale?:OutputLocale):unknown=>{
  checkpoint(ownerSignal);
  if(!Object.hasOwn(generationImageServiceSchemas,operation))throw new AppError('UNKNOWN_OPERATION','图片服务操作不存在',400);
  const op=operation as GenerationImageServiceOperation,parsed=generationImageServiceSchemas[op].safeParse(input);
  if(!parsed.success)throw new AppError('VALIDATION_ERROR','图片服务参数无效',400);
  if(op==='image.service.review.prepare')assertImageMutationAllowed();
  return publicValue(images.generationServices(op,parsed.data,outputLocale));
 };
 return {activateBackground,fcpExport,premiereExport,get timelineProcessingEnabled(){return processing?.enabled()??false;},
  ...(processing ? {timelineProcessing: {preview: processing.preview, reverseProxy: processing.reverseProxy}} : {}),
  ...(reverseProxy ? {reverseProxy} : {}), ...(opticalProxy ? {opticalProxy} : {}),
  compensateAgentTimelineInside:timeline.compensateAgentTargetsInside,call,drain,isQuiescent:()=>active.size===0,isBusy,configuration,generationAvailability,createGenerationJobInside,assertMutationAllowed:assertApplicationMutationAllowed,audioPreview,saveGenerationGuarded,validateGenerationDispatch,resolveGenerationProvider,resolveGenerationResultProvider,updateShotInProject:updateShotInProject,moveTimelineClipInProject:moveTimelineClipInProject,setTimelineClipGainInProject,required,check,event,saveJob,createJob,handlers,publicValue,inspection,imageApproval:(input:unknown)=>{assertImageMutationAllowed();return images.approveReviewed(input);},imageRejection:(input:unknown)=>{assertImageMutationAllowed();return images.rejectReview(input);},generationImageServices} as OrdinaryServices;
}
