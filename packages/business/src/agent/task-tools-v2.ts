import {isMioCanvasOperation,mioCanvasOperationForTool,mioCanvasOperations,mioCanvasSchemas,mioCanvasToolName} from '../../../contracts/src/mio-canvas.ts';
import type {MioCanvasOperation} from '../../../contracts/src/mio-canvas.ts';
import {applyMioCanvasEdit,prepareMioCanvasEdit,undoMioCanvasEdit,validateMioCanvasUndo} from '../canvas-mio-editing.ts';
import type {MioCanvasPreparation,MioCanvasRequester} from '../canvas-mio-editing.ts';
import {projectRulesToolInputSchema} from '../../../contracts/src/mio-rules.ts';
import {mioAssetImportInputSchema} from '../../../contracts/src/mio-asset-import.ts';
import {publicOperationSchemas} from '../../../contracts/src/public-operations.ts';
import {subjectVariantSnapshotSchema,SUBJECT_VARIANT_LIMITS} from '../../../contracts/src/subject-variants.ts';
import {createProjectVersions} from '../project-versions/service.ts';
import {readTimelineHeaderStorage,readTimelineStorage,timelineStorageFormat} from '../project-file/timeline-storage.ts';
import {FORMAT5_PROJECT_SCHEMA_VERSION} from '../project-file/schema/databases.ts';
import {confirmFormat6OnDemand, previewFormat6OnDemand, readFormat6UpgradeStatus} from '../project-file/format6-on-demand.ts';
import type {ProjectFormatUpgradeAction, ProjectFormatUpgradePreview, ProjectFormatUpgradeStatus} from '../../../contracts/src/project-format-upgrade.ts';
import {runTimelineFormatSync} from '../format5-format-set.ts';
import {previsThumbnailPublicSchemas} from '../../../contracts/src/previs.ts';
import {prepareParityThumbnail,executeParityThumbnail,executeSubjectVariantRetry} from './task-parity-actions-v2.ts';
import {isMioCanvasCopyOperation,mioCanvasCopyOperations} from '../../../contracts/src/mio-canvas-copy.ts';
import {createMioCanvasCopy} from '../canvas-mio-copy.ts';
import type {MioCanvasCopyPreparation} from '../canvas-mio-copy.ts';
import {MIO_PROJECT_MEDIA_LIMITS,MIO_PROJECT_MEDIA_LIST_OPERATION,MIO_PROJECT_MEDIA_LIST_TOOL,mioProjectMediaListInputSchema,mioProjectMediaListingSchema} from '../../../contracts/src/mio-project-media.ts';
import type {MioProjectMediaPort} from '../../../contracts/src/mio-project-media.ts';
import {MIO_PROJECT_FILE_IMPORT_OPERATION,MIO_PROJECT_FILE_IMPORT_TOOL,mioProjectFileImportInputSchema,mioProjectFileImportResultSchema} from '../../../contracts/src/mio-project-import.ts';
import type {MioProjectImportPort} from './mio-project-import.ts';
import {projectAssetImportPreparationSchema,projectAssetImportReceiptProofSchema,projectAssetImportCreationProofSchema,projectAssetImportAssetDigest} from '../referenced-asset-project-import.ts';
import type {ProjectAssetImportPreparation,ProjectAssetImportCreationProof,ProjectAssetImportLookup} from '../referenced-asset-project-import.ts';
import {readMioProjectImportDependencies,readMioProjectImportDependenciesInside} from './mio-project-import-dependencies.ts';
import {createMioProjectRules} from './mio-rules.ts';
import type {MioProjectRules} from './mio-rules.ts';
import {AGENT_TASK_FORMAT4_TOOLS_LOAD_PARAMETERS,AGENT_TASK_LEGACY_TOOLS_LOAD_PARAMETERS} from './task-tool-groups-v2.ts';
import {mioTable} from './mio-table-layout.ts';
import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {isAsyncFunction} from 'node:util/types';
import path from 'node:path';
import {setTimeout as waitDelay} from 'node:timers/promises';
import {AppError,schemas,descriptions,operationEffect,parse,canonicalPrevisValue,isPrevisNodeRecord,isPrevisScene,isTimelineMutationResponse,isTimelineFormatReadResponse,timelineOutputPreset} from '@mioon/contracts';
import {timelineFrameSetSchema} from '../../../contracts/src/timeline-format.ts';
import {readGenerationAspectResponseRatio} from '../../../contracts/src/generation-aspect.ts';
import {canonicalSceneInput} from '../../../contracts/src/scene-tasks.ts';
import type {PrevisScene} from '@mioon/contracts';
import {ensurePrivateDirectory,readPrivateFile,writePrivateFileAtomic} from '@mioon/contracts/private-storage';
import {isTimelineMixLoudnessResponse} from '@mioon/contracts/timeline-mix-loudness';
import {isTimelineLoudnessApplicableReport,timelineLoudnessCandidateDigest} from '@mioon/contracts/timeline-loudness-apply';
import type {OperationName} from '@mioon/contracts';
import type { Store } from '../store-contract.ts';
import {readMioTargetRevision} from './mio-target-revisions.ts';
import type {AgentPolicyStore} from '../app-db/stores.ts';
import {testProjectAppLibrary} from '../project-service-application.ts';
import {hasStoreTable,isProjectLayout,storeDirectories} from '../store-layout.ts';
import {safeSceneServiceError} from '../scene-tasks.ts';
import {registerStoreTransactionObserver,registerStoreTransactionFence} from '../store-runtime.ts';
import type {OrdinaryServices} from '../services.ts';
import {GENERATION_SERVICE_UNAVAILABLE,generationServiceUnavailable} from '../provider-registry.ts';
import type {AgentTaskTier,AgentTaskTarget,AgentTaskJson,AgentTaskChange} from '../../../contracts/src/agent-tasks-v2.ts';
import type {AgentTaskLocale} from '../../../contracts/src/agent-tasks-v2.ts';
import {agentTaskQuestionSchema,agentTaskTargetSchema,AGENT_TASK_QUESTION_LIMITS,agentTaskContinuityReportSchema,AGENT_TASK_CONTINUITY_CATEGORIES,AGENT_TASK_CONTINUITY_LIMITS} from '../../../contracts/src/agent-tasks-v2.ts';
import {AGENT_TASK_TOOL_SCHEMAS,AGENT_TASK_FCP_EXPORT_START_PARAMETERS,AGENT_TASK_FORMAT4_THUMBNAIL_SCHEMAS,AGENT_TASK_THUMBNAIL_READ_PARAMETERS} from './task-tool-schemas-v2.ts';
import {MIO_FCP_EXPORT_DESCRIPTIONS,MIO_FCP_EXPORT_OPERATIONS,isMioFcpExportOperation,mioFcpExportStartSchema} from './task-fcpxml-export-v2.ts';
import {discloseFcpExportTask} from '../fcpxml-export-task.ts';
import {fcpDisplayPath} from '../fcp-export-plan.ts';
import {AGENT_TASK_GOAL_SET_OPERATION,AGENT_TASK_GOAL_SET_TOOL,AGENT_TASK_CONTINUITY_REPORT_OPERATION,AGENT_TASK_CONTINUITY_REPORT_TOOL,AGENT_TASK_SKILL_READ_OPERATION,AGENT_TASK_SKILL_READ_TOOL,AGENT_TASK_ASK_OPERATION,AGENT_TASK_ASK_TOOL,AGENT_TASK_TOOLS_LOAD_NAME,AGENT_TASK_TOOLS_LOAD_OPERATION,AGENT_TASK_TOOLS_LOAD_PARAMETERS,AGENT_TASK_TOOLS_LOAD_DESCRIPTIONS,agentTaskToolGroupForName,agentTaskToolSupportsGroupLoad,assertAgentTaskToolGroupCoverage,loadedAgentTaskToolGroups,loadedAgentTaskToolNames,parseAgentTaskToolLoadInput,parseAgentTaskToolNameLoadInput} from './task-tool-groups-v2.ts';
import type {AgentTaskToolLoadMode} from './task-tool-groups-v2.ts';
import {agentTaskContinuityFeedback,agentTaskParameterFeedback,agentTaskQuestionFeedback,agentTaskSkillReadFeedback} from './task-tool-errors-v2.ts';
import {AGENT_TASK_SKILL_READ_PARAMETERS,parseAgentTaskSkillRead,readAgentTaskSkill} from './task-skills-v2.ts';
import type {AgentTaskSkillReadInput} from './task-skills-v2.ts';
import {AGENT_TASK_GOAL_SET_PARAMETERS,normalizeAgentTaskGoals} from './task-goals-v2.ts';
import {taskEffectOrigin,withTaskEffectOrigin,setAgentTaskJobOriginRunner,setAgentTaskJobDispatchRecorder,setAgentTaskJobTargetGate,assertAgentTaskBindingEffect,isAgentTaskEffectBlocked} from './task-effects-v2.ts';
import {createAgentTaskJournal} from './task-journal-v2.ts';
import type {AgentTaskJournal} from './task-journal-v2.ts';
import {isProjectStore,timelineFpsChangeEligibilityBlock} from '../project-file/store.ts';
import {assertProjectStore} from '../store-runtime.ts';
import {createMioRecords,assertMioChangeFits} from './mio-records.ts';
import {createMioJournal} from './mio-journal.ts';
import {createMioProjectJournal} from './mio-journal-factory.ts';
import {createMioAssembly} from './mio-assembly.ts';
import {createTimelineRecoveryBoundary} from '../timeline-recovery.ts';
import {restoreTimelineFrameSubtitles} from '../timeline.ts';
import {createPrevisReaders,prunePrevisThumbnails} from '../previs.ts';
import {canvasActiveCondition,canvasActiveEdgeCondition,hasCanvasArchives,isCanvasArchived,isCanvasEdgeHidden} from '../canvas-active.ts';
import {hasRetainedCanvasDependency} from '../canvas-retained.ts';
import type {CanvasTarget} from '../../../contracts/src/canvas-editing.ts';
import {usesPrevisSchema,usesTimelineFrameTransaction} from '../store-capabilities.ts';
import {AGENT_TASK_FORMAT5_PREVIS_SCENE_PARAMETERS,AGENT_TASK_PREVIS_DESCRIPTIONS,AGENT_TASK_PREVIS_INSPECT_OPERATION,AGENT_TASK_PREVIS_INSPECT_PARAMETERS,AGENT_TASK_PREVIS_INSPECT_TOOL,AGENT_TASK_PREVIS_SCENE_PARAMETERS,agentTaskPrevisSceneFeedback,previsRequestedKeyframe,previsSceneCandidate,previsSceneForNode,previsTaskView} from './task-previs-v2.ts';
import type {TimelineRecord,TimelineClipRecord,TimelineTrackRecord,TimelineSubtitleCueRecord} from '../timeline-inputs.ts';
import type {AgentTaskEffectOrigin,TaskChangeInput} from './task-effects-v2.ts';

type Value=Record<string,unknown>;
const object=(value:unknown):value is Value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const canonical=(value:unknown):string=>JSON.stringify(value,(_key,item:unknown)=>object(item)?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b))):item);
const json=(value:unknown):AgentTaskJson=>JSON.parse(JSON.stringify(value??null)) as AgentTaskJson;
function fail(code:string,message:string):never{throw new AppError(code,message,409);}
const goalParameterMessage='目标参数无效：conditions 须为最多20条可判定条件，使用列出的条件类型和字段；空数组清空本轮目标。目标不是授权或确认。';
const FRAME_SET='timeline.format.set';
const hasGenerationAspectSource=(prepared:PreparedAgentTaskTool):boolean=>
 prepared.operation==='generation.submit'&&Object.hasOwn(prepared.input,'aspectSource');
const framePresetIds=timelineFrameSetSchema.shape.presetId.options;
const frameSetDescription='按当前项目和时间线双版本修改画框，必须保留当前画框的短边档位。先读取 timeline.format.get；已保存的片段和字幕按原基准适应新画框。这是一次可撤销编辑。';
const canvasToolDescriptions:Record<MioCanvasOperation,string>={
 'canvas.layout':'整理当前画布。省略 targets 整理全部，或按镜头、节点 ID 选择。只调整可见对象的位置，可以撤销。',
 'canvas.archive':'按对象类型和 ID 归档当前画布的显式选区。镜头已有生成视频或被时间线使用时，必须等待用户批准本次影响摘要。归档可撤销。',
 'canvas.restore':'按对象类型和 ID 恢复当前项目「已删除」中的显式选区。可以撤销本次恢复。',
};
const needsFrameFence=(operation:string,input:Value):boolean=>
 operation==='timeline.clip.add'&&Object.hasOwn(input,'rect')||operation==='timeline.clip.update'&&object(input.patch)&&Object.hasOwn(input.patch,'rect');

// Every public RPC is reviewed here. New operations fail discovery until this
// list is deliberately extended; advisory operationEffects never grant access.
const toolProperty=(value:unknown,key:string):unknown=>object(value)?(value as Record<string,unknown>)[key]:undefined;
const readOperations=[
 'subject.variants.list','subject.variants.get','previs.thumbnail.get','project.version.list','project.version.preview',
 'asset.media.status.list','asset.media.location.list','image.service.list','image.review.list','image.review.get',
 'video.connection.list','export.activity.get','task.disposition.list',
 'lut.list','lut.inspect','lut.look.inspect','timeline.colour.source.inspect','timeline.colour.image.inspect','timeline.colour.jpeg.inspect',
 'timeline.format.get','frame.request.get','frame.task.get','frame.task.list',
 // Scene detection only analyses an owned video and saves a cut list; it changes
 // no project content, so it shares the read-only tier with its readers.
 'scene.detect','scene.request.get','scene.task.get','scene.task.list','scene.result.get','image.profile.list','image.request.get','image.task.get','image.task.list','image.group.list','image.group.get','image.version.list','image.task.remote.get',
 'project.inspect','asset.inspect','shot.inspect','timeline.inspect','subject.list','subject.version.list','subject.binding.list','asset.range.get','asset.disposition.list','asset.annotation.list','asset.waveform.get',
 'sequence.inspect','sequence.generation-inputs.get','timeline.export.preflight','timeline.export.samplePeak','timeline.export.loudness','timeline.loudness.prepare','timeline.clip.loudness','timeline.audioPreview.plan','timeline.audioPreview.continuousPlan','timeline.export.capabilities',
 'asset.list','provider.list','job.get','job.list','version.list','export.get','timeline.history.get',
 'export.fcpxml.preview','export.fcpxml.get',
] as const;
const reversibleOperations=[
 'project.rename','project.notes.set','timeline.format.set','timeline.subtitle.add','timeline.subtitle.update','timeline.subtitle.remove','subject.binding.set','asset.range.set','asset.disposition.set','asset.annotation.set',
 'shot.create','shot.update','shot.reorder','node.create','node.update','edge.create','edge.delete','reference.attach','reference.detach','version.select',
 'timeline.loudness.apply','timeline.track.add','timeline.track.update','timeline.clip.add','timeline.clip.update','timeline.clip.replaceSource','timeline.clip.remove','timeline.clip.rippleRemove','timeline.clip.split','timeline.seed',
 'timeline.clip.refreshSources','timeline.shots.append','timeline.clip.splitAtScenes',
 // C8 v2: a scene save is undone by saving the earlier scene as a new scene revision.
 'previs.scene.set',
 // Both write several clips in one timeline revision; a run's undo restores every listed clip or none.
 'timeline.clip.crossfade','timeline.clip.setGains',
] as const;
// A storyboard's images and shots are created by its background task after the
// call returns, so a run's undo cannot compensate them; the user undoes the batch.
// A previs node keeps permanent creation receipts that reference it, so it can
// never be removed again (canvas nodes have no deletion either).
const irreversibleOperations=[
 'scene.cuts.save','scene.shots.undo','scene.task.cancel','subject.variants.undo','previs.thumbnail.set','project.version.save',
 'frame.task.cancelQueued','image.task.cancelQueued','task.disposition.archiveCompleted',
 'frame.extract','scene.shots.create','subject.create','subject.version.add','asset.waveform.request','export.create','timeline.render','previs.create',
 // FR-G «save clip sound» publishes a new project asset; its local task record
 // and portable source provenance remain reviewable after the step.
 'clip.audio.export','export.fcpxml.start','export.fcpxml.cancel',
] as const;
const paidOperations=['generation.submit','image.generate','subject.variants.retry'] as const;
const parityConfirmOperations=new Set<string>([
 'scene.cuts.save','scene.shots.undo','scene.task.cancel','subject.variants.undo','previs.thumbnail.set','project.version.save',
 'frame.task.cancelQueued','image.task.cancelQueued','task.disposition.archiveCompleted','subject.variants.retry',
 'clip.audio.export','export.fcpxml.start','export.fcpxml.cancel',
]);
const forbiddenOperations=[
 'workspace.settings.get','workspace.settings.set',
 'project.delete','project.summary.list','agent.authorization.list','agent.authorization.grant','agent.authorization.revoke','lut.import','project.create','project.list','project.get','asset.import',
 'project.backup.list','project.backup.inspect','project.backup.restore','project.backup.status',
 'project.version.restore',
 'export.cancel','export.output.get','task.disposition.markFailed',
 // FR-G: the task record is already observed through export.get/task.wait; a
 // separate Mio tool would add surface without new authority.
 'clip.audio.export.get',
 'job.retry','job.cancel','job.reconcile','frame.task.recoverResult','image.task.recoverResult','image.task.observeRemote','image.review.prepare','timeline.get','timeline.undo','timeline.redo',
 // Starting a new variant batch remains a separate reviewed entry.
 'subject.variants.create',
 // UI-E2-only sequence-edit entry points. Mio's format-5 tools are a separate
 // card (MT); keeping these forbidden here means no new Mio tool surface.
 'sequence.preview','sequence.commit','sequence.history.get','sequence.board.get','sequence.undo','sequence.redo',
 // External CLI/MCP action wrappers; Mio uses its own loaded format-5 action tools.
 'sequence.action.edit','sequence.board.edit','sequence.reference.edit','sequence.subject.edit','sequence.previs.edit',
 'sequence.timeline.edit','sequence.clip.edit','sequence.action.commit',
 // Transforms are user-driven for now; Mio still reads them in the timeline.
 'timeline.clip.setTransform',
 // Transitions likewise: Mio reads them and cannot change them yet.
 'timeline.clip.setTransition',
] as const;
const tierByOperation=new Map<string,AgentTaskTier>([
 ...readOperations.map(operation=>[operation,'read_only'] as const),...reversibleOperations.map(operation=>[operation,'local_reversible'] as const),
 ...irreversibleOperations.map(operation=>[operation,'local_irreversible'] as const),...paidOperations.map(operation=>[operation,'paid'] as const),
]);
export const AGENT_TASK_OPERATION_ADMISSION=Object.freeze(Object.fromEntries([
 ...[...tierByOperation].map(([operation,tier])=>[operation,{allowed:true,tier}]),...forbiddenOperations.filter(operation=>operation!=='asset.import').map(operation=>[operation,{allowed:false,reason:'management, cross-project discovery, or raw file authority'}]),
 ['asset.import',{allowed:true,tier:'local_irreversible',reason:'host-bounded project file or selected attachment wrapper'}],
]));
export function assertAgentTaskOperationCoverage():void{
 const expected=Object.keys(schemas).sort(),actual=Object.keys(AGENT_TASK_OPERATION_ADMISSION).filter(operation=>Object.hasOwn(schemas,operation)).sort();
 if(canonical(expected)!==canonical(actual))throw Error('Agent task operation admission is incomplete');
}
assertAgentTaskOperationCoverage();
// Group coverage is checked against list() itself below, so host-only tools
// are reviewed alongside the admitted public operations above.
const hostFields=new Set(['projectId','requestId','approval','approved','allowPaid','permission','dataBase64','filePath','relativePath','apiKey','credential']);
function rejectHostFields(value:unknown):void{
 if(Array.isArray(value)){for(const child of value)rejectHostFields(child);return;}
 if(!object(value))return;
 for(const [key,child] of Object.entries(value)){if(hostFields.has(key))fail('AGENT_TASK_INVALID_TOOL','工具不能指定宿主身份、文件或授权');rejectHostFields(child);}
}
// Keep validation behind one unknown-valued boundary instead of distributing
// safeParse over the full core/public Zod union during every compiler project.
interface TaskInputSchema {
 safeParse(input:unknown):{success:true;data:unknown}|{success:false};
 parse(input:unknown):unknown;
}
function toolInputSchema(operation:string,frameTransaction=false):TaskInputSchema{
 if(operation==='export.fcpxml.start')return mioFcpExportStartSchema;
 if(frameTransaction&&(operation==='previs.thumbnail.get'||operation==='previs.thumbnail.set'))return previsThumbnailPublicSchemas[operation];
 return frameTransaction&&operation===FRAME_SET?timelineFrameSetSchema:
  Object.hasOwn(schemas,operation)?schemas[operation as OperationName]:publicOperationSchemas[operation as keyof typeof publicOperationSchemas];
}
function hydrateInput(operation:string,input:Value,projectId:string,requestId:string,frameTransaction=false):Value{
 const schema=toolInputSchema(operation,frameTransaction);
 const source=operation==='image.review.prepare'&&object(input.input)?{...input,input:hydrateInput('image.generate',input.input,projectId,requestId)}:input;
 for(const candidate of [{...source,projectId,requestId},{...source,projectId},{...source,requestId},source]){
  const result=schema.safeParse(candidate);if(result.success&&object(result.data))return result.data;
 }
 if(operation==='export.fcpxml.start')throw new AppError('VALIDATION_ERROR','Final Cut Pro 导出仅接受当前项目的导出文件夹',400);
 if(Object.hasOwn(schemas,operation)&&!(frameTransaction&&(operation===FRAME_SET||operation.startsWith('previs.thumbnail.'))))return parse(operation as OperationName,source) as Value;
 throw new AppError('VALIDATION_ERROR','工具输入字段无效',400);
}
function taskToolOperation(operation:string):string{
 const copy=mioCanvasCopyOperations.find(name=>`mioon_${name.replaceAll('.','_')}`===operation);if(copy)return copy;
 const canvas=mioCanvasOperationForTool(operation);if(canvas)return canvas;
 if(operation===MIO_PROJECT_FILE_IMPORT_TOOL)return MIO_PROJECT_FILE_IMPORT_OPERATION;
 if(operation===MIO_PROJECT_MEDIA_LIST_TOOL)return MIO_PROJECT_MEDIA_LIST_OPERATION;
 if(operation==='mioon_project_rules_set')return 'project.rules.set';
 if(operation==='mioon_node_inspect')return 'node.inspect';
 if(operation==='mioon_edge_inspect')return 'edge.inspect';
 if(operation===AGENT_TASK_PREVIS_INSPECT_TOOL)return AGENT_TASK_PREVIS_INSPECT_OPERATION;
 if(operation==='mioon_sequence_edit')return 'sequence.tool.edit';
 if(operation==='mioon_sequence_undo')return 'sequence.tool.undo';
 if(operation==='mioon_sequence_board_edit')return 'sequence.tool.board';
 if(operation==='mioon_sequence_reference_edit')return 'sequence.tool.reference';
 if(operation==='mioon_sequence_subject_edit')return 'sequence.tool.subject';
 if(operation==='mioon_sequence_previs_edit')return 'sequence.tool.previs';
 if(operation==='mioon_sequence_timeline_edit')return 'sequence.tool.timeline';
 if(operation==='mioon_sequence_clip_edit')return 'sequence.tool.clip';
 if(operation==='mioon_task_wait')return 'task.wait';
 if(operation===AGENT_TASK_ASK_TOOL)return AGENT_TASK_ASK_OPERATION;
 if(operation===AGENT_TASK_SKILL_READ_TOOL)return AGENT_TASK_SKILL_READ_OPERATION;
 if(operation===AGENT_TASK_CONTINUITY_REPORT_TOOL)return AGENT_TASK_CONTINUITY_REPORT_OPERATION;
 if(operation===AGENT_TASK_GOAL_SET_TOOL)return AGENT_TASK_GOAL_SET_OPERATION;
 if(operation===AGENT_TASK_TOOLS_LOAD_NAME)return AGENT_TASK_TOOLS_LOAD_OPERATION;
 if(operation==='mioon_asset_import_selected')return 'asset.importSelected';
 if(operation==='mioon_lut_import_selected')return 'lut.importSelected';
 return operation.startsWith('mioon_')?Object.keys(AGENT_TASK_OPERATION_ADMISSION).find(name=>`mioon_${name.replaceAll('.','_')}`===operation)??operation:operation;
}
/** Only explicit identity paths are read from already admitted arguments. This
 * pure fallback also supports old saved steps without reference metadata; it
 * neither validates a new tool request nor grants mutation authority. */
export function agentTaskExplicitTargets(operation:string,input:unknown,projectId:string):Array<Pick<AgentTaskTarget,'kind'|'id'>>{
 if(!object(input))return [];
 operation=taskToolOperation(operation);
 const references=new Map<string,Pick<AgentTaskTarget,'kind'|'id'>>();
 const add=(kind:string,value:unknown):void=>{if(typeof value==='string')references.set(`${kind}:${value}`,{kind,id:value});};
 for(const [field,kind] of [['shotId','shot'],['targetShotId','shot'],['nodeId','node'],['sourceNodeId','node'],['edgeId','edge'],['jobId','job'],['assetId','asset'],['sourceAssetId','asset'],['versionId','version'],['exportId','export'],['clipId','timeline_clip'],['trackId','timeline_track'],['cueId','timeline_subtitle'],['subjectId','subject'],['subjectVersionId','subject_version'],['bindingId','subject_binding'],['taskId',operation.startsWith('frame.')?'frame_task':operation.startsWith('scene.')?'scene_task':'image_task'],['groupId','image_group'],['lutId','lut']] as const)if(!(field==='versionId'&&operation.startsWith('project.version.')))add(kind,input[field]);
 // The journal identifies this project's timeline by projectId; the wire's
 // timelineId names the same aggregate without granting another project scope.
 if(typeof input.timelineId==='string')add('timeline',projectId);
 if(operation==='edge.create')for(const field of ['source','target'] as const){add('node',input[field]);add('shot',input[field]);}
 for(const field of ['shotIds','assetIds'] as const)if(Array.isArray(input[field]))for(const value of input[field])add(field==='shotIds'?'shot':'asset',value);
 if(operation==='task.wait')add(input.kind==='image'?'image_task':input.kind==='frame'?'frame_task':input.kind==='scene'?'scene_task':String(input.kind),input.id);
 if(isMioCanvasOperation(operation)){
  const parsed=mioCanvasSchemas[operation].safeParse(input);
  if(parsed.success)for(const target of parsed.data.targets??[])add(target.kind,target.id);
 }
 if(['task.disposition.list','task.disposition.archiveCompleted'].includes(operation)&&Array.isArray(input.targets))for(const target of input.targets)if(object(target))add(target.kind==='generation'?'job':target.kind==='render'?'export':'edit_task',target.taskId);
 const shot=operation==='shot.create'?input:operation==='shot.update'&&object(input.patch)?input.patch:undefined;
 if(shot){if(Array.isArray(shot.referenceAssetIds))for(const id of shot.referenceAssetIds)add('asset',id);add('asset',shot.lastFrameAssetId);}
 const clip=operation==='timeline.clip.add'?input:operation==='timeline.clip.update'&&object(input.patch)?input.patch:undefined;
 if(clip){add('timeline_track',clip.trackId);if(object(clip.colour)&&object(clip.colour.look))add('lut',clip.colour.look.resourceId);}
 // A crossfade names its pair, a gain batch each listed clip.
 if(operation==='timeline.clip.crossfade')for(const field of ['outgoingClipId','incomingClipId'] as const)add('timeline_clip',input[field]);
 if(operation==='timeline.clip.setGains'&&Array.isArray(input.gains))for(const item of input.gains)if(object(item))add('timeline_clip',item.clipId);
 if(operation==='image.generate'&&object(input.inputImage))add('asset',input.inputImage.assetId);
 if(operation==='generation.submit'&&object(input.videoInput)&&Array.isArray(input.videoInput.images))for(const image of input.videoInput.images)if(object(image))add('asset',image.assetId);
 if(operation==='generation.submit'&&object(input.videoInput)&&Array.isArray(input.videoInput.audios))for(const audio of input.videoInput.audios)if(object(audio))add('asset',audio.assetId);
 if(operation==='generation.submit'&&object(input.aspectSource)&&input.aspectSource.kind==='project')add('timeline',projectId);
 const assetKind=operation.startsWith('asset.range.')?'asset_range':operation.startsWith('asset.annotation.')?'asset_annotation':operation.startsWith('asset.disposition.')?'asset_disposition':undefined;
 if(assetKind){add(assetKind,input.assetId);if(Array.isArray(input.assetIds))for(const id of input.assetIds)add(assetKind,id);}
 return [...references.values()];
}
export interface AgentTaskToolDefinition {name:string;operation:string;description:string;parameters:unknown;risk:AgentTaskTier;receipt:string;recovery:string;undo:string;unavailableReason?:string}
interface MioSpeedPlanEvidence {readonly digest:string;readonly allocation:SequenceEditAllocation}
interface MioFormatUpgradeEvidence {
 readonly requestId:string;
 readonly preview:ProjectFormatUpgradePreview;
 readonly action:ProjectFormatUpgradeAction;
 readonly locale?:AgentTaskLocale;
}
/** Known result of the original request. The project can be upgraded even
 * when the confirmed edit itself was rejected. */
export class MioFormatUpgradeRejection extends AppError {
 readonly upgradeApplied:boolean;
 readonly retryable?:boolean;
 constructor(code:string,message:string,details:unknown,upgradeApplied:boolean,retryable?:boolean) {
  super(code,message,409,details);
  this.upgradeApplied=upgradeApplied;
  this.retryable=retryable;
 }
}
export interface MioSequencePreparation {readonly plan:MioSequencePlan|MioSequenceUndoPlan;readonly action:string;readonly summary?:MioSequencePlan['summary'];readonly speedPlan?:MioSpeedPlanEvidence}
/** Loadable sequence group operations share the one bounded expansion path. */
const MIO_SEQUENCE_WRITE_OPERATIONS:ReadonlySet<string>=new Set<string>(MIO_SEQUENCE_GROUP_OPERATIONS);
const isMioSequenceWriteOperation=(operation:string):boolean=>MIO_SEQUENCE_WRITE_OPERATIONS.has(operation);
export interface PreparedAgentTaskTool {projectId:string;operation:string;input:Value;risk:AgentTaskTier;targets:AgentTaskTarget[];referencedTargets?:AgentTaskTarget[];before:Snapshot;frameTransaction?:true;forceApproval?:boolean;proposal?:AgentTaskJson;projectFileImport?:ProjectAssetImportPreparation;canvas?:MioCanvasPreparation;canvasCopy?:MioCanvasCopyPreparation;sequence?:MioSequencePreparation;generatedTargets?:{kind:string;id:string}[];formatUpgrade?:MioFormatUpgradeEvidence}
export interface AgentTaskToolContext {runId:string;stepId:string;requestId:string;signal?:AbortSignal;beforeEffect:()=>void;recordInside:(result:AgentTaskJson,changes?:TaskChangeInput[])=>void;appendChangesInside?:(changes:TaskChangeInput[])=>void}
export interface AgentTaskUndoContext {requestId?:string;beforeEffect:()=>void;beforeCompensation?:()=>void;recordInside:(change:AgentTaskChange)=>void;retainInside:(change:AgentTaskChange,reason:string)=>void;expectedTargets?:AgentTaskTarget[]}
export interface AgentTaskLocalRecovery {outcome:'not_applied';reason:'read_only'|'atomic_receipt_absent'}
interface SnapshotEntry {kind:string;id:string;table:string;value:Value;revision:number}
type Snapshot=Record<string,SnapshotEntry>;
type ChangeEntry={before?:SnapshotEntry;after?:SnapshotEntry};
function archivedCanvasTarget(db:Store['db'],kind:string,id:string,value?:Value):boolean{
 if(kind==='shot'||kind==='node')return isCanvasArchived(db,kind==='shot'?'shots':'nodes',id);
 return kind==='edge'&&isCanvasEdgeHidden(db,{id,source:value?.source,target:value?.target});
}
function archivedCanvasChange(db:Store['db'],entry:ChangeEntry):boolean{
 const identity=entry.after??entry.before;
 if(!identity)return false;
 return archivedCanvasTarget(db,identity.kind,identity.id,identity.value)||
  (identity.kind==='edge'&&entry.before!==undefined&&isCanvasEdgeHidden(db,entry.before.value));
}
const rowTables:Readonly<Record<string,string>>={shots:'shot',nodes:'node',edges:'edge',jobs:'job',assets:'asset',versions:'version',exports:'export'};
const extraTables:Readonly<Record<string,{kind:string;id:string}>>={asset_ranges:{kind:'asset_range',id:'assetId'},asset_dispositions:{kind:'asset_disposition',id:'assetId'},asset_annotations:{kind:'asset_annotation',id:'assetId'},subjects:{kind:'subject',id:'id'},subject_versions:{kind:'subject_version',id:'id'},subject_bindings:{kind:'subject_binding',id:'id'},image_tasks:{kind:'image_task',id:'id'},image_groups:{kind:'image_group',id:'id'},image_versions:{kind:'image_version',id:'id'},frame_tasks:{kind:'frame_task',id:'id'}};
const key=(kind:string,id:string):string=>`${kind}:${id}`;
function readRevision(store:Store,projectId:string,kind:string,id:string):number{
 return readMioTargetRevision(store.db,projectId,kind,id)??0;
}
function timelineSnapshotValue(value:Value,frameTransaction:boolean):Value{
 const frame=Object.fromEntries(['fps','width','height'].map(field=>[field,value[field]]));
 if(frameTransaction){
  frame.timelineId=value.id;
  frame.subtitleProfile=object(value.subtitles)?Object.fromEntries(
   Object.entries(value.subtitles).filter(([field])=>field==='profileId'||field==='basisPresetId')):null;
 }
 return frame;
}
function snapshot(store:Store,projectId:string):Snapshot{
 const result:Snapshot={};
 const insert=(kind:string,id:string,table:string,value:Value):void=>{result[key(kind,id)]={kind,id,table,value:structuredClone(value),revision:readRevision(store,projectId,kind,id)};};
 const project=store.get('projects',projectId);if(object(project))insert('project',projectId,'projects',project);
 for(const [table,kind] of Object.entries(rowTables))for(const row of store.db.prepare(`SELECT id,data FROM ${table} WHERE projectId=?`).all(projectId)){
  const value:unknown=JSON.parse(String(row.data));if(!object(value)||value.id!==row.id||value.projectId!==projectId)fail('AGENT_TASK_INVALID_TARGET','项目记录无法验证');
  const visible=table==='exports'?discloseFcpExportTask(value,{id:String(row.id),projectId}):null;
  insert(kind,String(row.id),table,visible??value);
 }
 for(const [table,descriptor] of Object.entries(extraTables)){
  if(!hasStoreTable(store.db,table))continue;
  for(const row of store.db.prepare(`SELECT * FROM ${table} WHERE projectId=?`).all(projectId))insert(descriptor.kind,String(row[descriptor.id]),table,{...row});
 }
 const timeline=readTimelineStorage(store.db,projectId);
 if(timeline){const value:unknown=timeline.timeline;if(!object(value)||value.projectId!==projectId)fail('AGENT_TASK_INVALID_TARGET','时间线记录无法验证');
  for(const [field,kind] of [['clips','timeline_clip'],['tracks','timeline_track'],['subtitles','timeline_subtitle']] as const){const children=field==='subtitles'&&object(value.subtitles)?value.subtitles.cues:value[field];if(Array.isArray(children))for(const child of children)if(object(child)&&typeof child.id==='string')insert(kind,child.id,field,child);}
  insert('timeline',projectId,'timeline_format',timelineSnapshotValue(value,usesTimelineFrameTransaction(store.db)));
 }
 return result;
}
function comparable(value:Value):Value{return Object.fromEntries(Object.entries(value).filter(([field])=>!['revision','updatedAt','createdAt'].includes(field)));}
function comparableUndo(value:Value|undefined,saved:SnapshotEntry|undefined):Value|null{
 if(!value)return null;
 const result=comparable(value);
 // A format-3 change retained through upgrade did not own the subtitle container.
 if(saved?.kind==='timeline'&&!Object.hasOwn(saved.value,'subtitleProfile')){delete result.subtitleProfile;delete result.timelineId;}
 return result;
}
type UndoDisposition=NonNullable<AgentTaskChange['undoDisposition']>;
/** A direct sequence undo is a history receipt. Reapplying the action belongs
 * to sequence.redo. Older journals may have saved the generic risk flag here. */
export function isAgentTaskChangeReversible(change:Pick<AgentTaskChange,'operation'|'reversible'>):boolean {
 return change.reversible&&change.operation!=='sequence.tool.undo';
}
const reversibleMetadata=new Set(['asset_range','asset_disposition','asset_annotation','subject_binding']);
function defaultMetadataCompensation(kind:string,value:Value):Value|null{
 if(kind==='asset_range')return null;
 if(kind==='asset_disposition')return {...value,disposition:'neutral'};
 if(kind==='asset_annotation')return {...value,tags:'[]',note:''};
 return {...value,subjectVersionId:null};
}
function undoEntries(change:AgentTaskChange):Array<{before?:SnapshotEntry;after?:SnapshotEntry}>|null{
 if(!Array.isArray(change.undo)||!change.undo.length)return null;
 const entries:Array<{before?:SnapshotEntry;after?:SnapshotEntry}>=[];
 for(const value of change.undo){
  if(!object(value))return null;
  for(const side of [value.before,value.after])if(side!==undefined&&(!object(side)||typeof side.kind!=='string'||typeof side.id!=='string'||typeof side.table!=='string'||!object(side.value)))return null;
  const entry=value as unknown as {before?:SnapshotEntry;after?:SnapshotEntry},identity=entry.after??entry.before;
  if(!identity||entry.before&&entry.after&&(entry.before.id!==entry.after.id||entry.before.kind!==entry.after.kind||entry.before.table!==entry.after.table)||!change.targets.some(target=>target.kind===identity.kind&&target.id===identity.id))return null;
  entries.push(entry);
 }
 return entries.length===change.targets.length&&new Set(entries.map(entry=>key((entry.after??entry.before)!.kind,(entry.after??entry.before)!.id))).size===entries.length?entries:null;
}
function undoDisposition(store:Store,change:AgentTaskChange,current:Snapshot,expected:AgentTaskTarget[],revision:(target:AgentTaskTarget)=>number,claimed:(target:AgentTaskTarget)=>boolean):UndoDisposition{
 if(change.status!=='applied'||!isAgentTaskChangeReversible(change))return 'retain';
 const entries=undoEntries(change);if(!entries||!frameDependenciesMatch(change,current,expected)||expected.some(claimed)||entries.some(entry=>archivedCanvasChange(store.db,entry)))return 'blocked';
 const unchanged=entries.every(entry=>{const identity=(entry.after??entry.before)!,found=current[key(identity.kind,identity.id)];return canonical(comparableUndo(found?.value,entry.after))===canonical(comparableUndo(entry.after?.value,entry.after));});
 if(expected.every(target=>revision(target)===target.revision))return unchanged?'undo':'blocked';
 // A revision mismatch alone also describes ABA or an incomplete compound
 // change. Only one exact target with a different saved value proves that it
 // can be kept intact while independent earlier changes are compensated.
 const target=expected.length===1?expected[0]:undefined;
 return target&&entries.length===1&&target.revisionAfter!==undefined&&revision(target)>target.revision&&!unchanged?'retain':'blocked';
}
const frameChild=(kind:string):boolean=>kind==='timeline_clip'||kind==='timeline_subtitle';
function frameDependenciesMatch(change:AgentTaskChange,current:Snapshot,expected:AgentTaskTarget[]):boolean{
 if(!change.frameDependencies)return true;
 if(change.operation!==FRAME_SET||change.frameDependencies.some(target=>!frameChild(target.kind)||target.revision!==target.revisionAfter||
  !expected.some(candidate=>candidate.kind===target.kind&&candidate.id===target.id)))return false;
 const affected=[...change.targets.filter(target=>frameChild(target.kind)),...change.frameDependencies];
 const identities=new Set(affected.map(target=>key(target.kind,target.id)));
 const present=Object.values(current).filter(entry=>frameChild(entry.kind));
 return affected.length===identities.size&&present.length===identities.size&&present.every(entry=>identities.has(key(entry.kind,entry.id)));
}
export function agentTaskUndoTargets(change:AgentTaskChange,chain:ReadonlyMap<string,AgentTaskTarget>):AgentTaskTarget[]{
 return [...change.targets,...(change.frameDependencies??[])].map(target=>{
  const next=chain.get(key(target.kind,target.id));
  return next&&next.revisionBefore===(target.revisionAfter??target.revision)?next:target;
 });
}
/** This is ownership of one new row, never a generic asset deletion permit.
 * Its original revision is checked even after another AI change was undone:
 * a value restored through ABA is still a row that has been changed. */
function projectFileImportUndo(store:Store,change:AgentTaskChange):{proof:ProjectAssetImportCreationProof;entry:SnapshotEntry}|null{
 if(!isProjectStore(store)||change.operation!==MIO_PROJECT_FILE_IMPORT_OPERATION||!change.reversible||change.status!=='applied'||change.targets.length!==1||!Array.isArray(change.undo)||change.undo.length!==1)return null;
 const value=change.undo[0];if(!object(value)||value.before!==undefined||!object(value.after)||!object(value.after.value))return null;
 const parsed=projectAssetImportCreationProofSchema.safeParse(value.projectImport);if(!parsed.success)return null;
 const proof=parsed.data,after=value.after,target=change.targets[0]!,afterValue=after.value;
 if(!object(afterValue))return null;
 if(proof.projectId!==change.projectId||proof.requestId!==change.stepId||after.kind!=='asset'||after.table!=='assets'||after.id!==proof.assetId||after.revision!==proof.assetRevision||target.kind!=='asset'||target.id!==proof.assetId||target.revision!==proof.assetRevision||target.revisionBefore!==0||target.revisionAfter!==proof.assetRevision||canonical(change.before)!==canonical([null])||canonical(change.after)!==canonical([after]))return null;
 const current=store.get('assets',proof.assetId);
 if(readRevision(store,change.projectId,'asset',proof.assetId)!==proof.assetRevision||!object(current))return null;
 try{if(projectAssetImportAssetDigest(afterValue)!==proof.assetDigest||projectAssetImportAssetDigest(current)!==proof.assetDigest)return null;}
 catch(error){if(object(error)&&error.code==='AGENT_TASK_INVALID_TARGET')return null;throw error;}
 return {proof,entry:{kind:'asset',table:'assets',id:proof.assetId,revision:proof.assetRevision,value:afterValue}};
}
/** An older Mio creation can still be compensated by removing its row, but
 * no retained user canvas patch may depend on that identity for undo/redo. */
function retainedCanvasDependency(store:Store,projectId:string,entries:ChangeEntry[]):boolean{
 const deleted:CanvasTarget[]=[];
 for(const {before,after} of entries){
  if(before||!after)continue;
  const {kind,id}=after;
  if(kind==='shot'||kind==='node'||kind==='edge')deleted.push({kind,id});
 }
 return deleted.length>0&&hasRetainedCanvasDependency(store.db,projectId,deleted);
}
function mioTimingReceiptForChange(store:Store,change:AgentTaskChange){
 if(change.operation!=='sequence.tool.timeline'||!isProjectStore(store)||change.projectId!==store.projectId)return null;
 const saved=findSequenceEditReceipt(store,change.stepId);
 return saved&&['timeline.clip.setSpeed','timeline.clip.freeze','timeline.fps.set'].includes(saved.receipt.operation)?saved:null;
}
function undoDependencies(store:Store,change:AgentTaskChange,current:Snapshot,entries:ChangeEntry[]):UndoDisposition{
 if(change.operation===MIO_PROJECT_FILE_IMPORT_OPERATION){
  const owned=projectFileImportUndo(store,change);if(!owned||!isProjectStore(store))return 'blocked';
  return readMioProjectImportDependencies(store,owned.proof.assetId).status==='clear'?'undo':'blocked';
 }
 const {db}=store;if(entries.some(entry=>archivedCanvasChange(db,entry))||retainedCanvasDependency(store,change.projectId,entries))return 'blocked';
 const removedEdges=new Set(entries.filter(entry=>!entry.before&&entry.after?.kind==='edge').map(entry=>entry.after!.id));
 const timelineEntries=entries.filter(entry=>(entry.after??entry.before)!.kind.startsWith('timeline'));
 if(timelineEntries.length){
  // Validate the same merged aggregate as actual compensation. Independent
  // revisions alone cannot detect new references, clip overlap or source bounds.
  const next={...current};for(const entry of timelineEntries){const identity=(entry.after??entry.before)!,id=key(identity.kind,identity.id);if(entry.before)next[id]=entry.before;else delete next[id];}
  try{
   const boundary=createTimelineRecoveryBoundary(db,{projectId:change.projectId}),base=boundary.read();if(!base)return 'blocked';
   const values=(kind:string):Value[]=>Object.values(next).filter(item=>item.kind===kind).map(item=>structuredClone(item.value));
   const frame=next[key('timeline',change.projectId)]?.value??{};
   const {fps=base.fps,width=base.width,height=base.height}=frame;
   if(typeof fps!=='number'||typeof width!=='number'||typeof height!=='number')return 'blocked';
   const timeline={...base,fps,width,height,tracks:values('timeline_track') as unknown as TimelineTrackRecord[],clips:values('timeline_clip') as unknown as TimelineClipRecord[],...(base.subtitles?{subtitles:{...base.subtitles,cues:values('timeline_subtitle') as unknown as TimelineSubtitleCueRecord[]}}:{})} satisfies TimelineRecord;
   if(change.frameDependencies){if(frame.timelineId!==base.id)return 'blocked';restoreTimelineFrameSubtitles(timeline,frame.subtitleProfile);}
   boundary.validate(timeline);
  }catch(error){if(error instanceof AppError)return 'blocked';throw error;}
 }
 for(const entry of entries){
  if(entry.before||!entry.after||entry.after.kind.startsWith('timeline'))continue;
  const identity=entry.after;
  if(extraTables[identity.table]?.kind===identity.kind&&reversibleMetadata.has(identity.kind)){if(!current[key(identity.kind,identity.id)])return 'blocked';continue;}
  if(!['shots','nodes','edges'].includes(identity.table))return 'blocked';
  if(identity.table==='edges')continue;
  if(Object.values(current).some(item=>item.kind==='edge'&&!removedEdges.has(item.id)&&(item.value.source===identity.id||item.value.target===identity.id)))return 'blocked';
  if(identity.kind!=='shot')continue;
  // Cleared bindings remain durable tombstones with the same shot foreign key.
  if(Object.values(current).some(item=>item.kind==='subject_binding'&&item.value.shotId===identity.id))return 'blocked';
  const jobs=Object.values(current).filter(item=>item.kind==='job'&&item.value.shotId===identity.id);if(!jobs.length)continue;
  const target=change.targets.length===1?change.targets[0]:undefined,shotId=identity.id;
  if(change.operation!=='shot.create'||entries.length!==1||target?.kind!=='shot'||target.id!==shotId)return 'blocked';
  assertProjectStore(store);
  {
   const records=createMioRecords(store);
   const owned=db.prepare(`SELECT b.stepId FROM mio_job_origins b JOIN jobs j ON j.id=b.jobId AND j.projectId=b.projectId
    JOIN mio_steps s ON s.id=b.stepId AND s.runId=b.runId AND s.projectId=b.projectId
    WHERE b.kind='job' AND b.jobId=? AND b.projectId=? AND b.runId=? AND b.operation='generation.submit'
    AND b.requestId=json_extract(j.data,'$.requestId') AND s.status='completed' AND s.kind='tool'
    AND EXISTS(SELECT 1 FROM mio_changes c,json_each(c.data,'$.targets') t WHERE c.runId=b.runId AND c.stepId=b.stepId AND c.projectId=b.projectId
     AND json_extract(c.data,'$.operation')='generation.submit' AND json_extract(c.data,'$.reversible')=0 AND json_extract(c.data,'$.status')='applied'
     AND json_extract(t.value,'$.kind')='job' AND json_extract(t.value,'$.id')=j.id)`);
   return jobs.every(job=>{const row=owned.get(job.id,change.projectId,change.runId);if(!row)return false;
    const step=records.step(String(row.stepId));if(step.sourceEntryId===null||step.sourceCallIndex===null)return false;
    const call=records.sourceCall(step.sourceEntryId,step.sourceCallIndex);
    return call.name==='mioon_generation_submit'&&object(call.arguments)&&call.arguments.shotId===shotId;
   })?'retain':'blocked';
  }

 }
 return 'undo';
}
/** Read-only whole-run preview. The actual compensation validates again inside
 * its transaction; this projection never grants permission to undo. */
export function projectAgentTaskUndo(store:Store,projectId:string,changes:AgentTaskChange[]):Map<string,Pick<AgentTaskChange,'modifiedAfter'|'undoDisposition'>>{
 if(!changes.length)return new Map();
 const current=changes.some(change=>change.status==='applied'&&isAgentTaskChangeReversible(change))?snapshot(store,projectId):{};
 const revisions=new Map<string,number>(),chain=new Map<string,AgentTaskTarget>(),result=new Map<string,Pick<AgentTaskChange,'modifiedAfter'|'undoDisposition'>>();let blocked=false;
 const revision=(target:AgentTaskTarget):number=>revisions.get(key(target.kind,target.id))??readRevision(store,projectId,target.kind,target.id);
 assertProjectStore(store);
 const claimed=(target:AgentTaskTarget):boolean=>!!store.db.prepare(`SELECT 1 FROM ${mioTable(store.db,'claims')} WHERE projectId=? AND kind=? AND targetId=?`).get(projectId,target.kind,target.id);
 const canvasPreviewTargets=new Set<string>();
 let sequenceUndoPosition:number|undefined;
 for(const change of [...changes].reverse()){
  const visibleTargets=(isMioCanvasOperation(change.operation)||isMioCanvasCopyOperation(change.operation))&&change.status==='applied'?agentTaskUndoTargets(change,chain):[...change.targets,...(change.frameDependencies??[])];
  const modifiedAfter=visibleTargets.some(target=>target.revisionAfter!==undefined&&readRevision(store,projectId,target.kind,target.id)>
   ((isMioCanvasOperation(change.operation)||isMioCanvasCopyOperation(change.operation))?target.revision:target.revisionAfter));
  if(change.status==='reverted'){for(const target of change.revertedTargets??[])chain.set(key(target.kind,target.id),target);result.set(change.id,{modifiedAfter,undoDisposition:'retain'});continue;}
  if(change.status!=='applied'||!isAgentTaskChangeReversible(change)){result.set(change.id,{modifiedAfter,undoDisposition:'retain'});continue;}
  const expected=agentTaskUndoTargets(change,chain);
  if((isMioCanvasOperation(change.operation)||isMioCanvasCopyOperation(change.operation))){
   let disposition:UndoDisposition='blocked';
   // The shared canvas validator reads the real dependency graph. Never
   // advertise an earlier, overlapping compensation against simulated rows.
   if(!blocked&&isProjectStore(store)&&!expected.some(target=>revisions.has(key(target.kind,target.id))||canvasPreviewTargets.has(key(target.kind,target.id)))){
    try{
     if(isMioCanvasCopyOperation(change.operation)){
      const copy=createMioCanvasCopy(store);try{copy.validateUndo(canvasUndoEvidence(change),canvasUndoTargets(expected));}finally{copy.dispose();}
     }else validateMioCanvasUndo(store,canvasUndoEvidence(change),canvasUndoTargets(expected));
     disposition='undo';
    }catch(error){
     if(!(error instanceof AppError)||!['AGENT_TASK_TARGET_CHANGED','CANVAS_EDIT_CONFLICT','CANVAS_EDIT_BLOCKED','CANVAS_EDIT_CAPACITY'].includes(error.code))throw error;
    }
   }
   result.set(change.id,{modifiedAfter,undoDisposition:disposition});
   if(disposition==='blocked')blocked=true;
   else for(const target of change.targets)canvasPreviewTargets.add(key(target.kind,target.id));
   continue;
  }
  let disposition=blocked||expected.some(target=>canvasPreviewTargets.has(key(target.kind,target.id)))?'blocked':undoDisposition(store,change,current,expected,revision,claimed);
  const speedReceipt=mioTimingReceiptForChange(store,change);
  if(speedReceipt){
   // The actual compensation uses the sequence inverse patch. Simulate its
   // cursor for contiguous speed steps while keeping the per-target checks.
   const entry=readSequenceEditHistoryEntry(store,speedReceipt.receipt.actionId);
   if(sequenceUndoPosition===undefined){
    const history=readSequenceEditHistory(store,'mio');
    sequenceUndoPosition=history.undoAvailable&&history.undo?.actionId===entry?.actionId?history.position:0;
   }
   if(disposition==='undo'&&entry?.origin==='mio'&&entry.position===sequenceUndoPosition)sequenceUndoPosition--;
   else disposition='blocked';
  }else if(disposition==='undo')disposition=undoDependencies(store,change,current,undoEntries(change)!);
  result.set(change.id,{modifiedAfter,undoDisposition:disposition});
  if(disposition==='blocked'){blocked=true;continue;}
  if(disposition!=='undo')continue;
  for(const entry of undoEntries(change)!){const identity=(entry.after??entry.before)!,id=key(identity.kind,identity.id);if(entry.before)current[id]=structuredClone(entry.before);else if(reversibleMetadata.has(identity.kind)){const value=defaultMetadataCompensation(identity.kind,identity.value);if(value)current[id]={...identity,value};else delete current[id];}else delete current[id];}
  for(const target of change.targets){const value={...target,revision:revision(target)+1};revisions.set(key(target.kind,target.id),value.revision);chain.set(key(target.kind,target.id),value);}
 }
 return result;
}
/** Recheck supersession within the same transaction as its journal record. */
export function agentTaskChangeWasModified(store:Store,change:AgentTaskChange,expected:AgentTaskTarget[]):boolean{
 assertProjectStore(store);
 if(isMioCanvasOperation(change.operation)||isMioCanvasCopyOperation(change.operation)||mioTimingReceiptForChange(store,change))return false;
 return undoDisposition(store,change,snapshot(store,change.projectId),expected,target=>readRevision(store,change.projectId,target.kind,target.id),target=>!!store.db.prepare(`SELECT 1 FROM ${mioTable(store.db,'claims')} WHERE projectId=? AND kind=? AND targetId=?`).get(change.projectId,target.kind,target.id))==='retain';
}
function canvasUndoTargets(expected:readonly AgentTaskTarget[]):Array<CanvasTarget&{revision:number}>{
 return expected.map(({kind,id,revision})=>{
  if(kind!=='shot'&&kind!=='node'&&kind!=='edge')fail('AGENT_TASK_TARGET_CHANGED','画布撤销目标无效');
  return {kind,id,revision};
 });
}
function canvasUndoEvidence(change:AgentTaskChange):AgentTaskJson {
 if(!Array.isArray(change.undo)||change.undo.length!==1)fail('AGENT_TASK_TARGET_CHANGED','画布撤销记录无效');
 return change.undo[0]!;
}
function differences(before:Snapshot,after:Snapshot,frameTransaction=false):Array<{before?:SnapshotEntry;after?:SnapshotEntry}>{
 const result:Array<{before?:SnapshotEntry;after?:SnapshotEntry}>=[];
 for(const id of new Set([...Object.keys(before),...Object.keys(after)])){
  const previous=before[id],next=after[id];
  if(!frameTransaction&&(previous??next)?.kind==='timeline'){
   const strip=(entry:SnapshotEntry|undefined)=>entry&&{...entry,value:comparableUndo(entry.value,{...entry,value:{}})!};
   const left=strip(previous),right=strip(next);
   if(canonical(left?.value??null)!==canonical(right?.value??null))result.push({before:left,after:right});
  }else if(canonical(previous?comparable(previous.value):null)!==canonical(next?comparable(next.value):null))result.push({before:previous,after:next});
 }
 return result;
}
function changes(prepared:PreparedAgentTaskTool,after:Snapshot,{backgroundGeneration=false}:{backgroundGeneration?:boolean}={}):TaskChangeInput[]{
 const diff=differences(prepared.before,after,prepared.frameTransaction).filter(entry=>{
  if(!backgroundGeneration||entry.before?.kind!=='job'||entry.after?.kind!=='job'||entry.before.id!==entry.after.id||entry.before.value.requestId!==prepared.input.requestId||entry.after.value.requestId!==prepared.input.requestId)return true;
  // Progress and scheduling remain durable in the job itself. They are not
  // separate business effects and must not consume the assistant audit quota.
  const lifecycleValue=(value:Value):Value=>Object.fromEntries(Object.entries(comparable(value)).filter(([field])=>!['progress','nextPollAt'].includes(field)));
  return canonical(lifecycleValue(entry.before.value))!==canonical(lifecycleValue(entry.after.value));
 });if(!diff.length)return [];
 const build=(entries:typeof diff,operation:string,reversible:boolean):TaskChangeInput=>({projectId:prepared.projectId,operation,
  targets:entries.map(({before,after:next})=>({kind:(next??before)!.kind,id:(next??before)!.id,revision:next?.revision??before!.revision+1,revisionBefore:before?.revision??0,revisionAfter:next?.revision??before!.revision+1})),
  before:json(entries.map(change=>change.before??null)),after:json(entries.map(change=>change.after??null)),undo:json(entries),
  reversible:isAgentTaskChangeReversible({operation,reversible}),summary:descriptions[operation]??operation});
 const autoSelections=prepared.operation==='generation.submit'?diff.filter(entry=>entry.before?.kind==='shot'&&entry.after?.kind==='shot'&&entry.before.value.selectedVersionId!==entry.after.value.selectedVersionId):[];
 const remaining=diff.filter(entry=>!autoSelections.includes(entry)),jobUpdates=backgroundGeneration?remaining.filter(entry=>(entry.after??entry.before)?.kind==='job'):[];
 const outputs=remaining.filter(entry=>!jobUpdates.includes(entry));
 // This action owns one history inverse for board, timeline and version
 // adoption together. Its audit delta must not offer a second, row-level undo.
 const reversible=prepared.risk==='local_reversible'&&prepared.sequence?.action!=='copy-as-new-shot';
 const output=outputs.length?build(outputs,backgroundGeneration?'generation.publish':prepared.operation,reversible):undefined;
 if(output&&prepared.frameTransaction){
  const identities=new Set(output.targets.map(target=>key(target.kind,target.id)));
  output.frameDependencies=prepared.targets.filter(target=>['timeline_clip','timeline_subtitle'].includes(target.kind)&&!identities.has(key(target.kind,target.id)))
   .map(target=>({...target,revisionAfter:target.revision}));
 }
 return [...(jobUpdates.length?[build(jobUpdates,'generation.status',false)]:[]),...(output?[output]:[]),...autoSelections.map(entry=>build([entry],'version.select',true))];
}

/** Paths and raw bytes are never sent to the model. Local task results retain
 * enough identifiers for a subsequent observation, without provider secrets. */
function projectResult(value:unknown,depth=0):AgentTaskJson{
 if(depth>12)return '[truncated]';
 if(Array.isArray(value))return value.slice(0,200).map(item=>projectResult(item,depth+1));
 if(object(value)){const result:{[key:string]:AgentTaskJson}={};for(const [field,child] of Object.entries(value)){if(['relativePath','path','fileLocation','dataBase64','apiKey','credential','credentialRef','secret','configuration','canonicalInput','canonicalIntent','snapshot'].includes(field))continue;result[field]=projectResult(child,depth+1);}return result;}
 if(typeof value==='string')return value.length>16000?value.slice(0,16000)+'[truncated]':value;
 return value===null||typeof value==='boolean'||typeof value==='number'?value:null;
}
function transactionResult(operation:string,projectId:string,value:unknown):AgentTaskJson{
 // These domains return an internal replay envelope from their acceptance
 // transaction. The committed task receipt must expose the same task reference
 // as the public service; other transaction results keep their exact shape.
 if(object(value)&&typeof value.replayed==='boolean'){
  const task=operation==='image.generate'?value.response:operation==='frame.extract'?value.value:undefined;
  if(object(task)&&typeof task.id==='string'&&task.projectId===projectId)return projectResult(task);
 }
 return projectResult(value);
}

function fcpExportToolResult(value:unknown,projectDir:string):AgentTaskJson{
 if(object(value)&&object(value.result)){
  const {bundleName,displayPath}=value.result;
  const inProject=typeof bundleName==='string'&&bundleName===path.basename(bundleName)&&
   displayPath===fcpDisplayPath(path.join(projectDir,'导出',bundleName));
  if(!inProject)return projectResult({...value,result:{...value.result,displayPath:'[项目外路径已隐藏]'}});
 }
 return projectResult(value);
}

const previsWrite=(operation:string):boolean=>operation==='previs.create'||operation==='previs.scene.set';
 // Mio's previs tools explain axes and units and leave host-owned scene fields out.
 const previsTools:Readonly<Record<string,{description:string;parameters?:unknown}>>={
  'previs.create':{description:AGENT_TASK_PREVIS_DESCRIPTIONS['previs.create']},
  'previs.scene.set':{description:AGENT_TASK_PREVIS_DESCRIPTIONS['previs.scene.set'],parameters:AGENT_TASK_PREVIS_SCENE_PARAMETERS},
 };
export const listDiagnosticAgentTaskTools=():AgentTaskToolDefinition[]=>{const definitions:AgentTaskToolDefinition[]=[...[...tierByOperation].filter(([operation])=>operation!=='sequence.inspect'&&operation!=='sequence.generation-inputs.get'&&operation!=='clip.audio.export'&&!isMioFcpExportOperation(operation)).map(([operation,risk])=>({name:`mioon_${operation.replaceAll('.','_')}`,operation,description:operation==='subject.variants.retry'?'为失败或未发出的变体重新生成一次。每次由用户确认费用；沿用该项冻结的图片输入，不重试未知结果。':previsTools[operation]?.description??descriptions[operation]??operation,parameters:operation==='previs.thumbnail.get'?AGENT_TASK_THUMBNAIL_READ_PARAMETERS:previsTools[operation]?.parameters??AGENT_TASK_TOOL_SCHEMAS[operation],risk,receipt:(Object.hasOwn(schemas,operation)?operationEffect(operation).readOnly:risk==='read_only')?'observation':'durable task step',recovery:'read retained receipt; never repeat unknown execution',undo:risk==='local_reversible'?'target compensation':'unavailable'})),
  ...(['node','edge'] as const).map(kind=>({name:`mioon_${kind}_inspect`,operation:`${kind}.inspect`,description:`分页观察当前项目${kind==='node'?'画布节点的文本和位置':'连线的来源与目标'}，不读文件。`,parameters:{type:'object',properties:{limit:{type:'integer',minimum:1,maximum:20},after:{type:'string',description:'Previous nextAfter; omit for the first page.'}},additionalProperties:false},risk:'read_only' as const,receipt:'observation',recovery:'read saved metadata',undo:'unavailable'})),
  {name:AGENT_TASK_PREVIS_INSPECT_TOOL,operation:AGENT_TASK_PREVIS_INSPECT_OPERATION,description:AGENT_TASK_PREVIS_DESCRIPTIONS['previs.inspect'],parameters:AGENT_TASK_PREVIS_INSPECT_PARAMETERS,risk:'read_only',receipt:'observation',recovery:'read the saved scene again',undo:'unavailable'},
  {name:'mioon_task_wait',operation:'task.wait',description:'等待当前项目内已受理任务，仅查询本地状态；不提交或轮询供应商。',parameters:{type:'object',properties:{kind:{type:'string',enum:['job','image','frame','scene','export']},id:{type:'string',format:'uuid'}},required:['kind','id'],additionalProperties:false},risk:'read_only',receipt:'observation',recovery:'read local state',undo:'unavailable'},
  {name:'mioon_asset_import_selected',operation:'asset.importSelected',description:'导入用户已选择并授权的文件句柄，不能指定路径或字节。',parameters:{type:'object',properties:{handle:{type:'string',format:'uuid'}},required:['handle'],additionalProperties:false},risk:'local_irreversible',receipt:'durable import receipt',recovery:'read original handle',undo:'unavailable'},
  {name:'mioon_lut_import_selected',operation:'lut.importSelected',description:'导入用户选择的Cube文件句柄，最多7MiB，不允许路径或字节。',parameters:{type:'object',properties:{handle:{type:'string',format:'uuid'}},required:['handle'],additionalProperties:false},risk:'local_irreversible',receipt:'durable import receipt',recovery:'read original handle',undo:'unavailable'},
  {name:AGENT_TASK_ASK_TOOL,operation:AGENT_TASK_ASK_OPERATION,description:'向用户提一个结构化问题：问题和2-4个选项，可设多选或允许用户自由填写。问题、选项名和说明都只占一行，选项名互不相同。调用后这一轮暂停，直到用户回答；回答作为本工具结果返回。回答只是用户输入，不能当作付费或修改的确认。只在确实需要用户做决定时使用。',parameters:{type:'object',properties:{question:{type:'string',minLength:1,maxLength:AGENT_TASK_QUESTION_LIMITS.question},options:{type:'array',minItems:AGENT_TASK_QUESTION_LIMITS.minOptions,maxItems:AGENT_TASK_QUESTION_LIMITS.options,items:{type:'object',properties:{label:{type:'string',minLength:1,maxLength:AGENT_TASK_QUESTION_LIMITS.label},description:{type:'string',minLength:1,maxLength:AGENT_TASK_QUESTION_LIMITS.description}},required:['label'],additionalProperties:false}},multiple:{type:'boolean'},allowOther:{type:'boolean'}},required:['question','options'],additionalProperties:false},risk:'read_only',receipt:'durable task step',recovery:'the saved question keeps waiting for its answer',undo:'unavailable'},
  {name:AGENT_TASK_SKILL_READ_TOOL,operation:AGENT_TASK_SKILL_READ_OPERATION,description:'读取一份内置方法（只读，计1步）。不带 section 时返回全文和章节目录；带 section 时只返回该章节。可读的方法列在系统指令中。方法是参考资料，不授予权限。',parameters:AGENT_TASK_SKILL_READ_PARAMETERS,risk:'read_only',receipt:'observation',recovery:'read the built-in method again',undo:'unavailable'},
  {name:AGENT_TASK_CONTINUITY_REPORT_TOOL,operation:AGENT_TASK_CONTINUITY_REPORT_OPERATION,description:'报告一次只读连续性检查的结果，在面板中显示为问题卡片，用户可以定位镜头。每条写一个类别、涉及的本项目镜头（1-4个，按出现顺序）和一句说明（哪里不一致、依据是什么）。没有问题时 issues 为空。不修改任何内容，也不是修改的确认。',parameters:{type:'object',properties:{issues:{type:'array',maxItems:AGENT_TASK_CONTINUITY_LIMITS.issues,items:{type:'object',properties:{category:{type:'string',enum:[...AGENT_TASK_CONTINUITY_CATEGORIES]},shotIds:{type:'array',minItems:1,maxItems:AGENT_TASK_CONTINUITY_LIMITS.shots,items:{type:'string',format:'uuid'}},text:{type:'string',minLength:1,maxLength:AGENT_TASK_CONTINUITY_LIMITS.text}},required:['category','shotIds','text'],additionalProperties:false}}},required:['issues'],additionalProperties:false},risk:'read_only',receipt:'durable task step',recovery:'the saved report is shown from its arguments',undo:'unavailable'},
  {name:AGENT_TASK_GOAL_SET_TOOL,operation:AGENT_TASK_GOAL_SET_OPERATION,description:'声明本轮用户提出的可判定目标：时长与容差、时间线格式、导出参数、剪辑数、字幕数、镜头数或生成完成。conditions 最多20条，空数组清空本轮目标，最后一次有效设置覆盖之前的设置。只记录待检查条件，不修改项目，不授予权限，也不是用户确认。',parameters:AGENT_TASK_GOAL_SET_PARAMETERS,risk:'read_only',receipt:'durable task step',recovery:'use the last valid completed goal declaration in this run',undo:'unavailable'},
  {name:AGENT_TASK_TOOLS_LOAD_NAME,operation:AGENT_TASK_TOOLS_LOAD_OPERATION,description:AGENT_TASK_TOOLS_LOAD_DESCRIPTIONS.en,parameters:AGENT_TASK_LEGACY_TOOLS_LOAD_PARAMETERS,risk:'read_only',receipt:'durable task step',recovery:'read completed tool loading steps; never repeat an unknown result',undo:'unavailable'},
 ];assertAgentTaskToolGroupCoverage(definitions);return definitions;};
/** Diagnostics retain their reviewed byte-level catalog. Conversation tools
 * expose AGENTS.md authority only through the host approval protocol. */
import {AGENT_TASK_FORMAT5_TOOLS_LOAD_PARAMETERS,FORMAT5_UNAVAILABLE_OPERATIONS} from './task-tool-groups-v2.ts';
import {applySequenceEditHistoryInside,isFormat5Project,readSequenceEditHistory} from '../sequence-edit.ts';
import {MIO_SEQUENCE_GROUP_OPERATIONS,mioSequenceEditSchemas} from '../../../contracts/src/mio-sequence.ts';
import {SEQUENCE_GENERATION_INPUT_LIMITS} from '../../../contracts/src/sequence-inspection.ts';
import type {MioSequenceAction,MioSequenceGroupOperation} from '../../../contracts/src/mio-sequence.ts';
import {previewMioSequenceAction,commitMioSequenceAction,prepareMioSequenceUndo,applyMioSequenceUndo} from '../format5-mio-sequence.ts';
import {sequenceEditAllocationSchema} from '../../../contracts/src/sequence-edit.ts';
import type {SequenceEditAllocation,SequenceEditReceipt} from '../../../contracts/src/sequence-edit.ts';
import {findSequenceEditReceipt,readSequenceEditHistoryEntry} from '../format5-editor-history.ts';
import {readFrozenFormat5GenerationInputs} from '../format5-reference-inputs.ts';
import type {MioSequencePlan,MioSequenceUndoPlan} from '../format5-mio-sequence.ts';
import {explainSequenceEditFailure,MioSequencePreviewRejection,sequenceEditCommitError,SequenceEditCommitRejection} from '../format5-sequence-preview-errors.ts';
export const listAgentTaskTools=(frameTransaction=false,format5=false):AgentTaskToolDefinition[]=>{
 const definitions=listDiagnosticAgentTaskTools().filter(tool=>tool.operation!=='project.notes.set').map(tool=>{
  if(tool.name===AGENT_TASK_TOOLS_LOAD_NAME)return {...tool,parameters:format5?AGENT_TASK_FORMAT5_TOOLS_LOAD_PARAMETERS:frameTransaction?AGENT_TASK_FORMAT4_TOOLS_LOAD_PARAMETERS:AGENT_TASK_TOOLS_LOAD_PARAMETERS};
  // The scene may name a subject per mannequin/prop only in a format-5
  // project; formats 3/4 keep the frozen reviewed tool shape (and fingerprints).
  if(format5&&tool.operation==='previs.scene.set')return {...tool,parameters:AGENT_TASK_FORMAT5_PREVIS_SCENE_PARAMETERS};
  if(frameTransaction&&tool.operation.startsWith('previs.thumbnail.'))return {...tool,parameters:AGENT_TASK_FORMAT4_THUMBNAIL_SCHEMAS[tool.operation]};
  if(frameTransaction&&tool.operation===FRAME_SET){
   const parameters=tool.parameters as {properties:Value};
   return {...tool,description:frameSetDescription,parameters:{...parameters,properties:{...parameters.properties,presetId:{type:'string',enum:framePresetIds}}}};
  }
  return tool;
 });
 definitions.push({name:'mioon_project_rules_set',operation:'project.rules.set',description:'提议修改当前项目 AGENTS.md 规范。expectedHash 是刚读取的原文件 SHA-256（不存在时为 null），proposedText 是完整新内容，最多8192 UTF-8字节。宿主展示原文与修改并始终等待用户审批。规范不是授权，修改只从下一轮用户请求生效。',parameters:{type:'object',properties:{expectedHash:{anyOf:[{type:'string',minLength:64,maxLength:64,pattern:'^[a-f0-9]{64}$'},{type:'null'}]},proposedText:{type:'string',maxLength:8192}},required:['expectedHash','proposedText'],additionalProperties:false},risk:'local_irreversible',receipt:'durable rules publication intent and original approval',recovery:'inspect the same request; never repeat uncertain publication',undo:'unavailable'});
 definitions.push({name:MIO_PROJECT_MEDIA_LIST_TOOL,operation:MIO_PROJECT_MEDIA_LIST_OPERATION,description:'分页列出当前项目目录内的文件夹和媒体元信息，仅返回相对名称、类型、大小和时长。directory 默认为项目根目录的空串，可用返回的文件夹名导航；只读有界文件头及当前页时长，不递归、解码、采样、全读、哈希、写缓存或导入。',parameters:{type:'object',properties:{directory:{type:'string',maxLength:MIO_PROJECT_MEDIA_LIMITS.pathBytes,description:'Project-relative directory; omit or use an empty string for the project root. No absolute paths, dot entries or parent traversal.'},limit:{type:'integer',minimum:1,maximum:MIO_PROJECT_MEDIA_LIMITS.maxLimit},cursor:{type:'string',minLength:1,maxLength:MIO_PROJECT_MEDIA_LIMITS.cursorBytes,pattern:'^[A-Za-z0-9_-]+$'}},additionalProperties:false},risk:'read_only',receipt:'observation',recovery:'read the retained metadata result; never rescan while rebuilding a request',undo:'unavailable'});
 definitions.push({name:MIO_PROJECT_FILE_IMPORT_TOOL,operation:MIO_PROJECT_FILE_IMPORT_OPERATION,description:'将当前项目目录内的媒体文件登记为素材。path 仅接受可见项目相对路径，不能读取项目外或未完成发布的文件；按本地可撤销档执行，撤销只移除本步骤新建、未改过且零消费者的登记，始终保留文件和审计。',parameters:{type:'object',properties:{path:{type:'string',minLength:1,maxLength:MIO_PROJECT_MEDIA_LIMITS.pathBytes},name:{type:'string',minLength:1,maxLength:200}},required:['path'],additionalProperties:false},risk:'local_reversible',receipt:'S1 original-request registration and atomic task step',recovery:'look up the original request; never repeat an unknown import',undo:'remove only this unchanged unconsumed new registration'});
 definitions.push({name:'mioon_asset_import',operation:'asset.import',description:'导入当前项目相对路径的媒体，或用户本轮已选择的文件句柄。source 为 project_file 时提供 path，可选 name；为 selected 时提供 handle。不能传入字节、绝对路径或扩大文件访问范围。',parameters:{type:'object',oneOf:[
  {type:'object',properties:{source:{const:'project_file'},path:{type:'string',minLength:1,maxLength:MIO_PROJECT_MEDIA_LIMITS.pathBytes},name:{type:'string',minLength:1,maxLength:200}},required:['source','path'],additionalProperties:false},
  {type:'object',properties:{source:{const:'selected'},handle:{type:'string',format:'uuid'}},required:['source','handle'],additionalProperties:false},
 ]},risk:'local_irreversible',receipt:'original bounded import receipt',recovery:'inspect the retained source request; never repeat an unknown import',undo:'only project-file registrations are compensable'});
 if(format5){
  definitions.push({name:'mioon_sequence_edit',operation:'sequence.tool.edit',description:'执行格式 5 基础序列动作：连接/断开/插入/删除节点、成片内重排/移除/切开/跟随锁定/切开后复制挪动（9 个）。其余动作按需加载：mioon_sequence_board_edit（画板对象）、mioon_sequence_reference_edit（素材引用线）、mioon_sequence_subject_edit（主体绑定与主体卡）、mioon_sequence_previs_edit（预演）、mioon_sequence_timeline_edit（画幅/场景切开/字幕/轨道/素材入轨/剪辑里生成）、mioon_sequence_clip_edit（片段属性）。服务器预览 envelope 后按审批提交；模型不提供 envelope、ID 或回执。',parameters:AGENT_TASK_TOOL_SCHEMAS['sequence.tool.edit'],risk:'local_reversible',receipt:'durable sequence receipt with impact counts',recovery:'read the sequence again; only retry the same request after an unknown result',undo:'Mio undo by actionId'},
  {name:'mioon_sequence_board_edit',operation:'sequence.tool.board',description:'按需加载的格式 5 画板动作：画板根/镜头创建、画布节点创建与更新、有界布局移动、归档恢复、复制。服务器预览 envelope 后按审批提交。',parameters:AGENT_TASK_TOOL_SCHEMAS['sequence.tool.board'],risk:'local_reversible',receipt:'durable sequence receipt with impact counts',recovery:'read the sequence again; only retry the same request after an unknown result',undo:'Mio undo by actionId'},
  {name:'mioon_sequence_reference_edit',operation:'sequence.tool.reference',description:'按需加载的格式 5 引用线动作：素材引用线连接、改角色、断开、整组排序（第一条参考图是主图）。服务器预览 envelope 后按审批提交。',parameters:AGENT_TASK_TOOL_SCHEMAS['sequence.tool.reference'],risk:'local_reversible',receipt:'durable sequence receipt with impact counts',recovery:'read the sequence again; only retry the same request after an unknown result',undo:'Mio undo by actionId'},
  {name:'mioon_sequence_subject_edit',operation:'sequence.tool.subject',description:'按需加载的格式 5 主体动作：主体绑定创建/跟随锁定/断开/恢复、主体卡建卡/删卡。服务器预览 envelope 后按审批提交。',parameters:AGENT_TASK_TOOL_SCHEMAS['sequence.tool.subject'],risk:'local_reversible',receipt:'durable sequence receipt with impact counts',recovery:'read the sequence again; only retry the same request after an unknown result',undo:'Mio undo by actionId'},
  {name:'mioon_sequence_previs_edit',operation:'sequence.tool.previs',description:'按需加载的格式 5 预演动作：预演节点新建、预演场景保存（人偶/道具可带主体）。服务器预览 envelope 后按审批提交。',parameters:AGENT_TASK_TOOL_SCHEMAS['sequence.tool.previs'],risk:'local_reversible',receipt:'durable sequence receipt with impact counts',recovery:'read the sequence again; only retry the same request after an unknown result',undo:'Mio undo by actionId'},
  {name:'mioon_sequence_timeline_edit',operation:'sequence.tool.timeline',description:'按需加载的时间线动作：画幅切换、按场景切开、字幕增改删、台词增改删、轨道增改、素材入轨（assetRange 可用 asset.range.get 的 30 fps 素材范围）、分离声音、在剪辑里生成（每次确认费用）、片段变速和定格。剪辑帧号按 timeline.inspect 的项目帧率换算。首次添加片段或字幕前可用 fps-set 选择 24、25、30 或 60 fps。旧项目首次变速、定格或改帧率需要由用户确认升级。宿主先备份并升级项目，再执行已确认的剪辑操作。',parameters:AGENT_TASK_TOOL_SCHEMAS['sequence.tool.timeline'],risk:'local_reversible',receipt:'durable sequence receipt with impact counts',recovery:'read the original request and its receipts; do not repeat an unknown result',undo:'Mio undo by actionId'},
  {name:'mioon_sequence_clip_edit',operation:'sequence.tool.clip',description:'按需加载的格式 5 片段动作：变换/转场/增益/淡入淡出/颜色/音频角色/音量包络/名称、兼容素材替换、主轨片段复制成新镜头。主轨镜头替换需指定该镜头拥有或已采纳的版本。服务器预览 envelope 后按审批提交。',parameters:AGENT_TASK_TOOL_SCHEMAS['sequence.tool.clip'],risk:'local_reversible',receipt:'durable sequence receipt with impact counts',recovery:'read the sequence again; only retry the same request after an unknown result',undo:'Mio undo by actionId'},
  {name:'mioon_sequence_undo',operation:'sequence.tool.undo',description:'撤销当前 Mio 自己的一步格式 5 动作。只在本步仍是历史栈顶时生效；游标变化返回冲突，不会重复补偿。用户 Ctrl+Z 与 Mio 撤销共用逆补丁验证。',parameters:AGENT_TASK_TOOL_SCHEMAS['sequence.tool.undo'],risk:'local_reversible',receipt:'durable sequence receipt',recovery:'read sequence/history again',undo:'unavailable'});
  // FR-G: one format-5 clip's current sound becomes a new project audio asset.
  // Local background task: observe with task.wait (kind export) or export.get.
  definitions.push({name:'mioon_clip_audio_export',operation:'clip.audio.export',description:'把格式 5 片段当前范围的声音另存为一个新的音频素材：源声音是 AAC 时直接拷贝，其他编码按导出音频设置转成 AAC。后台本地任务，可在任务中心查看进度、取消；完成后用 task.wait（kind 为 export）等结果并在素材库查看新素材。原素材和片段不变，不联网、不调用模型、不付费。',parameters:AGENT_TASK_TOOL_SCHEMAS['clip.audio.export'],risk:'local_irreversible',receipt:'durable local task record with portable source provenance',recovery:'read the original request/task row; never start a second task for the same request',undo:'unavailable; retry a failed task under a new request id'});
  definitions.push({name:'mioon_sequence_board_get',operation:'sequence.board.get',description:'只读读取格式 5 画板挂载投影：时间线与同步修订、当前成片链是否与主轨一致、可恢复的归档画板行；不规划、不写回执。',parameters:AGENT_TASK_TOOL_SCHEMAS['sequence.board.get'],risk:'read_only',receipt:'observation',recovery:'read the board again',undo:'unavailable'});
  definitions.push({name:'mioon_sequence_inspect',operation:'sequence.inspect',description:'按根分页只读格式 5 顺序链、片段组、实际/画板版本、状态、锚、游离节点和差异；同一快照标识续页，不写画板、时间线、回执或历史。',parameters:AGENT_TASK_TOOL_SCHEMAS['sequence.inspect'],risk:'read_only',receipt:'observation',recovery:'read the saved sequence again; the snapshot cursor must match',undo:'unavailable'});
  definitions.push({name:'mioon_sequence_generation_inputs_get',operation:'sequence.generation-inputs.get',description:`只读查看一个镜头在当前生成服务下的实际生成输入：模式、每条引用线的角色/来源/顺序/主体版本、服务不支持的原因、主图和用到几项；最多 ${SEQUENCE_GENERATION_INPUT_LIMITS.entries} 条。connectionId/configurationRevision/modelEntryId 必须三个一起给，省略表示还没选服务。不写项目、任务、回执或历史。`,parameters:AGENT_TASK_TOOL_SCHEMAS['sequence.generation-inputs.get'],risk:'read_only',receipt:'observation',recovery:'read the projection again after the board or service selection changes',undo:'unavailable'});
  for(const operation of MIO_FCP_EXPORT_OPERATIONS){
   const risk=tierByOperation.get(operation)!;
   definitions.push({name:`mioon_${operation.replaceAll('.','_')}`,operation,description:MIO_FCP_EXPORT_DESCRIPTIONS[operation],
    parameters:operation==='export.fcpxml.start'?AGENT_TASK_FCP_EXPORT_START_PARAMETERS:AGENT_TASK_TOOL_SCHEMAS[operation],
    risk,receipt:risk==='read_only'?'observation':'durable task step',recovery:'observe the same export; never duplicate an unknown export',undo:'unavailable'});
  }
  // C+A: the format-5 directory no longer lists legacy entries that the gate
  // rejects. The reviewed unavailable table stays for parity and UI reasons.
  for(let index=definitions.length-1;index>=0;index--)if(FORMAT5_UNAVAILABLE_OPERATIONS[definitions[index]!.operation]!==undefined)definitions.splice(index,1);
 }
 if(frameTransaction&&!format5)for(const operation of mioCanvasCopyOperations){
  definitions.push({name:`mioon_${operation.replaceAll('.','_')}`,operation,description:operation==='canvas.copy.snapshot'?'复制当前画板的明确选区，返回本窗口内可粘贴的快照句柄。':operation==='canvas.paste'?'把本窗口复制快照粘贴到指定视口内，可以整体撤销。':'为当前明确选区创建副本，可以整体撤销。',
   parameters:AGENT_TASK_TOOL_SCHEMAS[operation],risk:operation==='canvas.copy.snapshot'?'read_only':'local_reversible',receipt:'atomic canvas step',recovery:'inspect retained completion; never repeat unknown paste',undo:operation==='canvas.copy.snapshot'?'unavailable':'single canvas compensation'});
 }
 if(frameTransaction&&!format5)for(const operation of mioCanvasOperations){
  definitions.push({name:mioCanvasToolName(operation),operation,description:canvasToolDescriptions[operation],parameters:AGENT_TASK_TOOL_SCHEMAS[operation],risk:'local_reversible',receipt:'atomic task step and canvas change',recovery:'inspect the original task step; never repeat unknown execution',undo:'reverse only this canvas edit'});
 }
 assertAgentTaskToolGroupCoverage(definitions);return definitions;
};

function withoutMockProvider(schema:unknown):unknown{
 if(!object(schema)||!object(schema.properties)||!object(schema.properties.providerId))throw Error('The generation tool must declare provider IDs');
 const {properties}=schema,providerId=schema.properties.providerId;
 if(typeof providerId.const==='string'&&providerId.const!=='mock')return schema;
 if(!Array.isArray(providerId.enum))throw Error('The generation tool must declare a provider enum');
 return {...schema,properties:{...properties,providerId:{...providerId,enum:providerId.enum.filter(id=>id!=='mock')}}};
}

function withoutMockGeneration(tool:AgentTaskToolDefinition):AgentTaskToolDefinition{
 if(tool.operation==='image.generate'){
  const parameters=tool.parameters;
  if(!object(parameters)||!Array.isArray(parameters.anyOf))throw Error('The image tool must declare generation and edit branches');
  return {...tool,description:'通过已配置的服务生成图像。官方 OpenAI 可选择单张项目内 PNG 作为编辑来源，原图保留。新请求须先准备 review 并批准；不自动替换镜头、引用或时间线',parameters:{...parameters,anyOf:parameters.anyOf.map(withoutMockProvider)}};
 }
 if(tool.operation==='generation.submit'){
  const parameters=withoutMockProvider(tool.parameters);
  if(!object(parameters)||!object(parameters.properties)||!object(parameters.properties.parameters)||!object(parameters.properties.parameters.properties))throw Error('The video tool must declare generation settings');
  const settings=parameters.properties.parameters,fields={...parameters.properties.parameters.properties};
  delete fields.scenario;
  delete fields.delayMs;
  return {...tool,description:'使用已配置的供应商提交镜头生成，原请求可以读取已保存回执。先查询可用服务和模型；提交遵循付费确认设置',parameters:{...parameters,properties:{...parameters.properties,parameters:{...settings,properties:fields}}}};
 }
 return tool;
}

export function listAgentTaskToolsForChannel(mockAllowed:boolean,{diagnostic=false,frameTransaction=false,format5=false}:{diagnostic?:boolean;frameTransaction?:boolean;format5?:boolean}={}):AgentTaskToolDefinition[]{
 const tools=diagnostic?listDiagnosticAgentTaskTools():listAgentTaskTools(frameTransaction,format5);
 return mockAllowed?tools:tools.map(withoutMockGeneration);
}

export function createAgentTaskTools({store,services,policyStore=testProjectAppLibrary(store)?.agentPolicy,journal:injectedJournal,rules:injectedRules,projectMedia,projectImport,withFormatUpgrade}:{store:Store;rules?:MioProjectRules;projectMedia?:MioProjectMediaPort;projectImport?:MioProjectImportPort;services:OrdinaryServices;policyStore?:AgentPolicyStore;journal?:AgentTaskJournal;withFormatUpgrade?:<T>(run:()=>T)=>T}){
 assertProjectStore(store);
 const frameProject=usesTimelineFrameTransaction(store.db);
 const format5=isFormat5Project(store);
 const canvasCopy=frameProject&&isProjectStore(store)?createMioCanvasCopy(store):null;
 const catalogProfile=format5?'format5':frameProject?'format4':'native';
 const {generationAvailability}=services;
 const list=()=>listAgentTaskToolsForChannel(generationAvailability.mockAllowed,{frameTransaction:frameProject,format5});
 const diagnosticList=()=>{const base=listAgentTaskToolsForChannel(generationAvailability.mockAllowed,{diagnostic:true});
  if(!format5)return base;
  const sequenceOnly=listAgentTaskTools(false,true).filter(tool=>['sequence.tool.edit','sequence.tool.undo',
    ...MIO_SEQUENCE_GROUP_OPERATIONS.filter(operation=>operation!=='sequence.tool.edit'),
    'sequence.inspect','sequence.board.get','sequence.generation-inputs.get'].includes(tool.operation));
  return [...base,...sequenceOnly];};
 function generationServiceIssue({operation,input}:PreparedAgentTaskTool):typeof GENERATION_SERVICE_UNAVAILABLE|'IMAGE_SETTINGS_SELECTION_REQUIRED'|undefined{
  if(operation!=='generation.submit'&&operation!=='image.generate')return;
  if(input.providerId==='mock')return generationAvailability.mockAllowed?undefined:GENERATION_SERVICE_UNAVAILABLE;
  const provider=typeof input.providerId==='string'?input.providerId:undefined;
  if(operation==='image.generate'&&provider==='openai-compatible'&&generationAvailability.imageSelectionRequired())return 'IMAGE_SETTINGS_SELECTION_REQUIRED';
  if(!(operation==='generation.submit'?generationAvailability.video(provider):generationAvailability.image(provider)))return GENERATION_SERVICE_UNAVAILABLE;
 }
 const testApplication=testProjectAppLibrary(store);
 const rules=injectedRules??(isProjectStore(store)&&testApplication?createMioProjectRules({store,application:testApplication}):undefined);
 const {db}=store;
 const importRoot=storeDirectories(store).localDir,importDirectory='imports';
 const journal=injectedJournal??(policyStore?createMioProjectJournal(store,policyStore):createMioJournal(store,{policy:()=>{throw Object.assign(Error('Mio policy was not supplied to the tool journal'),{code:'AGENT_TASK_STORAGE_UNAVAILABLE'});},assembly:createMioAssembly(createMioRecords(store))}));
 // Mio reads back a previs node it created or saved the way it reads one, with framing.
 function taskResult(prepared:PreparedAgentTaskTool,value:unknown,requestId:string):AgentTaskJson{
  const {operation,projectId}=prepared;
  if(prepared.frameTransaction){
   const prior=prepared.before[key('timeline',projectId)]?.value,before=timelineOutputPreset(prior);
   const after=timelineOutputPreset(value);
   if(!before||!after||!object(value)||value.id!==prior?.timelineId||!Array.isArray(value.clips)||!isTimelineMutationResponse(operation,{...prepared.input,projectId,requestId},value))fail('AGENT_TASK_INVALID_TOOL_RESULT','画框修改没有返回与本次请求匹配的结果');
   return json({timelineId:value.id,revision:value.revision,before:{presetId:before.id,width:before.width,height:before.height},
    after:{presetId:after.id,width:after.width,height:after.height},affectedClips:value.clips.length});
  }
  if(previsWrite(operation)&&isPrevisNodeRecord(value)&&value.projectId===projectId)return previsTaskView(store,projectId,value);
  const projected=transactionResult(operation,projectId,value);
  if(operation==='generation.submit'){
   const freeze=readFrozenFormat5GenerationInputs(toolProperty(value,'snapshot'));
   if(freeze)return {...(object(projected)?projected:{value:projected}),referenceInputs:{mode:freeze.mode,
    used:freeze.entries.filter(entry=>entry.status==='used').map(entry=>({role:entry.role,assetId:entry.assetId})),
    unsupported:freeze.entries.filter(entry=>entry.status==='unsupported').map(entry=>({role:entry.role,assetId:entry.assetId,reason:entry.reason??'UNSUPPORTED'}))}};
  }
  if(!hasGenerationAspectSource(prepared))return projected;
  const aspectRatio=readGenerationAspectResponseRatio({...prepared.input,requestId},value,projectId);
  if(!aspectRatio||!object(projected))fail('AGENT_TASK_INVALID_TOOL_RESULT','生成回执没有返回与本次请求匹配的画幅');
  return {...projected,aspectRatio};
 }
 const preparedOrigins=new WeakMap<AgentTaskEffectOrigin,PreparedAgentTaskTool>();
 const backgroundOrigins=new WeakSet<AgentTaskEffectOrigin>();
 const transactionSnapshots=new WeakMap<AgentTaskEffectOrigin,Snapshot>();
 const transactionCounts=new WeakMap<AgentTaskEffectOrigin,number>();
 const removeFence=registerStoreTransactionFence(db,()=>{const origin=taskEffectOrigin();if(!origin)return;if(!origin.recorded)origin.beforeEffect();if(origin.operation===MIO_PROJECT_FILE_IMPORT_OPERATION)return;transactionSnapshots.set(origin,snapshot(store,origin.projectId));transactionCounts.set(origin,Number(db.prepare('SELECT total_changes() AS n').get()!.n));});
 const removeObserver=registerStoreTransactionObserver(db,result=>{
  const origin=taskEffectOrigin();if(origin?.operation===MIO_PROJECT_FILE_IMPORT_OPERATION)return;
  const active=origin?preparedOrigins.get(origin):undefined,before=origin?transactionSnapshots.get(origin):undefined;if(!origin||!active||!before||origin.projectId!==active.projectId)return;
  const after=snapshot(store,active.projectId),backgroundGeneration=backgroundOrigins.has(origin)&&active.operation==='generation.submit',captured=changes({...active,before},after,{backgroundGeneration});
  // Cost uncertainty is audit evidence even when only a scheduling field was
  // updated. Keep it independent of the filtered business-change projection.
  const uncertain=captured.some(change=>Array.isArray(change.after)&&change.after.some(entry=>object(entry)&&object(entry.value)&&['submission_unknown','outcome_unknown'].includes(String(entry.value.status??entry.value.state))))||backgroundGeneration&&Object.values(after).some(entry=>entry.kind==='job'&&entry.value.requestId===origin.requestId&&entry.value.status==='submission_unknown');
  if(uncertain){const step=journal.step(origin.stepId);if(step.cost==='submitted')journal.updateStep(origin.runId,origin.stepId,{cost:'unknown'});}
  if(!captured.length){
   // Same-value local mutations can still commit a revision and immutable RPC
   // receipt. Their task receipt must share that transaction as well. Paid
   // review preparation and file-import intent markers are deliberately excluded.
   if(!origin.recorded&&active.risk==='local_reversible'&&Number(db.prepare('SELECT total_changes() AS n').get()!.n)>(transactionCounts.get(origin)??Number.MAX_SAFE_INTEGER)){origin.recordInside(taskResult({...active,before},result,origin.requestId),[]);origin.recorded=true;}
   return;
  }
  if(origin.recorded){if(!origin.appendChangesInside)throw Error('Late task changes require a durable origin recorder');origin.appendChangesInside(captured);}
  else{origin.recordInside(taskResult({...active,before},result,origin.requestId),captured);origin.recorded=true;}
 });
 const removeDispatchRecorder=setAgentTaskJobDispatchRecorder(db,binding=>{const step=journal.step(binding.stepId);if(step.cost!=='submitted')journal.updateStep(binding.runId,binding.stepId,{cost:'submitted'});});
 const removeTargetGate=setAgentTaskJobTargetGate(db,(binding,target)=>{
  let expected:AgentTaskTarget|undefined;
  try{
   assertAgentTaskBindingEffect(db,binding);
   const step=journal.step(binding.stepId),data=object(step.data)?step.data:{},
    executed=Array.isArray(data.executedTargets)?data.executedTargets as unknown as AgentTaskTarget[]:[],
    stepTargets=[...(step.targets??[]),...executed];
   expected=stepTargets.find(item=>item.kind===target.kind&&item.id===target.id);if(!expected)fail('AGENT_TASK_TARGET_CHANGED','后台结果没有此目标的修改权限');
   const ledger=journal.targetRevision(binding.projectId,target.kind,target.id),
    row=target.kind==='shot'?store.get('shots',target.id):undefined,
    rowRevision=object(row)&&Number.isSafeInteger(row.revision)?Number(row.revision):0;
   // A newly created target has no pre-effect ledger row until the domain
   // trigger runs. Its own row revision is the same monotonic identity; use it
   // only when the ledger is absent, never to bypass an existing revision.
   if(ledger===0&&rowRevision>0){if(rowRevision!==expected.revision)fail('AGENT_TASK_TARGET_CHANGED','后台结果没有此目标的修改权限');}
   else journal.assertTargets(binding.projectId,[expected]);
   return true;
  }catch(error){
   const failure=object(error)&&typeof error.code==='string'?error.code:'',targetFailure=failure==='AGENT_TASK_TARGET_CHANGED'||failure==='AGENT_TASK_TARGET_CLAIMED';
   const knownGate=isAgentTaskEffectBlocked(error)&&['AGENT_TASK_TARGET_SKIPPED','AGENT_TASK_STOPPED','AGENT_TASK_PAUSED','AGENT_TASK_CONSENT_REQUIRED','AGENT_TASK_SETTINGS_CHANGED','AGENT_TASK_APPROVAL_REQUIRED','AGENT_TASK_EFFECT_BLOCKED','AGENT_TASK_ABORTED','ABORT_ERR','AGENT_TASK_CLOSED','AGENT_TASK_READ_ONLY'].includes(failure);
   if(!targetFailure&&!knownGate)throw error;
   const run=journal.run(binding.runId),step=journal.step(binding.stepId),data=object(step.data)?step.data:{},sameOrigin=step.runId===run.id&&run.projectId===binding.projectId;
   const targets=(values:unknown):AgentTaskTarget[]=>Array.isArray(values)?values.flatMap(value=>{const parsed=agentTaskTargetSchema.safeParse(value);return parsed.success?[parsed.data]:[];}):[];
   const retainedReferences=data.referencedTargets===undefined&&step.toolCall?agentTaskExplicitTargets(step.toolCall.name,step.toolCall.arguments,run.projectId):targets(data.referencedTargets);
   const references=[target,...(step.targets??[]),...targets(data.dispatchApprovalTargets),...retainedReferences];
   const skipped=knownGate&&failure==='AGENT_TASK_TARGET_SKIPPED'&&sameOrigin&&references.some(reference=>run.skippedTargets?.some(item=>item.target.kind===reference.kind&&item.target.id===reference.id));
   const denied=knownGate&&failure==='AGENT_TASK_STOPPED'&&sameOrigin&&data.backgroundDenied===true,handled=skipped||denied;
   // Gate denial is never permission to select a target. Only actual target
   // conflicts create a conflict pause; handled selections retain their choice.
   const actual=targetFailure?(data.backgroundInvalidated===true?targets(data.conflictTargets):journal.conflictingTargets(binding.projectId,expected?[expected]:step.targets??[])):[];
   if(actual.length)journal.updateStep(binding.runId,step.id,{data:{...data,backgroundInvalidated:true,conflictTargets:json(actual)}});
   journal.appendEvent(binding.runId,handled?'background_selection_skipped':actual.length?'conflict':'background_selection_blocked',{stepId:binding.stepId,targetKind:target.kind,targetId:target.id,automaticSelectionSkipped:true,reason:handled?(skipped?'target_skipped':'background_denied'):failure});
   if(!handled&&run.status==='running')journal.transition(run.id,journal.run(run.id).revision,'paused',actual.length?(failure==='AGENT_TASK_TARGET_CLAIMED'?'editing':'conflict'):failure);return false;
  }
 });
 const removeJobOrigins=setAgentTaskJobOriginRunner(db,(binding,callback)=>{
  const origin:AgentTaskEffectOrigin={...binding,beforeEffect:()=>{},recorded:true,recordInside:()=>{throw Error('A worker cannot replace its acceptance receipt');},appendChangesInside:captured=>{journal.appendChangesInside(binding.runId,binding.stepId,captured);}};
  backgroundOrigins.add(origin);
  preparedOrigins.set(origin,{projectId:binding.projectId,operation:binding.operation,input:{requestId:binding.requestId},risk:'local_irreversible',targets:[],before:snapshot(store,binding.projectId)});
  return withTaskEffectOrigin(origin,callback);
 });
 const owned=(table:string,id:unknown,projectId:string):Value=>{
  if(typeof id!=='string')return fail('AGENT_TASK_INVALID_TARGET','工具目标无效');
  const row=db.prepare(`SELECT projectId FROM ${table} WHERE id=?`).get(id);if(!row||row.projectId!==projectId)return fail('AGENT_TASK_INVALID_TARGET','目标不属于当前项目');
  const record=store.get(table,id);if(!object(record))return fail('AGENT_TASK_INVALID_TARGET','工具目标无效');
  const kind=rowTables[table];
  if(kind&&archivedCanvasTarget(db,kind,id,record))return fail('AGENT_TASK_TARGET_CHANGED','画布目标已删除，请重新读取当前画布');
  return record;
 };
 const liveShotIds=(projectId:string):string[]=>db.prepare(`SELECT id FROM shots WHERE projectId=? AND ${canvasActiveCondition(db)} ORDER BY id`).all(projectId).map(row=>String(row.id));
 async function parameterFeedback({projectId,operation,input,beforeTargetRead}:{projectId:string;operation:string;input:unknown;beforeTargetRead?:(target:{kind:string;id:string})=>void}){
  operation=taskToolOperation(operation);if(operation===AGENT_TASK_ASK_OPERATION)return agentTaskQuestionFeedback(input);
  if(operation===AGENT_TASK_SKILL_READ_OPERATION)return agentTaskSkillReadFeedback(input);
  if(operation===AGENT_TASK_CONTINUITY_REPORT_OPERATION)return agentTaskContinuityFeedback(input,shotId=>db.prepare(`SELECT 1 FROM shots WHERE id=? AND projectId=? AND ${canvasActiveCondition(db)}`).get(shotId,projectId)!==undefined);
  if(operation===AGENT_TASK_GOAL_SET_OPERATION)return normalizeAgentTaskGoals(input)?null:{message:goalParameterMessage,issues:[{field:'conditions',reason:'invalid_value' as const}]};
  if(operation==='previs.scene.set'&&object(input)){
   rejectHostFields(input);
   // The current scene only adds the size check after exports are kept.
   let current:PrevisScene|undefined;
   if(typeof input.nodeId==='string'){beforeTargetRead?.({kind:'node',id:input.nodeId});const node=store.get('nodes',input.nodeId);if(isPrevisNodeRecord(node)&&node.projectId===projectId&&!isCanvasArchived(db,'nodes',input.nodeId))current=node.scene;}
   return agentTaskPrevisSceneFeedback(input,current);
  }
  if(operation!=='generation.submit'||!object(input))return null;
  rejectHostFields(input);
  for(const target of agentTaskExplicitTargets(operation,input,projectId))beforeTargetRead?.(target);
  owned('shots',input.shotId,projectId);
  // RI-a: on a format-5 project the board reference lines own generation inputs.
  if(format5&&(Object.hasOwn(input,'videoInput')||Object.hasOwn(input,'subjectVersionId')))
   return {message:'格式 5 的生成输入由画板引用线决定：先用 sequence 工具连接/改角色/断开引用线，再提交生成；不要直接传 videoInput 或 subjectVersionId。',
    issues:[{field:'videoInput',reason:'invalid_value' as const}]};
  let capabilities:unknown;
  if(typeof input.connectionId==='string'&&typeof input.modelEntryId==='string'){
   const connections:unknown=await services.call('video.connection.list',{});
   const connection=Array.isArray(connections)?connections.find(item=>object(item)&&item.connectionId===input.connectionId&&item.configurationRevision===input.configurationRevision&&item.providerId===input.providerId):undefined;
   if(object(connection)&&Array.isArray(connection.models)){
    const model=connection.models.find(item=>object(item)&&object(item.entry)&&item.entry.id===input.modelEntryId&&(input.model===undefined||item.entry.modelId===input.model));
    if(object(model))capabilities=model.capabilities;
   }
  }
  return agentTaskParameterFeedback({operation,input,capabilities});
 }
  function prepareMioSequence(operation:MioSequenceGroupOperation|'sequence.tool.undo',projectId:string,input:unknown,
   locale?:AgentTaskLocale,stepId?:string,retainedSpeedPlan?:unknown):PreparedAgentTaskTool{
  if(!format5||!isProjectStore(store))fail('AGENT_TASK_TOOL_FORBIDDEN','格式 5 序列工具只用于当前格式 5 项目');
  if(projectId!==store.projectId)fail('AGENT_TASK_INVALID_TARGET','剪辑操作不属于当前项目');
  const before=snapshot(store,projectId);
  const targets:AgentTaskTarget[]=[];
  // Sequence endpoints share a board ID space, but shot and node revisions
  // are tracked under their storage kinds.
  const boardTargetKind=(id:string)=>before[key('shot',id)]?'shot':'node';
  const add=(kind:string,id:unknown,missing?:{code:string;reason?:string})=>{
   if(typeof id!=='string')return;
   const found=before[key(kind,id)];
   if(!found){
    if(missing){
     const failure=explainSequenceEditFailure({ok:false,ids:[id],...missing},locale);
     if(failure.message)throw new MioSequencePreviewRejection(failure.code,failure.message,409,
       {ids:failure.ids,messageKey:failure.messageKey,...(failure.reason?{reason:failure.reason}:{})});
    }
    fail('AGENT_TASK_INVALID_TARGET','目标不属于当前项目或已删除');
   }
   if(!targets.some(target=>target.kind===kind&&target.id===id))targets.push({kind,id,revision:readRevision(store,projectId,kind,id)});
  };
  if(operation!=='sequence.tool.undo'){
   const schema=mioSequenceEditSchemas[operation as MioSequenceGroupOperation];
   const parsed=schema.safeParse(input);
   if(!parsed.success)fail('VALIDATION_ERROR','序列动作参数无效：只接受列出的动作和目标字段');
   const action=parsed.data as MioSequenceAction;
   const missingClip=['split','trim','reorder','remove','copy-move','copy-as-new-shot'].includes(action.kind)?{code:'CLIP_NOT_FOUND'}:undefined;
   const missingNode=action.kind==='connect'||action.kind==='delete-node'?{code:'MISSING_NODE'}:undefined;
   if('clipId' in action)add('timeline_clip',action.clipId,missingClip);
   if('beforeClipId' in action&&action.beforeClipId)add('timeline_clip',action.beforeClipId,missingClip);
   if('fromId' in action){add(boardTargetKind(action.fromId),action.fromId,missingNode);add(boardTargetKind(action.toId),action.toId,missingNode);}
   if('nodeId' in action)add('node',action.nodeId,missingNode);
   if(action.kind==='board-shot-update')add('shot',action.shotId);
   if(action.kind==='board-node-update')add('node',action.nodeId);
   if(action.kind==='board-restore'||action.kind==='board-duplicate')
    for(const target of action.targets)add(target.kind,target.id);
   if(action.kind==='clip-properties')for(const edit of action.edits)add('timeline_clip',edit.clipId);
   if(action.kind==='replace-source')add('asset',action.assetId);
   if(action.kind==='dialogue')add('shot',action.shotId);
   if(action.kind==='fps-set')add('timeline',projectId);
   if(action.kind==='board-layout-move')for(const move of action.moves)add(before[key('shot',move.nodeId)]?'shot':'node',move.nodeId);
   if(action.kind==='subtitles')for(const edit of action.edits)if(edit.kind!=='add')add('timeline_subtitle',edit.cueId);
   if(action.kind==='subject-binding'){
    if(action.edit.kind==='create'){add('shot',action.edit.shotId);add('subject',action.edit.subjectId);}
    else add('subject_binding',action.edit.bindingId);
   }
   if(action.kind==='reference-attach'){add('node',action.sourceNodeId);add('shot',action.shotId);}
   if(action.kind==='reference-set-role'||action.kind==='reference-detach'){add('edge',action.edgeId);add('shot',action.shotId);}
   if(action.kind==='reference-reorder'){add('shot',action.shotId);for(const edgeId of action.edgeIds)add('edge',edgeId);}
   if(action.kind==='insert-asset'){
    add('asset',action.assetId,{code:'INVALID_MEDIA',reason:'ASSET_NOT_FOUND'});
    if(action.trackId)add('timeline_track',action.trackId,{code:'INVALID_TRACK_TARGET',reason:'TRACK_NOT_FOUND'});
   }
   if(action.kind==='subject-card-create')add('subject',action.subjectId);
   if(action.kind==='subject-card-delete')add('node',action.nodeId);
   if(action.kind==='previs-scene-set')add('node',action.nodeId);
   if(action.kind==='generate'&&action.placement.kind==='main'&&action.placement.beforeClipId)add('timeline_clip',action.placement.beforeClipId);
   const speed=action.kind==='clip-speed'||action.kind==='freeze-frame';
   const needsFormatUpgrade=(speed||action.kind==='fps-set')&&timelineStorageFormat(store.db,'project')===FORMAT5_PROJECT_SCHEMA_VERSION;
   const requestId=((speed||needsFormatUpgrade||action.kind==='copy-as-new-shot')&&stepId) || randomUUID();
   let formatUpgrade:MioFormatUpgradeEvidence|undefined;
   if(needsFormatUpgrade){
    const preview=previewFormat6OnDemand(store);
    if(!preview)fail('AGENT_TASK_STATE_CONFLICT','无法核对当前项目的升级预览');
    if(action.kind==='fps-set'){
     const reason=timelineFpsChangeEligibilityBlock(store,'edit');
     if(reason)throw new MioSequencePreviewRejection('TIMELINE_FPS_LOCKED','此时间线的帧率已固定。',409,{reason});
     if(before[key('timeline',projectId)]?.value.fps===action.fps)
      throw new MioSequencePreviewRejection('SEQUENCE_EDIT_NOOP','时间线已使用此帧率。',409,{});
     formatUpgrade={requestId,preview,action:{kind:'timeline-fps',fps:action.fps},...(locale?{locale}:{})};
     return {projectId,operation,input:parsed.data as unknown as Value,risk:'local_reversible',targets,before,
      forceApproval:true,formatUpgrade};
    }
    if(speed)formatUpgrade={requestId,preview,action,...(locale?{locale}:{})};
   }
   let allocation:SequenceEditAllocation|undefined;
   if(speed&&retainedSpeedPlan!==undefined){
    const retained=sequenceEditAllocationSchema.safeParse(object(retainedSpeedPlan)?retainedSpeedPlan.allocation:undefined);
    if(!retained.success)fail('AGENT_TASK_STORAGE_UNAVAILABLE','变速步骤的原分配无法验证');
    allocation=retained.data;
   }
   // Speed and copy keep the same identity during the initial preview and approval.
   const plan=previewMioSequenceAction(store,projectId,requestId,action,{origin:'mio',locale,
    ...(speed?{speedStep:{actionId:requestId,allocation}}:{}),...(formatUpgrade?{forFormatUpgrade:true}:{})});
   // A generate action creates a shot and a placeholder clip inside this same
   // step. They have no pre-edit target row, so record their identities for the
   // runtime to resolve after the effect; the job target gate then sees them.
   const generatedTargets:{kind:string;id:string}[]=[];
   if(action.kind==='generate')for(const clip of plan.envelope.allocation.clips){
    for(const target of [{kind:'shot',id:clip.nodeId},{kind:'timeline_clip',id:clip.clipId}])
     if(!generatedTargets.some(item=>item.kind===target.kind&&item.id===target.id))generatedTargets.push(target);
   }
   if(speed){
    const {mainTrackClipIds,otherTrackItemIds,subtitleCueIds}=plan.envelope.impact;
    for(const clipId of [...mainTrackClipIds,...otherTrackItemIds]){
     if(before[key('timeline_clip',clipId)])add('timeline_clip',clipId);
     else generatedTargets.push({kind:'timeline_clip',id:clipId});
    }
    for(const cueId of subtitleCueIds){
     if(before[key('timeline_subtitle',cueId)])add('timeline_subtitle',cueId);
     else generatedTargets.push({kind:'timeline_subtitle',id:cueId});
    }
   }
   // Copy, delete, split and anchor/subject changes always surface a stable
   // impact for the existing approval path; other actions inherit the tier.
   const forceApproval=['copy-move','copy-as-new-shot','remove','delete-node','insert','split','subject-binding','clip-properties','replace-source','dialogue',
    'format-set','fps-set','split-at-scenes','insert-asset','separate-sound','subtitles','board-root-create','board-shot-append','board-layout-move',
    'board-node-create','board-shot-update','board-node-update','board-restore','board-duplicate',
    'reference-attach','reference-set-role','reference-detach','reference-reorder',
    'subject-card-create','subject-card-delete','previs-create','generate','clip-speed','freeze-frame'].includes(action.kind);
   // A generate action submits a paid provider call through the sequence tool;
   // the step risk must be paid so the runtime requires the same per-call fee
   // confirmation as generation.submit instead of the local-reversible path.
   const risk:AgentTaskTier=action.kind==='generate'?'paid':'local_reversible';
   return {projectId,operation,input:parsed.data as unknown as Value,risk,targets,before,
     ...(forceApproval?{forceApproval:true}:{}),sequence:{plan,action:action.kind,summary:plan.summary,
      ...(speed?{speedPlan:{digest:plan.planDigest,allocation:plan.envelope.allocation}}:{})},
     ...(formatUpgrade?{formatUpgrade}:{}),
     ...(generatedTargets.length?{generatedTargets}:{})};
  }
  const parsed=mioSequenceEditSchemas['sequence.tool.undo'].safeParse(input);
  if(!parsed.success)fail('VALIDATION_ERROR','序列撤销参数无效：actionId 可选；省略时撤销栈顶 Mio 动作');
  const plan=prepareMioSequenceUndo(store,projectId,randomUUID(),parsed.data.actionId);
  return {projectId,operation,input:parsed.data as unknown as Value,risk:'local_reversible',targets,before,sequence:{plan,action:'undo'}};
 }
function prepare({projectId,operation,input,beforeTargetRead,toolLoadMode='names',canvasRequester,locale,retainedSpeedPlan}:{projectId:string;operation:string;input:unknown;beforeTargetRead?:(target:{kind:string;id:string})=>void;toolLoadMode?:AgentTaskToolLoadMode;canvasRequester?:MioCanvasRequester;locale?:AgentTaskLocale;retainedSpeedPlan?:unknown}):PreparedAgentTaskTool{
  operation=taskToolOperation(operation);
 if(isMioFcpExportOperation(operation)&&(!format5||!isProjectStore(store)||store.projectId!==projectId))fail('AGENT_TASK_TOOL_FORBIDDEN','Final Cut Pro 导出只用于当前格式 5 项目');
 if(isMioSequenceWriteOperation(operation)||operation==='sequence.tool.undo')return prepareMioSequence(operation as MioSequenceGroupOperation|'sequence.tool.undo',projectId,input,locale,canvasRequester?.stepId,retainedSpeedPlan);
 if(format5&&FORMAT5_UNAVAILABLE_OPERATIONS[operation])fail('AGENT_TASK_TOOL_FORBIDDEN',FORMAT5_UNAVAILABLE_OPERATIONS[operation]!);
  if(operation==='asset.import'){
   const parsed=mioAssetImportInputSchema.safeParse(input);
   if(!parsed.success)fail('VALIDATION_ERROR','请指定项目相对文件或用户已选择的句柄');
   return parsed.data.source==='project_file'
    ? prepare({projectId,operation:MIO_PROJECT_FILE_IMPORT_OPERATION,input:{path:parsed.data.path,...(parsed.data.name?{name:parsed.data.name}:{})},beforeTargetRead,toolLoadMode,canvasRequester,locale})
    : prepare({projectId,operation:'asset.importSelected',input:{handle:parsed.data.handle},beforeTargetRead,toolLoadMode,canvasRequester,locale});
  }
  if(isMioCanvasCopyOperation(operation)){
   if(!canvasCopy||!isProjectStore(store)||projectId!==store.projectId)fail('AGENT_TASK_TOOL_FORBIDDEN','复制粘贴需要当前格式 4 项目');
   const copy=canvasCopy.prepare(operation,input,beforeTargetRead);
   return {projectId,operation,input:copy.input as Value,risk:operation==='canvas.copy.snapshot'?'read_only':'local_reversible',targets:operation==='canvas.copy.snapshot'?[]:[...copy.targets],referencedTargets:[...copy.targets],before:{},canvasCopy:copy};
  }
  if(isProjectStore(store)&&operation==='project.notes.set')fail('AGENT_TASK_TOOL_FORBIDDEN','旧说明工具已停用，请改用必须审批的规范提议');
  if(isMioCanvasOperation(operation)){
   if(!frameProject||!isProjectStore(store)||projectId!==store.projectId)fail('AGENT_TASK_TOOL_FORBIDDEN','画布工具只用于当前格式 4 项目');
   const parsed=mioCanvasSchemas[operation].safeParse(input);
   if(!parsed.success)fail('VALIDATION_ERROR','请按对象类型和 ID 指定不重复的画布目标');
   const targets=parsed.data.targets;
   for(const target of targets??[])beforeTargetRead?.(target);
   const edit=operation==='canvas.layout'?{operation:'layout' as const,...(targets?{targets}:{})}:
    {operation:operation==='canvas.archive'?'archive' as const:'restore' as const,targets:targets??fail('VALIDATION_ERROR','请选择画布目标')};
   const canvas=prepareMioCanvasEdit(store,edit,canvasRequester);
   for(const target of canvas.targets)beforeTargetRead?.(target);
   const forceApproval=operation==='canvas.archive'&&(canvas.impact.versions>0||canvas.impact.clips>0);
   return {projectId,operation,input:parsed.data,risk:'local_reversible',targets:[...canvas.targets],before:{},canvas,...(forceApproval?{forceApproval:true}:{})};
  }
  let risk=operation===MIO_PROJECT_FILE_IMPORT_OPERATION?'local_reversible':operation==='project.rules.set'?'local_irreversible':['task.wait','node.inspect','edge.inspect',MIO_PROJECT_MEDIA_LIST_OPERATION,AGENT_TASK_PREVIS_INSPECT_OPERATION,AGENT_TASK_TOOLS_LOAD_OPERATION,AGENT_TASK_ASK_OPERATION,AGENT_TASK_SKILL_READ_OPERATION,AGENT_TASK_CONTINUITY_REPORT_OPERATION,AGENT_TASK_GOAL_SET_OPERATION].includes(operation)?'read_only':['asset.importSelected','lut.importSelected'].includes(operation)?'local_irreversible':tierByOperation.get(operation);
  if(!risk||!object(input))fail('AGENT_TASK_TOOL_FORBIDDEN','此工具未获准用于助理任务');
  if(operation==='previs.thumbnail.get'||operation==='previs.thumbnail.set'){
   prepareParityThumbnail(operation,input,projectId,{format4:frameProject});
   const {dataBase64:_thumbnail,...rest}=input;rejectHostFields(rest);
  }else rejectHostFields(input);
  if(operation===MIO_PROJECT_MEDIA_LIST_OPERATION){
   if(!isProjectStore(store)||!projectMedia||projectId!==store.projectId)fail('AGENT_TASK_TOOL_FORBIDDEN','项目目录列表仅用于当前原生项目的宿主端口');
   const parsed=mioProjectMediaListInputSchema.safeParse(input);if(!parsed.success)fail('VALIDATION_ERROR','目录列表参数无效：仅接受项目相对 directory、有界 limit 和列表返回的 cursor');
   return {projectId,operation,input:parsed.data,risk:'read_only',targets:[],referencedTargets:[],before:{}};
  }
  if(operation===MIO_PROJECT_FILE_IMPORT_OPERATION){
   if(!isProjectStore(store)||!projectImport||projectId!==store.projectId)fail('AGENT_TASK_TOOL_FORBIDDEN','项目文件导入仅用于当前原生项目宿主');
   const parsed=mioProjectFileImportInputSchema.safeParse(input);if(!parsed.success)fail('VALIDATION_ERROR','导入参数仅接受可见项目相对 path 和可选 name');
   return {projectId,operation,input:parsed.data,risk:'local_reversible',targets:[],referencedTargets:[],before:{}};
  }
  if(operation==='project.rules.set'){
   if(!isProjectStore(store)||projectId!==store.projectId||!rules)fail('AGENT_TASK_TOOL_FORBIDDEN','规范工具仅用于当前原生项目');
   const parsed=projectRulesToolInputSchema.safeParse(input);if(!parsed.success)fail('VALIDATION_ERROR','规范参数无效：须包含 expectedHash 和最多8192字节的 proposedText');
   return {projectId,operation,input:parsed.data,risk:'local_irreversible',targets:[],referencedTargets:[],before:{},forceApproval:true,proposal:json(rules.proposal(parsed.data))};
  }
  if(operation===AGENT_TASK_TOOLS_LOAD_OPERATION){
   const selected=toolLoadMode==='groups'?parseAgentTaskToolLoadInput(input):parseAgentTaskToolNameLoadInput(input,catalogProfile);if(!selected)fail('AGENT_TASK_INVALID_TOOL','工具加载参数无效');
   if(!store.get('projects',projectId))fail('AGENT_TASK_INVALID_TARGET','当前项目不存在');
   return {projectId,operation,input:toolLoadMode==='groups'?{groups:selected}:{names:selected},risk:'read_only',targets:[],referencedTargets:[],before:{}};
  }
  // Goals are a run-local declaration. Preparing one never reads domain data.
  if(operation===AGENT_TASK_GOAL_SET_OPERATION){
   const normalized=normalizeAgentTaskGoals(input);if(!normalized)fail('VALIDATION_ERROR',goalParameterMessage);
   if(!store.get('projects',projectId))fail('AGENT_TASK_INVALID_TARGET','当前项目不存在');
   return {projectId,operation,input:{conditions:normalized.conditions},risk:'read_only',targets:[],referencedTargets:[],before:{}};
  }
  // A question only waits for the user's answer: it reads and changes nothing.
  if(operation===AGENT_TASK_ASK_OPERATION){
   const parsed=agentTaskQuestionSchema.safeParse(input);if(!parsed.success)fail('VALIDATION_ERROR',`提问参数无效：问题1-${AGENT_TASK_QUESTION_LIMITS.question}字，${AGENT_TASK_QUESTION_LIMITS.minOptions}-${AGENT_TASK_QUESTION_LIMITS.options}个选项，选项名1-${AGENT_TASK_QUESTION_LIMITS.label}字且互不相同，说明不超过${AGENT_TASK_QUESTION_LIMITS.description}字，都不能换行`);
   if(!store.get('projects',projectId))fail('AGENT_TASK_INVALID_TARGET','当前项目不存在');
   return {projectId,operation,input:parsed.data as unknown as Value,risk:'read_only',targets:[],referencedTargets:[],before:{}};
  }
  // C6: reading a built-in method touches no project data.
  if(operation===AGENT_TASK_SKILL_READ_OPERATION){
   const parsed=parseAgentTaskSkillRead(input);if(!parsed)fail('VALIDATION_ERROR','方法参数无效：name 须为列出的方法，section 须为该方法的一个章节标题');
   if(!store.get('projects',projectId))fail('AGENT_TASK_INVALID_TARGET','当前项目不存在');
   return {projectId,operation,input:{...parsed},risk:'read_only',targets:[],referencedTargets:[],before:{}};
  }
  // C6: a continuity report only names this project's shots; it changes nothing.
  if(operation===AGENT_TASK_CONTINUITY_REPORT_OPERATION){
   const parsed=agentTaskContinuityReportSchema.safeParse(input);
   if(!parsed.success)fail('VALIDATION_ERROR',`连续性检查参数无效：最多${AGENT_TASK_CONTINUITY_LIMITS.issues}条，每条一个类别、1-${AGENT_TASK_CONTINUITY_LIMITS.shots}个不重复的镜头和一句不超过${AGENT_TASK_CONTINUITY_LIMITS.text}字的说明`);
   if(!store.get('projects',projectId))fail('AGENT_TASK_INVALID_TARGET','当前项目不存在');
   const shotIds=[...new Set(parsed.data.issues.flatMap(issue=>issue.shotIds))];
   for(const shotId of shotIds){
    if(db.prepare('SELECT projectId FROM shots WHERE id=?').get(shotId)?.projectId!==projectId)fail('VALIDATION_ERROR','连续性检查引用的镜头不属于当前项目');
    if(isCanvasArchived(db,'shots',shotId))fail('AGENT_TASK_TARGET_CHANGED','连续性检查引用的镜头已删除');
   }
   const referencedTargets=hasCanvasArchives(db)?shotIds.map(id=>({kind:'shot',id,revision:readRevision(store,projectId,'shot',id)})):[];
   return {projectId,operation,input:parsed.data as unknown as Value,risk:'read_only',targets:[],referencedTargets,before:{}};
  }
  // C8 v2: reading a previs scene only names one owned previs node.
  if(operation===AGENT_TASK_PREVIS_INSPECT_OPERATION){
   const nodeId=input.nodeId;
   if(Object.keys(input).some(field=>field!=='nodeId')||typeof nodeId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu.test(nodeId))fail('VALIDATION_ERROR','预演读取参数无效：只需要一个节点 nodeId');
   beforeTargetRead?.({kind:'node',id:nodeId});
   if(!store.get('projects',projectId))fail('AGENT_TASK_INVALID_TARGET','当前项目不存在');
   if(owned('nodes',nodeId,projectId).type!=='previs')fail('PREVIS_NODE_REQUIRED','这个节点不是机位预演');
   return {projectId,operation,input:{nodeId},risk:'read_only',targets:[],referencedTargets:[{kind:'node',id:nodeId,revision:readRevision(store,projectId,'node',nodeId)}],before:{}};
  }
  let hostInput:Value={...input};
  // Mio writes a scene without the host's fields; they are filled in before validation.
  if(operation==='previs.scene.set')hostInput={...hostInput,scene:previsSceneCandidate(hostInput.scene)};
  // FR-G: a clip-sound asset saved by Mio is named in the task language unless
  // the model asked for one. MCP has no language and keeps the Chinese fallback.
  // The host field is added before validation, so the strict schema and the
  // idempotency request hash both see exactly what is executed.
  if(operation==='clip.audio.export'&&locale!==undefined&&hostInput.outputLocale===undefined)hostInput={...hostInput,outputLocale:locale};
  const schema=toolInputSchema(operation,frameProject);
  // Whether identity exists in the exact input is discovered from the generated
  // schema, while authoritative validation remains the shared runtime schema.
  if(schema){const hydrated=hydrateInput(operation,hostInput,projectId,'00000000-0000-4000-8000-000000000000',frameProject);hostInput={...hydrated};delete hostInput.requestId;}
  // A persisted skip is checked from validated explicit identities before
  // looking up the target. Deleting it must not turn a skip into another read.
  const references=agentTaskExplicitTargets(operation,hostInput,projectId);for(const target of references)beforeTargetRead?.(target);
  if(!store.get('projects',projectId))fail('AGENT_TASK_INVALID_TARGET','当前项目不存在');
  const before=snapshot(store,projectId),targets:AgentTaskTarget[]=[];
  const frameTransaction=frameProject&&operation===FRAME_SET;
  if(frameTransaction&&!before[key('timeline',projectId)])fail('TIMELINE_FORMAT_LOCKED','请先打开时间线，再修改画框');
  if(risk==='local_reversible'&&operation.startsWith('timeline.')&&!before[key('timeline',projectId)])risk='local_irreversible';
  const add=(kind:string,id:string):void=>{const target={kind,id,revision:readRevision(store,projectId,kind,id)};if(!targets.some(value=>value.kind===kind&&value.id===id))targets.push(target);};
  if(operation==='task.wait'){
   if(!['job','image','frame','scene','export'].includes(String(hostInput.kind))||typeof hostInput.id!=='string')fail('AGENT_TASK_INVALID_TOOL','等待目标无效');
   const table=hostInput.kind==='job'?'jobs':hostInput.kind==='image'?'image_tasks':hostInput.kind==='frame'?'frame_tasks':hostInput.kind==='scene'?'scene_tasks':'exports';
   const owner=db.prepare(`SELECT projectId FROM ${table} WHERE id=?`).get(hostInput.id);if(owner?.projectId!==projectId)fail('AGENT_TASK_INVALID_TARGET','等待目标不属于当前项目');
   add(hostInput.kind==='image'?'image_task':hostInput.kind==='frame'?'frame_task':hostInput.kind==='scene'?'scene_task':String(hostInput.kind),hostInput.id);
  }
  if(['task.disposition.list','task.disposition.archiveCompleted'].includes(operation)){
   if(!Array.isArray(hostInput.targets))fail('AGENT_TASK_INVALID_TOOL','任务观察目标无效');
   for(const target of hostInput.targets){if(!object(target)||typeof target.taskId!=='string'||!['generation','render','edit'].includes(String(target.kind)))fail('AGENT_TASK_INVALID_TOOL','任务观察目标无效');
    const table=target.kind==='generation'?'jobs':target.kind==='render'?'exports':'edit_tasks';
    if(db.prepare(`SELECT projectId FROM ${table} WHERE id=?`).get(target.taskId)?.projectId!==projectId)fail('AGENT_TASK_INVALID_TARGET','观察任务不属于当前项目');
    add(target.kind==='generation'?'job':target.kind==='render'?'export':'edit_task',target.taskId);
   }
  }
  for(const [field,table,kind] of [['shotId','shots','shot'],['targetShotId','shots','shot'],['nodeId','nodes','node'],['sourceNodeId','nodes','node'],['edgeId','edges','edge'],['jobId','jobs','job'],['assetId','assets','asset'],['sourceAssetId','assets','asset'],['versionId','versions','version'],['exportId','exports','export']] as const)if(hostInput[field]!==undefined&&!(field==='versionId'&&operation.startsWith('project.version.'))){owned(table,hostInput[field],projectId);add(kind,String(hostInput[field]));}
  // Only edge endpoints are entity identities. Loudness tools use `target`
  // for measurement settings and must retain their own shared-schema checks.
  if(operation==='edge.create')for(const field of ['source','target'] as const)if(hostInput[field]!==undefined){const id=String(hostInput[field]);const table=store.get('nodes',id)?'nodes':'shots';owned(table,id,projectId);add(table==='nodes'?'node':'shot',id);}
  for(const field of ['shotIds','assetIds'] as const)if(Array.isArray(hostInput[field]))for(const id of hostInput[field]){owned(field==='shotIds'?'shots':'assets',id,projectId);add(field==='shotIds'?'shot':'asset',String(id));}
  if(operation.startsWith('project.version.')){
   if(!isProjectStore(store)||projectId!==store.projectId)fail('AGENT_TASK_TOOL_FORBIDDEN','版本工具只用于当前原生项目');
   if(hostInput.versionId!==undefined&&db.prepare('SELECT projectId FROM main.project_versions WHERE id=?').get(String(hostInput.versionId))?.projectId!==projectId)fail('AGENT_TASK_INVALID_TARGET','版本不属于当前项目');
   add('project',projectId);
  }
  if(operation.startsWith('subject.variants.')&&hostInput.batchId!==undefined){
   const batch=db.prepare(`SELECT subjectId,CASE WHEN length(CAST(snapshot AS BLOB))<=${SUBJECT_VARIANT_LIMITS.snapshotBytes} THEN snapshot END AS snapshot FROM subject_variant_batches WHERE id=? AND projectId=?`).get(String(hostInput.batchId),projectId);
   if(typeof batch?.subjectId!=='string')fail('AGENT_TASK_INVALID_TARGET','变体批次不属于当前项目');
   beforeTargetRead?.({kind:'subject',id:batch.subjectId});add('subject',batch.subjectId);
   if(operation==='subject.variants.retry'){
    let raw:unknown;try{raw=JSON.parse(String(batch.snapshot));}catch{fail('AGENT_TASK_INVALID_TARGET','变体来源记录无效');}
    const parsed=subjectVariantSnapshotSchema.safeParse(raw);
    if(!parsed.success||parsed.data.projectId!==projectId||parsed.data.batchId!==hostInput.batchId||parsed.data.subjectId!==batch.subjectId)fail('AGENT_TASK_INVALID_TARGET','变体来源不属于当前项目');
    const reference={kind:'asset',id:parsed.data.source.assetId};beforeTargetRead?.(reference);owned('assets',reference.id,projectId);references.push(reference);
   }
  }
  if(operation==='image.review.get'&&db.prepare('SELECT projectId FROM image_reviews WHERE id=?').get(String(hostInput.reviewId))?.projectId!==projectId)fail('AGENT_TASK_INVALID_TARGET','审核不属于当前项目');
  // Scene tasks are observed directly; they are not part of the change snapshot.
  if(operation.startsWith('scene.')&&hostInput.taskId!==undefined&&db.prepare('SELECT projectId FROM scene_tasks WHERE id=?').get(String(hostInput.taskId))?.projectId!==projectId)fail('AGENT_TASK_INVALID_TARGET','目标不属于当前项目');
  for(const [field,kind] of [['clipId','timeline_clip'],['trackId','timeline_track'],['cueId','timeline_subtitle'],['subjectId','subject'],['subjectVersionId','subject_version'],['bindingId','subject_binding'],...(operation.startsWith('scene.')?[]:[['taskId',operation.startsWith('frame.')?'frame_task':'image_task']] as const),['groupId','image_group']] as const)if(hostInput[field]!==undefined){const found=before[key(kind,String(hostInput[field]))];if(!found)fail('AGENT_TASK_INVALID_TARGET','目标不属于当前项目');if(kind!=='timeline_track'||!operation.startsWith('timeline.clip.'))add(kind,String(hostInput[field]));}
  // A crossfade writes both clips of its pair, a gain batch every listed clip; each must be a clip of this timeline.
  const writtenClips=operation==='timeline.clip.crossfade'?[hostInput.outgoingClipId,hostInput.incomingClipId]:operation==='timeline.clip.setGains'&&Array.isArray(hostInput.gains)?hostInput.gains.map(item=>object(item)?item.clipId:undefined):[];
  for(const clipId of writtenClips){if(typeof clipId!=='string'||!before[key('timeline_clip',clipId)])fail('AGENT_TASK_INVALID_TARGET','目标不属于当前项目');add('timeline_clip',clipId);}
  if(operation==='timeline.clip.rippleRemove'){
   const removed=before[key('timeline_clip',String(hostInput.clipId))];
   if(removed)for(const entry of Object.values(before))if(entry.kind==='timeline_clip'&&entry.value.trackId===removed.value.trackId&&Number(entry.value.startFrame)>=Number(removed.value.startFrame))add(entry.kind,entry.id);
  }
  if(operation==='reference.detach'){
   const edge=before[key('edge',String(hostInput.edgeId))];
   if(edge)for(const [field,kind] of [['source','node'],['target','shot']] as const){const id=edge.value[field];if(typeof id==='string'&&before[key(kind,id)])add(kind,id);}
  }
  // Exported images stay with their keyframe IDs, from the scene this save replaces.
  if(operation==='previs.scene.set'){
   const node=before[key('node',String(hostInput.nodeId))]?.value;
   if(node?.type!=='previs')fail('PREVIS_NODE_REQUIRED','这个节点不是机位预演');
   if(!isPrevisNodeRecord(node))fail('AGENT_TASK_INVALID_TARGET','预演节点记录无法验证');
   const scene=previsSceneForNode(hostInput.scene as PrevisScene,node.scene,previsRequestedKeyframe(input));
   hostInput={...hostInput,scene:(parse('previs.scene.set',{...hostInput,scene,requestId:'00000000-0000-4000-8000-000000000000'}) as Value).scene};
  }
  if(operation===FRAME_SET||frameProject&&needsFrameFence(operation,hostInput))add('timeline',projectId);
  if(frameTransaction){
   add('project',projectId);
   for(const entry of Object.values(before))if(frameChild(entry.kind))add(entry.kind,entry.id);
  }
  if(operation==='project.rename'||operation==='project.notes.set')add('project',projectId);
  const includesShots=operation==='shot.reorder'||operation==='timeline.seed';
  const liveShots=includesShots&&hasCanvasArchives(db)?new Set(liveShotIds(projectId)):undefined;
  const liveShot=(item:SnapshotEntry):boolean=>item.kind==='shot'&&(!liveShots||liveShots.has(item.id));
  if(operation==='shot.reorder')for(const item of Object.values(before).filter(liveShot))add(item.kind,item.id);
  // Aggregate operations genuinely affect all these targets. A single clip or
  // subtitle edit deliberately does not claim the complete timeline revision.
  if(['timeline.seed','timeline.loudness.apply','timeline.clip.splitAtScenes'].includes(operation))for(const item of Object.values(before))
   if(item.kind.startsWith('timeline_')||operation==='timeline.seed'&&liveShot(item))add(item.kind,item.id);
  if(operation.startsWith('asset.range.'))add('asset_range',String(hostInput.assetId));
  if(operation==='asset.annotation.set')add('asset_annotation',String(hostInput.assetId));
  if(operation==='asset.disposition.set')add('asset_disposition',String(hostInput.assetId));
  // Observations retain all owner checks above but do not reserve mutation
  // targets. A draft or normal background progress must not block reading the
  // last saved value; write tools still carry their exact revision footprint.
  // Reference revisions carry no mutation authority. Preserve the exact
  // footprint above, and use these extra identities only for skip checks.
  const referencedTargets=[...targets];for(const reference of references)if(!referencedTargets.some(target=>target.kind===reference.kind&&target.id===reference.id))referencedTargets.push({...reference,revision:0});
  return {projectId,operation,input:hostInput,risk,targets:risk==='read_only'?[]:targets,referencedTargets,before,...(frameTransaction?{frameTransaction:true}:{}),...(parityConfirmOperations.has(operation)?{forceApproval:true}:{})};
 }
 async function prepareProjectFileImport(prepared:PreparedAgentTaskTool,context:{requestId:string;retained?:unknown;signal?:AbortSignal;beforeEffect:()=>void}):Promise<PreparedAgentTaskTool>{
  if(prepared.operation!==MIO_PROJECT_FILE_IMPORT_OPERATION)return prepared;
  if(!isProjectStore(store)||!projectImport||prepared.projectId!==store.projectId)fail('AGENT_TASK_TOOL_FORBIDDEN','项目文件导入缺少原生宿主');
  const input=mioProjectFileImportInputSchema.parse(prepared.input);
  const proof=await projectImport.prepare(prepared.projectId,input,context);
  const checked=projectAssetImportPreparationSchema.parse(proof);
  if(checked.input.projectId!==prepared.projectId||checked.input.requestId!==context.requestId)fail('AGENT_TASK_INVALID_TARGET','项目文件准备证明不属于此步骤');
  if(context.retained!==undefined&&canonical(checked)!==canonical(projectAssetImportPreparationSchema.parse(context.retained)))fail('AGENT_TASK_TARGET_CHANGED','原审批的文件证明不能替换');
  return {...prepared,projectFileImport:checked};
 }
 async function lookupProjectFileImport(prepared:PreparedAgentTaskTool,context:{requestId:string;retained:unknown;signal?:AbortSignal;beforeEffect:()=>void}):Promise<ProjectAssetImportLookup>{
  if(prepared.operation!==MIO_PROJECT_FILE_IMPORT_OPERATION||!isProjectStore(store)||!projectImport||prepared.projectId!==store.projectId)fail('AGENT_TASK_TOOL_FORBIDDEN','此步骤不是项目文件导入');
  const proof=projectAssetImportPreparationSchema.parse(context.retained);
  if(proof.input.projectId!==prepared.projectId||proof.input.requestId!==context.requestId)fail('AGENT_TASK_INVALID_TARGET','导入查证必须使用原步骤请求');
  return projectImport.lookup(proof,context);
 }
 function executeFormatUpgrade(prepared:PreparedAgentTaskTool,context:AgentTaskToolContext){
  const upgrade=prepared.formatUpgrade;
  if(!upgrade||!withFormatUpgrade||!isProjectStore(store)||store.projectId!==prepared.projectId)
   fail('AGENT_TASK_TOOL_FORBIDDEN','当前项目无法由 Mio 确认升级');
  const projectStore=store;
  const step=journal.step(context.stepId);
  if(step.runId!==context.runId||step.status!=='dispatch_started'||context.requestId!==step.id
   ||upgrade.requestId!==step.id||!object(step.data)||!isDeepStrictEqual(step.data.formatUpgrade,upgrade))
   fail('AGENT_TASK_STATE_CONFLICT','项目升级缺少原步骤的确认');
  context.beforeEffect();
  context.signal?.throwIfAborted();
  services.assertMutationAllowed();
  let recorded=false;
  let outcome:ProjectFormatUpgradeStatus;
  try {
   outcome=withFormatUpgrade(()=>confirmFormat6OnDemand(projectStore,{
    projectId:prepared.projectId,requestId:upgrade.requestId,preview:upgrade.preview,action:upgrade.action,
   },(action,requestId)=>{
    context.beforeEffect();
    context.signal?.throwIfAborted();
    const fps=action.kind==='timeline-fps';
    const approved=prepared.sequence?.speedPlan;
    const plan=previewMioSequenceAction(projectStore,prepared.projectId,requestId,
     fps?{kind:'fps-set',fps:action.fps}:action,{locale:upgrade.locale,
      ...(fps?{formatStepId:step.id}:{speedStep:{actionId:step.id,allocation:approved?.allocation}})});
    if(!fps){
     const before=prepared.sequence?.plan as MioSequencePlan|undefined;
     if(!approved||!before||!isDeepStrictEqual(plan.envelope.allocation,approved.allocation)
      ||!isDeepStrictEqual(plan.envelope.impact,before.envelope.impact)
      ||!isDeepStrictEqual(plan.envelope.baseline.targets,before.envelope.baseline.targets))
      throw new AppError('SEQUENCE_EDIT_REVISION_CONFLICT','剪辑范围已经变化，请重新读取后再试。',409);
    }
    const recordReceiptInside=(receipt:SequenceEditReceipt):void=>{
     const pending=journal.step(context.stepId);
     journal.updateStep(context.runId,context.stepId,{data:{...(object(pending.data)?pending.data:{}),
      upgradedEditDigest:receipt.inputDigest}});
     const result=json({action:fps?'fps-set':action.kind,status:receipt.status,actionId:receipt.actionId,
      affected:receipt.affected,history:{position:receipt.history.position,revision:receipt.history.revision},
      ...(plan.summary.speed?{speed:plan.summary.speed}:{}),formatUpgrade:{status:'applied'}});
     const after=snapshot(projectStore,prepared.projectId);
     // The first non-default clock admits a reader requirement permanently.
     // The reversible audit delta belongs only to the actual timeline edit.
     const projectKey=key('project',prepared.projectId),project=after[projectKey];
     if(fps&&project){
      const readerFeatures=prepared.before[projectKey]?.value.requiredReaderFeatures;
      if(readerFeatures===undefined)delete project.value.requiredReaderFeatures;
      else project.value.requiredReaderFeatures=readerFeatures;
     }
     context.recordInside(result,changes(prepared,after));
     recorded=true;
    };
    if(fps){
     const result=runTimelineFormatSync(projectStore,plan.envelope,{recordReceiptInside});
     if(!result.ok)throw sequenceEditCommitError(result,'帧率修改没有完成。',upgrade.locale);
     return result.receipt;
    }
    return commitMioSequenceAction(projectStore,plan,{locale:upgrade.locale,recordSpeedReceiptInside:recordReceiptInside});
   }));
  }catch(error){
   // A lost outer acknowledgement cannot invalidate the original sequence
   // receipt and Mio completion committed together inside its transaction.
   if(recorded){
    const saved=journal.step(context.stepId);
    if(saved.status==='completed'&&saved.result!==undefined)return {result:saved.result,changes:[],recorded:true};
   }
   if(error instanceof AppError&&(error.code==='PROJECT_FORMAT_UPGRADE_FAILED'||error.code==='PROJECT_FORMAT_BACKUP_FAILED'))
    throw new MioFormatUpgradeRejection(error.code,error.message,projectResult(error.details),false);
   if(error instanceof AppError&&error.code==='PROJECT_FORMAT_UPGRADE_REQUIRED')
    throw new MioFormatUpgradeRejection(error.code,'项目在确认后有改动，请重新读取后再试。',{},false);
   throw error;
  }
  if(outcome.status==='action-rejected'){
   const {code,message,details,retryable}=outcome.error;
   throw new MioFormatUpgradeRejection(code,message,projectResult(details??{}),true,retryable);
  }
  if(outcome.status==='action-not-applied')
   throw new MioFormatUpgradeRejection('UNKNOWN_NOT_APPLIED','项目已升级，原剪辑操作没有生效。',{},true);
  const saved=journal.step(context.stepId);
  if(outcome.status!=='applied'||saved.status!=='completed'||saved.result===undefined)
   fail('AGENT_TASK_UNKNOWN_RESULT','项目升级或原剪辑操作需要查证');
  return {result:saved.result,changes:[],recorded:true};
 }
 async function execute(prepared:PreparedAgentTaskTool,context:AgentTaskToolContext):Promise<{result:AgentTaskJson;changes:TaskChangeInput[];recorded:boolean}>{
  if(prepared.formatUpgrade)return executeFormatUpgrade(prepared,context);
  if(isMioFcpExportOperation(prepared.operation)&&(!format5||!isProjectStore(store)||store.projectId!==prepared.projectId))fail('AGENT_TASK_TOOL_FORBIDDEN','Final Cut Pro 导出只用于当前格式 5 项目');
  if(prepared.sequence){
   if(!format5||!isProjectStore(store)||store.projectId!==prepared.projectId)fail('AGENT_TASK_TOOL_FORBIDDEN','格式 5 序列工具只用于当前格式 5 项目');
   const sequence=prepared.sequence;
   // Sequence writes, including the paid generation job, share the task effect
   // origin so the background completion is bound and gated like any Mio job.
   const origin:AgentTaskEffectOrigin={...context,beforeEffect:()=>{},projectId:prepared.projectId,
     operation:prepared.operation,recorded:false};
   // Speed records the result explicitly inside the sequence transaction.
   if(!sequence.speedPlan)preparedOrigins.set(origin,prepared);
   return withTaskEffectOrigin(origin,async()=>{
    context.beforeEffect();context.signal?.throwIfAborted();
    if(sequence.speedPlan){
     const plan=sequence.plan as MioSequencePlan,step=journal.step(context.stepId);
     if(plan.envelope.requestId!==context.requestId||context.requestId!==step.id||step.runId!==context.runId||
        step.status!=='dispatch_started'||!object(step.data)||!isDeepStrictEqual(step.data.speedPlan,sequence.speedPlan))
      fail('AGENT_TASK_STATE_CONFLICT','剪辑变速缺少原步骤已确认的计划');
     const resultOf=(receipt:SequenceEditReceipt):AgentTaskJson=>json({action:sequence.action,status:receipt.status,
      actionId:receipt.actionId,affected:receipt.affected,
      history:{position:receipt.history.position,revision:receipt.history.revision},
      ...(receipt.status==='applied'?{speed:plan.summary.speed}:{code:receipt.code})});
     const receipt=commitMioSequenceAction(store,plan,{recordSpeedReceiptInside:receipt=>{
      context.recordInside(resultOf(receipt),changes(prepared,snapshot(store,prepared.projectId)));
      origin.recorded=true;
     }});
     if(!origin.recorded)fail('AGENT_TASK_STATE_CONFLICT','剪辑变速缺少原子任务回执');
     return {result:resultOf(receipt),changes:[],recorded:origin.recorded};
    }
    const receipt=sequence.action==='undo'
      ? applyMioSequenceUndo(store,sequence.plan as MioSequenceUndoPlan)
      : commitMioSequenceAction(store,sequence.plan as MioSequencePlan,{generationSubmit:services.createGenerationJobInside});
    if(receipt.status==='not_applied'&&receipt.code){
     const rejection=sequenceEditCommitError({code:receipt.code,ids:[],...receipt.failure},'序列编辑没有完成。');
     if(rejection instanceof SequenceEditCommitRejection)throw rejection;
    }
    const impact=receipt.affected;
    const result=json({action:sequence.action,status:receipt.status,
      affected:impact,history:{position:receipt.history.position,revision:receipt.history.revision},
      ...(sequence.summary?{planned:sequence.summary.counts}:{})});
    return {result,changes:changes(prepared,snapshot(store,prepared.projectId)),recorded:false};
   });
  }
  if(isMioCanvasCopyOperation(prepared.operation)){
   const {projectId,operation,canvasCopy:copy}=prepared;
   if(!canvasCopy||!copy||!isProjectStore(store)||store.projectId!==projectId)fail('AGENT_TASK_TOOL_FORBIDDEN','复制粘贴不属于当前格式 4 项目');
   return store.tx(()=>{
    context.beforeEffect();context.signal?.throwIfAborted();
    if(operation!=='canvas.copy.snapshot')services.assertMutationAllowed();
    const step=journal.step(context.stepId);
    if(step.runId!==context.runId||context.requestId!==step.id||step.status!=='dispatch_started'||taskToolOperation(step.toolCall?.name??'')!==operation||
       !object(step.data)||step.data.canvasCopyProof!==copy.proof||journal.run(context.runId).projectId!==projectId)fail('AGENT_TASK_STATE_CONFLICT','画布复制缺少本次执行的已验证证明');
    const applied=canvasCopy.apply(copy,{runId:context.runId,stepId:context.stepId});
    const targets=applied.targets.map(target=>({...target,revisionBefore:0,revisionAfter:target.revision}));
    const changes:TaskChangeInput[]=applied.undo?[{projectId,operation,targets,before:null,after:json(applied.result),reversible:true,undo:json([applied.undo])}]:[];
    const result=json(applied.result);
    context.recordInside(result,changes);
    return {result,changes:[],recorded:true};
   });
  }
  if(isMioCanvasOperation(prepared.operation)){
   const {canvas,projectId,operation}=prepared;
   if(!frameProject||!canvas||!isProjectStore(store)||store.projectId!==projectId)fail('AGENT_TASK_TOOL_FORBIDDEN','画布操作不属于当前格式 4 项目');
   try{return store.tx(()=>{
    context.beforeEffect();context.signal?.throwIfAborted();
    const step=journal.step(context.stepId);
    if(step.runId!==context.runId||context.requestId!==step.id||step.status!=='dispatch_started'||taskToolOperation(step.toolCall?.name??'')!==operation||
       !object(step.data)||step.data.canvasProof!==canvas.proof||journal.run(context.runId).projectId!==projectId)fail('AGENT_TASK_STATE_CONFLICT','画布操作缺少本次执行的已验证证明');
    const applied=applyMioCanvasEdit(store,canvas,{runId:context.runId,stepId:context.stepId});
    const revisionsBefore=new Map(canvas.targets.map(target=>[key(target.kind,target.id),target.revision]));
    const targets=applied.targets.map(target=>({...target,revisionBefore:revisionsBefore.get(key(target.kind,target.id))!,revisionAfter:target.revision}));
    const displayRows=applied.changedRows.map(({kind,id})=>{
     const row=store.get(kind==='shot'?'shots':kind==='node'?'nodes':'edges',id);
     const value=object(row)?Object.fromEntries(['title','name','label'].flatMap(field=>typeof row[field]==='string'?
      [[field,[...row[field].replace(/[\p{Cc}\p{Cf}]/gu,'').trim()].slice(0,80).join('')]]:[])):{};
     return {kind,id,value};
    });
    const changes:TaskChangeInput[]=applied.undo?[{projectId,operation,targets,before:null,after:json(displayRows),reversible:true,undo:json([applied.undo])}]:[];
    const result=json({operation,affected:applied.affected,...(canvas.input.targets?{targets:canvas.input.targets}:{})});
    context.recordInside(result,changes);
    return {result,changes:[],recorded:true};
   });}catch(error){
    // Domain failures roll back the change and the completion together.
    if(error instanceof AppError&&error.code==='CANVAS_EDIT_CONFLICT')fail('AGENT_TASK_TARGET_CHANGED',error.message);
    if(error instanceof AppError&&error.code==='CANVAS_EDIT_BLOCKED')fail('AGENT_TASK_TARGET_CLAIMED',error.message);
    if(error instanceof AppError&&error.code==='CANVAS_EDIT_CAPACITY')throw new AppError(error.code,error.message,error.status,{mutationOutcome:'not_applied'});
    throw error;
   }
  }
  if(prepared.operation==='project.rules.set'){
   context.beforeEffect();if(context.signal?.aborted)fail('AGENT_TASK_ABORTED','任务已暂停');
   const step=journal.step(context.stepId),data=step.data;
   if(!rules||!object(data)||typeof data.rulesApprovalReceiptId!=='string'||typeof data.approvalDigest!=='string')fail('AGENT_TASK_APPROVAL_REQUIRED','规范写入必须有本次提议的用户审批');
   try{
    const result=rules.save({requestId:context.requestId,expectedHash:prepared.input.expectedHash,text:prepared.input.proposedText},{runId:context.runId,stepId:context.stepId,approvalReceiptId:data.rulesApprovalReceiptId,proposalDigest:data.approvalDigest,recordInside:result=>context.recordInside(result,[])});
    return {result:json({file:result.file,hash:result.hash,requestId:context.requestId,state:'completed'}),changes:[],recorded:true};
   }catch(error){
    if(object(error)&&['MIO_RULES_WRITE_UNCERTAIN','MIO_RULES_PENDING'].includes(String(error.code)))fail('AGENT_TASK_UNKNOWN_RESULT','规范发布待对账，请查询原请求，不能重发');
    throw error;
   }
  }
  if(prepared.operation===AGENT_TASK_ASK_OPERATION)fail('AGENT_TASK_INVALID_TOOL','提问由宿主等待用户回答，不会执行');
  const beforeEffect=():void=>{
   context.beforeEffect();
   const archives=hasCanvasArchives(db);
   if(archives)for(const {kind,id} of prepared.referencedTargets??prepared.targets){
    // An endpoint archive can hide an edge without changing that edge's revision.
    const value=kind==='edge'?store.get('edges',id):undefined;
    if(archivedCanvasTarget(db,kind,id,object(value)?value:undefined))fail('AGENT_TASK_TARGET_CHANGED','画布目标已删除，请重新读取当前画布');
   }
   if(prepared.operation==='shot.reorder'||prepared.operation==='timeline.seed'&&archives){
    const expected=(prepared.referencedTargets??prepared.targets).filter(target=>target.kind==='shot').map(target=>target.id).sort();
    if(canonical(expected)!==canonical(liveShotIds(prepared.projectId)))fail('AGENT_TASK_TARGET_CHANGED','镜头集合已变化，请重新规划');
   }
  };
  const beforeTimelineFrameWrite=prepared.frameTransaction?(timeline:unknown):void=>{
   if(!object(timeline)||!Array.isArray(timeline.clips))fail('AGENT_TASK_INVALID_TOOL_RESULT','画框修改候选无法核对');
   const before=transactionSnapshots.get(origin);
   if(!before)fail('AGENT_TASK_INVALID_TOOL_RESULT','画框修改缺少事务基线');
   const after={...before};
   const update=(kind:string,id:string,value:Value):void=>{
    const entry=before[key(kind,id)];
    if(!entry)fail('AGENT_TASK_INVALID_TOOL_RESULT','画框修改候选包含未经确认的目标');
    if(canonical(entry.value)!==canonical(value))after[key(kind,id)]={...entry,value,revision:entry.revision+1};
   };
   update('timeline',prepared.projectId,timelineSnapshotValue(timeline,true));
   for(const clip of timeline.clips){
    if(!object(clip)||typeof clip.id!=='string')fail('AGENT_TASK_INVALID_TOOL_RESULT','画框修改候选的片段无效');
    update('timeline_clip',clip.id,clip);
   }
   const changesToStore=changes({...prepared,before},after);
   const at=new Date().toISOString();
   for(const change of changesToStore){
    const identity='00000000-0000-4000-8000-000000000000';
    // Leave room for an exact later compensation receipt as well as the forward row.
    assertMioChangeFits({...change,id:identity,runId:context.runId,stepId:context.stepId,status:'reverted',createdAt:at,revertedAt:at,
     revertedTargets:change.targets.map(target=>({...target,revision:Number.MAX_SAFE_INTEGER}))});
   }
  }:undefined;
  const origin:AgentTaskEffectOrigin={...context,beforeEffect,projectId:prepared.projectId,operation:prepared.operation,recorded:false,...(beforeTimelineFrameWrite?{beforeTimelineFrameWrite}:{})};
  preparedOrigins.set(origin,prepared);
  return withTaskEffectOrigin(origin,async()=>{
   beforeEffect();if(context.signal?.aborted)fail('AGENT_TASK_ABORTED','任务已暂停');
   if(prepared.operation===MIO_PROJECT_FILE_IMPORT_OPERATION){
    if(!isProjectStore(store)||!projectImport||!prepared.projectFileImport||prepared.projectId!==store.projectId||journal.run(context.runId).projectId!==prepared.projectId||context.requestId!==context.stepId)fail('AGENT_TASK_TOOL_FORBIDDEN','项目文件导入缺少原步骤的准备证明');
    if(isAsyncFunction(context.recordInside))throw new TypeError('Import recording must be synchronous');
    const proof=projectAssetImportPreparationSchema.parse(prepared.projectFileImport);
    if(proof.input.projectId!==prepared.projectId||proof.input.requestId!==context.requestId)fail('AGENT_TASK_INVALID_TARGET','导入证明不属于此步骤');
    try{
     const value=await projectImport.execute(proof,{signal:context.signal,beforeEffect,recordCreatedInside:raw=>{
      beforeEffect();if(!db.isTransaction||origin.recorded)fail('AGENT_TASK_STATE_CONFLICT','新登记必须与唯一工具回执同事务');
      const creation=projectAssetImportCreationProofSchema.parse(raw),current=store.get('assets',creation.assetId);
      if(creation.projectId!==prepared.projectId||creation.requestId!==context.requestId||creation.inputDigest!==proof.inputDigest||!object(current)||projectAssetImportAssetDigest(current)!==creation.assetDigest||readRevision(store,prepared.projectId,'asset',creation.assetId)!==creation.assetRevision)fail('AGENT_TASK_INVALID_TARGET','S1新建登记证明无法核对');
      const entry:SnapshotEntry={kind:'asset',table:'assets',id:creation.assetId,value:structuredClone(current),revision:creation.assetRevision};
      const change:TaskChangeInput={projectId:prepared.projectId,operation:MIO_PROJECT_FILE_IMPORT_OPERATION,
       targets:[{kind:'asset',id:creation.assetId,revision:creation.assetRevision,revisionBefore:0,revisionAfter:creation.assetRevision}],before:json([null]),after:json([entry]),undo:json([{after:entry,projectImport:creation}]),reversible:true,summary:'登记项目文件为素材；仅可撤销这份未改过且零消费者的新登记'};
      const result=mioProjectFileImportResultSchema.parse({registration:'created',assetId:creation.assetId,asset:creation.asset});
      const written:unknown=context.recordInside(json(result),[change]);
      if(written&&typeof written==='object'&&'then' in written)throw new TypeError('Import recording must be synchronous');
      origin.recorded=true;
     }});
     const receipt=projectAssetImportReceiptProofSchema.parse(value.receipt);
     if(receipt.projectId!==prepared.projectId||receipt.requestId!==context.requestId||receipt.inputDigest!==proof.inputDigest||receipt.assetId!==value.asset.id||value.asset.projectId!==prepared.projectId)fail('AGENT_TASK_TOOL_RESULT_INVALID','导入回执不属于原项目和步骤');
     const result=mioProjectFileImportResultSchema.parse({registration:value.disposition,assetId:value.asset.id,asset:value.asset});
     if(value.disposition==='created'&&!origin.recorded||value.disposition==='reused'&&origin.recorded)fail('AGENT_TASK_STATE_CONFLICT','新建与复用回执不一致');
     return {result:json(result),changes:[],recorded:origin.recorded};
    }catch(error){
     // A private S1 ACK can fail after the atomic row+Change+step commit. Only
     // that already durable step proves success; an in-memory callback alone
     // also runs in transactions that subsequently roll back.
     const saved=journal.step(context.stepId),result=mioProjectFileImportResultSchema.safeParse(saved.result);
     if(origin.recorded&&saved.status==='completed'&&saved.runId===context.runId&&result.success&&result.data.registration==='created')return {result:json(result.data),changes:[],recorded:true};
     origin.recorded=false;throw error;
    }
   }
   if(prepared.operation===MIO_PROJECT_MEDIA_LIST_OPERATION){
    if(!isProjectStore(store)||!projectMedia||prepared.projectId!==store.projectId||journal.run(context.runId).projectId!==prepared.projectId)fail('AGENT_TASK_TOOL_FORBIDDEN','项目目录列表仅用于当前原生项目的宿主端口');
    const input=mioProjectMediaListInputSchema.safeParse(prepared.input);if(!input.success)fail('VALIDATION_ERROR','目录列表参数无效');
    const value=await projectMedia.list(prepared.projectId,input.data,{signal:context.signal,beforeEffect});
    beforeEffect();if(context.signal?.aborted)fail('AGENT_TASK_ABORTED','任务已暂停');
    const result=mioProjectMediaListingSchema.safeParse(value);if(!result.success)fail('AGENT_TASK_TOOL_RESULT_INVALID','宿主目录列表不符合有界元信息契约');
    return {result:json(result.data),changes:[],recorded:false};
   }
   if(prepared.operation===AGENT_TASK_GOAL_SET_OPERATION){
    if(journal.run(context.runId).projectId!==prepared.projectId)fail('AGENT_TASK_PROJECT_MISMATCH','工具执行不属于当前项目');
    const normalized=normalizeAgentTaskGoals(prepared.input);if(!normalized)fail('VALIDATION_ERROR',goalParameterMessage);
    return {result:json(normalized),changes:[],recorded:false};
   }
   if(prepared.operation===AGENT_TASK_TOOLS_LOAD_OPERATION){
    if(journal.run(context.runId).projectId!==prepared.projectId)fail('AGENT_TASK_PROJECT_MISMATCH','工具执行不属于当前项目');
    const steps=journal.snapshot(context.runId).steps;
    if(Object.hasOwn(prepared.input,'groups')){
     const requested=parseAgentTaskToolLoadInput(prepared.input);if(!requested)fail('AGENT_TASK_INVALID_TOOL','工具加载参数无效');
     const loaded=new Set(loadedAgentTaskToolGroups(steps));
     const groups=requested.filter(group=>!loaded.has(group)),selected=new Set(groups);
     // Old group intents retain their original scope; directory reads are
     // disclosed and loaded only by a new exact-name request.
     const names=list().filter(tool=>{const group=agentTaskToolGroupForName(tool.name,catalogProfile);return group!==undefined&&group!=='core'&&selected.has(group)&&agentTaskToolSupportsGroupLoad(tool.name);}).map(tool=>tool.name);
     const result:AgentTaskJson={groups,tools:names};
     return {result,changes:[],recorded:false};
    }
    const requested=parseAgentTaskToolNameLoadInput(prepared.input,catalogProfile);if(!requested)fail('AGENT_TASK_INVALID_TOOL','工具加载参数无效');
    const loaded=new Set(loadedAgentTaskToolNames(steps,catalogProfile)),names=requested.filter(name=>!loaded.has(name));
    const result:AgentTaskJson={names};
    return {result,changes:[],recorded:false};
   }
   if(prepared.operation===AGENT_TASK_SKILL_READ_OPERATION)return {result:readAgentTaskSkill(prepared.input as unknown as AgentTaskSkillReadInput),changes:[],recorded:false};
   if(prepared.operation===AGENT_TASK_CONTINUITY_REPORT_OPERATION){
    const issues=Array.isArray(prepared.input.issues)?prepared.input.issues.filter(object):[];
    const result:AgentTaskJson={issues:issues.length,shots:new Set(issues.flatMap(issue=>Array.isArray(issue.shotIds)?issue.shotIds.map(String):[])).size};
    return {result,changes:[],recorded:false};
   }
   if(prepared.operation==='node.inspect'||prepared.operation==='edge.inspect')return {result:inspectCanvas(prepared.projectId,prepared.operation,prepared.input),changes:[],recorded:false};
   if(prepared.operation===AGENT_TASK_PREVIS_INSPECT_OPERATION)return {result:previsTaskView(store,prepared.projectId,createPrevisReaders(db).node(prepared.projectId,String(prepared.input.nodeId))),changes:[],recorded:false};
   if(prepared.operation==='task.wait')return {result:await waitTask(prepared.projectId,prepared.input,context.signal,context.beforeEffect),changes:[],recorded:false};
   if(['asset.importSelected','lut.importSelected'].includes(prepared.operation))return executeImport(prepared,context,origin);
   const input=hydrateInput(prepared.operation,prepared.input,prepared.projectId,context.requestId,frameProject);
   // Aggregate CAS must not mistake another clip's edit for a target conflict.
   // The host has just checked the model's exact target revisions and will check
   // them again after BEGIN; only synchronous target-local edits use this CAS.
   if(prepared.risk==='local_reversible'&&/^(timeline\.(clip|track|subtitle)\.)/u.test(prepared.operation)&&!(frameProject&&needsFrameFence(prepared.operation,input))){
    const snapshot=readTimelineHeaderStorage(db,prepared.projectId);
    if(snapshot&&object(snapshot.header)&&typeof snapshot.header.revision==='number')input.expectedRevision=snapshot.header.revision;
   }
   if(prepared.operation==='project.rename'||prepared.operation==='project.notes.set'||prepared.operation==='shot.reorder'){
    const project=store.get('projects',prepared.projectId);if(object(project)&&typeof project.revision==='number')input.expectedRevision=project.revision;
   }
   const parsed:unknown=toolInputSchema(prepared.operation,frameProject).parse(input);
   if(prepared.operation==='previs.thumbnail.get'||prepared.operation==='previs.thumbnail.set'){
    const result=await executeParityThumbnail({operation:prepared.operation,input:parsed as never,services,signal:context.signal,beforeEffect});
    return {result:json(result),changes:[],recorded:origin.recorded};
   }
   if(prepared.operation==='subject.variants.retry'){
    const result=await executeSubjectVariantRetry({services,projectId:prepared.projectId,input:parsed as never,signal:context.signal,beforeEffect});
    return {result:projectResult(result),changes:changes(prepared,snapshot(store,prepared.projectId)),recorded:origin.recorded};
   }
   if(prepared.operation==='image.service.list'){
    beforeEffect();return {result:projectResult(services.generationImageServices(prepared.operation,parsed)),changes:[],recorded:false};
   }
   if(prepared.operation.startsWith('project.version.')){
    if(!isProjectStore(store))fail('AGENT_TASK_TOOL_FORBIDDEN','版本操作需要当前原生项目');
    const versions=createProjectVersions(store,{assertMutationAllowed:()=>{beforeEffect();services.assertMutationAllowed();}});
    beforeEffect();
    const value=prepared.operation==='project.version.save'?versions.save(input as never):prepared.operation==='project.version.list'?versions.list(input as never):versions.preview(input as never);
    return {result:projectResult(value),changes:[],recorded:origin.recorded};
   }
    let value:unknown;
    try{value=prepared.operation==='image.generate'&&input.providerId!=='mock'?await generateApprovedImage(parsed,prepared,context):await services.call(prepared.operation,parsed,{signal:context.signal});}
    catch(error){
     if(origin.effectFailure)throw origin.effectFailure;
     if(prepared.operation==='scene.shots.create'&&error instanceof AppError&&error.code==='SCENE_PROJECT_ASPECT_UNSUPPORTED'){
      const refused=safeSceneServiceError(error).details?.sceneOutcome;
      if(object(refused)&&refused.status==='not_accepted'&&refused.operation===prepared.operation&&refused.projectId===prepared.projectId&&
       refused.requestId===context.requestId&&refused.inputHash===createHash('sha256').update(canonicalSceneInput(parsed)).digest('hex'))
       throw new AppError(error.code,error.message,error.status,{mutationOutcome:'not_applied'});
     }
     throw error;
    }
    if(origin.effectFailure)throw origin.effectFailure;
    let result:AgentTaskJson;
    if(prepared.operation==='timeline.loudness.prepare'){
     if(!isTimelineMixLoudnessResponse(value,parsed))fail('AGENT_TASK_INVALID_TOOL_RESULT','响度工具未返回完整且匹配本次请求的报告');
     result=projectResult(value);
     // Bind only the complete report actually returned to Mio. Projection must
     // never mint a usable digest for a stripped or truncated observation.
     if(!isTimelineMixLoudnessResponse(result,parsed)||canonical(result)!==canonical(value))fail('AGENT_TASK_INVALID_TOOL_RESULT','响度报告无法完整提供给助理');
     if(isTimelineLoudnessApplicableReport(result))result={...result,candidateDigest:await timelineLoudnessCandidateDigest(result)};
    }else if(prepared.operation==='timeline.format.get'){
     if(!isTimelineFormatReadResponse(value,input))fail('AGENT_TASK_INVALID_TOOL_RESULT','画框读取不属于当前项目');
     result=projectResult(value);
    }else if(prepared.operation==='export.fcpxml.get')result=fcpExportToolResult(value,storeDirectories(store).projectDir);
    else result=prepared.frameTransaction||previsWrite(prepared.operation)||hasGenerationAspectSource(prepared)?taskResult(prepared,value,context.requestId):projectResult(value);
    return {result,changes:changes(prepared,snapshot(store,prepared.projectId)),recorded:origin.recorded};
  });
 }
 function inspectCanvas(projectId:string,operation:string,input:Value):AgentTaskJson{
  const limit=input.limit??20,after=input.after??'';
  if(Object.keys(input).some(field=>!['limit','after'].includes(field))||!Number.isInteger(limit)||Number(limit)<1||Number(limit)>20||typeof after!=='string'||after!==''&&!/^[a-f0-9-]{36}$/iu.test(after))fail('AGENT_TASK_INVALID_TOOL','画布观察参数无效');
  const table=operation==='node.inspect'?'nodes':'edges';
  const active=table==='nodes'?canvasActiveCondition(db,'item'):canvasActiveEdgeCondition(db,'item');
  const rows=db.prepare(`SELECT id,projectId,CASE WHEN length(CAST(data AS BLOB)) BETWEEN 1 AND 32768 THEN data END AS data FROM ${table} item WHERE projectId=? AND id>? AND ${active} ORDER BY id LIMIT ?`).all(projectId,after,Number(limit)+1);
  const items=rows.slice(0,Number(limit)).map(row=>{if(typeof row.data!=='string'||row.projectId!==projectId)fail('AGENT_TASK_INVALID_TARGET','画布记录无法验证');const value:unknown=JSON.parse(row.data);if(!object(value)||value.id!==row.id||value.projectId!==projectId)fail('AGENT_TASK_INVALID_TARGET','画布记录无法验证');
   return projectResult(Object.fromEntries((table==='nodes'?['id','projectId','revision','type','label','text','assetId','position']:['id','projectId','kind','role','source','target']).filter(field=>Object.hasOwn(value,field)).map(field=>[field,value[field]])));
  });
  return {projectId,items,nextAfter:rows.length>Number(limit)?String(rows[Number(limit)-1]!.id):null};
 }
 async function generateApprovedImage(input:unknown,prepared:PreparedAgentTaskTool,context:AgentTaskToolContext):Promise<unknown>{
  if(prepared.input.providerId==='openai-compatible'&&generationAvailability.imageSelectionRequired())throw new AppError('IMAGE_SETTINGS_SELECTION_REQUIRED','有多个自定义图片服务，请在生成面板里选择。',409,{mutationOutcome:'not_applied'});
  const profiles=await services.call('image.profile.list',{includeSettingsRevision:true});
  const items=object(profiles)&&Array.isArray(profiles.items)?profiles.items:[];
  const profile=items.find(item=>object(item)&&item.enabled===true&&item.providerId===prepared.input.providerId&&item.model===prepared.input.model);
  if(!object(profile)||typeof profile.settingsRevision!=='number')throw generationServiceUnavailable();
  const review=await services.call('image.review.prepare',{input,settingsRevision:profile.settingsRevision},{signal:context.signal});
  if(!object(review)||typeof review.id!=='string'||typeof review.revision!=='number')fail('IMAGE_REVIEW_INVALID','图像审批无法验证');
  context.beforeEffect();return services.imageApproval({projectId:prepared.projectId,reviewId:review.id,expectedRevision:review.revision});
 }
 async function waitTask(projectId:string,input:Value,signal?:AbortSignal,beforeEffect:()=>void=()=>{}):Promise<AgentTaskJson>{
  for(;;){beforeEffect();if(signal?.aborted)fail('AGENT_TASK_ABORTED','任务已暂停');const result=readWaitResult(projectId,input);if(result!==null)return result;await waitDelay(500,undefined,{signal});}
 }
 function readWaitResult(projectId:string,input:Value):AgentTaskJson|null{
  if(!['job','image','frame','scene','export'].includes(String(input.kind))||typeof input.id!=='string')fail('AGENT_TASK_INVALID_TOOL','等待目标无效');
  const operation=({job:'job.get',image:'image.task.get',frame:'frame.task.get',scene:'scene.task.get',export:'export.get'} as const)[input.kind as 'job'|'image'|'frame'|'scene'|'export'];
  const table=input.kind==='job'?'jobs':input.kind==='image'?'image_tasks':input.kind==='frame'?'frame_tasks':input.kind==='scene'?'scene_tasks':'exports';
  const owner=db.prepare(`SELECT projectId FROM ${table} WHERE id=?`).get(input.id);if(owner?.projectId!==projectId)fail('AGENT_TASK_INVALID_TARGET','等待目标不属于当前项目');

  const args=input.kind==='job'?{jobId:input.id}:input.kind==='export'?{exportId:input.id}:{projectId,taskId:input.id};
  // These five audited handlers are synchronous local observations. Calling the
  // public async dispatcher is unnecessary during unknown-result resolution.
  const value=services.handlers[operation]!(args as never);if(!object(value)||typeof value.then==='function')fail('AGENT_TASK_INVALID_TARGET','任务无法验证');
  if(value.projectId!==projectId)fail('AGENT_TASK_INVALID_TARGET','目标不属于当前项目');
  const state=value.status??value.state;
  if(input.kind==='export'&&state==='done'){
   const fcpTask=discloseFcpExportTask(value,{id:input.id,projectId});
   if(fcpTask)return projectResult(fcpTask);
  }
  // An interrupted scene task saved nothing and can simply be run again; a
  // storyboard whose result could not be saved also left no shots.
  if(input.kind==='scene')return ['succeeded','failed','cancelled','cancelled_before_start','interrupted','local_result_error','undone'].includes(String(state))?projectResult(value):null;
  if(['outcome_unknown','submission_unknown','interrupted_before_dispatch','interrupted','local_result_error'].includes(String(state)))fail('AGENT_TASK_UNKNOWN_RESULT','已有任务结果需要人工核对，不能重新提交');
  return ['succeeded','failed','cancelled','cancelled_before_dispatch','cancelled_before_start'].includes(String(state))?projectResult(value):null;
 }
 function recoverWait(prepared:PreparedAgentTaskTool):AgentTaskJson|null{if(prepared.operation!=='task.wait')fail('AGENT_TASK_INVALID_TOOL','此步骤不是等待任务');return readWaitResult(prepared.projectId,prepared.input);}
 function recoverFormatUpgrade(input:{projectId:string;runId:string;stepId:string}):ProjectFormatUpgradeStatus|null{
  const step=journal.step(input.stepId);
  if(!isProjectStore(store)||store.projectId!==input.projectId||step.runId!==input.runId||step.status!=='unknown'
   ||!object(step.data)||!object(step.data.formatUpgrade)||step.data.formatUpgrade.requestId!==step.id||
   step.toolCall?.name!=='mioon_sequence_timeline_edit')return null;
  const outcome=readFormat6UpgradeStatus(store,step.id);
  if(outcome.status!=='action-rejected')return outcome;
  const details=projectResult(outcome.error.details);
  return {...outcome,error:{code:outcome.error.code,message:outcome.error.message,
   ...(object(details)?{details}:{}),...(outcome.error.retryable===undefined?{}:{retryable:outcome.error.retryable})}};
 }
 function recoverLocalUnknown(input:{projectId:string;runId:string;stepId:string;requestId:string}):AgentTaskLocalRecovery|null{
  const run=journal.run(input.runId),step=journal.step(input.stepId);
  if(input.requestId!==step.id||run.projectId!==input.projectId||step.runId!==run.id||step.status!=='unknown'||step.result!==undefined||!step.toolCall)return null;
  if(object(step.data)&&object(step.data.formatUpgrade))return null;
  // A dispatched step already has a validated name and tier. Its proof uses
  // the original request, even if the former targets are no longer live.
  const toolCall=step.toolCall,tool=list().find(item=>item.name===toolCall.name);
  if(!tool||journal.snapshot(run.id).changes.some(change=>change.stepId===step.id))return null;
  const {operation}=tool;
  const tier=step.tier??prepare({projectId:input.projectId,operation,input:toolCall.arguments}).risk;
  if(tier==='read_only'&&tool.risk==='read_only'&&operation!=='task.wait')return {outcome:'not_applied',reason:'read_only'};
  if(tier==='paid'&&tool.risk==='paid'){
   // Only a worker dispatching a queued job or image task reaches a provider, and dispatch records the step's cost.
   // Acceptance commits that record, its request receipt and the v2 job origin in one transaction; with none of
   // them nothing was accepted, sent or billed. Any present record keeps the step for provider reconciliation.
   const receipts=operation==='generation.submit'?["SELECT 1 FROM idempotency WHERE scope='generation' AND requestId=?"]:operation==='image.generate'?['SELECT 1 FROM image_requests WHERE requestId=?','SELECT 1 FROM image_tasks WHERE requestId=?']:null;
   if(!receipts||step.cost!==undefined&&step.cost!=='pending')return null;
   if(receipts.some(sql=>db.prepare(sql).get(input.requestId))||db.prepare(`SELECT 1 FROM ${mioTable(db,'origins')} WHERE runId=? AND stepId=?`).get(input.runId,input.stepId))return null;
   return {outcome:'not_applied',reason:'atomic_receipt_absent'};
  }
  if(tier==='local_reversible'&&(isMioCanvasOperation(operation)||isMioCanvasCopyOperation(operation)))return {outcome:'not_applied',reason:'atomic_receipt_absent'};
  if(tier==='local_reversible'&&operation==='sequence.tool.timeline'&&object(step.data)&&object(step.data.speedPlan)){
   if(!isProjectStore(store)||findSequenceEditReceipt(store,input.requestId))return null;
   return {outcome:'not_applied',reason:'atomic_receipt_absent'};
  }
  if(tier!=='local_reversible'||!reversibleOperations.includes(operation as typeof reversibleOperations[number]))return null;
  // These operations have no effects outside their domain transaction. The
  // immutable domain receipt and v2 completion either both committed or neither
  // did. A present domain receipt is preserved for explicit result inspection.
  // A previs save always changes its node, so its v2 completion and Change
  // commit with it; a receipt pruned after newer saves cannot hide a commit.
  const table=operation==='project.rename'||operation==='project.notes.set'?'project_mutation_requests':operation.startsWith('previs.')?'previs_requests':operation.startsWith('reference.')?'reference_requests':operation==='subject.binding.set'?'subject_requests':operation==='asset.range.set'?'asset_range_requests':operation==='asset.disposition.set'?'asset_disposition_requests':operation==='asset.annotation.set'?'asset_annotation_requests':operation.startsWith('timeline.')?'timeline_requests':operation.startsWith('edge.')?null:'mutation_requests';
  if(table&&db.prepare(`SELECT 1 FROM ${table} WHERE requestId=?`).get(input.requestId))return null;
  return {outcome:'not_applied',reason:'atomic_receipt_absent'};
 }
 /** X4: saved values of conflicting targets, projected like any tool result.
  * Read only: never a skip check, a claim or a dispatch. */
 function currentTargets(projectId:string,targets:readonly Pick<AgentTaskTarget,'kind'|'id'>[]):AgentTaskJson[]{
  const saved=snapshot(store,projectId);
  return targets.slice(0,20).map(target=>{const value=saved[key(target.kind,target.id)]?.value;
   return {kind:target.kind,id:target.id,value:value===undefined||archivedCanvasTarget(db,target.kind,target.id,value)?null:target.kind==='node'&&isPrevisNodeRecord(value)&&value.projectId===projectId?previsTaskView(store,projectId,value):projectResult(value)};});
 }
 async function stageImport(input:{projectId:string;requestId:string;name:string;mimeType:string;dataBase64:string}):Promise<AgentTaskJson>{
  if(!store.get('projects',input.projectId))fail('AGENT_TASK_INVALID_TARGET','当前项目不存在');
  if(!/^[A-Za-z0-9+/]*={0,2}$/.test(input.dataBase64)||input.dataBase64.length%4)fail('INVALID_MEDIA','文件编码无效');
  const lut=/\.cube$/iu.test(input.name),mimeType=lut?'application/x-cube':input.mimeType,limit=(lut?7:30)*1024*1024;
  const bytes=Buffer.from(input.dataBase64,'base64');if(!bytes.length||bytes.length>limit)fail('INVALID_MEDIA',lut?'Cube文件须为1字节至7MiB':'文件大小须为1字节至30MiB');
  if(input.name.length<1||input.name.length>200||!lut&&!['image/png','image/jpeg','image/webp','video/mp4','video/webm','audio/wav','audio/mpeg','audio/mp4'].includes(mimeType))fail('INVALID_MEDIA','文件类型无效');
  const sha256=createHash('sha256').update(bytes).digest('hex');
  const previous=db.prepare(`SELECT * FROM ${mioTable(db,'imports')} WHERE requestId=?`).get(input.requestId);
  if(previous){if(previous.projectId!==input.projectId||previous.sha256!==sha256||previous.name!==input.name||previous.mimeType!==mimeType)fail('AGENT_TASK_REQUEST_CONFLICT','文件选择请求已用于其他内容');return {id:String(previous.id),handle:String(previous.id),name:String(previous.name),mimeType:String(previous.mimeType),status:String(previous.status)};}
  const id=randomUUID(),relativePath=`${importDirectory}/${id}.bin`;ensurePrivateDirectory(path.join(importRoot,importDirectory),{create:true});writePrivateFileAtomic(path.join(importRoot,relativePath),bytes,{root:importRoot,maxBytes:limit,replace:false});
  store.tx(()=>db.prepare(`INSERT INTO ${mioTable(db,'imports')}(id,projectId,requestId,name,mimeType,relativePath,sha256,status,assetId,createdAt) VALUES(?,?,?,?,?,?,?,'selected',NULL,?)`).run(id,input.projectId,input.requestId,input.name,mimeType,relativePath,sha256,new Date().toISOString()));
  return {id,handle:id,name:input.name,mimeType,status:'selected'};
 }
 async function executeImport(prepared:PreparedAgentTaskTool,context:AgentTaskToolContext,origin:AgentTaskEffectOrigin):Promise<{result:AgentTaskJson;changes:TaskChangeInput[];recorded:boolean}>{
  const handle=prepared.input.handle;if(typeof handle!=='string')fail('AGENT_TASK_INVALID_TOOL','请选择已授权文件');
  const row=db.prepare(`SELECT * FROM ${mioTable(db,'imports')} WHERE id=? AND projectId=?`).get(handle,prepared.projectId);if(!row)fail('AGENT_TASK_INVALID_TARGET','文件选择记录不属于当前项目');
  const isLut=prepared.operation==='lut.importSelected';if((row.mimeType==='application/x-cube')!==isLut)fail('AGENT_TASK_INVALID_TOOL','文件句柄类型与工具不符');
  if(isLut&&typeof row.resourceId==='string'){return {result:projectResult(await services.call('lut.inspect',{projectId:prepared.projectId,lutId:row.resourceId})),changes:[],recorded:false};}
  if(row.assetId){const asset=owned('assets',row.assetId,prepared.projectId);return {result:projectResult(asset),changes:[],recorded:false};}
  if(row.status!=='selected')fail('AGENT_TASK_UNKNOWN_RESULT','该文件导入结果未知，请先查询原任务');
  if(typeof row.relativePath!=='string'||row.relativePath!==`${importDirectory}/${String(row.id)}.bin`)fail('AGENT_TASK_INVALID_TARGET','文件选择记录无法验证');
  context.beforeEffect();
  const bytes=readPrivateFile(path.join(importRoot,row.relativePath),{root:importRoot,maxBytes:(isLut?7:30)*1024*1024});if(!Buffer.isBuffer(bytes)||createHash('sha256').update(bytes).digest('hex')!==row.sha256)fail('AGENT_TASK_INVALID_TARGET','已选文件内容发生变化');
  store.tx(()=>{context.beforeEffect();const changed=db.prepare(`UPDATE ${mioTable(db,'imports')} SET status='importing' WHERE id=? AND projectId=? AND status='selected'`).run(handle,prepared.projectId);if(changed.changes!==1)fail('AGENT_TASK_UNKNOWN_RESULT','该文件导入已受理');});
  origin.importHandle=handle;
  context.beforeEffect();const value=await services.call(isLut?'lut.import':'asset.import',{projectId:prepared.projectId,name:row.name,...(isLut?{requestId:context.requestId}:{mimeType:row.mimeType}),dataBase64:bytes.toString('base64')},{signal:context.signal});
   return {result:projectResult(value),changes:changes(prepared,snapshot(store,prepared.projectId)),recorded:origin.recorded};
 }
 function undo(change:AgentTaskChange,context:AgentTaskUndoContext):{targets:AgentTaskTarget[];retained?:boolean}{
  if(!isAgentTaskChangeReversible(change)||change.status!=='applied'||!Array.isArray(change.undo))fail('AGENT_TASK_NOT_REVERSIBLE','此项变化不能撤销');
  const undoEntries=change.undo;
  return store.tx(()=>{
   if((isMioCanvasOperation(change.operation)||isMioCanvasCopyOperation(change.operation))){
    if(!frameProject||!isProjectStore(store)||store.projectId!==change.projectId)fail('AGENT_TASK_NOT_REVERSIBLE','画布撤销不属于当前格式 4 项目');
    context.beforeEffect();context.beforeCompensation?.();
    const expected=context.expectedTargets??agentTaskUndoTargets(change,new Map());
    const targets=isMioCanvasCopyOperation(change.operation)?canvasCopy!.undo(canvasUndoEvidence(change),canvasUndoTargets(expected)):undoMioCanvasEdit(store,canvasUndoEvidence(change),canvasUndoTargets(expected));
    context.recordInside(change);
    const saved=new Map(change.targets.map(target=>[key(target.kind,target.id),target]));
    return {targets:targets.map(target=>({...saved.get(key(target.kind,target.id)),...target}))};
   }
   if(change.operation===MIO_PROJECT_FILE_IMPORT_OPERATION){
    context.beforeEffect();const owned=projectFileImportUndo(store,change);
    if(!owned||!isProjectStore(store))fail('AGENT_TASK_TARGET_CHANGED','原登记已变化或不属于本步骤');
    const target=change.targets[0]!;
    if(db.prepare(`SELECT 1 FROM ${mioTable(db,'claims')} WHERE projectId=? AND kind='asset' AND targetId=?`).get(change.projectId,owned.proof.assetId))fail('AGENT_TASK_TARGET_CLAIMED','素材仍有未保存草稿');
    if(readMioProjectImportDependenciesInside(store,owned.proof.assetId).status!=='clear')fail('AGENT_TASK_TARGET_CHANGED','素材已有消费者或依赖无法证明为空');
    context.beforeCompensation?.();context.beforeEffect();
    if(!projectFileImportUndo(store,change))fail('AGENT_TASK_TARGET_CHANGED','登记在补偿前已变化');
    if(db.prepare(`SELECT 1 FROM ${mioTable(db,'claims')} WHERE projectId=? AND kind='asset' AND targetId=?`).get(change.projectId,owned.proof.assetId))fail('AGENT_TASK_TARGET_CLAIMED','素材仍有未保存草稿');
    if(readMioProjectImportDependenciesInside(store,owned.proof.assetId).status!=='clear')fail('AGENT_TASK_TARGET_CHANGED','补偿前出现新消费者或依赖无法证明为空');
    const removed=db.prepare('DELETE FROM assets WHERE id=? AND projectId=?').run(owned.proof.assetId,change.projectId);
    if(removed.changes!==1)fail('AGENT_TASK_TARGET_CHANGED','登记已不存在');
    context.recordInside(change);
    return {targets:[{...target,revision:readRevision(store,change.projectId,'asset',owned.proof.assetId)}]};
   }
   context.beforeEffect();const current=snapshot(store,change.projectId),expected=context.expectedTargets??agentTaskUndoTargets(change,new Map());
   if(!frameDependenciesMatch(change,current,expected))fail('AGENT_TASK_TARGET_CHANGED','画框依赖的片段或字幕已变化');
   for(const target of expected){if(readRevision(store,change.projectId,target.kind,target.id)!==target.revision)fail('AGENT_TASK_TARGET_CHANGED','目标在此项变化后已被修改');if(db.prepare(`SELECT 1 FROM ${mioTable(db,'claims')} WHERE projectId=? AND kind=? AND targetId=?`).get(change.projectId,target.kind,target.id))fail('AGENT_TASK_TARGET_CLAIMED','目标仍有未保存草稿');}
   const speedReceipt=mioTimingReceiptForChange(store,change);
   if(speedReceipt&&isProjectStore(store)){
    const source=journal.step(change.stepId);
    const evidence=object(source.data)?source.data:undefined;
    const digest=evidence&&object(evidence.formatUpgrade)?evidence.upgradedEditDigest
      :evidence&&object(evidence.speedPlan)?evidence.speedPlan.digest:undefined;
    if(source.runId!==change.runId||source.status!=='completed'||
       speedReceipt.receipt.status!=='applied'||speedReceipt.receipt.actionId!==change.stepId||
       speedReceipt.inputDigest!==digest)
     fail('AGENT_TASK_NOT_REVERSIBLE','无法核对原步骤的剪辑回执');
    const requestId=`mio-speed-undo-${createHash('sha256').update(JSON.stringify([context.requestId??randomUUID(),change.stepId])).digest('hex')}`;
    const plan=prepareMioSequenceUndo(store,change.projectId,requestId,speedReceipt.receipt.actionId);
    context.beforeCompensation?.();
    applySequenceEditHistoryInside(store,'undo',plan);
    context.recordInside(change);
    return {targets:change.targets.map(target=>({...target,revision:readRevision(store,change.projectId,target.kind,target.id)}))};
   }
   const entries:Array<{before?:SnapshotEntry;after?:SnapshotEntry}>=[];
   for(const item of undoEntries){if(!object(item))fail('AGENT_TASK_INVALID_TARGET','撤销记录无效');const before=item.before,after=item.after;if(before!==undefined&&!object(before)||after!==undefined&&!object(after))fail('AGENT_TASK_INVALID_TARGET','撤销记录无效');
    const entry={...(before?{before:before as unknown as SnapshotEntry}:{}),...(after?{after:after as unknown as SnapshotEntry}:{})},identity=entry.after??entry.before;if(!identity||typeof identity.kind!=='string'||typeof identity.id!=='string'||typeof identity.table!=='string')fail('AGENT_TASK_INVALID_TARGET','撤销目标无效');
    const found=current[key(identity.kind,identity.id)];if(canonical(comparableUndo(found?.value,entry.after))!==canonical(comparableUndo(entry.after?.value,entry.after)))fail('AGENT_TASK_TARGET_CHANGED','目标已变化，无法覆盖当前编辑');entries.push(entry);
   }
   const dependencies=undoDependencies(store,change,current,entries);
   if(dependencies==='blocked')fail('AGENT_TASK_TARGET_CHANGED','目标已有新的依赖，无法撤销');
   if(dependencies==='retain'){context.retainInside(change,'保留生成记录及产物所需镜头');return {targets:[],retained:true};}
   context.beforeCompensation?.();
   if(entries.some(entry=>archivedCanvasChange(db,entry))||retainedCanvasDependency(store,change.projectId,entries))fail('AGENT_TASK_TARGET_CHANGED','画布目标已删除或已有画布历史引用，无法撤销');
   const timelineTargets=entries.filter(entry=>(entry.after??entry.before)!.kind.startsWith('timeline'));
   // References are removed before their source node/shot. Restoration inserts
   // the owning rows first, then edges, so all domain relations remain valid.
   const rows=entries.filter(entry=>!timelineTargets.includes(entry)).sort((a,b)=>{
    const aEdge=(a.after??a.before)!.kind==='edge',bEdge=(b.after??b.before)!.kind==='edge';return aEdge===bEdge?0:aEdge?(a.before?1:-1):(b.before?-1:1);
   });
   for(const entry of rows)compensateRow(change.projectId,entry);
   if(timelineTargets.length)services.compensateAgentTimelineInside(change.projectId,timelineTargets.map(entry=>({kind:(entry.after??entry.before)!.kind,id:(entry.after??entry.before)!.id,before:entry.before?.value??null,after:entry.after?.value??null})));
   context.recordInside(change);
   return {targets:change.targets.map(target=>({...target,revision:readRevision(store,change.projectId,target.kind,target.id)}))};
  });
 }
 /** An earlier previs scene comes back as a new scene revision: save receipts
  * and open editors know the numbers already used. Keyframe thumbnails that no
  * longer match their camera go, as when the scene is saved. */
 function restorePrevisScene(value:Value,current:unknown):void{
  if(!object(current)||current.type!=='previs'||!isPrevisScene(current.scene)||!isPrevisScene(value.scene)||typeof current.sceneRevision!=='number')fail('AGENT_TASK_TARGET_CHANGED','预演节点记录已改变');
  if(canonicalPrevisValue(value.scene)===canonicalPrevisValue(current.scene)){value.sceneRevision=current.sceneRevision;return;}
  value.sceneRevision=current.sceneRevision+1;
  if(usesPrevisSchema(db))prunePrevisThumbnails(db,String(value.id),current.scene,value.scene);
 }
 function compensateRow(projectId:string,entry:{before?:SnapshotEntry;after?:SnapshotEntry}):void{
  const identity=(entry.after??entry.before)!,table=identity.table;
  if(Object.hasOwn(rowTables,table)||table==='projects'){
   if(!entry.before){
    if(!['shots','nodes','edges'].includes(table))fail('AGENT_TASK_NOT_REVERSIBLE','此产物不可删除');
    if(table!=='edges'){
     if(db.prepare("SELECT 1 FROM edges WHERE projectId=? AND (json_extract(data,'$.source')=? OR json_extract(data,'$.target')=?) LIMIT 1").get(projectId,identity.id,identity.id))fail('AGENT_TASK_TARGET_CHANGED','目标已有新连线');
     if(table==='shots'&&db.prepare("SELECT 1 FROM jobs WHERE projectId=? AND json_extract(data,'$.shotId')=? LIMIT 1").get(projectId,identity.id))fail('AGENT_TASK_TARGET_CHANGED','镜头已有生成任务');
    }
    db.prepare(`DELETE FROM ${table} WHERE id=? AND projectId=?`).run(identity.id,projectId);return;
   }
   const current=store.get(table,identity.id),value={...entry.before.value};
   if(object(current)&&typeof current.revision==='number')value.revision=current.revision+1;
   if(Object.hasOwn(value,'updatedAt'))value.updatedAt=new Date().toISOString();
   if(table==='nodes'&&value.type==='previs')restorePrevisScene(value,current);
   store.put(table,value);return;
  }
  const descriptor=extraTables[table];if(!descriptor||!reversibleMetadata.has(identity.kind))fail('AGENT_TASK_NOT_REVERSIBLE','此项没有安全补偿操作');
  const row=db.prepare(`SELECT * FROM ${table} WHERE ${descriptor.id}=? AND projectId=?`).get(identity.id,projectId);
  if(!row)fail('AGENT_TASK_TARGET_CHANGED','目标记录已改变');
  let value:Value;
  if(entry.before)value={...entry.before.value};
  else {const defaults=defaultMetadataCompensation(identity.kind,row);if(defaults===null){db.prepare('DELETE FROM asset_ranges WHERE assetId=? AND projectId=?').run(identity.id,projectId);return;}value=defaults;}
  if(typeof row.revision==='number')value.revision=row.revision+1;
  if(Object.hasOwn(value,'updatedAt'))value.updatedAt=new Date().toISOString();
  const fields=Object.keys(value).filter(field=>field!==descriptor.id&&field!=='projectId');
  const values=fields.map(field=>{const item=value[field];if(typeof item==='string'||typeof item==='number'||item===null)return item;throw new TypeError('Invalid compensation SQL value');});
  db.prepare(`UPDATE ${table} SET ${fields.map(field=>`"${field}"=?`).join(',')} WHERE ${descriptor.id}=? AND projectId=?`).run(...values,identity.id,projectId);
 }

 return {list,diagnosticList,generationServiceIssue,prepare,prepareProjectFileImport,lookupProjectFileImport,parameterFeedback,execute,undo,stageImport,wait:waitTask,recoverWait,recoverLocalUnknown,recoverFormatUpgrade,currentTargets,snapshot:(projectId:string)=>snapshot(store,projectId),dispose:()=>{canvasCopy?.dispose();removeObserver();removeFence();removeJobOrigins();removeDispatchRecorder();removeTargetGate();}};
}
export type AgentTaskTools=ReturnType<typeof createAgentTaskTools>;
