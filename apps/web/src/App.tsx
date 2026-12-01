import {assetMediaPrepareResponseSchema} from '../../../packages/contracts/src/asset-media.ts';
import type {NewProjectFormatVersion} from '../../../packages/contracts/src/project-entry.ts';
import {PROJECT_READER_UPDATE_REQUIRED} from '../../../packages/contracts/src/project-reader-requirements.ts';
import {useProjectMedia} from './use-project-media.ts';
import type {ProjectMediaOwner} from './project-media-state.ts';
import {sameMediaOwner} from './project-media-state.ts';
import {ProjectMediaProvider} from './project-media-read-gate.tsx';
import {ProjectMediaDialogs} from './ProjectMediaDialogs.tsx';
import {readProjectMediaNativeClient} from './project-media-native-client.ts';
import {createProjectMediaCloseReader} from './project-media-native-close.ts';
import {NativeProjectLocationRisk} from './NativeProjectEntryDialogs.tsx';
import type {NativeProjectEntryActions} from './native-project-entry.ts';
import {timelineAudioMediaReadable} from './project-media-readability.ts';
import type {AssetImportBridge,NativeAssetSelection} from '../../desktop/src/asset-import-preload.ts';
import type {CanvasClipboardBridge} from '../../desktop/src/canvas-clipboard.ts';
import { videoBindingCapabilities, parseVideoBinding } from '../../../packages/contracts/src/video-providers.ts';
import {ChevronDown, Clock, Film, WorkbenchIcon} from '@mioon/ui/components/workbench-icons';
import {touchesLockedTrack} from './timeline-track-locks.ts';
import { timelineCrossfadeCandidates } from './timeline-crossfade-state.ts';
import {useExportActivity} from './use-export-activity.ts';
import {useTaskDispositions} from './task-disposition-client.ts';
import AgentEditingBoundary, { acquireAgentEditingTarget, agentEditingTargetActive, holdAgentEditingTarget, watchAgentEditingClose, agentEditingProof, refreshAgentEditingTargets, subscribeAgentEditingChanges, releaseCleanAgentEditingOnPageHide, releaseUnobservedAgentEditingTarget, setNativeAgentEditingWindowOwner, settleDiscardedAgentEditingDrafts } from './AgentEditingBoundary.tsx';
import { createAgentChangeMarks, locateAgentTaskChange, revealMioFollowTimeline } from './agent-task-location.ts';
import MioFollowLayer from './MioFollowLayer.tsx';
import type { MioFollowFocus, MioFollowLocation, MioFollowTarget } from './mio-follow.ts';
import { timelineClientPointAtFrame } from './timeline-view-geometry.ts';
import type { AgentTaskReveal } from './agent-task-location.ts';
import { createAgentReviewMarks } from './agent-task-reviews.ts';
import type { AgentReviewReveal, ReviewIssueEntry } from './agent-task-reviews.ts';
import ProjectHistoryDialog from './project-file/ProjectHistoryDialog.tsx';
import type {ProjectFeatureAdmission} from './project-feature-admission.ts';
import {ProjectRulesController} from './project-file/ProjectRulesController.tsx';
import {readProjectBackupNativeActions} from './project-backup-native.ts';
import {readProjectEntryMetadata} from './project-entry-read.ts';
import ProjectBackupRecovery, {canOfferBackupRecovery} from './ProjectBackupRecovery.tsx';
import TargetMarkLayer from './TargetMarkLayer.tsx';
import type { AgentTaskChange } from '../../../packages/contracts/src/agent-tasks-v2.ts';
import TaskPopover from './TaskPopover.tsx';
import Login from './LoginScreen.tsx';
import CanvasToolbar from './CanvasToolbar.tsx';
import CanvasOverview from './CanvasOverview.tsx';
import {CanvasArchivePopover, CanvasDeleteDialog, CanvasEditToast, CanvasSelectionFrame, CanvasSelectionInspector, CanvasSelectionMenu, CanvasSelectionSummary} from './CanvasEditingControls.tsx';
import {useCanvasEditing} from './use-canvas-editing.ts';
import type {CanvasSelectionItem} from './CanvasEditingControls.tsx';
import {canvasEditErrorCode} from './canvas-editing-state.ts';
import {canvasClipboardInText, canvasClipboardShortcut, canvasGroupMoves, canvasOwnsShortcutFocus, canvasSelectionTargets, canvasShortcut, canvasShortcutInText, supportsCanvasEditing, toggleCanvasSelection} from './canvas-selection.ts';
import {Format5DeleteDialog} from './CanvasEditingControls.tsx';
import {createCanvasClipboard, eventCanvasClipboard, webCanvasClipboard} from './canvas-clipboard.ts';
import type {CanvasClipboardReader, CanvasClipboardWriter} from './canvas-clipboard.ts';
import {CANVAS_CLIPBOARD_LIMITS} from '../../../packages/contracts/src/canvas-editing.ts';
import {CANVAS_GRID} from '../../../packages/contracts/src/canvas-position.ts';
import type {CanvasEditBase, CanvasTarget} from '../../../packages/contracts/src/canvas-editing.ts';
import type {CanvasLayoutInput, CanvasLayoutMove} from '../../../packages/contracts/src/canvas-tidy-layout.ts';
import CanvasEmptyState from './CanvasEmptyState.tsx';
import StoryboardStrip from './StoryboardStrip.tsx';
import { UiPreferencesNotice } from './SettingsAppearance.tsx';
import { useUiPreferences } from './UiPreferencesProvider.tsx';
import { WorkbenchTopbar, WorkbenchInspectorTabs } from './WorkbenchShell.tsx';
import { WorkbenchPanelHeader } from './WorkbenchPanelHeader.tsx';
import { WorkbenchButton, WorkbenchDialogContent } from '@mioon/ui/components/workbench-controls';
import { savedClipLoudnessFields } from './timeline-clip-loudness-context.ts';
import './version-comparison.css';
import VersionComparison from './VersionComparison.tsx';
import { comparisonCurrent } from './version-comparison-state.ts';
import { WorkspaceVisibilityProvider } from './workspace-visibility.tsx';
import { preflightErrorMessage, preflightIssueMessage } from './export-preflight-state.ts';
import ExportPreview from './ExportPreview.tsx';
import { isExportPreviewRange, suggestedExportPreviewRange, exportPreviewContextKey, exportPreviewResult } from './export-preview-state.ts';
import { markSettingsClick, type SettingsClick } from './settings-diagnostics.ts';
import { SettingsConnectionForms } from './SettingsConnectionForms.tsx';
import { providerDisplayName, jobStatusDescriptor, statusDescriptor, cancelledBeforeSubmit, unsubmittedVideoConnection } from './creation-i18n.ts';
import { message as msg, renderMessage as renderCoreMessage, type DisplayMessage, type Locale } from '../../../packages/i18n/src/index.ts';
import LanguageControl from './LanguageControl.tsx';
import WebSettingsCenter from './WebSettingsCenter.tsx';
import { hasOpenWorkbenchModal } from './workbench-modal-state.ts';
import {createDesktopMenuController, readDesktopMenuBridge, workbenchMenuView, nativeMenuTextFocus, nativeMenuSpaceShortcut, nativeMenuSpaceTarget} from './desktop-menu-client.ts';
import type {MenuCommandId, MenuCommandView, MenuPlaybackControl, MenuRemovalControl} from './desktop-menu-client.ts';
import { useI18n } from './i18n/I18nProvider.tsx';
import { claimProjectDocumentTitle } from './document-title.ts';
import './timeline-audio-preview.css';
import {useTimelineAudioPreview,timelineAudioPreviewSourceIdentity,timelineAudioPreviewPosition,seekTimelineAudioPreview} from './use-timeline-audio-preview.ts';
import {createTimelinePlaybackClock} from './timeline-playback-clock.ts';
import { createEditorWindowInputs } from './editor-window-inputs.ts';
import { combineNativeEntryClose } from './native-entry-close.ts';
import { createNativeProjectLocation } from './native-project-location.ts';
import { createNativeAudioPreviewAdmission } from './native-audio-preview-adapter.ts';
import { useEditorSettingsScope } from './editor-settings-scope.ts';
import { editorInitialSelection, useEditorWindowStatus, openNativeSettings, revealNativeProjects } from './editor-native-window.ts';
import { isProjectWindowId, projectWindowOpenFailure, type ProjectWindowOpenFailure } from '../../desktop/src/project-window-protocol.ts';
import EditorWindowOpening from './EditorWindowOpening.tsx';
import { useExportRange } from './export-range-state.ts';
import { deriveTimelineAssetUsage, retainTimelineAssetUsage } from './timeline-asset-usage.ts';
import { locateTimelineAssetUse, matchesTimelineAssetUse, revealTimelineAssetUse } from './timeline-asset-navigation.ts';
import { Badge } from '@mioon/ui/components/badge';
import { useConfirmation } from '@mioon/ui/components/workbench-confirm';
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogClose } from '@mioon/ui/components/dialog';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuCheckboxItem, DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent } from '@mioon/ui/components/dropdown-menu';
import { Tabs, TabsList, TabsTrigger } from '@mioon/ui/components/tabs';
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '@mioon/ui/components/collapsible';
import { WorkbenchTooltip } from './WorkspaceControls.tsx';
import { Button } from '@mioon/ui/components/button';
import { Input } from '@mioon/ui/components/input';
import { Textarea } from '@mioon/ui/components/textarea';
import { Label } from '@mioon/ui/components/label';
import { WorkbenchSelect } from './WorkspaceControls.tsx';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {SubjectReference} from '@mioon/contracts';
import type {NativeAudioPreviewBridge} from '@mioon/contracts/native-audio-preview';
import type {ClipInspectorSnapshot, ClipInspectorRetention} from './clip-inspector-retention.ts';
import type {ReplacementReview} from './clip-source-replacement.ts';
import type {ExportRangeDraft, ExportRangeContext} from './export-range-state.ts';
import type {DeliveryNameContext, DeliveryNameState} from './export-delivery-state.ts';
import {createTimelineDeliveryNameController} from './export-delivery-state.ts';
import type {LocalDeliveryContext, LocalDeliveryController, LocalDeliveryState} from './local-delivery-state.ts';
import type {SubtitleContext, SubtitleIntent, SubtitleState} from './subtitle-state.ts';
import {createSubtitleController} from './subtitle-state.ts';
import type {TimelineFormatContext, TimelineFormatIntent, TimelineFormatState} from './timeline-format-state.ts';
import {createTimelineFormatController} from './timeline-format-state.ts';
import type {TimelineClipLoudnessContext} from './timeline-clip-loudness-state.ts';
import type {TimelineMixLoudnessContext, TimelineMixLoudnessController, TimelineMixLoudnessState} from './timeline-mix-loudness-state.ts';
import type {SubtitleTimeline} from './subtitle-state.ts';
import type {TimelineAudioPreviewContext} from './use-timeline-audio-preview.ts';
import type {ComparisonBinding, ComparisonContext} from './version-comparison-state.ts';
import type {TaskWorkspaceContext} from './task-workspace-intent.ts';
import type {GenerationAsset, GenerationProvider, GenerationShot, GenerationVideoInput} from './generation-settings.ts';
import type {ProjectEntryIdentityOwner} from './project-entry-identity.ts';
import type {ProjectHomeProject} from './ProjectHome.tsx';
import type {SettingsPage} from './settings-window-state.ts';
import type {NativeCloseRegistry} from './native-close-state.ts';
import type {ProjectOpenAttempt} from './project-open-state.ts';
import type {ImageEditIntent} from './image-edit-intent.ts';
import type {EditorWindowBinding} from './editor-native-window.ts';
import type {PendingData, PendingEntry} from './submissions.ts';
import type {ProjectWindowSettingsSlot,ProjectWindowContext} from './desktop-window-client.ts';
import type {FitPadding} from './canvas-fit.ts';
import type {FitViewOptions} from '@xyflow/react';
import type {NativeEntryCloseSnapshot} from './native-entry-close.ts';
import type {SubjectState} from './subject-state.ts';
import {createSubjectController} from './subject-state.ts';
import type {TimelineLoudnessApplyController} from './timeline-loudness-apply-state.ts';
import { schemas as productionSchemas, timelineCrossfadeEnvelopes, TIMELINE_EXPORT_DEFAULT_SETTINGS, TIMELINE_MUTATION_OPERATIONS, TIMELINE_SHOT_SYNC_LIMITS, isTimelineMutationResponse as productionTimelineMutationResponse, isTimelineRenderRecord as productionTimelineRenderRecord, isSequenceTimelineFormat, REFERENCE_MUTATION_OPERATIONS, isReferenceMutationResponse, hasRequestNotAppliedProof, isSubjectGenerationResponse, isSubjectGenerationRetryResponse } from '@mioon/contracts';
import { ReactFlow, Background, BackgroundVariant, MiniMap, SelectionMode, applyNodeChanges, getViewportForBounds, useNodesInitialized, useReactFlow, type Edge as FlowEdge, type Node as FlowNode, type NodeChange } from '@xyflow/react';
import { measuredFitPadding } from './canvas-fit.ts';
import { chooseCanvasPosition } from './canvas-position.ts';
import { appendableShots, refreshSkipSentence, shotSyncErrorMessage, shotTimelineStatuses, sourceRefreshSkips, staleClipSources, videoLaneLabel } from './timeline-source-freshness.ts';
import type { SourceRefreshSkip } from './timeline-source-freshness.ts';
import TimelineSourceBanner from './TimelineSourceBanner.tsx';
import type { SourceRefreshOutcome } from './TimelineSourceBanner.tsx';
import Icon from './icons.tsx';
import BrandMark from './BrandMark.tsx';
import ProjectHome from './ProjectHomeDirectoryScreen.tsx';
import './project-home.css';
import { createNativeCloseRegistry, installNativeCloseAdmission } from './native-close-state.ts';
import type {NativeQuitWorkItem, NativeQuitWorkKind} from './native-close-state.ts';
import { readNativeLegacyClose } from './native-close-legacy.ts';
import { createSettingsNavigationRegistry } from './settings-navigation-state.ts';
import { projectOpenAttempt, canPublishProjectOpen, projectResponseMatches, projectOpenFailureKind } from './project-open-state.ts';
import {formatUpgradeNotice, openProjectReadOnly, readProjectFormatUpgrade, upgradeProjectFormat} from './project-format-upgrade-client.ts';
import type {ProjectFormatChoice, ProjectFormatNotice} from './project-format-upgrade-client.ts';
import {ProjectFormatReadOnlyDialog, ProjectFormatUpgradeDialog} from './project-file/ProjectFormatUpgradeDialog.tsx';
import {ProjectHistoryRecoveryDialog} from './project-file/ProjectHistoryRecoveryDialog.tsx';
import type {ProjectFormatReadOnlyView, ProjectFormatUpgradePreview} from '../../../packages/contracts/src/project-format-upgrade.ts';
import Inspector from './Inspector.tsx';
import SubjectVideoSummary from './SubjectVideoSummary.tsx';
import { subjectVideoIdentity, subjectVideoProfileIdentity, ARK_SUBJECT_WARNING_MESSAGE, MOCK_SUBJECT_WARNING_MESSAGE } from './subject-video.ts';
import { VideoFrameSummary } from './VideoFrameControls.tsx';
import TaskCenter from './TaskCenter.tsx';
import { captureTaskWorkspaceIntent, navigateTaskShot } from './task-workspace-intent.ts';
import { createEditTaskController } from './edit-task-controller.ts';
import { isDurableEditOperation, taskInputKey } from './edit-task-client.ts';
import AgentWorkspace, { AgentDockPane } from './AgentWorkspace.tsx';
import { makeAgentTimelineClipSelection, makeAgentTimelineGainSelection, agentTimelineGainBlockedReason, agentTimelineGainBlockedDescriptor } from './agent-timeline-context.ts';
import ImageGeneration from './ImageGeneration.tsx';
import { captureImageEditIntent, imageEditIntentSource } from './image-edit-intent.ts';
import AssetLibrary from './AssetLibrary.tsx';
import CompactPanelRail from './CompactPanelRail.tsx';
import { useSubjects } from './use-subjects.ts';
import { useSubjectVariants } from './use-subject-variants.ts';
import { createImageReviewClient } from './image-review.ts';
import { createImageSettingsClient } from './image-settings.ts';
import { useAssetAnnotations } from './use-asset-annotations.ts';
import { annotationKey, annotationError } from './asset-annotation-state.ts';
import { useAssetDispositions } from './use-asset-dispositions.ts';
import { dispositionKey } from './asset-disposition-state.ts';
import ExportHistoryList from './ExportHistoryList.tsx';
import DeliveryWorkspace from './DeliveryWorkspace.tsx';
import TimelineExportPreflight, {type PendingExportCheckView} from './TimelineExportPreflight.tsx';
import { useExportPreflight } from './use-export-preflight.ts';
import { useExportSamplePeak } from './use-export-sample-peak.ts';
import { useExportLoudness } from './use-export-loudness.ts';
import { useTimelineMixLoudness } from './use-timeline-mix-loudness.ts';
import TimelineMixLoudness from './TimelineMixLoudness.tsx';
import TimelineDialogueLoudness from './TimelineDialogueLoudness.tsx';
import { useDialogueLoudness } from './use-dialogue-loudness.ts';
import type { DialogueLoudnessContext, DialogueLoudnessView } from './dialogue-loudness-state.ts';
import TimelineLoudnessApply from './TimelineLoudnessApply.tsx';
import { useTimelineLoudnessApply } from './use-timeline-loudness-apply.ts';
import { timelineLoudnessApplyRecoveryScope } from './timeline-loudness-apply-state.ts';
import { submitTimelineLoudnessApply } from './timeline-loudness-apply-submit.ts';
import { timelineMixLoudnessViewState } from './timeline-mix-loudness-state.ts';
import { useExportSettings } from './use-export-settings.ts';
import { useTimelineDeliveryName } from './export-delivery-state.ts';
import { useLocalDelivery } from './local-delivery-state.ts';
import DeliveryDraftRecovery from './DeliveryDraftRecovery.tsx';
import Timeline, { ASSET_DRAG, assetKind, dragAsset } from './Timeline.tsx';
import type {TimelineGenerateTarget} from './Timeline.tsx';
import GenerateInEditingPanel from './edit-ui/GenerateInEditingPanel.tsx';
import {committedGenerateClip, editingPlaceholderPanelShotId, generatePlaceholderIntent, generateResizeIntent, mainTrackGenerateAroundPlacement} from './edit-ui/generate-in-editing.ts';
import TimelineInspector from './TimelineInspector.tsx';
import CopyMoveConfirmDialog from './edit-ui/CopyMoveConfirmDialog.tsx';
import type {EditUiCopyMoveRequest} from './edit-ui/CopyMoveConfirmDialog.tsx';
import EditUiNoticeBar, {EditUiUnknownBar} from './edit-ui/EditUiNotice.tsx';
import TimelineClipContextMenu from './TimelineClipContextMenu.tsx';
import ClipSpeedSection from './speed-ui/ClipSpeedSection.tsx';
import {buildSpeedProcessingTaskCenterEntries} from './speed-ui/SpeedProcessingTaskCard.tsx';
import {buildSpeedProcessingOverviewItems, buildTimelineClipSpeedViews} from './speed-ui/speed-presentation.ts';
import {
  DEFAULT_FREEZE_DURATION_FRAMES,
  buildClipSpeedIntent,
  buildFreezeFrameIntent,
  canFreezeClipAtPlayhead,
  clipSupportsSpeed,
  selectClipProcessingItem,
  settingFromClip,
  speedPreviewErrorKey,
  timelineSpeedEnabled,
} from './speed-ui/speed-model.ts';
import {useSpeedProcessing} from './speed-ui/use-speed-processing.ts';
import type {ClipTiming, SequenceEditSpeedIntent, SpeedSetting} from '../../../packages/contracts/src/timeline-speed.ts';
import './speed-preview/speed-preview.css';
import SpeedClipThumbnailStrip from './speed-preview/SpeedClipThumbnailStrip.tsx';
import {buildClipSpeedPreviewBinding, buildSpeedWaveformWindow, projectSpeedClipWaveformEntry} from './speed-preview/speed-preview-model.ts';
import {useSpeedPreviewMedia} from './speed-preview/use-speed-preview-media.ts';
import {useSpeedPreviewAudio} from './speed-preview/use-speed-preview-audio.ts';
import ClipAudioTaskToast from './ClipAudioTaskToast.tsx';
import type {ClipAudioToastTarget} from './ClipAudioTaskToast.tsx';
import {readFcpExportBridge, isFcpExportChosenDestination} from './fcp-export-bridge.ts';
import {applyFcpTaskUpdate, fcpRetryInput, isFcpExportHistoryRow, mergeFcpExportHistory, mergeFcpStartReceipt, needsFcpTaskStatus, ownsFcpStartPresentation} from './fcp-export-state.ts';
import type {FcpExportTaskRecord} from './fcp-export-state.ts';
import FcpExportDialog, {FcpExportToast, fcpExportTaskCenterEntries, fcpExportTaskOverviewItems} from './FcpExportDialog.tsx';
import type {FcpExportDialogPhase} from './FcpExportDialog.tsx';
import {FCP_EXPORT_TASK_KIND, fcpExportCancelOutputSchema, fcpExportErrorSchema, fcpExportGetOutputSchema, fcpExportPreviewOutputSchema, fcpExportStartOutputSchema} from '../../../packages/contracts/src/fcp-export.ts';
import {PREMIERE_EXPORT_TASK_KIND} from '../../../packages/contracts/src/premiere-export.ts';
import type {FcpExportDestination, FcpExportError, FcpExportPreviewOutput, FcpExportStartInput} from '../../../packages/contracts/src/fcp-export.ts';
import {clipContextMenuPlan} from './clip-sound-state.ts';
import type {EditUiNotice} from './edit-ui/EditUiNotice.tsx';
import ShotDialogue from './ShotDialogue.tsx';
import {format5AnchorConflictPresentation, format5ClipInspectorEdit, format5ClipPropertyEdit, format5ConflictIds, format5DialogueConflictPresentation, format5PanelErrorKey, format5PropertiesIntent, format5SubtitleEdit} from './edit-ui/format5-panel-edits.ts';
import {isSequenceEditNoop, LostResponseState, refreshOnSequenceEditNoop} from './edit-ui/lost-response.ts';
import type {LostResponseView, SequenceDialogueConflict} from './edit-ui/lost-response.ts';
import {Format5EditSession, format5BoardFailureMessageKey, format5CommandErrorMessageKey, format5CopyAsNewShotCommand, format5EditUiTimeline, format5HistoryScope, format5InsertAssetCommand, format5InspectorSequence, format5MoveCommand, format5MoveOffTrackCommand, format5PasteClipCommand, format5PasteStartFrame, format5PatchCommand, format5Projection, format5RemoveCommand, format5SceneSplitNotice, format5SplitCommand, format5TimelineHistoryState, format5TrimCommand, format5UserUndoBlocked, format5VersionCommand} from './edit-ui/session.ts';
import type {SequenceOutcome} from './edit-ui/session.ts';
import {previewFormat5DragConflict} from './edit-ui/drag-conflict-preview.ts';
import type {Format5DragPreviewTarget} from './edit-ui/drag-conflict-preview.ts';
import type {SequenceHistoryView} from './edit-ui/session.ts';
import BoardUiLive from './board-ui/BoardUiLive.tsx';
import BoardInspector from './board-ui/BoardInspector.tsx';
import {format5GenerationInputService} from './board-ui/generation-input-request.ts';
import {resolveBoardGenerationSelection} from './generation-service-choices.ts';
import {format5GenerationEntry} from './format5-generation-entry.ts';
import {BoardUiSession} from './board-ui/live-session.ts';
import type {BoardMountView, BoardOutcome} from './board-ui/live-session.ts';
import {boardDeleteIntent, boardNodeCreateIntent, boardNodeUpdateIntent, boardRestoreIntent, boardShotUpdateIntent, boardVersionIntent, projectLiveBoard,
  subjectBindingDetachOperation, subjectBindingModeOperation, subjectBindingRestoreOperation,
  subjectCardDeleteOperation} from './board-ui/live.ts';
import type {BoardBinding} from './board-ui/live-session.ts';
import type {SequenceEditAllocation, SequenceEditGenerateIntent, SubjectEditOperation} from '../../../packages/contracts/src/sequence-edit.ts';
import {referenceDetachRequest, referenceReorderRequest, referenceRoleRequest} from './board-ui/inputs.ts';
import type {BoardEditRequest, SequenceGenerationInputView} from './board-ui/inputs.ts';
import { retainClipInspector, retainClipWorkbench } from './clip-inspector-retention.ts';
import SubtitleInspector from './SubtitleInspector.tsx';
import { useSubtitles } from './use-subtitles.ts';
import { subtitleAcknowledged } from './subtitle-state.ts';
import TimelineFormatPanel from './TimelineFormatPanel.tsx';
import { useTimelineFormat } from './use-timeline-format.ts';
import { timelineFormatAcknowledged } from './timeline-format-state.ts';
import { clipReplacementAcknowledged, clipReplacementErrorDescriptor, clipReplacementReviewIssue } from './clip-source-replacement.ts';
import Preview from './Preview.tsx';
import SourceRangeInspector from './SourceRangeInspector.tsx';
import FrameExtractionPanel from './FrameExtractionPanel.tsx';
import {parseAgentTaskRecoveryLocation,resolveAgentTaskRecoveryLocation} from './agent-task-recovery-location.ts';
import type {AgentTaskRecoveryIntent} from './agent-task-recovery-location.ts';
import { useFrameExtraction } from './use-frame-extraction.ts';
import { frameCaptureBusy } from './frame-extraction.ts';
import { useSceneDetection } from './use-scene-detection.ts';
import { sceneErrorMessage, sceneSourceIssueMessage, sceneStoryboardErrorMessage, sceneStoryboardFailed, sceneTaskActive } from './scene-detection.ts';
import type { SceneShotsTask, SceneTask } from './scene-detection.ts';
import SceneDetectionDialog from './SceneDetectionDialog.tsx';
import StoryboardBatchInspector from './StoryboardBatchInspector.tsx';
import SubjectInspector from './SubjectInspector.tsx';
import StoryboardBatchFrame from './StoryboardBatchFrame.tsx';
import StoryboardToast from './StoryboardToast.tsx';
import { sceneAgo, storyboardBatchSummary, storyboardUndoReason } from './scene-storyboard.ts';
import { sceneTime } from './scene-cuts.ts';
import AssetSceneSummary from './AssetSceneSummary.tsx';
import { sceneOverviewItems } from './scene-task-views.ts';
import { sceneTaskCenterEntries } from './SceneTaskCard.tsx';
import { speedProcessingTaskViews } from './timeline-processing-tasks.ts';
import { useSourceRange } from './use-source-range.ts';
import { sourceRangeAddPlan, sameSourceSnapshot } from './source-range-state.ts';
import { Media, nodeTypes } from './Nodes.tsx';
import { createPortal } from 'react-dom';
import { DEFAULT_TIMELINE_OUTPUT_PRESET, isPrevisNodeRecord, timelineOutputPreset } from '@mioon/contracts';
import type { PrevisScene } from '@mioon/contracts';
import PrevisInspector from './previs/PrevisInspector.tsx';
import PrevisEditorHost from './previs/PrevisEditorHost.tsx';
import { usePrevisKeyframeThumbnails, usePrevisThumbnails } from './previs/use-previs-thumbnails.ts';
import { previsThumbnailOutdated } from './previs/previs-thumbnails.ts';
import { previsEdgeLabel, previsFrameIssue, publishedPrevisFrameRatio, previsKeyframeOfAsset } from './previs/previs-output.ts';
import type { PrevisFrameOutcome, PrevisFrameRequest, PrevisFrameUndo, PrevisImportOutcome, PrevisImportRequest, PrevisUndoOutcome } from './previs/previs-output.ts';
import { createPrevisNode } from './previs/previs-create.ts';
import { createPrevisEditorRpc } from './previs/previs-format5-rpc.ts';
import { previsSubjectChoices } from './previs/previs-subject.ts';
import { publishPrevisOutput } from './previs/previs-publication.ts';
import { previsFrame } from './previs/previs-camera.ts';
import { ApiError, rpc as productionRpc, requestId, activeJob, assetUrl, versionUrl } from './api.ts';
import { importAcknowledged, importBusyFeedback, importFeedback, renderImportFeedback } from './import-feedback.ts';
import { generationSelection, generationParameters, generationVideoInput, shotWithGenerationParameters, generationProviderForModel, findGenerationProvider, generationProviderIdentity, generationInputIssue, providerAvailabilityIssue, inputModeLabel, inputModeDescriptor, generationInputIssueDescriptor, providerAvailabilityDescriptor, generationReferences, generationReferenceIdentity, generationMediaReferences, checkGenerationMediaReferences, providerStatus, videoGenerationServiceAvailable } from './generation-settings.ts';
import { generationAspectError, generationFrameMatches, prepareGenerationAspect } from './generation-settings.ts';
import { timelineOutputRatio } from '../../../packages/contracts/src/timeline-output-geometry.ts';
import { isGenerationAspectNotApplied, isGenerationAspectResponse } from '../../../packages/contracts/src/generation-aspect.ts';
import type { GenerationAspectSource } from '../../../packages/contracts/src/generation-aspect.ts';
import { readGenerationProviderDirectory } from './video-provider-directory.ts';
import { pendingForProject, prepareSubmission, prepareRequestReplay, readPending, clearPending, reconcilePending, isSubjectRetryPending } from './submissions.ts';
import { createRequestOutcomeClient } from './request-outcome-client.ts';
import { rereadProjectPending, rereadEvidence } from './pending-reread.ts';
import { isMutationOperation, assertMutationOwner, prepareMutation, mutationNotApplied, validateMutationResponse } from './mutation-submissions.ts';
import { defaultWorkspaceState, reconcileWorkspaceState, sourceForAsset } from './workspace-state.ts';
import { createWorkspacePreferences } from './workspace-preferences.ts';
import {createProjectEntryIdentityOwner, readProjectEntryIdentity} from './project-entry-identity.ts';
import ProjectEntryIdentityStatus from './ProjectEntryIdentityStatus.tsx';
import {projectDirectoryProjects} from './project-directory-presentation.ts';
import TopbarSaveStatus from './TopbarSaveStatus.tsx';
import { chooseInitialProject, retainLastProjectScope, createProjectBootGuard } from './last-project-navigation.ts';
import { migrateBrowserStorage } from './storage-migration.ts';
import { timelineHistoryState } from './timeline-history.ts';
import {aspectFrameAssetRatio, aspectFrameFailureMessage, aspectFrameIntent, aspectFrameSnapshot, aspectFrameUndoEntry,
  isAspectFrameVisual, readAspectFrameAssetSize, sameAspectFrameVersion, type AspectFrameChange, type AspectFrameSnapshot} from './aspect-frame-state.ts';
import type {AspectFrameView} from './AspectFrameControls.tsx';
import type {TimelineOutputRatio} from '../../../packages/contracts/src/timeline-output-geometry.ts';
import { timelineHistoryActionForKey, timelineSplitActionForKey } from './timeline-keyboard.ts';
import { timelineSplitState } from './timeline-split.ts';
import { assetTimelineDuration } from './timeline-snapping.ts';
import { defaultWorkspaceLayout } from './workspace-layout.ts';
import { transformFrame as clipTransformFrame } from './clip-transform-state.ts';
import type { PreviewTransformBox } from './ClipTransformBox.tsx';
import type { ClipTransform } from '@mioon/contracts';
import { clipTransitionPredecessor, clipTransitionRoom, sourceFrameCount, type ClipTransition } from '@mioon/contracts';
import type { TransitionContext } from './clip-transition-state.ts';
import { PanelBoundary, PanelRecall, PanelResizeHandle, usePanelGeometry } from './WorkspacePanels.tsx';
import { REFERENCE_SOURCE_HANDLE, REFERENCE_TARGET_HANDLE, isReferenceEdge, referenceForShot, isReferenceOperation, hasPendingReference, isImageReferenceNode, referenceAttachIssueDescriptor, canvasEdge } from './reference-connections.ts';


// Local view/state types. Runtime values stay untyped where the legacy modules
// that own them are still being migrated; these interfaces describe exactly the
// fields this shell reads and writes.
export type WorkspaceMode = 'canvas' | 'editing';
export type AuthState = true | false | 'error' | null;
export type ToastTone = 'success' | 'warning' | 'error';
export interface AppProject {id: string; name: string; description?: string; revision: number; createdAt?: string; updatedAt?: string; [key: string]: unknown}
export interface AppAsset extends GenerationAsset {id: string; name: string; mimeType: string; sizeBytes: number}
export interface AppShot extends GenerationShot {
  id: string; projectId: string; title: string; orderIndex: number; revision: number;
  position: {x: number; y: number};
  subjectReference?: SubjectReference | null;
  [key: string]: unknown;
}
export interface AppNode {
  id: string; projectId?: string; type: string; label?: string; text?: string; assetId?: string | null;
  position: {x: number; y: number}; revision?: number; [key: string]: unknown;
}
export interface AppEdge {
  id: string; projectId?: string; source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null;
  kind?: string; role?: string; sourceAssetId?: string; createdAt?: string; [key: string]: unknown;
}
export interface AppJob {
  id: string; projectId: string; shotId?: string; status: string; providerId?: string; model?: string;
  progress?: number; versionId?: string | null; snapshot?: Record<string, unknown> | null; allowedActions?: string[];
  error?: {code?: string; message?: string} | null; createdAt?: string; updatedAt?: string; [key: string]: unknown;
}
export interface AppVersion {
  id: string; projectId: string; shotId: string; number: number; assetId?: string; sha256?: string; url?: string;
  isMock?: boolean; snapshot?: Record<string, unknown>; createdAt?: string; [key: string]: unknown;
}
export interface AppExport {
  id: string; projectId?: string; mode?: string; status: string; progress?: number; createdAt: string;
  snapshot?: {exportRange?: unknown; deliveryName?: unknown; [key: string]: unknown} | null; [key: string]: unknown;
}
export interface AppTimelineClip {
  id: string; trackId: string; assetId: string; name: string; startFrame: number; durationFrames: number;
  sourceInFrame: number; rect: {x: number; y: number; width: number; height: number}; gain: number;
  fadeInFrames?: number; fadeOutFrames?: number; colour?: unknown; audioRole?: unknown; volumeEnvelope?: unknown;
  versionId?: string; shotId?: string; jobId?: string; timing?: ClipTiming | null; [key: string]: unknown;
}
export interface AppTimelineTrack {id: string; name: string; kind: 'video' | 'audio'; orderIndex: number; hidden: boolean; muted: boolean; [key: string]: unknown}
export interface AppTimelineCue {id: string; text?: string; startFrame: number; durationFrames: number; [key: string]: unknown}
export interface AppTimeline {
  id: string; projectId: string; revision: number; fps: number; width: number; height: number;
  tracks: AppTimelineTrack[]; clips: AppTimelineClip[]; durationFrames: number; createdAt: string; updatedAt: string;
  capabilities?: {speed: boolean};
  subtitles?: {cues: AppTimelineCue[]; [key: string]: unknown} | null; [key: string]: unknown;
}
export interface AppData {
  project: AppProject | null;
  projectFormatVersion?: 3 | 4 | 5 | 6;
  canvasEditBase?: CanvasEditBase;
  assets: AppAsset[];
  shots: AppShot[];
  nodes: AppNode[];
  edges: AppEdge[];
  jobs: AppJob[];
  versions: AppVersion[];
  exports: AppExport[];
  timelineFrameTransaction?: boolean;
  timeline: AppTimeline | null;
  timelineHistory: AppTimelineHistory | null;
}
export interface AppTimelineHistory {[key: string]: unknown}
export interface CanvasViewState {
  selectedId: string | null; selectedEdgeId: string | null; inspectorTab: string;
  storyboardOpen: boolean; miniMap: boolean; highlightedVersionId: string | null;
  viewport: {x: number; y: number; zoom: number} | null;
  [key: string]: unknown;
}
export interface EditingViewState {
  selectedClipId: string | null; quickAssetId: string | null; previewKind: string; playhead: number;
  timelineCollapsed: boolean; [key: string]: unknown;
}
export interface SharedViewState {assetFilter: string; assetSearch: string; [key: string]: unknown}
export interface LayoutModeState {assetsWidth: number; inspectorWidth: number; timelineHeight: number; assetsCollapsed: boolean; inspectorCollapsed: boolean; [key: string]: unknown}
export type ViewState = ReturnType<typeof import('./workspace-state.ts').normalizeWorkspaceState>;
export type ProviderRecord = GenerationProvider;
export interface ToastState {message: AppMessage; type: ToastTone; time: number; conflictIds?: readonly string[]; action?: {readonly label: AppMessage; readonly onClick: () => void}}
interface WebFormatUpgrade {
  readonly preview: ProjectFormatUpgradePreview;
  readonly isCurrent: () => boolean;
  readonly busy?: ProjectFormatChoice;
  readonly notice?: ProjectFormatNotice;
  readonly view?: ProjectFormatReadOnlyView;
}
export interface ProjectOpening {phase: 'home' | 'opening' | 'ready' | 'error'; projectId: string | null; error: AppMessage; failure?: ProjectWindowOpenFailure; upgrade?: WebFormatUpgrade}
export interface ProjectListStatus {busy: boolean; error: AppMessage}
export interface PreferenceStatus {phase: string; pending: boolean; error?: unknown}
export interface WebSettingsRequest {page: SettingsPage; resolve: (value: boolean) => void}
export interface TaskItem {id: string; projectId: string; lane: string; operation: string; status: string; revision: number; [key: string]: unknown}
export interface TaskState {phase: string; items: TaskItem[]; uncertain: unknown[]; busy: unknown[]; error: unknown; [key: string]: unknown}
export interface GenerationOptionState {
  providerId?: string; connectionId?: string; modelEntryId?: string; parameters?: Record<string, unknown>; model?: string; scenario?: string; inputMode?: string;
  videoInput?: GenerationVideoInput; subjectReference?: AppSubjectReference | null; [key: string]: unknown;
}
export type AppSubjectReference = SubjectReference;
export interface GenerationReviewArgs {
  shot: AppShot; providerId: string; connectionId?: string; configurationRevision?: number; modelEntryId?: string; connectionName?: string; connectionEndpoint?: string; model?: string; scenario?: string; inputMode?: string;
  retryJobId?: string; subjectReference?: AppSubjectReference | null; expectedRetrySnapshot?: unknown; aspectSource?: GenerationAspectSource;
  /** GP: format-5 board generation lets the service plan and freeze inputs; the client sends no input manifest. */
  serverPlanned?: boolean;
  replacementJobId?: string;
  taskViewGuard?: () => boolean; referenceAssets?: AppAsset[]; referenceIdentity?: unknown; subjectProviderIdentity?: unknown;
  approvalContext?: unknown; approvalView?: unknown; [key: string]: unknown;
}
export interface ReviewOutcome {dispatched: boolean; rejected: boolean}
export interface RunOptions {
  replay?: boolean; returnAfterNavigation?: boolean; validateResponse?: (value: unknown) => void;
  outputLocale?: Locale;
  onFailure?: (error: unknown, outcome: ReviewOutcome) => void; errorMessage?: (error: unknown) => AppMessage;
  expectedSubjectReference?: unknown; subjectRetry?: boolean; expectedRetrySnapshot?: unknown; pendingEntry?: PendingEntry;
  canExecute?: (preparedTask: unknown) => boolean; canRevealTasks?: () => boolean; [key: string]: unknown;
}

export type SubtitlesRuntime = {state: SubtitleState | null; controller: ReturnType<typeof createSubtitleController>};
export type TimelineFormatRuntime = {state: TimelineFormatState | null; controller: ReturnType<typeof createTimelineFormatController>};
export type DeliveryNameRuntime = {scope: string; value: string; version: number; dirty: boolean; error: string; controller: ReturnType<typeof createTimelineDeliveryNameController>};
export type ExportSettingsRuntime = {scope: string; version: number; value: unknown; controller: ReturnType<typeof import('./export-settings-state.ts').createExportSettingsController>};
export type ExportRangeRuntime = {value: unknown; draft: ExportRangeDraft | null; error: AppMessage; scope: string | null; version: number; controller: ReturnType<typeof import('./export-range-state.ts').createExportRangeController>};
export type SourceRangeRuntime = {state: import('./source-range-state.ts').SourceRangeState; controller: ReturnType<typeof import('./source-range-state.ts').createSourceRangeController>};
export type FrameExtractionRuntime = {state: import('./frame-extraction.ts').FrameExtractionState; controller: ReturnType<typeof import('./frame-extraction.ts').createFrameExtractionController>};
export type DispositionsRuntime = {state: Record<string, unknown> | null; controller: ReturnType<typeof import('./asset-disposition-state.ts').createAssetDispositionController>};
export type AnnotationsRuntime = {state: import('./asset-annotation-state.ts').AnnotationState | null; controller: ReturnType<typeof import('./asset-annotation-state.ts').createAssetAnnotationController>};
export type TimelineMixLoudnessRuntime = {state: TimelineMixLoudnessState; controller: TimelineMixLoudnessController};
export type ExportPreflightHookState = {report?: {issues?: {code?: string; severity?: string; message?: string}[]}; error?: unknown; errorCode?: string; capabilityPhase?: string; phase?: string; binding?: unknown; attempted?: boolean; connected?: boolean} | null;
export type ExportPreflightRuntime = {state: ExportPreflightHookState; controller: ReturnType<typeof import('./export-preflight-state.ts').createExportPreflightController>};
export type ExportSamplePeakRuntime = {state: unknown; controller: unknown};
export type LocalDeliveryRuntime = {state: LocalDeliveryState; controller: LocalDeliveryController};
export type TimelineLoudnessApplyRuntime = {state: unknown; controller: TimelineLoudnessApplyController};
export type SubjectsRuntime = {state: SubjectState | null; controller: ReturnType<typeof createSubjectController>};
export type ClipDraftController = ReturnType<typeof import('./clip-draft-state.ts').createClipDraftController>;
export type ShotTextController = ReturnType<typeof import('./local-shot-text-state.ts').createLocalShotTextController>;
export interface CapturedContext {projectId: string | null; epoch: number; session: string}
export type AppMessage = DisplayMessage | string;
export type TaskRevealContext = TaskWorkspaceContext;
export type TaskViewContext = TaskWorkspaceContext;
export interface AssetDropSnapshot {projectId?: string | null; durationFrames?: number; expectedRevision?: number; [key: string]: unknown}
export type {ComparisonBinding};
export type SourceRangeSnapshot = import('./source-range-state.ts').SourceRangeSnapshot;
export type TimelineMutationOptions = RunOptions;
export type DraftRangeInput = ExportRangeDraft & {scope?: string; version?: number};
export interface StringPatch {[key: string]: unknown}
export type {TimelineFormatIntent};
export type {SubtitleIntent};
export type ClipReplacementReview = ReplacementReview;
export interface MediaPause {(): void}
export type NativeWindowLike = EditorWindowBinding;
export interface NativeProjectEntryLike {
  readonly identity?: ProjectEntryIdentityOwner | null;
  readonly desktop?: NativeProjectEntryActions['desktop'];
  open(projectId: string): Promise<boolean> | boolean; show(mode: string): Promise<unknown> | unknown;
  readCloseSnapshot(): unknown; [key: string]: unknown;
}
export interface AppProps {
  nativeWindow?: NativeWindowLike | null;
  nativeProjectEntry?: NativeProjectEntryLike | null;
}
export interface ModalProps {title: React.ReactNode; subtitle?: React.ReactNode; children: React.ReactNode; onClose: () => void; wide?: boolean}
export interface CreateProjectProps {onClose: () => void; onCreate: (name: string, description: string, timelinePresetId?: string) => unknown; busy?: boolean; newProjectFormatVersion?: NewProjectFormatVersion}
declare global {
  interface Window {
    __mioonAssetImport?:AssetImportBridge;
    __mioonCanvasClipboard?: CanvasClipboardBridge;
    __mioonNativeAudioPreview?: unknown;
    __mioonUiPreferences?: {reload?: () => Promise<void> | void; markOpened?: (projectId: string) => Promise<void> | void; [key: string]: unknown};
    __mioonNativeCloseAdmission?: {suppressLifecycleFlush?: (event: Event) => boolean; [key: string]: unknown};
  }
  var __mioonFlushWorkspacePreferences: (() => Promise<boolean>) | undefined;
}

const emptyData: AppData = { project: null, assets: [], shots: [], nodes: [], edges: [], jobs: [], versions: [], exports: [], timeline: null, timelineHistory: null };
const emptyBusy: Readonly<Record<string, boolean>> = Object.freeze({});
// These web logic modules are still inferred from untyped implementation
// signatures; keep the call sites precise without changing their runtime shape.
const flowFitPadding = (value: FitPadding): FitViewOptions['padding'] => value as unknown as FitViewOptions['padding'];
// Canvas fits leave room for the docks, heading and storyboard that float over the full-bleed pane.
const canvasFitPadding = (fallback: number): FitPadding => measuredFitPadding(document.querySelector('[data-testid="canvas-drop-zone"]'), fallback) as FitPadding;

function InitialCanvasFit({ nodes, hasContent }: { nodes: readonly FlowNode[]; hasContent: boolean }) {
  const flow = useReactFlow();
  const measured = useNodesInitialized();
  const fitted = useRef(!hasContent);
  useLayoutEffect(() => {
    if (fitted.current || !measured || !flow.viewportInitialized) return;
    const current = flow.getNodes();
    if (current.length !== nodes.length || current.some((node, index) => node.id !== nodes[index]?.id)) return;
    const visible = current.filter(node => !node.hidden);
    const pane = document.querySelector<HTMLElement>('[data-testid="canvas-drop-zone"] > .react-flow');
    if (!visible.length || !pane?.offsetWidth || !pane.offsetHeight) return;
    fitted.current = true;
    // Leave the viewport alone if the user moved it before the nodes finished measuring.
    const { x, y, zoom } = flow.getViewport();
    if (x !== 0 || y !== 0 || zoom !== 1) return;
    const bounds = flow.getNodesBounds(visible);
    void flow.setViewport(getViewportForBounds(bounds, pane.offsetWidth, pane.offsetHeight, 0.2, 1, flowFitPadding(canvasFitPadding(.16)) ?? .16));
  }, [flow, measured, nodes]);
  return null;
}

function localizedError(displayMessage: AppMessage | null | undefined): Error & {displayMessage: AppMessage} {
  const message: AppMessage = displayMessage ?? '';
  return Object.assign(new Error(renderCoreMessage('zh-Hans', message)), { displayMessage: message });
}
function readableError(error: unknown): AppMessage {
  const failure = error as {displayMessage?: unknown; code?: unknown} | null | undefined;
  if (failure?.displayMessage) return failure.displayMessage as AppMessage;
  if (failure?.code === 'CONFLICT' || failure?.code === 'REVISION_CONFLICT') return msg('shell.error.conflict');
  if (['CLIP_OVERLAP', 'TIMELINE_OVERLAP', 'OVERLAP'].includes(failure?.code as string)) return msg('shell.error.overlap');
  if (failure?.code === 'UNAUTHORIZED') return msg('shell.error.unauthorized');
  if (failure?.code === PROJECT_READER_UPDATE_REQUIRED) return msg('projectFile.open.readerUpdate.body');
  if (failure?.code === 'VIDEO_TASK_NOT_FOUND') return msg('tasks.error.videoProviderCannotFindTask');
  if (failure?.code === 'VIDEO_TASK_NOT_FOUND_WITH_REPLACEMENT') return msg('tasks.error.videoReplacementCannotFindTask');
  if (failure?.code === 'VIDEO_REPLACEMENT_NOT_AUTHORIZED') return msg('tasks.error.videoReplacementNotAuthorized');
  if (failure?.code === 'STORAGE_MIGRATION_BLOCKED') return msg('shell.error.storageMigration');
  if (failure?.code === 'WORKSPACE_INTENT_ALREADY_PINNED') return msg('shell.error.workspacePinned');
  if (failure?.code === 'LAST_PROJECT_SCOPE_MISMATCH') return msg('shell.error.lastProjectScope');
  if (failure?.code === 'PROJECT_ENTRY_SCOPE_MISMATCH' || failure?.code === 'PROJECT_ENTRY_STALE_INSTANCE') return msg('projects.locatorKeepWindow');
  return msg('shell.error.incomplete');
}
function Modal({ title, subtitle, children, onClose, wide = false }: ModalProps) {
  const { t, renderMessage, formatDate, formatNumber } = useI18n();
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}><DialogContent className={`modal ${wide ? 'wide' : ''}`} showCloseButton={false}><header className="modal-header"><div><DialogTitle>{title}</DialogTitle><DialogDescription className={subtitle ? '' : 'sr-only'}>{subtitle || title}</DialogDescription></div><DialogClose render={<Button variant="ghost" className="icon-button" aria-label={t('shell.closeDialog')} />}><Icon name="close" /></DialogClose></header>{children}</DialogContent></Dialog>;
}
function CreateProject({ onClose, onCreate, busy, newProjectFormatVersion }: CreateProjectProps) {
  const format4 = (newProjectFormatVersion ?? 3) >= 4;
  const { t, renderMessage, formatDate, formatNumber } = useI18n();
  const [name, setName] = useState(''); const [description, setDescription] = useState('');
  return <Modal title={t('projects.newStory')} onClose={onClose}><form className="modal-form" onSubmit={e => { e.preventDefault(); onCreate(name.trim(), format4 ? '' : description.trim(), format4 ? 'portrait_1080' : undefined); }}><Label className="field-label" htmlFor="project-name">{t('projects.name')}</Label><Input id="project-name" data-testid="project-name" value={name} onChange={e => setName(e.target.value)} placeholder={t('projects.namePlaceholder')} maxLength={150} required autoFocus />{!format4 && <><Label className="field-label" htmlFor="project-description">{t('projects.direction')}<span className="optional">{t('shell.optional')}</span></Label><Textarea id="project-description" rows={3} maxLength={2000} value={description} onChange={e => setDescription(e.target.value)} placeholder={t('projects.directionPlaceholder')} /></>}<Button variant="ghost" className="button primary full" data-testid="create-project-submit" disabled={!name.trim() || busy} type="submit"><Icon name="plus" size={16} />{t('projects.create')}</Button></form></Modal>;
}

export default function App({ nativeWindow = null, nativeProjectEntry = null }: AppProps = {}) {
  setNativeAgentEditingWindowOwner(nativeWindow?.context.windowId ?? null);
  const nativeLeaseRevoked=useRef(nativeWindow?.context.leaseRevoked===true);
  nativeLeaseRevoked.current ||= nativeWindow?.context.leaseRevoked===true;
  const [,setNativeLeaseObservation]=useState(0);
  const [nativeMenuBridge] = useState(() => {
    if (!nativeWindow) return null;
    try { return readDesktopMenuBridge(window); } catch { return null; }
  });
  const nativeMenuSession = useRef<ReturnType<typeof createDesktopMenuController> | null>(null);
  const nativeMenuActions = useRef<{read(): MenuCommandView; scope(command: MenuCommandId): string; execute(command: MenuCommandId): unknown} | null>(null);
  const nativeMenuComposing = useRef(false), menuPlayback = useRef<MenuPlaybackControl | null>(null), menuRemoval = useRef<MenuRemovalControl | null>(null);
  const menuPlaybackEpoch = useRef(0), menuRemovalEpoch = useRef(0);
  const refreshMenuState = useCallback(() => nativeMenuSession.current?.refresh(), []);
  const registerMenuPlayback = useCallback((control: MenuPlaybackControl) => {
    menuPlayback.current = control; menuPlaybackEpoch.current++; refreshMenuState();
    return () => { if (menuPlayback.current === control) {menuPlayback.current = null; menuPlaybackEpoch.current++; refreshMenuState();} };
  }, []);
  const registerMenuRemoval = useCallback((control: MenuRemovalControl) => {
    menuRemoval.current = control; menuRemovalEpoch.current++; refreshMenuState();
    return () => { if (menuRemoval.current === control) {menuRemoval.current = null; menuRemovalEpoch.current++; refreshMenuState();} };
  }, []);
  const rpc:typeof productionRpc=<T=unknown,>(...args:Parameters<typeof productionRpc>):Promise<T>=>{
    if(nativeLeaseRevoked.current)return Promise.reject(Object.assign(localizedError(msg('shell.projectLeaseRevoked')),{code:'PROJECT_ENTRY_UNAVAILABLE'}));
    return productionRpc<T>(...args);
  };
  const schemas = productionSchemas;
  // The current project format selects the matching timeline wire grammar.
  const timelineRecordFormat = () => {
    const format = dataRef.current.projectFormatVersion;
    return isSequenceTimelineFormat(format) ? {format} : undefined;
  };
  const isTimelineMutationResponse: typeof productionTimelineMutationResponse = (operation, input, value) =>
    productionTimelineMutationResponse(operation, input, value, timelineRecordFormat());
  const isTimelineRenderRecord: typeof productionTimelineRenderRecord = (value, input) =>
    productionTimelineRenderRecord(value, input, timelineRecordFormat());
  const { locale, t, renderMessage, formatDate, formatNumber } = useI18n();
  const { resolvedTheme, preferences: uiPreferences } = useUiPreferences();
  const confirm = useConfirmation();
  const nativeSettingsScope = useEditorSettingsScope(nativeWindow);
  const [nativeProjectLocation] = useState(() => nativeWindow ? createNativeProjectLocation(window, nativeWindow.context.initialProjectId as string) : null);
  const [nativeAudioAdmission] = useState(() => nativeWindow ? createNativeAudioPreviewAdmission((window.__mioonNativeAudioPreview ?? null) as NativeAudioPreviewBridge | null) : null);
  const [auth, setAuth] = useState<AuthState>(null);
  useEffect(() => { if (auth === true) void window.__mioonUiPreferences?.reload?.(); }, [auth]);
  const [data, setData] = useState(emptyData);
  const [trackLocks,setTrackLocks]=useState<Record<string,readonly string[]>>({});
  const trackLocksRef=useRef(trackLocks);trackLocksRef.current=trackLocks;
  const lockedTrackIds=new Set(trackLocks[data.project?.id||'']||[]);
  const editorSession = useRef(crypto.randomUUID());
  const dataRef = useRef(data); dataRef.current = data;
  const [projects, setProjects] = useState<readonly ProjectHomeProject[]>([]);
  const [providers, setProviders] = useState<GenerationProvider[]>([]);
  const providersRef = useRef(providers); providersRef.current = providers;
  const [videoDirectoryUnavailable, setVideoDirectoryUnavailable] = useState(false);
  const mockGenerationAvailable = providers.some(provider => provider.id === 'mock' && provider.mock && providerStatus(provider) === 'available');
  const configureVideoGeneration = !videoDirectoryUnavailable && !videoGenerationServiceAvailable(providers);
  const [generationOptions, setGenerationOptions] = useState<Record<string, GenerationOptionState>>({});
  const generationOptionsRef = useRef<Record<string, GenerationOptionState>>(generationOptions); generationOptionsRef.current = generationOptions;
  const updateGenerationOptions = useCallback((shotId: string | null, options: GenerationOptionState) => { if (shotId) { const next = { ...generationOptionsRef.current, [shotId]: options }; generationOptionsRef.current = next; setGenerationOptions(next); } }, []);
  const [loading, setLoading] = useState(false);
  const [projectOpening, setProjectOpening] = useState<ProjectOpening>({ phase: 'home', projectId: null, error: '' });
  const [historyRecovery, setHistoryRecovery] = useState<{projectId: string; name: string | null; projectFile: string | null} | null>(null);
  const formatUpgradeFlight = useRef<WebFormatUpgrade | null>(null);
  const openedProject = useRef<unknown>(null);
  const projectCreateFlight = useRef<Record<string, unknown> | null>(null);
  const [homePage, setHomePage] = useState<string>('projects');
  const [webSettingsRequest, setWebSettingsRequest] = useState<WebSettingsRequest | null>(null);
  const webSettingsRequestRef = useRef<WebSettingsRequest | null>(null);
  const [webSettingsOpen, setWebSettingsOpen] = useState(false);
  const [projectListStatus, setProjectListStatus] = useState<ProjectListStatus>({ busy: false, error: '' });
  const projectListSerial = useRef(0);
  const nativeCloseRegistry = useRef<ReturnType<typeof createNativeCloseRegistry> | null>(null);
  if (!nativeCloseRegistry.current) nativeCloseRegistry.current = createNativeCloseRegistry();
  useEffect(() => watchAgentEditingClose(nativeCloseRegistry.current!), []);
  const [,setAgentEditingObservation] = useState(0);
  useEffect(() => subscribeAgentEditingChanges(() => setAgentEditingObservation(value=>value+1)), []);
  const settingsNavigation = useRef<ReturnType<typeof createSettingsNavigationRegistry> | null>(null);
  if (!settingsNavigation.current) settingsNavigation.current = createSettingsNavigationRegistry();
  const [busyByProject, setBusyByProject] = useState<Record<string, Record<string, boolean>>>({});
  const busyRef = useRef(new Set<string>());
  const editorInputs = useRef<ReturnType<typeof createEditorWindowInputs> | null>(null);
  if (!editorInputs.current) editorInputs.current = createEditorWindowInputs();
  const exportSettingsRef = useRef<{getState(): unknown} | null>(null), exportRangeRef = useRef<{getState(): unknown} | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const [showProjects, setShowProjects] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [showProjectChooser, setShowProjectChooser] = useState(false);
  const [showTasks, setShowTasks] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | undefined>();
  const [regenerationJobId, setRegenerationJobId] = useState<string | undefined>();
  const [showDelivery, setShowDelivery] = useState(false);
  const [deliveryAttempt, setDeliveryAttempt] = useState<{projectId: string; id: string} | null>(null);
  const [pendingExportCheck, setPendingExportCheck] = useState<PendingExportCheckView | null>(null);
  const pendingExportCheckFlight = useRef<string | null>(null);
  const [deliveryReviewVersion, setDeliveryReviewVersion] = useState(0);
  const [showImage, setShowImage] = useState(false);
  const [sceneTarget, setSceneTarget] = useState<{projectId: string; assetId: string; autoStart: boolean; choice?: {resultId: string; segments: readonly number[]} | null} | null>(null);
  const sceneTargetRef = useRef(sceneTarget);
  sceneTargetRef.current = sceneTarget;
  // A storyboard just built: shown as one selection on the canvas, and its 已建 N 个镜头 toast.
  const [storyboardBatch, setStoryboardBatch] = useState<{projectId: string; taskId: string} | null>(null);
  const [storyboardToast, setStoryboardToast] = useState<{projectId: string; taskId: string; count: number} | null>(null);
  // Re-showing the same batch is a new command lifetime, even with equal IDs.
  const storyboardToastLifetime = useRef({value: storyboardToast, version: 0});
  if (storyboardToastLifetime.current.value !== storyboardToast) {
    storyboardToastLifetime.current = {value: storyboardToast, version: storyboardToastLifetime.current.version + 1};
  }
  const storyboardFitted = useRef<string | null>(null);
  const [agentRecovery, setAgentRecovery] = useState<(AgentTaskRecoveryIntent & {kind:'image'|'frame'}) | null>(null);
  const [panelOverlay, setPanelOverlay] = useState<string | null>(null);
  const [rightDockTab, setRightDockTabState] = useState('properties');
  const setRightDockTab = (value: string | ((previous: string) => string)) => { if (!clipDraftRef.current?.hasPendingComposition()) setRightDockTabState(value); };
  const [propertiesPage, setPropertiesPageState] = useState('inspector');
  const setPropertiesPage = (value: string | ((previous: string) => string)) => { if (!clipDraftRef.current?.hasPendingComposition()) setPropertiesPageState(value); };
  const [subtitleDirty, setSubtitleDirty] = useState(false);
  const subtitlesRef = useRef<SubtitlesRuntime | null>(null);
  const [formatDirty, setFormatDirty] = useState(false);
  const timelineFormatRef = useRef<TimelineFormatRuntime | null>(null);
  const [aspectChange, setAspectChange] = useState<AspectFrameChange | null>(null);
  const [aspectError, setAspectError] = useState<{scope: string; message: DisplayMessage} | null>(null);
  const [aspectCandidate, setAspectCandidate] = useState<{scope: string; assetId: string; placed: boolean} | null>(null);
  const aspectCandidateRef = useRef(aspectCandidate);
  const [aspectSuggestion, setAspectSuggestion] = useState<{scope: string; ratio: TimelineOutputRatio} | null>(null);
  const timelineLoudnessApplyRef = useRef<TimelineLoudnessApplyRuntime | null>(null);
  const deliveryNameRef = useRef<DeliveryNameRuntime | null>(null);
  const localDeliveryRef = useRef<LocalDeliveryRuntime | null>(null);
  const clipDraftRef = useRef<ClipDraftController | null>(null);
  const [clipCompositionPending, setClipCompositionPending] = useState(false);
  // GE-b: the shot whose editing-side generation panel is open (set when a
  // placeholder is created from the timeline blank menu).
  const clipInspectorRetention = useRef<ClipInspectorRetention>({ snapshot: null, retained: false });
  const clipConnectionBlocked = useRef(false);
  const [agentClipDraftBlocked, setAgentClipDraftBlocked] = useState(true);
  const shotTextRef = useRef<ShotTextController | null>(null), shotCloseRef = useRef<{controller: ShotTextController; readLocalClose: unknown} | null>(null);
  const registerShotText = useCallback((controller: ShotTextController, readLocalClose: unknown) => {
    const owner = { controller, readLocalClose };
    shotTextRef.current = controller; shotCloseRef.current = owner;
    return () => { if (shotCloseRef.current === owner) { shotCloseRef.current = null; if (shotTextRef.current === controller) shotTextRef.current = null; } };
  }, []);
  const registerClipDraft = useCallback((controller: ClipDraftController) => {
    clipDraftRef.current = controller;
    return () => { if (clipDraftRef.current === controller) clipDraftRef.current = null; };
  }, []);
  const [agentPage, setAgentPage] = useState<string>('chat');
  // "Mio 修改" marks on the canvas and timeline, and the change row a clicked mark opens in the Mio panel.
  const [changeMarks] = useState(() => createAgentChangeMarks()), [taskReveal, setTaskReveal] = useState<AgentTaskReveal | null>(null);
  const [mioFollow, setMioFollow] = useState<{ projectId: string; focus: MioFollowFocus } | null>(null);
  const receiveMioFollowFocus = useCallback((projectId: string, focus: MioFollowFocus | null) => {
    if (projectId !== currentProject.current) return;
    setMioFollow(focus ? { projectId, focus } : null);
  }, []);
  // "待核对" marks of continuity issues (C6), and the issue card a clicked mark opens in the Mio panel.
  const [reviewMarks] = useState(() => createAgentReviewMarks()), [reviewReveal, setReviewReveal] = useState<AgentReviewReveal | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rulesAdmission, setRulesAdmission] = useState<ProjectFeatureAdmission | null>(null);
  const [backupFailure, setBackupFailure] = useState<{projectId: string; name: string; admission: ProjectFeatureAdmission | null} | null>(null);
  const [historyView, setHistoryView] = useState<{projectId: string; name: string; projectFile?: string; initialAction?: 'save'; backupsOnly?: boolean; tab: 'versions' | 'backups'; admission: ProjectFeatureAdmission} | null>(null);
  const [projectRegistration, setProjectRegistration] = useState<{projectId: string; projectFile: string} | null>(null);
  const [nativeBackup] = useState(() => readProjectBackupNativeActions());
  const agentDraft = useRef(false);
  const onAgentDraftChange = useCallback((value: boolean) => { agentDraft.current = value; }, []);
  const imageDraft = useRef(false);
  const [imageEditIntent, updateImageEditIntent] = useState<unknown>(null), imageEditIntentRef = useRef<unknown>(null);
  const setImageEditIntent = (intent: unknown) => { imageEditIntentRef.current = intent; updateImageEditIntent(intent); };
  const onImageDraftChange = useCallback((value: boolean) => { imageDraft.current = value; }, []);
  const [showExports, setShowExports] = useState(false);
  const [comparisonId, updateComparisonId] = useState<string | null>(null);
  const comparisonIdRef = useRef<string | null>(null);
  const [previewAsset, updatePreviewAsset] = useState<AppAsset | null>(null);
  // The previs editor opens over the window for one node of the open project (C8b).
  const [previsOpen, setPrevisOpen] = useState<{projectId: string; nodeId: string} | null>(null);
  const previsOpener = useRef<HTMLElement | null>(null);
  // Moves when the editor closes, so the inspector reads the keyframe thumbnails it uploaded.
  const [previsGeneration, setPrevisGeneration] = useState(0);
  const previewAssetRef = useRef<AppAsset | null>(null), canvasAssetSelectionRef = useRef<{id: string; projectId: string | null; epoch: number} | null>(null), clipLoudnessEpoch = useRef(0);
  const setPreviewAsset = (value: AppAsset | null) => { previewAssetRef.current = value; if (value) canvasAssetSelectionRef.current = { id: value.id, projectId: currentProject.current, epoch: projectEpoch.current }; clipLoudnessEpoch.current++; updatePreviewAsset(value); };
  const [realConfirm, setRealConfirm] = useState<GenerationReviewArgs | null>(null);
  const realConfirmRef = useRef<GenerationReviewArgs | null>(null);
  const generationReviewScope = useRef<{key?: string} | null>(null);
  realConfirmRef.current = realConfirm;
  const [nodes, setNodes] = useState<FlowNode[]>([]);
  const [canvasGroup, setCanvasGroup] = useState<{scope: string; ids: ReadonlySet<string>} | null>(null);
  const [boxSelection, setBoxSelection] = useState<ReadonlySet<string> | null>(null);
  const [canvasContextMenu, setCanvasContextMenu] = useState<{scope: string; x: number; y: number} | null>(null);
  const canvasSelectionIntent = useRef(0);
  const canvasSelectionPending = useRef<number | null>(null);
  const canvasSelectionRevision = useRef(0);
  const [renderedCanvasSelection, setRenderedCanvasSelection] = useState(0);
  function commitCanvasSelection(): void {
    setRenderedCanvasSelection(++canvasSelectionRevision.current);
  }
  const canvasBox = useRef<Set<string> | null>(null);
  const canvasArea = useRef<HTMLElement | null>(null);
  const canvasClipboard = useMemo(() => createCanvasClipboard({lifetimeMs: CANVAS_CLIPBOARD_LIMITS.lifetimeMs}), []);
  const canvasClipboardPermission = useRef<PermissionState>('prompt');
  const canvasClipboardDocument = useRef<{scope: string; id: string} | null>(null);
  const canvasClipboardMenu = useRef<{current: () => boolean} | null>(null);
  const canvasClipboardStillWritable = useRef<() => boolean>(() => false);
  const canvasDrag = useRef<{
    scope: string; base: CanvasEditBase; selectionRevision: number;
    targets: readonly Pick<CanvasLayoutMove, 'kind' | 'id'>[];
    serial: number; anchorId: string; positions: ReadonlyMap<string, CanvasLayoutMove['position']>;
  } | 'blocked' | null>(null);
  const canvasComposing = useRef(false);
  const [shotDirty, updateShotDirty] = useState(false);
  const [clipDirty, updateClipDirty] = useState(false);
  const [sourceDirty, updateSourceDirty] = useState(false);
  const shotDirtyRef = useRef(false), clipDirtyRef = useRef(false), sourceDirtyRef = useRef(false);
  const setShotDirty = useCallback((value: boolean) => { shotDirtyRef.current = value; updateShotDirty(value); }, []);
  const setClipDirty = useCallback((value: boolean) => { clipDirtyRef.current = value; updateClipDirty(value); }, []);
  const setSourceDirty = useCallback((value: boolean) => { sourceDirtyRef.current = value; updateSourceDirty(value); }, []);
  const [subjectDirty, setSubjectDirty] = useState(false);
  const [subjectRefresh, setSubjectRefresh] = useState<Record<string, number>>({});
  const subjectsRef = useRef<SubjectsRuntime | null>(null);
  const [sourceRangeRefresh, setSourceRangeRefresh] = useState<Record<string, number>>({});
  // The last batch source refresh, shown above the timeline while the saved timeline still has the revision it made.
  const [sourceRefresh, setSourceRefresh] = useState<(SourceRefreshOutcome & { projectId: string; timelineId: string }) | null>(null);
  // The export dialog offers the timeline first each time it opens; a storyboard draft is the secondary choice.
  const [exportContent, setExportContent] = useState<'timeline' | 'storyboard'>('timeline');
  useEffect(() => { if (showDelivery) setExportContent('timeline'); }, [showDelivery]);
  const [dispositionRefresh, setDispositionRefresh] = useState<Record<string, number>>({});
  const [annotationRefresh, setAnnotationRefresh] = useState<Record<string, number>>({});
  const inspectorDirty = shotDirty || clipDirty || sourceDirty || subjectDirty || subtitleDirty;
  const dirtyRef = useRef<boolean>(inspectorDirty); dirtyRef.current = inspectorDirty;

  const [showGuide, setShowGuide] = useState(false);
  const [lastSync, setLastSync] = useState<Date | null>(null);
  const [online, setOnline] = useState(true);
  const audioRoleEditable = online && auth === true && !loading && !nativeLeaseRevoked.current;
  const volumeEnvelopeEditable = audioRoleEditable;
  clipConnectionBlocked.current = !online || auth !== true || clipInspectorRetention.current.retained || nativeLeaseRevoked.current;
  const [zoom, setZoom] = useState(100);

  const [mobilePanel, setMobilePanel] = useState('canvas');
  const [sequenceDrag, setSequenceDrag] = useState<unknown>(null);

  const [pending, setPending] = useState<PendingEntry[]>([]);

  const [reconcileIds, setReconcileIds] = useState<Record<string, unknown>>({});
  const fileInput = useRef<HTMLInputElement | null>(null);
  const importSession = useRef<{active: boolean; selection: number;leaseRevoked?:boolean}>({ active: true, selection: 0 });
  importSession.current.leaseRevoked=nativeLeaseRevoked.current;
  function observeNativeProjectLease(next:ProjectWindowContext):void{
    const owner=nativeWindow?.context;
    if(!owner||next.windowId!==owner.windowId||next.contextId!==owner.contextId||next.backendId!==owner.backendId||next.initialProjectId!==owner.initialProjectId||next.role!=='editor'||next.leaseRevoked!==true||nativeLeaseRevoked.current)return;
    // Retire submission authority synchronously, before React or any older
    // callback can publish. Data, local drafts and native close guards remain.
    nativeLeaseRevoked.current=true;importSession.current.leaseRevoked=true;clipConnectionBlocked.current=true;setNativeLeaseObservation(value=>value+1);
  }
  useLayoutEffect(()=>{
    if(!nativeWindow)return;
    observeNativeProjectLease(nativeWindow.context);
    return nativeWindow.bridge.subscribe(observeNativeProjectLease);
  },[nativeWindow?.bridge,nativeWindow?.context.windowId,nativeWindow?.context.contextId,nativeWindow?.context.backendId]);
  useEffect(() => {
    importSession.current.active = true;
    return () => { importSession.current.active = false; importSession.current.selection++; requestCounter.current++; };
  }, []);
  const currentProject = useRef<string | null>(null);
  const [taskState, setTaskState] = useState<TaskState>({ phase: 'idle', items: [], uncertain: [], busy: [], error: null });
  const tasksRef = useRef<ReturnType<typeof createEditTaskController> | null>(null);
  if (!tasksRef.current) tasksRef.current = createEditTaskController({ onChange: ((projectId: string, snapshot: never) => {
    if (currentProject.current === projectId) setTaskState(snapshot as unknown as TaskState);
  }) as unknown as () => void } as unknown as Parameters<typeof createEditTaskController>[0]);
  const requestOutcomeClientRef = useRef<ReturnType<typeof createRequestOutcomeClient> | null>(null);
  if (!requestOutcomeClientRef.current) requestOutcomeClientRef.current = createRequestOutcomeClient();
  const rereadFlight = useRef<{projectId: string;epoch: number;session: string|null}|null>(null);
  const navigationEpoch = useRef(0);
  const [, setNavigationPresentation] = useState(0);
  const projectEpoch = useRef(0);
  const preferenceScope = useRef<string | null>(null);
  const locatorIdentity = useRef<unknown>(null);
  const bootGuard = useRef<ReturnType<typeof createProjectBootGuard> | null>(null);
  if (!bootGuard.current) bootGuard.current = createProjectBootGuard(() => projectEpoch.current);
  const [, setDirectoryPresentation] = useState(0);
  const projectEntryIdentityRef = useRef<ProjectEntryIdentityOwner | null>(null);
  if (!projectEntryIdentityRef.current) projectEntryIdentityRef.current = nativeProjectEntry?.identity ?? createProjectEntryIdentityOwner();
  const [inspectorEpoch, setInspectorEpoch] = useState(0);
  const [playbackClock] = useState(createTimelinePlaybackClock);
  const [view, setView] = useState<ViewState>(() => defaultWorkspaceState() as unknown as ViewState);
  const viewRef = useRef<ViewState>(view); viewRef.current = view;
  const viewReady = useRef(false);
  const [preferenceStatus, setPreferenceStatus] = useState<PreferenceStatus>({ phase: 'loading', pending: false });
  const preferencesRef = useRef<ReturnType<typeof createWorkspacePreferences> | null>(null);
  if (!preferencesRef.current) preferencesRef.current = createWorkspacePreferences({
    getStorageScope: () => projectEntryIdentityRef.current!.getState().identityBlocked ? null : preferenceScope.current,
    onStatus: ((projectId: string, status: PreferenceStatus) => { if (currentProject.current === projectId) setPreferenceStatus(status); }) as unknown as () => void
  });
  const busy = busyByProject[currentProject.current || 'none'] || emptyBusy;
  const activePending = pending;
  const activeTasks = taskState.items;
  const referencePending = hasPendingReference(activePending as never[]) || activeTasks.some(task => task.lane === 'reference:mutation');
  const referenceBusy = Boolean(busy['reference:mutation'] || referencePending || taskState.phase !== 'ready');
  const updateView = useCallback((section: string, patch: unknown, { passive = false, fromMedia = false }: {passive?: boolean; fromMedia?: boolean} = {}) => {
    if (!viewReady.current || dataRef.current!.project?.id !== currentProject.current) return;
    const previous = viewRef.current;
    if (clipDraftRef.current?.hasPendingComposition() && (section === 'activeMode' || section === 'editing')) return;
    const currentSection = (previous as unknown as Record<string, unknown>)[section] as Record<string, unknown>;
    const value = typeof patch === 'function' ? (patch as (value: unknown) => unknown)(currentSection) : patch as Record<string, unknown>;
    const next = (section === 'activeMode' ? { ...previous, activeMode: value as WorkspaceMode } : { ...previous, [section]: { ...currentSection, ...(value as Record<string, unknown>) } }) as unknown as ViewState;
    const changesPreview = next.activeMode !== previous.activeMode || next.editing.selectedClipId !== previous.editing.selectedClipId
      || next.editing.quickAssetId !== previous.editing.quickAssetId || next.editing.previewKind !== previous.editing.previewKind;
    const explicitSeek = section === 'editing' && !fromMedia && Object.hasOwn(value as object, 'playhead');
    const seekDuringPlayback = explicitSeek && playbackClock.getSnapshot() !== null;
    if (explicitSeek) playbackClock.seek(next.editing.playhead, changesPreview);
    if (JSON.stringify(next) === JSON.stringify(previous)) return;
    if (changesPreview) clipLoudnessEpoch.current++;
    viewRef.current = next; setView(next);
    if (currentProject.current) {
      const frequent = ['viewport', 'playhead', 'pixelsPerSecond', 'scrollLeft', 'scrollTop', 'assetSearch'];
      // A locate can scroll the timeline after React commits the destination.
      // Use the ordinary debounce to save both parts of that jump together.
      const immediate = !seekDuringPlayback && (section === 'activeMode'
        || Object.keys(value as Record<string, unknown>).some(key => !frequent.includes(key)));
      preferencesRef.current!.update(currentProject.current!, next, { immediate });
    }
  }, [playbackClock]);
  const field = (section: 'canvas' | 'editing' | 'shared', key: string, fromMedia = false) => {
    const owner = currentProject.current, ownerEpoch = projectEpoch.current;
    return (value: unknown) => { if (owner === currentProject.current && ownerEpoch === projectEpoch.current) updateView(section, (previous: ViewState) => ({ [key]: typeof value === 'function' ? (value as (current: unknown) => unknown)((previous[section] as unknown as Record<string, unknown>)[key]) : value }), {fromMedia}); };
  };
  const { selectedId, selectedEdgeId, inspectorTab: tab, storyboardOpen: sequenceOpen, miniMap, highlightedVersionId } = view.canvas;
  const { selectedClipId, quickAssetId, previewKind, playhead, timelineCollapsed } = view.editing;
  const { assetFilter, assetSearch } = view.shared;
  const [libraryTab, setLibraryTab] = useState<'assets' | 'subjects'>('assets');
  // A subject chosen in the library owns the properties pane until anything else
  // is selected. basis records the selection it replaced; any change ends it.
  const [subjectFocus, setSubjectFocus] = useState<{ subjectId: string; scope: string; basis: string } | null>(null);
  const workspaceMode = view.activeMode as WorkspaceMode;
  const modeLayout = (view.layout as unknown as Record<string, LayoutModeState>)[workspaceMode];
  function captureProjectFeatureAdmission(projectId: string): ProjectFeatureAdmission | null {
    const identity = projectEntryIdentityRef.current, snapshot = identity?.getState(), scope = identity?.getVerifiedScope();
    if (!identity || !scope || !snapshot?.instanceId || snapshot.identityBlocked || nativeLeaseRevoked.current || !importSession.current.active || currentProject.current !== projectId) return null;
    const instanceId = snapshot.instanceId, epoch = projectEpoch.current, session = editorSession.current;
    return {scope,key: JSON.stringify([scope, instanceId, projectId]), isCurrent: () => {
      const current = identity.getState();
      return projectEntryIdentityRef.current === identity && !nativeLeaseRevoked.current && importSession.current.active && !current.identityBlocked
        && identity.getVerifiedScope() === scope && current.instanceId === instanceId && currentProject.current === projectId
        && projectEpoch.current === epoch && editorSession.current === session;
    }};
  }
  function projectSessionReady() { return !importSession.current.leaseRevoked && !projectEntryIdentityRef.current!.getState().identityBlocked && projectEntryIdentityRef.current!.getVerifiedScope() !== null && canPublishProjectOpen(openedProject.current as ProjectOpenAttempt | null, { active: importSession.current.active, currentProjectId: currentProject.current, epoch: projectEpoch.current, workspaceScope: editorSession.current || '', preferencesReady: viewReady.current, dataProjectId: dataRef.current!.project?.id || null, loading: false }); }
  const workbenchReady = auth === true && projectSessionReady() && !loading;
  function readProjectMediaOwner(): ProjectMediaOwner | null {
    const identity = projectEntryIdentityRef.current!, state = identity.getState(), scope = identity.getVerifiedScope();
    if (!scope || !state.instanceId || state.identityBlocked || !projectSessionReady() || !currentProject.current) return null;
    return {appLibraryScope: scope, instanceId: state.instanceId, projectId: currentProject.current, epoch: projectEpoch.current, session: editorSession.current};
  }
  const [nativeMediaClient] = useState(() => nativeWindow ? readProjectMediaNativeClient(window) : null);
  const projectMedia = useProjectMedia({
    ...(nativeMediaClient ? {nativeRelink: nativeMediaClient} : {}),
    owner: readProjectMediaOwner(), readOwner: readProjectMediaOwner,
    assets: data.assets.flatMap(asset => typeof asset.projectId === 'string' && typeof asset.referenceRevision === 'number' && Number.isSafeInteger(asset.referenceRevision) && asset.referenceRevision > 0
      ? [{id: asset.id, projectId: asset.projectId, name: asset.name, mimeType: asset.mimeType, referenceRevision: asset.referenceRevision}] : []),
    onApplied: async owner => {
      if (sameMediaOwner(readProjectMediaOwner(), owner)) await refresh(owner.projectId);
    },
  });
  const projectMediaRef = useRef(projectMedia); projectMediaRef.current = projectMedia;
  const [readMediaClose] = useState(() => createProjectMediaCloseReader(() => projectMediaRef.current.controller.getState()));
  useEffect(() => {
    const id = data.project?.id;
    if (!id) {setProjectRegistration(null); return;}
    const admission = captureProjectFeatureAdmission(id);
    if (!admission) return;
    setProjectRegistration(null);
    const owner = new AbortController();
    void readProjectEntryMetadata(id, owner.signal).then(value => {
      if (!owner.signal.aborted && admission.isCurrent() && admission.key === JSON.stringify([value.appLibraryScope, value.instanceId, id])) {
        setProjectRegistration({projectId: id, projectFile: value.entry.project.projectFile});
      }
    }).catch(() => { /* Display metadata grants no file capability. */ });
    return () => owner.abort();
  }, [data.project?.id, projectEpoch.current, editorSession.current]);
  const showHistory = (tab: 'versions' | 'backups' = 'versions', initialAction?: 'save') => {
    const project = dataRef.current?.project;
    if (!project || !projectSessionReady() || currentProject.current !== project.id) return;
    const admission = captureProjectFeatureAdmission(project.id);
    if (!admission) return;
    setHistoryView({projectId: project.id, name: project.name, tab, initialAction, admission,
      ...(projectRegistration?.projectId === project.id ? {projectFile: projectRegistration.projectFile} : {})});
  };
  function showProjectRules(): void {
    const project = dataRef.current?.project;
    if (!project || !projectSessionReady() || currentProject.current !== project.id) return;
    const admission = captureProjectFeatureAdmission(project.id);
    if (!admission) return;
    setRulesAdmission({scope:admission.scope,key: admission.key, isCurrent: () => admission.isCurrent() && projectSessionReady() && dataRef.current?.project?.id === project.id});
    setRulesOpen(true);
  }
  const backupRecoveryAdmission = nativeBackup && backupFailure?.admission && projectOpening.phase === 'error' &&
    projectOpening.projectId === backupFailure.projectId ? backupFailure.admission : null;
  const nativeEditorReady = workbenchReady || (auth === true && backupRecoveryAdmission?.isCurrent() === true);
  // The recovery view can own the editor window before project contents are usable.
  useEditorWindowStatus(nativeWindow, projectOpening.projectId, projectOpening.phase, nativeEditorReady, projectOpening.failure);
  const panelSurface = useRef<HTMLDivElement | null>(null), panelIntent = useRef(0), taskWorkspaceState = useRef<{visible: boolean; connected: boolean} | null>(null), taskShotAttempt = useRef(0);
  const [panelChange, setPanelChange] = useState(0);
  const panelScope = `${currentProject.current}:${projectEpoch.current}:${workspaceMode}:${panelChange}`;
  const geometry = usePanelGeometry(panelSurface, modeLayout, workspaceMode, panelScope, auth === true && workbenchReady, `${currentProject.current}:${projectEpoch.current}:${workspaceMode}`);
  const { assetsCollapsed, inspectorCollapsed } = geometry.effective;
  const markPanelIntent = () => { panelIntent.current++; setPanelChange(value => value + 1); };
  const layoutOwner = currentProject.current, layoutOwnerEpoch = projectEpoch.current;
  function updateModeLayout(mode: WorkspaceMode, patch: Record<string, unknown>) {
    if (layoutOwner !== currentProject.current || layoutOwnerEpoch !== projectEpoch.current) return;
    updateView('layout', (previous: ViewState['layout']) => ({ [mode]: { ...previous[mode], ...patch } }));
  }
  function setPanelOpen(name: string, open: boolean, mode: WorkspaceMode = viewRef.current!.activeMode as WorkspaceMode) {
    if (clipDraftRef.current?.hasPendingComposition() || layoutOwner !== currentProject.current || layoutOwnerEpoch !== projectEpoch.current) return;
    markPanelIntent(); setPanelOverlay(null);
    if (name === 'timeline') updateView('editing', { timelineCollapsed: !open });
    else if (name === 'storyboard') updateView('canvas', { storyboardOpen: open });
    else if (geometry.compact && mode === viewRef.current!.activeMode) geometry.pinPanel(name, open);
    else updateModeLayout(mode, { [name === 'assets' ? 'assetsCollapsed' : 'inspectorCollapsed']: !open });
    if (geometry.narrow && mode === viewRef.current!.activeMode && name !== 'storyboard') {
      if (open) setMobilePanel(name); else if (mobilePanel === name) setMobilePanel('canvas');
    }
  }
  function resetPanelLayout() {
    if (clipDraftRef.current?.hasPendingComposition()) return;
    markPanelIntent(); setPanelOverlay(null); geometry.resetPins(); updateView('layout', { [workspaceMode]: (defaultWorkspaceLayout() as unknown as Record<string, LayoutModeState>)[workspaceMode] });
    if (workspaceMode === 'canvas') updateView('canvas', { storyboardOpen: false });
    else updateView('editing', { timelineCollapsed: false });
    setMobilePanel('canvas');
  }
  function resizePanel(field: string, value: number) { markPanelIntent(); updateModeLayout(workspaceMode as WorkspaceMode, { [field]: value }); }
  function togglePanelOverlay(name: string) { if (clipDraftRef.current?.hasPendingComposition()) return; markPanelIntent(); setPanelOverlay(value => value === name ? null : name); }
  function showCompactLibrary(next: 'assets' | 'subjects') {
    if (clipDraftRef.current?.hasPendingComposition()) return;
    markPanelIntent(); setLibraryTab(next); setPanelOverlay('assets');
  }
  function showCompactInspector(next: 'properties' | 'versions' | 'agent') {
    if (clipDraftRef.current?.hasPendingComposition()) return;
    markPanelIntent();
    if (next === 'agent') { setRightDockTab('agent'); setAgentPage('chat'); }
    else { setRightDockTab('properties'); if (workspaceMode === 'canvas') setTab(next === 'versions' ? 'versions' : 'settings'); }
    setPanelOverlay('inspector');
  }
  useEffect(() => { setPanelOverlay(null); }, [workspaceMode, data.project?.id, geometry.compact, geometry.narrow]);
  const panelVisible = (name: string): boolean => name === panelOverlay || (name === 'canvas' ? !geometry.narrow || mobilePanel === 'canvas' : !(name === 'assets' ? assetsCollapsed : name === 'inspector' ? inspectorCollapsed : timelineCollapsed) && (!geometry.narrow || mobilePanel === name));
  const timelineContainerVisible = panelVisible('timeline') || !geometry.narrow && timelineCollapsed;
  function toggleTimelinePanel() {
    if (workspaceMode !== 'editing' || viewRef.current!.activeMode !== 'editing') return;
    setPanelOpen('timeline', Boolean(viewRef.current!.editing.timelineCollapsed), 'editing');
  }
  function mobileNavigate(name: string) { if (clipDraftRef.current?.hasPendingComposition()) return; if (name === 'canvas') { markPanelIntent(); setMobilePanel('canvas'); } else setPanelOpen(name, true); }
  const panelFallback = (name: string) => geometry.narrow ? `[data-testid=mobile-panel-${name}]` : `[data-testid=reopen-${name}]`;
  const resizeHandle = (name: string, field: 'assetsWidth' | 'inspectorWidth' | 'timelineHeight') => <PanelResizeHandle name={name} field={field} value={geometry.effective[field]} max={geometry.maxima[field]} scope={`${panelScope}:${geometry.size.width}:${geometry.size.height}`} enabled={!geometry.narrow && (name !== 'timeline' || !timelineCollapsed) && panelOverlay !== name && panelVisible(name) && !loading} onPreview={geometry.preview} onCommit={resizePanel} />;
  const setSelectedId = field('canvas', 'selectedId'), setSelectedEdgeId = field('canvas', 'selectedEdgeId'), setTab = field('canvas', 'inspectorTab'), setSequenceOpen = field('canvas', 'storyboardOpen'), setMiniMap = field('canvas', 'miniMap');
  const setSelectedClipId = field('editing', 'selectedClipId'), setQuickAssetId = field('editing', 'quickAssetId'), setPreviewKind = field('editing', 'previewKind'), setPlayhead = field('editing', 'playhead'), setTimelineCollapsed = field('editing', 'timelineCollapsed');
  const settlePlayhead = field('editing', 'playhead', true);
  const setAssetFilter = field('shared', 'assetFilter'), setAssetSearch = field('shared', 'assetSearch');
  const setAssetsCollapsed = (value: boolean) => setPanelOpen('assets', !value), setInspectorCollapsed = (value: boolean) => setPanelOpen('inspector', !value);
  const generationReviewKey = `${workspaceMode}:${selectedId}:${tab}:${rightDockTab}:${propertiesPage}:${JSON.stringify(generationOptions)}`;
  if (generationReviewScope.current?.key !== generationReviewKey) generationReviewScope.current = { key: generationReviewKey };
  const context = (): CapturedContext => ({ projectId: currentProject.current, epoch: navigationEpoch.current, session: editorSession.current });
  const isCurrent = (captured: CapturedContext): boolean => captured.projectId === currentProject.current && captured.epoch === navigationEpoch.current && captured.session === editorSession.current;
  taskWorkspaceState.current = { visible: workbenchReady && showTasks, connected: workbenchReady && online && auth === true && !loading };
  const taskViewScope = JSON.stringify([currentProject.current, projectEpoch.current, navigationEpoch.current, panelIntent.current, workspaceMode, showTasks, editorSession.current]);
  const isBusy = (key: string, projectId: string | null = currentProject.current) => busyRef.current.has(`${projectId || 'none'}:${key}`);
  function markBusy(projectId: string | null, key: string, value: boolean) {
    const scope = projectId || 'none';
    editorInputs.current!.changed();
    if (value) busyRef.current.add(`${scope}:${key}`); else busyRef.current.delete(`${scope}:${key}`);
    setBusyByProject(all => ({ ...all, [scope]: { ...all[scope], [key]: value } }));
  }
  async function guardNavigation(message: AppMessage = msg('shell.confirm.switchWorkspace'), additionalDirty = false, canDiscard: () => boolean = () => true): Promise<boolean> {
    if (clipDraftRef.current?.hasPendingComposition()) return false;
    if (nativeWindow && !editorWindowCanNavigate()) return false;
    if (nativeWindow) { const originalCanDiscard = canDiscard; canDiscard = () => originalCanDiscard() && editorWindowCanNavigate(); }
    const captured = context(), subtitleController = subtitlesRef.current?.controller, subtitleDraft = subtitleController?.getState(), subtitleUnsaved = subtitleController?.hasUnsaved();
    const clipController = clipDraftRef.current, clipCapture = clipController?.capture(), clipUnsaved = clipController?.hasUnsaved();
    const shotController = shotTextRef.current, shotCapture = shotController?.capture(), shotUnsaved = shotController?.hasUnsaved();
    if ((dirtyRef.current || subtitleUnsaved || clipUnsaved || shotUnsaved || additionalDirty) && !await confirm(message)) return false;
    if (clipDraftRef.current?.hasPendingComposition() || !isCurrent(captured) || !canDiscard() || shotController && (shotController !== shotTextRef.current || !shotController.isCurrent(shotCapture!)) || subtitleController && (subtitleController !== subtitlesRef.current?.controller || subtitleController.getState() !== subtitleDraft) || clipController && (clipController !== clipDraftRef.current || !clipController.isCurrent(clipCapture!))) return false;
    if (clipUnsaved && !await clipController!.discard(clipCapture!, canDiscard)) return false;
    if (clipDraftRef.current?.hasPendingComposition() || !isCurrent(captured) || !canDiscard() || shotController && (shotController !== shotTextRef.current || !shotController.isCurrent(shotCapture!)) || clipController && clipController !== clipDraftRef.current || subtitleController && (subtitleController !== subtitlesRef.current?.controller || subtitleController.getState() !== subtitleDraft)) return false;
    if (shotController && !shotController.abandonCurrentInput(shotCapture)) return false;
    if (dirtyRef.current || subtitleUnsaved || clipUnsaved || shotUnsaved) { subtitleController?.discardDraft(); subjectsRef.current?.controller.discardDrafts(subjectsRef.current!.state?.scope); dirtyRef.current = false; setShotDirty(false); setClipDirty(false); setSourceDirty(false); setSubjectDirty(false); setSubtitleDirty(false); setInspectorEpoch(value => value + 1); }
    settleDiscardedAgentEditingDrafts(captured.projectId);
    return true;
  }
  async function guardProjectNavigation(message: AppMessage, additionalDirty = false, canLeaveSettings: () => boolean = () => true): Promise<boolean> {
    if (clipDraftRef.current?.hasPendingComposition()) return false;
    if (nativeWindow && !editorWindowCanNavigate()) return false;
    const retainedCurrent = () => !nativeWindow || editorWindowCanNavigate();
    const controller = timelineFormatRef.current?.controller, delivery = deliveryNameRef.current?.controller, deliveryCapture = delivery?.capture();
    const formatDraft = controller?.getState?.();
    const localDeliveryController = localDeliveryRef.current?.controller, localDeliveryCapture = localDeliveryController?.capture();
    const canDiscard = () => retainedCurrent() && canLeaveSettings() && !(controller && (controller !== timelineFormatRef.current?.controller || controller.getState?.() !== formatDraft))
      && !(delivery && (delivery !== deliveryNameRef.current?.controller || deliveryCapture && ['scope', 'projectId', 'value', 'version'].some(field => (delivery.getState() as unknown as Record<string, unknown>)[field] !== (deliveryCapture as unknown as Record<string, unknown>)[field])))
      && !(localDeliveryController && (localDeliveryController !== localDeliveryRef.current?.controller || !localDeliveryController.isCurrent(localDeliveryCapture!)));
    if (!await guardNavigation(message, additionalDirty || controller?.hasUnsaved() || delivery?.hasUnsaved(), canDiscard) || !canDiscard()) return false;
    if (localDeliveryController && (localDeliveryController !== localDeliveryRef.current?.controller || !localDeliveryController.abandonCurrentInput(localDeliveryCapture))) return false;
    if (delivery && (delivery !== deliveryNameRef.current?.controller || !delivery.discardDraft(deliveryCapture))) return false;
    controller?.discardDraft();
    settleDiscardedAgentEditingDrafts(currentProject.current);
    return true;
  }
  async function prepareSettingsDeparture(): Promise<unknown> {
    const captured = context(), lifetime = importSession.current.selection, ticket = settingsNavigation.current!.capture();
    if (!settingsNavigation.current!.canLeave(ticket as Parameters<NonNullable<typeof settingsNavigation.current>['canLeave']>[0])) { notify(msg('shell.settingsBusyRetained'), 'warning'); return null; }
    if (settingsNavigation.current!.needsConfirmation(ticket) && !await confirm(msg('shell.confirm.leaveConnections'))) return null;
    return importSession.current.active && importSession.current.selection === lifetime && isCurrent(captured) && settingsNavigation.current!.canLeave(ticket as Parameters<NonNullable<typeof settingsNavigation.current>['canLeave']>[0]) ? ticket : null;
  }
  function openGlobalSettings(page = 'general', click?: SettingsClick): Promise<boolean> {
    if (nativeWindow) {
      markSettingsClick(click);
      return nativeSettingsScope!.open(page as ProjectWindowSettingsSlot);
    }
    webSettingsRequestRef.current?.resolve?.(false);
    return new Promise(resolve => { const request = { page: page as SettingsPage, resolve }; webSettingsRequestRef.current = request; setWebSettingsRequest(request); });
  }
  async function changeHomePage(page: string, click?: SettingsClick): Promise<void> {
    if (loading || projectCreateFlight.current || isBusy('project-create') || !['projects', 'settings'].includes(page)) return;
    if (page === 'settings') { openGlobalSettings('general', click); return; }
    if (page === homePage) return;
    if (page !== 'settings' && !await prepareSettingsDeparture()) return;
    setHomePage(page);
  }
  async function refreshHomeProjects() {
    const serial = ++projectListSerial.current, scope = editorSession.current;
    setProjectListStatus({ busy: true, error: '' });
    try {
      const directory = await readProjectEntryIdentity(projectEntryIdentityRef.current!);
      if (!importSession.current.active || serial !== projectListSerial.current || scope !== editorSession.current) return;
      setProjects(projectDirectoryProjects(directory)); setProjectListStatus({ busy: false, error: '' });
    } catch (error) {
      if (!importSession.current.active || serial !== projectListSerial.current || scope !== editorSession.current) return;
      if (projectOpenFailureKind(error) === 'auth') setAuth(false);
      setProjectListStatus({ busy: false, error: readableError(error) });
    }
  }
  async function changeMode(mode: WorkspaceMode): Promise<void> {
    if (!viewReady.current || loading || !['canvas', 'editing'].includes(mode) || mode === viewRef.current!.activeMode) return;
    if (!await guardNavigation()) return;
    navigationEpoch.current++; dragging.current = false;
    updateView('activeMode', mode); setMobilePanel('canvas');
    setPreviewAsset(null); setComparisonId(null);
  }
  function revealCanvas(id?: string | null): void {
    const captured = context();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (isCurrent(captured) && viewRef.current!.activeMode === 'canvas') flow.fitView({ ...(id ? { nodes: [{ id }] } : {}), padding: flowFitPadding(canvasFitPadding(.25)), duration: 0, minZoom: .65, maxZoom: 1 });
    }));
  }

  async function locateTaskChange(change: AgentTaskChange): Promise<void> {
    const projectId = currentProject.current, epoch = projectEpoch.current;
    if (change.projectId !== projectId) return;
    const canvasTarget = change.targets.find(target => target.kind === 'shot' || target.kind === 'node');
    const mode = canvasTarget ? 'canvas' : change.targets.some(target => target.kind === 'timeline' || target.kind.startsWith('timeline_')) ? 'editing' : null;
    if (mode && viewRef.current!.activeMode !== mode) await changeMode(mode);
    if (currentProject.current !== projectId || projectEpoch.current !== epoch || mode && viewRef.current!.activeMode !== mode) return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (currentProject.current !== projectId || projectEpoch.current !== epoch || mode && viewRef.current!.activeMode !== mode) return;
      if (canvasTarget) flow.fitView({ nodes: [{ id: canvasTarget.id }], padding: flowFitPadding(canvasFitPadding(.25)), duration: 250, minZoom: .65, maxZoom: 1 });
      locateAgentTaskChange(change, changeMarks);
    }));
  }
  // A mark's label opens its change row in the Mio panel; selection and the inspector's object stay as they are.
  function revealTaskChange(changeId: string): void {
    if (clipDraftRef.current?.hasPendingComposition()) return;
    if (inspectorCollapsed) showCompactInspector('agent');
    else { markPanelIntent(); setRightDockTab('agent'); setAgentPage('chat'); if (geometry.narrow) setMobilePanel('inspector'); }
    setTaskReveal(value => ({ changeId, nonce: (value?.nonce ?? 0) + 1 }));
  }
  // Reset, not dispose: development StrictMode remounts effects and the controller must stay usable.
  useEffect(() => () => changeMarks.reset(), [changeMarks]);
  useLayoutEffect(() => {
    changeMarks.reset(); setTaskReveal(null);
    setMioFollow(null);
  }, [changeMarks, data.project?.id]);
  useLayoutEffect(() => { changeMarks.clear(); }, [changeMarks, workspaceMode]);
  // A "待核对" label opens its issue card in the Mio panel, as a "Mio 修改" label opens its change row.
  function revealReviewIssueCard(owner: string): void {
    if (clipDraftRef.current?.hasPendingComposition()) return;
    if (inspectorCollapsed) showCompactInspector('agent');
    else { markPanelIntent(); setRightDockTab('agent'); setAgentPage('chat'); if (geometry.narrow) setMobilePanel('inspector'); }
    setReviewReveal(value => ({ owner, nonce: (value?.nonce ?? 0) + 1 }));
  }
  // "定位" on an issue selects its first shot, frames it on the canvas and in the storyboard, and marks every shot of the issue.
  async function locateReviewIssue(entry: ReviewIssueEntry): Promise<void> {
    const projectId = currentProject.current, epoch = projectEpoch.current, first = entry.shotIds.find(id => dataRef.current!.shots.some(shot => shot.id === id));
    if (!first) return;
    const current = () => currentProject.current === projectId && projectEpoch.current === epoch && viewRef.current!.activeMode === 'canvas';
    // From the editing workspace, selecting the shot mounts the canvas, which then restores its saved viewport and
    // would undo a fit started here. So the located viewport is saved with the selection and applied directly, again
    // once a newly mounted canvas has measured the shot.
    const frame = (): boolean => {
      const pane = document.querySelector('[data-testid="canvas-drop-zone"] .react-flow')?.getBoundingClientRect(), bounds = flow.getNodesBounds([first]);
      if (!pane || pane.width <= 0 || pane.height <= 0 || bounds.width <= 0 || bounds.height <= 0) return false;
      const viewport = getViewportForBounds(bounds, pane.width, pane.height, .65, 1, flowFitPadding(canvasFitPadding(.25)) ?? .25);
      updateView('canvas', { viewport }); void flow.setViewport(viewport);
      return true;
    };
    const canvas = viewRef.current!.activeMode === 'canvas';
    if (!await inspect(first)) return;
    let framed = canvas && current() && frame();
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    let frames = 0;
    const settle = () => {
      if (!current()) return;
      // A newly mounted canvas measures its nodes within a few frames; it is framed again once they are on screen.
      if (!framed || frames === 2) framed = frame() || framed;
      if (frames++ < 2 || !framed && frames < 30) { requestAnimationFrame(settle); return; }
      document.querySelector(`[data-testid="storyboard"] > [data-testid="storyboard-shot-${CSS.escape(first)}"]`)?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest', inline: 'center' });
      reviewMarks.locate(entry);
    };
    requestAnimationFrame(settle);
  }
  useEffect(() => () => reviewMarks.reset(), [reviewMarks]);
  useLayoutEffect(() => { reviewMarks.reset(); setReviewReveal(null); setRulesOpen(false); setHistoryView(null); }, [reviewMarks, data.project?.id]);
  useLayoutEffect(() => { reviewMarks.clear(); }, [reviewMarks, workspaceMode]);

  const requestCounter = useRef(0);
  const dragging = useRef(false);
  const flow = useReactFlow();
  const mioFollowTargetExists = useCallback(({ kind, id }: Pick<MioFollowTarget, 'kind' | 'id'>): boolean => {
    const snapshot = dataRef.current;
    if (!snapshot?.project || snapshot.project.id !== currentProject.current) return false;
    switch (kind) {
      case 'shot': return snapshot.shots.some(item => item.id === id);
      case 'node': return snapshot.nodes.some(item => item.id === id);
      case 'timeline_track': return snapshot.timeline?.tracks.some(item => item.id === id) ?? false;
      case 'timeline_clip': return snapshot.timeline?.clips.some(item => item.id === id) ?? false;
      case 'timeline_subtitle': return snapshot.timeline?.subtitles?.cues.some(item => item.id === id) ?? false;
    }
  }, []);
  const revealMioFollowTarget = useCallback((target: MioFollowTarget, behavior: ScrollBehavior): boolean => {
    if (!mioFollowTargetExists(target) || !projectSessionReady()) return false;
    const canvas = target.kind === 'shot' || target.kind === 'node';
    if (viewRef.current!.activeMode !== (canvas ? 'canvas' : 'editing')) return false;
    if (!canvas) return revealMioFollowTimeline(target, behavior);
    const node = flow.getInternalNode(target.id);
    if (!flow.viewportInitialized || !node?.measured.width || !node.measured.height) return false;
    const zoom = flow.getZoom();
    void flow.fitView({ nodes: [{ id: target.id }], padding: flowFitPadding(canvasFitPadding(.25)),
      duration: behavior === 'smooth' ? 250 : 0, minZoom: zoom, maxZoom: zoom });
    return true;
  }, [flow, mioFollowTargetExists]);
  const resolveMioFollowLocation = useCallback((location: MioFollowLocation, pane: Element) => {
    if (location.kind === 'canvas') {
      return flow.viewportInitialized ? flow.flowToScreenPosition({ x: location.x, y: location.y }) : null;
    }
    const laneSelector = location.trackId === 'subtitle' ? '[data-testid="timeline-subtitle-track"] .track-lane'
      : `[data-testid="track-lane-${CSS.escape(location.trackId)}"]`;
    const lane = pane.querySelector<HTMLElement>(laneSelector);
    return lane ? timelineClientPointAtFrame(location.startFrame, lane, Number(pane.getAttribute('data-pixels-per-frame'))) : null;
  }, [flow]);
  async function locateMioFollowTarget(target: MioFollowTarget): Promise<void> {
    const projectId = currentProject.current, epoch = projectEpoch.current, session = editorSession.current;
    if (!mioFollowTargetExists(target)) return;
    const mode = target.kind === 'shot' || target.kind === 'node' ? 'canvas' : 'editing';
    if (viewRef.current!.activeMode !== mode) await changeMode(mode);
    if (currentProject.current !== projectId || projectEpoch.current !== epoch || editorSession.current !== session || viewRef.current!.activeMode !== mode) return;
    if (mode === 'editing' && (viewRef.current!.editing.timelineCollapsed || geometry.narrow)) setPanelOpen('timeline', true, mode);
    if (mode === 'canvas' && geometry.narrow) setMobilePanel('canvas');
    const captured = context();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!isCurrent(captured)) return;
      const reduced = uiPreferences.reduceMotion || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      revealMioFollowTarget(target, reduced ? 'auto' : 'smooth');
    }));
  }
  const notify = useCallback((message: AppMessage, type: ToastTone = 'success') => setToast({ message, type, time: Date.now() }), []);
  useEffect(() => { if (toast && toast.type !== 'error') { const t = setTimeout(() => setToast(null), 5000); return () => clearTimeout(t); } }, [toast]);
  const refresh = useCallback(async (projectId: string | null = currentProject.current, quiet = true, { opening = false }: {opening?: boolean} = {}) => {
    if (!projectId || currentProject.current !== projectId || !opening && !projectSessionReady()) return null;
    const call = ++requestCounter.current, epoch = projectEpoch.current, capturedSession = editorSession.current;
    try {
      const [nextRaw, directory] = await Promise.all([rpc('project.get', { projectId }), readGenerationProviderDirectory(rpc)]);
      const next = nextRaw as AppData | null;
      if (importSession.current.leaseRevoked || !importSession.current.active || currentProject.current !== projectId || epoch !== projectEpoch.current || call !== requestCounter.current || capturedSession !== editorSession.current) return null;
      if (!projectResponseMatches(next as never, projectId)) throw Object.assign(localizedError(msg('shell.error.projectIdentity')), { code: 'BACKEND_PROTOCOL_ERROR' });
      await refreshAgentEditingTargets(projectId);
      if (importSession.current.leaseRevoked || !importSession.current.active || currentProject.current !== projectId || epoch !== projectEpoch.current || call !== requestCounter.current || capturedSession !== editorSession.current) return null;
      reconcilePending(projectId, next as unknown as PendingData);
      dataRef.current = { ...emptyData, ...(next as AppData) }; setData(dataRef.current); providersRef.current = directory.providers; setProviders(directory.providers); setVideoDirectoryUnavailable(directory.videoUnavailable); setLastSync(new Date()); setOnline(true); setPending(pendingForProject(projectId as string));
      const retainClipSelection = clipDraftRef.current?.hasPendingComposition() || clipDraftRef.current?.hasUnsaved();
      const reconciled = retainClipSelection ? viewRef.current : reconcileWorkspaceState(viewRef.current, next);
      if (viewReady.current && JSON.stringify(reconciled) !== JSON.stringify(viewRef.current)) { viewRef.current = reconciled as ViewState; setView(reconciled as ViewState); preferencesRef.current!.update(projectId!, reconciled as ViewState, { immediate: true }); }
      return next;
    } catch (e) {
      if (importSession.current.active && currentProject.current === projectId && epoch === projectEpoch.current && call === requestCounter.current && capturedSession === editorSession.current) { if ((e as {code?: string; status?: number}).code === 'UNAUTHORIZED' || (e as {status?: number}).status === 401) setAuth(false); setOnline(false); if (!quiet) notify(readableError(e), 'error'); }
      if (opening) throw e;
      return null;
    }
  }, [notify]);
  async function revealImageAsset(assetId: string, projectId: string, isStillCurrent: () => boolean = () => true): Promise<boolean> {
    if (currentProject.current !== projectId || !isStillCurrent()) return false;
    const epoch = projectEpoch.current, navigation = navigationEpoch.current, panelChoice = panelIntent.current;
    const snapshot = dataRef.current!.assets.some(asset => asset.id === assetId) ? dataRef.current : await refresh(projectId);
    if (currentProject.current !== projectId || projectEpoch.current !== epoch || navigationEpoch.current !== navigation || panelIntent.current !== panelChoice || !isStillCurrent()) return false;
    const asset = (snapshot as AppData | null)?.assets.find((item: AppAsset) => item.id === assetId);
    if (!asset || asset.projectId !== undefined && asset.projectId !== projectId) return false;
    // Reveal only changes the library filter/panel. Source selection and all
    // inspector drafts remain intact; selecting a result uses the normal guard.
    updateView('shared', { assetSearch: asset.name, assetFilter: 'all' }); setPanelOpen('assets', true); setMobilePanel('assets');
    return true;
  }
  // One bounded automatic re-read per project epoch. It only loads, reads edit
  // tasks and receipt outcomes; it never replays, executes or acknowledges a
  // write. A failed or superseded pass keeps every retained request untouched.
  const autoReread = useCallback(async (projectId: string,{ load = true }: {load?: boolean} = {}): Promise<void> => {
    const epoch = projectEpoch.current, session = editorSession.current;
    const current = () => currentProject.current === projectId && projectEpoch.current === epoch && editorSession.current === session &&
      importSession.current.active && !importSession.current.leaseRevoked;
    if (!current() || !tasksRef.current) return;
    const flying = rereadFlight.current;
    if (flying?.projectId === projectId && flying.epoch === epoch) return;
    rereadFlight.current = { projectId, epoch, session };
    try {
      const snapshot = load ? await tasksRef.current.reread(projectId) : tasksRef.current.getState(projectId);
      if (!current()) return;
      const entries = pendingForProject(projectId, { strict: true });
      const results = await rereadProjectPending(projectId, { entries, readOutcome: requestOutcomeClientRef.current!.read, current });
      if (!current()) return;
      const snapshotData = dataRef.current as unknown as { jobs?: unknown; exports?: unknown };
      reconcilePending(projectId, { jobs: snapshotData.jobs, exports: snapshotData.exports, editTasks: snapshot.items, ...rereadEvidence(results) });
      const remaining = pendingForProject(projectId);
      const remainingKeys = new Set(remaining.map(entry => entry.key));
      setPending(remaining);
      const cleared = entries.filter(entry => !remainingKeys.has(entry.key));
      if (cleared.some(entry => entry.operation === 'asset.annotation.set')) setAnnotationRefresh(value => ({ ...value, [projectId]: (value[projectId] || 0) + 1 }));
      if (cleared.some(entry => entry.operation === 'asset.disposition.set')) setDispositionRefresh(value => ({ ...value, [projectId]: (value[projectId] || 0) + 1 }));
      if (cleared.some(entry => entry.operation.startsWith('subject.'))) setSubjectRefresh(value => ({ ...value, [projectId]: (value[projectId] || 0) + 1 }));
    } catch { /* Retained requests and their original bytes stay; no toast on a failed probe. */ }
    finally { if (rereadFlight.current?.projectId === projectId && rereadFlight.current?.epoch === epoch) rereadFlight.current = null; }
  }, []);
  async function selectProject(id: string, initial = false, fromHistory = false, reloadPreferences = false): Promise<boolean> {
    if(importSession.current.leaseRevoked)return false;
    if (nativeWindow && id !== nativeWindow.context.initialProjectId) return nativeProjectEntry?.open(id) ?? false;
    const selection = context(), lifetime = importSession.current.selection, settingsTicket = await prepareSettingsDeparture();
    if (!settingsTicket || !importSession.current.active || importSession.current.selection !== lifetime || !isCurrent(selection)) return false;
    const settingsCurrent = () => !importSession.current.leaseRevoked && importSession.current.active && importSession.current.selection === lifetime && isCurrent(selection) && settingsNavigation.current!.canLeave(settingsTicket as Parameters<NonNullable<typeof settingsNavigation.current>['canLeave']>[0]);
    if (id === currentProject.current && !initial && !reloadPreferences && !loading && projectSessionReady()) {
      return true;
    }
    const draftMessage = imageDraft.current ? msg(agentDraft.current ? 'shell.confirm.unsentBoth' : 'shell.confirm.unsentImage') : agentDraft.current ? msg('shell.confirm.unsentAgent') : msg('shell.confirm.switchProject');
    if (!initial && !await guardProjectNavigation(draftMessage, agentDraft.current || imageDraft.current, settingsCurrent)) return false;
    if (!settingsCurrent()) return false;
    try {
      const directory = await readProjectEntryIdentity(projectEntryIdentityRef.current!);
      if (!settingsCurrent()) return false;
      if (!directory.registered.some(entry => entry.project.projectId === id)) {
        if (nativeWindow) setProjectOpening({phase: 'error', projectId: id, error: msg('shell.error.selectionNotReady')});
        return false;
      }
      projectEntryIdentityRef.current!.assertIdentity();
    } catch (error) {
      if (settingsCurrent()) {
        const kind = projectOpenFailureKind(error);
        if (kind === 'auth') setAuth(false);
        else if (kind === 'identity') setAuth('error');
        setProjectOpening({phase: 'error', projectId: id, error: readableError(error),
          failure: nativeWindow ? projectWindowOpenFailure(error, id) : undefined});
      }
      return false;
    }
    navigationEpoch.current++; const epoch = ++projectEpoch.current; ++requestCounter.current;
    const attempt = projectOpenAttempt(id, epoch, (editorSession.current ?? '') as string);
    openedProject.current = null;
    setBackupFailure(null); setProjectOpening({ phase: 'opening', projectId: id, error: '' }); setHomePage('projects');
    if (currentProject.current) void preferencesRef.current!.flush({ projectId: currentProject.current, keepalive: true } as unknown as {keepalive?: boolean});
    currentProject.current = id;
    format5LostRef.current!.clear();
    setPropertiesPage('inspector');
    setTaskState(tasksRef.current!.getState(id) as never);
    viewReady.current = false;
    setPreferenceStatus({ phase: 'loading', pending: false });
    setPending(pendingForProject(id)); setShowProjects(false); setData(emptyData); dataRef.current = emptyData; setNodes([]); setLoading(true); dragging.current = false;
    setShotDirty(false); setClipDirty(false); setSourceDirty(false); setSubjectDirty(false); setSubtitleDirty(false); setInspectorEpoch(value => value + 1); setRightDockTab(value => value === 'tasks' ? 'properties' : value); setPanelOverlay(null); setSelectedTaskId(undefined); setRegenerationJobId(undefined); setShowTasks(false); setShowDelivery(false); setShowImage(false); setShowProjectChooser(false); setShowExports(false); setComparisonId(null); setPreviewAsset(null); setRealConfirm(null); setToast(null); setMobilePanel('canvas');
    const url = new URL(window.location.href); url.searchParams.set('project', id);
    if (!nativeWindow && !fromHistory) window.history[initial ? 'replaceState' : 'pushState']({ projectId: id }, '', url);
    // Wait for authoritative preferences (or a safe local fallback) before the
    // project mounts and its initial viewport/selection effects can persist.
    try {
    const loadedView = await preferencesRef.current!.load(id, { reload: reloadPreferences });
    if (importSession.current.leaseRevoked || !importSession.current.active || currentProject.current !== id || projectEpoch.current !== epoch || editorSession.current !== attempt.workspaceScope) return false;
    if (!loadedView) throw Object.assign(localizedError(msg('shell.error.viewNotReady')), { code: 'PROJECT_VIEW_UNAVAILABLE' });
    const preferenceError = preferencesRef.current!.getStatus(id)?.error;
    if (preferenceError && projectOpenFailureKind(preferenceError) !== 'project') throw preferenceError;
    const editorView = loadedView;
    viewRef.current = editorView as unknown as ViewState; setView(editorView as unknown as ViewState); viewReady.current = true;
    setZoom(Math.round((loadedView.canvas.viewport?.zoom || 1) * 100));
    setPreferenceStatus(preferencesRef.current!.getStatus(id) as PreferenceStatus);
    const next = await refresh(id, false, { opening: true }) as AppData | null;
    if (importSession.current.leaseRevoked || !importSession.current.active || currentProject.current !== id || projectEpoch.current !== epoch || editorSession.current !== attempt.workspaceScope) return false;
    if (nativeWindow) projectEntryIdentityRef.current!.assertIdentity();
    setLoading(false);
    if (!projectResponseMatches(next, id) || !canPublishProjectOpen(attempt, { active: importSession.current.active, currentProjectId: currentProject.current, epoch: projectEpoch.current, workspaceScope: editorSession.current as string, preferencesReady: viewReady.current, dataProjectId: next?.project?.id || null, loading: false })) throw Object.assign(localizedError(msg('shell.error.selectionNotReady')), { code: 'BACKEND_PROTOCOL_ERROR' });
    openedProject.current = attempt; setProjectOpening({ phase: 'ready', projectId: id, error: '' });
    if (!nativeWindow) void window.__mioonUiPreferences?.markOpened?.(id);
    void autoReread(id);
    if (next && !viewRef.current!.canvas.selectedId) { const first = [...next.shots].sort((a, b) => a.orderIndex - b.orderIndex)[0] || next.nodes.find((n: AppNode) => n.type !== 'text') || next.nodes[0]; if (first) updateView('canvas', { selectedId: first.id }, { passive: true }); }
    return true;
    } catch (e) {
      if (!importSession.current.leaseRevoked && importSession.current.active && currentProject.current === id && projectEpoch.current === epoch && editorSession.current === attempt.workspaceScope) {
        openedProject.current = null; viewReady.current = false;
        if (!nativeWindow && (e as {code?: string} | null)?.code === 'PROJECT_FORMAT_UPGRADE_REQUIRED') {
          const preview = readProjectFormatUpgrade(e, id), admission = captureProjectFeatureAdmission(id);
          if (preview && admission) {
            setProjectOpening({phase: 'home', projectId: id, error: '', upgrade: {preview, isCurrent: admission.isCurrent}});
            return false;
          }
        }
        if ((e as {code?: string} | null)?.code === 'PROJECT_HISTORY_DIVERGED') {
          setHistoryRecovery({projectId: id, name: projects.find(project => project.id === id)?.name ?? null, projectFile: projects.find(project => project.id === id)?.projectFile ?? null});
          setProjectOpening({phase: nativeWindow ? 'error' : 'home', projectId: id, error: ''});
          return false;
        }
        const canRecover = canOfferBackupRecovery(e);
        setBackupFailure(canRecover ? {projectId: id, name: projects.find(project => project.id === id)?.name ?? t('projects.project'), admission: captureProjectFeatureAdmission(id)} : null);
        setProjectOpening({ phase: 'error', projectId: id, error: canRecover ? t('projectFile.open.invalid.body') : readableError(e),
          failure: nativeWindow ? projectWindowOpenFailure(e, id) : undefined });
        const kind = projectOpenFailureKind(e);
        if (kind === 'auth') setAuth(false);
        else if (kind === 'identity') { setAuth('error'); notify(readableError(e), 'error'); }
      }
      return false;
    } finally {
      if (importSession.current.active && currentProject.current === id && projectEpoch.current === epoch && editorSession.current === attempt.workspaceScope) setLoading(false);
    }
  }
  async function resolveWebFormatUpgrade(upgrade: WebFormatUpgrade, choice: ProjectFormatChoice) {
    if (formatUpgradeFlight.current || !upgrade.isCurrent() || projectOpening.upgrade !== upgrade) return;
    formatUpgradeFlight.current = upgrade;
    const update = (patch: Partial<WebFormatUpgrade>) => setProjectOpening(previous => previous.upgrade?.preview === upgrade.preview
      ? {...previous, upgrade: {...previous.upgrade, ...patch}} : previous);
    update({busy: choice, notice: undefined});
    try {
      if (choice === 'read-only') {
        const view = await openProjectReadOnly(upgrade.preview.projectId);
        if (upgrade.isCurrent()) update({busy: undefined, view});
      } else {
        await upgradeProjectFormat(upgrade.preview);
        if (upgrade.isCurrent()) {
          setProjectOpening({phase: 'home', projectId: null, error: ''});
          await selectProject(upgrade.preview.projectId, true, true, true);
        }
      }
    } catch (error) {
      if (upgrade.isCurrent()) update({busy: undefined, notice: formatUpgradeNotice(error)});
    } finally {
      if (formatUpgradeFlight.current === upgrade) formatUpgradeFlight.current = null;
    }
  }
  async function showProjectHome(fromHistory = false): Promise<boolean> {
    if (nativeWindow) { await nativeProjectEntry?.show('open'); return false; }
    if (loading || projectCreateFlight.current || clipDraftRef.current?.hasPendingComposition()) return false;
    const captured = context(), lifetime = importSession.current.selection, ticket = await prepareSettingsDeparture();
    const current = () => Boolean(ticket && importSession.current.active && importSession.current.selection === lifetime && isCurrent(captured) && settingsNavigation.current!.canLeave(ticket as Parameters<NonNullable<typeof settingsNavigation.current>['canLeave']>[0]));
    if (!current()) return false;
    const message = imageDraft.current ? msg(agentDraft.current ? 'shell.confirm.unsentBoth' : 'shell.confirm.unsentImage') : agentDraft.current ? msg('shell.confirm.unsentAgent') : msg('shell.confirm.switchProject');
    if (!await guardProjectNavigation(message, agentDraft.current || imageDraft.current, current) || !current()) return false;
    navigationEpoch.current++; ++projectEpoch.current; requestCounter.current++;
    if (currentProject.current) void preferencesRef.current!.flush({ projectId: currentProject.current, keepalive: true } as unknown as {keepalive?: boolean});
    currentProject.current = null; openedProject.current = null; viewReady.current = false;
    format5LostRef.current!.clear();
    dataRef.current = emptyData; setData(emptyData); setNodes([]); setLoading(false); dragging.current = false;
    setBackupFailure(null); setProjectOpening({ phase: 'home', projectId: null, error: '' }); setHomePage('projects');
    setShotDirty(false); setClipDirty(false); setSourceDirty(false); setSubjectDirty(false); setSubtitleDirty(false);
    setShowProjects(false); setPanelOverlay(null); setSelectedTaskId(undefined); setRegenerationJobId(undefined); setShowTasks(false); setShowDelivery(false); setShowImage(false); setShowProjectChooser(false); setShowExports(false); setComparisonId(null); setPreviewAsset(null); setRealConfirm(null); setToast(null);
    const url = new URL(window.location.href); url.searchParams.delete('project');
    if (!fromHistory) window.history.pushState({ projectId: null }, '', url);
    void refreshHomeProjects();
    return true;
  }
  async function reloadPreferences(): Promise<void> {
    const captured = context();
    if (!await confirm(msg('shell.confirm.loadSavedView'))) return;
    if (isCurrent(captured)) await selectProject(captured.projectId as string, false, true, true);
  }
  async function boot(): Promise<void> {
    if (clipDraftRef.current?.hasPendingComposition() || clipDraftRef.current?.hasUnsaved()) return;
    const ticket = bootGuard.current!.begin();
    preferenceScope.current = null;
    try {
      migrateBrowserStorage();
      const [directory, entries] = await Promise.all([
        readGenerationProviderDirectory(rpc), readProjectEntryIdentity(projectEntryIdentityRef.current!),
      ]);
      if (!bootGuard.current!.isCurrent(ticket)) return;
      if (clipDraftRef.current?.hasPendingComposition() || clipDraftRef.current?.hasUnsaved()) return;
      projectEntryIdentityRef.current!.assertIdentity();
      locatorIdentity.current = retainLastProjectScope(locatorIdentity.current as string | null, entries.appLibraryScope);
      preferenceScope.current = entries.appLibraryScope;
      const list = projectDirectoryProjects(entries);
      setProjects(list); providersRef.current = directory.providers; setProviders(directory.providers); setVideoDirectoryUnavailable(directory.videoUnavailable); setAuth(true); setOnline(true);
      const choice = editorInitialSelection(nativeWindow, chooseInitialProject(list, new URLSearchParams(window.location.search).get('project')));
      if (choice.projectId) {
        const accepted = await selectProject(choice.projectId, true);
        if (accepted && currentProject.current === choice.projectId && choice.notice) notify(choice.notice, 'error');
      } else { setData(emptyData); dataRef.current = emptyData; currentProject.current = null; openedProject.current = null; viewReady.current = false; setProjectOpening({ phase: 'home', projectId: null, error: '' }); if (choice.notice) notify(choice.notice, 'error'); }
    } catch (e) {
      if (!bootGuard.current!.isCurrent(ticket)) return;
      const nativeProjectId = nativeWindow?.context.initialProjectId;
      if ((e as {code?: string} | null)?.code === 'PROJECT_HISTORY_DIVERGED' && nativeWindow && !nativeWindow.context.quitting
        && !importSession.current.leaseRevoked && isProjectWindowId(nativeProjectId)) {
        setHistoryRecovery({projectId: nativeProjectId, name: projects.find(project => project.id === nativeProjectId)?.name ?? null, projectFile: projects.find(project => project.id === nativeProjectId)?.projectFile ?? null});
        setProjectOpening({phase: 'error', projectId: nativeProjectId, error: ''});
        return;
      }
      if (nativeWindow && !nativeWindow.context.quitting && !importSession.current.leaseRevoked && isProjectWindowId(nativeProjectId)) {
        setProjectOpening({phase: 'error', projectId: nativeProjectId, error: readableError(e), failure: projectWindowOpenFailure(e, nativeProjectId)});
      }
      if ((e as {code?: string; status?: number})?.code === 'UNAUTHORIZED' || (e as {status?: number})?.status === 401) setAuth(false);
      else { setAuth('error'); notify(readableError(e), 'error'); }
    }
  }
  useEffect(() => {
    const identity = projectEntryIdentityRef.current!;
    const unsubscribe = identity.subscribe(() => setDirectoryPresentation(value => value + 1));
    bootGuard.current!.activate(); identity.activate(); void boot();
    const recheck = () => {
      const owner = readProjectMediaOwner();
      void identity.refresh().then(snapshot => {
        if (snapshot && importSession.current.active && !identity.getState().identityBlocked && sameMediaOwner(owner, readProjectMediaOwner())) return projectMedia.controller.refresh();
      });
    };
    window.addEventListener('focus', recheck);
    return () => { window.removeEventListener('focus', recheck); unsubscribe(); bootGuard.current!.deactivate(); if (!nativeProjectEntry?.identity) identity.dispose(); };
  }, []);
  useEffect(() => {
    const controller = preferencesRef.current!;
    const flush = (event?: Event) => {
      const clip = clipDraftRef.current!;
      if (clip?.hasPendingComposition()) { if (event?.type === 'beforeunload') { event.preventDefault(); (event as BeforeUnloadEvent).returnValue = ''; } return; }
      if (window.__mioonNativeCloseAdmission?.suppressLifecycleFlush?.(event as Event) === true) return;
      void controller.flush({ keepalive: true });
      { if (localDeliveryRef.current?.controller.hasUnsaved()) void localDeliveryRef.current!.controller.flush(); if (shotTextRef.current?.hasUnpersisted()) void shotTextRef.current!.flush(); }
      // Lifecycle events offer only a best-effort flush; pagehide cannot
      // guarantee its durability.
      if (clip?.hasUnpersisted()) void clip!.flushForClose();
    };
    const onHidden = (event: Event) => { if (document.visibilityState === 'hidden') flush(event); };
    // An unprivileged lifecycle function: desktop main may await this fixed
    // function before closing; it exposes no Electron/IPC/native capability.
    const drain = async () => {
      if (clipDraftRef.current?.hasPendingComposition()) return false;
      const capturedSession = editorSession.current;
      const clipOwner = clipDraftRef.current;
      const clip = clipOwner, clipCapture = clip?.capture();
      const [, titleSaved, shotSaved, clipSaved] = await Promise.all([
        controller.flush({ keepalive: true }),
        !localDeliveryRef.current?.controller.hasUnsaved() ? true : localDeliveryRef.current!.controller.flush(),
        !shotTextRef.current?.hasUnpersisted() ? true : shotTextRef.current!.flush(),
        clip ? clip.flushForClose() : true,
      ]);
      return !clipDraftRef.current?.hasPendingComposition() && !controller!.hasUnsaved() && titleSaved && shotSaved && clipSaved && capturedSession === editorSession.current
        && clipOwner === clipDraftRef.current && (!clip || clip.isCurrent(clipCapture) && !clip!.hasUnpersisted());
    };
    globalThis.__mioonFlushWorkspacePreferences = drain;
    window.addEventListener('beforeunload', flush);
    const onPageHide = (event: PageTransitionEvent) => {
      if (!event.persisted && window.__mioonNativeCloseAdmission?.suppressLifecycleFlush?.(event) !== true) releaseCleanAgentEditingOnPageHide();
      flush(event);
    };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('beforeunload', flush);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onHidden);
      if (globalThis.__mioonFlushWorkspacePreferences === drain) delete globalThis.__mioonFlushWorkspacePreferences;
      flush();
    };
  }, []);
  useEffect(() => {
    const onPop = async () => { if (nativeProjectLocation) { nativeProjectLocation.restore(); return; } const id = new URLSearchParams(window.location.search).get('project'); if (id === currentProject.current) return; const accepted = id ? await selectProject(id, false, true) : await showProjectHome(true); if (!accepted) { const url = new URL(window.location.href); url.searchParams.set('project', currentProject.current as string); window.history.pushState({ projectId: currentProject.current }, '', url); } };
    window.addEventListener('popstate', onPop); return () => window.removeEventListener('popstate', onPop);
  });
  function readEditorWindowInputs(navigation = false): unknown {
    return editorInputs.current!.read({ clip: clipDraftRef.current, shot: shotTextRef.current, delivery: localDeliveryRef.current?.controller,
      busy: busyRef.current, navigation, settings: exportSettingsRef.current, range: exportRangeRef.current, defaultSettings: TIMELINE_EXPORT_DEFAULT_SETTINGS });
  }
  /** Bounded work summary for the native quit dialog. It contains kinds and
   * counts only; no project data, paths, filenames, prompts or credentials. */
  function readQuitWork(): readonly NativeQuitWorkItem[] {
    const projectId = currentProject.current;
    const items = new Map<NativeQuitWorkKind, {count: number; unknown: boolean}>();
    const add = (kind: NativeQuitWorkKind, count: number, unknown = false): void => {
      if (!Number.isSafeInteger(count) || count < 1) return;
      const previous = items.get(kind);
      items.set(kind, {count: Math.min(999, (previous?.count ?? 0) + count), unknown: Boolean(previous?.unknown || unknown)});
    };
    const busy = busyRef.current;
    const activeJobs = (dataRef.current.jobs ?? []).filter(job => ['queued', 'submitting', 'running', 'downloading', 'submission_unknown'].includes(job.status));
    if (activeJobs.length) add('generation', activeJobs.length, activeJobs.some(job => job.status === 'submission_unknown'));
    const exports = dataRef.current.exports ?? [];
    for (const item of exports) {
      if (!['queued', 'running', 'preparing', 'encoding', 'finalizing', 'submission_unknown', 'cancelling'].includes(item.status)) continue;
      const purpose = typeof item.purpose === 'string' ? item.purpose : null;
      add(purpose === 'preview' ? 'preview' : 'export', 1, item.status === 'submission_unknown');
    }
    try {
      const state = tasksRef.current?.getState(projectId ?? '') as {items?: readonly {status?: unknown}[]} | null;
      const active = (state?.items ?? []).filter(task => ['accepted', 'running', 'paused', 'awaiting_approval', 'awaiting_answer'].includes(String(task.status)));
      if (active.length) add('mio', active.length);
    } catch { /* A project without a loaded task snapshot has no listed Mio work. */ }
    for (const key of busy) {
      const suffix = key.slice(key.indexOf(':') + 1);
      if (suffix === 'import') add('import', 1);
      else if (suffix === 'timeline:render:export') add('export', 1);
      else if (suffix === 'timeline:render:preview') add('preview', 1);
      else if (suffix === 'format5-generate-placeholder') add('generation', 1);
    }
    try {
      const snapshot = readEditorWindowInputs(false) as {unknown?: unknown; busy?: unknown};
      if (snapshot.unknown === true) add('unknown', 1, true);
      if (items.size === 0 && snapshot.busy === true) add('pending', 1);
    } catch { /* The main process still uses its bounded unavailable dialog. */ }
    if (items.size === 0) {
      try {
        const additional = nativeProjectEntry?.readCloseSnapshot() as {busy?: unknown; unknown?: unknown} | null | undefined;
        if (additional?.unknown === true) add('unknown', 1, true);
        else if (additional?.busy === true) add('pending', 1);
      } catch { /* Optional native snapshot stays absent. */ }
    }
    return Object.freeze([...items].map(([kind, value]) => Object.freeze({kind, count: value.count, ...(value.unknown ? {unknown: true} : {})})));
  }
  function editorWindowCanNavigate(): boolean {
    const snapshot = readEditorWindowInputs(true) as {busy?: unknown; unknown?: unknown};
    if (!snapshot.busy && !snapshot.unknown) return true;
    notify(msg('shell.pendingKeepWindow'), 'warning');
    return false;
  }
  useEffect(() => installNativeCloseAdmission(window as unknown as Parameters<typeof installNativeCloseAdmission>[0], {
    registry: nativeCloseRegistry.current, settings: settingsNavigation.current,
    ...(nativeWindow ? { readAdditionalSnapshot: () => combineNativeEntryClose(combineNativeEntryClose(readEditorWindowInputs(false) as NativeEntryCloseSnapshot, nativeProjectEntry?.readCloseSnapshot() as NativeEntryCloseSnapshot), readMediaClose()), readQuitWork, onObservationPause: (value: boolean) => { projectMediaRef.current.controller.pauseObservation(value); nativeSettingsScope?.pauseObservation(value); } } : {}),
    readScope: () => JSON.stringify([importSession.current.active, currentProject.current, projectEpoch.current, navigationEpoch.current, editorSession.current]),
    readDocumentURL: () => window.location.href,
    readLegacySnapshot: () => readNativeLegacyClose({ inspectorDirty: dirtyRef.current,
      shot: shotTextRef.current, shotLocal: shotCloseRef.current?.controller === shotTextRef.current ? shotCloseRef.current?.readLocalClose as (() => import('./native-close-legacy.ts').NativeShotLocalCloseSnapshot) | null : null,
      clip: clipDraftRef.current, format: timelineFormatRef.current?.controller,
      delivery: deliveryNameRef.current?.controller, subtitle: subtitlesRef.current?.controller, subject: subjectsRef.current?.controller }),
  } as unknown as Parameters<typeof installNativeCloseAdmission>[1]), []);
  useEffect(() => { if (showProjects) void refreshHomeProjects(); }, [showProjects]);
  useEffect(() => {
    if (!auth || !workbenchReady || !data.project?.id) return;
    const timer = setInterval(() => { if (!dragging.current && document.visibilityState === 'visible') refresh(); }, 2500);
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [auth, workbenchReady, data.project?.id, refresh]);
  async function run(key: string, operation: string, input: Record<string, unknown>, message?: AppMessage, options: RunOptions = {}): Promise<unknown> {
    if (projectEntryIdentityRef.current!.getState().identityBlocked) return null;
    if (clipConnectionBlocked.current) return null;
    const outputLocale = !options.replay && ['generation.submit', 'job.retry', 'export.create', 'timeline.render'].includes(operation) ? locale : undefined;
    const invocationOptions = { ...options, ...(outputLocale ? {outputLocale} : {}), canRevealTasks: captureTaskWorkspaceIntent(readTaskRevealContext) || (() => false) };
    if (isDurableEditOperation(operation) && !options.replay) return runDurable(key, operation, input, message, invocationOptions);
    return runSession(key, operation, input, message, invocationOptions);
  }
  async function runDurable(key: string, operation: string, input: Record<string, unknown>, message?: AppMessage, { returnAfterNavigation = false, validateResponse, onFailure, errorMessage = readableError, canExecute, canRevealTasks = captureTaskWorkspaceIntent(readTaskRevealContext) || (() => false) }: RunOptions = {}): Promise<unknown> {
    if (clipConnectionBlocked.current) return null;
    const captured = context(), projectId = captured.projectId;
    if (isBusy(key, projectId)) return null;
    markBusy(projectId, key, true);
    let dispatched = false, rejected = false;
    const invalidateHistory = () => {
      if (!operation.startsWith('timeline.') || currentProject.current !== projectId) return;
      ++requestCounter.current;
      dataRef.current = { ...dataRef.current, timelineHistory: null };
      setData(current => current.project?.id === projectId ? { ...current, timelineHistory: null } : current);
    };
    try {
      if (input?.projectId !== projectId) throw Object.assign(localizedError(msg('shell.error.projectChanged')), { code: 'MUTATION_PROJECT_MISMATCH' });
      if (pendingForProject(projectId as string, { strict: true }).some(entry => entry.key === key ||
        (operation.startsWith('reference.') && isMutationOperation(entry.operation))))
        throw Object.assign(localizedError(msg('shell.error.previousSessionPending')), { code: 'MUTATION_PENDING' });
      const response = await tasksRef.current!.submit({ projectId: projectId as string, operation, input } as never, { canExecute: ((preparedTask: unknown) => {
        if (clipConnectionBlocked.current || !isCurrent(captured) || canExecute?.(preparedTask) === false) return false;
        dispatched = true; invalidateHistory(); return true;
      }) as unknown as never });
      invalidateHistory();
      if (response.task.status === 'not_applied') {
        rejected = true;
        await tasksRef.current!.acknowledge(response.task);
        const code = response.task.errorCode || 'TASK_NOT_APPLIED', reason = readableError({ code }) as DisplayMessage;
        throw Object.assign(localizedError(reason.key === 'shell.error.incomplete' ? msg('shell.error.notApplied') : reason), { code });
      }
      if (response.task.status !== 'applied') {
        if (isCurrent(captured)) { notify(msg('shell.requestSaved'), 'warning'); openTasks(canRevealTasks); }
        return null;
      }
      // Fresh saves may return their own validated ACK to their mounted editor.
      // Historical task recovery below only refreshes current project records.
      if (!Object.hasOwn(response, 'result')) throw Object.assign(localizedError(msg('shell.error.editAcknowledgement')), { code: 'BACKEND_PROTOCOL_ERROR' });
      validateResponse?.(response.result);
      await tasksRef.current!.acknowledge(response.task);
      if (currentProject.current === projectId) await refresh(projectId);
      if (!isCurrent(captured)) return returnAfterNavigation && currentProject.current === projectId ? response.result : null;
      if (message) notify(message as AppMessage);
      return response.result;
    } catch (error) {
      if (dispatched) invalidateHistory();
      onFailure?.(error, { dispatched, rejected });
      if (currentProject.current === projectId) {
        if ((error as {code?: string}).code === 'UNAUTHORIZED') setAuth(false);
        if (isCurrent(captured)) {
          notify(dispatched && !rejected ? msg('shell.editOutcomeUnknown') : errorMessage(error), 'error');
          openTasks(canRevealTasks);
        }
        if (dispatched) await refresh(projectId);
      }
      return null;
    } finally { markBusy(projectId, key, false); }
  }
  async function recoverTask(task: TaskItem, acknowledgeOnly = false, canExecute: () => boolean = () => true): Promise<unknown> {
    if (clipConnectionBlocked.current) return null;
    const captured = context(), loudnessRecoveryScope = task.operation === 'timeline.loudness.apply' ? readTimelineLoudnessRecoveryScope() : null;
    if (!canExecute()) return;
    if (task.projectId !== captured.projectId || isBusy(`task:${task.id}`, task.projectId)) return;
    markBusy(task.projectId, `task:${task.id}`, true);
    try {
      const response = await tasksRef.current!.recover(task as never as never, { canExecute: (() => !clipConnectionBlocked.current && !acknowledgeOnly && isCurrent(captured) && canExecute()) as unknown as never });
      if (!response || clipConnectionBlocked.current) return;
      if (['applied', 'not_applied'].includes(response.task.status)) {
        if (response.task.status === 'applied' && currentProject.current === task.projectId) {
          await refresh(task.projectId);
          if (task.lane === 'subject:mutation') setSubjectRefresh(value => ({ ...value, [task.projectId as string]: (value[task.projectId as string] || 0) + 1 }));
        }
        const acknowledgedTask = (response.task.acknowledged ? response.task : (await tasksRef.current!.acknowledge(response.task))?.task) as unknown as never;
        if (task.operation === 'timeline.loudness.apply') timelineLoudnessApplyRef.current?.controller.recovered((acknowledgedTask as unknown as string | null), loudnessRecoveryScope as string | null);
        if (currentProject.current === task.projectId) { timelineFormatRef.current?.controller.recovered(response.task); subtitlesRef.current?.controller.recovered(response.task); }
        if (isCurrent(captured) && canExecute()) notify(response.task.status === 'applied' ? msg('shell.requestApplied') : msg('shell.requestNotApplied'));
      } else if (isCurrent(captured) && canExecute()) notify(msg('shell.requestStillUnknown'), 'warning');
    } catch (error) { if (isCurrent(captured)) { if ((error as {code?: string}).code === 'UNAUTHORIZED') setAuth(false); if (canExecute()) notify(readableError(error), 'error'); } }
    finally { markBusy(task.projectId, `task:${task.id}`, false); }
  }
  async function adoptLegacyTask(entry: PendingEntry): Promise<unknown> {
    if (clipConnectionBlocked.current) return null;
    const captured = context();
    if (entry.projectId !== captured.projectId || isBusy(entry.key, entry.projectId)) return;
    markBusy(entry.projectId, entry.key, true);
    try {
      const exact = prepareRequestReplay(entry);
      await tasksRef.current!.adopt(exact);
      // Clear only the exact receipt acknowledged by adoption, never a newer
      // request that happens to occupy the same legacy UI lane.
      const latest = readPending(entry.projectId, entry.key);
      if (!latest || latest.operation !== exact.operation || taskInputKey(latest.input) !== taskInputKey(exact.input))
        throw Object.assign(localizedError(msg('shell.error.sessionChanged')), { code: 'MUTATION_REPLAY_MISMATCH' });
      clearPending(entry.projectId, entry.key, exact);
      if (currentProject.current === entry.projectId) setPending(pendingForProject(entry.projectId));
      if (isCurrent(captured)) notify(msg('shell.requestTransferred'));
    } catch (error) { if (isCurrent(captured)) notify(readableError(error), 'error'); }
    finally { markBusy(entry.projectId, entry.key, false); }
  }
  async function runSession(key: string, operation: string, input: Record<string, unknown>, message?: AppMessage, { returnAfterNavigation = false, replay = false, outputLocale, validateResponse, onFailure, errorMessage = readableError, expectedSubjectReference, subjectRetry = false, expectedRetrySnapshot, pendingEntry, canRevealTasks = captureTaskWorkspaceIntent(readTaskRevealContext) || (() => false) }: RunOptions = {}): Promise<unknown> {
    if (clipConnectionBlocked.current) return null;
    const captured = context(), projectId = captured.projectId;
    if (operation === 'job.retry' && dataRef.current!.jobs?.length) subjectRetry = subjectRetry || isSubjectRetryPending({ projectId: projectId as string, key, operation, input } as never, dataRef.current!.jobs);
    const mutation = isMutationOperation(operation);
    const timeline = TIMELINE_MUTATION_OPERATIONS.includes(operation);
    const reference = (REFERENCE_MUTATION_OPERATIONS as readonly string[]).includes(operation);
    const requestBound = timeline || reference;
    const generationWithAspect = operation === 'generation.submit' && Object.hasOwn(input, 'aspectSource');
    if (!replay && mutation && shotTextRef.current?.blocksLegacy()) { notify(msg('shell.shotTextFirst'), 'warning'); return null; }
    if (isBusy(key, projectId) || (mutation && isBusy('canvas:mutation', projectId))) return null;
    markBusy(projectId, key, true);
    if (mutation) markBusy(projectId, 'canvas:mutation', true);
    const durable = mutation || requestBound || ['generation.submit', 'job.retry', 'export.create'].includes(operation);
    const timelineMutation = timeline && operation !== 'timeline.render';
    const invalidateHistory = () => {
      if (!timelineMutation || currentProject.current !== projectId) return;
      ++requestCounter.current;
      dataRef.current = { ...dataRef.current, timelineHistory: null };
      setData(current => current.project?.id === projectId ? { ...current, timelineHistory: null } : current);
    };
    let stored, dispatched = false;
    try {
      if (requestBound && input?.projectId !== projectId)
        throw Object.assign(localizedError(msg('shell.error.oldPanelRequest')), { code: 'MUTATION_PROJECT_MISMATCH' });
      if (durable) {
        const entry = pendingEntry && replay ? pendingEntry : { projectId, key, operation, input, createdAt: new Date().toISOString(),
          ...(!replay && outputLocale ? {outputLocale} : {}),
          ...((operation === 'generation.submit' && Object.hasOwn(input, 'subjectVersionId') || operation === 'job.retry' && subjectRetry) && expectedSubjectReference ? { expectedSubjectReference: structuredClone(expectedSubjectReference) } : {}),
          ...(operation === 'job.retry' && subjectRetry ? { subjectRetry: true, ...(expectedRetrySnapshot ? { expectedRetrySnapshot: structuredClone(expectedRetrySnapshot) } : {}) } : {}) };
        if (operation === 'job.retry' && replay && subjectRetry) {
          const original = readPending(projectId as string, key);
          if (!original || original.operation !== operation || original.subjectRetry !== true || original.input?.jobId !== input.jobId || original.input?.requestId !== input.requestId || Object.keys(original.input).length !== Object.keys(input).length || Object.keys(original.input).some(field => original.input[field] !== input[field]))
            throw Object.assign(localizedError(msg('shell.error.subjectRetryChanged')), { code: 'MUTATION_REPLAY_MISMATCH' });
        }
        if (operation === 'job.retry' && !replay && pendingForProject(projectId as string, { strict: true }).some(item => item.key === key && (subjectRetry || isSubjectRetryPending(item, dataRef.current!.jobs || []))))
          throw Object.assign(localizedError(msg('shell.error.subjectRetryPending')), { code: 'MUTATION_PENDING' });
        if (operation === 'generation.submit' && !replay) {
          const pending = pendingForProject(projectId as string, { strict: true }).find(item => item.key === key);
          if (pending && (Object.hasOwn(input, 'subjectVersionId') || Object.hasOwn(pending.input, 'subjectVersionId')))
            throw Object.assign(localizedError(msg('shell.error.subjectGenerationPending')), { code: 'MUTATION_PENDING' });
          if (pending && (generationWithAspect || Object.hasOwn(pending.input, 'aspectSource')))
            throw Object.assign(localizedError(msg('shell.error.generationRequestPending')), { code: 'MUTATION_PENDING' });
        }
        if (mutation && !replay) assertMutationOwner(entry as never, dataRef.current as never);
        // A new timeline or reference click must not silently replay an older
        // uncertain request. Only the task panel may recover its original input.
        if (requestBound && !replay && pendingForProject(projectId as string, { strict: true }).some(item => item.key === key))
          throw Object.assign(localizedError(msg(reference ? 'shell.error.referenceRequestPending' : 'shell.error.timelineRequestPending')), { code: 'MUTATION_PENDING' });
        if ((requestBound || generationWithAspect) && replay) stored = prepareRequestReplay(entry as PendingEntry);
        else stored = (mutation ? prepareMutation(entry as never, { replay }) : prepareSubmission(entry as PendingEntry)) as PendingEntry;
        if (operation === 'generation.submit' && !generationWithAspect && stored.operation === operation && Object.hasOwn(stored.input, 'aspectSource'))
          throw Object.assign(localizedError(msg('tasks.localError.replayUnavailable')), { code: 'MUTATION_REPLAY_MISMATCH' });
        if (requestBound && stored.operation !== operation)
          throw Object.assign(localizedError(msg('shell.error.operationMismatch')), { code: 'MUTATION_REPLAY_MISMATCH' });
        if (requestBound && stored.input.projectId !== projectId)
          throw Object.assign(localizedError(msg('shell.error.ownerMismatch')), { code: 'MUTATION_PROJECT_MISMATCH' });
        input = stored.input; operation = stored.operation;
        if (operation === 'job.retry' && (stored!.subjectRetry || stored!.expectedSubjectReference || stored!.expectedRetrySnapshot || dataRef.current!.jobs?.length)) subjectRetry = subjectRetry || isSubjectRetryPending(stored, dataRef.current!.jobs || []);
        if (currentProject.current === projectId) setPending(pendingForProject(projectId as string));
      }
      const retainedLocale = stored?.outputLocale;
      invalidateHistory();
      dispatched = true;
      const result = await rpc(operation, input, { projectId, ...(retainedLocale ? {outputLocale:retainedLocale} : {}) });
      invalidateHistory();
      if (mutation) validateMutationResponse(stored as never, result);
      if (timeline && !isTimelineMutationResponse(operation, input, result)) throw Object.assign(localizedError(msg('shell.error.timelineAcknowledgement')), { code: 'BACKEND_PROTOCOL_ERROR' });
      if (reference && !isReferenceMutationResponse(operation, input, result)) throw Object.assign(localizedError(msg('shell.error.referenceAcknowledgement')), { code: 'BACKEND_PROTOCOL_ERROR' });
      if (operation === 'generation.submit' && Object.hasOwn(input, 'subjectVersionId') && (!stored?.expectedSubjectReference || !isSubjectGenerationResponse(operation, input, result, { projectId: projectId as string, subjectReference: stored!.expectedSubjectReference })))
        throw Object.assign(localizedError(msg('shell.error.subjectAcknowledgement')), { code: 'BACKEND_PROTOCOL_ERROR' });
      if (generationWithAspect && (typeof projectId !== 'string' || !isGenerationAspectResponse(input, result, projectId)))
        throw Object.assign(localizedError(msg('shell.error.incomplete')), { code: 'BACKEND_PROTOCOL_ERROR' });
      if (operation === 'job.retry' && subjectRetry && (!stored!.expectedSubjectReference || !stored!.expectedRetrySnapshot || !isSubjectGenerationRetryResponse(input, result, { projectId: projectId as string, subjectReference: stored!.expectedSubjectReference, snapshot: stored!.expectedRetrySnapshot })))
        throw Object.assign(localizedError(msg('shell.error.retryAcknowledgement')), { code: 'BACKEND_PROTOCOL_ERROR' });
      validateResponse?.(result);
      if (replay && operation === 'asset.range.set' && currentProject.current === projectId) {
        const assetId = stored!.input.assetId;
        setSourceRangeRefresh(value => ({ ...value, [`${projectId}:${assetId}`]: (value[`${projectId}:${assetId}`] || 0) + 1 }));
      }
      if (durable) { clearPending(projectId as string, key, stored!); if (currentProject.current === projectId) setPending(pendingForProject(projectId as string)); }
      if (currentProject.current === projectId) await refresh(projectId);
      // A still-mounted inspector may finish a save after its preview changes.
      // Returning its acknowledged record is safe; navigation effects are not.
      if (!isCurrent(captured)) return !replay && returnAfterNavigation && currentProject.current === projectId ? result : null;
      if (message) notify(message as AppMessage); return mutation && replay ? null : result;
    } catch (e) {
      if (dispatched) invalidateHistory();
      const aspectRejected = operation === 'generation.submit' && typeof projectId === 'string' && Object.hasOwn(input, 'aspectSource') && isGenerationAspectNotApplied(e, input, projectId);
      const aspectError = generationWithAspect && ['PROJECT_ASPECT_CHANGED', 'PROJECT_ASPECT_UNSUPPORTED', 'GENERATION_ASPECT_UNSUPPORTED'].includes((e as {code?: string}).code ?? '');
      const rejected = aspectRejected || (aspectError || operation === 'generation.submit' && Object.hasOwn(input, 'subjectVersionId') || operation === 'job.retry' && (subjectRetry || stored?.subjectRetry === true) ? false : mutation ? mutationNotApplied(e, stored) : requestBound
        ? Boolean(stored && hasRequestNotAppliedProof(e, stored.input, { operation })) : (e as {definitive?: unknown}).definitive);
      onFailure?.(e, { dispatched, rejected: rejected as boolean });
      if (durable && stored && rejected) { clearPending(projectId as string, key, stored!); if (currentProject.current === projectId) setPending(pendingForProject(projectId as string)); }
      if (currentProject.current === projectId) {
        if ((e as {code?: string}).code === 'UNAUTHORIZED') setAuth(false);
        if (durable && stored && dispatched && !rejected) {
          notify(msg('shell.submissionUnknown'), 'error');
          if (operation !== 'generation.submit' && isCurrent(captured)) openTasks(canRevealTasks);
        }
        else if (isCurrent(captured)) {
          const aspectMessage = aspectRejected ? generationAspectError(e) : null;
          notify(aspectMessage ?? (operation === 'timeline.clip.replaceSource' ? clipReplacementErrorDescriptor(e) : errorMessage(e)), 'error');
        }
        if (operation !== 'generation.submit' && (e as {code?: string}).code === 'MUTATION_PENDING' && isCurrent(captured)) openTasks(canRevealTasks);
        if (dispatched || !requestBound) await refresh(projectId);
      }
      return null;
    } finally { markBusy(projectId, key, false); if (mutation) markBusy(projectId, 'canvas:mutation', false); if (replay && operation === 'asset.annotation.set' && currentProject.current === projectId) setAnnotationRefresh(value => ({ ...value, [projectId as string]: (value[projectId as string] || 0) + 1 })); if (replay && operation === 'asset.disposition.set' && currentProject.current === projectId) setDispositionRefresh(value => ({ ...value, [projectId as string]: (value[projectId as string] || 0) + 1 })); }
  }
  // Picking a shot, node or clip shows its properties. Tasks and Delivery give
  // way; Agent and Image keep following the selection.
  function leaveReferencePage() { setShowTasks(false); setShowDelivery(false); }
  async function inspect(id: string | null, nextTab = 'settings', versionId: string | null = null, { reveal = false }: {reveal?: boolean} = {}): Promise<boolean> {
    const captured = context(), panelChoice = panelIntent.current, timelineId = dataRef.current!.timeline?.id, timelineRevision = dataRef.current!.timeline?.revision;
    const tracked = supportsCanvasEditing(dataRef.current!.projectFormatVersion, dataRef.current!.canvasEditBase);
    const ticket = tracked ? beginCanvasSelection() : null;
    const canDiscard = (): boolean => Boolean((ticket === null || ticket === canvasSelectionIntent.current) &&
      isCurrent(captured) && panelChoice === panelIntent.current && timelineId === dataRef.current!.timeline?.id &&
      timelineRevision === dataRef.current!.timeline?.revision && [...dataRef.current!.shots, ...dataRef.current!.nodes].some(record => record.id === id));
    try {
      if ((id !== selectedId || workspaceMode !== 'canvas') && !await guardNavigation(msg('shell.confirm.viewCanvasSource'), false, canDiscard)) return false;
      if (!canDiscard()) return false;
      setPropertiesPage('inspector');
      navigationEpoch.current++;
      leaveReferencePage();
      if (tracked) {
        commitCanvasSelection();
        setCanvasGroup(null);
        setCanvasContextMenu(null);
      }
      updateView('canvas', { selectedId: id, inspectorTab: nextTab, highlightedVersionId: versionId, ...(tracked && {selectedEdgeId: null}) });
      updateView('activeMode', 'canvas');
      if (reveal) { setPanelOpen('inspector', true, 'canvas'); if (geometry.narrow) setMobilePanel('inspector'); }
      return true;
    } finally {
      if (ticket !== null) finishCanvasSelection(ticket);
    }
  }
  function checkGeneration(shot: AppShot, provider: ProviderRecord | undefined, model: string | undefined, inputMode: string, frozen = false, subjectReference?: AppSubjectReference | null): boolean {
    const modelName = model as string;
    if (!frozen && (!shotTextRef.current || shotTextRef.current!.blocksLegacy(shot.id))) { notify(msg('shell.generationCheckText'), 'warning'); return false; }
    if (referenceWorkBlocked()) return false;
    const issue = generationInputIssueDescriptor(shot, provider, modelName, dataRef.current!.assets, inputMode, { frozen, subjectReference, ...(!frozen && inputMode === 'subject' ? { savedShot: dataRef.current!.shots.find(item => item.id === shot.id), boundReference: Boolean(referenceForShot(dataRef.current!.edges as never[], shot.id)) } : {}) }) || providerAvailabilityDescriptor(provider);
    if (issue) { notify(issue, 'error'); return false; }
    if (dataRef.current!.jobs.some(j => j.shotId === shot.id && j.status === 'submission_unknown')) { notify(msg('shell.generationBillingUnknown'), 'error'); openTasks(); return false; }
    return true;
  }
  const submitGeneration = async ({ shot, providerId, model, scenario, inputMode, retryJobId, replacementJobId, subjectReference, expectedRetrySnapshot, connectionId, configurationRevision, modelEntryId, referenceRevisions, aspectSource, serverPlanned }: GenerationReviewArgs): Promise<unknown> => {
    const directory = replacementJobId ? providersRef.current : providers;
    let provider = generationProviderForModel(findGenerationProvider(directory, providerId, connectionId), model || '', modelEntryId);
    if (retryJobId && shot.executionBinding) { try { provider = videoBindingCapabilities(parseVideoBinding(shot.executionBinding)); } catch { notify(msg('shell.error.retrySnapshotChanged'), 'warning'); return; } }
    if (connectionId && !retryJobId && provider?.configurationRevision !== configurationRevision) { notify(msg('shell.generationInputsChanged'), 'warning'); return; }
    if (!serverPlanned && !checkGeneration(shot as AppShot, provider as ProviderRecord | undefined, model as string, inputMode as string, Boolean(retryJobId), subjectReference)) return;
    if (retryJobId && shot.subjectReference) {
      const retrySnapshot = expectedRetrySnapshot as {subjectReference?: SubjectReference} | null | undefined;
      if (!retrySnapshot || subjectVideoIdentity(retrySnapshot.subjectReference) !== subjectVideoIdentity(shot.subjectReference)) { notify(msg('shell.error.retrySnapshotChanged'), 'warning'); return; }
      return run(`retry:${retryJobId}`, 'job.retry', { jobId: retryJobId, requestId: requestId() }, msg('shell.retryCreated'), { subjectRetry: true, expectedSubjectReference: retrySnapshot.subjectReference, expectedRetrySnapshot });
    }
    if (retryJobId) return run(`retry:${retryJobId}`, 'job.retry', { jobId: retryJobId, requestId: requestId() }, msg('shell.retryCreated'));
    // Concurrent confirmations of the same paused job use one server receipt.
    const id = replacementJobId ? `regenerate:${replacementJobId}` : requestId();
    const result = await run(`generate:${shot.id}`, 'generation.submit', { ...(referenceRevisions?{referenceRevisions}:{}),shotId: shot.id, expectedRevision: shot.revision, requestId: id, providerId, ...(aspectSource ? { aspectSource } : {}), ...(connectionId ? { connectionId, configurationRevision, modelEntryId, parameters: shot.parameters } : {}), ...(model ? { model } : {}), ...(providerId === 'mock' ? { parameters: { scenario } } : {}), ...(shot.videoInput ? { videoInput: shot.videoInput } : {}), ...(subjectReference ? { subjectVersionId: subjectReference.subjectVersionId } : {}) }, undefined, subjectReference ? { expectedSubjectReference: subjectReference } : {});
    if (result) {
      const unconfirmed = (result as {status?: string}).status === 'submission_unknown';
      notify(unconfirmed ? msg('shell.generationUnconfirmed') : msg('shell.generationSubmitted'), unconfirmed ? 'warning' : 'success');
    }
  };
  function generate(shot: AppShot, options: GenerationOptionState = generationOptionsRef.current[shot.id] || {}, replacement?: { job: AppJob; stillCurrent: () => boolean }): void {
    const { provider, model, modelEntryId, scenario, inputMode } = generationSelection(providers, options, shot);
    const state = dataRef.current!;
    const frame = state.timelineFrameTransaction === true ? state.timeline : null;
    const aspect = frame ? prepareGenerationAspect(frame, shot, provider, model, options) : null;
    if (aspect?.issue) { notify(aspect.issue, 'error'); return; }
    const videoInput = generationVideoInput(shot, options, provider);
    const effectiveShot = aspect ? { ...aspect.shot, ...(videoInput ? { videoInput } : {}) }
      : provider?.connectionId ? { ...shot, parameters: generationParameters(shot, provider, options), ...(videoInput ? { videoInput } : {}) } : shot;
    const subjectReference = inputMode === 'subject' ? options.subjectReference : undefined;
    const currentOptions = generationOptionsRef.current[shot.id] || {};
    const currentSelection = generationSelection(providers, currentOptions, shot);
    if (inputMode === 'subject' && (shot.projectId !== currentProject.current || !dataRef.current!.shots.some(current => current.id === shot.id && current.revision === shot.revision) || currentSelection.inputMode !== 'subject' || generationProviderIdentity(currentSelection.provider) !== generationProviderIdentity(provider) || currentSelection.model !== model || currentSelection.scenario !== scenario || subjectVideoIdentity(currentOptions.subjectReference) !== subjectVideoIdentity(subjectReference))) return;
    if (!checkGeneration(effectiveShot, provider, model, inputMode, false, subjectReference)) return;
    const args = { shot: effectiveShot, providerId: provider!.id, ...(aspect?.source ? { aspectSource: aspect.source } : {}), ...(provider?.connectionId ? { connectionId: provider.connectionId, configurationRevision: provider.configurationRevision, modelEntryId, connectionName: provider.name, connectionEndpoint: (provider.videoConnection as { endpoint?: string } | undefined)?.endpoint } : {}), model, scenario, inputMode, ...(subjectReference ? { subjectReference: structuredClone(subjectReference) } : {}) };
    if (replacement) {
      if (replacement.stillCurrent() && currentProject.current === shot.projectId && dataRef.current!.jobs.some(item =>
        item.id === replacement.job.id && item.projectId === shot.projectId && item.shotId === shot.id && unsubmittedVideoConnection(item)) && replacementGenerationReady(effectiveShot, subjectReference)) {
        void reviewGeneration({ ...args, replacementJobId: replacement.job.id }, replacement.stillCurrent);
      }
    } else if (!provider!.mock) reviewGeneration(args); else submitGeneration(args);
  }
  function retryGeneration(job: AppJob, stillCurrent: () => boolean = () => true): void {
    if (!stillCurrent()) return;
    let provider = findGenerationProvider(providers, job.providerId || '');
    let retryConnection: Partial<GenerationReviewArgs> = {};
    if (job.snapshot?.executionBinding) {
      try { const binding = parseVideoBinding(job.snapshot.executionBinding); provider = videoBindingCapabilities(binding); retryConnection = { connectionId: binding.connectionId, configurationRevision: binding.configurationRevision, modelEntryId: binding.model.id, connectionName: typeof job.snapshot.executionConnectionName === 'string' ? job.snapshot.executionConnectionName : binding.connectionId, connectionEndpoint: binding.endpoint }; } catch { notify(msg('shell.error.retrySnapshotChanged'), 'warning'); return; }
    }
    const shot = { ...job.snapshot!, id: job.shotId } as unknown as AppShot;
    const inputMode = shot.videoInput ? ({ text: 'text', first_frame: 'image', first_last_frame: 'frames', reference_images: 'reference' } as const)[shot.videoInput.mode] : shot.subjectReference ? 'subject' : shot.referenceAssetIds?.length ? 'image' : 'text';
    if (!checkGeneration(shot, provider, job.model, inputMode, true)) return;
    const args = { shot, providerId: job.providerId, ...retryConnection, model: job.model, inputMode, retryJobId: job.id, ...(job.snapshot!.subjectReference ? { expectedRetrySnapshot: structuredClone(job.snapshot) } : {}) };
    if (!provider!.mock) reviewGeneration(args as unknown as GenerationReviewArgs, stillCurrent); else submitGeneration(args as unknown as GenerationReviewArgs);
  }
  async function reviewGeneration(args: GenerationReviewArgs, taskViewGuard?: () => boolean): Promise<void> {
    const frozen = Boolean(args.retryJobId);
    const referenceOptions = { frozen, subjectReference: args.subjectReference };
    const captured=context(),view=generationReviewScope.current,identity=generationReferenceIdentity(args.shot,dataRef.current!.assets,referenceOptions);
    try { await checkGenerationMediaReferences({...args.shot,projectId:args.shot.projectId??captured.projectId??undefined},dataRef.current!.assets,referenceOptions,input=>rpc('asset.media.status.list',input)); }
    catch(error){if(isCurrent(captured))notify(readableError(error),'error');return;}
    if(!isCurrent(captured)||generationReviewScope.current!==view||taskViewGuard&&!taskViewGuard()||identity!==generationReferenceIdentity(args.shot,dataRef.current!.assets,referenceOptions))return;
    const state = dataRef.current!;
    const directory = args.replacementJobId ? providersRef.current : providers;
    if (args.aspectSource && (state.timelineFrameTransaction !== true || !generationFrameMatches(args.aspectSource, state.timeline))) { notify(msg('shell.generationFrameChanged'), 'warning'); return; }
    const review = { ...structuredClone(args), ...(taskViewGuard ? { taskViewGuard } : {}), ...(args.subjectReference || args.shot.subjectReference ? { subjectProviderIdentity: (subjectVideoProfileIdentity as unknown as (provider: unknown, model: unknown) => unknown)(generationProviderForModel(findGenerationProvider(directory, args.providerId, args.connectionId), args.model || '', args.modelEntryId), args.model) } : {}), approvalContext: context(), approvalView: generationReviewScope.current,
      referenceIdentity: generationReferenceIdentity(args.shot, dataRef.current!.assets, referenceOptions),
      referenceRevisions:generationMediaReferences(args.shot,referenceOptions).map(reference=>{
        const asset=dataRef.current!.assets.find(asset=>asset.id===reference.assetId)!;
        return {assetId:asset.id,referenceRevision:asset.referenceRevision,sha256:asset.sha256};
      }),
      // Keep reviewed thumbnail labels/metadata stable while the modal is open.
      referenceAssets: structuredClone(dataRef.current!.assets.filter(asset => generationReferences(args.shot, referenceOptions).references.some(reference => reference.assetId === asset.id) || args.shot.videoInput?.audios?.some(audio => audio.assetId === asset.id))) };
    realConfirmRef.current = review; setRealConfirm(review);
  }
  function closeGenerationReview(): void { realConfirmRef.current = null; setRealConfirm(null); }
  async function confirmGeneration(args: GenerationReviewArgs): Promise<void> {
    if (realConfirmRef.current !== args) return;
    try {await checkGenerationMediaReferences({...args.shot,projectId:args.shot.projectId??currentProject.current??undefined},dataRef.current!.assets,{frozen:Boolean(args.retryJobId),subjectReference:args.subjectReference},input=>rpc('asset.media.status.list',input));}
    catch(error){notify(readableError(error),'error');return;}
    if(realConfirmRef.current!==args)return;
    closeGenerationReview();
    const issue = generationReviewIssue(args);
    if (issue !== null) { notify(issue, 'warning'); return; }
    if (args.replacementJobId) {
      const original = dataRef.current!.jobs.find(job => job.id === args.replacementJobId && job.projectId === args.shot.projectId && job.shotId === args.shot.id);
      if (!unsubmittedVideoConnection(original)) { notify(msg('shell.generationInputsChanged'), 'warning'); return; }
      if (!replacementGenerationReady(args.shot, args.subjectReference)) return;
      const cancelled = await run(`cancel:${args.replacementJobId}`, 'job.cancel', { jobId: args.replacementJobId }) as AppJob | null;
      if (!cancelled || cancelled.id !== args.replacementJobId || cancelled.projectId !== args.shot.projectId || cancelled.shotId !== args.shot.id || !cancelledBeforeSubmit(cancelled)) return;
      const refreshedIssue = generationReviewIssue(args);
      if (refreshedIssue !== null) { notify(refreshedIssue, 'warning'); return; }
      if (!replacementGenerationReady(args.shot, args.subjectReference)) return;
    }
    void submitGeneration(args);
  }
  function replacementGenerationReady(shot: AppShot, subjectReference?: AppSubjectReference | null): boolean {
    const {provider, model, inputMode} = generationSelection(providersRef.current, generationOptionsRef.current[shot.id], shot);
    if (!checkGeneration(shot, provider, model, inputMode, false, subjectReference)) return false;
    if (isBusy(`generate:${shot.id}`)) return false;
    try {
      if (!pendingForProject(shot.projectId, { strict: true }).some(entry => entry.key === `generate:${shot.id}`)) return true;
      notify(msg('tasks.center.videoRegenerationAlreadyPending'), 'warning'); openTasks(); return false;
    } catch (error) { notify(readableError(error), 'error'); return false; }
  }
  function generationReviewIssue(args: GenerationReviewArgs): AppMessage | null {
    const frozen = Boolean(args.retryJobId);
    const state = dataRef.current!;
    const currentShot = state.shots.find(shot => shot.id === args.shot.id);
    const options = generationOptionsRef.current[args.shot.id] || {};
    const directory = args.replacementJobId ? providersRef.current : providers;
    const selection = isSequenceTimelineFormat(state.projectFormatVersion)
      ? resolveBoardGenerationSelection(directory, options, currentShot || {}, {shotId: args.shot.id, jobs: state.jobs, versions: state.versions})
      : generationSelection(directory, options, currentShot || {});
    const currentJob = frozen ? state.jobs.find(job => job.id === args.retryJobId) : null;
    const frame = state.timelineFrameTransaction === true ? state.timeline : null;
    if (args.aspectSource && (!frame || !generationFrameMatches(args.aspectSource, frame))) return msg('shell.generationFrameChanged');
    const aspect = args.aspectSource && currentShot && frame ? prepareGenerationAspect(frame, currentShot, selection.provider, selection.model, options) : null;
    const sameAspect = !args.aspectSource || Boolean(aspect && !aspect.issue && JSON.stringify(aspect.source) === JSON.stringify(args.aspectSource));
    const stale = Boolean(args.taskViewGuard && !args.taskViewGuard()) || !isCurrent(args.approvalContext as CapturedContext) || args.approvalView !== generationReviewScope.current || !currentShot ||
      (!frozen && (!sameAspect || currentShot.revision !== args.shot.revision || generationProviderIdentity(selection.provider) !== (args.connectionId || args.providerId) || selection.provider?.configurationRevision !== args.configurationRevision || selection.modelEntryId !== args.modelEntryId || selection.model !== args.model || selection.inputMode !== args.inputMode || args.shot.videoInput && JSON.stringify(generationVideoInput(currentShot, options, selection.provider)) !== JSON.stringify(args.shot.videoInput) || args.connectionId && JSON.stringify(aspect ? aspect.shot.parameters : generationParameters(currentShot, selection.provider, options)) !== JSON.stringify(args.shot.parameters) || (args.subjectReference || selection.inputMode === 'subject') && subjectVideoIdentity(selection.inputMode === 'subject' ? options.subjectReference : null) !== subjectVideoIdentity(args.subjectReference))) ||
      (frozen && (!currentJob || JSON.stringify(currentJob.snapshot) !== JSON.stringify(Object.fromEntries(Object.entries(args.shot).filter(([key]) => key !== 'id'))))) ||
      (args.subjectProviderIdentity && (subjectVideoProfileIdentity as unknown as (provider: unknown, model: unknown) => unknown)(generationProviderForModel(findGenerationProvider(directory, args.providerId, args.connectionId), args.model || '', args.modelEntryId), args.model) !== args.subjectProviderIdentity) ||
      generationReferenceIdentity(args.shot, dataRef.current!.assets, { frozen, subjectReference: args.subjectReference }) !== args.referenceIdentity;
    return stale ? aspect?.issue ?? msg('shell.generationInputsChanged') : null;
  }
  async function createProject(name: string, description: string, timelinePresetId?: string): Promise<boolean> {
    if (nativeWindow) { void nativeProjectEntry?.show('new'); return false; }
    if (projectCreateFlight.current) return false;
    if (nativeWindow && !editorInputs.current!.canCreateProject()) { notify(msg('projects.previousCreateKeep'), 'warning'); return false; }
    const flight: Record<string, unknown> = {}; projectCreateFlight.current = flight;
    let nativeCreate: unknown = null;
    const captured = context(), lifetime = importSession.current.selection;
    const alive = () => importSession.current.active && importSession.current.selection === lifetime;
    const current = () => alive() && isCurrent(captured);
    markBusy(captured.projectId, 'project-create-flow', true);
    try {
      const settingsTicket = await prepareSettingsDeparture();
      const settingsCurrent = (): boolean => Boolean(current() && settingsTicket && settingsNavigation.current!.canLeave(settingsTicket as Parameters<NonNullable<typeof settingsNavigation.current>['canLeave']>[0]));
      if (!settingsCurrent() || !await guardProjectNavigation(msg('shell.confirm.createProject'), false, settingsCurrent) || !settingsCurrent()) return false;
      try {
        const directory = await readProjectEntryIdentity(projectEntryIdentityRef.current!);
        if ((directory.newProjectFormatVersion ?? 3) >= 4) { description = ''; timelinePresetId = 'portrait_1080'; }
      }
      catch (error) {
        if (current()) {
          const kind = projectOpenFailureKind(error);
          if (kind === 'auth') setAuth(false);
          else if (kind === 'identity') setAuth('error');
          setProjectListStatus({busy: false, error: readableError(error)});
        }
        return false;
      }
      if (!settingsCurrent()) return false;
      if (nativeWindow) { nativeCreate = editorInputs.current!.beginProjectCreate(captured.projectId); if (!nativeCreate) return false; }
      const nativeOptions: RunOptions | undefined = nativeCreate ? ({
        validateResponse: (result: unknown) => editorInputs.current!.validateProjectCreate(nativeCreate as object, result as object, name, description),
        onFailure: (_error: unknown, outcome: {dispatched: boolean; rejected: boolean}) => editorInputs.current!.failProjectCreate(nativeCreate as object, outcome),
      } satisfies RunOptions) : undefined;
      const created = await run('project-create', 'project.create', { name, description, ...(timelinePresetId === undefined ? {} : { timelinePresetId }) }, undefined, nativeOptions);
      if (!created || !current()) return false;
      try {
        const directory = await readProjectEntryIdentity(projectEntryIdentityRef.current!); if (!current()) return false;
        setProjects(projectDirectoryProjects(directory)); setShowCreate(false);
        const accepted = await selectProject((created as {id: string}).id);
        if (accepted && alive() && currentProject.current === (created as {id: string}).id) notify(msg('projects.createdImportHint'));
        return accepted;
      } catch (error) {
        if (current()) {
          if (projectOpenFailureKind(error) === 'auth') setAuth(false);
          setProjectListStatus({ busy: false, error: msg('projects.maybeCreated') }); notify(readableError(error), 'error');
        }
        return false;
      }
    } finally {
      if (nativeCreate) editorInputs.current!.finishProjectCreate(nativeCreate);
      if (projectCreateFlight.current === flight) projectCreateFlight.current = null;
      if (alive()) markBusy(captured.projectId, 'project-create-flow', false);
    }
  }
  async function addShot(): Promise<void> {
    const owner = data.project?.id;
    if (!owner) return setShowCreate(true);
    if (!await guardNavigation(msg('shell.confirm.createShot'))) return;
    const state = dataRef.current, count = state.shots.length;
    if (owner !== currentProject.current || state.project?.id !== owner) return;
    const aspectRatio = (state.timelineFrameTransaction === true ? timelineOutputRatio(state.timeline) : null) ?? '9:16';
    const position = chooseCanvasPosition([...state.shots, ...state.nodes] as never[], { x: 350 + (count % 3) * 330, y: Math.floor(count / 3) * 430 + 80 });
    const shot = await run('shot-create', 'shot.create', { projectId: owner, title: t('projects.default.shot', { number: String(count + 1).padStart(2, '0') }), prompt: '', duration: 2, aspectRatio, referenceAssetIds: [], position });
    if (shot && await inspect((shot as {id: string}).id)) revealCanvas((shot as {id: string}).id);
  }
  async function addStructure(): Promise<void> {
    const owner = data.project?.id;
    if (!owner || owner !== currentProject.current || dataRef.current!.project?.id !== owner || dataRef.current!.shots.length || dataRef.current!.nodes.length || isBusy('structure')) return;
    if (!await guardNavigation(msg('shell.confirm.createStructure'))) return;
    if (owner !== currentProject.current || dataRef.current!.project?.id !== owner || dataRef.current!.shots.length || dataRef.current!.nodes.length || isBusy('structure')) return;
    const captured = context(), state = dataRef.current, projectId = state.project!.id;
    markBusy(projectId, 'structure', true);
    const base = state.shots.length, firstImage = state.assets.find(a => a.mimeType.startsWith('image/'));
    const aspectRatio = (state.timelineFrameTransaction === true ? timelineOutputRatio(state.timeline) : null) ?? '9:16';
    let done = 0;
    if (isSequenceTimelineFormat(state.projectFormatVersion)) {
      try {
        const titles = [t('projects.default.establish'), t('projects.default.develop'), t('projects.default.resolve')];
        const ids = titles.map(() => globalThis.crypto.randomUUID());
        const outcome = await format5BoardSession().runMany(ids.map((nodeId, i) => ({side: 'board' as const,
          operation: {kind: 'board.shot.append' as const, nodeId,
            name: `${String(base + i + 1).padStart(2, '0')} · ${titles[i]}`,
            position: {x: 100 + i * 340, y: 130}}})));
        if (!outcome.ok) {if (isCurrent(captured) && !isSequenceEditNoop(outcome)) notify(outcome.code, 'error'); return;}
        const next = await refresh(projectId) as AppData | null;
        if (isCurrent(captured) && next) {
          await inspect(ids[0]!);
          await format5RefreshHistory();
          await format5LoadBoard();
          revealCanvas();
          notify(msg('projects.structureReady'));
        }
      } finally { markBusy(projectId, 'structure', false); }
      return;
    }
    try {
      for (const [i, title] of [t('projects.default.establish'), t('projects.default.develop'), t('projects.default.resolve')].entries()) {
        if (!isCurrent(captured)) return;
        const created = await run('shot-create', 'shot.create', { projectId, title: `${String(base + i + 1).padStart(2, '0')} · ${title}`, prompt: '', referenceAssetIds: firstImage ? [firstImage.id] : [], duration: 2, aspectRatio, position: { x: 100 + i * 340, y: 130 } });
        if (!created) { if (isCurrent(captured)) notify(msg('projects.structureStopped', { count: done }), 'warning'); return; }
        done++;
      }
      const next = await refresh(projectId) as AppData | null;
      if (isCurrent(captured) && next) { const first = next.shots.find(shot => shot.orderIndex === base); if (first && await inspect(first.id)) revealCanvas(); notify(msg('projects.structureReady')); }
    } catch (e) { if (isCurrent(captured)) notify(readableError(e), 'error'); await refresh(projectId); } finally { markBusy(projectId, 'structure', false); }
  }
  async function addNode(type: string, asset?: AppAsset, dropPosition?: {x: number; y: number}): Promise<void> {
    if (!data.project) return setShowCreate(true);
    if (!await guardNavigation(msg('shell.confirm.addCanvas'))) return;
    const state = dataRef.current;
    if (type !== 'text' && !asset) { asset = state.assets.find(a => a.mimeType.startsWith(`${type}/`)); if (!asset) { notify(msg(type === 'image' ? 'assets.importImageFirst' : type === 'audio' ? 'assets.importAudioFirst' : 'assets.importVideoFirst'), 'warning'); fileInput.current?.click(); return; } }
    const saved = viewRef.current!.canvas.viewport;
    const location = dropPosition || (workspaceMode === 'canvas' ? flow.screenToFlowPosition({ x: window.innerWidth * .43, y: window.innerHeight * .35 }) : { x: saved ? (300 - saved.x) / saved.zoom : 100, y: saved ? (200 - saved.y) / saved.zoom : 100 });
    const position = chooseCanvasPosition([...state.shots, ...state.nodes] as never[], location);
    const node = await run('node-create', 'node.create', { projectId: state.project!.id, type, label: type === 'text' ? t('projects.default.note') : asset!.name, ...(type === 'text' ? { text: '' } : { assetId: asset!.id }), position });
    if (node && await inspect((node as {id: string}).id)) revealCanvas((node as {id: string}).id);
  }
  // Previs nodes have their own exact-replay create: one stable requestId,
  // resent only after an uncertain answer, then the canvas is read again.
  async function addPrevis(): Promise<void> {
    if (!data.project) return setShowCreate(true);

    if (!await guardNavigation(msg('shell.confirm.addCanvas'))) return;
    const captured = context(), projectId = captured.projectId as string, state = dataRef.current;
    if (!projectId || isBusy('previs-create', projectId)) return;
    markBusy(projectId, 'previs-create', true);
    // Navigation below is part of this create, not another pending operation.
    // Release our own marker before selecting the new card; the finally block
    // still clears it on every early return and failure path.
    let createReleased = false;
    const releaseCreate = () => { if (createReleased) return; createReleased = true; markBusy(projectId, 'previs-create', false); };
    try {
      const saved = viewRef.current!.canvas.viewport;
      // The format-5 board owns its viewport; place the new card by the live
      // board positions and let the same allocation step avoid overlap.
      const boardPositions = Object.values(format5BoardProjection?.positions ?? {});
      const location = isSequenceTimelineFormat(state.projectFormatVersion)
        ? (boardPositions.length ? { x: boardPositions.reduce((sum, point) => sum + point.x, 0) / boardPositions.length,
          y: Math.max(...boardPositions.map(point => point.y)) + 320 } : { x: 100, y: 100 })
        : workspaceMode === 'canvas' ? flow.screenToFlowPosition({ x: window.innerWidth * .43, y: window.innerHeight * .35 }) : { x: saved ? (300 - saved.x) / saved.zoom : 100, y: saved ? (200 - saved.y) / saved.zoom : 100 };
      // Format 5 writes the node through the unified sequence entry; formats 3/4
      // keep the legacy RPC unchanged (the adapter is a pass-through there).
      const previsRpc = createPrevisEditorRpc({ rpc: (operation, input) => rpc(operation, input),
        format5: isSequenceTimelineFormat(state.projectFormatVersion), projectId: () => projectId, requestId });
      const outcome = await createPrevisNode({ projectId, label: t('previs.node.defaultLabel'), position: chooseCanvasPosition([...state.shots, ...state.nodes] as never[], location) }, { rpc: previsRpc, requestId });
      if (currentProject.current === projectId) await refresh(projectId);
      if (!isCurrent(captured)) return;
      if (outcome.status === 'created') {
        releaseCreate();
        if (await inspect(outcome.node.id)) {
          if (isSequenceTimelineFormat(state.projectFormatVersion)) setFormat5RevealNodeId(outcome.node.id);
          else revealCanvas(outcome.node.id);
        }
      }
      else if (outcome.status === 'unknown') notify(msg('previs.create.unknown'), 'warning');
      else notify(msg(outcome.code === 'PREVIS_CAPACITY' ? 'previs.create.limit' : 'previs.create.failed'), 'error');
    } finally { releaseCreate(); }
  }
  function openPrevis(nodeId: string): void {
    const record = dataRef.current!.nodes.find(node => node.id === nodeId), projectId = dataRef.current!.project?.id;
    if (!projectId || !isPrevisNodeRecord(record) || record.projectId !== projectId) return;
    markPanelIntent();
    const active = document.activeElement;
    previsOpener.current = active instanceof HTMLElement && active !== document.body ? active : null;
    setPrevisOpen({ projectId, nodeId });
  }
  // The opener is enabled again in the commit that removes the editor; focus it after that.
  function closePrevis(projectId: string): void {
    const opener = previsOpener.current;
    previsOpener.current = null;
    setPrevisOpen(null);
    setPrevisGeneration(value => value + 1);
    if (currentProject.current === projectId) void refresh(projectId);
    requestAnimationFrame(() => { if (opener?.isConnected && !opener.matches(':disabled') && !opener.closest('[inert], [hidden]')) opener.focus({ preventScroll: true }); });
  }
  // An exported keyframe picture belongs to its exact saved scene and request.
  // Reconcile a lost acknowledgement through that publication's own lookup.
  async function importPrevisImage(request: PrevisImportRequest): Promise<PrevisImportOutcome> {
    const captured = context(), projectId = captured.projectId as string | null;
    if (!projectId || request.projectId !== projectId) return { status: 'failed', code: 'PREVIS_PROJECT_CHANGED' };
    let nativeImport: object | null = null, outcome: PrevisImportOutcome;
    try {
      if (nativeWindow) nativeImport = editorInputs.current!.beginImport(projectId);
      outcome = await publishPrevisOutput(request, (operation, input) => rpc(operation, input));
    } catch (error) {
      const failure = error as { definitive?: boolean; status?: number; code?: string };
      if (failure.definitive === true && (failure.status ?? 0) >= 400 && (failure.status ?? 0) < 500) outcome = { status: 'failed', code: typeof failure.code === 'string' ? failure.code : 'IMPORT_REJECTED' };
      else outcome = { status: 'unknown' };
    }
    editorInputs.current!.finishImport(nativeImport, outcome.status === 'unknown');
    if (outcome.status === 'imported' && currentProject.current === projectId) await refresh(projectId);
    return outcome;
  }
  // A keyframe picture becomes a shot's first frame (its hand-picked
  // reference) or last frame through an ordinary shot.update, and a plain link
  // from the previs node is added when nothing links them yet.
  async function setPrevisFrame(request: PrevisFrameRequest): Promise<PrevisFrameOutcome> {
    const state = dataRef.current!, projectId = state.project?.id, captured = context(), {image} = request;
    const shot = state.shots.find(item => item.id === request.shotId && item.projectId === projectId);
    const node = state.nodes.find(item => item.id === image.nodeId && item.projectId === projectId && item.type === 'previs');
    const ratio = publishedPrevisFrameRatio(image, state.assets.find(item => item.id === image.assetId));
    if (!projectId || captured.projectId !== projectId || image.projectId !== projectId || !shot || !node || !ratio) return { status: 'refused', reason: 'missing' };
    const issue = previsFrameIssue({ shot, role: request.role, ratio, edges: state.edges, assetId: image.assetId });
    if (issue) return { status: 'refused', reason: issue };
    const hold = previsFrameHold(projectId);
    if (hold) return { status: 'refused', reason: hold };
    const previous = request.role === 'first' ? [...(shot.referenceAssetIds ?? [])] : (typeof shot.lastFrameAssetId === 'string' ? shot.lastFrameAssetId : null);
    const patch = request.role === 'first' ? { referenceAssetIds: [image.assetId] } : { lastFrameAssetId: image.assetId };
    const result = await run(`save:${shot.id}`, 'shot.update', { shotId: shot.id, expectedRevision: shot.revision, patch }, undefined, { returnAfterNavigation: true });
    if (!result) return { status: 'failed' };
    let edgeId: string | null = null;
    if (isCurrent(captured) && !dataRef.current!.edges.some(edge => edge.source === node.id && edge.target === shot.id)) {
      const edge = await run(`edge:${node.id}:${shot.id}`, 'edge.create', { projectId, source: node.id, target: shot.id }, undefined, { returnAfterNavigation: true });
      edgeId = typeof (edge as { id?: unknown } | null)?.id === 'string' ? (edge as { id: string }).id : null;
    }
    return { status: 'applied', undo: { projectId, nodeId: node.id, shotId: shot.id, role: request.role, assetId: image.assetId, previous, edgeId } };
  }
  // Like other shot edits, frames from the previs wait for unsaved shot text and edits awaiting confirmation.
  function previsFrameHold(projectId: string): 'text' | 'pending' | null {
    if (shotTextRef.current?.blocksLegacy() || inspectorDirty) return 'text';
    if ((tasksRef.current!.blocked as unknown as (projectId: string | null, lane?: string) => boolean)(projectId, 'reference:mutation') ||
      pendingForProject(projectId, { strict: true as never }).some(entry => isMutationOperation(entry.operation))) return 'pending';
    return null;
  }
  // Undo puts the shot's frame back only while it is still the picture that was
  // set. `scene` is the open editor's, which knows every image it exported.
  async function undoPrevisFrame(undo: PrevisFrameUndo, scene: PrevisScene): Promise<PrevisUndoOutcome> {
    const state = dataRef.current!, shot = state.shots.find(item => item.id === undo.shotId && item.projectId === undo.projectId);
    if (state.project?.id !== undo.projectId) return { status: 'failed' };
    if (!shot) return { status: 'refused', reason: 'missing' };
    const current = undo.role === 'first' ? shot.referenceAssetIds?.[0] ?? null : (typeof shot.lastFrameAssetId === 'string' ? shot.lastFrameAssetId : null);
    if (!current || current.toLowerCase() !== undo.assetId.toLowerCase()) return { status: 'refused', reason: 'changed' };
    const hold = previsFrameHold(undo.projectId);
    if (hold) return { status: 'refused', reason: hold };
    const patch = undo.role === 'first' ? { referenceAssetIds: Array.isArray(undo.previous) ? [...undo.previous] : [] } : { lastFrameAssetId: typeof undo.previous === 'string' ? undo.previous : null };
    const result = await run(`save:${shot.id}`, 'shot.update', { shotId: shot.id, expectedRevision: shot.revision, patch }, undefined, { returnAfterNavigation: true }) as AppShot | null;
    if (!result) return { status: 'failed' };
    // The link this action added goes too, unless the shot's other frame still comes from the previs.
    const other = undo.role === 'first' ? (typeof result.lastFrameAssetId === 'string' ? result.lastFrameAssetId : null) : result.referenceAssetIds?.[0] ?? null;
    if (undo.edgeId && previsKeyframeOfAsset(scene, other) < 0 && dataRef.current!.edges.some(edge => edge.id === undo.edgeId)) await run(`delete-edge:${undo.edgeId}`, 'edge.delete', { edgeId: undo.edgeId });
    return { status: 'undone' };
  }
  async function importFiles(files?: FileList | File[]): Promise<void> {
    if (!importSession.current.active || (!files?.length && !window.__mioonAssetImport)) return;
    const selection = ++importSession.current.selection;
    ++requestCounter.current; // Invalidate an older batch's pending refresh.
    if (!data.project) return setShowCreate(true);
    const projectId = data.project.id;
    if (projectId !== currentProject.current || dataRef.current!.project?.id !== projectId) return;
    const nativeBridge=nativeWindow?window.__mioonAssetImport:undefined;
    let nativeSelections:NativeAssetSelection[]|undefined;
    if(nativeBridge){
      try {nativeSelections=files?.length?await nativeBridge.files(Array.from(files)):await nativeBridge.choose();}
      catch(error){notify(readableError(error),'error');return;}
      if(!nativeSelections.length||projectId!==currentProject.current||selection!==importSession.current.selection)return;
    }
    const batch = nativeSelections??Array.from(files??[]), inputElement = fileInput.current;
    if (isBusy('import')) {
      notify(importBusyFeedback(batch), 'warning');
      if (inputElement === fileInput.current && inputElement) inputElement.value = '';
      return;
    }
    const captured = context();
    const ownsSelection = () => importSession.current.active && selection === importSession.current.selection && isCurrent(captured);
    markBusy(projectId, 'import', true);
    const firstVisual = dataRef.current.projectFormatVersion === 4 && !dataRef.current.assets.some(isAspectFrameVisual);
    let importedVisual = false;
    const considerFirstVisual = (asset: unknown): void => {
      if (!firstVisual || importedVisual || !ownsSelection() || !isAspectFrameVisual(asset as AppAsset)) return;
      importedVisual = true;
      queueAspectFrameSuggestion((asset as AppAsset).id);
    };
    let done = 0, dispatched = false, nativeImport = null;
    try {
      for (const file of batch) {
        if (!ownsSelection()) return;
        dispatched = false;
        if(nativeBridge && 'token' in file){
          if(nativeWindow)nativeImport=editorInputs.current!.beginImport(projectId);
          const key=requestId();dispatched=true;
          const asset=await nativeBridge.import(file.token,key);
          if(!importAcknowledged(asset,{projectId,name:file.name}))throw localizedError(msg('shell.error.importAcknowledgement'));
          considerFirstVisual(asset);
          editorInputs.current!.finishImport(nativeImport,false);nativeImport=null;done++;continue;
        }
        if(!('type' in file))throw localizedError(msg('shell.error.fileAccess'));
        if (!['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/webm', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/x-m4a'].includes(file.type)) throw localizedError(msg('assets.unsupportedImport'));
        if (file.size > 30 * 1024 * 1024) throw localizedError(msg('assets.importTooLarge'));
        const base64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const result = reader.result;
            if (typeof result !== 'string' || !result.includes(',')) return reject(localizedError(msg('shell.error.fileContent')));
            resolve(result.slice(result.indexOf(',') + 1));
          };
          reader.onerror = () => reject(localizedError(msg('shell.error.fileAccess')));
          reader.onabort = () => reject(localizedError(msg('shell.error.fileAborted')));
          reader.readAsDataURL(file as File);
        });
        if (!ownsSelection()) return;
        const input = { projectId, name: file.name, mimeType: ({ 'audio/x-wav': 'audio/wav', 'audio/x-m4a': 'audio/mp4' }[file.type] || file.type), dataBase64: base64 };
        dispatched = true;
        if (nativeWindow) nativeImport = editorInputs.current!.beginImport(projectId);
        const asset = await rpc('asset.import', input);
        if (!importAcknowledged(asset, input)) throw localizedError(msg('shell.error.importAcknowledgement'));
        considerFirstVisual(asset);
        editorInputs.current!.finishImport(nativeImport, false); nativeImport = null;
        done++;
      }
      if (ownsSelection()) notify(importFeedback(batch, done));
    } catch (error) {
      const failure = error as {definitive?: boolean; status?: number};
      const kind = !dispatched ? 'local' : failure.definitive === true && (failure.status as number) >= 400 && (failure.status as number) < 500 ? 'rejected' : 'unknown';
      editorInputs.current!.finishImport(nativeImport, kind === 'unknown'); nativeImport = null;
      if (ownsSelection()) notify(importFeedback(batch, done, { kind, reason: kind === 'unknown' ? '' : readableError(error) as string } as never), 'error');
    } finally {
      try { if (ownsSelection()) await refresh(projectId); }
      finally {
        if (importSession.current.active) markBusy(projectId, 'import', false);
        else busyRef.current.delete(`${projectId}:import`);
        if (ownsSelection() && inputElement === fileInput.current && inputElement) inputElement.value = '';
      }
    }
  }
  function shotTextContext(): Record<string, unknown> {
    const projectId = currentProject.current;
    let legacyPending = true;
    try { legacyPending = pendingForProject(projectId as string, {  }).some(entry => isMutationOperation(entry.operation) || (REFERENCE_MUTATION_OPERATIONS as readonly string[]).includes(entry.operation)); }
    catch { /* Unreadable legacy identity cannot authorize another save. */ }
    return {
      scope: `${projectId}:${projectEpoch.current}:${inspectorEpoch}`,

      connected: workbenchReady && online && auth === true && !loading,
      busy: legacyPending || isBusy('canvas:mutation') || isBusy('reference:mutation') || (tasksRef.current!.blocked as unknown as (projectId: string | null, lane?: string) => boolean)(projectId, 'reference:mutation'),
      executionEpoch: `${navigationEpoch.current}:${panelIntent.current}`,
    };
  }
  async function saveShot(shotId: string, expectedRevision: number, patch: Record<string, unknown>): Promise<unknown> {
    if (referenceWorkBlocked()) return null;
    return run(`save:${shotId}`, 'shot.update', { shotId, expectedRevision, patch }, msg('projects.shotSaved'), { returnAfterNavigation: true });
  }
  async function saveNode(nodeId: string, expectedRevision: number, patch: Record<string, unknown>): Promise<unknown> {
    return run(`save:${nodeId}`, 'node.update', { nodeId, expectedRevision, patch }, msg('projects.nodeSaved'), { returnAfterNavigation: true });
  }
  async function savePosition(_: React.MouseEvent, node: FlowNode): Promise<void> {
    const snapshot = dataRef.current;
    const record = snapshot.shots.find(s => s.id === node.id) || snapshot.nodes.find(n => n.id === node.id);
    if (record) await run(`position:${node.id}`, snapshot.shots.some(s => s.id === node.id) ? 'shot.update' : 'node.update', { [snapshot.shots.some(s => s.id === node.id) ? 'shotId' : 'nodeId']: record.id, expectedRevision: record.revision, patch: { position: node.position } });
    dragging.current = false;
  }
  function referenceWorkBlocked(): boolean {
    if (shotTextRef.current?.blocksLegacy()) { notify(msg('shell.shotTextPending'), 'warning'); return true; }
    if ((tasksRef.current!.blocked as unknown as (projectId: string | null, lane?: string) => boolean)(currentProject.current, 'reference:mutation')) { notify(msg('shell.referenceRecoveryPending'), 'warning'); openTasks(); return true; }
    if (pendingForProject(currentProject.current as string, {  }).some(entry => isMutationOperation(entry.operation))) { notify(msg('shell.projectEditPending'), 'warning'); openTasks(); return true; }
    if (isBusy('reference:mutation')) { notify(msg('shell.referenceSyncing'), 'warning'); return true; }
    if (hasPendingReference(pendingForProject(currentProject.current as string, {  }) as never[])) { notify(msg('shell.referencePending'), 'warning'); openTasks(); return true; }
    return false;
  }
  async function attachReference(sourceNodeId: string, targetShotId: string): Promise<unknown> {
    if (referenceWorkBlocked()) return null;
    if (inspectorDirty) { notify(msg('shell.referenceSaveBeforeConnect'), 'warning'); return null; }
    const state = dataRef.current;
    const source = state.nodes.find(node => node.id === sourceNodeId);
    const shot = state.shots.find(item => item.id === targetShotId);
    const issue = referenceAttachIssueDescriptor({ source, shot, assets: state.assets as never[], edges: state.edges as never[], projectId: state.project?.id });
    if (issue) { notify(issue, 'warning'); return null; }
    return run('reference:mutation', 'reference.attach', { projectId: state.project!.id, sourceNodeId, targetShotId, expectedSourceRevision: source!.revision, expectedShotRevision: shot!.revision, requestId: requestId(), role: 'first_frame' }, msg('shell.referenceConnected'));
  }
  async function detachReference(edgeId: string): Promise<unknown> {
    if (referenceWorkBlocked()) return null;
    if (inspectorDirty) { notify(msg('shell.referenceSaveBeforeDisconnect'), 'warning'); return null; }
    const state = dataRef.current;
    const edge = state.edges.find(item => item.id === edgeId && isReferenceEdge(item));
    const shot = state.shots.find(item => item.id === edge?.target);
    if (!edge || !shot) { await refresh(); return null; }
    if (!await confirm(msg('shell.confirm.disconnectReference', { name: shot.title }))) return null;
    if (currentProject.current !== state.project!.id || referenceWorkBlocked()) return null;
    return run('reference:mutation', 'reference.detach', { projectId: state.project!.id, edgeId, expectedShotRevision: shot!.revision, requestId: requestId() }, msg('shell.referenceDisconnected'));
  }
  async function connect(connection: {source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null}): Promise<unknown> {
    if (connection.source === connection.target) return notify(msg('shell.differentNodes'), 'warning');
    if (connection.sourceHandle === REFERENCE_SOURCE_HANDLE || connection.targetHandle === REFERENCE_TARGET_HANDLE) {
      if (connection.sourceHandle !== REFERENCE_SOURCE_HANDLE || connection.targetHandle !== REFERENCE_TARGET_HANDLE) return notify(msg('shell.referencePortHint'), 'warning');
      return attachReference(connection.source, connection.target);
    }
    await run(`edge:${connection.source}:${connection.target}`, 'edge.create', { projectId: dataRef.current!.project!.id, source: connection.source, target: connection.target }, msg('shell.visualLinkAdded'));
  }
  function beforeDeleteEdges({ edges: removed }: {nodes: FlowNode[]; edges: FlowEdge[]}): Promise<{nodes: FlowNode[]; edges: FlowEdge[]}> {
    const selected = removed.filter(edge => edge.id === selectedEdgeId);
    if (selected.some(edge => isReferenceEdge(dataRef.current!.edges.find(item => item.id === edge.id)))) notify(msg('shell.referenceDisconnectHint'), 'warning');
    return Promise.resolve({ nodes: [], edges: selected.filter(edge => !isReferenceEdge(dataRef.current!.edges.find(item => item.id === edge.id))) });
  }
  async function selectVersion(shot: AppShot, versionId: string): Promise<unknown> { return run(`version:${shot.id}`, 'version.select', { shotId: shot.id, versionId, expectedRevision: shot.revision }, msg('projects.versionUpdated')); }
  async function reorder(id: string, targetIndex: number): Promise<void> {
    const ordered = [...dataRef.current!.shots].sort((a, b) => a.orderIndex - b.orderIndex); const from = ordered.findIndex(s => s.id === id);
    if (from < 0 || targetIndex < 0 || targetIndex >= ordered.length || from === targetIndex) return;
    ordered.splice(targetIndex, 0, ordered.splice(from, 1)[0]);
    await run('reorder', 'shot.reorder', { projectId: data.project!.id, expectedRevision: dataRef.current!.project!.revision, shotIds: ordered.map(s => s.id) }, msg('projects.storyboardReordered'));
  }
  function readTaskRevealContext(): TaskRevealContext {
    return { active: importSession.current.active && projectSessionReady() && viewReady.current && taskWorkspaceState.current?.connected === true,
      projectId: currentProject.current || '', projectEpoch: projectEpoch.current, navigationEpoch: navigationEpoch.current,
      panelIntent: panelIntent.current, workspaceScope: editorSession.current as string };
  }
  function readTaskViewContext(): TaskViewContext {
    const current = readTaskRevealContext();
    return { ...current, active: current.active && taskWorkspaceState.current?.visible === true };
  }
  function captureTaskView(): unknown { return captureTaskWorkspaceIntent(readTaskViewContext); }
  function openTasks(canReveal: () => boolean = () => true, selectedId?: string): boolean {
    if (clipDraftRef.current?.hasPendingComposition() || !canReveal() || !currentProject.current || !viewReady.current) return false;
    markPanelIntent(); setSelectedTaskId(selectedId); setShowDelivery(false); setShowImage(false); setShowTasks(true);
    // Opening the task center is one of the two bounded automatic re-read
    // triggers; it runs with the same project epoch guard and never blocks.
    void autoReread(currentProject.current);
    return true;
  }
  async function openAgentRequests(selectedId?: string): Promise<boolean> {
    const location = parseAgentTaskRecoveryLocation(selectedId);
    if (!location) return /^(?:image|frame)(?:-request)?:/i.test(selectedId || '') ? false : openTasks(() => currentProject.current === data.project?.id, selectedId);
    if (loading || !online || auth !== true || !currentProject.current || !projectSessionReady() || clipDraftRef.current?.hasPendingComposition()) return false;
    const captured = context(), projectId = currentProject.current, project = projectEpoch.current, mode = viewRef.current!.activeMode, choice = panelIntent.current;
    const admitted = () => {
      if (!projectSessionReady() || taskWorkspaceState.current?.connected !== true || clipDraftRef.current?.hasPendingComposition()) return false;
      const retained = nativeWindow ? readEditorWindowInputs(true) as {busy?: unknown; unknown?: unknown} : null;
      return !retained?.busy && !retained?.unknown;
    };
    let inputsCurrent = () => true;
    const current = () => admitted() && inputsCurrent() && isCurrent(captured) && projectEpoch.current === project && panelIntent.current === choice && viewRef.current!.activeMode === mode && viewReady.current && document.visibilityState !== 'hidden';
    try {
      if (!current() || !await guardNavigation(msg('shell.confirm.viewTaskShot'), false, current) || !current()) return false;
      const shotController = shotTextRef.current, shotCapture = shotController?.capture();
      const clipController = clipDraftRef.current, clipCapture = clipController?.capture();
      const subtitleController = subtitlesRef.current?.controller, subtitleDraft = subtitleController?.getState();
      const subtitleCurrent = () => subtitleController === subtitlesRef.current?.controller && (!subtitleController || subtitleController.getState() === subtitleDraft);
      // The confirmation only covers input present before the lookup. A new
      // ordinary draft must keep its owner mounted when the read returns.
      inputsCurrent = () => shotController === shotTextRef.current && (!shotController || shotController.isCurrent(shotCapture!))
        && clipController === clipDraftRef.current && (!clipController || clipController.isCurrent(clipCapture!)) && subtitleCurrent();
      const record = await resolveAgentTaskRecoveryLocation(location, projectId, async (operation, input) => rpc(operation, input), current);
      if (!current()) return false;
      if (!record) { notify(msg('agent.task.waitReconcile'), 'warning'); return false; }
      if (record.kind === 'frame') {
        const asset = dataRef.current!.assets.find(item => item.id === record.task.sourceAssetId && item.projectId === projectId && item.sha256 === record.task.sourceHash && ['video/mp4','video/webm'].includes(item.mimeType));
        if (!asset) { notify(msg('agent.task.waitReconcile'), 'warning'); return false; }
        navigationEpoch.current++; updateView('activeMode', 'editing'); updateView('editing', {quickAssetId:asset.id,selectedClipId:null,previewKind:'source'});
        setPropertiesPage('inspector'); setRightDockTab('properties'); setPanelOpen('inspector', true, 'editing');
      } else markPanelIntent();
      setShowTasks(false); setShowDelivery(false); setShowImage(record.kind === 'image');
      const owner = context(), panelChoice = panelIntent.current, ownerMode = viewRef.current!.activeMode;
      // Frame navigation intentionally unmounts the old shot/clip form. The
      // subtitle owner remains in App; image overlays keep all input owners.
      const retainedInputsCurrent = record.kind === 'frame' ? subtitleCurrent : inputsCurrent;
      setAgentRecovery({kind:record.kind,projectId,taskId:record.task.id,key:requestId(),current:() => admitted() && retainedInputsCurrent() && isCurrent(owner) && panelIntent.current === panelChoice && projectEpoch.current === project && viewRef.current!.activeMode === ownerMode && viewReady.current && document.visibilityState !== 'hidden'});
      return true;
    } catch { if (current()) notify(msg('agent.task.waitReconcile'), 'warning'); return false; }
  }
  function inspectTaskJob(job: AppJob, stillCurrent: () => boolean, intent?: 'regenerate'): unknown {
    const attempt = ++taskShotAttempt.current;
    const target = { projectId: currentProject.current || '', jobId: job.id, shotId: job.shotId, tab: job.status === 'succeeded' ? 'versions' : 'settings' };
    return navigateTaskShot(target as unknown as Parameters<typeof navigateTaskShot>[0], {
      readContext: readTaskViewContext, isVisible: () => attempt === taskShotAttempt.current && stillCurrent(),
      hasTarget: selected => dataRef.current!.project?.id === selected.projectId &&
        dataRef.current!.jobs.some(item => item.id === selected.jobId && item.shotId === selected.shotId && item.projectId === selected.projectId && (!intent || unsubmittedVideoConnection(item))) &&
        dataRef.current!.shots.some(item => item.id === selected.shotId && item.projectId === selected.projectId),
      guard: canNavigate => guardNavigation(msg('shell.confirm.viewTaskShot'), false, canNavigate),
      reveal: selected => {
        setRegenerationJobId(intent === 'regenerate' ? selected.jobId : undefined);
        navigationEpoch.current++; setShowTasks(false);
        updateView('canvas', { selectedId: selected.shotId, inspectorTab: selected.tab, highlightedVersionId: null });
        updateView('activeMode', 'canvas'); setPropertiesPage('inspector'); setRightDockTab('properties');
        setPanelOpen('inspector', true, 'canvas');
      },
    });
  }
  function openExportHistory(): void { if (clipDraftRef.current?.hasPendingComposition()) return; markPanelIntent(); setShowTasks(false); setShowImage(false); setShowExports(true); setShowDelivery(true); }
  async function createExport(): Promise<void> { const panelChoice = panelIntent.current, projectId = currentProject.current; const result = await run('export', 'export.create', { projectId: data.project!.id, requestId: requestId() }); if (result) { if (panelChoice === panelIntent.current && projectId === currentProject.current) openExportHistory(); notify(msg('shell.storyboardExportCreated')); } }
  const timeline = data.timeline;
  const format5 = isSequenceTimelineFormat(data.projectFormatVersion);
  const format5SessionRef = useRef<Format5EditSession | null>(null);
  const format5HistoryRef = useRef<SequenceHistoryView | null>(null);
  const [format5History, setFormat5History] = useState<SequenceHistoryView | null>(null);
  function updateFormat5History(view: SequenceHistoryView | null): void {
    format5HistoryRef.current = view;
    setFormat5History(view);
  }
  const [format5Notice, setFormat5Notice] = useState<EditUiNotice | null>(null);
  const [format5DeleteReview, setFormat5DeleteReview] = useState<{readonly nodeId: string; readonly count: number} | null>(null);
  const [format5CopyRequest, setFormat5CopyRequest] = useState<EditUiCopyMoveRequest | null>(null);
  // ED timeline clipboard: internal, format-5 only. It stores the source clip
  // identity; paste re-reads the clip server-side and allocates new identities.
  const format5Clipboard = useRef<string | null>(null);
  const [format5ClipboardReady, setFormat5ClipboardReady] = useState(false);
  const [format5SessionBusy, setFormat5SessionBusy] = useState(false);
  const [format5NoticeActionId, setFormat5NoticeActionId] = useState<string | null>(null);
  // Format-5 clip context menu anchor and the «save clip sound» task card.
  const [clipContextMenu, setClipContextMenu] = useState<{clipId: string; x: number; y: number} | null>(null);
  const [requestedInspectorGroup, setRequestedInspectorGroup] = useState<{key: string; version: number; clipId: string} | null>(null);
  const [clipAudioToast, setClipAudioToast] = useState<ClipAudioToastTarget | null>(null);
  // A commit whose response was lost keeps one exact envelope; both format-5
  // sessions share this state so the workspace has a single unconfirmed edit.
  const [format5Unresolved, setFormat5Unresolved] = useState<LostResponseView | null>(null);
  const format5LostRef = useRef<LostResponseState | null>(null);
  if (!format5LostRef.current) format5LostRef.current = new LostResponseState({
    readOutcome: (input, options) => requestOutcomeClientRef.current!.read(input, options),
    onNoop: projectId => projectId === currentProject.current ? format5RefreshAfterNoop(context()) : Promise.resolve(),
    onChange: view => setFormat5Unresolved(view),
  });
  const format5LostDeps = () => ({lost: format5LostRef.current!});
  const format5EditProjection = useMemo(() => format5 ? format5Projection(timeline, data.shots, data.versions) : null,
    [format5, timeline, data.shots, data.versions]);
  const speedEnabled = timelineSpeedEnabled(timeline);
  const speedProcessingVisible = Boolean(
    showTasks
    || (workspaceMode === 'editing'
      && !comparisonId
      && !previsOpen
      && !previewAsset
      && (panelVisible('timeline') || (panelVisible('inspector') && rightDockTab === 'properties' && propertiesPage === 'inspector'))),
  );
  const speedProcessingClipId = workspaceMode === 'editing'
    && !comparisonId
    && !previsOpen
    && !previewAsset
    && panelVisible('inspector')
    && rightDockTab === 'properties'
    && propertiesPage === 'inspector'
    ? selectedClipId
    : null;
  const speedProcessing = useSpeedProcessing({
    projectId: workbenchReady && timeline?.projectId === currentProject.current &&
      timeline.projectId === data.project?.id ? timeline.projectId : null,
    timeline: timeline as never,
    active: speedProcessingVisible,
    selectedClipId: speedProcessingClipId,
    forceProjectWide: showTasks,
    online,
    authenticated: auth === true,
    rpc,
    onError: error => notify(readableError(error), 'error'),
  });
  const clipSpeedViews = useMemo(
    () => buildTimelineClipSpeedViews(timeline as never, speedProcessing.items, t as never, speedProcessing.pollState),
    [timeline, speedProcessing.items, speedProcessing.pollState, t],
  );
  // Several clips may share a processing task and its task center actions.
  const speedTasks = useMemo(() => [...new Map(speedProcessing.items.map(item => [item.taskId, item])).values()],
    [speedProcessing.items]);
  // UI-B2 board mounting: `project.get` supplies the saved rows, the unified
  // RPC supplies the one session and the sync/archive projection. The board and
  // the workbench share exactly one history, so this session never keeps a
  // second undo stack.
  const format5BoardSessionRef = useRef<BoardUiSession | null>(null);
  const [format5BoardMount, setFormat5BoardMount] = useState<BoardMountView | null>(null);
  const [format5RevealNodeId, setFormat5RevealNodeId] = useState<string | null>(null);
  const [format5BoardBusy, setFormat5BoardBusy] = useState(false);
  // RI-b: live generation-input projection of the selected shot under the
  // selected exact video connection; the board and property panel share it.
  const [format5Inputs, setFormat5Inputs] = useState<SequenceGenerationInputView | null>(null);
  function format5BoardSession(): BoardUiSession {
    format5BoardSessionRef.current ??= new BoardUiSession(format5Rpc, () => currentProject.current, format5LostDeps());
    return format5BoardSessionRef.current;
  }
  const format5ThumbnailFor = useCallback((assetId: string): string | null => {
    const asset = dataRef.current?.assets.find(item => item.id === assetId);
    return asset && projectMediaRef.current.canRead(asset) ? assetUrl(asset) || null : null;
  }, []);
  const format5BoardProjection = useMemo(() => format5 ? projectLiveBoard({
    shots: data.shots, nodes: data.nodes, edges: data.edges, versions: data.versions, assets: data.assets, jobs: data.jobs,
    clips: data.timeline?.clips ?? [], subjects: format5BoardMount?.subjects ?? [],
    frameAspect: timelineOutputRatio(timeline as never) ?? '9:16', thumbnailFor: format5ThumbnailFor,
  }) : null, [format5, data.shots, data.nodes, data.edges, data.versions, data.assets, data.jobs, data.timeline?.clips,
    format5BoardMount?.subjects, timeline, format5ThumbnailFor]);
  const format5ActiveFilmId = ((timeline as unknown as {mainTrack?: {sequenceNodeId?: string}} | null)?.mainTrack?.sequenceNodeId) ?? null;

  async function format5LoadBoard(): Promise<BoardMountView | null> {
    if (!format5 || !currentProject.current || !isSequenceTimelineFormat(dataRef.current.projectFormatVersion)) return null;
    const owner = context();
    const view = await format5BoardSession().board();
    if (view && isCurrent(owner) && owner.projectId === dataRef.current.project?.id && isSequenceTimelineFormat(dataRef.current.projectFormatVersion)) setFormat5BoardMount(view);
    return view;
  }
  useEffect(() => {
    if (!format5 || !data.project?.id) {setFormat5BoardMount(null); return;}
    let cancelled = false;
    void format5BoardSession().board().then(view => {
      if (!cancelled && currentProject.current === data.project!.id && isSequenceTimelineFormat(dataRef.current.projectFormatVersion)) setFormat5BoardMount(view);
    }).catch(() => {});
    return () => {cancelled = true;};
  }, [format5, data.project?.id, timeline?.id, timeline?.revision, format5History?.position, format5History?.revision]);
  function format5BoardFailureMessage(failure: {code?: string; reason?: string}): string {
    // Keep specific bounded reasons visible instead of collapsing every format-5
    // validation refusal into the generic "operation did not complete" notice.
    if (failure.code === 'PROJECT_INVALID' && failure.reason === 'metadata') return t('boardUi.error.projectInvalid');
    return t(format5BoardFailureMessageKey(failure.code, failure.reason) as never);
  }
  function notifyFormat5BoardFailure(failure: {code?: string; reason?: string}): void {
    if (!isSequenceEditNoop(failure)) notify(format5BoardFailureMessage(failure), 'error');
  }
  async function format5BoardRun(intent: Parameters<BoardUiSession['run']>[0], noticeMessage: string): Promise<BoardOutcome> {
    if (!format5) return {ok: false, code: 'SEQUENCE_EDIT_CONTRACT_INVALID'};
    setFormat5BoardBusy(true);
    try {
      const outcome = await format5BoardSession().run(intent);
      if (outcome.ok && outcome.status === 'applied') {
        setFormat5Notice({id: outcome.actionId ?? 'format5-applied', message: noticeMessage});
        setFormat5NoticeActionId(outcome.actionId);
        await refresh(currentProject.current);
        await format5RefreshHistory();
        await format5LoadBoard();
      } else if (!outcome.ok) {
        notifyFormat5BoardFailure(outcome);
      }
      return outcome;
    } finally {setFormat5BoardBusy(false);}
  }

  /** FR-C2: pick a free card slot near the centre of the current board content
   * (fit-all camera centres that content, so this is the visible middle). */
  function format5FreeBoardPosition(): {x: number; y: number} {
    const positions = Object.values(format5BoardProjection?.positions ?? {});
    const bounds = positions.length ? {
      minX: Math.min(...positions.map(point => point.x)), maxX: Math.max(...positions.map(point => point.x)),
      minY: Math.min(...positions.map(point => point.y)), maxY: Math.max(...positions.map(point => point.y)),
    } : {minX: 0, maxX: 0, minY: 0, maxY: 0};
    const center = {x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2};
    const occupied = positions.map(point => ({x: point.x, y: point.y}));
    for (let ring = 0; ring < 24; ring += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) for (let dy = -ring; dy <= ring; dy += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const candidate = {x: center.x + dx * 310, y: center.y + dy * 300};
        if (!occupied.some(point => Math.abs(point.x - candidate.x) < 260 && Math.abs(point.y - candidate.y) < 264)) return candidate;
      }
    }
    return {x: bounds.maxX + 120, y: bounds.minY};
  }
  function format5BoardNodeType(kind: string): 'image' | 'video' | 'audio' | 'text' | null {
    return kind === 'image' || kind === 'video' || kind === 'audio' ? kind : null;
  }
  async function format5BoardAddAsset(kind: string, asset: AppAsset): Promise<void> {
    const nodeType = format5BoardNodeType(kind);
    if (!nodeType) return;
    const nodeId = globalThis.crypto.randomUUID();
    const outcome = await format5BoardRun(boardNodeCreateIntent(nodeId, nodeType, asset.name, format5FreeBoardPosition(),
      {assetId: asset.id}), t('boardUi.notice.assetAdded', {name: asset.name}));
    if (outcome.ok) {setSelectedId(nodeId); setFormat5RevealNodeId(nodeId);}
  }
  async function format5BoardAssetDrop(assetId: string, position: {x: number; y: number}): Promise<void> {
    const asset = dataRef.current.assets.find(item => item.id === assetId);
    const nodeType = asset ? format5BoardNodeType(assetKind(asset)) : null;
    if (!asset || !nodeType) return;
    const nodeId = globalThis.crypto.randomUUID();
    const outcome = await format5BoardRun(boardNodeCreateIntent(nodeId, nodeType, asset.name, position,
      {assetId: asset.id}), t('boardUi.notice.assetAdded', {name: asset.name}));
    if (outcome.ok) {setSelectedId(nodeId); setFormat5RevealNodeId(nodeId);}
  }
  async function format5BoardUndoNotice(actionId: string): Promise<boolean> {
    const view = await format5BoardSession().history();
    if (!view?.undo || view.undo.actionId !== actionId) {setFormat5Notice(null); return false;}
    const outcome = await format5BoardSession().undo(view);
    if (!outcome.ok) {notifyFormat5BoardFailure(outcome); return false;}
    setFormat5Notice(null); setFormat5NoticeActionId(null);
    await refresh(currentProject.current); await format5RefreshHistory(); await format5LoadBoard();
    return true;
  }
  async function format5BoardRunSubject(operation: SubjectEditOperation, allocation: SequenceEditAllocation | undefined,
    noticeMessage: string): Promise<BoardOutcome> {
    if (!format5) return {ok: false, code: 'SEQUENCE_EDIT_CONTRACT_INVALID'};
    setFormat5BoardBusy(true);
    try {
      const outcome = await format5BoardSession().runSubject(operation, allocation);
      if (outcome.ok && outcome.status === 'applied') {
        setFormat5Notice({id: outcome.actionId ?? 'format5-applied', message: noticeMessage});
        setFormat5NoticeActionId(outcome.actionId);
        await refresh(currentProject.current);
        await format5RefreshHistory();
        await format5LoadBoard();
      } else if (!outcome.ok) notifyFormat5BoardFailure(outcome);
      return outcome;
    } finally {setFormat5BoardBusy(false);}
  }
  function subjectName(subjectId: string): string {
    return format5BoardMount?.subjects.find(subject => subject.id === subjectId)?.name ?? '';
  }
  function cardNodeForSubject(subjectId: string): string | null {
    return format5BoardProjection?.nodes.find(node => node.kind === 'subject' && node.subjectId === subjectId)?.id ?? null;
  }
  function format5SetBindingMode(binding: BoardBinding, mode: 'follow' | 'locked', versionId: string | null): void {
    void format5BoardRunSubject(subjectBindingModeOperation(binding.id, mode, versionId), undefined,
      t('boardUi.notice.bindingUpdated', {name: subjectName(binding.subjectId)}));
  }
  function format5DetachBinding(binding: BoardBinding): void {
    void format5BoardRunSubject(subjectBindingDetachOperation(binding.id), undefined,
      t('boardUi.notice.subjectDetached'));
  }
  function format5RestoreBinding(binding: BoardBinding): void {
    const cardNodeId = cardNodeForSubject(binding.subjectId);
    if (!cardNodeId) {notify(t('boardUi.inspector.noSubjects'), 'error'); return;}
    const edgeId = globalThis.crypto.randomUUID();
    void format5BoardRunSubject(subjectBindingRestoreOperation(binding.id, 'follow', null),
      {clips: [], nodes: [], splitClips: [], edges: [{id: edgeId, fromId: cardNodeId, toId: binding.shotId}]},
      t('boardUi.notice.subjectLinked', {name: subjectName(binding.subjectId)}));
  }
  function format5DeleteSubjectCard(nodeId: string, subjectId: string): void {
    if (selectedId === nodeId) updateView('canvas', {selectedId: null});
    void format5BoardRunSubject(subjectCardDeleteOperation(nodeId), undefined,
      t('boardUi.notice.subjectCardDeleted', {name: subjectName(subjectId)}));
  }
  async function format5ReferenceRun(request: BoardEditRequest, noticeMessage: string): Promise<BoardOutcome> {
    if (!format5) return {ok: false, code: 'SEQUENCE_EDIT_CONTRACT_INVALID'};
    setFormat5BoardBusy(true);
    try {
      const outcome = await format5BoardSession().run(request);
      if (outcome.ok && outcome.status === 'applied') {
        setFormat5Notice({id: outcome.actionId ?? 'format5-applied', message: noticeMessage});
        setFormat5NoticeActionId(outcome.actionId);
        await refresh(currentProject.current);
        await format5RefreshHistory();
        await format5LoadBoard();
      } else if (!outcome.ok) {
        notifyFormat5BoardFailure(outcome);
      }
      return outcome;
    } finally {setFormat5BoardBusy(false);}
  }
  function format5GenerationSelection(shotId: string, state = dataRef.current) {
    const shot = state.shots.find(item => item.id === shotId) ?? {};
    return resolveBoardGenerationSelection(
      providers,
      generationOptionsRef.current[shotId] ?? {},
      shot as never,
      {shotId, jobs: state.jobs, versions: state.versions},
    );
  }
  const format5InputRequest = (shotId: string): {shotId: string; connectionId?: string;
    configurationRevision?: number; modelEntryId?: string; generateAudio?: boolean} => {
    const selection = format5GenerationSelection(shotId, data);
    const provider = selection.provider;
    const shot = data.shots.find(item => item.id === shotId) ?? {};
    // DL-b: pass the switch the user sees so the panel projection reports the
    // same used/AUDIO_OFF dialogue state as the request that would be sent.
    const parameters = generationParameters(shot as never, provider, generationOptionsRef.current[shotId] ?? {});
    return {shotId, ...format5GenerationInputService(provider, selection),
      ...(typeof parameters.generateAudio === 'boolean' ? {generateAudio: parameters.generateAudio} : {})};
  };
  // Q-13: the 21-09 panel follows the selected placeholder itself, not a one-shot
  // state left by the placement action. Main-track placeholders use the shot node
  // id from sequenceSource, other-track placeholders use clip.shotId.
  function format5EditingPlaceholderShotId(): string | null {
    if (!format5 || workspaceMode !== 'editing' || !selectedClipId) return null;
    const clip = (timeline?.clips ?? []).find(item => item.id === selectedClipId) as never;
    return editingPlaceholderPanelShotId(clip, shotId => data.shots.some(shot => shot.id === shotId));
  }
  const format5InputShotId = format5 && workspaceMode === 'editing'
    ? format5EditingPlaceholderShotId() ?? selectedId : selectedId;
  const format5InputRequestKey = format5 && format5InputShotId && data.shots.some(shot => shot.id === format5InputShotId)
    ? JSON.stringify(format5InputRequest(format5InputShotId)) : '';
  useEffect(() => {
    if (!format5 || !format5InputRequestKey) {setFormat5Inputs(null); return;}
    const request = JSON.parse(format5InputRequestKey) as {shotId: string; connectionId?: string;
      configurationRevision?: number; modelEntryId?: string; generateAudio?: boolean};
    let cancelled = false;
    void rpc('sequence.generation-inputs.get', {projectId: currentProject.current, ...request})
      .then(view => {if (!cancelled) setFormat5Inputs(view as SequenceGenerationInputView);})
      .catch(() => {if (!cancelled) setFormat5Inputs(null);});
    return () => {cancelled = true;};
  }, [format5, format5InputRequestKey, format5BoardBusy, format5History?.position, data.edges, data.shots]);
  function format5InputRoleChange(edgeId: string, shotId: string, role: Parameters<typeof referenceRoleRequest>[2]): void {
    void format5ReferenceRun(referenceRoleRequest(edgeId, shotId, role), t('boardUi.notice.roleChanged'));
  }
  function format5InputDetach(entry: {source: 'edge' | 'subject' | 'previs'; edgeId?: string; bindingId?: string}, shotId: string): void {
    const name = format5BoardProjection?.nodes.find(node => node.id === shotId)?.name ?? '';
    if (entry.source === 'subject' && entry.bindingId) {
      void format5BoardRunSubject(subjectBindingDetachOperation(entry.bindingId), undefined,
        t('boardUi.notice.subjectDetached'));
      return;
    }
    if (!entry.edgeId) return;
    void format5ReferenceRun(referenceDetachRequest(entry.edgeId, shotId),
      t('boardUi.notice.referenceDetached', {name}));
  }
  function format5InputPrimary(edgeId: string, shotId: string): void {
    const ordered = (format5Inputs?.entries ?? []).flatMap(entry => entry.source === 'edge' && entry.edgeId ? [entry.edgeId] : []);
    const unique = [...new Set(ordered)];
    if (!unique.includes(edgeId)) return;
    void format5ReferenceRun(referenceReorderRequest(shotId, [edgeId, ...unique.filter(id => id !== edgeId)]),
      t('boardUi.notice.primaryChanged'));
  }
    function format5SelectBoardNode(nodeId: string | null): void {
    if (nodeId === null) {updateView('canvas', {selectedId: null}); updateView('activeMode', 'canvas'); return;}
    void inspect(nodeId);
  }
  async function format5BoardVersion(nodeId: string, versionId: string | null): Promise<void> {
    const name = format5BoardProjection?.nodes.find(node => node.id === nodeId)?.name ?? '';
    await format5BoardRun(boardVersionIntent(nodeId, versionId), t('boardUi.notice.version', {name}));
  }
  async function format5BoardDeleteNode(nodeId: string): Promise<void> {
    const state = dataRef.current;
    const shot = state.shots.find(item => item.id === nodeId);
    const timeline = state.timeline as unknown as {clips?: readonly {sequenceSource?: {nodeId?: string}}[]} | null;
    const generated = Boolean(shot && state.versions.some(version => version.shotId === nodeId));
    const usedOnMainTrack = Boolean(shot && timeline?.clips?.some(clip => clip.sequenceSource?.nodeId === nodeId));
    if (!shot || !(generated || usedOnMainTrack)) {
      await format5BoardRun(boardDeleteIntent(nodeId), t('boardUi.notice.deletedCount', {count: 1}));
      return;
    }
    // Design 18-02 (format 5): a shot with generated video or a main-track
    // segment needs one confirmation for the whole delete.
    setFormat5DeleteReview({nodeId, count: 1});
  }
  async function format5BoardConfirmDelete(): Promise<void> {
    const review = format5DeleteReview;
    if (!review) return;
    setFormat5DeleteReview(null);
    await format5BoardRun(boardDeleteIntent(review.nodeId), t('boardUi.notice.deletedCount', {count: review.count}));
  }
  async function format5BoardRestore(archivedId: string, name: string): Promise<void> {
    const kind = format5BoardMount?.archived.find(item => item.id === archivedId)?.kind ?? 'node';
    await format5BoardRun(boardRestoreIntent([{kind, id: archivedId}]), t('boardUi.notice.restored', {name}));
  }
  async function format5BoardUpdateNode(nodeId: string, patch: {name?: string; text?: string},
    expectedRevision: number): Promise<void> {
    await format5BoardRun(boardNodeUpdateIntent(nodeId, expectedRevision, patch), t('projects.nodeSaved'));
  }
  async function format5BoardUpdateShot(shotId: string, patch: {title?: string; prompt?: string; duration?: number},
    expectedRevision: number): Promise<{ok: boolean; code?: string}> {
    const outcome = await format5BoardRun(boardShotUpdateIntent(shotId, expectedRevision, patch),
      t('projects.shotSaved'));
    return outcome.ok ? {ok: true} : {ok: false, code: outcome.code};
  }
  function format5GenerateShot(shotId: string): void {
    if (!format5 || format5SessionBusy) return;
    const state = dataRef.current;
    const shot = state.shots.find(item => item.id === shotId);
    if (!shot) return;
    const options = generationOptionsRef.current[shotId] ?? {};
    const selection = format5GenerationSelection(shotId, state);
    const provider = selection.provider;
    if (!provider) {notify(t('boardUi.inputs.serviceMissing'), 'warning'); return;}
    // Format 5 uses the same project-frame source as formats 3/4; the timeline
    // frame transaction is always present for a format-5 project.
    const frame = state.timelineFrameTransaction === true || format5 ? state.timeline : null;
    const entry = format5GenerationEntry({shot: shot as never, provider, model: selection.model, options, frame});
    if (entry.issue) {notify(entry.issue, 'error'); return;}
    // Keep the shared sound default: the entry path already resolves
    // generationParameters, but every board generation still goes through
    // shotWithGenerationParameters so no caller can bypass the dialogue sound
    // default. The project-frame aspectSource is passed alongside it.
    const shotForGeneration = shotWithGenerationParameters(entry.shot as never, provider, options);
    const args: GenerationReviewArgs = {shot: shotForGeneration as never, providerId: provider.id,
      ...(entry.aspectSource ? {aspectSource: entry.aspectSource} : {}),
      ...(provider.connectionId ? {connectionId: provider.connectionId,
        configurationRevision: provider.configurationRevision, modelEntryId: selection.modelEntryId,
        connectionName: provider.name, connectionEndpoint: (provider.videoConnection as {endpoint?: string} | undefined)?.endpoint} : {}),
      model: selection.model, scenario: selection.scenario, inputMode: selection.inputMode, serverPlanned: true};
    if (provider.mock) void submitGeneration(args);
    else void reviewGeneration(args);
  }
  /** GE-b: places one generation placeholder from the timeline menu. This only
   * adds the shot/node/edge + clip in one history step; it never submits a
   * generation job, so it also works before a service is chosen. The panel's
   * Generate button goes through the same reviewed path as the board property
   * bar (WT-3 / Q-13). */
  async function format5PlaceGeneration(target: TimelineGenerateTarget): Promise<void> {
    if (!format5 || format5SessionBusy || !online || auth !== true) return;
    const shotId = globalThis.crypto.randomUUID(), clipId = globalThis.crypto.randomUUID();
    const settings = {requestId: globalThis.crypto.randomUUID(), prompt: '',
      aspectRatio: (frame?.ratio ?? '9:16') as string, duration: 4, parameters: {}};
    const generateIntent: SequenceEditGenerateIntent = generatePlaceholderIntent({target, settings, shotId, clipId,
      title: t('timeline.generate.newShotTitle')});
    markBusy(currentProject.current, 'format5-generate-placeholder', true);
    try {
      const outcome = await format5BoardSession().runGenerate(generateIntent);
      // A lost commit response is not a rejection: the service may have applied
      // the new clip. Refresh once and continue only from the committed row;
      // otherwise the panel would keep showing whichever clip was selected before
      // (for example an older overlay clip) as if the new shot landed there.
      let recoveredNext: Awaited<ReturnType<typeof refresh>> = null;
      if (!outcome.ok) {
        if (!('unconfirmed' in outcome)) {notifyFormat5CommandFailure(outcome); return;}
        recoveredNext = await refresh(currentProject.current);
        if (!committedGenerateClip(recoveredNext?.timeline?.clips as never, clipId)) {
          notifyFormat5CommandFailure(outcome); return;
        }
      }
      clearFormat5ConflictToast();
      await changeMode('editing');
      setPropertiesPage('inspector'); setRightDockTab('properties');
      setSelectedClipId(clipId);
      setPanelOpen('inspector', true, 'editing'); setPanelOpen('timeline', true, 'editing');
      const next = recoveredNext ?? await refresh(currentProject.current);
      // The service decides where the shot lands (a split shot inserts before/after
      // its whole shot), so the playhead follows the committed clip, never the
      // pre-commit estimate.
      const committedClip = committedGenerateClip(next?.timeline?.clips as never, clipId);
      setPlayhead(committedClip?.startFrame ?? target.startFrame);
      await format5RefreshHistory();
      await format5LoadBoard();
    } finally {markBusy(currentProject.current, 'format5-generate-placeholder', false);}
  }
  /** GE-b: the clip context menu places a shot before/after one main-track shot. */
  function format5GenerateAroundClip(clipId: string, where: 'before' | 'after'): void {
    if (!format5) return;
    const target = mainTrackGenerateAroundPlacement({clipId, where,
      mainTrackId: (timeline as {mainTrack?: {trackId?: string}} | null)?.mainTrack?.trackId ?? null,
      clips: (timeline?.clips ?? []) as never});
    if (target) void format5PlaceGeneration(target);
  }
  /** GE-b: the panel duration resizes the placeholder (one timeline history step). */
  async function format5ResizeGeneration(shotId: string, duration: number): Promise<void> {
    if (!format5 || format5SessionBusy) return;
    const outcome = await format5BoardSession().runGenerate(generateResizeIntent(shotId, duration));
    if (!outcome.ok) {notifyFormat5CommandFailure(outcome); return;}
    clearFormat5ConflictToast();
    await refresh(currentProject.current);
    await format5RefreshHistory();
    await format5LoadBoard();
  }
  function format5RevealGenerationShot(shotId: string): void {
    void changeMode('canvas');
    setSelectedId(shotId);
    setPropertiesPage('inspector'); setRightDockTab('properties'); setTab('settings');
    setPanelOpen('inspector', true, 'canvas');
  }
  async function format5OpenShotInTimeline(nodeId: string): Promise<void> {
    const snapshot = dataRef.current;
    const clips = snapshot.timeline?.clips ?? [];
    const mainTrackId = (snapshot.timeline as unknown as {mainTrack?: {trackId?: string}} | null)?.mainTrack?.trackId;
    const clip = clips.find(item => (item as unknown as {sequenceSource?: {nodeId?: string}}).sequenceSource?.nodeId === nodeId
      && item.trackId === mainTrackId) ?? clips.find(item => (item as unknown as {sequenceSource?: {nodeId?: string}}).sequenceSource?.nodeId === nodeId);
    if (!clip) return;
    await changeMode('editing');
    if (currentProject.current !== snapshot.project?.id) return;
    setPropertiesPage('inspector'); setRightDockTab('properties');
    setSelectedClipId(clip.id); setPlayhead(clip.startFrame);
    setPanelOpen('inspector', true, 'editing'); setPanelOpen('timeline', true, 'editing');
  }
  const format5BoardHistory = format5 ? format5History : null;
  const timelinePending = taskState.phase !== 'ready' || activeTasks.some(task => task.lane === 'timeline:mutation') || activePending.some(entry => entry.operation.startsWith('timeline.') && entry.operation !== 'timeline.render');
  const timelineBusy = Boolean(busy['timeline:mutation'] || timelinePending);
  const assetUsageAttempt = useRef(0), assetUsageAvailability = useRef<{ready: boolean} | null>(null), assetUsageSnapshot = useRef<unknown>(null);
  const assetUsageReady = online && auth === true && !loading && !timelineBusy && viewReady.current && data.project?.id === currentProject.current;
  assetUsageAvailability.current = { ready: assetUsageReady };
  const nextTimelineUsage = useMemo(() => deriveTimelineAssetUsage({ projectId: data.project?.id || '', assets: data.assets, timeline, ready: assetUsageReady }), [data.project?.id, data.assets, timeline, assetUsageReady]);
  const timelineUsage = (retainTimelineAssetUsage as unknown as (previous: unknown, next: unknown) => unknown)(assetUsageSnapshot.current, nextTimelineUsage);
  assetUsageSnapshot.current = timelineUsage;
  function readAssetUsageNavigation(): Record<string, unknown> {
    const projectId = currentProject.current || '', snapshot = dataRef.current;
    return { active: importSession.current.active && projectSessionReady() && viewReady.current, projectId, projectEpoch: projectEpoch.current,
      navigationEpoch: navigationEpoch.current, panelIntent: panelIntent.current, attempt: assetUsageAttempt.current, workspaceScope: editorSession.current,
      usage: deriveTimelineAssetUsage({ projectId, assets: snapshot.assets, timeline: snapshot.timeline,
        ready: Boolean(assetUsageAvailability.current?.ready) && snapshot.project?.id === projectId && !isBusy('timeline:mutation') }) };
  }
  async function locateAssetUse(use: unknown, isStillVisible: () => boolean = () => true): Promise<unknown> {
    assetUsageAttempt.current++;
    return (locateTimelineAssetUse as unknown as (use: unknown, options: unknown) => Promise<unknown>)(use, { read: readAssetUsageNavigation, isVisible: isStillVisible,
      confirm: (canDiscard: () => boolean) => guardNavigation(msg('shell.confirm.locateClip'), false, canDiscard),
      reveal: (target: {clipId: string; startFrame: number}) => {
        setPropertiesPage('inspector'); setRightDockTab('properties'); navigationEpoch.current++;
        updateView('editing', { selectedClipId: target.clipId, quickAssetId: null, playhead: target.startFrame, previewKind: 'source', timelineCollapsed: false });
        updateView('activeMode', 'editing'); setPanelOpen('inspector', true, 'editing'); setMobilePanel(geometry.narrow ? 'timeline' : 'canvas');
        const captured = context(), epoch = projectEpoch.current, panel = panelIntent.current, attempt = assetUsageAttempt.current;
        revealTimelineAssetUse(target.clipId,
          () => importSession.current.active && isCurrent(captured) && epoch === projectEpoch.current && panel === panelIntent.current && attempt === assetUsageAttempt.current
            && viewRef.current!.activeMode === 'editing' && viewRef.current!.editing.selectedClipId === target.clipId && (matchesTimelineAssetUse as unknown as (usage: unknown, target: unknown) => boolean)(readAssetUsageNavigation().usage, target),
          () => document.querySelector('[data-testid="timeline-scroll"]'), callback => requestAnimationFrame(callback));
      } });
  }
  function timelineFormatContext(): TimelineFormatContext {
    const projectId = currentProject.current, snapshot = dataRef.current;
    return { scope: `${projectId}:${projectEpoch.current}`, projectId: projectSessionReady() && snapshot.project?.id === projectId ? projectId : null,
      projectRevision: snapshot.project?.revision, timelineId: snapshot.timeline?.id || null, timelineRevision: snapshot.timeline?.revision || 0,
      connected: workbenchReady && online && auth === true && !loading,
      pending: !projectId || (tasksRef.current!.blocked as unknown as (projectId: string | null, lane?: string) => boolean)(projectId) || pendingForProject(projectId as string, {  }).some(entry => isMutationOperation(entry.operation) || entry.operation.startsWith('timeline.')) };
  }
  async function saveTimelineFormat(intent: TimelineFormatIntent, frameOptions?: Pick<RunOptions, 'canExecute' | 'canRevealTasks' | 'errorMessage'>): Promise<{status: string; timeline?: unknown; error?: unknown}> {
    if (isSequenceTimelineFormat(dataRef.current.projectFormatVersion)) {
      const presetId = (intent.input as {presetId?: unknown}).presetId;
      if (typeof presetId !== 'string') return {status: 'rejected'};
      const result = await format5Session().format(presetId);
      if (!result.ok) {
        if (isSequenceEditNoop(result)) return {status: 'not_applied', error: result};
        notifyFormat5CommandFailure(result); return {status: 'rejected', error: result};
      }
      clearFormat5ConflictToast();
      await refresh(currentProject.current); await format5RefreshHistory();
      return {status: 'applied', timeline: dataRef.current.timeline};
    }
    const live = timelineFormatContext();
    if (intent.scope !== live.scope || intent.projectId !== live.projectId || !live.connected || live.pending || !isDurableEditOperation('timeline.format.set')) return { status: 'rejected' };
    let failure: {error?: unknown; dispatched?: boolean; rejected?: boolean} | undefined, acknowledged: unknown;
    const result = await runDurable('timeline:mutation', 'timeline.format.set', intent.input, frameOptions ? undefined : msg('shell.timelineFormatSaved'), {
      ...frameOptions, returnAfterNavigation: true, canExecute: prepared => intent.scope === timelineFormatContext().scope && (frameOptions?.canExecute?.(prepared) ?? true),
      validateResponse: value => { if (!timelineFormatAcknowledged(intent, value)) throw Object.assign(localizedError(msg('shell.error.formatAcknowledgement')), { code: 'BACKEND_PROTOCOL_ERROR' }); acknowledged = value; },
      onFailure: (error, details) => { failure = { error, ...details }; },
    });
    if (result || acknowledged) return { status: 'applied', timeline: result || acknowledged };
    if (frameOptions && !failure?.dispatched && (failure?.error as {code?: string} | undefined)?.code === 'EDIT_TASK_CONFLICT') {
      await tasksRef.current!.load(intent.projectId as string);
      return {status: 'rejected', error: failure?.error};
    }
    return { status: (tasksRef.current!.blocked as unknown as (projectId: string | null, lane?: string) => boolean)(intent.projectId) || failure?.dispatched && !failure.rejected ? 'unknown' : 'rejected', error: failure?.error };
  }
  const timelineFormat = useTimelineFormat({ ...timelineFormatContext(), getContext: timelineFormatContext,
    visible: data.projectFormatVersion !== 4 && workbenchReady && propertiesPage === 'format' && rightDockTab === 'properties' && panelVisible('inspector'),
    refreshKey: `${lastSync?.getTime() || 0}:${taskState.phase}:${taskState.items.map(task => `${task.id}:${task.revision}`).join(',')}`,
    read: (input: Record<string, unknown>, options?: Parameters<typeof rpc>[2]) => rpc('timeline.format.get', input, options as never), submit: saveTimelineFormat, createRequestId: requestId,
    onUnauthorized: () => setAuth(false) } as unknown as Parameters<typeof useTimelineFormat>[0]) as unknown as TimelineFormatRuntime;
  timelineFormatRef.current = timelineFormat;
  useEffect(() => { setFormatDirty(Boolean(timelineFormat.state?.dirty || timelineFormat.state?.submitting)); }, [timelineFormat.state?.dirty, timelineFormat.state?.submitting]);
  function openTimelineFormat(): void {
    if (dataRef.current.projectFormatVersion === 4) return;
    setShowProjects(false); setPropertiesPage('format'); setRightDockTab('properties'); setPanelOpen('inspector', true);
  }
  const aspectScope = `${currentProject.current}:${projectEpoch.current}`;
  const frame = workbenchReady && data.project?.id === currentProject.current ? aspectFrameSnapshot(data, aspectScope) : null;
  function readAspectFrame(): AspectFrameSnapshot | null {
    return projectSessionReady() && dataRef.current.project?.id === currentProject.current
      ? aspectFrameSnapshot(dataRef.current, `${currentProject.current}:${projectEpoch.current}`) : null;
  }
  function aspectFrameHasDrafts(): boolean {
    return Boolean(dirtyRef.current || clipDraftRef.current?.hasPendingComposition() || clipDraftRef.current?.hasUnsaved() ||
      clipDraftRef.current?.getState().candidate || subtitlesRef.current?.controller.hasUnsaved());
  }
  function queueAspectFrameSuggestion(assetId: string, owner = readAspectFrame(), placed = false): void {
    if (!owner || readAspectFrame()?.scope !== owner.scope || viewRef.current!.editing.aspectFrameSuggestionSeen) return;
    const candidate = aspectCandidateRef.current;
    if (candidate?.scope === owner.scope && (!placed || candidate.placed)) return;
    aspectCandidateRef.current = {scope: owner.scope, assetId, placed};
    setAspectCandidate(aspectCandidateRef.current);
  }
  const aspectCandidateAsset = aspectCandidate?.scope === frame?.scope ? data.assets.find(asset => asset.id === aspectCandidate?.assetId) : undefined;
  const aspectCandidateUrl = aspectCandidateAsset && projectMedia.canRead(aspectCandidateAsset) ? assetUrl(aspectCandidateAsset) : '';
  const aspectCandidateId = aspectCandidateAsset?.id, aspectCandidateMime = aspectCandidateAsset?.mimeType;
  const aspectCandidateRevision = aspectCandidateAsset?.referenceRevision;
  const aspectCandidateVisible = workspaceMode === 'editing' && panelVisible('canvas');
  useEffect(() => {
    if (!aspectCandidateUrl || !aspectCandidateId || !aspectCandidateMime || !aspectCandidateVisible ||
        view.editing.aspectFrameSuggestionSeen || clipCompositionPending) return;
    const owner = readAspectFrame();
    if (!owner) return;
    const controller = new AbortController();
    void readAspectFrameAssetSize(aspectCandidateUrl, aspectCandidateMime, controller.signal).then(size => {
      const latest = readAspectFrame();
      if (!size || controller.signal.aborted || !latest || latest.scope !== owner.scope || aspectCandidateRef.current !== aspectCandidate ||
          viewRef.current!.editing.aspectFrameSuggestionSeen || clipDraftRef.current?.hasPendingComposition() ||
          viewRef.current!.activeMode !== 'editing' || !projectMediaRef.current.canRead({id: aspectCandidateId, referenceRevision: aspectCandidateRevision})) return;
      const ratio = aspectFrameAssetRatio({...size, mimeType: aspectCandidateMime});
      if (!ratio || ratio === latest.ratio) return;
      updateView('editing', {aspectFrameSuggestionSeen: true});
      setAspectSuggestion({scope: latest.scope, ratio});
    });
    return () => controller.abort();
  }, [aspectCandidate, aspectCandidateId, aspectCandidateMime, aspectCandidateRevision, aspectCandidateUrl,
    aspectScope, aspectCandidateVisible, view.editing.aspectFrameSuggestionSeen, clipCompositionPending, updateView]);
  async function selectAspectFrame(frame: AspectFrameSnapshot, ratio: TimelineOutputRatio): Promise<void> {
    const current = () => viewRef.current!.activeMode === 'editing' && readAspectFrame()?.scope === frame.scope;
    const showError = (message: DisplayMessage) => { if (current()) setAspectError({scope: frame.scope, message}); };
    const live = timelineFormatContext();
    if (!current() || !live.connected || isBusy('timeline:mutation')) return;
    if (live.pending || aspectFrameHasDrafts()) return showError(msg('timeline.aspectFrame.locked'));
    if (!sameAspectFrameVersion(frame, readAspectFrame())) {
      await refresh(frame.projectId);
      return showError(msg('timeline.aspectFrame.conflict'));
    }
    const intent = aspectFrameIntent(frame, ratio, requestId());
    if (!intent) return;
    setAspectError(null);
    const revealTasks = captureTaskWorkspaceIntent(readTaskRevealContext);
    const result = await saveTimelineFormat(intent, {
      // Compare both revisions in the transaction after preparation. A stale
      // request reaches a terminal rejection and never changes the frame.
      canExecute: () => current() && !aspectFrameHasDrafts(),
      canRevealTasks: () => false,
      errorMessage: aspectFrameFailureMessage,
    });
    if (!current()) return;
    if (result.status !== 'applied') {
      if (result.status === 'unknown' && revealTasks) openTasks(revealTasks);
      showError(result.status === 'unknown' ? msg('timeline.format.unknown') : aspectFrameFailureMessage(result.error));
      return;
    }
    const saved = result.timeline as AppTimeline;
    setAspectSuggestion(null);
    setAspectChange({scope: frame.scope, timelineId: saved.id, revision: saved.revision, ratio, clips: saved.clips.length});
  }
  function subtitleContext(): SubtitleContext {
    const projectId = currentProject.current, snapshot = dataRef.current;
    return { collaboration: projectId ? agentEditingProof(projectId, subtitlesRef.current?.controller.getState().cueId ? 'timeline_subtitle' : 'timeline', subtitlesRef.current?.controller.getState().cueId || projectId) : null, scope: `${projectId}:${projectEpoch.current}`, projectId: projectSessionReady() && snapshot.project?.id === projectId ? projectId : null, timeline: snapshot.timeline as SubtitleTimeline | null,
      formatVersion: isSequenceTimelineFormat(snapshot.projectFormatVersion) ? snapshot.projectFormatVersion : undefined,
      connected: workbenchReady && online && auth === true && !loading, pending: !projectId || isBusy('timeline:mutation') || (tasksRef.current!.blocked as unknown as (projectId: string | null, lane?: string) => boolean)(projectId, 'timeline:mutation') || pendingForProject(projectId as string, {  }).some(entry => entry.operation.startsWith('timeline.') && entry.operation !== 'timeline.render'),
      visible: workbenchReady && workspaceMode === 'editing' && propertiesPage === 'subtitle' && rightDockTab === 'properties' && panelVisible('inspector') } as SubtitleContext;
  }
  /** UI-E3: the subtitle inspector's add/update/remove through FR-B's
   * `subtitlesIntent`; dialogue-linked cues sync the shot lines in the service. */
  async function saveFormat5Subtitle(intent: SubtitleIntent): Promise<{status: string; timeline?: unknown; error?: unknown}> {
    const live = subtitleContext() as SubtitleContext & {visible?: boolean};
    if (!format5 || intent.scope !== live.scope || intent.projectId !== live.projectId
      || intent.timelineId !== live.timeline?.id || !live.connected || live.pending || !live.visible) return {status: 'rejected'};
    const built = format5SubtitleEdit(intent, crypto.randomUUID());
    if (!built.intent) {notify(t('editUi.error.SUBTITLE_INVALID'), 'error'); return {status: 'rejected', error: {code: 'SEQUENCE_EDIT_SUBTITLE_INVALID'}};}
    const result = await format5RunPayload({subtitlesIntent: built.intent},
      {id: `format5-subtitle-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`, message: t('editUi.notice.subtitleSaved')});
    if (!result) return {status: 'rejected'};
    if (!result.ok) return {status: 'not_applied', error: result};
    try {
      const fresh = await rpc('project.get', {projectId: intent.projectId as string}) as {timeline?: unknown};
      return {status: 'applied', timeline: fresh?.timeline};
    } catch {return {status: 'unknown'};}
  }
  async function saveSubtitle(intent: SubtitleIntent): Promise<{status: string; timeline?: unknown; error?: unknown}> {
    const live = subtitleContext();
    if (intent.scope !== live.scope || intent.projectId !== live.projectId || intent.timelineId !== live.timeline?.id || intent.input.expectedRevision !== live.timeline?.revision || !live.connected || live.pending || !(live as SubtitleContext & {visible?: boolean}).visible || !isDurableEditOperation(intent.operation)) return { status: 'rejected' };
    let failure: {error?: unknown; dispatched?: boolean; rejected?: boolean} | undefined, acknowledged: unknown;
    const result = await runDurable('timeline:mutation', intent.operation, intent.input, msg('shell.subtitleSaved'), {
      returnAfterNavigation: true, canExecute: (() => intent.scope === subtitleContext().scope && subtitlesRef.current?.controller.isVisible() && intent.selection === subtitlesRef.current?.controller.getState().selection) as unknown as (preparedTask: unknown) => boolean,
      validateResponse: value => { if (!subtitleAcknowledged(intent, value as SubtitleTimeline | null | undefined)) throw Object.assign(localizedError(msg('shell.error.subtitleAcknowledgement')), { code: 'BACKEND_PROTOCOL_ERROR' }); acknowledged = value; },
      onFailure: (error, details) => { failure = { error, ...details }; },
    });
    if (result || acknowledged) return { status: 'applied', timeline: result || acknowledged };
    return { status: (tasksRef.current!.blocked as unknown as (projectId: string | null, lane?: string) => boolean)(intent.projectId, 'timeline:mutation') || failure?.dispatched && !failure.rejected ? 'unknown' : 'rejected', error: failure?.error };
  }
  const subtitles = useSubtitles({ ...subtitleContext(), getContext: subtitleContext, submit: format5 ? saveFormat5Subtitle : saveSubtitle, createRequestId: requestId, onDirtyChange: setSubtitleDirty } as unknown as Parameters<typeof useSubtitles>[0]) as unknown as SubtitlesRuntime;
  subtitlesRef.current = subtitles;
  async function openSubtitle(cueId: string | null, frame: number = playbackClock.getSnapshot() ?? viewRef.current!.editing.playhead): Promise<void> {
    const captured = context(), panelChoice = panelIntent.current, controller = subtitlesRef.current?.controller, selected = controller?.getState();
    if (!controller || viewRef.current!.activeMode !== 'editing' || loading) return;
    const sameSelection = selected!.draft && (cueId ? selected!.cueId === cueId : !selected!.cueId && Number(selected!.draft.startFrame) === frame);
    if (!sameSelection && (selected!.submitting || selected!.uncertain)) { notify(msg('shell.subtitlePending'), 'warning'); openTasks(); return; }
    if (!sameSelection && selected!.dirty) {
      if (!await confirm(msg('shell.confirm.changeSubtitle'))) return;
      if (!isCurrent(captured) || panelChoice !== panelIntent.current || controller.getState() !== selected) return;
      controller.discardDraft(selected!.scope);
      settleDiscardedAgentEditingDrafts(captured.projectId);
    }
    if (!isCurrent(captured) || panelChoice !== panelIntent.current) return;
    const preclaim = !sameSelection && !cueId && captured.projectId ? {kind:'timeline',id:captured.projectId,revision:0} : null;
    if (preclaim && !await acquireAgentEditingTarget(preclaim.id, preclaim)) return;
    if (!isCurrent(captured) || panelChoice !== panelIntent.current ||
        !sameSelection && !(cueId ? controller.select(cueId, selected!.scope) : controller.begin(frame, selected!.scope))) {
      if (preclaim) releaseUnobservedAgentEditingTarget(preclaim.id, preclaim);
      return;
    }
    setPropertiesPage('subtitle'); setRightDockTab('properties'); setPanelOpen('inspector', true);
  }
  function clipReplacementContext(): Record<string, unknown> {
    const state = dataRef.current, editing = viewRef.current!.editing;
    return { scope: `${currentProject.current}:${projectEpoch.current}:${inspectorEpoch}`, projectId: projectSessionReady() && state.project?.id === currentProject.current ? currentProject.current : null,
      timeline: state.timeline, clipId: editing.selectedClipId, assets: state.assets, versions: state.versions, shots: state.shots,
      dirty: dirtyRef.current, busy: isBusy('timeline:mutation'), pending: (tasksRef.current!.blocked as unknown as (projectId: string | null, lane?: string) => boolean)(currentProject.current, 'timeline:mutation') || pendingForProject(currentProject.current as string, {  }).some(entry => entry.operation.startsWith('timeline.') && entry.operation !== 'timeline.render'),
      connected: workbenchReady && online && auth === true && !loading, visible: projectSessionReady() && viewRef.current!.activeMode === 'editing' && !editing.quickAssetId };
  }
  async function replaceTimelineClipSource(review: ClipReplacementReview): Promise<{status: string; timeline?: unknown; error?: unknown}> {
    // UI candidate metadata cannot authorize a mutation. Recheck the exact
    // reviewed owner, revision, content and draft against live App refs.
    const issue = clipReplacementReviewIssue(review, clipReplacementContext());
    if (issue) return { status: 'rejected', error: { code: 'REVISION_CONFLICT' } };
    let failure: {error?: unknown; dispatched?: boolean; rejected?: boolean} | undefined, acknowledged: unknown;
    const result = await mutateTimeline('timeline.clip.replaceSource', review.input, review.expectedRevision, {
      returnAfterNavigation: true, onFailure: (error, details) => { failure = { error, ...details }; }, errorMessage: clipReplacementErrorDescriptor,
      validateResponse: value => { if (!clipReplacementAcknowledged(review, value)) throw Object.assign(localizedError(msg('shell.error.replacementAcknowledgement')), { code: 'BACKEND_PROTOCOL_ERROR' }); acknowledged = value; },
    });
    // A failed refresh cannot erase an already validated mutation receipt.
    if (result || acknowledged) return { status: 'applied', timeline: result || acknowledged };
    const unresolved = (tasksRef.current!.blocked as unknown as (projectId: string | null, lane?: string) => boolean)(review.projectId, 'timeline:mutation') || pendingForProject(review.projectId as string, {  }).some(entry => entry.key === 'timeline:mutation');
    return { status: unresolved || (failure?.dispatched && !failure.rejected) ? 'unknown' : 'rejected', error: failure?.error };
  }
  function exportSettingsContext(): Record<string, unknown> & {scope: string; enabled: boolean} {
    return { scope: `${currentProject.current}:${projectEpoch.current}`, enabled: Boolean(projectSessionReady() && dataRef.current!.project?.id === currentProject.current && online && auth === true && !loading && !isBusy('timeline:render:export') && !pendingForProject(currentProject.current as string, {  }).some(entry => entry.key === 'timeline:render:export')) };
  }
  const exportSettings = useExportSettings({ ...exportSettingsContext(), getContext: exportSettingsContext } as unknown as Parameters<typeof useExportSettings>[0]) as unknown as ExportSettingsRuntime;
  exportSettingsRef.current = exportSettings.controller;
  function exportRangeContext(): ExportRangeContext {
    const base = exportSettingsContext(), local = localDeliveryRef.current?.controller.getState();
    return { ...base, enabled: base.enabled && showDelivery && !showExports && !(local?.scope === base.scope && (local.busy || local.pending)),
      projectId: projectSessionReady() && dataRef.current!.project?.id === currentProject.current ? currentProject.current : null,
      timelineId: dataRef.current!.timeline?.id || null, revision: dataRef.current!.timeline?.revision || null,
      durationFrames: dataRef.current!.timeline?.durationFrames ?? null };
  }
  const exportRange = useExportRange({ ...exportRangeContext(), getContext: exportRangeContext } as unknown as Parameters<typeof useExportRange>[0]) as unknown as ExportRangeRuntime;
  exportRangeRef.current = exportRange.controller;
  function deliveryNameContext(): DeliveryNameContext { return { ...exportSettingsContext(), projectId: projectSessionReady() && dataRef.current!.project?.id === currentProject.current ? currentProject.current : null }; }
  const deliveryName = useTimelineDeliveryName({ ...deliveryNameContext(), getContext: deliveryNameContext } as unknown as Parameters<typeof useTimelineDeliveryName>[0]) as unknown as DeliveryNameRuntime;
  deliveryNameRef.current = deliveryName;
  function localDeliveryContext(): LocalDeliveryContext {
    const scope = `${currentProject.current}:${projectEpoch.current}`;
    return { scope, projectId: projectSessionReady() && dataRef.current!.project?.id === currentProject.current ? currentProject.current : null,
      timelineId: dataRef.current!.timeline?.id || null, timelineRevision: dataRef.current!.timeline?.revision || null,
       connected: workbenchReady && online && auth === true && !loading,
      visible: workbenchReady && showDelivery && !showExports, busy: isBusy('timeline:render:export'),
      executionEpoch: `${navigationEpoch.current}:${panelIntent.current}:${exportSettings.controller!.getVersion(scope)}:${exportRange.controller!.getVersion(scope)}`,
      deliveryName: deliveryName.controller!.getName(scope), nameVersion: deliveryName.controller!.getVersion(scope), dirty: deliveryName.controller!.hasUnsaved(scope) };
  }
  const localDelivery = useLocalDelivery({ context: localDeliveryContext(), getContext: localDeliveryContext,
    isRenderInput: (value: unknown) => schemas['timeline.render'].safeParse(value).success,
    validateResponse: (input: Record<string, unknown>, value: unknown) => isTimelineMutationResponse('timeline.render', input, value),
    validateNotApplied: (input: Record<string, unknown>, code: string) => hasRequestNotAppliedProof({ code, status: 409, details: { mutationOutcome: 'not_applied', operation: 'timeline.render', projectId: input.projectId, requestId: input.requestId } }, input, { operation: 'timeline.render' }),
    onRestore: (draft: {raw: {deliveryName: string}}, captured: {scope: string; nameVersion: number}) => deliveryNameRef.current?.controller.choose(draft.raw.deliveryName, captured.scope, captured.nameVersion) === true,
    onAccepted: async ({ intent }: {intent: {input: {projectId: string}}}) => { if (currentProject.current === intent.input.projectId) await refresh(intent.input.projectId); } } as unknown as Parameters<typeof useLocalDelivery>[0]) as unknown as LocalDeliveryRuntime;
  localDeliveryRef.current = localDelivery;
  async function runPendingExportCheck(intentId: string, force = false): Promise<void> {
    if (!force && pendingExportCheckFlight.current === intentId) return;
    pendingExportCheckFlight.current = intentId;
    const projectId = currentProject.current;
    if (!projectId) return;
    try {
      const result = await localDeliveryRef.current!.controller.checkIntent();
      if (!result || result.intentId !== intentId || currentProject.current !== projectId) {
        if (currentProject.current === projectId && localDeliveryRef.current?.state.intent?.intentId === intentId) setPendingExportCheck({kind: 'unavailable'});
        return;
      }
      if (result.status === 'executing') {
        // The current window is already running this export. Poll the read-only
        // check rather than starting another execution.
        setPendingExportCheck(null);
        window.setTimeout(() => { if (currentProject.current === projectId && localDeliveryRef.current?.state.intent?.intentId === intentId) void runPendingExportCheck(intentId, true); }, 800);
        return;
      }
      if (result.status === 'accepted') {
        const token = localDeliveryRef.current!.controller.capture();
        await localDeliveryRef.current!.controller.recover(token);
        if (currentProject.current === projectId) {
          await refresh(projectId);
          setDeliveryAttempt({projectId, id: result.exportId});
          setShowExports(false);
          setPendingExportCheck(null);
        }
        return;
      }
      if (result.status === 'not_executed') {
        const state = localDeliveryRef.current!.state, intent = state.intent;
        const changed = !intent || dataRef.current.timeline?.revision !== intent.baseRevision;
        setPendingExportCheck({kind: changed ? 'timeline_changed' : 'not_executed'});
        return;
      }
      setPendingExportCheck({kind: 'unavailable'});
    } finally {
      if (pendingExportCheckFlight.current === intentId) pendingExportCheckFlight.current = null;
    }
  }
  async function continuePendingExport(): Promise<void> {
    const state = localDeliveryRef.current!.controller.getState(), intent = state.intent;
    if (!intent || intent.outcome.status !== 'pending') return;
    if (dataRef.current.timeline?.revision !== intent.baseRevision) { setPendingExportCheck({kind: 'timeline_changed'}); return; }
    const projectId = currentProject.current; if (!projectId) return;
    const token = localDeliveryRef.current!.controller.capture();
    const result = await localDeliveryRef.current!.controller.recover(token) as {id?: string} | null;
    const after = localDeliveryRef.current!.controller.getState();
    if (currentProject.current !== projectId) return;
    if (result && after.intent?.outcome.status === 'accepted') {
      await refresh(projectId);
      setDeliveryAttempt({projectId, id: after.intent.outcome.exportId});
      setShowExports(false); setPendingExportCheck(null);
      return;
    }
    if (after.intent?.outcome.status === 'not_applied') { setPendingExportCheck({kind: 'not_executed_reason', errorCode: after.intent.outcome.code}); return; }
    setPendingExportCheck({kind: 'unavailable'});
  }
  async function discardPendingExport(): Promise<void> {
    const ok = await localDeliveryRef.current!.controller.discardIntent();
    if (ok) { pendingExportCheckFlight.current = null; setPendingExportCheck(null); }
  }
  function exportCheckContext(): Record<string, unknown> & {scope: string} {
    return { scope: `${currentProject.current}:${projectEpoch.current}`, projectId: projectSessionReady() && dataRef.current!.project?.id === currentProject.current ? currentProject.current : null,
      timelineId: dataRef.current!.timeline?.id, revision: dataRef.current!.timeline?.revision, connected: workbenchReady && online && auth === true && !loading,
      projectFps: dataRef.current.projectFormatVersion === 6 ? dataRef.current.timeline?.fps : undefined,
      exportSettings: exportSettings.controller!.getSettings(`${currentProject.current}:${projectEpoch.current}`), settingsVersion: exportSettings.controller!.getVersion(`${currentProject.current}:${projectEpoch.current}`),
      exportRange: exportRange.controller!.getRange(`${currentProject.current}:${projectEpoch.current}`), rangeVersion: exportRange.controller!.getVersion(`${currentProject.current}:${projectEpoch.current}`),
      deliveryName: deliveryName.controller!.getName(`${currentProject.current}:${projectEpoch.current}`), deliveryNameVersion: deliveryName.controller!.getVersion(`${currentProject.current}:${projectEpoch.current}`) };
  }
  const exportCheckView = exportCheckContext();
  const exportPreflight = useExportPreflight({ ...exportCheckView, getContext: exportCheckContext, visible: workbenchReady && showDelivery && !showExports,
    read: (input: Record<string, unknown>, options?: Parameters<typeof rpc>[2]) => rpc('timeline.export.preflight', input, options as never),
    readCapabilities: (input: Record<string, unknown>, options?: Parameters<typeof rpc>[2]) => rpc('timeline.export.capabilities', input, options as never), onUnauthorized: () => setAuth(false) } as unknown as Parameters<typeof useExportPreflight>[0]) as unknown as ExportPreflightRuntime;
  const canOpenExport = Boolean(data.project && timeline?.id && !loading);
  const canCheckExport = Boolean(canOpenExport && Number.isSafeInteger(timeline!.revision) && timeline!.revision > 0 && online && auth === true && !deliveryName.error && !exportRange.error && (!localDelivery.state.baselineConflict && !localDelivery.state.candidate));
  const pendingTimelineExport = activePending.some(entry => entry.key === 'timeline:render:export') || (localDelivery.state.pending);
  // Opening export checks a retained intent exactly once. The read-only check
  // never renders; only an accepted receipt is adopted through the original
  // request replay, which cannot create a second export.
  useEffect(() => {
    const state = localDeliveryRef.current?.state, intent = state?.intent;
    if (!showDelivery) { pendingExportCheckFlight.current = null; setPendingExportCheck(null); return; }
    if (showExports || !workbenchReady || !online || auth !== true || loading || state?.busy || state?.phase === 'loading' ||
        (state?.projectId && currentProject.current && state.projectId !== currentProject.current)) return;
    // An already accepted intent is history, not a fresh query result. Opening
    // export starts at step 1 so "重新导出"/"再导出一份" can prepare a new
    // intent; the previous result stays in export history. Only a pending intent
    // resolved by this open's check adopts its result once.
    if (intent?.outcome.status === 'accepted') return;
    if (!intent || intent.outcome.status !== 'pending') {
      if (!intent) { pendingExportCheckFlight.current = null; setPendingExportCheck(null); }
      return;
    }
    if (pendingExportCheckFlight.current === intent.intentId) return;
    void runPendingExportCheck(intent.intentId);
  }, [showDelivery, showExports, workbenchReady, online, auth, loading,
    localDelivery.state.busy, localDelivery.state.phase, localDelivery.state.intent?.intentId,
    localDelivery.state.intent?.outcome.status]);
  // Closing the export dialog does not cancel an accepted export. A queued or
  // running attempt keeps its result view so reopening shows the live progress;
  // only a terminal success/failure/cancellation starts the next visit at step 1.
  const exportDialogWasOpen = useRef(showDelivery);
  const resetExportAttemptView = () => {
    setDeliveryAttempt(null);
    exportPreflight.controller.resetReview();
    sampleExportPreflight.controller.resetReview();
    setDeliveryReviewVersion(value => value + 1);
  };
  useEffect(() => {
    const wasOpen = exportDialogWasOpen.current;
    exportDialogWasOpen.current = showDelivery;
    const attempt = deliveryAttempt, projectId = data.project?.id;
    const record = attempt && attempt.projectId === projectId ? data.exports.find(item => item.id === attempt.id) : null;
    const running = Boolean(attempt && (!record || ['queued', 'running', 'pending', 'submitting'].includes(String(record.status))));
    if (!showDelivery) {
      if ((!wasOpen && !attempt) || running) return;
      resetExportAttemptView();
      return;
    }
    if (!wasOpen && attempt && !running) resetExportAttemptView();
  }, [showDelivery, deliveryAttempt?.id, data.project?.id, data.exports]);
  const [exportPreviewAttempt, setExportPreviewAttempt] = useState<{scope: string; timelineId: string; contextKey: string | null; input: Record<string, unknown>; submitting: boolean; exportId: string | null; receipt: unknown} | null>(null);
  const [sampleRangeDraft, setSampleRangeDraft] = useState<DraftRangeInput | null>(null);
  const sampleRangeDraftRef = useRef(sampleRangeDraft);
  sampleRangeDraftRef.current = sampleRangeDraft;
  function sampleExportContext(): Record<string, unknown> & {scope: string} {
    const base = exportCheckContext(), draft = sampleRangeDraftRef.current?.scope === base.scope ? sampleRangeDraftRef.current : null;
    const range = draft && /^\d+$/.test(draft.startText) && /^\d+$/.test(draft.endText) ? { startFrame: Number(draft.startText), endFrame: Number(draft.endText) } : null;
    return { ...base, exportRange: isExportPreviewRange(range, dataRef.current!.timeline?.durationFrames as number) ? range : null, rangeVersion: draft?.version || 0 };
  }
  function sampleExportContextKey(): string { return exportPreviewContextKey({ ...sampleExportContext(), scope: `${exportCheckContext().scope}:${editorSession.current}` } as unknown as Parameters<typeof exportPreviewContextKey>[0], dataRef.current!.timeline as never, dataRef.current!.assets as never); }
  function chooseSampleExportRange(draft: DraftRangeInput): void {
    if (!exportRangeContext().enabled || localDelivery.state.busy || pendingTimelineExport) return;
    const next = { ...draft, scope: exportCheckContext().scope, version: (sampleRangeDraftRef.current?.version || 0) + 1 };
    sampleRangeDraftRef.current = next; setSampleRangeDraft(next);
  }
  function selectSampleExportRange(): void {
    const range = suggestedExportPreviewRange(dataRef.current!.timeline?.durationFrames as number, playbackClock.getSnapshot() ?? viewRef.current!.editing.playhead, exportRange.value as never);
    if (range) chooseSampleExportRange({ startText: String(range.startFrame), endText: String(range.endFrame) } as DraftRangeInput);
  }
  const sampleExportView = sampleExportContext();
  const sampleExportPreflight = useExportPreflight({ ...sampleExportView, getContext: sampleExportContext, visible: workbenchReady && showDelivery && !showExports,
    read: (input: Record<string, unknown>, options?: Parameters<typeof rpc>[2]) => rpc('timeline.export.preflight', input, options as never),
    readCapabilities: (input: Record<string, unknown>, options?: Parameters<typeof rpc>[2]) => rpc('timeline.export.capabilities', input, options as never), onUnauthorized: () => setAuth(false) } as unknown as Parameters<typeof useExportPreflight>[0]) as unknown as ExportPreflightRuntime;
  async function generateSampleExport(): Promise<void> {
    if (!workbenchReady || !showDelivery || showExports || !exportRangeContext().enabled || isBusy('timeline:render:export') || localDeliveryRef.current?.state.busy || pendingTimelineExport || dirtyRef.current || timelineFormatRef.current?.controller.hasUnsaved()) return;
    const captured = context(), choice = panelIntent.current, controller = sampleExportPreflight.controller;
    if (sampleRangeDraftRef.current?.scope !== exportCheckContext().scope) selectSampleExportRange();
    if (!isExportPreviewRange(sampleExportContext().exportRange as never, dataRef.current!.timeline?.durationFrames as number)) return;
    const sampleKey = sampleExportContextKey();
    const stillCurrent = () => isCurrent(captured) && choice === panelIntent.current && sampleKey === sampleExportContextKey() && !dirtyRef.current && !timelineFormatRef.current?.controller.hasUnsaved();
    controller.setContext(sampleExportContext());
    await controller.check();
    if (!stillCurrent()) return;
    const checked = controller.getState();
    if (!checked.binding || checked.attempted || !['ready', 'incomplete'].includes(checked.phase)) return;
    await renderTimeline('export', checked.binding, undefined, true);
  }
  function clipLoudnessContext(): TimelineClipLoudnessContext | undefined {
    const saved = dataRef.current!.timeline, workspaceScope = editorSession.current, editing = viewRef.current!.editing;
    const clip = saved?.clips.find(item => item.id === editing.selectedClipId);
    const readable = !clip?.assetId || projectMedia.canRead(dataRef.current!.assets.find(asset => asset.id === clip.assetId));
    return { ...savedClipLoudnessFields(saved, dataRef.current!.assets, editing.selectedClipId),
      scope: workspaceScope === null ? null : `${currentProject.current}:${projectEpoch.current}:${workspaceScope}`,
      projectId: projectSessionReady() && dataRef.current!.project?.id === currentProject.current ? currentProject.current : null,
      executionScope: `${navigationEpoch.current}:${panelIntent.current}:${clipLoudnessEpoch.current}:${inspectorEpoch}`,
      sourceIdentity: timelineAudioPreviewSourceIdentity(saved, dataRef.current!.assets),
      connected: readable && projectSessionReady() && workspaceScope !== null && online && auth === true && !loading,
      visible: workbenchReady && viewRef.current!.activeMode === 'editing' && !editing.quickAssetId && rightDockTab === 'properties' && propertiesPage === 'inspector' && panelVisible('inspector') && !previewAssetRef.current && !comparisonIdRef.current && !webSettingsOpen,

      hasUnsavedDrafts: inspectorDirty || formatDirty || Boolean(clipDraftRef.current?.hasUnsaved() || clipDraftRef.current?.getState().candidate || subtitlesRef.current?.controller.hasUnsaved() || timelineFormatRef.current?.controller.hasUnsaved()),
      pending: timelineBusy || isBusy('timeline:mutation') };
  }
  function timelineMixLoudnessContext(): TimelineMixLoudnessContext {
    const workspaceScope = editorSession.current, saved = dataRef.current!.timeline;
    const readable = timelineAudioMediaReadable(saved, dataRef.current!.assets, projectMedia.canRead);
    return { scope: workspaceScope === null ? null : `${currentProject.current}:${projectEpoch.current}:${workspaceScope}`,
      projectId: projectSessionReady() && dataRef.current!.project?.id === currentProject.current ? currentProject.current : null,
      timelineId: saved?.id || null, revision: saved?.revision || null, durationFrames: saved?.durationFrames || 0,
      sourceIdentity: timelineAudioPreviewSourceIdentity(saved, dataRef.current!.assets),
      executionScope: `${navigationEpoch.current}:${panelIntent.current}:${viewRef.current!.activeMode}`,
      connected: readable && projectSessionReady() && workspaceScope !== null && online && auth === true && !loading,
      visible: workbenchReady && showDelivery && !showExports,

      hasUnsavedDrafts: clipDirty || subtitleDirty || formatDirty || Boolean(clipDraftRef.current?.hasUnsaved() || clipDraftRef.current?.getState().candidate || subtitlesRef.current?.controller.hasUnsaved() || timelineFormatRef.current?.controller.hasUnsaved()),
      pending: timelineBusy || isBusy('timeline:mutation') };
  }
  const timelineMixLoudness = useTimelineMixLoudness({ context: timelineMixLoudnessContext(), getContext: timelineMixLoudnessContext,
    read: (input: Record<string, unknown>, options?: Parameters<typeof rpc>[2]) => rpc('timeline.loudness.prepare', input, options as never), onUnauthorized: () => setAuth(false) } as unknown as Parameters<typeof useTimelineMixLoudness>[0]) as unknown as TimelineMixLoudnessRuntime;
  const nativePreviewPause = useRef<(() => void) | null>(null), exportPreviewPause = useRef<(() => void) | null>(null), comparisonPreviewPause = useRef<(() => void) | null>(null);
  const registerComparisonPreviewPause = useCallback((pause: (() => void) | null) => { comparisonPreviewPause.current = pause; return () => { if (comparisonPreviewPause.current === pause) comparisonPreviewPause.current = null; }; }, []);
  // Shares the mix card's fences: a saved, connected, visible delivery panel with no unsaved drafts or pending edit.
  function dialogueLoudnessContext(): DialogueLoudnessContext {
    const mix = timelineMixLoudnessContext(), saved = dataRef.current!.timeline, assets = dataRef.current!.assets;
    const used = new Set((saved?.clips ?? []).map(clip => clip.assetId));
    return { ...mix, clips: (saved?.clips ?? []) as unknown as DialogueLoudnessContext['clips'], tracks: (saved?.tracks ?? []) as unknown as DialogueLoudnessContext['tracks'],
      assetHashes: Object.fromEntries(assets.filter(asset => used.has(asset.id) && typeof asset.sha256 === 'string').map(asset => [asset.id, asset.sha256 as string])) };
  }
  const dialogueLoudness = useDialogueLoudness({ context: dialogueLoudnessContext(), getContext: dialogueLoudnessContext,
    read: (input: Record<string, unknown>, options?: Parameters<typeof rpc>[2]) => rpc('timeline.clip.loudness', input, options as never),
    apply: (gains: { clipId: string; gain: number }[], expectedRevision: number) => applyDialogueGains(gains, expectedRevision),
    onUnauthorized: () => setAuth(false) } as unknown as Parameters<typeof useDialogueLoudness>[0]) as unknown as DialogueLoudnessView;
  function setComparisonId(id: string | null): void {
    if (id && (!projectSessionReady() || dataRef.current!.project?.id !== currentProject.current ||
      dataRef.current!.shots.filter(shot => shot.id === id && shot.projectId === currentProject.current).length !== 1)) return;
    clipLoudnessEpoch.current++;
    comparisonIdRef.current = id;
    comparisonPreviewPause.current?.();
    if (id) { audioPreview.controller!.revoke(); nativePreviewPause.current?.(); exportPreviewPause.current?.(); }
    updateComparisonId(id);
  }
  function comparisonContext(): ComparisonContext {
    const state = dataRef.current, workspaceScope = editorSession.current;
    return { scope: workspaceScope === null ? null : `${currentProject.current}:${projectEpoch.current}:${workspaceScope}`,
      projectId: currentProject.current,
      connected: projectSessionReady() && state.project?.id === currentProject.current && online && auth === true && !loading,
      visible: Boolean(comparisonIdRef.current && workbenchReady && !webSettingsOpen),
      shot: state.shots.find(shot => shot.id === comparisonIdRef.current) || null, versions: state.versions as never[], assets: state.assets as never[] };
  }
  function useComparedVersion(binding: ComparisonBinding): unknown {
    const current = comparisonContext();
    if (!comparisonCurrent(binding, current) || isBusy(`version:${binding.shotId}`)) return;
    return selectVersion(current.shot as AppShot, binding.versionId);
  }
  function beforeMainPreviewPlay(): void {
    if (comparisonIdRef.current) { nativePreviewPause.current?.(); return; }
    comparisonPreviewPause.current?.(); exportPreviewPause.current?.();
  }
  function beforeExportPreviewPlay(): void {
    if (comparisonIdRef.current) { exportPreviewPause.current?.(); return; }
    comparisonPreviewPause.current?.(); audioPreview.controller!.revoke(); nativePreviewPause.current?.();
  }
  function beforeTimelineAudioPlay(): void {
    if (comparisonIdRef.current) { audioPreview.controller!.revoke(); return; }
    comparisonPreviewPause.current?.(); exportPreviewPause.current?.(); nativePreviewPause.current?.();
  }
  const registerExportPreviewPause = useCallback((pause: (() => void) | null) => { exportPreviewPause.current = pause; return () => { if (exportPreviewPause.current === pause) exportPreviewPause.current = null; }; }, []);
  const registerNativePreviewPause = useCallback((pause: (() => void) | null) => { nativePreviewPause.current = pause; return () => { if (nativePreviewPause.current === pause) nativePreviewPause.current = null; }; }, []);
  function soundAuditionContext(): TimelineAudioPreviewContext {
    const workspaceScope = editorSession.current, saved = dataRef.current!.timeline, editing = viewRef.current!.editing;
    const readable = timelineAudioMediaReadable(saved, dataRef.current!.assets, projectMedia.canRead);
    return { scope: workspaceScope === null ? null : `${currentProject.current}:${projectEpoch.current}:${workspaceScope}`,
      executionScope: `${navigationEpoch.current}:${viewRef.current!.activeMode}:${editing.previewKind}:${editing.selectedClipId}:${editing.quickAssetId}`,
      projectId: projectSessionReady() && dataRef.current!.project?.id === currentProject.current ? currentProject.current : null,
      timelineId: saved?.id || null, revision: saved?.revision || null, durationFrames: saved?.durationFrames || 0,
      sourceIdentity: timelineAudioPreviewSourceIdentity(saved, dataRef.current!.assets),
      connected: readable && projectSessionReady() && workspaceScope !== null && online && auth === true && !loading,
      visible: workbenchReady && workspaceMode === 'editing' && previewKind === 'timeline' && panelVisible('canvas') && !previewAsset && !comparisonIdRef.current,
       hasUnsavedDrafts: clipDirty || subtitleDirty || formatDirty || Boolean(clipDraftRef.current?.getState().candidate) };
  }
  const audioPreview = useTimelineAudioPreview({ ...(nativeAudioAdmission ? { nativeAdmission: nativeAudioAdmission } : {}), context: soundAuditionContext(), getContext: soundAuditionContext,
    readPlan: (input: Record<string, unknown>, options?: Parameters<typeof rpc>[2]) => rpc('timeline.audioPreview.plan', input, options as never),
    readContinuousPlan: (input: Record<string, unknown>, options?: Parameters<typeof rpc>[2]) => rpc('timeline.audioPreview.continuousPlan', input, options as never),
    onExplicitPosition: setPlayhead, onBeforePlay: beforeTimelineAudioPlay } as unknown as Parameters<typeof useTimelineAudioPreview>[0]) as unknown as ReturnType<typeof useTimelineAudioPreview>;
  function readTimelineLoudnessRecoveryScope(): string | null {
    return timelineLoudnessApplyRecoveryScope(projectEntryIdentityRef.current!.getState().identityBlocked ? null : preferenceScope.current) as string | null;
  }
  const timelineLoudnessApply = useTimelineLoudnessApply({
    nativeCloseRegistry: nativeCloseRegistry.current,
    getRecoveryScope: readTimelineLoudnessRecoveryScope,
    getObservation: () => timelineMixLoudnessViewState(timelineMixLoudness.controller!.getState(), timelineMixLoudnessContext()),
    confirm, createRequestId: requestId,
    submit: (intent: never, canExecute: never) => submitTimelineLoudnessApply(intent, canExecute, {
      mutate: mutateTimeline, isDurable: isDurableEditOperation,
      isPending: (projectId: string | null) => (tasksRef.current!.blocked as unknown as (projectId: string | null, lane?: string) => boolean)(projectId, 'timeline:mutation'), acknowledged: isTimelineMutationResponse,
    } as never),
  } as unknown as Parameters<typeof useTimelineLoudnessApply>[0]);
  timelineLoudnessApplyRef.current = timelineLoudnessApply;
  const effectivePlayhead = timelineAudioPreviewPosition(audioPreview, playhead);
  const seekTimelineSound = (frame: number) => seekTimelineAudioPreview(audioPreview, frame, setPlayhead);
  function exportSamplePeakContext(): Record<string, unknown> {
    const workspaceScope = editorSession.current;
    return { scope: workspaceScope === null ? null : `${currentProject.current}:${projectEpoch.current}:${workspaceScope}`,
      projectId: projectSessionReady() && dataRef.current!.project?.id === currentProject.current ? currentProject.current : null,
      executionScope: `${navigationEpoch.current}:${panelIntent.current}:${viewRef.current!.activeMode}`,
      connected: projectSessionReady() && workspaceScope !== null && online && auth === true && !loading,
      visible: workbenchReady && showDelivery && showExports,
      exports: dataRef.current!.exports, assets: dataRef.current!.assets.filter(asset => projectMedia.canRead(asset)) };
  }
  const exportSamplePeak = useExportSamplePeak({ context: exportSamplePeakContext(), getContext: exportSamplePeakContext,
    isRenderRecord: isTimelineRenderRecord,
    read: (input: Record<string, unknown>, options?: Parameters<typeof rpc>[2]) => rpc('timeline.export.samplePeak', input, options as never), onUnauthorized: () => setAuth(false) } as unknown as Parameters<typeof useExportSamplePeak>[0]) as unknown as ExportSamplePeakRuntime;
  function checkTimelineExport(review?: Record<string, unknown> | null): unknown {
    const current = exportCheckContext();
    if (review && ['scope', 'projectId', 'timelineId', 'revision', 'settingsVersion', 'deliveryNameVersion', 'rangeVersion'].some(key => review[key] !== current[key])) return null;
    if ((localDeliveryRef.current?.controller.getState().baselineConflict || localDeliveryRef.current?.controller.getState().candidate)) return null;
    exportPreflight.controller!.setContext(current);
    return exportPreflight.controller!.check();
  }
  const exportLoudness = useExportLoudness({ context: exportSamplePeakContext(), getContext: exportSamplePeakContext,
    isRenderRecord: isTimelineRenderRecord,
    read: (input: Record<string, unknown>, options?: Parameters<typeof rpc>[2]) => rpc('timeline.export.loudness', input, options as never), onUnauthorized: () => setAuth(false) } as unknown as Parameters<typeof useExportLoudness>[0]) as unknown as ExportSamplePeakRuntime;
  function openTimelineExport(): void {
    if (clipDraftRef.current?.hasPendingComposition()) return;
    markPanelIntent(); setShowTasks(false); setShowImage(false); setShowExports(false); setShowDelivery(true);
    exportPreflight.controller!.setVisible(true);
    // Opening is passive. Only the explicit Check action runs capability/media work.
  }
  const historyState = timelineHistoryState({ projectId: data.project?.id, timeline, history: data.timelineHistory, busy: Boolean(busy['timeline:mutation']), pending: timelinePending, dirty: clipDirty || subtitleDirty, online: online && auth === true && !loading });
  const format5HistoryState = format5 ? format5TimelineHistoryState({
    projectId: data.project?.id,
    history: format5History,
    busy: format5SessionBusy || format5BoardBusy,
    dirty: workspaceMode === 'canvas' ? inspectorDirty : (clipDirty || subtitleDirty),
    online: online && auth === true && !loading,
  }) : historyState;
  const format5HistorySource = format5 && format5History && timeline ? {
    projectId: data.project?.id, timelineId: timeline.id, revision: timeline.revision,
    cursor: format5HistoryState.canUndo ? Math.max(1, format5History.position) : 0,
    length: (format5HistoryState.canUndo ? Math.max(1, format5History.position) : 0) + (format5HistoryState.canRedo ? 1 : 0),
    canUndo: format5HistoryState.canUndo,
    canRedo: format5HistoryState.canRedo,
    undoEntry: format5HistoryState.canUndo ? {id: format5History.undo?.actionId ?? 'format5-undo', operation: format5History.undo?.operation ?? ''} : null,
    redoEntry: format5HistoryState.canRedo ? {id: format5History.redo?.actionId ?? 'format5-redo', operation: format5History.redo?.operation ?? ''} : null,
  } : null;
  const getFormat5SplitStateAt = (frame: number) => timelineSplitState({ projectId: data.project?.id, timeline,
    history: format5HistorySource, busy: format5SessionBusy, pending: false, dirty: clipDirty || subtitleDirty,
    online: online && auth === true && !loading, selectedClipId: propertiesPage === 'subtitle' ? null : selectedClipId,
    playhead: frame, mode: workspaceMode });
  const format5SplitState = format5 ? getFormat5SplitStateAt(effectivePlayhead) : null;
  const frameChange = aspectChange && frame && aspectChange.scope === frame.scope && aspectChange.timelineId === frame.timelineId && aspectChange.revision === frame.revision ? aspectChange : null;
  const frameUndoEntry = frameChange && aspectFrameUndoEntry(frameChange, frame, data.timelineHistory);
  const frameSuggestion = aspectSuggestion && frame && aspectSuggestion.scope === frame.scope && aspectSuggestion.ratio !== frame.ratio ? aspectSuggestion : null;
  const aspectFrame: AspectFrameView | undefined = frame ? {
    ratio: frame.ratio, shortEdge: frame.shortEdge, disabled: !online || Boolean(busy['timeline:mutation']),
    onSelect: ratio => void selectAspectFrame(frame, ratio),
    error: aspectError?.scope === frame.scope ? aspectError.message : null,
    changed: frameChange ? {
      ...frameChange, undoDisabled: !historyState.canUndo || !frameUndoEntry || aspectFrameHasDrafts(),
      onDismiss: () => setAspectChange(null),
      onUndo: () => {
        if (!frameUndoEntry || aspectFrameHasDrafts()) return;
        const canExecute = () => frameUndoEntry === aspectFrameUndoEntry(frameChange, readAspectFrame(), dataRef.current.timelineHistory) && !aspectFrameHasDrafts();
        if (canExecute()) void changeTimelineHistory('undo', frameChange.revision, canExecute);
      },
    } : null,
    suggestion: frameSuggestion ? {
      ratio: frameSuggestion.ratio, onKeep: () => setAspectSuggestion(null),
      onChange: () => void selectAspectFrame(frame, frameSuggestion.ratio),
    } : null,
  } : undefined;
  const getSplitStateAt = (frame: number) => timelineSplitState({ projectId: data.project?.id, timeline, history: data.timelineHistory, busy: Boolean(busy['timeline:mutation']), pending: timelinePending, dirty: clipDirty || subtitleDirty, online: online && auth === true && !loading, selectedClipId: propertiesPage === 'subtitle' ? null : selectedClipId, playhead: frame, mode: workspaceMode });
  const splitState = getSplitStateAt(effectivePlayhead);
  function format5Session(): Format5EditSession {
    format5SessionRef.current ??= new Format5EditSession(format5Rpc, () => currentProject.current, format5LostDeps());
    return format5SessionRef.current;
  }
  function format5Rpc(operation: string, input: unknown): Promise<unknown> {
    const owner = context();
    return refreshOnSequenceEditNoop(rpc(operation, input), () => format5RefreshAfterNoop(owner));
  }
  async function format5RefreshAfterNoop(owner: CapturedContext): Promise<void> {
    if (!isCurrent(owner)) return;
    await refresh(owner.projectId);
    if (isCurrent(owner)) await Promise.all([format5RefreshHistory(), format5LoadBoard()]);
  }
  async function format5RefreshHistory(): Promise<void> {
    const projectId = currentProject.current, epoch = projectEpoch.current;
    if (!projectId) return;
    const view = await format5Session().history();
    if (currentProject.current === projectId && projectEpoch.current === epoch && isSequenceTimelineFormat(dataRef.current.projectFormatVersion)) {
      updateFormat5History(view ? {...view, projectId} : null);
    }
  }
  useEffect(() => {
    if (!format5 || !data.project?.id) { updateFormat5History(null); return; }
    let cancelled = false;
    const projectId = data.project.id, epoch = projectEpoch.current;
    void (async () => {
      const view = await format5Session().history();
      if (!cancelled && currentProject.current === projectId && projectEpoch.current === epoch && isSequenceTimelineFormat(dataRef.current.projectFormatVersion)) {
        updateFormat5History(view ? {...view, projectId} : null);
      }
    })();
    return () => { cancelled = true; };
  }, [format5, data.project?.id, timeline?.id, timeline?.revision, lastSync]);
  function format5ClipName(clipId: string): string {
    const clip = dataRef.current.timeline?.clips.find(item => item.id === clipId);
    const asset = dataRef.current.assets.find(item => item.id === clip?.assetId);
    return clip?.name || asset?.name || '';
  }
  function format5NoticeMessage(command: {kind: string; clipId?: string; trackId?: string}, clipName: string): EditUiNotice | null {
    const id = `format5-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    switch (command.kind) {
      case 'clip-remove': return {id, message: t('editUi.notice.removedFromMainTrack', {name: clipName})};
      case 'clip-split': return {id, message: t('editUi.notice.split', {name: clipName})};
      case 'clip-copy-as-new-shot': return {id, message: t('editUi.notice.copiedAsNewShot', {name: clipName})};
      case 'clip-trim': return {id, message: t('editUi.notice.trimmed', {name: clipName})};
      case 'clip-move': return {id, message: t('editUi.notice.moved', {name: clipName})};
      case 'clip-move-off-track': {
        const track = dataRef.current.timeline?.tracks.find(item => item.id === command.trackId);
        return {id, message: t('editUi.notice.movedOffTrack', {track: track?.name ?? ''})};
      }
      default: return null;
    }
  }
  function format5SavedNotice(clipId: string): EditUiNotice {
    return {id: `format5-saved-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      message: t('editUi.notice.propertiesSaved', {name: format5ClipName(clipId)})};
  }
  /** Locate the clips/subtitles a rejected shared action lists, then show the one
   * reason. Anchor conflicts are actionable only when the affected rows are
   * visible, so this moves the selection and playhead to the first of them. */
  function format5LocateAffected(ids: readonly string[]): boolean {
    const timeline = dataRef.current.timeline as unknown as {clips?: readonly {id: string; startFrame: number}[],
      subtitles?: {cues?: readonly {id: string; startFrame: number}[]}} | null | undefined;
    for (const id of ids) {
      const cue = timeline?.subtitles?.cues?.find(item => item.id === id);
      if (!cue) continue;
      void openSubtitle(cue.id);
      updateView('editing', {playhead: cue.startFrame});
      return true;
    }
    for (const id of ids) {
      const clip = timeline?.clips?.find(item => item.id === id);
      if (!clip) continue;
      void selectClip(clip.id, false);
      updateView('editing', {playhead: clip.startFrame});
      return true;
    }
    return false;
  }
  function clearFormat5ConflictToast(): void {
    setToast(current => current?.conflictIds?.length ? null : current);
  }
  function format5LocateSubtitleCue(cueId: string, startFrame: number): void {
    const live = dataRef.current.timeline?.subtitles?.cues?.find(item => item.id === cueId);
    if (live) {
      void openSubtitle(live.id);
      updateView('editing', {playhead: live.startFrame});
      return;
    }
    updateView('editing', {playhead: startFrame});
  }
  function notifyFormat5CommandFailure(
    result: {readonly code?: string; readonly ids?: readonly string[]; readonly reason?: string;
      readonly dialogueConflict?: SequenceDialogueConflict},
    fallbackKey: (code: string | undefined, reason?: string) => string = format5CommandErrorMessageKey,
    options?: {readonly copying?: boolean},
  ): void {
    if (isSequenceEditNoop(result)) return;
    if (result.code === 'SEQUENCE_EDIT_ANCHOR_CONFLICT' && result.reason !== 'MAIN_TRACK_CLIP_REQUIRED') {
      const presentation = format5AnchorConflictPresentation(
        result.ids,
        dataRef.current.timeline as never,
        dataRef.current.assets as never,
        t as never,
      );
      setToast({
        message: presentation.message,
        type: 'error',
        time: Date.now(),
        ...(presentation.highlightIds.length ? {conflictIds: presentation.highlightIds} : {}),
      });
      return;
    }
    if (result.code === 'SEQUENCE_EDIT_DIALOGUE_CONFLICT') {
      const presentation = format5DialogueConflictPresentation(
        result.dialogueConflict,
        dataRef.current.timeline as never,
        t as never,
        {copying: options?.copying},
      );
      const locateCue = presentation.locateCue;
      setToast({
        message: presentation.message,
        type: 'error',
        time: Date.now(),
        ...(presentation.highlightIds.length ? {conflictIds: presentation.highlightIds} : {}),
        ...(locateCue ? {action: {label: t('editUi.error.locateSubtitle'), onClick: () => { format5LocateSubtitleCue(locateCue.cueId, locateCue.startFrame); }}} : {}),
      });
      return;
    }
    notify(t(fallbackKey(result.code, result.reason) as never), 'error');
  }
  function notifyFormat5Failure(result: {readonly code: string; readonly ids?: readonly string[]; readonly reason?: string;
    readonly dialogueConflict?: SequenceDialogueConflict}): void {
    if (isSequenceEditNoop(result)) return;
    if (result.code === 'SEQUENCE_EDIT_ANCHOR_CONFLICT' || result.code === 'SEQUENCE_EDIT_DIALOGUE_CONFLICT') {
      notifyFormat5CommandFailure(result, format5PanelErrorKey);
      return;
    }
    if (result.ids?.length) format5LocateAffected(result.ids);
    notify(t(format5PanelErrorKey(result.code, result.reason) as never), 'error');
  }
  /** One UI-E3 action: preview + commit a shared intent family (FR-A properties,
   * FR-B subtitles), one undo bar, same refresh as the TS commands. */
  async function format5RunPayload(payload: Readonly<Record<string, unknown>>, notice: EditUiNotice | null): Promise<SequenceOutcome | null> {
    if (format5SessionBusy) return null;
    setFormat5SessionBusy(true);
    try {
      const result = await format5Session().runPayload(payload);
      if (!result.ok) {
        if (isSequenceEditNoop(result)) return result;
        notifyFormat5Failure(result); return null;
      }
      clearFormat5ConflictToast();
      if (notice) {setFormat5Notice(notice); setFormat5NoticeActionId(result.actionId);}
      await refresh(currentProject.current);
      await format5RefreshHistory();
      return result;
    } finally {setFormat5SessionBusy(false);}
  }
  function format5PropertiesAction(intent: ReturnType<typeof format5PropertiesIntent>, notice: EditUiNotice | null): Promise<SequenceOutcome | null> {
    return format5RunPayload({propertiesIntent: intent}, notice);
  }
  /** The clip draft controller acknowledges a save against the live timeline
   * record; read it once after the shared commit rather than trusting a stale
   * render (a concurrent refresh may have been discarded). */
  async function format5SavedTimeline(): Promise<unknown> {
    const projectId = currentProject.current;
    if (!projectId) return null;
    try { return ((await rpc('project.get', {projectId})) as {timeline?: unknown})?.timeline ?? null; }
    catch { return null; }
  }
  async function format5RunPolicy(command: Parameters<Format5EditSession['run']>[0]): Promise<SequenceOutcome | null> {
    if (format5SessionBusy) return null;
    setFormat5SessionBusy(true);
    try {
      const result = await format5Session().run(command);
      if (!result.ok) {
        if (isSequenceEditNoop(result)) return result;
        notifyFormat5CommandFailure(result); return null;
      }
      clearFormat5ConflictToast();
      const clipName = format5ClipName(('clipId' in command ? command.clipId : undefined) ?? '');
      const notice = format5NoticeMessage(command as never, clipName);
      if (notice) {setFormat5Notice(notice); setFormat5NoticeActionId(result.actionId);}
      await refresh(currentProject.current);
      await format5RefreshHistory();
      return result;
    } finally {setFormat5SessionBusy(false);}
  }
  async function format5RemoveTimelineClip(clipId: string): Promise<unknown> {
    if (!format5) return null;
    const result = await format5RunPolicy({kind: 'clip-remove', clipId} as never);
    if (result?.ok) setSelectedClipId(null);
    return result?.ok ? result : null;
  }
  async function format5SplitTimelineClip(): Promise<unknown> {
    if (!format5) return null;
    const latest = timelineSplitState({ projectId: currentProject.current, timeline: dataRef.current.timeline,
      history: format5HistorySource, busy: format5SessionBusy, pending: false,
      dirty: clipDirty || subtitleDirty, online: online && auth === true && !loading,
      selectedClipId: propertiesPage === 'subtitle' ? null : viewRef.current!.editing.selectedClipId,
      playhead: playbackClock.getSnapshot() ?? timelineAudioPreviewPosition(audioPreview, viewRef.current!.editing.playhead),
      mode: viewRef.current!.activeMode });
    if (!latest.canSplit) return null;
    const clip = dataRef.current.timeline?.clips.find(item => item.id === latest.clipId);
    if (!clip) return null;
    audioPreview.controller!.revoke();
    return format5RunPolicy(format5SplitCommand(clip.id, (latest.atFrame as number) - clip.startFrame) as never);
  }
  const previewFormat5DropConflict = useCallback((target: Format5DragPreviewTarget, signal: AbortSignal) => {
    const state = dataRef.current;
    const timelineNow = state.timeline;
    if (
      !isSequenceTimelineFormat(state.projectFormatVersion)
      || !timelineNow
      || currentProject.current !== target.projectId
      || timelineNow.revision !== target.revision
      || !online
      || auth !== true
      || loading
      || format5SessionBusy
    ) {
      return Promise.resolve(null);
    }
    return previewFormat5DragConflict(rpc, target, timelineNow as never, signal);
  }, [online, auth, loading, format5SessionBusy]);
  async function format5MoveTimelineClip(clipId: string, trackId: string, startFrame: number): Promise<boolean> {
    if (!format5 || format5SessionBusy) return true;
    const timelineNow = dataRef.current.timeline, clip = timelineNow?.clips.find(item => item.id === clipId);
    if (!timelineNow || !clip) return true;
    const mainTrackId = (timelineNow as unknown as {mainTrack?: {trackId?: string}}).mainTrack?.trackId ?? null;
    const source = (clip as unknown as {sequenceSource?: {nodeId?: string; segmentGroupId?: string}}).sequenceSource;
    setFormat5SessionBusy(true);
    try {
      let command = trackId === mainTrackId && mainTrackId !== null
        ? format5MoveCommand(clipId, (() => {
            const sorted = timelineNow.clips.filter(item => item.trackId === mainTrackId && item.id !== clipId)
              .sort((left, right) => left.startFrame - right.startFrame);
            return sorted.find(item => item.startFrame > startFrame)?.id ?? null;
          })())
        : format5MoveOffTrackCommand(clipId, trackId, startFrame);
      const request = {clipId, nodeId: source?.nodeId ?? '', segmentGroupId: source?.segmentGroupId ?? '',
        targetTrackId: trackId, targetStartFrame: startFrame, timelineRevision: timelineNow.revision};
      const result = await format5Session().requestMove(command as never, request as never);
      if ('needsCopy' in result) {setFormat5CopyRequest(format5Session().copyRequest); return true;}
      if (!result.ok) {notifyFormat5CommandFailure(result); return !('unconfirmed' in result);}
      clearFormat5ConflictToast();
      setFormat5Notice(format5NoticeMessage(command as never, format5ClipName(clipId))); setFormat5NoticeActionId(result.actionId);
      setSelectedClipId(clipId); setPlayhead(startFrame);
      await refresh(currentProject.current); await format5RefreshHistory();
      return true;
    } finally {setFormat5SessionBusy(false);}
  }
  async function format5ConfirmCopy(): Promise<unknown> {
    if (format5SessionBusy) return null;
    setFormat5SessionBusy(true);
    try {
      const result = await format5Session().confirmCopy();
      setFormat5CopyRequest(null);
      if (!result.ok) {notifyFormat5CommandFailure(result); return null;}
      clearFormat5ConflictToast();
      setFormat5Notice({id: `format5-${Date.now()}`, message: t('editUi.notice.moved', {name: format5ClipName(format5CopyRequest?.clipId ?? '')})}); setFormat5NoticeActionId(result.actionId);
      await refresh(currentProject.current); await format5RefreshHistory();
      return result;
    } finally {setFormat5SessionBusy(false);}
  }
  function format5CancelCopy(): void {format5Session().cancelCopy(); setFormat5CopyRequest(null);}
  async function format5ChangeHistory(direction: 'undo' | 'redo'): Promise<unknown> {
    if (!format5 || format5SessionBusy) return null;
    setFormat5SessionBusy(true);
    try {
      const view = await format5Session().history();
      if (!view) return null;
      updateFormat5History(view);
      // D5 minimal guard: a Mio action is not part of the user undo stack. Keep
      // it intact and tell the user to undo it from Mio until MT-4 adds the
      // separate cursor/conflict rules. Redo has no such constraint.
      if (direction === 'undo' && format5UserUndoBlocked(view)) {
        notify(t('editUi.error.mioUndoBlocked'), 'warning');
        return null;
      }
      const result = direction === 'undo' ? await format5Session().undo(view) : await format5Session().redo(view);
      if (!result.ok) {notifyFormat5CommandFailure(result); return null;}
      clearFormat5ConflictToast();
      setFormat5Notice(null); setFormat5NoticeActionId(null);
      await Promise.all([refresh(currentProject.current), format5RefreshHistory(), format5LoadBoard()]);
      return result;
    } finally {
      setFormat5SessionBusy(false);
    }
  }
  async function format5TrackAdd(kind: 'video' | 'audio'): Promise<unknown> {
    if (!format5 || format5SessionBusy) return null;
    setFormat5SessionBusy(true);
    try {
      const trackId = crypto.randomUUID();
      const result = await format5Session().runTrack({side: 'timeline', operation: {kind: 'track-structure',
        edit: {kind: 'add', trackId, trackKind: kind}}});
      if (!result.ok) {notifyFormat5CommandFailure(result); return null;}
      clearFormat5ConflictToast();
      const notice: EditUiNotice = {id: `format5-track-${trackId}`, message: t('editUi.notice.trackAdded', {
        kind: t(kind === 'video' ? 'timeline.view.videoTrack' : 'timeline.view.audioTrack')})};
      setFormat5Notice(notice); setFormat5NoticeActionId(result.actionId);
      await refresh(currentProject.current); await format5RefreshHistory();
      return result;
    } finally {setFormat5SessionBusy(false);}
  }
  async function format5TrackUpdate(trackId: string, patch: Record<string, unknown>): Promise<unknown> {
    if (!format5 || format5SessionBusy) return null;
    setFormat5SessionBusy(true);
    try {
      const result = await format5Session().runTrack({side: 'timeline', operation: {kind: 'track-structure',
        edit: {kind: 'update', trackId, patch: patch as never}}});
      if (!result.ok) {notifyFormat5CommandFailure(result); return null;}
      clearFormat5ConflictToast();
      setFormat5Notice({id: `format5-track-${trackId}`, message: t('editUi.notice.trackUpdated')});
      setFormat5NoticeActionId(result.actionId);
      await refresh(currentProject.current); await format5RefreshHistory();
      return result;
    } finally {setFormat5SessionBusy(false);}
  }
  function updateTimelineTrack(trackId: string, patch: Record<string, unknown>): unknown {
    if (isSequenceTimelineFormat(dataRef.current.projectFormatVersion)) return format5TrackUpdate(trackId, patch);
    return mutateTimeline('timeline.track.update', {trackId, patch});
  }
  function addTimelineTrack(kind: string): unknown {
    if (isSequenceTimelineFormat(dataRef.current.projectFormatVersion)) return format5TrackAdd(kind === 'audio' ? 'audio' : 'video');
    return mutateTimeline('timeline.track.add', {kind});
  }
  async function format5ChooseVersion(clipId: string, choice: {readonly mode: 'follow' | 'locked'; readonly versionId: string | null}): Promise<unknown> {
    return format5RunPolicy(format5VersionCommand(clipId, choice) as never);
  }
  async function format5SaveInspectorClip(clipId: string, patch: Record<string, unknown>): Promise<unknown> {
    const owner = context();
    const timeline = dataRef.current.timeline;
    const clip = timeline?.clips.find(item => item.id === clipId);
    if (!timeline || !clip) return null;
    const mainTrackId = (timeline as unknown as {mainTrack?: {trackId?: string}})?.mainTrack?.trackId ?? null;
    const edit = format5ClipInspectorEdit(clip as unknown as Record<string, unknown>, patch,
      timeline.clips as unknown as Record<string, unknown>[], mainTrackId);
    let result: SequenceOutcome | null;
    switch (edit.kind) {
      case 'properties':
        result = await format5PropertiesAction(edit.intent, format5SavedNotice(clipId));
        break;
      case 'trim': {
        const durationFrames = typeof edit.patch.durationFrames === 'number' ? edit.patch.durationFrames : clip.durationFrames;
        const sourceInFrame = typeof edit.patch.sourceInFrame === 'number' ? edit.patch.sourceInFrame : undefined;
        result = await format5RunPolicy({kind: 'clip-trim', clipId, durationFrames, ...(sourceInFrame === undefined ? {} : {sourceInFrame})} as never);
        break;
      }
      case 'move':
        result = await format5RunPolicy({kind: 'clip-move', clipId, beforeClipId: edit.beforeClipId} as never);
        break;
      case 'move-off-track':
        result = await format5RunPolicy({kind: 'clip-move-off-track', clipId, trackId: edit.trackId, startFrame: edit.startFrame} as never);
        break;
      case 'unsupported':
        notify(t(edit.reason === 'mixed' ? 'editUi.error.FORMAT5_EDIT_MIXED' : 'editUi.error.FORMAT5_EDIT_UNSUPPORTED'), 'warning');
        return null;
    }
    if (!result || !isCurrent(owner)) return null;
    if (!result.ok) return {status: 'not_applied', code: result.code, timeline: dataRef.current.timeline};
    return format5SavedTimeline();
  }
  async function format5RevealShot(clipId: string): Promise<unknown> {
    const clip = dataRef.current.timeline?.clips.find(item => item.id === clipId);
    const nodeId = (clip as unknown as {sequenceSource?: {nodeId?: string}})?.sequenceSource?.nodeId;
    if (!nodeId || workspaceMode === 'canvas' && selectedId === nodeId) return null;
    await changeMode('canvas');
    await inspect(nodeId, 'settings', null, {reveal: true});
    const epoch = projectEpoch.current;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (projectEpoch.current === epoch) void flow.fitView({nodes: [{id: nodeId}], padding: flowFitPadding(canvasFitPadding(.25)), duration: 250, minZoom: .65, maxZoom: 1});
    }));
    return null;
  }
  async function format5UndoNotice(): Promise<unknown> {
    const view = await format5Session().history();
    if (!view?.undo || !format5NoticeActionId || view.undo.actionId !== format5NoticeActionId) {
      setFormat5Notice(null); setFormat5NoticeActionId(null); return null;
    }
    const result = await format5Session().undo(view);
    if (!result.ok) {notifyFormat5CommandFailure(result); return null;}
    clearFormat5ConflictToast();
    setFormat5Notice(null);
    await refresh(currentProject.current); await format5RefreshHistory(); await format5LoadBoard();
    return result;
  }
  /** Copy one main-track clip as a new board shot and main-track clip right after
   * its split group, in one unified history step. */
  async function format5CopyClipAsNewShot(clipId: string): Promise<unknown> {
    const timelineNow = dataRef.current.timeline;
    const clip = timelineNow?.clips.find(item => item.id === clipId);
    const mainTrackId = (timelineNow as {mainTrack?: {trackId?: string}} | null)?.mainTrack?.trackId ?? null;
    if (!clip || !format5 || format5SessionBusy || mainTrackId === null || clip.trackId !== mainTrackId) return null;
    const clipName = format5ClipName(clipId);
    const command = format5CopyAsNewShotCommand(clipId);
    const newClipId = command.kind === 'clip-copy-as-new-shot' ? command.newClipId : null;
    setFormat5SessionBusy(true);
    try {
      const result = await format5Session().run(command as never);
      if (!result.ok) { notifyFormat5CommandFailure(result, format5CommandErrorMessageKey, {copying: true}); return null; }
      clearFormat5ConflictToast();
      const notice = format5NoticeMessage(command as never, clipName);
      if (notice) { setFormat5Notice(notice); setFormat5NoticeActionId(result.actionId); }
      await refresh(currentProject.current);
      await format5RefreshHistory();
      await format5LoadBoard();
      if (newClipId) {
        const created = dataRef.current.timeline?.clips.find(item => item.id === newClipId);
        if (created) { setSelectedClipId(created.id); setPlayhead(created.startFrame); }
      }
      return result;
    } finally { setFormat5SessionBusy(false); }
  }
  /** Mute or unmute a clip's own sound as one saved properties action. */
  async function format5ToggleClipMute(clipId: string, muted: boolean): Promise<unknown> {
    return format5RunPayload({propertiesIntent: {side: 'timeline', operation: {kind: 'clip-properties',
      edits: [{clipId, patch: {muted}}]}}}, null);
  }
  /** Speed UI (F3/F5): run a `speedIntent` through `sequence.preview` + `sequence.commit`. */
  async function format5RunSpeedIntent(intent: SequenceEditSpeedIntent, notice: EditUiNotice | null): Promise<unknown> {
    if (!timelineSpeedEnabled(dataRef.current.timeline) || format5SessionBusy) return null;
    setFormat5SessionBusy(true);
    try {
      const result = await format5Session().runPayload({speedIntent: intent});
      if (!result.ok) {
        notifyFormat5CommandFailure(result, speedPreviewErrorKey);
        return null;
      }
      clearFormat5ConflictToast();
      if (notice) {setFormat5Notice(notice); setFormat5NoticeActionId(result.actionId);}
      await refresh(currentProject.current);
      await format5RefreshHistory();
      speedProcessing.refresh();
      return result;
    } finally {setFormat5SessionBusy(false);}
  }
  async function format5SetClipSpeed(clipId: string, setting: SpeedSetting): Promise<unknown> {
    const clip = dataRef.current.timeline?.clips.find(item => item.id === clipId);
    if (!clip) return null;
    return format5RunSpeedIntent(
      buildClipSpeedIntent(clipId, setting),
      {id: `format5-speed-${Date.now()}`, message: t('speed.notice.updated', {name: format5ClipName(clipId)})},
    );
  }
  async function format5ToggleClipReverse(clipId: string): Promise<unknown> {
    const clip = dataRef.current.timeline?.clips.find(item => item.id === clipId);
    if (!clip) return null;
    const current = settingFromClip(clip);
    const next: SpeedSetting = {...current, direction: current.direction === 'reverse' ? 'forward' : 'reverse'};
    return format5RunSpeedIntent(
      buildClipSpeedIntent(clipId, next),
      {id: `format5-reverse-${Date.now()}`, message: t('speed.notice.reversed', {name: format5ClipName(clipId)})},
    );
  }
  async function format5FreezeTimelineClip(clipId: string): Promise<unknown> {
    const timelineNow = dataRef.current.timeline;
    const clip = timelineNow?.clips.find(item => item.id === clipId);
    if (!timelineNow || !clip) return null;
    const asset = dataRef.current.assets.find(item => item.id === clip.assetId);
    const track = timelineNow.tracks.find(item => item.id === clip.trackId);
    const liveFrame = playbackClock.getSnapshot() ?? effectivePlayhead;
    if (!canFreezeClipAtPlayhead(clip, asset, track?.kind, liveFrame)) {
      notify(t('speed.error.FREEZE_PLAYHEAD_OUTSIDE'), 'error');
      return null;
    }
    return format5RunSpeedIntent(
      buildFreezeFrameIntent(clipId, liveFrame, DEFAULT_FREEZE_DURATION_FRAMES),
      {id: `format5-freeze-${Date.now()}`, message: t('speed.freeze.notice', {name: format5ClipName(clipId)})},
    );
  }
  function openClipSpeedInInspector(clipId: string): void {
    void selectClip(clipId);
    setPropertiesPage('inspector');
    setRightDockTab('properties');
    setPanelOpen('inspector', true, 'editing');
    setRequestedInspectorGroup(current => ({key: 'speed', clipId, version: (current?.version ?? 0) + 1}));
  }
  /** Separate the clip's sound: one intent, one undo step (mute + anchored
   * sound-only clip + optional new audio track are expanded by the server). */
  async function format5SeparateClipSound(clipId: string): Promise<unknown> {
    const clip = dataRef.current.timeline?.clips.find(item => item.id === clipId);
    if (!clip || !format5 || format5SessionBusy) return null;
    const suffix = ` · ${t('clipSound.nameSuffix')}`;
    let stem = String(clip.name ?? '');
    if (stem.length + suffix.length > 200) {
      stem = stem.slice(0, 200 - suffix.length);
      if (/[\uD800-\uDBFF]$/u.test(stem)) stem = stem.slice(0, -1);
    }
    return format5RunPayload({soundIntent: {side: 'timeline', operation: {kind: 'separate-sound', clipId,
      name: `${stem}${suffix}`, trackName: t('clipSound.trackName')}}},
      {id: `format5-sound-${Date.now()}`, message: t('editUi.notice.soundSeparated')});
  }
  /** Start the background «save clip sound as an audio asset» task. */
  async function saveClipAudioAsset(clipId: string): Promise<unknown> {
    const projectId = currentProject.current;
    const clip = dataRef.current.timeline?.clips.find(item => item.id === clipId);
    if (!format5 || !projectId || !clip) return null;
    try {
      const result = await rpc('clip.audio.export', {projectId, requestId: requestId(), clipId,
        outputLocale: locale}) as {id?: string; requestId?: string; source?: {clipName?: string}} | null;
      if (!result?.id) return null;
      setClipAudioToast({projectId, exportId: result.id, clipId,
        clipName: result.source?.clipName || String(clip.name ?? ''), requestId: result.requestId ?? '', token: Date.now()});
      return result;
    } catch (error) {notify(readableError(error), 'error'); return null;}
  }
  /** Retry a failed task under a new request id, replacing the card's target. */
  async function retryClipAudioAsset(target: ClipAudioToastTarget): Promise<unknown> {
    const result = await saveClipAudioAsset(target.clipId) as {id?: string; requestId?: string;
      source?: {clipName?: string}} | null;
    if (result?.id) setClipAudioToast({projectId: target.projectId, exportId: result.id, clipId: target.clipId,
      clipName: result.source?.clipName || target.clipName, requestId: result.requestId ?? '', token: Date.now()});
    return result;
  }
  /** Right-click / Shift+F10 on a timeline clip intentionally preserves the
   * current playhead across formats 3/4/5/6 regardless of `capabilities.speed`
   * so context actions (such as Split or Freeze) stay anchored to the playhead. */
  function openClipContextMenu(clipId: string, point: {readonly x: number; readonly y: number}): void {
    void selectClip(clipId, true, {preservePlayhead: true});
    setClipContextMenu({clipId, x: point.x, y: point.y});
  }
  /** One bounded retry of the retained format-5 envelope, then the normal
   * refresh/notice path; a definite rejection keeps its one reason. */
  async function format5RetryUnconfirmed(): Promise<unknown> {
    const view = format5Unresolved;
    const result = await format5LostRef.current!.retry();
    if (result.ok) {
      setFormat5Notice({id: view?.requestId ?? `format5-retry-${Date.now()}`, message: t('editUi.notice.resultApplied')});
      setFormat5NoticeActionId(null);
      await refresh(currentProject.current);
      await format5RefreshHistory();
      await format5LoadBoard();
      return result;
    }
    if (!result.unconfirmed) notifyFormat5CommandFailure(result);
    return null;
  }
  /** Drop the retained envelope without writing or refreshing. */
  function format5AbandonUnconfirmed(): void {format5LostRef.current!.abandon();}

  async function splitTimelineClip(): Promise<unknown> {
    if (isSequenceTimelineFormat(dataRef.current.projectFormatVersion)) return format5SplitTimelineClip();
    if (currentProject.current !== dataRef.current!.project?.id) return null;
    const latest = timelineSplitState({ projectId: currentProject.current, timeline: dataRef.current!.timeline, history: dataRef.current!.timelineHistory, busy: isBusy('timeline:mutation'), pending: timelinePending, dirty: clipDirty || subtitleDirty, online: online && auth === true && !loading, selectedClipId: propertiesPage === 'subtitle' ? null : viewRef.current!.editing.selectedClipId, playhead: playbackClock.getSnapshot() ?? timelineAudioPreviewPosition(audioPreview, viewRef.current!.editing.playhead), mode: viewRef.current!.activeMode });
    if (!latest.canSplit) return null;
    audioPreview.controller!.revoke();
    const result = await mutateTimeline('timeline.clip.split', { clipId: latest.clipId, atFrame: latest.atFrame });
    if (result) notify(msg('shell.clipSplit', { frame: latest.atFrame as number, left: latest.leftDuration as number, right: latest.rightDuration as number }));
    return result;
  }
  function changeTimelineHistory(direction: string, expectedRevision?: number, canExecute?: () => boolean): unknown {
    if (!['undo', 'redo'].includes(direction) || currentProject.current !== dataRef.current!.project?.id) return null;
    if (isSequenceTimelineFormat(dataRef.current.projectFormatVersion)) return format5ChangeHistory(direction as 'undo' | 'redo');
    if (workspaceMode !== 'editing') return null;
    const latest = timelineHistoryState({ projectId: currentProject.current, timeline: dataRef.current!.timeline, history: dataRef.current!.timelineHistory, busy: isBusy('timeline:mutation'), pending: timelinePending, dirty: clipDirty || subtitleDirty, online: online && auth === true && !loading });
    if (!(direction === 'undo' ? latest.canUndo : latest.canRedo)) return null;
    if (canExecute) return mutateTimeline(`timeline.${direction}`, {}, expectedRevision, {canExecute});
    return mutateTimeline(`timeline.${direction}`);
  }
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mode = viewRef.current!.activeMode;
      // Format 5 uses one board/editing history stack: the board surface also
      // listens for the same undo/redo shortcuts.
      const boardHistory = mode === 'canvas' && isSequenceTimelineFormat(dataRef.current?.projectFormatVersion);
      if (mode !== 'editing' && !boardHistory) return;
      if (boardHistory && canvasShortcutInText(event, document.activeElement)) return;
      if (mode === 'editing' && isSequenceTimelineFormat(dataRef.current?.projectFormatVersion) && (event.metaKey || event.ctrlKey)
        && !event.shiftKey && !event.altKey && !canvasShortcutInText(event, document.activeElement)
        && !hasOpenWorkbenchModal(document)) {
        const key = event.key.toLowerCase();
        if (key === 'c') {event.preventDefault(); format5CopyTimelineClip(); return;}
        if (key === 'v') {if (!format5Clipboard.current) return; event.preventDefault(); void format5PasteTimelineClip(); return;}
      }
      // Electron owns these accelerators in desktop documents. Ctrl+Y remains
      // the existing Windows/Web alias; removal and Space stay local so native
      // accelerators cannot consume text or IME input.
      if (nativeMenuBridge && event.key.toLowerCase() !== 'y') return;
      const guards = { modalOpen: hasOpenWorkbenchModal(document) };
      if (mode === 'editing' && timelineSplitActionForKey(event, guards)) {
        if (getSplitStateAt(playbackClock.getSnapshot() ?? effectivePlayhead).canSplit) { event.preventDefault(); splitTimelineClip(); }
        return;
      }
      const direction = timelineHistoryActionForKey(event, guards);
      if (!direction) return;
      const activeHistory = isSequenceTimelineFormat(dataRef.current?.projectFormatVersion) ? format5HistoryState : historyState;
      const available = direction === 'undo' ? activeHistory.canUndo : activeHistory.canRedo;
      if (!available) return;
      event.preventDefault();
      changeTimelineHistory(direction);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });
  async function mutateFormat5TimelineOperation(operation: string, input: Record<string, unknown>): Promise<unknown> {
    const clipId = typeof input.clipId === 'string' ? input.clipId : '';
    switch (operation) {
      case 'timeline.clip.update':
        return format5SaveInspectorClip(clipId, (input.patch ?? {}) as Record<string, unknown>);
      case 'timeline.clip.remove':
      case 'timeline.clip.rippleRemove':
        return format5RemoveTimelineClip(clipId);
      case 'timeline.clip.split':
        return format5SplitTimelineClip();
      case 'timeline.undo':
        return format5ChangeHistory('undo');
      case 'timeline.redo':
        return format5ChangeHistory('redo');
      case 'timeline.seed':
        notify(t('editUi.error.GENERIC'), 'warning');
        return null;
      default:
        notify(t('editUi.error.GENERIC'), 'warning');
        return null;
    }
  }
  async function mutateTimeline(operation: string, input: Record<string, unknown> = {}, expectedRevision?: number, options?: RunOptions): Promise<unknown> {
    if (isSequenceTimelineFormat(dataRef.current.projectFormatVersion)) return mutateFormat5TimelineOperation(operation, input);
    if (clipDraftRef.current?.hasPendingComposition()) return null;
    if (!dataRef.current!.timeline) return null;
    const allowed=(prepared:unknown)=>!touchesLockedTrack(operation,input,dataRef.current!.timeline,new Set(trackLocksRef.current[currentProject.current||'']||[]))&&(options?.canExecute?.(prepared)??true);
    if(!allowed(undefined)){notify(msg('edit.track.lockedHint'),'warning');return null;}
    if ((tasksRef.current!.blocked as unknown as (projectId: string | null, lane?: string) => boolean)(currentProject.current, 'timeline:mutation') || timelinePending) { notify(msg('shell.timelinePending'), 'warning'); openTasks(); return null; }
    const request = { projectId: currentProject.current, expectedRevision: expectedRevision ?? dataRef.current!.timeline.revision, requestId: requestId(), ...input };
    // An edit that leaves a cut without room removes its transition; say so.
    const transitions = (dataRef.current!.timeline.clips ?? []).filter(clip => Object.hasOwn(clip, 'transitionIn')).map(clip => clip.id);
    const firstVisualPlacement = dataRef.current.projectFormatVersion === 4 && ['timeline.clip.add', 'timeline.seed', 'timeline.shots.append'].includes(operation) &&
      !dataRef.current.timeline.clips.some(clip => isAspectFrameVisual(dataRef.current.assets.find(asset => asset.id === clip.assetId)));
    if (!firstVisualPlacement && (!transitions.length || ['timeline.clip.setTransition', 'timeline.undo', 'timeline.redo'].includes(operation))) return run('timeline:mutation', operation, request, undefined, {...options,canExecute:allowed});
    const owner = firstVisualPlacement ? readAspectFrame() : null;
    const result = await run('timeline:mutation', operation, request, undefined, {...options,canExecute:allowed});
    if (result) {
      const clips = ((result as { timeline?: AppTimeline }).timeline ?? result as AppTimeline).clips ?? [];
      if (owner && readAspectFrame()?.scope === owner.scope) {
        const clip = clips.find(clip => isAspectFrameVisual(dataRef.current.assets.find(asset => asset.id === clip.assetId)));
        if (clip?.assetId) queueAspectFrameSuggestion(clip.assetId, owner, true);
      }
      const lost = transitions.filter(id => clips.some(clip => clip.id === id && !Object.hasOwn(clip, 'transitionIn'))).length;
      if (lost) notify(msg('clip.transition.removed', { count: lost }), 'warning');
    }
    return result;
  }
  async function selectClip(id: string, showPreview = true, options?: {preservePlayhead?: boolean}): Promise<void> {
    if (clipDraftRef.current?.hasPendingComposition()) return;
    const captured = context(), panelChoice = panelIntent.current, timelineId = dataRef.current!.timeline?.id, timelineRevision = dataRef.current!.timeline?.revision;
    const canDiscard = (): boolean => Boolean(isCurrent(captured) && panelChoice === panelIntent.current && timelineId === dataRef.current!.timeline?.id && timelineRevision === dataRef.current!.timeline?.revision && dataRef.current!.timeline?.clips.some(clip => clip.id === id));
    if ((id !== selectedClipId || quickAssetId || workspaceMode !== 'editing' || subtitlesRef.current?.controller.hasUnsaved()) && !await guardNavigation(msg('shell.confirm.changeClip'), false, canDiscard)) return;
    const clip = dataRef.current!.timeline?.clips.find(c => c.id === id); if (!canDiscard() || !clip) return;
    setPropertiesPage('inspector');
    navigationEpoch.current++;
    // Re-selecting the same clip can leave every view patch unchanged. Publish
    // its new epoch before another popup binds to the previous render's scope.
    setNavigationPresentation(value => value + 1);
    leaveReferencePage();
    updateView('editing', { selectedClipId: id, quickAssetId: null, ...(options?.preservePlayhead ? {} : { playhead: clip.startFrame }), ...(showPreview ? { previewKind: 'source' } : {}) });
    updateView('activeMode', 'editing'); setMobilePanel('canvas');
  }
  async function addTimelineAsset(assetId: string, trackId?: string | null, startFrame?: number, dropSnapshot?: AssetDropSnapshot): Promise<void> {
    if (isSequenceTimelineFormat(dataRef.current.projectFormatVersion)) { await format5AddTimelineAsset(assetId, trackId, startFrame, dropSnapshot); return; }
    const panelChoice = panelIntent.current;
    if (dropSnapshot && dropSnapshot.projectId !== currentProject.current) return;
    if (!await guardNavigation(msg('shell.confirm.addTimeline'))) return;
    let asset=dataRef.current.assets.find(a=>a.id===assetId);
    if(asset?.sha256===null){asset=await prepareStrongAsset(asset,'timeline')??undefined;if(!asset)return;}
    const state=dataRef.current,tl=state.timeline;
    if (!asset || !tl) return;
    const kind = assetKind(asset) === 'audio' ? 'audio' : 'video';
    const track = tl.tracks.find(t => t.id === trackId) || (!trackId && tl.tracks.find(t => t.kind === kind));
    if (!track || track.kind !== kind) { notify(msg(kind === 'audio' ? 'shell.needsAudioTrack' : 'shell.needsVideoTrack'), 'warning'); return; }
    const length = assetTimelineDuration(asset);
    if (!length.known) { notify(length.noteMessage as AppMessage, 'warning'); return; }
    const durationFrames = dropSnapshot?.durationFrames ?? length.durationFrames;
    const start = startFrame ?? Math.max(0, ...tl.clips.filter(c => c.trackId === track.id).map(c => c.startFrame + c.durationFrames));
    const before = new Set(tl.clips.map(c => c.id));
    const result = await mutateTimeline('timeline.clip.add', { trackId: track.id, assetId, name: asset.name, startFrame: start, durationFrames, sourceInFrame: 0 }, dropSnapshot?.expectedRevision);
    if (result) {
      const revealAddedClip = panelIntent.current === panelChoice;
      const added = (result as AppTimeline).clips.find(c => !before.has(c.id));
      updateView('editing', { ...(added ? { selectedClipId: added.id, playhead: added.startFrame } : {}), quickAssetId: null, previewKind: 'source', ...(revealAddedClip ? { timelineCollapsed: false } : {}) });
      // The accepted clip remains saved. A newer panel choice wins over this
      // request's automatic workspace switch, without cancelling business work.
      if (revealAddedClip) { navigationEpoch.current++; updateView('activeMode', 'editing'); setMobilePanel('canvas'); }
      notify(msg('shell.clipAdded'));
    }
  }
  /** ED: place a library asset through the unified sequence entry. A video or
   * image dropped on the main track becomes a new board media node plus a main
   * clip; the same asset on V2/audio becomes an anchored overlay clip. The
   * server expands ids and media, then the normal notice/undo path applies. */
  async function format5AddTimelineAsset(assetId: string, trackId?: string | null, startFrame?: number, dropSnapshot?: AssetDropSnapshot,
    assetRange?: Pick<SourceRangeSnapshot, 'inFrame' | 'outFrame'>): Promise<void> {
    if (!format5 || format5SessionBusy) return;
    if (dropSnapshot && dropSnapshot.projectId !== currentProject.current) return;
    if (!await guardNavigation(msg('shell.confirm.addTimeline'))) return;
    let asset = dataRef.current.assets.find(item => item.id === assetId);
    if (asset?.sha256 === null) {asset = await prepareStrongAsset(asset, 'timeline') ?? undefined; if (!asset) return;}
    const state = dataRef.current, timelineNow = state.timeline;
    if (!timelineNow || !asset) return;
    const kind = assetKind(asset);
    const expected = kind === 'audio' ? 'audio' : 'video';
    const mainTrackId = (timelineNow as unknown as {mainTrack?: {trackId?: string}}).mainTrack?.trackId ?? null;
    const target = trackId ? timelineNow.tracks.find(track => track.id === trackId) : timelineNow.tracks.find(track => track.kind === expected);
    if (!target) {notify(msg(kind === 'audio' ? 'shell.needsAudioTrack' : 'shell.needsVideoTrack'), 'warning'); return;}
    if (target.kind !== expected) {notify(msg('shell.compatibleTracks'), 'warning'); return;}
    const length = assetTimelineDuration(asset);
    if (!length.known) {notify(length.noteMessage as AppMessage, 'warning'); return;}
    const start = startFrame ?? Math.max(0, ...timelineNow.clips.filter(clip => clip.trackId === target.id)
      .map(clip => clip.startFrame + clip.durationFrames));
    const before = new Set(timelineNow.clips.map(clip => clip.id));
    setFormat5SessionBusy(true);
    try {
      const command = format5InsertAssetCommand(assetId as string, target.id === mainTrackId ? null : target.id, Math.max(0, Math.round(start)));
      const result = await format5Session().run({...command, ...(assetRange ? {assetRange} : {})} as never);
      if (!result.ok) {notifyFormat5CommandFailure(result); return;}
      clearFormat5ConflictToast();
      setFormat5Notice({id: `format5-${Date.now()}`, message: t('editUi.notice.added', {name: asset.name})});
      setFormat5NoticeActionId(result.actionId);
      await refresh(currentProject.current);
      await format5RefreshHistory();
      const added = dataRef.current.timeline?.clips.find(clip => !before.has(clip.id) && clip.assetId === assetId);
      if (added) {setSelectedClipId(added.id); setPlayhead(added.startFrame); updateView('editing', {selectedClipId: added.id, playhead: added.startFrame, timelineCollapsed: false});}
    } finally {setFormat5SessionBusy(false);}
  }
  /** ED: copy the selected timeline clip into the internal clipboard. */
  function format5CopyTimelineClip(): void {
    if (!format5) return;
    const selected = viewRef.current?.editing.selectedClipId ?? selectedClipId;
    if (!selected || !dataRef.current.timeline?.clips.some(clip => clip.id === selected)) return;
    format5Clipboard.current = selected;
    setFormat5ClipboardReady(true);
  }
  /** ED: paste the copied clip at the playhead through one unified action. */
  async function format5PasteTimelineClip(): Promise<void> {
    if (!format5 || format5SessionBusy) return;
    const clipId = format5Clipboard.current;
    if (!clipId) return;
    const timelineNow = dataRef.current.timeline;
    const frame = format5PasteStartFrame(playbackClock.getSnapshot(), viewRef.current?.editing.playhead, effectivePlayhead);
    if (!timelineNow) return;
    const before = new Set(timelineNow.clips.map(clip => clip.id));
    setFormat5SessionBusy(true);
    try {
      const result = await format5Session().run(format5PasteClipCommand(clipId, frame) as never);
      if (!result.ok) {notifyFormat5CommandFailure(result); return;}
      clearFormat5ConflictToast();
      setFormat5Notice({id: `format5-${Date.now()}`, message: t('editUi.notice.pasted', {name: format5ClipName(clipId)})});
      setFormat5NoticeActionId(result.actionId);
      await refresh(currentProject.current);
      await format5RefreshHistory();
      const added = dataRef.current.timeline?.clips.find(clip => !before.has(clip.id));
      if (added) {setSelectedClipId(added.id); setPlayhead(added.startFrame);}
    } finally {setFormat5SessionBusy(false);}
  }
  useEffect(() => {format5Clipboard.current = null; setFormat5ClipboardReady(false);}, [format5, data.project?.id]);
  async function returnToSource(assetId: string): Promise<void> {
    const source = sourceForAsset(dataRef.current, assetId) as {asset: AppAsset; version: {id: string; number: number}; shot: {id: string} | null; node: {id: string} | null} | null; if (!source) return;
    if (source.shot) { if (await inspect(source.shot.id, 'versions', source.version.id, { reveal: true })) revealCanvas(source.shot.id); }
    else if (source.node) { if (await inspect(source.node.id, 'settings', null, { reveal: true })) revealCanvas(source.node.id); }
    else {
      if (!await guardNavigation(msg('shell.confirm.returnSource'))) return;
      navigationEpoch.current++; updateView('activeMode', 'canvas');
      updateView('shared', { assetSearch: source.asset.name, assetFilter: 'all' }); setPanelOpen('assets', true, 'canvas'); setMobilePanel('assets'); setPreviewAsset(source.asset);
    }
  }
  async function moveTimelineClip(clipId: string, trackId: string, startFrame: number, dropSnapshot?: AssetDropSnapshot): Promise<boolean> {
    if (isSequenceTimelineFormat(dataRef.current.projectFormatVersion)) return format5MoveTimelineClip(clipId, trackId, startFrame);
    if (dropSnapshot && dropSnapshot.projectId !== currentProject.current) return true;
    if (clipDirty && !await guardNavigation(msg('shell.confirm.moveClip'))) return true;
    const clip = dataRef.current!.timeline?.clips.find(c => c.id === clipId);
    const track = dataRef.current!.timeline?.tracks.find(t => t.id === trackId);
    const asset = dataRef.current!.assets.find(a => a.id === clip?.assetId);
    if (!clip || !track) return true;
    if (track.kind !== (assetKind(asset) === 'audio' ? 'audio' : 'video')) { notify(msg('shell.compatibleTracks'), 'warning'); return true; }
    const mutation = { uncertain: false };
    const result = await mutateTimeline('timeline.clip.update', { clipId, patch: { trackId, startFrame } }, dropSnapshot?.expectedRevision, {
      onFailure: (_error, {dispatched, rejected}) => { mutation.uncertain = dispatched && !rejected; },
    });
    if (result) { setSelectedClipId(clipId); setPlayhead(startFrame); }
    const projectId = dropSnapshot?.projectId ?? currentProject.current;
    return Boolean(result) || !mutation.uncertain && Boolean(projectId && !tasksRef.current!.blocked(projectId, 'timeline:mutation'));
  }
  // Canvas → timeline bridges. Both use the ordinary timeline mutation path: pending receipt, recovery and refresh.
  const shotSyncError = (error: unknown): AppMessage => shotSyncErrorMessage(error) ?? readableError(error);
  async function refreshStaleSources(clipIds: string[]): Promise<void> {
    const projectId = currentProject.current, timelineId = dataRef.current!.timeline?.id;
    if (!projectId || !timelineId || !clipIds.length) return;
    const failure: { error?: unknown } = {};
    const result = await mutateTimeline('timeline.clip.refreshSources', { clipIds: clipIds.slice(0, TIMELINE_SHOT_SYNC_LIMITS.clips) }, undefined, { errorMessage: shotSyncError, onFailure: error => { failure.error = error; } }) as { timeline: AppTimeline; refreshed: { clipId: string }[]; skipped: SourceRefreshSkip[] } | null;
    if (currentProject.current !== projectId) return;
    if (result) { setSourceRefresh({ projectId, timelineId: result.timeline.id, revision: result.timeline.revision, refreshed: result.refreshed, skipped: result.skipped }); return; }
    // Nothing was refreshable: the timeline is unchanged, so its reasons stay up until the next edit.
    const refusal = failure.error as { code?: unknown; details?: { skipped?: unknown } } | undefined, current = dataRef.current!.timeline;
    if (refusal?.code === 'NOTHING_TO_REFRESH' && current?.id === timelineId) setSourceRefresh({ projectId, timelineId, revision: current.revision, refreshed: [], skipped: sourceRefreshSkips(refusal.details?.skipped) });
  }
  async function appendShotsToTimeline(): Promise<void> {
    const result = await mutateTimeline('timeline.shots.append', {}, undefined, { errorMessage: shotSyncError }) as { appended: unknown[]; skipped: unknown[] } | null;
    if (!result) return;
    notify(result.skipped.length ? msg('timeline.sync.append.doneSkipped', { count: result.appended.length, skipped: result.skipped.length }) : msg('timeline.sync.append.done', { count: result.appended.length }));
  }
  async function viewShotInEditing(shotId: string): Promise<void> {
    const state = dataRef.current!, clipId = shotTimelineStatuses(state.timeline?.clips ?? [], state.shots, state.versions).get(shotId)?.placements[0]?.clipId;
    if (!clipId) return;
    await selectClip(clipId, false);
    if (viewRef.current?.editing.selectedClipId === clipId) updateView('editing', { timelineCollapsed: false });
  }
  // Shot detection. The dialog belongs to one project and video; splitting uses the ordinary timeline mutation path.
  async function prepareStrongAsset(asset:AppAsset,purpose:'frame'|'scene'|'timeline'):Promise<AppAsset|null> {
    if (!projectMedia.canRead(asset)) return null;
    if(typeof asset.sha256==='string'&&(/^[a-f0-9]{64}$/u).test(asset.sha256))return asset;
    const captured=context(),revision=asset.referenceRevision;
    if(asset.sha256!==null||!Number.isSafeInteger(revision)||Number(revision)<1||asset.projectId!==captured.projectId)return null;
    try{
      const response=assetMediaPrepareResponseSchema.parse(await rpc('asset.media.prepare',{projectId:asset.projectId,assets:[{assetId:asset.id,referenceRevision:revision}],purpose}));
      if(!isCurrent(captured)||response.assets.length!==1)return null;
      const prepared=response.assets[0];
      if(prepared.id!==asset.id||prepared.projectId!==asset.projectId||typeof prepared.sha256!=='string')return null;
      await refresh(asset.projectId);
      if(!isCurrent(captured))return null;
      const fresh=dataRef.current!.assets.find(item=>item.id===prepared.id&&item.projectId===prepared.projectId);
      return fresh&&fresh.sha256===prepared.sha256&&fresh.referenceRevision===prepared.referenceRevision?fresh:null;
    }catch(error){if(isCurrent(captured))notify(readableError(error),'error');return null;}
  }
  async function openSceneDetection(asset: AppAsset, autoStart: boolean): Promise<void> {
    if (!projectMedia.canRead(asset)) return;
    if(asset.sha256===null){const prepared=await prepareStrongAsset(asset,'scene');if(!prepared)return;asset=prepared;}
    const projectId = currentProject.current;
    if (!projectId || asset.projectId !== projectId) return;
    setShowTasks(false);
    setSceneTarget({ projectId, assetId: asset.id, autoStart: autoStart });
  }
  const sceneSplitError = (error: unknown): AppMessage => {
    const code = (error as { code?: unknown } | null)?.code;
    return code === 'NOTHING_TO_SPLIT' ? msg('scene.split.nothing') : code === 'SCENE_RESULT_CONFLICT' || code === 'SCENE_RESULT_STALE' ? sceneErrorMessage(code) : readableError(error);
  };
  const crossfadeError = (error: unknown): AppMessage => {
    const code = (error as { code?: unknown } | null)?.code;
    return code === 'CROSSFADE_GEOMETRY' || code === 'CLIP_NOT_FOUND' ? msg('crossfade.failed.geometry') : code === 'CROSSFADE_ENVELOPE_EXISTS' ? msg('crossfade.blocked.envelope') : readableError(error);
  };
  // The batch is bound to the measured revision; any later edit makes it stale.
  const dialogueGainsError = (error: unknown): AppMessage => {
    const code = (error as { code?: unknown } | null)?.code;
    return code === 'REVISION_CONFLICT' || code === 'CLIP_NOT_FOUND' || code === 'CLIP_GAINS_UNCHANGED' ? msg('audio.loudness.dialogue.stale') : readableError(error);
  };
  async function applyDialogueGains(gains: { clipId: string; gain: number }[], expectedRevision: number): Promise<boolean> {
    if (format5) {
      // Format 5 has no legacy gain batch: the same gains are one FR-A properties
      // action over the saved clips, matching the inspector's clip-gain save.
      const edits = gains.map(({ clipId, gain }) => ({clipId, patch: {gain}}));
      const result = await format5RunPayload({propertiesIntent: {side: 'timeline',
        operation: {kind: 'clip-properties', edits}}}, null);
      if (result?.ok) notify(msg('audio.loudness.dialogue.applied', { count: gains.length }));
      return result?.ok === true;
    }
    const result = await mutateTimeline('timeline.clip.setGains', { gains }, expectedRevision, { errorMessage: dialogueGainsError });
    if (result) notify(msg('audio.loudness.dialogue.applied', { count: gains.length }));
    return Boolean(result);
  }
  async function crossfadeTimelineClips(outgoingClipId: string, incomingClipId: string): Promise<void> {
    if (format5) {
      // Format 5: both volume-envelope curves are one FR-A properties action.
      const clips = dataRef.current.timeline?.clips ?? [];
      const outgoing = clips.find(clip => clip.id === outgoingClipId), incoming = clips.find(clip => clip.id === incomingClipId);
      const assets = new Map(dataRef.current.assets.map(asset => [asset.id, asset]));
      const soundingAsset = (clip: {assetId: string} | undefined): boolean => {
        const asset = clip && assets.get(clip.assetId);
        return Boolean(asset && asset.hasAudio === true && !String(asset.mimeType).startsWith('image/'));
      };
      if (!outgoing || !incoming) {notify(t('editUi.error.GENERIC'), 'error'); return;}
      if (outgoing.volumeEnvelope != null || incoming.volumeEnvelope != null) {notify(msg('crossfade.blocked.envelope'), 'warning'); return;}
      if (!soundingAsset(outgoing) || !soundingAsset(incoming)) {notify(msg('crossfade.failed.audio'), 'error'); return;}
      const envelopes = timelineCrossfadeEnvelopes(outgoing as never, incoming as never);
      if (!envelopes) {notify(msg('crossfade.failed.geometry'), 'error'); return;}
      const intent = {side: 'timeline' as const, operation: {kind: 'clip-properties' as const, edits: [
        {clipId: outgoing.id, patch: {volumeEnvelope: envelopes.outgoing}},
        {clipId: incoming.id, patch: {volumeEnvelope: envelopes.incoming}},
      ]}};
      const result = await format5RunPayload({propertiesIntent: intent}, format5SavedNotice(outgoing.id));
      if (result?.ok) notify(msg('crossfade.done', {frames: envelopes.incoming.points[1]!.frame}));
      return;
    }
    const result = await mutateTimeline('timeline.clip.crossfade', { outgoingClipId, incomingClipId }, undefined, { errorMessage: crossfadeError }) as { crossfade: { durationFrames: number } } | null;
    if (result) notify(msg('crossfade.done', { frames: result.crossfade.durationFrames }));
  }
  // One saved edit per keyframe action; a changed timeline asks for the transform again.
  const clipTransformError = (error: unknown): AppMessage => {
    const code = (error as { code?: unknown } | null)?.code;
    return code === 'REVISION_CONFLICT' || code === 'CLIP_NOT_FOUND' || code === 'CLIP_TRANSFORM_UNCHANGED' || code === 'CLIP_TRANSFORM_INVALID' ? msg('clip.transform.stale') : readableError(error);
  };
  async function setTimelineClipTransform(clipId: string, transform: ClipTransform | null, expectedRevision?: number, canExecute?: () => boolean): Promise<void> {
    if (format5) {
      const clip = dataRef.current.timeline?.clips.find(item => item.id === clipId);
      if (!clip) return;
      const mapped = format5ClipPropertyEdit(clipId, 'transform', transform, clip.durationFrames);
      if ('unsupported' in mapped) {notify(t('editUi.error.CLIP_PROPERTIES_INVALID'), 'error'); return;}
      if (canExecute && !canExecute()) return;
      const result = await format5PropertiesAction(mapped, format5SavedNotice(clipId));
      if (result?.ok) notify(msg('clip.transform.done'));
      return;
    }
    const result = await mutateTimeline('timeline.clip.setTransform', { clipId, transform }, expectedRevision, { errorMessage: clipTransformError, canExecute });
    if (result) notify(msg('clip.transform.done'));
  }
  // The preview's transform box edits the inspector's live clip under the same
  // rules; an unsaved clip draft or a locked track only outlines it.
  function clipTransformBox(): PreviewTransformBox | null {
    const view = displayedClipInspector;
    if (!view || clipInspectorRetained) return null;
    const clip = view.clip as AppTimelineClip, asset = view.asset as AppAsset | null;
    if (!asset || !/^(video|image)\//.test(asset.mimeType) || !(view.timeline as AppTimeline).tracks.some(track => track.id === clip.trackId && track.kind === 'video')) return null;
    const owner = context(), panel = panelIntent.current, { id: timelineId, revision } = view.timeline as AppTimeline;
    const canExecute = () => {
      const live = dataRef.current!.timeline, editing = viewRef.current!.editing;
      return isCurrent(owner) && panel === panelIntent.current && live?.id === timelineId && live.revision === revision &&
        viewRef.current!.activeMode === 'editing' && editing.selectedClipId === clip.id && editing.previewKind === 'timeline';
    };
    return { clip, source: asset, busy: timelineBusy,
      onSetTransform: (clipId, transform) => {
        if (clipId === clip.id && canExecute()) return setTimelineClipTransform(clipId, transform, revision, canExecute);
      },
      disabledReason: clipDirty || clipCompositionPending ? msg('clip.transform.saveFirst') : lockedTrackIds.has(clip.trackId) ? msg('edit.track.lockedHint') : null };
  }
  // One saved edit per transition action; a changed cut asks for it again.
  const clipTransitionError = (error: unknown): AppMessage => {
    const failure = error as { code?: unknown; details?: { maxFrames?: unknown } } | null;
    if (failure?.code === 'CLIP_TRANSITION_ROOM' && typeof failure.details?.maxFrames === 'number') return msg('clip.transition.roomChanged', { frames: failure.details.maxFrames });
    return failure?.code === 'REVISION_CONFLICT' || failure?.code === 'CLIP_NOT_FOUND' || failure?.code === 'CLIP_TRANSITION_UNCHANGED' || failure?.code === 'CLIP_TRANSITION_NO_CUT' ? msg('clip.transition.stale') : readableError(error);
  };
  async function setTimelineClipTransition(clipId: string, transition: ClipTransition | null): Promise<boolean> {
    if (format5) {
      const clip = dataRef.current.timeline?.clips.find(item => item.id === clipId);
      if (!clip) return false;
      const mapped = format5ClipPropertyEdit(clipId, 'transition', transition, clip.durationFrames);
      if ('unsupported' in mapped) {notify(t('editUi.error.CLIP_PROPERTIES_INVALID'), 'error'); return false;}
      const result = await format5PropertiesAction(mapped, format5SavedNotice(clipId));
      if (!result?.ok) return false;
      notify(msg('clip.transition.done'));
      return true;
    }
    const result = await mutateTimeline('timeline.clip.setTransition', { clipId, transition }, undefined, { errorMessage: clipTransitionError });
    if (result) notify(msg('clip.transition.done'));
    return Boolean(result);
  }
  // The timeline's quick add saves the cut's default transition, then selects
  // the incoming clip so its inspector shows the transition to adjust.
  async function addTimelineTransition(clipId: string, transition: ClipTransition): Promise<void> {
    // Format 5 saves the incoming clip's transition through the shared entry and
    // keeps the same select-the-incoming-clip follow-up as format 3/4.
    if (await setTimelineClipTransition(clipId, transition) && viewRef.current!.editing.selectedClipId !== clipId) await selectClip(clipId, false);
  }
  // The cut before the inspector's clip and the longest transition it takes,
  // by the rules the backend applies.
  function clipTransitionContext(): TransitionContext {
    const clip = displayedClipInspector?.clip as AppTimelineClip | undefined, timeline = displayedClipInspector?.timeline as AppTimeline | undefined;
    if (!clip || !timeline) return { hasCut: false, maxFrames: 0 };
    const assets = new Map(data.assets.map(asset => [asset.id, asset]));
    const sources = (assetId: string) => {
      const asset = assets.get(assetId);
      if (!asset) return null;
      const image = asset.mimeType.startsWith('image/');
      return { image, frames: image ? 0 : sourceFrameCount(asset.duration) ?? 0 };
    };
    return { hasCut: Boolean(clipTransitionPredecessor(timeline.clips, clip)), maxFrames: clipTransitionRoom(timeline.clips, clip, sources) };
  }
  async function splitTimelineAtScenes(assetId: string, resultId: string): Promise<void> {
    if (isSequenceTimelineFormat(dataRef.current.projectFormatVersion)) {
      const result = await format5Session().splitAtScenes(assetId, resultId);
      if (!result.ok) {notifyFormat5CommandFailure(result); return;}
      clearFormat5ConflictToast();
      // A format-5 split is one structural batch with one history step, so it
      // closes the detection dialog and keeps only the undo bar like every
      // other format-5 edit. Format 3/4 keep the dialog and their toast below.
      setSceneTarget(null);
      if (result.resolvedFromReceipt) {
        setFormat5Notice({id: `format5-scene-split-${Date.now()}`, message: t('editUi.notice.resultApplied')});
        setFormat5NoticeActionId(null);
        await refresh(currentProject.current); await format5RefreshHistory();
        return;
      }
      const notice = format5SceneSplitNotice(result.receipt?.sceneSplit);
      setFormat5Notice({id: result.actionId ?? `format5-scene-split-${Date.now()}`, message: renderMessage(msg(notice.key, notice.params))});
      setFormat5NoticeActionId(result.actionId);
      await refresh(currentProject.current); await format5RefreshHistory();
      return;
    }
    const result = await mutateTimeline('timeline.clip.splitAtScenes', { assetId, resultId }, undefined, { errorMessage: sceneSplitError }) as { split: unknown[]; skipped: unknown[] } | null;
    if (result) notify(result.skipped.length ? msg('scene.split.doneSkipped', { count: result.split.length, skipped: result.skipped.length }) : msg('scene.split.done', { count: result.split.length }));
  }
  // Storyboards. A built one is selected as one batch with its outline and toast. While its own dialog is open
  // it takes over the canvas; otherwise the toast offers to show it. Undo and retry go through the scene controller.
  function storyboardSettled(task: SceneShotsTask): void {
    const projectId = task.projectId, waiting = sceneTargetRef.current?.projectId === projectId && sceneTargetRef.current.assetId === task.sourceAssetId;
    if (task.state === 'succeeded' && task.shots) {
      const count = task.shots.length;
      void refresh(projectId).then(() => {
        if (currentProject.current !== projectId) return;
        setStoryboardToast({ projectId, taskId: task.id, count });
        if (waiting && sceneTargetRef.current?.assetId === task.sourceAssetId) { setSceneTarget(null); void showStoryboard(task.id); }
      });
    } else if (task.state === 'undone') {
      void refresh(projectId);
      setStoryboardBatch(value => value?.taskId === task.id ? null : value);
      setStoryboardToast(value => value?.taskId === task.id ? null : value);
    } else if (sceneStoryboardFailed(task) && !waiting) {
      const name = dataRef.current!.assets.find(asset => asset.id === task.sourceAssetId)?.name || '';
      notify(msg('scene.storyboard.notifyFailed', { name, reason: renderMessage(sceneStoryboardErrorMessage(task.errorCode)) }), 'warning');
    }
  }
  async function showStoryboard(taskId: string): Promise<boolean> {
    const projectId = currentProject.current;
    if (!projectId) return false;
    if (viewRef.current!.activeMode !== 'canvas') await changeMode('canvas');
    if (currentProject.current !== projectId || viewRef.current!.activeMode !== 'canvas') return false;
    const owner = context(), choice = panelIntent.current, current = () => isCurrent(owner) && choice === panelIntent.current;
    if (!await guardNavigation(msg('shell.confirm.viewCanvasSource'), false, current) || !current()) return false;
    navigationEpoch.current++;
    leaveReferencePage(); setPropertiesPage('inspector');
    updateView('canvas', { selectedId: null, selectedEdgeId: null, inspectorTab: 'settings', highlightedVersionId: null });
    setPreviewAsset(null); setRightDockTab('properties'); setPanelOpen('inspector', true, 'canvas');
    storyboardFitted.current = null; setStoryboardBatch({ projectId, taskId });
    void scenes.controller.checkUndo(taskId);
    return true;
  }
  async function undoStoryboard(taskId: string): Promise<void> {
    const projectId = currentProject.current, task = scenes.controller.getState().tasks.find((item): item is SceneShotsTask => item.id === taskId && item.kind === 'shots');
    if (!projectId || !task?.shots) return;
    // Unsaved edits to one of these shots would go with it, so leave its inspector first.
    const selected = viewRef.current!.canvas.selectedId;
    if (selected && task.shots.some(item => item.shotId === selected) && !await showStoryboard(taskId)) return;
    const undone = await scenes.controller.undoShots(taskId);
    if (currentProject.current !== projectId) return;
    if (undone) {
      setStoryboardToast(value => value?.taskId === taskId ? null : value);
      setStoryboardBatch(value => value?.taskId === taskId ? null : value);
      notify(msg('scene.toast.undone', { count: undone.shots?.length ?? task.shots.length }));
      return;
    }
    const blockers = scenes.controller.getState().undo[taskId]?.undo?.blockers ?? [], reason = storyboardUndoReason(task, blockers, t);
    if (reason) notify(reason, 'warning');
  }
  async function retryStoryboard(task: SceneShotsTask): Promise<void> {
    const projectId = currentProject.current, asset = dataRef.current!.assets.find(item => item.id === task.sourceAssetId);
    if (!projectId || !asset) return;
    setShowTasks(false);
    setSceneTarget({ projectId, assetId: asset.id, autoStart: false, choice: { resultId: task.resultId, segments: task.segments } });
    await scenes.controller.retryShots(task, asset);
  }
  function renderUncheckedTimeline(intent: unknown): Promise<void> { return renderTimeline('export', null, intent); }
  async function renderTimeline(purpose: string, binding?: unknown, uncheckedIntent?: unknown, sample = false): Promise<void> {
    if (!dataRef.current!.timeline?.clips.length) return;
    if (sample && (purpose !== 'export' || uncheckedIntent || dirtyRef.current || timelineFormatRef.current?.controller.hasUnsaved() || !isExportPreviewRange(sampleExportContext().exportRange as never, dataRef.current!.timeline.durationFrames))) return;
    let exportInput;
    if (purpose === 'export') {
      const selectedPreflight = sample ? sampleExportPreflight : exportPreflight;
      selectedPreflight.controller.setContext(sample ? sampleExportContext() : exportCheckContext());
      if (isBusy('timeline:render:export')) return;
      // A saved receipt must be recovered explicitly from the task panel. A new
      // confirmation must never silently replay it or mint a second request.
      try {
        if (pendingForProject(currentProject.current as string, { strict: true as never }).some(entry => entry.key === 'timeline:render:export')) {
          notify(msg('shell.exportPending'), 'warning'); openTasks(); return;
        }
      } catch { notify(msg('shell.exportRecordUnavailable'), 'error'); openTasks(); return; }
      if (!localDeliveryRef.current?.controller.canPrepare()) return;
      exportInput = uncheckedIntent ? selectedPreflight.controller.takeUncheckedExportIntent(uncheckedIntent as never) : selectedPreflight.controller.takeExportBinding(binding as never);
      if (!exportInput) return;
    }
    const deliveryPanelChoice = panelIntent.current, deliveryProjectId = currentProject.current, deliveryRangeVersion = exportCheckContext().rangeVersion;
    const deliveryCapture = purpose === 'export' ? deliveryNameRef.current?.controller.capture() : null;
    const input = { ...(exportInput || { projectId: currentProject.current, expectedRevision: dataRef.current!.timeline.revision }), requestId: requestId(), purpose };
    const captured = context();
    const sampleContextKey = sample ? sampleExportContextKey() : null;
    if (sample) setExportPreviewAttempt({ scope: exportCheckContext().scope, timelineId: dataRef.current!.timeline.id, contextKey: sampleContextKey, input: structuredClone(input), submitting: true, exportId: null, receipt: null });
    const result = (purpose === 'export'
      ? await localDeliveryRef.current!.controller.submit(input as never, { canExecute: () => isCurrent(captured) && (!sample || sampleContextKey === sampleExportContextKey()), nameCapture: deliveryCapture, outputLocale: locale })
      : await run(`timeline:render:${purpose}`, 'timeline.render', input)) as {id?: string; [key: string]: unknown} | null | undefined;
    if (sample) setExportPreviewAttempt(previous => (previous?.input.requestId === input.requestId ? { ...previous, submitting: false, ...(result && isTimelineRenderRecord(result, input) ? { exportId: result.id as string, receipt: result } : {}) } : previous) as typeof previous);
    if (result) { const matchingDelivery = !deliveryCapture || deliveryNameRef.current?.controller.acknowledge(deliveryCapture, result); if (purpose === 'preview') { updateView('activeMode', 'editing'); setPreviewKind('timeline'); } else if (!sample && matchingDelivery && deliveryPanelChoice === panelIntent.current && deliveryProjectId === currentProject.current && deliveryRangeVersion === exportCheckContext().rangeVersion) { setDeliveryAttempt({ projectId: deliveryProjectId as string, id: result.id as string }); setShowExports(false); return; } if (purpose !== 'preview' && !sample) notify(msg('shell.timelineExportStarted')); }
  }
  async function previewSource(asset: AppAsset): Promise<void> {
    if(asset.sha256===null&&['video/mp4','video/webm'].includes(asset.mimeType)){const prepared=await prepareStrongAsset(asset,'frame');if(!prepared)return;asset=prepared;}
    const owner = context();
    if (viewRef.current!.activeMode === 'canvas') {
      const choice = panelIntent.current;
      const current = () => isCurrent(owner) && viewRef.current!.activeMode === 'canvas' && choice === panelIntent.current && dataRef.current!.assets.some(item => item.id === asset.id && item.projectId === owner.projectId);
      if (!current() || !await guardNavigation(msg('shell.confirm.viewCanvasSource'), false, current) || !current()) return;
      navigationEpoch.current++;
      leaveReferencePage(); setPropertiesPage('inspector');
      updateView('canvas', { selectedId: null, selectedEdgeId: null, inspectorTab: 'settings', highlightedVersionId: null });
      setPreviewAsset(asset); setPanelOpen('inspector', true, 'canvas');
      return;
    }
    if ((viewRef.current!.editing.quickAssetId !== asset.id || subtitlesRef.current?.controller.hasUnsaved()) && !await guardNavigation(msg('shell.confirm.changeSource'))) return;
    if (!isCurrent(owner) || !dataRef.current!.assets.some(item => item.id === asset.id && item.projectId === owner.projectId)) return;
    navigationEpoch.current++;
    setPropertiesPage('inspector');
    updateView('editing', { quickAssetId: asset.id, selectedClipId: null, previewKind: 'source' });
  }
  async function addSavedSourceRange(snapshot: SourceRangeSnapshot): Promise<void> {
    const captured = context(), panelChoice = panelIntent.current;
    if (!snapshot || snapshot.scope !== sourceRangeScope || snapshot.projectId !== captured.projectId || !sameSourceSnapshot(snapshot as never, (sourceRanges.controller as unknown as {snapshot(): unknown}).snapshot() as never)) return;
    const state = dataRef.current;
    const plan = sourceRangeAddPlan({ snapshot, asset: state.assets.find(asset => asset.id === snapshot.assetId), timeline: state.timeline,
      blocked: isBusy('timeline:mutation') || isBusy('canvas:mutation') || pendingForProject(captured.projectId, {  }).some(entry => isMutationOperation(entry.operation) || entry.operation.startsWith('timeline.')) });
    if (!plan.valid || !plan.input) { notify(plan.reasonMessage as AppMessage, 'warning'); return; }
    // Capture exact primitives before dispatch. Saving a different source range
    // later cannot change this request, its retry receipt, or existing clips.
    if (isSequenceTimelineFormat(state.projectFormatVersion)) {
      await format5AddTimelineAsset(plan.input.assetId, plan.input.trackId, plan.input.startFrame, undefined,
        {inFrame: snapshot.inFrame, outFrame: snapshot.outFrame});
      return;
    }
    const result = await mutateTimeline('timeline.clip.add', { ...plan.input }, plan.expectedRevision);
    if (!result || !isCurrent(captured)) return;
    if (panelIntent.current === panelChoice) setPanelOpen('timeline', true, 'editing');
    notify(msg('shell.savedRangeAdded'));
  }
  function subjectFocusBasis(storyboardTaskId: string | null): string {
    const current = viewRef.current!;
    return JSON.stringify([current.activeMode, current.canvas.selectedId, current.canvas.selectedEdgeId, current.editing.selectedClipId, current.editing.quickAssetId, previewAssetRef.current?.id ?? null, storyboardTaskId]);
  }
  async function inspectSubject(subjectId: string): Promise<boolean> {
    const scope = subjectsRef.current?.state?.scope ?? null, owner = context(), choice = panelIntent.current;
    const current = (): boolean => Boolean(scope && isCurrent(owner) && choice === panelIntent.current && subjectsRef.current?.state?.scope === scope && subjectsRef.current.state.subjects[subjectId]);
    if (!current() || clipDraftRef.current?.hasPendingComposition()) return false;
    // Replacing a shot, clip or source inspector asks before discarding its draft.
    // Subject drafts are kept per subject, so moving between subjects never asks.
    const replaced = shotDirty || clipDirty || sourceDirty || subtitleDirty || Boolean(shotTextRef.current?.hasUnsaved() || clipDraftRef.current?.hasUnsaved() || subtitlesRef.current?.controller.hasUnsaved());
    if (replaced && !await guardNavigation(msg('shell.confirm.viewSubject'), false, current)) return false;
    if (!current()) return false;
    navigationEpoch.current++;
    leaveReferencePage(); setPropertiesPage('inspector');
    if (viewRef.current!.activeMode === 'canvas') updateView('canvas', { selectedId: null, selectedEdgeId: null, inspectorTab: 'settings', highlightedVersionId: null });
    setPreviewAsset(null); setStoryboardBatch(null);
    if (rightDockTab !== 'properties') { markPanelIntent(); setRightDockTab('properties'); }
    subjectsRef.current!.controller.selectSubject(subjectId, scope);
    setSubjectFocus({ subjectId, scope: scope as string, basis: subjectFocusBasis(null) });
    setPanelOpen('inspector', true);
    if (geometry.narrow) setMobilePanel('inspector');
    return true;
  }
  function canvasDrop(event: React.DragEvent<HTMLDivElement>): void {
    const assetId = event.dataTransfer.getData(ASSET_DRAG);
    if (!assetId) return;
    event.preventDefault(); const asset = dataRef.current!.assets.find(a => a.id === assetId);
    if (asset) addNode(assetKind(asset), asset, flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
  }
  const sortedShots = useMemo(() => [...data.shots].sort((a, b) => a.orderIndex - b.orderIndex), [data.shots]);
  const mioFollowFocus = useMemo<MioFollowFocus | null>(() => {
    if (!mioFollow || mioFollow.projectId !== data.project?.id) return null;
    const { focus } = mioFollow;
    if (!focus.target) return focus;
    // A placed result may reach Mio before the project refresh has painted it.
    if (!mioFollowTargetExists(focus.target)) return { ...focus, target: undefined, highlight: false, phase: focus.location ? focus.phase : 'idle' };
    if (focus.target.kind !== 'shot') return focus;
    const index = sortedShots.findIndex(shot => shot.id === focus.target?.id);
    return index < 0 ? focus : { ...focus, target: { ...focus.target, name: t('agent.follow.shot', { number: String(index + 1).padStart(2, '0') }) } };
  }, [mioFollow, data, sortedShots, mioFollowTargetExists, t]);
  const chosenShot = data.shots.find(s => s.id === selectedId);
  const format5HeaderShotNumber = useMemo(() => {
    if (!format5 || !chosenShot) return null;
    const film = format5BoardProjection?.projection.films.find(item => item.id === format5ActiveFilmId)
      ?? format5BoardProjection?.projection.films[0];
    const ids = film?.items.filter(item => item.kind === 'shot').map(item => item.nodeId) ?? [];
    const index = ids.includes(chosenShot.id) ? ids.indexOf(chosenShot.id) : sortedShots.findIndex(shot => shot.id === chosenShot.id);
    return index >= 0 ? String(index + 1).padStart(2, '0') : null;
  }, [format5, chosenShot, format5BoardProjection, format5ActiveFilmId, sortedShots]);
  const chosenNode = data.nodes.find(n => n.id === selectedId);
  const chosenClip = timeline?.clips.find(c => c.id === selectedClipId);
  const liveClipInspector = chosenClip ? { key: `${data.project?.id}:${chosenClip.id}:${inspectorEpoch}`, scope: `${currentProject.current}:${projectEpoch.current}:${inspectorEpoch}`, projectId: currentProject.current, clip: chosenClip, timeline, asset: data.assets.find(a => a.id === chosenClip.assetId),   collaboration: agentEditingProof(currentProject.current || '', 'timeline_clip', chosenClip.id) } : null;
  clipInspectorRetention.current = retainClipInspector(clipInspectorRetention.current, liveClipInspector as never, { pending: clipCompositionPending || Boolean(clipDraftRef.current?.hasPendingComposition()), dirty: clipDirty, connected: online && auth === true && !loading && !nativeLeaseRevoked.current });
  const displayedClipInspector = clipInspectorRetention.current.snapshot;
  const clipInspectorRetained = clipInspectorRetention.current.retained;
  clipConnectionBlocked.current = !online || auth !== true || clipInspectorRetained || nativeLeaseRevoked.current;
  const retainWorkbenchForClip = retainClipWorkbench(displayedClipInspector, clipCompositionPending || Boolean(clipDraftRef.current?.hasPendingComposition()), clipDirty);
  const retainWorkbenchForIdentity = projectEntryIdentityRef.current!.getState().identityBlocked && viewReady.current && data.project?.id === currentProject.current;
  const retainSettingsForIdentity = projectEntryIdentityRef.current!.getState().identityBlocked && webSettingsOpen;
  const staleClips = staleClipSources(timeline?.clips ?? [], data.shots, data.versions);
  const shotStatuses = useMemo(() => shotTimelineStatuses(timeline?.clips ?? [], data.shots, data.versions), [timeline, data.shots, data.versions]);
  const staleClipIds = (timeline?.clips ?? []).filter(clip => staleClips.has(clip.id)).sort((a, b) => a.startFrame - b.startFrame).map(clip => clip.id);
  const appendCandidates = appendableShots(sortedShots, shotStatuses);
  const sourceRefreshOutcome = sourceRefresh && sourceRefresh.projectId === data.project?.id && sourceRefresh.timelineId === timeline?.id && sourceRefresh.revision === timeline?.revision ? sourceRefresh : null;
  // The inspector gets a prepared line such as "V1 画面轨使用的是 V2", so it needs no timeline knowledge of its own.
  const shotTimelineView = (shotId: string | undefined): { stale: boolean; detail: string | null } | null => {
    const status = shotId ? shotStatuses.get(shotId) : undefined, placement = status?.placements[0];
    if (!status || !placement) return null;
    const lane = videoLaneLabel(timeline?.tracks ?? [], placement.trackId, locale), version = placement.versionNumber === null ? t('timeline.source.otherVersion') : `V${placement.versionNumber}`;
    return { stale: status.stale, detail: lane ? status.placements.length > 1 ? t('timeline.sync.status.laneMore', { lane, version, count: status.placements.length }) : t('timeline.sync.status.lane', { lane, version }) : null };
  };
  const sourceBanner = !format5 && timeline ? <TimelineSourceBanner key={sourceRefreshOutcome ? `outcome:${sourceRefreshOutcome.revision}` : 'stale'} staleClipIds={staleClipIds} outcome={sourceRefreshOutcome}
    describeSkip={skip => refreshSkipSentence(skip, { clips: timeline.clips, shots: data.shots, versions: data.versions, fps: timeline.fps || 30 }, locale)}
    busy={timelineBusy} canUndo={historyState.canUndo && (data.timelineHistory?.undoEntry as { operation?: unknown } | null | undefined)?.operation === 'timeline.clip.refreshSources'}
    onRefreshAll={clipIds => { void refreshStaleSources(clipIds); }} onSelectClip={clipId => { void selectClip(clipId, false); }} onUndo={() => changeTimelineHistory('undo')} onDismissOutcome={() => setSourceRefresh(null)} /> : null;
  const agentTimelineSelection = workspaceMode === 'editing' && propertiesPage === 'inspector' && !quickAssetId
    ? makeAgentTimelineClipSelection(timeline, selectedClipId, data.project?.id) : null;
  const agentTimelineGainSelection = workspaceMode === 'editing' && propertiesPage === 'inspector' && !quickAssetId
    ? makeAgentTimelineGainSelection(timeline, selectedClipId, data.project?.id, data.assets) : null;
  const gainBlockContext = { connected: workbenchReady && online && auth === true && !loading, dirty: inspectorDirty || formatDirty,
    recoveredDraft: agentClipDraftBlocked || Boolean(clipDraftRef.current?.hasUnsaved() || clipDraftRef.current?.getState().candidate), pending: timelineBusy };
  const gainTrackLocked=Boolean(chosenClip&&lockedTrackIds.has(chosenClip.trackId));
  const gainBlockedReason = gainTrackLocked ? renderCoreMessage('zh-Hans',msg('edit.track.lockedHint')) : agentTimelineGainBlockedReason(gainBlockContext);
  const gainBlockedDescriptor = gainTrackLocked ? msg('edit.track.lockedHint') : agentTimelineGainBlockedDescriptor(gainBlockContext);
  const agentTimelineBlockedDescriptor = lockedTrackIds.size ? msg('edit.track.lockedHint') : !online || auth !== true || loading ? msg('shell.waitProjectLoad')
    : inspectorDirty ? msg('shell.saveBeforeMoveReview')
      : timelineBusy ? msg('shell.timelineBusy') : '';
  const agentTimelineBlockedReason = renderCoreMessage('zh-Hans', agentTimelineBlockedDescriptor);
  const chosenVersion = data.versions.find(v => v.id === chosenShot?.selectedVersionId);
  const sourceAsset = data.assets.find(a => a.id === (quickAssetId || chosenClip?.assetId));
  const activeSourceClip = quickAssetId ? null : chosenClip ?? null;
  const speedPreviewActive = Boolean(
    speedEnabled
    && workbenchReady
    && workspaceMode === 'editing'
    && previewKind === 'source'
    && panelVisible('canvas')
    && activeSourceClip
    && sourceAsset
    && projectMedia.canRead(sourceAsset)
    && !previewAsset
    && !comparisonId,
  );
  const speedPreviewMedia = useSpeedPreviewMedia({
    projectId: data.project?.id ?? null,
    timeline: timeline as never,
    clip: activeSourceClip as never,
    asset: sourceAsset as never,
    active: speedPreviewActive,
    online,
    authenticated: auth === true,
    processingItems: speedProcessing.previewItems,
    rpc,
  });
  const speedPreviewAudioContext = useCallback((): TimelineAudioPreviewContext => {
    const workspaceScope = editorSession.current, saved = dataRef.current!.timeline, editing = viewRef.current!.editing;
    const readable = timelineAudioMediaReadable(saved, dataRef.current!.assets, projectMedia.canRead);
    const activeClip = editing.quickAssetId ? null : saved?.clips.find(item => item.id === editing.selectedClipId) ?? null;
    const timingKey = (activeClip as {timing?: unknown} | null)?.timing ? JSON.stringify((activeClip as {timing?: unknown}).timing) : 'none';
    const baseIdentity = timelineAudioPreviewSourceIdentity(saved, dataRef.current!.assets);
    return {
      scope: workspaceScope === null ? null : `${currentProject.current}:${projectEpoch.current}:${workspaceScope}:speed`,
      executionScope: `${navigationEpoch.current}:${viewRef.current!.activeMode}:${editing.previewKind}:${editing.selectedClipId}:${editing.quickAssetId}:${timingKey}`,
      projectId: projectSessionReady() && dataRef.current!.project?.id === currentProject.current ? currentProject.current : null,
      timelineId: saved?.id || null,
      revision: saved?.revision || null,
      durationFrames: saved?.durationFrames || 0,
      sourceIdentity: baseIdentity ? `${baseIdentity}:timing:${timingKey}` : '',
      connected: readable && projectSessionReady() && workspaceScope !== null && online && auth === true && !loading,
      visible: workbenchReady && workspaceMode === 'editing' && previewKind === 'source' && panelVisible('canvas') && !previewAsset && !comparisonIdRef.current && Boolean(activeClip),
      hasUnsavedDrafts: clipDirty || subtitleDirty || formatDirty || Boolean(clipDraftRef.current?.getState().candidate),
    };
  }, [workbenchReady, workspaceMode, previewKind, previewAsset, online, auth, loading, clipDirty, subtitleDirty, formatDirty]);
  const speedPreviewAudio = useSpeedPreviewAudio({
    enabled: speedPreviewActive,
    nativeAdmission: nativeAudioAdmission ?? undefined,
    context: speedPreviewAudioContext(),
    getContext: speedPreviewAudioContext,
    readPlan: (input, options) => rpc('timeline.audioPreview.plan', input, options as never),
    readContinuousPlan: (input, options) => rpc('timeline.audioPreview.continuousPlan', input, options as never),
  });
  const clipSpeedPreview = useMemo(
    () => speedEnabled && activeSourceClip && sourceAsset && previewKind === 'source' && projectMedia.canRead(sourceAsset)
      ? buildClipSpeedPreviewBinding({
          timeline: timeline as never,
          clip: activeSourceClip as never,
          asset: sourceAsset as never,
          sourceUrl: assetUrl(sourceAsset),
          fps: timeline?.fps || 30,
          media: speedPreviewMedia.media,
          awaitingOpticalProxy: speedPreviewMedia.awaitingOpticalProxy,
          processingItems: speedProcessing.previewItems,
          t: t as never,
          onRetryTask: taskId => { void speedProcessing.retry(taskId).then(() => speedPreviewMedia.refresh()); },
          onPlaybackStateChange: state => speedPreviewAudio.syncPlayback(state),
        })
      : null,
    [speedEnabled, timeline, activeSourceClip, sourceAsset, previewKind, speedPreviewMedia.media, speedPreviewMedia.awaitingOpticalProxy, speedPreviewMedia.refresh, speedProcessing.previewItems, speedProcessing.retry, speedPreviewAudio.syncPlayback, t, projectMedia.state.status],
  );
  const speedWaveformWindowForClip = useMemo(
    () => speedEnabled
      ? (clip: {readonly id: string; readonly assetId: string; readonly trackId: string; readonly startFrame: number; readonly durationFrames: number; readonly sourceInFrame?: number}, pixelsPerFrame: number, leftFrame: number, rightFrame: number) =>
          buildSpeedWaveformWindow(clip as never, timeline?.fps || 30, pixelsPerFrame, leftFrame, rightFrame)
      : undefined,
    [speedEnabled, timeline?.fps],
  );
  const speedProjectClipWaveform = useMemo(
    () => speedEnabled
      ? (clip: AppTimelineClip, window: Parameters<typeof projectSpeedClipWaveformEntry>[2], entry: Parameters<typeof projectSpeedClipWaveformEntry>[3]) =>
          projectSpeedClipWaveformEntry(clip as never, timeline?.fps || 30, window, entry)
      : undefined,
    [speedEnabled, timeline?.fps],
  );
  const speedRenderClipThumbnail = useMemo(
    () => speedEnabled
      ? (clip: AppTimelineClip, asset: AppAsset, widthPx: number, fps: number) =>
          (clip as {timing?: unknown}).timing
            ? <SpeedClipThumbnailStrip clip={clip as never} asset={asset as never} fps={fps} widthPx={widthPx} />
            : null
      : undefined,
    [speedEnabled],
  );
  const clipSource = (chosenClip && sourceForAsset(data, chosenClip.assetId)) as {asset: AppAsset; version: {id: string; number: number}; shot: {id: string; title: string} | null; node: {id: string} | null} | null;
  const rangeAsset = workspaceMode === 'editing' && quickAssetId ? sourceAsset : null;
  const rangeSelectionKey = `${currentProject.current}:${projectEpoch.current}:${workspaceMode}:${quickAssetId || ''}:${inspectorEpoch}`;
  const rangeSelectionEpoch = useRef<{key: string | null; serial: number}>({ key: null, serial: 0 });
  if (rangeSelectionEpoch.current.key !== rangeSelectionKey) rangeSelectionEpoch.current = { key: rangeSelectionKey, serial: rangeSelectionEpoch.current.serial + 1 };
  const sourceRangeScope = `${rangeSelectionKey}:${rangeSelectionEpoch.current.serial}`;
  const sourceRanges = useSourceRange({ scope: sourceRangeScope, projectId: workbenchReady ? data.project?.id : null, asset: rangeAsset,
    read: ((input: Record<string, unknown>) => rpc('asset.range.get', input)) as never,
    save: ((input: Record<string, unknown>) => run(`source-range:${input.assetId as string}`, 'asset.range.set', input, msg('shell.sourceRangeSaved'), { returnAfterNavigation: true })) as never,
    refreshGeneration: sourceRangeRefresh[`${data.project?.id}:${rangeAsset?.id}`] || 0, onDirtyChange: setSourceDirty });
  const sourceRangeBlocked = !online || loading || Boolean(busy['canvas:mutation'] || timelineBusy || activePending.some(entry => isMutationOperation(entry.operation)));
  const frameExtraction = useFrameExtraction({ projectId: workbenchReady ? data.project?.id : null, sourceScope: sourceRangeScope, sourceAsset: rangeAsset && projectMedia.canRead(rangeAsset) ? rangeAsset : null, assets: data.assets.filter(asset => projectMedia.canRead(asset)) as never[],
    visible: workbenchReady && workspaceMode === 'editing' && Boolean(quickAssetId && rangeAsset) && (panelVisible('canvas') || panelVisible('inspector') && rightDockTab === 'properties'),
    blocked: sourceRangeBlocked || !projectMedia.canRead(rangeAsset) || Object.values(busy).some(Boolean), rpc: rpc as never, createRequestId: requestId,
    onResult: (projectId: string) => { if (currentProject.current === projectId) void refresh(projectId); }, revealAsset: revealImageAsset });

  // A sampled video stays a normal preview source; only the active frame
  // workspace asks for its strong snapshot, then refreshes the public DTO.
  useEffect(()=>{
    if(!workbenchReady||workspaceMode!=='editing'||!quickAssetId||!rangeAsset||rangeAsset.sha256!==null)return;
    void prepareStrongAsset(rangeAsset,'frame');
  },[workbenchReady,workspaceMode,quickAssetId,rangeAsset?.id,rangeAsset?.sha256,rangeAsset?.referenceRevision,projectMedia.state.status]);

  // Shot detection: one controller for the dialog, the inspector summaries and the task views. A detection that
  // ends while its own dialog is closed is announced; an open dialog shows the outcome itself.
  const scenes = useSceneDetection({ projectId: workbenchReady ? data.project?.id : null, visible: workbenchReady, readOnly: false, rpc: rpc as never, createRequestId: requestId,
    onTaskSettled: (task: SceneTask) => {
      if (task.projectId !== currentProject.current) return;
      if (task.kind === 'shots') { storyboardSettled(task); return; }
      if (sceneTargetRef.current?.assetId === task.sourceAssetId) return;
      const name = dataRef.current!.assets.find(asset => asset.id === task.sourceAssetId)?.name || '';
      if (task.state === 'succeeded' && task.result) notify(msg('scene.notify.done', { name, count: task.result.cutCount + 1 }));
      else if (task.state === 'failed' || task.state === 'interrupted') notify(msg('scene.notify.failed', { name, reason: renderMessage(sceneErrorMessage(task.errorCode)) }), 'warning');
    } });
  const sceneAsset = sceneTarget && sceneTarget.projectId === data.project?.id ? data.assets.find(asset => asset.id === sceneTarget.assetId) ?? null : null;
  // A dialog whose project closed or whose video left the project is gone for good; it must not keep the task popover hidden.
  useEffect(() => { if (sceneTarget && (sceneTarget.projectId !== data.project?.id || !data.assets.some(asset => asset.id === sceneTarget.assetId))) setSceneTarget(null); }, [sceneTarget, data.project?.id, data.assets]);
  const sceneTaskContext = { t, renderMessage, name: (assetId: string) => data.assets.find(asset => asset.id === assetId)?.name, remaining: scenes.state.remaining, readOnly: false,
    onOpen: (task: SceneTask) => { const asset = dataRef.current!.assets.find(item => item.id === task.sourceAssetId); if (asset) openSceneDetection(asset, false); },
    onCancel: (task: SceneTask) => { void scenes.controller.cancel(task); },
    onRetry: (task: SceneShotsTask) => { void retryStoryboard(task); },
    onView: (task: SceneShotsTask) => { setShowTasks(false); void showStoryboard(task.id); } };
  const sceneTasks = scenes.state.tasks;
  const processingTasks = speedProcessingTaskViews(speedEnabled ? speedProcessing.items : [], timeline?.clips ?? [], t);
  const speedTaskDetails = new Map(buildSpeedProcessingTaskCenterEntries({
    enabled: speedEnabled,
    items: speedTasks,
    busyTaskIds: speedProcessing.busyTaskIds,
    clipNameFor: clipId => format5ClipName(clipId),
    t: t as never,
    onRetry: taskId => { void speedProcessing.retry(taskId); },
    onCancel: taskId => { void speedProcessing.cancel(taskId); },
  }).map(item => [item.key.replace(/^speed:/u, 'processing:'), item.detail] as const));
  const taskCenterProcessing = processingTasks.map(item => ({...item, detail: speedTaskDetails.get(item.key)}));
  const sceneSummary = (asset: AppAsset | null | undefined) => asset ? <AssetSceneSummary asset={asset} state={scenes.state} controller={scenes.controller} onOpen={() => openSceneDetection(asset, false)} /> : null;
  const storyboardTask = storyboardBatch && storyboardBatch.projectId === data.project?.id ? sceneTasks.find((task): task is SceneShotsTask => task.id === storyboardBatch.taskId && task.kind === 'shots') ?? null : null;
  const storyboardShown = Boolean(storyboardTask?.state === 'succeeded' && workspaceMode === 'canvas');
  const storyboardUndo = storyboardTask ? scenes.state.undo[storyboardTask.id] : undefined;
  const storyboardSummary = storyboardTask && storyboardShown ? storyboardBatchSummary(storyboardTask, data.shots, storyboardUndo?.undo?.blockers ?? null) : null;
  const storyboardEdited = storyboardShown ? (storyboardUndo?.undo?.blockers ?? []).filter(blocker => blocker.reason === 'EDITED').map(blocker => blocker.shotId).join(',') : '';
  const storyboardBusy = scenes.state.phase !== 'idle' || Boolean(scenes.state.pending);
  // A storyboard already read as changed cannot be undone from its toast either.
  const toastBlocked = storyboardBusy || Boolean(storyboardToast && scenes.state.undo[storyboardToast.taskId]?.undo?.available === false);
  // Selecting anything else, or the batch being undone elsewhere, ends the batch selection.
  useEffect(() => { if (storyboardBatch && (selectedId || previewAsset || storyboardBatch.projectId !== data.project?.id || storyboardTask && storyboardTask.state !== 'succeeded')) setStoryboardBatch(null); }, [storyboardBatch, selectedId, previewAsset, data.project?.id, storyboardTask?.state]);
  useEffect(() => { if (storyboardToast && storyboardToast.projectId !== data.project?.id) setStoryboardToast(null); }, [storyboardToast, data.project?.id]);
  useEffect(() => { if (clipAudioToast && clipAudioToast.projectId !== data.project?.id) setClipAudioToast(null); }, [clipAudioToast, data.project?.id]);
  const fcpExportBridge = readFcpExportBridge();
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [fcpOpen, setFcpOpen] = useState(false);
  const [fcpPhase, setFcpPhase] = useState<FcpExportDialogPhase>('setup');
  const [fcpPreview, setFcpPreview] = useState<FcpExportPreviewOutput | null>(null);
  const [fcpPreviewLoading, setFcpPreviewLoading] = useState(false);
  const [fcpPreviewError, setFcpPreviewError] = useState(false);
  const [fcpName, setFcpName] = useState('');
  const [fcpCopyMedia, setFcpCopyMedia] = useState(true);
  const [fcpDestination, setFcpDestination] = useState<FcpExportDestination>({kind: 'project'});
  const [fcpDisplayPath, setFcpDisplayPath] = useState('');
  const [fcpStartingProjects, setFcpStartingProjects] = useState<ReadonlySet<string>>(new Set());
  const [fcpCancelling, setFcpCancelling] = useState(false);
  const [fcpActiveExportId, setFcpActiveExportId] = useState<string | null>(null);
  const [fcpFinalCutInstalled, setFcpFinalCutInstalled] = useState(false);
  const [fcpTasks, setFcpTasks] = useState<FcpExportTaskRecord[]>([]);
  const [fcpDoneToast, setFcpDoneToast] = useState<FcpExportTaskRecord | null>(null);
  const fcpPreviewSeqRef = useRef(0);
  const fcpDialogEpoch = useRef(0);
  const fcpStartInFlight = useRef(new Map<string, string>());
  const fcpCompletionPresented = useRef(new Set<string>());
  const fcpOpenRef = useRef(false);
  const fcpActiveExportIdRef = useRef<string | null>(null);
  const fcpTasksRef = useRef<FcpExportTaskRecord[]>([]);
  fcpOpenRef.current = fcpOpen;
  fcpActiveExportIdRef.current = fcpActiveExportId;
  fcpTasksRef.current = fcpTasks;
  const projectFcpTasks = useMemo(
    () => fcpTasks.filter(item => item.projectId === data.project?.id),
    [fcpTasks, data.project?.id],
  );
  const fcpStarting = Boolean(data.project?.id && fcpStartingProjects.has(data.project.id));
  const activeFcpExportCount = projectFcpTasks.filter(item => item.status === 'running').length;
  const fcpActiveTask = fcpActiveExportId
    ? projectFcpTasks.find(item => item.exportId === fcpActiveExportId) ?? null
    : null;
  const fcpExportAvailable = Boolean(fcpExportBridge && isSequenceTimelineFormat(data.projectFormatVersion));
  const canOpenFcpExport = Boolean(fcpExportAvailable && data.project?.id && online && auth === true && !loading);
  useEffect(() => {
    const projectId = data.project?.id;
    if (!fcpExportAvailable || !projectId) return;
    setFcpTasks(previous => mergeFcpExportHistory(previous, projectId, data.exports));
  }, [fcpExportAvailable, data.project?.id, data.exports]);
  useEffect(() => {
    fcpPreviewSeqRef.current += 1;
    fcpDialogEpoch.current += 1;
    fcpOpenRef.current = false;
    fcpActiveExportIdRef.current = null;
    setShowExportMenu(false);
    setFcpOpen(false);
    setFcpPreview(null);
    setFcpPreviewLoading(false);
    setFcpPreviewError(false);
    setFcpActiveExportId(null);
    setFcpDoneToast(null);
  }, [data.project?.id]);
  useEffect(() => {
    if (!fcpOpenRef.current || !fcpActiveExportId?.startsWith('failed:')) return;
    const accepted = projectFcpTasks.find(task => !task.exportId.startsWith('failed:') && 'failed:' + task.requestId === fcpActiveExportId);
    if (!accepted) return;
    fcpActiveExportIdRef.current = accepted.exportId;
    setFcpActiveExportId(accepted.exportId);
    if (accepted.status === 'cancelled') closeFcpExport();
    else setFcpPhase(accepted.status);
  }, [fcpActiveExportId, projectFcpTasks]);
  useEffect(() => {
    if (fcpOpenRef.current && fcpPhase === 'running' && fcpActiveTask?.status === 'cancelled') closeFcpExport();
  }, [fcpActiveTask?.status, fcpPhase]);
  useEffect(() => {
    const projectId = data.project?.id;
    if (!fcpExportAvailable || !projectId || projectId !== currentProject.current) return;
    const pendingRequestId = fcpStartInFlight.current.get(projectId);
    const completed = projectFcpTasks.filter(task => task.status === 'done' && task.result
      && task.awaitingCompletion && task.requestId !== pendingRequestId);
    if (completed.length === 0) return;
    for (const task of completed) {
      if (fcpCompletionPresented.current.has(task.exportId)) continue;
      fcpCompletionPresented.current.add(task.exportId);
      if (fcpOpenRef.current && fcpActiveExportIdRef.current === task.exportId) {
        refreshFcpFinalCutInstalled();
        setFcpPhase('done');
      } else setFcpDoneToast(task);
    }
    const delivered = new Set(completed.map(task => task.exportId));
    setFcpTasks(prev => prev.map(task => task.projectId === projectId && delivered.has(task.exportId)
      ? {...task, awaitingCompletion: false} : task));
  }, [fcpExportAvailable, data.project?.id, projectFcpTasks]);
  function refreshFcpFinalCutInstalled(): void {
    const bridge = readFcpExportBridge();
    if (!bridge) { setFcpFinalCutInstalled(false); return; }
    void bridge.finalCutInstalled().then(installed => {
      setFcpFinalCutInstalled(Boolean(installed));
    }).catch(() => {
      setFcpFinalCutInstalled(false);
    });
  }
  async function loadFcpPreview(projectId: string, copyMedia: boolean, options: {resetFields: boolean}): Promise<void> {
    const seq = ++fcpPreviewSeqRef.current;
    setFcpPreviewLoading(true);
    setFcpPreviewError(false);
    try {
      const raw = await rpc('export.fcpxml.preview', {projectId, copyMedia});
      if (seq !== fcpPreviewSeqRef.current || currentProject.current !== projectId) return;
      const parsed = fcpExportPreviewOutputSchema.safeParse(raw);
      if (!parsed.success) {
        setFcpPreviewError(true);
        return;
      }
      setFcpPreview(parsed.data);
      if (options.resetFields) {
        setFcpName(parsed.data.defaultName);
        setFcpDestination({kind: 'project'});
        setFcpDisplayPath(parsed.data.projectDestination.displayPath);
      } else {
        setFcpDisplayPath(prev => prev || parsed.data.projectDestination.displayPath);
      }
    } catch {
      if (seq !== fcpPreviewSeqRef.current || currentProject.current !== projectId) return;
      setFcpPreviewError(true);
    } finally {
      if (seq === fcpPreviewSeqRef.current) setFcpPreviewLoading(false);
    }
  }
  function openFcpExport(): void {
    const projectId = currentProject.current;
    if (!canOpenFcpExport || !projectId) return;
    if (clipDraftRef.current?.hasPendingComposition()) return;
    markPanelIntent();
    setShowTasks(false);
    setShowImage(false);
    setShowDelivery(false);
    const current = fcpTasksRef.current.find(item => item.projectId === projectId && (item.status === 'running' || item.startUncertain));
    if (current) {
      handleFcpOpenTask(current);
      return;
    }
    fcpDialogEpoch.current += 1;
    fcpOpenRef.current = true;
    fcpActiveExportIdRef.current = null;
    setFcpActiveExportId(null);
    setFcpPreview(null);
    setFcpPreviewError(false);
    setFcpName('');
    setFcpCopyMedia(true);
    setFcpDestination({kind: 'project'});
    setFcpDisplayPath('');
    setFcpPhase('setup');
    setFcpOpen(true);
    refreshFcpFinalCutInstalled();
    void loadFcpPreview(projectId, true, {resetFields: true});
  }
  function handleFcpCopyMediaChange(next: boolean): void {
    const projectId = currentProject.current;
    setFcpCopyMedia(next);
    if (!projectId) return;
    void loadFcpPreview(projectId, next, {resetFields: false});
  }
  async function handleFcpChooseDestination(fromFailed = false): Promise<void> {
    const bridge = readFcpExportBridge();
    if (!bridge) return;
    const projectId = currentProject.current, dialogEpoch = fcpDialogEpoch.current;
    try {
      const chosen = await bridge.chooseDestination();
      if (currentProject.current !== projectId || dialogEpoch !== fcpDialogEpoch.current || !fcpOpenRef.current) return;
      if (!isFcpExportChosenDestination(chosen)) return;
      setFcpDestination({kind: 'chosen', token: chosen.token});
      setFcpDisplayPath(chosen.displayPath);
      if (fromFailed) {
        setFcpActiveExportId(null);
        setFcpPhase('setup');
        if (projectId && !fcpPreview) {
          void loadFcpPreview(projectId, fcpCopyMedia, {resetFields: false});
        }
      }
    } catch {
      // Native picker cancellation or rejection keeps the current location.
    }
  }
  function parseFcpThrownError(error: unknown): FcpExportError {
    if (error && typeof error === 'object') {
      const record = error as {
        code?: unknown;
        shortBytes?: unknown;
        file?: unknown;
        values?: {shortBytes?: unknown; file?: unknown};
        details?: {shortBytes?: unknown; file?: unknown};
      };
      const shortBytes = typeof record.values?.shortBytes === 'number'
        ? record.values.shortBytes
        : typeof record.shortBytes === 'number'
          ? record.shortBytes
          : typeof record.details?.shortBytes === 'number' ? record.details.shortBytes : undefined;
      const file = typeof record.values?.file === 'string'
        ? record.values.file
        : typeof record.file === 'string'
          ? record.file
          : typeof record.details?.file === 'string' ? record.details.file : undefined;
      const values = shortBytes !== undefined || file !== undefined
        ? {...(shortBytes !== undefined ? {shortBytes} : {}), ...(file !== undefined ? {file} : {})}
        : undefined;
      const parsed = fcpExportErrorSchema.safeParse({
        code: record.code,
        ...(values ? {values} : {}),
      });
      if (parsed.success) return parsed.data;
    }
    return {code: 'EXPORT_FAILED'};
  }
  async function startFcpExport(params: {
    input: FcpExportStartInput;
    displayPath: string;
    missing: FcpExportTaskRecord['missing'];
    approximations: FcpExportTaskRecord['approximations'];
    alreadyUncertain?: boolean;
  }): Promise<void> {
    const {input, displayPath, missing, approximations} = params;
    if (!input.name || currentProject.current !== input.projectId || fcpStartInFlight.current.has(input.projectId)) return;
    fcpStartInFlight.current.set(input.projectId, input.requestId);
    const owner = {projectId: input.projectId, projectEpoch: projectEpoch.current, dialogEpoch: fcpDialogEpoch.current};
    const viewing = () => ownsFcpStartPresentation(owner, {
      projectId: currentProject.current, projectEpoch: projectEpoch.current, dialogEpoch: fcpDialogEpoch.current,
    }, fcpOpenRef.current);
    setFcpStartingProjects(new Set(fcpStartInFlight.current.keys()));
    setFcpDoneToast(current => current?.projectId === input.projectId ? null : current);
    const base = {
      projectId: input.projectId, kind: FCP_EXPORT_TASK_KIND, name: input.name,
      requestId: input.requestId, startInput: input, displayPath, missing, approximations,
      progress: {files: 0, totalFiles: 0, bytes: 0, totalBytes: 0},
      createdAt: new Date().toISOString(),
    };
    try {
      const raw = await rpc('export.fcpxml.start', input);
      const parsed = fcpExportStartOutputSchema.safeParse(raw);
      if (!parsed.success) throw {code: 'EXPORT_FAILED'};
      const record: FcpExportTaskRecord = {
        ...base, exportId: parsed.data.exportId, status: 'running', awaitingCompletion: true,
      };
      const existing = fcpTasksRef.current.find(item => item.projectId === input.projectId && item.exportId === record.exportId);
      setFcpTasks(prev => mergeFcpStartReceipt(prev, record));
      if (viewing()) {
        if (existing?.status === 'cancelled') closeFcpExport();
        else {
          fcpActiveExportIdRef.current = record.exportId;
          setFcpActiveExportId(record.exportId);
          setFcpPhase(existing?.status ?? 'running');
        }
      }
    } catch (error) {
      const failedRecord: FcpExportTaskRecord = {
        ...base, exportId: `failed:${input.requestId}`, status: 'failed', error: parseFcpThrownError(error),
        startUncertain: params.alreadyUncertain || !(error instanceof ApiError && error.definitive),
      };
      const accepted = fcpTasksRef.current.find(task => task.projectId === input.projectId
        && task.requestId === input.requestId && task.exportId !== failedRecord.exportId);
      setFcpTasks(prev => {
        const saved = prev.find(item => item.projectId === input.projectId
          && item.requestId === input.requestId && item.exportId !== failedRecord.exportId);
        return saved
          ? mergeFcpStartReceipt(prev, {...base, exportId: saved.exportId, status: 'running', awaitingCompletion: true})
          : [failedRecord, ...prev.filter(item => item.exportId !== failedRecord.exportId)];
      });
      if (viewing()) {
        if (accepted?.status === 'cancelled') closeFcpExport();
        else {
          fcpActiveExportIdRef.current = accepted?.exportId ?? failedRecord.exportId;
          setFcpActiveExportId(fcpActiveExportIdRef.current);
          setFcpPhase(accepted?.status ?? 'failed');
        }
      }
    } finally {
      fcpStartInFlight.current.delete(input.projectId);
      setFcpStartingProjects(new Set(fcpStartInFlight.current.keys()));
    }
  }
  function handleFcpStart(): void {
    const projectId = currentProject.current;
    if (!projectId || !fcpPreview) return;
    void startFcpExport({
      input: {projectId, requestId: requestId(), name: fcpName.trim(), copyMedia: fcpCopyMedia, destination: fcpDestination},
      displayPath: fcpDisplayPath || fcpPreview.projectDestination.displayPath,
      missing: fcpPreview.missing,
      approximations: fcpPreview.approximations,
    });
  }
  function handleFcpRetryTask(task: FcpExportTaskRecord): void {
    if (currentProject.current !== task.projectId || fcpStartInFlight.current.has(task.projectId)) return;
    const input = fcpRetryInput(task, requestId);
    if (!input) return;
    handleFcpOpenTask(task);
    void startFcpExport({
      input,
      displayPath: task.displayPath ?? '',
      missing: task.missing,
      approximations: task.approximations,
      alreadyUncertain: task.startUncertain,
    });
  }
  async function syncFcpTaskStatus(task: FcpExportTaskRecord): Promise<void> {
    try {
      const raw = await rpc('export.fcpxml.get', {projectId: task.projectId, exportId: task.exportId});
      const parsed = fcpExportGetOutputSchema.safeParse(raw);
      if (!parsed.success) return;
      const latest = fcpTasksRef.current.find(item => item.exportId === task.exportId);
      if (!latest || latest.projectId !== task.projectId) return;
      const updated = applyFcpTaskUpdate(latest, parsed.data);
      if (updated === latest) return;
      const complete = !needsFcpTaskStatus(updated);
      setFcpTasks(prev => prev.map(item => item.exportId === updated.exportId
        ? applyFcpTaskUpdate(item, parsed.data) : item));
      if (!complete || updated.status === 'done') return;
      const viewingInDialog = fcpOpenRef.current
        && fcpActiveExportIdRef.current === updated.exportId
        && currentProject.current === updated.projectId;
      if (updated.status === 'failed') {
        if (viewingInDialog) {
          setFcpPhase('failed');
        }
      } else if (updated.status === 'cancelled') {
        if (viewingInDialog) {
          closeFcpExport();
        }
      }
    } catch {
      // Transient polling errors retry on the next 1s tick.
    }
  }
  async function handleFcpCancelTask(task: FcpExportTaskRecord): Promise<void> {
    if (fcpCancelling) return;
    setFcpCancelling(true);
    try {
      const raw = await rpc('export.fcpxml.cancel', {projectId: task.projectId, exportId: task.exportId});
      const parsed = fcpExportCancelOutputSchema.safeParse(raw);
      if (!parsed.success) return;
      if (parsed.data.status === 'cancelled') {
        setFcpTasks(prev => prev.map(item => (item.exportId === task.exportId ? {...item, status: 'cancelled'} : item)));
        if (fcpOpenRef.current && fcpActiveExportIdRef.current === task.exportId) {
          closeFcpExport();
        }
      } else {
        await syncFcpTaskStatus(task);
      }
    } catch {
      // Keep current running view if cancel request fails.
    } finally {
      setFcpCancelling(false);
    }
  }
  function handleFcpRevealTask(task: FcpExportTaskRecord): void {
    const bridge = readFcpExportBridge();
    if (!bridge) return;
    void bridge.reveal({projectId: task.projectId, exportId: task.exportId}).catch(() => false);
  }
  function handleFcpOpenInFinalCutTask(task: FcpExportTaskRecord): void {
    const bridge = readFcpExportBridge();
    if (!bridge) return;
    void bridge.openInFinalCut({projectId: task.projectId, exportId: task.exportId}).catch(() => false);
  }
  function handleFcpOpenTask(task: FcpExportTaskRecord): void {
    if (currentProject.current !== task.projectId || !fcpExportAvailable) return;
    fcpDialogEpoch.current += 1;
    fcpOpenRef.current = true;
    fcpActiveExportIdRef.current = task.exportId;
    setShowTasks(false);
    setFcpActiveExportId(task.exportId);
    setFcpName(task.name);
    setFcpPreview(null);
    setFcpDisplayPath(task.displayPath ?? '');
    if (task.startInput) {
      setFcpCopyMedia(task.startInput.copyMedia);
      setFcpDestination(task.startInput.destination);
    }
    if (task.status === 'done') {
      refreshFcpFinalCutInstalled();
      setFcpPhase('done');
    } else if (task.status === 'failed') {
      setFcpPhase('failed');
    } else if (task.status === 'running') {
      setFcpPhase('running');
    } else {
      setFcpPhase('setup');
      const copyMedia = task.startInput?.copyMedia ?? true;
      setFcpCopyMedia(copyMedia);
      void loadFcpPreview(task.projectId, copyMedia, {resetFields: !task.startInput});
    }
    setFcpOpen(true);
  }
  function closeFcpExport(): void {
    fcpOpenRef.current = false;
    fcpDialogEpoch.current += 1;
    fcpPreviewSeqRef.current += 1;
    setFcpOpen(false);
  }
  const fcpTaskHandlers = {
    t,
    renderMessage,
    onOpen: handleFcpOpenTask,
    onCancel: (task: FcpExportTaskRecord) => { void handleFcpCancelTask(task); },
    onReveal: handleFcpRevealTask,
    onRetry: handleFcpRetryTask,
  };
  const hasFcpTasksToRead = fcpExportAvailable && projectFcpTasks.some(needsFcpTaskStatus);
  useEffect(() => {
    if (!hasFcpTasksToRead) return;
    const inFlight = new Set<string>();
    const pollAll = () => {
      for (const task of fcpTasksRef.current) {
        if (inFlight.size >= 4) break;
        if (task.projectId !== currentProject.current || !needsFcpTaskStatus(task) || inFlight.has(task.exportId)) continue;
        inFlight.add(task.exportId);
        void syncFcpTaskStatus(task).finally(() => { inFlight.delete(task.exportId); });
      }
    };
    pollAll();
    const timer = window.setInterval(pollAll, 1000);
    return () => window.clearInterval(timer);
  }, [hasFcpTasksToRead, data.project?.id]);
  // A shot of the batch that was edited, generated or connected can block its undo; read it again then.
  const storyboardSignature = storyboardSummary ? JSON.stringify([storyboardSummary.shotIds.map(id => { const shot = data.shots.find(item => item.id === id); return [id, shot?.revision, shot?.selectedVersionId]; }), data.edges.length, data.jobs.length]) : '';
  useEffect(() => { if (storyboardSignature && storyboardTask) void scenes.controller.checkUndo(storyboardTask.id); }, [storyboardSignature]);
  // Frame the batch once its shots are on the canvas.
  useEffect(() => {
    if (!storyboardSummary || !storyboardBatch || storyboardFitted.current === storyboardBatch.taskId) return;
    const ids = storyboardSummary.shotIds.filter(id => nodes.some(node => node.id === id));
    if (!ids.length) return;
    storyboardFitted.current = storyboardBatch.taskId;
    const captured = context();
    requestAnimationFrame(() => requestAnimationFrame(() => { if (isCurrent(captured) && viewRef.current!.activeMode === 'canvas') flow.fitView({ nodes: ids.map(id => ({ id })), padding: flowFitPadding(canvasFitPadding(.2)), duration: 250, minZoom: .3, maxZoom: 1 }); }));
  }, [storyboardSummary?.shotIds.join(','), storyboardBatch?.taskId, nodes.length]);
  // ⌘Z / Ctrl+Z undoes the storyboard while its toast is up on the canvas.
  useEffect(() => {
    const toast = storyboardToast;
    if (nativeMenuBridge || !toast || workspaceMode !== 'canvas' || toastBlocked || canvasEditingEnabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (timelineHistoryActionForKey(event, { modalOpen: hasOpenWorkbenchModal(document) }) !== 'undo') return;
      event.preventDefault();
      void undoStoryboard(toast.taskId);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });
  const storyboardPanel = storyboardTask && storyboardSummary ? <StoryboardBatchInspector task={storyboardTask} sourceName={data.assets.find(asset => asset.id === storyboardTask.sourceAssetId)?.name ?? null} shots={data.shots}
    keyframes={(storyboardTask.shots ?? []).map(item => ({ assetId: item.assetId, url: projectMedia.canRead(item.assetId) ? assetUrl(data.assets.find(asset => asset.id === item.assetId)) || undefined : undefined }))} undo={storyboardUndo} readOnly={false} busy={storyboardBusy}
    unconfirmed={scenes.state.phase === 'unknown' && scenes.state.pending?.operation === 'scene.shots.undo' && scenes.state.pending.input.taskId === storyboardTask.id}
    onUndo={() => { void undoStoryboard(storyboardTask.id); }} onRecheck={() => { void scenes.controller.checkUndo(storyboardTask.id); }}
    onReconcile={() => { void scenes.controller.reconcileUnknown(); }} onResend={() => { void scenes.controller.retryUnknown(); }} /> : null;

  const dispositionScope = `${currentProject.current}:${projectEpoch.current}`;
  const dispositionBlocked = !online || loading || Boolean(busy['canvas:mutation'] || activePending.some(entry => isMutationOperation(entry.operation)));
  const dispositions = useAssetDispositions({ scope: dispositionScope, projectId: workbenchReady ? (data.project?.id ?? null) : null, assets: data.assets as never[],
    read: ((input: Record<string, unknown>) => rpc('asset.disposition.list', input)) as never,
    save: (input: Record<string, unknown>) => run(dispositionKey(input.assetId as string), 'asset.disposition.set', input, msg('shell.assetMarkSaved'), { returnAfterNavigation: true }),
    hasPending: ((projectId: string | null) => pendingForProject(projectId as string, { strict: true }).some(entry => isMutationOperation(entry.operation))) as never,
    pendingState: activePending.some(entry => isMutationOperation(entry.operation)), blocked: dispositionBlocked, refreshGeneration: dispositionRefresh[data.project?.id as string] || 0 });
  const annotationScope = `${editorSession.current}:${currentProject.current}:${projectEpoch.current}`;
  const annotationBlocked = !online || auth !== true || loading || dispositionBlocked;
  const annotations = useAssetAnnotations({ scope: annotationScope, ownerScope: JSON.stringify([editorSession.current, currentProject.current]) as never, projectId: workbenchReady ? (data.project?.id ?? null) : null, assets: data.assets as never[],
    read: input => rpc('asset.annotation.list', input),
    save: async input => { let failure; const result = await run(annotationKey(input.assetId), 'asset.annotation.set', input, msg('annotations.savedToast'), { returnAfterNavigation: true, errorMessage: annotationError, onFailure: (error, outcome) => { failure = { error, ...outcome }; } }); return { result, failure }; },
    canSave: () => !annotationBlocked,
    hasPending: (projectId, assetId, ownerScope) => { return pendingForProject(projectId as string, { strict: true,  }).some(entry => isMutationOperation(entry.operation) && (!assetId || entry.operation === 'asset.annotation.set' && entry.input.assetId === assetId)); },
    pendingAssetIds: (projectId, ownerScope) => { return pendingForProject(projectId as string, { strict: true,  }).filter(entry => entry.operation === 'asset.annotation.set').map(entry => entry.input.assetId) as string[]; },
    pendingState: activePending, refreshGeneration: annotationRefresh[data.project?.id as string] || 0, registry: nativeCloseRegistry.current });
  const subjectScope = `${currentProject.current}:${projectEpoch.current}:${inspectorEpoch}`;
  const subjectBlocked = !online || loading || (tasksRef.current!.blocked as unknown as (projectId: string | null, lane?: string) => boolean)(currentProject.current, 'subject:mutation');
  const subjects = useSubjects({ scope: subjectScope, projectId: workbenchReady ? (data.project?.id ?? null) : null, assets: data.assets as never[], shotIds: data.shots.map(shot => shot.id),
    read: ((operation: string, input: Record<string, unknown>) => rpc(operation, input)) as never,
    save: (operation: string, input: Record<string, unknown>, options: RunOptions) => runDurable('subject:mutation', operation, input, msg('shell.planningLinkSaved'), { ...options, returnAfterNavigation: true }),
    hasPending: ((projectId: string) => (tasksRef.current!.blocked as unknown as (projectId: string | null, lane?: string) => boolean)(projectId, 'subject:mutation')) as never, blocked: subjectBlocked,
    pendingState: taskState, refreshGeneration: subjectRefresh[data.project?.id as string] || 0, onDirtyChange: setSubjectDirty });
  subjectsRef.current = subjects as unknown as SubjectsRuntime;
  // DL-a: subject names for the dialogue panel and the linked-cue marks on the
  // subtitle track. Both read only the loaded project; format 3/4 render none.
  const format5DialogueSubjects = useMemo(() => {
    const names: Record<string, string> = {};
    const list = (subjects.state?.list as {items?: readonly {id?: unknown; name?: unknown}[]} | undefined)?.items ?? [];
    for (const subject of list) if (typeof subject?.id === 'string' && typeof subject?.name === 'string' && subject.name) names[subject.id] = subject.name;
    for (const subject of Object.values(subjects.state?.subjects ?? {}) as {id?: unknown; name?: unknown}[]) {
      if (typeof subject?.id === 'string' && typeof subject?.name === 'string' && subject.name && names[subject.id] === undefined) names[subject.id] = subject.name;
    }
    return names;
  }, [subjects.state?.list, subjects.state?.subjects]);
  const format5DialogueCues = useMemo(() => {
    const marks = new Map<string, {shotName?: string}>();
    const counts = new Map<string, number>();
    if (!format5) return {marks, counts};
    const titles = new Map((data.shots as {id: string; title?: string}[]).map(shot => [shot.id, shot.title ?? '']));
    for (const cue of (timeline?.subtitles?.cues ?? []) as {id: string; dialogueRef?: {shotId?: unknown} | null}[]) {
      const shotId = cue.dialogueRef?.shotId;
      if (typeof shotId !== 'string') continue;
      const shotName = titles.get(shotId) || undefined;
      marks.set(cue.id, shotName ? {shotName} : {});
      counts.set(shotId, (counts.get(shotId) ?? 0) + 1);
    }
    return {marks, counts};
  }, [format5, timeline?.subtitles?.cues, data.shots]);
  // Angle and lighting batches (C7c). A batch and its retries and undo are
  // exact-replay writes resolved by reading the batch again, not durable edit
  // tasks; each image is an ordinary image edit, paid ones approved here. A
  const variantReviews = useMemo(() => createImageReviewClient(), []), variantSettings = useMemo(() => createImageSettingsClient(), []);
  const subjectVariants = useSubjectVariants({ scope: subjectScope, projectId: workbenchReady ? (data.project?.id ?? null) : null,
    read: (operation, input) => rpc(operation, input), write: (operation, input) => rpc(operation, input), image: (operation, input) => rpc(operation, input, {outputLocale:locale}),
    approve: review => variantReviews.approve(review), settings: () => variantSettings.read(),
    mockAvailable: () => mockGenerationAvailable,
    onVersions: (subjectId, hidden) => { if (hidden.length) subjects.controller.forgetVersions(subjectId, hidden); void subjects.controller.read(); } });
  const subjectFocusActive = Boolean(subjectFocus && libraryTab === 'subjects' && subjects.state?.scope === subjectFocus.scope && subjects.state.subjects[subjectFocus.subjectId] && subjectFocus.basis === subjectFocusBasis(storyboardBatch?.taskId ?? null));
  const subjectPanel = subjectFocusActive && subjectFocus ? <SubjectInspector subjects={subjects as never} variants={subjectVariants} mockAvailable={mockGenerationAvailable} onConfigureGeneration={() => openGlobalSettings('official')} subjectId={subjectFocus.subjectId} assets={data.assets as never} shots={data.shots as never} blocked={subjectBlocked}  onShowTasks={() => openTasks()} onInspectShot={id => { void inspect(id, 'settings', null, { reveal: true }); }} /> : null;
  const previsFrameInfo = previsFrame(data.timeline);
  const previsFramePresetId = timelineOutputPreset(data.timeline ?? DEFAULT_TIMELINE_OUTPUT_PRESET)?.id ?? null;
  const chosenPrevis = chosenNode?.type === 'previs' && isPrevisNodeRecord(chosenNode) ? chosenNode : null;
  const previsKeyframeThumbs = usePrevisKeyframeThumbnails({ projectId: workbenchReady ? (data.project?.id ?? null) : null, framePresetId: previsFramePresetId, node: chosenPrevis, generation: previsGeneration, read: (operation, input) => rpc(operation, input) });
  const previsPanel = chosenPrevis && data.project ? <PrevisInspector key={`previs:${data.project.id}:${chosenPrevis.id}`} node={chosenPrevis} frame={previsFrameInfo} readOnly={false} busy={Boolean(busy[`save:${chosenPrevis.id}`])}
    protectEditing={content => <AgentEditingBoundary workspaceScope={editorSession.current||'unverified'} disabled={false} projectId={data.project?.id} targets={[{kind:'node',id:chosenPrevis.id,revision:chosenPrevis.revision}]} canRelease={() => !isBusy(`save:${chosenPrevis.id}`)}>{content}</AgentEditingBoundary>}
    shots={data.shots} edges={data.edges} keyframeThumbnails={previsKeyframeThumbs}
    onRename={label => format5
      ? format5BoardUpdateNode(chosenPrevis.id, {name: label}, Number(chosenPrevis.revision) || 0)
      : saveNode(chosenPrevis.id, chosenPrevis.revision, { label })} onOpen={() => openPrevis(chosenPrevis.id)} /> : null;
  const selectedCanvasAsset = chosenNode?.assetId || chosenVersion?.assetId || chosenShot?.referenceAssetIds?.[0] || (!chosenNode && !chosenShot && canvasAssetSelectionRef.current?.projectId === currentProject.current && canvasAssetSelectionRef.current?.epoch === projectEpoch.current ? canvasAssetSelectionRef.current.id : null);
  const librarySource = workspaceMode === 'editing' ? sourceAsset : previewAsset || data.assets.find(asset => asset.id === selectedCanvasAsset);
  const inUseAssetIds = new Set([...(timeline?.clips || []).map(clip => clip.assetId), ...data.nodes.map(node => node.assetId), ...data.shots.flatMap(shot => generationReferences(shot).references.map(reference => reference.assetId)), ...data.shots.map(shot => data.versions.find(version => version.id === shot.selectedVersionId)?.assetId)].filter(Boolean));

  const timelineJobs = [...data.exports].filter(e => e.mode === 'timeline').sort((a, b) => b.createdAt!.localeCompare(a.createdAt!));
  const previewJob = timelineJobs.find(e => !e.snapshot?.exportRange && ['succeeded','completed','ready'].includes(e.status));
  const latestRender = timelineJobs[0];
  const jobs = useMemo(() => [...data.jobs].sort((a, b) => b.createdAt!.localeCompare(a.createdAt!)), [data.jobs]);
  // GE-b/Q-13: the editing generation panel is bound to the selected placeholder
  // clip and stays available when the user selects it again later.
  const editingPlaceholderShotId = format5EditingPlaceholderShotId();
  const editingGenerateShot = editingPlaceholderShotId
    ? data.shots.find(shot => shot.id === editingPlaceholderShotId) ?? null : null;
  const editingGenerateClip = editingGenerateShot && selectedClipId
    ? timeline?.clips.find(item => item.id === selectedClipId) ?? null : null;
  const editingGenerateJob = editingGenerateShot
    ? [...jobs].filter(job => job.shotId === editingGenerateShot.id)
      .sort((left, right) => String(right.createdAt ?? '').localeCompare(String(left.createdAt ?? '')))[0] ?? null : null;
  const activeCount = jobs.filter(activeJob).length;
  const activeRenderCount = timelineJobs.filter(item => ['queued','running'].includes(item.status)).length;
  // «Save clip sound» tasks share the exports channel but never appear in the
  // render history or dispositions; the task center and popover show them only
  // while they are queued/running.
  const clipAudioExports = data.exports.filter(item => item.mode === 'clip-audio');
  const activeClipAudioCount = clipAudioExports.filter(item => ['queued', 'running'].includes(item.status)).length;
  const runningTaskCount = activeCount + activeRenderCount + activeClipAudioCount + activeFcpExportCount + sceneTasks.filter(sceneTaskActive).length +
    processingTasks.filter(task => task.active).length;
  const taskCount = runningTaskCount + activePending.length + activeTasks.length;
  const selectedCount = data.shots.filter(s => s.selectedVersionId).length;
  const orderedExports = data.exports.filter(item => item.mode !== 'clip-audio' && !isFcpExportHistoryRow(item)
    && item.mode !== PREMIERE_EXPORT_TASK_KIND && item.kind !== PREMIERE_EXPORT_TASK_KIND).sort((a, b) => b.createdAt!.localeCompare(a.createdAt!));
  const saveIsDirty=Boolean(inspectorDirty||formatDirty||annotations.state?.dirtyCount);
  const historyHasPendingEdits = saveIsDirty || preferenceStatus.pending;
  const saveFailed=['error','conflict'].includes(preferenceStatus.phase);
  const formalExportRecord=deliveryAttempt&&deliveryAttempt.projectId===data.project?.id?orderedExports.find(item=>item.id===deliveryAttempt.id)??null:null;
  const reexportOwner = context(), reexportPanel = panelIntent.current;
  function reviewNewTimelineExport(exportId: string, fromHistory: boolean): void {
    const local = localDeliveryRef.current?.controller.getState();
    if (!showDelivery || showExports !== fromHistory || !isCurrent(reexportOwner) || reexportPanel !== panelIntent.current ||
        clipDraftRef.current?.hasPendingComposition() || !canOpenExport || !dataRef.current!.timeline?.clips.length ||
        isBusy('timeline:render:export') || local?.busy || local?.pending || pendingTimelineExport) return;
    const record = dataRef.current!.exports.find(item => item.id === exportId && item.projectId === reexportOwner.projectId);
    const completed = record && ['succeeded', 'completed', 'ready'].includes(record.status);
    if (!record || (completed ? record.mode !== 'timeline' || record.purpose !== 'export' : !['failed', 'cancelled'].includes(record.status))) return;
    try {
      if (pendingForProject(reexportOwner.projectId as string, {strict: true as never}).some(entry => entry.key === 'timeline:render:export')) return;
    } catch { return; }
    exportPreflight.controller.resetReview();
    sampleExportPreflight.controller.resetReview();
    setExportPreviewAttempt(null);
    setDeliveryAttempt(null);
    setExportContent('timeline');
    setDeliveryReviewVersion(value => value + 1);
    openTimelineExport();
  }
  const exportDetails=useExportActivity({projectId:data.project?.id||'',exportId:formalExportRecord?.id||'',status:formalExportRecord?.status||'',scope:JSON.stringify([currentProject.current,projectEpoch.current,navigationEpoch.current,panelIntent.current,showDelivery,showExports]),enabled:showDelivery&&!showExports&&online&&auth===true});
  const taskDispositions=useTaskDispositions({projectId:currentProject.current||'',scope:taskViewScope,enabled:Boolean(currentProject.current)&&showTasks,targets:[...jobs.map(item=>({kind:'generation' as const,taskId:item.id,status:item.status})),...orderedExports.map(item=>({kind:'render' as const,taskId:item.id,status:item.status})),...activeTasks.map(item=>({kind:'edit' as const,taskId:item.id,status:item.status}))]});
  // Previs cards show the latest card thumbnail the editor rendered and the project frame.
  const previsCardNodes = data.nodes.filter(node => node.type === 'previs' && Number.isSafeInteger(node.sceneRevision)).map(node => ({ id: node.id, sceneRevision: node.sceneRevision as number }));
  const previsThumbs = usePrevisThumbnails({ projectId: workbenchReady ? (data.project?.id ?? null) : null, framePresetId: previsFramePresetId, nodes: previsCardNodes, read: (operation, input) => rpc(operation, input) });
  // The editor closes with its project, and when its node is deleted elsewhere.
  useEffect(() => {
    if (!previsOpen) return;
    if (previsOpen.projectId !== data.project?.id) { setPrevisOpen(null); return; }
    if (!data.nodes.some(node => node.id === previsOpen.nodeId)) { setPrevisOpen(null); notify(msg('previs.editor.removed'), 'warning'); }
  }, [previsOpen, data.project?.id, data.nodes]);
  // While the editor is open it protects its node, so a Mio write to this
  // previs is refused as for any edit (C8 v2). A read-only copy edits nothing.
  const previsProtected = previsOpen ? previsOpen : null;
  useEffect(() => previsProtected ? holdAgentEditingTarget(previsProtected.projectId, { kind: 'node', id: previsProtected.nodeId, revision: 0 }) : undefined,
    [previsProtected?.projectId, previsProtected?.nodeId]);
  const previsRecord = previsOpen && previsOpen.projectId === data.project?.id ? data.nodes.find(node => node.id === previsOpen.nodeId) : undefined;
  // Format 5 saves the previs scene through the unified sequence entry; the
  // editor and its autosave keep their existing RPC shape.
  const previsEditorRpc = createPrevisEditorRpc({ rpc: (operation, input) => rpc(operation, input), format5,
    projectId: () => currentProject.current, requestId });
  const previsSubjects = format5 ? previsSubjectChoices(subjects.state?.subjects) : undefined;
  const previsEditor = previsOpen && data.project && isPrevisNodeRecord(previsRecord) ? createPortal(<PrevisEditorHost key={`${previsOpen.projectId}:${previsOpen.nodeId}`} node={previsRecord} projectName={data.project.name} frame={previsFrameInfo} framePresetId={previsFramePresetId}
    readOnly={false} thumbnailRevision={previsThumbs.thumbnails[previsRecord.id]?.sceneRevision ?? 0} rpc={previsEditorRpc} requestId={requestId} subjects={previsSubjects}
    onThumbnail={(nodeId, framePresetId, sceneRevision, dataBase64) => previsThumbs.put(previsOpen.projectId, framePresetId, nodeId, sceneRevision, dataBase64)}
    onClose={() => closePrevis(previsOpen.projectId)} closeRegistry={nativeCloseRegistry.current!}
    shots={data.shots} edges={data.edges} onImport={importPrevisImage} onSetFrame={setPrevisFrame} onUndoFrame={undoPrevisFrame} />, document.body) : null;
  const canvasEditingSupported = supportsCanvasEditing(data.projectFormatVersion, data.canvasEditBase);
  const canvasEditingEnabled = canvasEditingSupported && workspaceMode === 'canvas';
  const canvasOwner = canvasEditingSupported && data.project?.id ? captureProjectFeatureAdmission(data.project.id) : null;
  const canvasEditingScope = JSON.stringify([canvasOwner?.key, currentProject.current, projectEpoch.current, editorSession.current]);
  const canvasEditingWritable = Boolean(canvasEditingEnabled && canvasOwner && workbenchReady && online && !retainWorkbenchForIdentity &&
    !retainWorkbenchForClip && !busy['canvas:mutation'] && !referenceBusy &&
    !activePending.some(entry => isMutationOperation(entry.operation)) && !inspectorDirty && !previsOpen);
  const canvasShotIds = useMemo(() => new Set(data.shots.map(shot => shot.id)), [data.shots]);
  const canvasNodeRecords = useMemo(() => new Map(data.nodes.map(node => [node.id, node])), [data.nodes]);
  const groupIds = canvasGroup?.scope === canvasEditingScope ? canvasGroup.ids : null;
  const canvasSelectedIds = new Set(groupIds ? [...groupIds].filter(id => canvasShotIds.has(id) || canvasNodeRecords.has(id)) : selectedId ? [selectedId] : []);
  const canvasSelectedItems = [...canvasSelectedIds].flatMap<CanvasSelectionItem>(id => {
    if (canvasShotIds.has(id)) return [{kind: 'shot' as const}];
    const item = canvasNodeRecords.get(id);
    return item ? [{kind: 'node' as const, type: item.type}] : [];
  });
  const selectedCanvasEdge = data.edges.find(edge => edge.id === selectedEdgeId);
  const selectedDecorEdge = selectedCanvasEdge && !isReferenceEdge(selectedCanvasEdge) ? selectedCanvasEdge.id : null;
  const canvasTargets = canvasSelectionTargets(data.canvasEditBase, canvasSelectedIds, selectedDecorEdge);
  const canvasEditing = useCanvasEditing({scope: canvasEditingScope, projectId: data.project?.id ?? null, enabled: canvasEditingEnabled && Boolean(canvasOwner),
    writable: canvasEditingWritable, base: data.canvasEditBase, rpc, refresh, isCurrent: canvasOwner?.isCurrent,
    onError: error => notify(canvasErrorMessage(error), 'error'),
    onNotice: notice => notify(notice.kind === 'restored'
      ? msg('canvas.edit.restored', {count: notice.count})
      : msg(notice.kind === 'undone' ? 'canvas.edit.undone' : 'canvas.edit.redone')),
    onCreated: targets => {
      const active = new Set(dataRef.current!.canvasEditBase?.targets.filter(target => target.kind !== 'edge').map(target => target.id));
      if (targets.every(target => active.has(target.id))) applyCanvasCardSelection(new Set(targets.map(target => target.id)), null);
    },
    onArchived: targets => {
      const removed = new Set(targets.map(target => target.id));
      setCanvasGroup(group => group?.scope === canvasEditingScope ? {
        ...group, ids: new Set([...group.ids].filter(id => !removed.has(id))),
      } : group);
      updateView('canvas', (current: CanvasViewState) => ({
        ...(current.selectedId && removed.has(current.selectedId) ? {selectedId: null, highlightedVersionId: null} : {}),
        ...(current.selectedEdgeId && removed.has(current.selectedEdgeId) ? {selectedEdgeId: null} : {}),
      }));
    },
  });
  const canTidyCanvas = canvasEditingWritable && !canvasEditing.busy && !selectedEdgeId && nodes.length > 0;
  const canvasClipboardBusy = canvasEditing.busy || Boolean(canvasEditing.review);
  const canvasClipboardBlocked = canvasEditing.clipboardWriteUnknown ? t('canvas.edit.error.outcomeUnknown')
    : canvasClipboardBusy ? t('canvas.edit.clipboard.busy')
    : !canvasEditingWritable ? t('canvas.edit.clipboard.readonly') : null;
  const canvasCardCount = canvasTargets.filter(target => target.kind !== 'edge').length;
  const canvasCopyBlocked = canvasClipboardBlocked ?? (canvasCardCount > CANVAS_CLIPBOARD_LIMITS.cards ? t('canvas.edit.error.countLimit')
    : canvasCardCount ? null : t(selectedEdgeId ? 'canvas.edit.clipboard.linksOnly' : 'canvas.edit.clipboard.selectCards'));
  const canvasMenuClipboardAvailable = Boolean(window.__mioonCanvasClipboard ||
    canvasClipboard.transport() === 'web' && webCanvasClipboard());
  const canvasPasteBlocked = canvasClipboardBlocked ?? (!canvasClipboard.available() ? t(canvasClipboard.expired()
    ? 'canvas.edit.clipboard.expired' : 'canvas.edit.clipboard.nothingToPaste')
    : !canvasMenuClipboardAvailable ? t('canvas.edit.clipboard.pasteShortcut') : null);
  canvasClipboardStillWritable.current = () => canvasEditingWritable && panelVisible('canvas') &&
    !canvasClipboardModal() && !canvasComposing.current && document.visibilityState !== 'hidden' && !nativeMenuTextFocus(document.activeElement);

  function canvasErrorMessage(error: unknown): AppMessage {
    switch (canvasEditErrorCode(error)) {
      case 'CANVAS_UI_UNDO_BLOCKED': return msg('canvas.edit.error.undoBlocked');
      case 'CANVAS_UI_REDO_BLOCKED': return msg('canvas.edit.error.redoBlocked');
      case 'CANVAS_UI_UNDO_CONFLICT': return msg('canvas.edit.error.undoConflict');
      case 'CANVAS_UI_REDO_CONFLICT': return msg('canvas.edit.error.redoConflict');
      case 'CANVAS_UI_ARCHIVE_BLOCKED': return msg('canvas.edit.error.archiveBlocked');
      case 'CANVAS_UI_RESTORE_BLOCKED': return msg('canvas.edit.error.restoreBlocked');
      case 'CANVAS_UI_LAYOUT_NO_FIT': return msg('canvas.edit.error.layoutNoFit');
      case 'CANVAS_UI_LAYOUT_NOT_READY': return msg('canvas.edit.error.layoutNotReady');
      case 'CANVAS_CLIPBOARD_UNAVAILABLE': return msg('canvas.edit.clipboard.changed');
      case 'CANVAS_CLIPBOARD_NO_CARDS': return msg('canvas.edit.clipboard.linksOnly');
      case 'CANVAS_PASTE_NO_SPACE': return msg('canvas.edit.error.pasteNoFit');
      case 'CANVAS_EDIT_CAPACITY':
      case 'CANVAS_UI_COUNT_LIMIT': return msg('canvas.edit.error.countLimit');
      case 'CANVAS_REQUEST_OUTCOME_UNKNOWN': return msg('canvas.edit.error.outcomeUnknown');
      case 'CANVAS_EDIT_CONFLICT':
      case 'CANVAS_CONFIRMATION_REQUIRED': return msg('canvas.edit.error.changed');
      default: return readableError(error);
    }
  }

  function beginCanvasSelection(): number {
    const ticket = ++canvasSelectionIntent.current;
    canvasSelectionPending.current = ticket;
    return ticket;
  }

  function finishCanvasSelection(ticket: number): void {
    if (canvasSelectionPending.current === ticket) canvasSelectionPending.current = null;
  }

  function canvasSelectionIsReady(): boolean {
    return canvasSelectionPending.current === null && canvasBox.current === null &&
      canvasSelectionRevision.current === renderedCanvasSelection;
  }

  function applyCanvasCardSelection(ids: ReadonlySet<string>, edgeId: string | null): void {
    commitCanvasSelection();
    setCanvasGroup(ids.size > 1 ? {scope: canvasEditingScope, ids} : null);
    setStoryboardBatch(null);
    setCanvasContextMenu(null);
    setPropertiesPage('inspector');
    setRightDockTab('properties');
    leaveReferencePage();
    navigationEpoch.current++;
    updateView('canvas', {
      selectedId: ids.size === 1 ? ids.values().next().value : null,
      selectedEdgeId: edgeId, inspectorTab: 'settings', highlightedVersionId: null,
    });
  }

  async function selectCanvasCards(ids: ReadonlySet<string>, edgeId: string | null = null): Promise<boolean> {
    const ticket = beginCanvasSelection();
    const valid = () => {
      if (ticket !== canvasSelectionIntent.current || !canvasOwner?.isCurrent() || viewRef.current!.activeMode !== 'canvas') return false;
      const active = new Set(dataRef.current!.canvasEditBase?.targets.filter(target => target.kind !== 'edge').map(target => target.id));
      return [...ids].every(id => active.has(id)) && (!edgeId || dataRef.current!.edges.some(edge => edge.id === edgeId));
    };
    try {
      if (!valid() || !await guardNavigation(msg('shell.confirm.viewCanvasSource'), false, valid) || !valid()) return false;
      applyCanvasCardSelection(ids, edgeId);
      return true;
    } finally {
      finishCanvasSelection(ticket);
    }
  }

  function startCanvasDrag(node: FlowNode, moved: FlowNode[]): void {
    dragging.current = true;
    canvasDrag.current = null;
    if (!canvasEditingEnabled || canvasSelectedIds.size < 2) return;
    canvasDrag.current = 'blocked';
    const base = data.canvasEditBase;
    if (!base || !canvasEditingWritable || canvasEditing.busy || !canvasSelectionIsReady() ||
        !canvasOwner?.isCurrent() || !canvasSelectedIds.has(node.id)) return;
    const items = new Map(moved.map(({id, position}) => [id, position]));
    const targets = canvasTargets.filter((target): target is Pick<CanvasLayoutMove, 'kind' | 'id'> => target.kind !== 'edge');
    if (targets.length !== canvasSelectedIds.size || items.size !== targets.length || !targets.every(target => items.has(target.id))) return;
    canvasDrag.current = {scope: canvasEditingScope, base, targets, positions: items, anchorId: node.id, serial: navigationEpoch.current,
      selectionRevision: renderedCanvasSelection};
  }

  async function stopCanvasDrag(event: MouseEvent | TouchEvent, node: FlowNode, moved: FlowNode[]): Promise<void> {
    const drag = canvasDrag.current;
    if (!drag && (!canvasEditingEnabled || canvasSelectedIds.size < 2 && moved.length <= 1)) {
      await savePosition(event as unknown as React.MouseEvent, node);
      return;
    }
    canvasDrag.current = null;
    const sameCanvas = () => canvasOwner?.isCurrent() && viewRef.current!.activeMode === 'canvas';
    const captured = drag === 'blocked' ? null : drag;
    const gestureCurrent = () => captured !== null && captured.scope === canvasEditingScope && Boolean(sameCanvas()) &&
      captured.serial === navigationEpoch.current && captured.selectionRevision === canvasSelectionRevision.current &&
      canvasSelectionPending.current === null;
    try {
      if (!captured || !gestureCurrent() || !canvasEditingWritable || !canvasSelectionIsReady() || event.type.endsWith('cancel')) return;
      const moves = canvasGroupMoves(captured.targets, captured.positions, moved, captured.anchorId);
      if (moves.length) await canvasEditing.move(moves, captured.base, gestureCurrent);
    } finally {
      if (sameCanvas()) restoreCanvasDragPositions();
    }
  }

  function restoreCanvasDragPositions(): void {
    dragging.current = false;
    // Replace optimistic positions with the last observed server snapshot,
    // including when a blocked or cancelled move makes no content change.
    const latest = dataRef.current!;
    const positions = new Map([...latest.shots, ...latest.nodes].map(({id, position}) => [id, position]));
    setNodes(list => list.map(item => {
      const position = positions.get(item.id);
      return position ? {...item, position, dragging: false} : item;
    }));
  }

  function cancelCanvasPointer(): void {
    cancelCanvasBox();
    if (!canvasDrag.current) return;
    canvasDrag.current = 'blocked';
    restoreCanvasDragPositions();
  }

  function canvasNodesChange(changes: NodeChange<FlowNode>[]): void {
    const selected = canvasBox.current;
    if (selected) {
      for (const change of changes) if (change.type === 'select') {
        if (change.selected) selected.add(change.id); else selected.delete(change.id);
      }
      setBoxSelection(new Set(selected));
    }
    const geometryChanges = changes.filter(change => change.type !== 'select' &&
      !(change.type === 'position' && canvasDrag.current === 'blocked'));
    if (geometryChanges.length) setNodes(value => applyNodeChanges(geometryChanges, value));
  }

  function finishCanvasBox(): void {
    const ids = canvasBox.current;
    canvasBox.current = null;
    setBoxSelection(null);
    if (ids) void selectCanvasCards(ids);
  }

  function cancelCanvasBox(): void {
    canvasBox.current = null;
    setBoxSelection(null);
  }

  useEffect(() => {
    cancelCanvasBox();
    setCanvasContextMenu(null);
    if (canvasDrag.current) {
      canvasDrag.current = null;
      dragging.current = false;
    }
  }, [canvasEditingScope, canvasEditingEnabled]);

  useLayoutEffect(() => {
    canvasClipboard.clear();
    canvasClipboardMenu.current = null;
    canvasClipboardDocument.current = canvasOwner ? {scope: canvasEditingScope, id: crypto.randomUUID()} : null;
    return () => {canvasClipboard.clear(); canvasClipboardMenu.current = null; canvasClipboardDocument.current = null;};
  }, [canvasClipboard, canvasEditingScope]);

  useEffect(() => {
    if (!canvasEditingEnabled || nativeMenuBridge || !navigator.permissions || !webCanvasClipboard()) return;
    let cleanup = () => {};
    let active = true;
    void navigator.permissions.query({name: 'clipboard-read' as PermissionName}).then(status => {
      if (!active) return;
      const read = () => {canvasClipboardPermission.current = status.state;};
      read();
      status.addEventListener('change', read);
      cleanup = () => status.removeEventListener('change', read);
    }, () => {});
    return () => {active = false; cleanup();};
  }, [canvasEditingEnabled, nativeMenuBridge]);

  function canvasClipboardModal(): boolean {
    return hasOpenWorkbenchModal(document) || Boolean(previsOpen || comparisonId || sceneTarget || webSettingsOpen || nativeWindow?.context.settingsModalOpen);
  }

  function canvasClipboardGesture(event?: Event, fromMenu = false): boolean {
    return canvasEditingEnabled && (!event || event.isTrusted && !canvasClipboardInText(event, document) &&
      !(event instanceof KeyboardEvent && (event.isComposing || event.keyCode === 229 || event.repeat))) &&
      !canvasComposing.current && !canvasClipboardModal() && viewRef.current!.activeMode === 'canvas' &&
      Boolean(canvasOwner?.isCurrent()) && panelVisible('canvas') && canvasSelectionIsReady() && !dragging.current &&
      (fromMenu || !canvasMenuOpen() && canvasOwnsShortcutFocus(canvasArea.current, document));
  }

  function canvasMenuOpen(): boolean {
    return canvasContextMenu?.scope === canvasEditingScope || Array.from(document.querySelectorAll('[data-slot="dropdown-menu-content"]'))
      .some(menu => !menu.closest('[hidden], [inert], [data-closed], [aria-hidden="true"]'));
  }

  function captureCanvasClipboardGesture() {
    const documentOwner = canvasClipboardDocument.current, selection = canvasSelectionRevision.current, panel = panelIntent.current;
    if (!documentOwner || documentOwner.scope !== canvasEditingScope || !canvasOwner?.isCurrent()) return null;
    return {
      documentId: documentOwner.id,
      current: () => canvasClipboardDocument.current === documentOwner && canvasOwner.isCurrent() &&
        viewRef.current!.activeMode === 'canvas' && selection === canvasSelectionRevision.current && panel === panelIntent.current &&
        canvasSelectionPending.current === null && canvasBox.current === null && !dragging.current &&
        canvasClipboardStillWritable.current(),
    };
  }

  function canvasPasteViewport() {
    const rect = canvasArea.current?.querySelector('.react-flow')?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    const a = flow.screenToFlowPosition({x: rect.left, y: rect.top}, {snapToGrid: false});
    const b = flow.screenToFlowPosition({x: rect.right, y: rect.bottom}, {snapToGrid: false});
    const limit = CANVAS_GRID.coordinateLimit;
    const x = Math.max(-limit, a.x), y = Math.max(-limit, a.y);
    const width = Math.min(limit, b.x) - x, height = Math.min(limit, b.y) - y;
    return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? {x, y, width, height} : null;
  }

  async function copyCanvas(transport: CanvasClipboardWriter): Promise<void> {
    const gesture = captureCanvasClipboardGesture();
    if (canvasCopyBlocked || !gesture) return;
    try {
      const count = await canvasClipboard.copy(transport, () => canvasEditing.copySnapshot(gesture.documentId, canvasTargets), gesture.current);
      if (count !== null) canvasEditing.copied(count);
    } catch {
      if (gesture.current()) notify(msg('canvas.edit.error.clipboard'), 'warning');
    }
  }

  async function pasteCanvas(readHandle: CanvasClipboardReader): Promise<void> {
    const gesture = captureCanvasClipboardGesture(), viewport = canvasPasteViewport();
    if (canvasClipboardBlocked || !gesture) return;
    if (!viewport) {notify(msg('canvas.edit.error.pasteNoFit'), 'warning'); return;}
    await canvasEditing.paste(gesture.documentId, viewport, async () => {
      try {
        const snapshot = await canvasClipboard.paste(readHandle, gesture.current);
        if (!snapshot && gesture.current()) notify(msg('canvas.edit.clipboard.changed'), 'warning');
        return snapshot;
      } catch {
        if (gesture.current()) notify(msg('canvas.edit.error.clipboard'), 'warning');
        return null;
      }
    }, () => gesture.current() && sameCanvasPasteViewport(viewport));
  }

  function sameCanvasPasteViewport(expected: NonNullable<ReturnType<typeof canvasPasteViewport>>): boolean {
    const current = canvasPasteViewport();
    return current !== null && current.x === expected.x && current.y === expected.y &&
      current.width === expected.width && current.height === expected.height;
  }

  function duplicateCanvas(): Promise<boolean> {
    const gesture = captureCanvasClipboardGesture(), viewport = canvasPasteViewport();
    if (canvasCopyBlocked || !gesture) return Promise.resolve(false);
    if (!viewport) {notify(msg('canvas.edit.error.pasteNoFit'), 'warning'); return Promise.resolve(false);}
    return canvasEditing.duplicate(gesture.documentId, viewport, canvasTargets, () => gesture.current() && sameCanvasPasteViewport(viewport));
  }

  function runCanvasClipboardMenu(action: 'copy' | 'paste' | 'duplicate', event: Event): void {
    if (!canvasClipboardGesture(event, true)) return;
    if (action === 'duplicate') {void duplicateCanvas(); return;}
    if (action === 'copy' ? canvasCopyBlocked : canvasPasteBlocked) return;
    const desktop = window.__mioonCanvasClipboard;
    if (desktop && action === 'paste') {
      void pasteCanvas(desktop.readHandle);
      return;
    }
    const transport = desktop || canvasClipboardPermission.current === 'denied' && action === 'copy' ? null : webCanvasClipboard();
    if (transport) {if (action === 'copy') void copyCanvas(transport); else void pasteCanvas(transport.read);}
    else if (action === 'copy') {
      const gesture = captureCanvasClipboardGesture();
      if (!gesture || canvasClipboardMenu.current) return;
      const permit = {current: gesture.current};
      canvasClipboardMenu.current = permit;
      try {
        if (!document.execCommand('copy') || canvasClipboardMenu.current === permit) notify(msg('canvas.edit.error.clipboard'), 'warning');
      } catch {notify(msg('canvas.edit.error.clipboard'), 'warning');}
      finally {if (canvasClipboardMenu.current === permit) canvasClipboardMenu.current = null;}
    }
  }

  async function openCanvasMenu(event: Pick<MouseEvent, 'preventDefault' | 'clientX' | 'clientY'>, id?: string): Promise<void> {
    event.preventDefault();
    const {clientX: x, clientY: y} = event;
    if (id && !canvasSelectedIds.has(id) && !await selectCanvasCards(new Set([id]))) return;
    if (!canvasOwner?.isCurrent() || viewRef.current!.activeMode !== 'canvas') return;
    setCanvasContextMenu({scope: canvasEditingScope, x, y});
  }

  async function archiveCanvasSelection(): Promise<void> {
    if (!canvasEditingWritable || !canvasOwner?.isCurrent() || !canvasSelectionIsReady() || dragging.current) return;
    if (selectedCanvasEdge && !selectedDecorEdge) { notify(msg('shell.referenceDisconnectHint'), 'warning'); return; }
    if (!canvasTargets.length) return;
    await canvasEditing.archiveSelection(canvasTargets);
  }

  async function tidyCanvas(): Promise<void> {
    if (!canTidyCanvas || !canvasOwner?.isCurrent() || !canvasSelectionIsReady() || dragging.current) return;
    const dimensions = (id: string) => {
      const measured = flow.getInternalNode(id)?.measured;
      return Number(measured?.width) > 0 && Number(measured?.height) > 0
        ? {width: measured!.width!, height: measured!.height!} : null;
    };
    const shots: CanvasLayoutInput['shots'][number][] = [];
    const cards: CanvasLayoutInput['nodes'][number][] = [];
    for (const shot of data.shots) {
      const size = dimensions(shot.id);
      if (!size) { notify(msg('canvas.edit.error.layoutNotReady'), 'warning'); return; }
      shots.push({id: shot.id, position: shot.position, orderIndex: shot.orderIndex, ...size});
    }
    for (const node of data.nodes) {
      const size = dimensions(node.id);
      if (!size) { notify(msg('canvas.edit.error.layoutNotReady'), 'warning'); return; }
      cards.push({id: node.id, position: node.position, type: node.type, ...size});
    }
    await canvasEditing.tidy({shots, nodes: cards, edges: data.edges, selectedIds: canvasSelectedIds});
  }

  useEffect(() => {
    if (!canvasEditingEnabled) {canvasComposing.current = false; return;}
    const compositionStart = () => { canvasComposing.current = true; };
    const compositionEnd = () => { canvasComposing.current = false; };
    document.addEventListener('compositionstart', compositionStart);
    document.addEventListener('compositionend', compositionEnd);
    return () => {
      document.removeEventListener('compositionstart', compositionStart);
      document.removeEventListener('compositionend', compositionEnd);
    };
  }, [canvasEditingEnabled]);
  useEffect(() => {
    if (!canvasEditingEnabled || !canvasOwner || !panelVisible('canvas')) return;
    const keyDown = (event: KeyboardEvent) => {
      const command = canvasShortcut(event, {blocked: !canvasOwner.isCurrent() || viewRef.current!.activeMode !== 'canvas' ||
        !canvasOwnsShortcutFocus(canvasArea.current, document) || canvasMenuOpen() || canvasClipboardModal(),
        composing: canvasComposing.current, textFocus: canvasShortcutInText(event, document.activeElement)});
      const clipboardCommand = !nativeMenuBridge && canvasClipboardShortcut(event);
      if (clipboardCommand && canvasClipboardGesture(event) &&
        (clipboardCommand === 'copy' ? canvasClipboardPermission.current === 'granted' : canvasClipboard.transport() === 'web')) {
        const transport = webCanvasClipboard();
        if (transport && (clipboardCommand === 'copy' ? !canvasCopyBlocked : !canvasClipboardBlocked && canvasClipboard.available())) {
          event.preventDefault();
          if (clipboardCommand === 'copy') void copyCanvas(transport); else void pasteCanvas(transport.read);
          return;
        }
      }
      if (!command) return;
      if (command === 'duplicate' && (nativeMenuBridge || !canvasClipboardGesture(event) || canvasCopyBlocked)) return;
      // A conflicted native command is disabled. Only its notice can fall back
      // to the renderer. Ordinary desktop undo and redo use the native menu.
      if (nativeMenuBridge && (command === 'undo' || command === 'redo')) {
        if (canvasEditing.reportHistoryConflict(command)) event.preventDefault();
        return;
      }
      event.preventDefault();
      if (command === 'all') void selectCanvasCards(new Set([...canvasShotIds, ...canvasNodeRecords.keys()]));
      else if (command === 'clear') void selectCanvasCards(new Set());
      else if (command === 'archive') void archiveCanvasSelection();
      else if (command === 'tidy') void tidyCanvas();
      else if (command === 'duplicate') void duplicateCanvas();
      else if (command === 'undo') void canvasEditing.undo();
      else void canvasEditing.redo();
    };
    window.addEventListener('keydown', keyDown);
    return () => window.removeEventListener('keydown', keyDown);
  });
  useEffect(() => {
    if (!canvasEditingEnabled || !canvasOwner || !panelVisible('canvas')) return;
    const onCopy = (event: ClipboardEvent) => {
      if (event.defaultPrevented || canvasCopyBlocked) return;
      const permit = canvasClipboardMenu.current;
      if (permit) canvasClipboardMenu.current = null;
      if (permit ? !permit.current() || !canvasClipboardGesture(event, true) : !canvasClipboardGesture(event)) return;
      const transport = eventCanvasClipboard(event);
      if (transport) {event.preventDefault(); void copyCanvas(transport);}
    };
    const onPaste = (event: ClipboardEvent) => {
      if (event.defaultPrevented || canvasClipboardBlocked || !canvasClipboardGesture(event)) return;
      const transport = eventCanvasClipboard(event);
      if (transport && canvasClipboard.available()) {event.preventDefault(); void pasteCanvas(transport.read);}
    };
    window.addEventListener('copy', onCopy);
    window.addEventListener('paste', onPaste);
    return () => {window.removeEventListener('copy', onCopy); window.removeEventListener('paste', onPaste);};
  });


  useEffect(() => {
    if (dragging.current) return;
    const next = [...data.nodes.map(record => ({ id: record.id, type: record.type, position: record.position, selected: record.id === selectedId, data: { record, asset: data.assets.find(a => a.id === record.assetId), canReference: isImageReferenceNode(record, data.assets as never[], data.project?.id), referenceBusy, onInspect: (id: string, nextTab: string) => inspect(id, nextTab, null, { reveal: true }), ...(record.type === 'previs' ? { thumbnail: previsThumbs.thumbnails[record.id]?.url ?? null, outdated: previsThumbnailOutdated(previsThumbs.thumbnails[record.id], record.sceneRevision), ratio: previsFrameInfo.ratio, onOpen: openPrevis } : {}) } })), ...sortedShots.map((record, index) => ({ id: record.id, type: 'shot', position: record.position, selected: record.id === selectedId, data: { record, index, referenceConnection: referenceForShot(data.edges as never[], record.id), referenceSourceLabel: data.nodes.find(node => node.id === (referenceForShot(data.edges as never[], record.id) as {source?: string} | null | undefined)?.source)?.label || data.assets.find(asset => asset.id === (referenceForShot(data.edges as never[], record.id) as {source?: string; sourceAssetId?: string} | null | undefined)?.sourceAssetId)?.name || msg('assets.imageNode'), referenceBusy, asset: data.assets.find(a => a.id === record.referenceAssetIds?.[0]), version: data.versions.find(v => v.id === record.selectedVersionId), versionCount: data.versions.filter(v => v.shotId === record.id).length, timelineStatus: shotStatuses.get(record.id) ?? null, onViewInEditing: viewShotInEditing, batchMark: storyboardEdited.split(',').includes(record.id) ? 'edited' : null, job: jobs.find(j => j.shotId === record.id), busy: busy[`generate:${record.id}`], generationProvider: generationSelection(providers, generationOptions[record.id], record).provider, configureGeneration: configureVideoGeneration ? () => openGlobalSettings('models') : undefined, onInspect: (id: string, nextTab: string) => inspect(id, nextTab, null, { reveal: true }), onGenerate: async (shot: AppShot) => { const selection = generationSelection(providers, generationOptionsRef.current[shot.id], shot); if (providerStatus(selection.provider) !== 'available') { await inspect(shot.id, 'settings', null, {reveal: true}); return; } if (!await inspect(shot.id)) return; if (shot.id === selectedId && inspectorDirty) { notify(msg('shell.saveShotBeforeGenerate'), 'warning'); return; } generate(shot); } } }))];
    setNodes(next as FlowNode[]);
  }, [data, sortedShots, selectedId, jobs, busy, inspectorDirty, providers, configureVideoGeneration, generationOptions, referenceBusy, shotStatuses, storyboardEdited, previsThumbs.thumbnails, previsFrameInfo.ratio]);
  const edges = useMemo(() => data.edges.map(edge => {
    const value = canvasEdge(edge, edge.id === selectedEdgeId, locale);
    const source = isReferenceEdge(edge) ? undefined : data.nodes.find(node => node.id === edge.source && node.type === 'previs'), shot = source ? data.shots.find(item => item.id === edge.target) : undefined;
    const label = source && shot && isPrevisNodeRecord(source) ? previsEdgeLabel(source.scene, shot, (key, params) => t(key as never, params as never)) : null;
    return label ? { ...value, label, ariaLabel: label, className: 'visual-edge previs-frame-edge', style: { stroke: 'var(--wb-text)', strokeWidth: 1.5 }, labelStyle: { ...value.labelStyle, fill: 'var(--wb-text)' } } : value;
  }), [data.edges, data.nodes, data.shots, selectedEdgeId, locale]);
  const selectedEdge = data.edges.find(edge => edge.id === selectedEdgeId);
  const visibleAssets = data.assets.filter(a => (assetFilter === 'all' || a.mimeType?.startsWith(`${assetFilter}/`)) && a.name.toLowerCase().includes(assetSearch.toLowerCase()));
  const guardRetainedInputInteraction = (event: React.SyntheticEvent) => {
    if (!retainWorkbenchForIdentity && (!clipConnectionBlocked.current || !retainWorkbenchForClip)) return;
    if (!retainWorkbenchForIdentity && (event.target as Element | null)?.closest?.('[data-testid="clip-volume-envelope"], [data-testid="clip-opacity-envelope"], [data-retained-input-action]')) return;
    event.preventDefault(); event.stopPropagation();
  };
  function imageEditScope() { return `${currentProject.current}:${projectEpoch.current}:${navigationEpoch.current}:${panelIntent.current}:${editorSession.current}`; }
  function isImageEditIntentCurrent(intent: ImageEditIntent | null) {
    return intent === imageEditIntentRef.current && online && auth === true && !loading && projectSessionReady() && showImage && !webSettingsOpen &&
      Boolean(imageEditIntentSource(intent as ImageEditIntent, { scope: imageEditScope(), projectId: currentProject.current as string, assets: dataRef.current!.assets }));
  }
  async function openImageEdit(asset: AppAsset): Promise<boolean> {
    if (!online || auth !== true || loading || !projectSessionReady() || clipDraftRef.current?.hasPendingComposition()) return false;
    const captured = context(), epoch = projectEpoch.current, choice = panelIntent.current;
    const intent = captureImageEditIntent({ id: requestId(), scope: imageEditScope(), projectId: currentProject.current as string, asset });
    const current = () => Boolean(intent && isCurrent(captured) && epoch === projectEpoch.current && choice === panelIntent.current && online && auth === true && !loading && projectSessionReady() && imageEditIntentSource(intent, { scope: imageEditScope(), projectId: currentProject.current as string, assets: dataRef.current!.assets }));
    if (!current() || !await guardNavigation(msg('shell.confirm.viewCanvasSource'), false, current) || !current()) return false;
    // The image session owns its exact form-version guard. Opening only presents
    // this source intent; existing image drafts still require its explicit choice.
    markPanelIntent(); setShowTasks(false); setShowDelivery(false); setShowImage(true);
    const next = captureImageEditIntent({ id: intent!.id, scope: imageEditScope(), projectId: intent!.projectId, asset });
    if (!next) return false;
    setImageEditIntent(next); return true;
  }
  function readNativeMenuView(): MenuCommandView {
    const mode = viewRef.current!.activeMode as WorkspaceMode;
    const ready = importSession.current.active && workbenchReady && Boolean(currentProject.current) && currentProject.current === dataRef.current!.project?.id && !clipDraftRef.current?.hasPendingComposition();
    const selected = dataRef.current!.timeline?.clips.find(clip => clip.id === viewRef.current!.editing.selectedClipId);
    const locks = new Set(trackLocksRef.current[currentProject.current || ''] || []);
    const canvasToast = mode === 'canvas' ? storyboardToastLifetime.current.value : null;
    const canvasScene = canvasToast ? scenes.controller.getState() : null;
    const canvasTask = canvasScene?.tasks.find((item): item is SceneShotsTask => item.kind === 'shots' && item.id === canvasToast?.taskId && item.projectId === canvasToast?.projectId);
    return workbenchMenuView({ready, visible: document.visibilityState !== 'hidden',
      modalOpen: webSettingsOpen || Boolean(nativeWindow?.context.settingsModalOpen) || hasOpenWorkbenchModal(document) || Boolean(comparisonId || sceneTarget),
      composing: nativeMenuComposing.current, textFocus: nativeMenuTextFocus(document.activeElement), mode,
      assetsVisible: !assetsCollapsed, inspectorVisible: !inspectorCollapsed, timelineVisible: !viewRef.current!.editing.timelineCollapsed,
      canImport: !isBusy('import') && online && auth === true,
      canExport: canOpenExport, canChangeMode: true,
      canUndoCanvas: mode === 'canvas' && format5 ? format5HistoryState.canUndo : mode === 'canvas' && canvasEditingEnabled ? canvasOwnsShortcutFocus(canvasArea.current, document) && canvasEditing.canUndo : Boolean(canvasToast && canvasToast.projectId === currentProject.current && canvasScene?.projectId === currentProject.current &&
        canvasScene?.phase === 'idle' && !canvasScene.readOnly && !canvasScene.pending && canvasTask?.state === 'succeeded' && canvasTask.shots?.length &&
        canvasScene.undo[canvasToast.taskId]?.undo?.available !== false && !toastBlocked && online && auth === true),
      canRedoCanvas: mode === 'canvas' && format5 ? format5HistoryState.canRedo : mode === 'canvas' && canvasEditingEnabled && canvasOwnsShortcutFocus(canvasArea.current, document) && canvasEditing.canRedo,
      canDuplicateCanvas: !canvasCopyBlocked && canvasClipboardGesture() && !document.getSelection()?.toString(),
      canUndo: (format5 ? format5HistoryState.canUndo : historyState.canUndo) && locks.size === 0,
      canRedo: (format5 ? format5HistoryState.canRedo : historyState.canRedo) && locks.size === 0,
      canSplit: getSplitStateAt(playbackClock.getSnapshot() ?? effectivePlayhead).canSplit && Boolean(selected && !locks.has(selected.trackId)),
      canRemove: Boolean(menuRemoval.current?.available('remove')), canRippleRemove: Boolean(menuRemoval.current?.available('ripple')),
      canPlay: Boolean(menuPlayback.current?.available()),
    });
  }
  function nativeMenuScope(command: MenuCommandId = 'clip-split'): string {
    const state = viewRef.current!, timeline = dataRef.current!.timeline;
    const common = [currentProject.current, projectEpoch.current, navigationEpoch.current, panelIntent.current, state.activeMode];
    if (command === 'canvas-duplicate') return JSON.stringify([...common, canvasEditingScope, renderedCanvasSelection,
      canvasTargets, canvasEditing.historyScope, canvasPasteViewport()]);
    if (isSequenceTimelineFormat(dataRef.current?.projectFormatVersion) && (command === 'edit-undo' || command === 'edit-redo')) {
      return JSON.stringify([...common, 'format5-history', format5HistoryScope(format5HistoryRef.current)]);
    }
    if (state.activeMode === 'canvas' && (command === 'edit-undo' || command === 'edit-redo') && canvasEditingEnabled) {
      return JSON.stringify([...common, canvasEditing.historyScope]);
    }
    if (command === 'edit-undo' && state.activeMode === 'canvas') {
      const toast = storyboardToastLifetime.current, sceneState = scenes.controller.getState();
      const task = sceneState.tasks.find(item => item.id === toast.value?.taskId && item.projectId === toast.value?.projectId && item.kind === 'shots');
      const undo = toast.value ? sceneState.undo[toast.value.taskId] : undefined;
      return JSON.stringify([...common, 'storyboard-undo', toast.version, toast.value?.projectId, toast.value?.taskId,
        task?.revision, task?.state, sceneState.projectId, sceneState.phase, Boolean(sceneState.pending), undo?.phase, undo?.revision, undo?.undo]);
    }
    if (command === 'playback-toggle') {
      const clip = timeline?.clips?.find(value => value.id === state.editing.selectedClipId);
      return JSON.stringify([...common, state.editing.selectedClipId, state.editing.quickAssetId, state.editing.previewKind,
        clip?.sourceInFrame, clip?.startFrame, clip?.durationFrames, menuPlaybackEpoch.current, menuPlayback.current?.scope?.()]);
    }
    if (command === 'clip-split') return JSON.stringify([...common, timeline?.id, timeline?.revision, state.editing.selectedClipId, timelineAudioPreviewPosition(audioPreview, state.editing.playhead), propertiesPage]);
    if (command === 'clip-remove' || command === 'clip-ripple-remove') return JSON.stringify([...common, timeline?.id, timeline?.revision, state.editing.selectedClipId, propertiesPage, menuRemovalEpoch.current]);
    if (command === 'edit-undo' || command === 'edit-redo' || command === 'export') return JSON.stringify([...common, timeline?.id, timeline?.revision]);
    return JSON.stringify(common);
  }
  function executeNativeMenuCommand(command: MenuCommandId): unknown {
    if (!readNativeMenuView().commands[command]) return false;
    if (command === 'import-media') return fileInput.current?.click();
    if (command === 'export') return openTimelineExport();
    if (command === 'workspace-canvas') return changeMode('canvas');
    if (command === 'workspace-editing') return changeMode('editing');
    if (command === 'toggle-assets') return setPanelOpen('assets', assetsCollapsed);
    if (command === 'toggle-inspector') return setPanelOpen('inspector', inspectorCollapsed);
    if (command === 'toggle-timeline') return toggleTimelinePanel();
    if (command === 'show-tasks') return openTasks();
    if (command === 'show-help') return setShowGuide(true);
    if (command === 'canvas-duplicate') return duplicateCanvas();
    if ((command === 'edit-undo' || command === 'edit-redo') && isSequenceTimelineFormat(dataRef.current?.projectFormatVersion)) {
      return changeTimelineHistory(command === 'edit-undo' ? 'undo' : 'redo');
    }
    if ((command === 'edit-undo' || command === 'edit-redo') && viewRef.current!.activeMode === 'canvas' && canvasEditingEnabled) {
      return command === 'edit-undo' ? canvasEditing.undo() : canvasEditing.redo();
    }
    if (command === 'edit-undo' && viewRef.current!.activeMode === 'canvas') {
      const toast = storyboardToastLifetime.current.value;
      return toast?.projectId === currentProject.current ? undoStoryboard(toast.taskId) : false;
    }
    if (command === 'edit-undo' || command === 'edit-redo') return changeTimelineHistory(command === 'edit-undo' ? 'undo' : 'redo');
    if (command === 'clip-split') return splitTimelineClip();
    if (command === 'clip-remove' || command === 'clip-ripple-remove') return menuRemoval.current?.request(command === 'clip-remove' ? 'remove' : 'ripple');
    if (command === 'playback-toggle') return menuPlayback.current?.toggle();
    return false;
  }
  nativeMenuActions.current = {read: readNativeMenuView, scope: nativeMenuScope, execute: executeNativeMenuCommand};
  useLayoutEffect(() => { refreshMenuState(); });
  useEffect(() => {
    if (!nativeMenuBridge || !nativeWindow) return;
    const identity = {...nativeWindow.context, version: 1 as const};
    const session = createDesktopMenuController({bridge: nativeMenuBridge, identity,
      read: () => nativeMenuActions.current!.read(), scope: command => nativeMenuActions.current!.scope(command), current: () => importSession.current.active,
      execute: command => nativeMenuActions.current?.execute(command)});
    nativeMenuSession.current = session;
    const refresh = () => session.refresh();
    const startComposition = () => {nativeMenuComposing.current = true; refresh();};
    const endComposition = () => {nativeMenuComposing.current = false; refresh();};
    document.addEventListener('focusin', refresh); document.addEventListener('focusout', refresh);
    document.addEventListener('visibilitychange', refresh);
    document.addEventListener('compositionstart', startComposition); document.addEventListener('compositionend', endComposition);
    const observer = new MutationObserver(refresh);
    observer.observe(document.body, {subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'inert', 'aria-hidden', 'aria-modal', 'data-state']});
    return () => {
      session.dispose(); if (nativeMenuSession.current === session) nativeMenuSession.current = null;
      document.removeEventListener('focusin', refresh); document.removeEventListener('focusout', refresh); document.removeEventListener('visibilitychange', refresh);
      document.removeEventListener('compositionstart', startComposition); document.removeEventListener('compositionend', endComposition); observer.disconnect();
    };
  }, [nativeMenuBridge, nativeWindow?.context.windowId, nativeWindow?.context.contextId]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const menuOpen = Array.from(document.querySelectorAll('[data-slot="dropdown-menu-content"]')).some(menu => !menu.closest('[hidden], [inert], [data-closed], [aria-hidden="true"]'));
      const view = nativeMenuActions.current?.read();
      if (!nativeMenuSpaceShortcut(event, menuOpen || !view?.commands['playback-toggle'] || nativeMenuSpaceTarget(event.target as Element | null))) return;
      event.preventDefault(); nativeMenuActions.current?.execute('playback-toggle');
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, []);
  useEffect(() => {
    if (!nativeWindow || !data.project?.id || data.project.id !== currentProject.current) return;
    return claimProjectDocumentTitle(document, data.project.name);
  }, [nativeWindow?.context.contextId, data.project?.id, data.project?.name]);
  const historyRecoveryLayer = historyRecovery && <ProjectHistoryRecoveryDialog key={historyRecovery.projectId} projectId={historyRecovery.projectId}
    projectName={historyRecovery.name} projectFile={historyRecovery.projectFile} onClose={() => setHistoryRecovery(null)} onStale={() => {
      setHistoryRecovery(null); notify(t('projectFile.historyRecovery.stale'));
    }} onResolved={() => {
      const target = historyRecovery.projectId; setHistoryRecovery(null);
      if (nativeWindow) void nativeProjectEntry?.open(target);
      else void selectProject(target, true, true, true);
    }} />;
  const historyLayer = historyView && <ProjectHistoryDialog open projectId={historyView.projectId} projectName={historyView.name} projectFile={historyView.projectFile} pendingEdits={historyView.projectId === data.project?.id && (historyHasPendingEdits || Boolean(clipDraftRef.current?.hasPendingComposition()))} initialTab={historyView.tab} initialAction={historyView.initialAction} backupsOnly={historyView.backupsOnly}
      admission={historyView.admission} interactionBlocked={!historyView.admission.isCurrent()} nativeBackup={nativeBackup}
      onClose={() => {if (historyView.admission.isCurrent()) setHistoryView(null);}} onRestored={id => {if (historyView.admission.isCurrent() && currentProject.current === id) void refresh(id);}}
      onOpenProject={id => {if (!historyView.admission.isCurrent()) return; setHistoryView(null); if (nativeWindow) void nativeProjectEntry?.open(id); else void selectProject(id);}} />;
  const backupRecovery = backupFailure && backupRecoveryAdmission
    ? <ProjectBackupRecovery key={backupFailure.projectId} projectId={backupFailure.projectId} admission={backupRecoveryAdmission} interactionBlocked={!backupRecoveryAdmission.isCurrent()} onRestore={() => {
      if (!backupRecoveryAdmission.isCurrent()) return;
      setHistoryView({projectId: backupFailure.projectId, name: projects.find(project => project.id === backupFailure.projectId)?.name ?? backupFailure.name, tab: 'backups', backupsOnly: true, admission: backupRecoveryAdmission});
    }} /> : null;
  if (auth === false && !retainWorkbenchForClip && !retainWorkbenchForIdentity && !retainSettingsForIdentity) return <Login onLogin={boot} />;
  if ((auth === null || auth === 'error') && !retainWorkbenchForClip && !retainWorkbenchForIdentity && !retainSettingsForIdentity) return <div className="boot-page"><LanguageControl /><div className="brand"><span className="brand-mark"><BrandMark /></span>Mioon</div>{auth === null ? <><span className="spinner" /><p>{t('shell.connecting')}</p></> : <><h2>{t('shell.connectFailed')}</h2><p>{toast?.message ? renderImportFeedback(locale, toast.message) : t('shell.checkServer')}</p><Button variant="ghost" className="button primary" onClick={() => { setAuth(null); boot(); }}><Icon name="refresh" />{t('shell.reconnect')}</Button></>}</div>;
  if (nativeWindow && !workbenchReady && !retainWorkbenchForClip && !retainWorkbenchForIdentity && !nativeLeaseRevoked.current) return <>{historyRecoveryLayer}{historyLayer}<EditorWindowOpening recovery={backupRecovery} error={projectOpening.error} onRetry={() => { void selectProject((currentProject.current || nativeWindow.context.initialProjectId) as string, false, true); }} onProjects={() => { void nativeProjectEntry?.show('open'); }} /></>;
  const webSettingsCenter = nativeWindow ? null : <WebSettingsCenter key="global-settings-center" request={webSettingsRequest} registry={settingsNavigation.current} onOpenChange={setWebSettingsOpen} interactionBlocked={projectEntryIdentityRef.current!.getState().identityBlocked} connectionsAvailable={true} renderSettings={props => <SettingsConnectionForms {...props} projectId={workbenchReady ? currentProject.current : null} />} />;
  const upgrade = projectOpening.upgrade;
  const closeWebUpgrade = () => {
    if (!formatUpgradeFlight.current) setProjectOpening({phase: 'home', projectId: null, error: ''});
  };
  const formatUpgradeLayer = upgrade?.isCurrent() ? (upgrade.view
    ? <ProjectFormatReadOnlyDialog view={upgrade.view} onClose={closeWebUpgrade} />
    : <ProjectFormatUpgradeDialog busy={upgrade.busy ?? null} notice={upgrade.notice} onClose={closeWebUpgrade}
      onChoose={choice => {void resolveWebFormatUpgrade(upgrade, choice);}} />) : null;
  const videoDirectoryNotice = videoDirectoryUnavailable ? <p className="notice warning" role="status" data-testid="video-directory-unavailable">{t('video.providers.directoryUnavailableHint')}</p> : null;
  if (!workbenchReady && !retainWorkbenchForClip && !retainWorkbenchForIdentity && !nativeLeaseRevoked.current) return <>{webSettingsCenter}{historyRecoveryLayer}{historyLayer}{formatUpgradeLayer}<ProjectHome summaryEnabled={true} active={!webSettingsOpen && !formatUpgradeLayer} openingProjectId={projectOpening.projectId} onUnauthorized={() => setAuth(false)} summaryScope={(preferenceScope.current || editorSession.current) as string} projects={projects as never[]} phase={projectOpening.phase === 'error' ? 'error' : loading || projectOpening.phase === 'opening' ? 'opening' : 'home'} openingName={projects.find(item => item.id === projectOpening.projectId)?.name || t('projects.project')} error={projectOpening.error} notice={toast?.message} busy={Boolean(busy['project-create'] || busy['project-create-flow'])} listBusy={projectListStatus.busy} listError={projectListStatus.error} page={homePage as never} onPage={changeHomePage} onOpen={id => selectProject(id)} onRetry={() => projectOpening.projectId ? selectProject(projectOpening.projectId, false, true) : Promise.resolve(false)} onRefresh={refreshHomeProjects} onCreate={createProject} readDirectory={input => readProjectEntryIdentity(projectEntryIdentityRef.current!, input)} help={<ProjectEntryIdentityStatus owner={projectEntryIdentityRef.current!} />} status={backupRecovery || videoDirectoryNotice ? <>{backupRecovery}{videoDirectoryNotice}</> : null} settings={null} /></>;
  return <ProjectMediaProvider media={projectMedia}>{webSettingsCenter}{retainWorkbenchForIdentity && <div className="notice warning" role="alert" data-testid="project-entry-identity-blocked">{t('projects.locatorKeepWindow')}</div>}<main inert={retainWorkbenchForIdentity || undefined} className={`workbench workbench-v2 dock-workbench shell-redesign ${geometry.narrow ? 'dock-narrow' : ''} ${geometry.compact ? 'dock-compact' : ''} mode-${workspaceMode} mobile-${mobilePanel} ${assetsCollapsed ? 'assets-collapsed' : ''} ${inspectorCollapsed ? 'inspector-collapsed' : ''} ${timelineCollapsed ? 'timeline-collapsed' : ''}`} data-testid="workbench" onClickCapture={guardRetainedInputInteraction} onKeyDownCapture={guardRetainedInputInteraction} onSubmitCapture={guardRetainedInputInteraction} data-workspace-mode={workspaceMode} data-narrow={geometry.narrow ? 'true' : 'false'} data-compact={geometry.compact ? 'true' : 'false'} style={geometry.style as never}>
    {retainWorkbenchForClip && clipConnectionBlocked.current && <div className="notice warning" role="status" data-testid="retained-clip-connection"><p>{t('volume.envelope.connectionRetained')}</p></div>}
    {nativeLeaseRevoked.current&&<div className="notice warning" role="status" data-testid="native-project-lease-revoked"><p>{t('shell.projectLeaseRevoked')}</p></div>}
    <NativeProjectLocationRisk desktop={nativeProjectEntry?.desktop ?? null} />
    <WorkspaceVisibilityProvider visible={!comparisonId && !previsOpen}>
    <Input ref={fileInput} className="sr-only" type="file" accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,audio/mpeg,audio/wav,audio/mp4,.mp3,.wav,.m4a" multiple aria-label={t('assets.importLocal')} data-testid="asset-upload" onChange={e => importFiles(Array.from(e.target.files ?? []))} />
    <WorkbenchTopbar brand={<a className="brand" href={window.location.pathname} onClick={event => { event.preventDefault(); void showProjectHome(); }} aria-label={t('shell.title')}><span className="brand-name">Mioon</span></a>} projectMenu={<DropdownMenu open={showProjects} onOpenChange={setShowProjects}><DropdownMenuTrigger render={<Button variant="ghost" className="project-trigger" data-testid="project-switcher" aria-label={data.project?.name || t('projects.choose')} title={data.project?.name || t('projects.choose')} />}><Icon name="folder" size={16} /><span>{data.project?.name || t('projects.choose')}</span><Icon name="down" size={13} /></DropdownMenuTrigger><DropdownMenuContent align="start" className="workbench-project-menu"><DropdownMenuGroup><DropdownMenuLabel>{t('projects.yourProjects')}</DropdownMenuLabel>{projects.map(p => <DropdownMenuItem key={p.id} onClick={() => nativeWindow ? nativeProjectEntry?.open(p.id) : selectProject(p.id)}><Icon name="folder" size={15} /><span>{p.name}</span>{p.id === data.project?.id && <Icon name="check" size={14} />}</DropdownMenuItem>)}</DropdownMenuGroup><DropdownMenuSeparator /><DropdownMenuItem onClick={() => { setShowProjects(false); if (nativeWindow) void nativeProjectEntry?.show('open'); else setShowProjectChooser(true); }}><Icon name="folder" size={15} />{t('projects.openWorkspace')}</DropdownMenuItem><DropdownMenuSeparator /><DropdownMenuItem data-testid="project-menu-save-version" disabled={loading || !data.project || historyHasPendingEdits} title={historyHasPendingEdits ? t('projectHistory.pendingEdits') : undefined} onClick={() => { setShowProjects(false); showHistory('versions', 'save'); }}><Icon name="layers" size={15} />{t('projectFile.menu.saveVersion')}</DropdownMenuItem><DropdownMenuItem data-testid="project-menu-history" disabled={loading || !data.project} onClick={() => { setShowProjects(false); showHistory(); }}><Icon name="layers" size={15} />{t('projectFile.menu.versionHistory')}</DropdownMenuItem><DropdownMenuItem data-testid="project-menu-rules" disabled={loading || !data.project} onClick={() => { setShowProjects(false); showProjectRules(); }}><Icon name="note" size={15} />{t('projectFile.menu.rules')}</DropdownMenuItem><DropdownMenuSeparator /><DropdownMenuSub><DropdownMenuSubTrigger data-testid="panels-menu" disabled={loading || !data.project}><Icon name="grid" size={15} />{t('redesign.shell.view')}</DropdownMenuSubTrigger><DropdownMenuSubContent className="workspace-panels-menu"><DropdownMenuGroup><DropdownMenuLabel>{t('redesign.shell.view')}</DropdownMenuLabel>
      <DropdownMenuCheckboxItem checked={!assetsCollapsed} data-testid="menu-panel-assets" onCheckedChange={open => setPanelOpen('assets', open)}>{t('assets.library')}</DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem checked={!inspectorCollapsed} data-testid="menu-panel-inspector" onCheckedChange={open => setPanelOpen('inspector', open)}>{t('shell.properties')}</DropdownMenuCheckboxItem>
      {workspaceMode === 'editing' ? <DropdownMenuCheckboxItem checked={!timelineCollapsed} data-testid="menu-panel-timeline" onCheckedChange={open => setPanelOpen('timeline', open)}>{t('shell.panel.multitrack')}</DropdownMenuCheckboxItem> : <DropdownMenuCheckboxItem checked={sequenceOpen} data-testid="menu-panel-storyboard" onCheckedChange={open => setPanelOpen('storyboard', open)}>{t('storyboard.order')}</DropdownMenuCheckboxItem>}
      </DropdownMenuGroup><DropdownMenuSeparator /><DropdownMenuItem data-testid="reset-panel-layout" onClick={resetPanelLayout}><Icon name="refresh" size={14} />{t('shell.panel.reset')}</DropdownMenuItem></DropdownMenuSubContent></DropdownMenuSub>
      <DropdownMenuItem data-testid="export-button" disabled={!data.shots.length || selectedCount !== data.shots.length || busy.export} title={selectedCount !== data.shots.length ? t('shell.generateAllShots') : t('shell.exportStoryboardHint')} onClick={createExport}><Icon name="download" size={16} />{t('shell.exportStoryboard')}</DropdownMenuItem>{fcpExportAvailable && <DropdownMenuItem data-testid="project-menu-fcp-export" disabled={!canOpenFcpExport} onClick={() => { setShowProjects(false); openFcpExport(); }}><Icon name="fcpExport" size={15} />{t('fcpExport.menu.exportFcp')}</DropdownMenuItem>}{data.projectFormatVersion !== 4 && <DropdownMenuItem data-testid="timeline-format-open" disabled={!data.project || loading} onClick={openTimelineFormat}><Icon name="settings" size={15} />{t('shell.timelineOutput')}</DropdownMenuItem>}<DropdownMenuItem className="new-project-menu" onClick={() => { setShowProjects(false); if (nativeWindow) { void nativeProjectEntry?.show('new'); return; } setShowCreate(true); }}><Icon name="plus" size={15} />{t('projects.createNew')}</DropdownMenuItem></DropdownMenuContent></DropdownMenu>} modeSwitch={<Tabs value={workspaceMode} onValueChange={changeMode} className="topbar-workspace"><TabsList className="segmented workspace-tabs" aria-label={t('shell.workspaceMode')} tabIndex={!data.project && !loading && workspaceMode === 'canvas' ? 0 : undefined} aria-describedby={!data.project && !loading && workspaceMode === 'canvas' ? 'workspace-mode-help' : undefined}><TabsTrigger value="canvas" disabled={loading || !data.project} aria-describedby={!data.project && !loading && workspaceMode === 'canvas' ? 'workspace-mode-help' : undefined} data-testid="workspace-canvas">{t('shell.canvas')}</TabsTrigger><TabsTrigger value="editing" disabled={loading || !data.project} aria-describedby={!data.project && !loading && workspaceMode === 'canvas' ? 'workspace-mode-help' : undefined} data-testid="workspace-editing">{t('shell.editing')}</TabsTrigger></TabsList></Tabs>} status={<details className="topbar-status" data-testid="topbar-status"><summary aria-label={t('shell.statusDetails')} title={t('shell.statusDetails')}><span className={`status-dot ${!online ? 'neutral' : saveIsDirty ? 'orange' : videoDirectoryUnavailable || saveFailed ? 'red' : 'green'}`} /><span className="topbar-status-label">{t(!online ? 'redesign.shell.offline' : saveIsDirty ? 'redesign.shell.draft' : videoDirectoryUnavailable ? 'video.providers.directoryUnavailable' : saveFailed ? 'redesign.shell.saveFailed' : 'redesign.shell.saved')}</span><Icon name="down" size={12} /></summary><div className="topbar-status-content" data-text-selectable><TopbarSaveStatus online={online} syncing={Object.values(busy).some(Boolean)} dirty={inspectorDirty || formatDirty || Boolean(annotations.state?.dirtyCount)} lastSync={lastSync} preferenceStatus={preferenceStatus} onRetry={() => preferencesRef.current!.flush({ projectId: currentProject.current } as unknown as {keepalive?: boolean})} onReload={reloadPreferences} /><UiPreferencesNotice />{videoDirectoryNotice}<ProjectEntryIdentityStatus owner={projectEntryIdentityRef.current!} /></div></details>} actions={<>
      <TaskPopover scope={`${currentProject.current}:${projectEpoch.current}:${navigationEpoch.current}:${panelIntent.current}`} visible={!showTasks && !showDelivery && !showImage && !webSettingsOpen && !comparisonId && !sceneTarget && !fcpOpen} count={taskCount} uncertain={taskState.phase !== 'ready' || activePending.length > 0 || activeTasks.some(task => !['applied','not_applied'].includes(task.status))} items={[
        ...jobs.filter(job=>activeJob(job)||job.status==='submission_unknown'||job.phase==='output_review_required').map(job=>({id:job.id,label:data.shots.find(shot=>shot.id===job.shotId)?.title||t('tasks.center.shotTask'),status:renderMessage(jobStatusDescriptor(job)),phase:job.status==='submission_unknown'||job.phase==='output_review_required'?'attention':'active',progress:activeJob(job)?job.progress:undefined,tone:job.status==='submission_unknown'?'warning':'neutral'})),
        ...orderedExports.filter(item=>item.mode==='timeline'&&['queued','running'].includes(item.status)).map(item=>({id:`render:${item.id}`,label:typeof item.snapshot?.deliveryName==='string'?item.snapshot.deliveryName:t('redesign.tasks.rendering'),status:renderMessage(statusDescriptor(item.status)),phase:'active',progress:item.progress,tone:'neutral'})),
        ...clipAudioExports.filter(item=>['queued','running'].includes(item.status)).map(item=>({id:`clip-audio:${item.id}`,label:t('clipSound.saveAsAudio'),status:renderMessage(statusDescriptor(item.status)),phase:'active',progress:typeof (item as {progress?:unknown}).progress==='number'?(item as {progress:number}).progress:undefined,tone:'neutral'})),
        ...activeTasks.filter(item=>!item.acknowledged).map(item=>({id:`local:${item.id}`,label:t('shell.tasks'),status:renderMessage(statusDescriptor(item.status)),phase:'attention',tone:'warning'})),
        ...activePending.map(item=>({id:`pending:${item.origin||'legacy'}:${item.key}`,label:t('shell.tasks'),status:t('redesign.tasks.unknownHint'),phase:'attention',tone:'warning'})),
        ...sceneOverviewItems(sceneTasks, sceneTaskContext),
        ...fcpExportTaskOverviewItems(projectFcpTasks, {
          t,
          renderMessage,
          onOpen: handleFcpOpenTask,
          onCancel: task => { void handleFcpCancelTask(task); },
          onRetry: handleFcpRetryTask,
        }),
        ...buildSpeedProcessingOverviewItems({
          enabled: speedEnabled,
          items: speedTasks,
          clipNameFor: clipId => format5ClipName(clipId),
          t: t as never,
          onCancel: taskId => { void speedProcessing.cancel(taskId); },
          onRetry: taskId => { void speedProcessing.retry(taskId); },
        }).map(item => {
          const id = item.id.replace(/^speed:/u, 'processing:');
          return {...item, id, label: processingTasks.find(task => task.key === id)?.label ?? item.label};
        }),
      ] as never} onOpenTasks={id => { openTasks(undefined, id); }} />
      <DropdownMenu><DropdownMenuTrigger render={<Button variant="ghost" className="icon-button" data-testid="workbench-actions" aria-label={t('redesign.shell.help')} title={t('redesign.shell.help')} />}><Icon name="info" size={16} /></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem data-testid="region-guide-toggle" aria-expanded={showGuide} onClick={() => setShowGuide(!showGuide)}><Icon name="info" size={15} />{t('shell.regionGuide')}</DropdownMenuItem><DropdownMenuItem data-testid="agent-settings-open" onClick={event => openGlobalSettings('agent', event?.nativeEvent)}><Icon name="settings" size={15} />{t('shell.agentConnections')}</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
      <Button type="button" variant="ghost" className="icon-button" data-testid="global-settings-open" aria-label={t('settings.title')} title={t('settings.title')} onClick={event => openGlobalSettings('general', event?.nativeEvent)}><WorkbenchIcon name="settings" size={16} /></Button>
      {workspaceMode === 'editing' && <div className="topbar-export-split" data-testid="export-split-button">
        <WorkbenchButton variant="primary" className="topbar-export-main" id="right-dock-delivery-tab" data-testid="export-timeline" disabled={!canOpenExport} onClick={openTimelineExport}><Icon name="upload" size={14} /><span data-testid="right-dock-tab-delivery">{t('redesign.shell.export')}</span></WorkbenchButton>
        <DropdownMenu open={showExportMenu} onOpenChange={setShowExportMenu}>
          <DropdownMenuTrigger render={<WorkbenchButton type="button" variant="primary" className="topbar-export-menu-trigger" data-testid="export-menu-trigger" disabled={!data.project || loading} aria-label={t('fcpExport.menu.more')} />}><ChevronDown size={13} aria-hidden="true" /></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="topbar-export-menu" data-testid="export-dropdown-menu">
            <DropdownMenuItem data-testid="export-menu-video" disabled={!canOpenExport} onClick={() => { setShowExportMenu(false); openTimelineExport(); }}><Film size={15} aria-hidden="true" /><span>{t('fcpExport.menu.exportVideo')}</span><span className="topbar-export-shortcut">{t('fcpExport.menu.exportVideoShortcut')}</span></DropdownMenuItem>
            {fcpExportAvailable && <DropdownMenuItem data-testid="export-menu-fcp" disabled={!canOpenFcpExport} onClick={() => { setShowExportMenu(false); openFcpExport(); }}><Icon name="fcpExport" size={15} /><span>{t('fcpExport.menu.exportFcp')}</span></DropdownMenuItem>}
            <DropdownMenuSeparator />
            <DropdownMenuItem data-testid="export-menu-history" disabled={!data.project || loading} onClick={() => { setShowExportMenu(false); openExportHistory(); }}><Clock size={15} aria-hidden="true" /><span>{t('fcpExport.menu.exportHistory')}</span></DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>}
    </>} />
    {showGuide && <section className="region-guide" role="region" aria-label={t('shell.regionGuide')} data-testid="region-guide"><header><strong>{t('shell.guideTitle')}</strong><Button variant="ghost" className="icon-button" aria-label={t('shell.closeGuide')} onClick={() => setShowGuide(false)}><Icon name="close" size={16} /></Button></header><div><p><b>{t('shell.canvas')}</b>{t('shell.guideCanvas')}</p><p><b>{t('shell.editing')}</b>{t('shell.guideEditing')}</p><p><b>{t('shell.sharedAssets')}</b>{t('shell.guideAssets')}</p><p><b>{t('shell.guideTransitionTitle')}</b>{t('shell.guideTransition')}</p></div><footer>{t('shell.guideVersions')}</footer></section>}
    <div className="workspace-surface" ref={panelSurface} data-testid="workspace-surface">
    {assetsCollapsed && (geometry.narrow ? <PanelRecall name="assets" label={t('assets.library')} icon="folder" expanded={panelOverlay === 'assets'} onClick={() => togglePanelOverlay('assets')} /> : <CompactPanelRail name="assets" label={t('assets.library')} scope={`${currentProject.current}:${projectEpoch.current}:${workspaceMode}`} visible={workbenchReady} expanded={panelOverlay === 'assets'} disabled={clipCompositionPending} onToggle={() => togglePanelOverlay('assets')} actions={[
      { id: 'assets', label: t('assets.assets'), icon: 'assets', selected: libraryTab === 'assets', onClick: () => showCompactLibrary('assets'), focusSelector: '[data-testid=library-assets-tab]' },
      { id: 'subjects', label: t('subjects.subjects'), icon: 'subjects', selected: libraryTab === 'subjects', onClick: () => showCompactLibrary('subjects'), focusSelector: '[data-testid=library-subjects-tab]' },
    ]} bottomAction={{ id: 'import', label: t('assets.importLocal'), icon: 'import', disabled: Boolean(busy.import), onClick: () => { if (!clipDraftRef.current?.hasPendingComposition() && !busy.import) fileInput.current?.click(); } }} />)}
    <PanelBoundary name="assets" className={panelOverlay === 'assets' ? 'panel-overlay' : ''} visible={panelVisible('assets')} scope={`${currentProject.current}:${workspaceMode}`} fallbackFocus={panelFallback('assets')}>
    <AssetLibrary activeTab={libraryTab} onTabChange={setLibraryTab} annotations={annotations} annotationBlocked={annotationBlocked}  confirm={confirm} timelineUsage={timelineUsage as never} onLocateTimelineUse={locateAssetUse} subjects={subjects as never} subjectBlocked={subjectBlocked} onInspectShot={id => inspect(id, 'settings', null, { reveal: true })} onInspectSubject={id => { void inspectSubject(id); }} subjectDragToBoard={format5 && workspaceMode === 'canvas'} inspectedSubjectId={subjectFocusActive && subjectFocus ? subjectFocus.subjectId : null} onShowTasks={() => openTasks()} dispositions={dispositions as never} dispositionBlocked={dispositionBlocked} selectedAsset={librarySource} inUseAssetIds={inUseAssetIds as Set<string>} mode={workspaceMode} versions={data.versions} shots={data.shots} assets={data.assets} filter={assetFilter} onFilter={setAssetFilter} search={assetSearch} onSearch={setAssetSearch} onImport={() => data.project ? nativeWindow&&window.__mioonAssetImport ? void importFiles() : fileInput.current?.click() : setShowCreate(true)} onFiles={importFiles} onPreview={previewSource} onCanvas={format5 ? (workspaceMode === 'canvas' ? (kind: string, asset: AppAsset) => { void format5BoardAddAsset(kind, asset); } : undefined) : addNode} onTimeline={format5 ? (workspaceMode === 'editing' ? addTimelineAsset : undefined) : addTimelineAsset} onDetectScenes={asset => openSceneDetection(asset, true)} busy={{ ...busy, timeline: timelineBusy }} collapsed={assetsCollapsed && panelOverlay !== 'assets'} onCollapse={() => panelOverlay === 'assets' ? setPanelOverlay(null) : setAssetsCollapsed(true)} project={data.project} />
    {panelOverlay === 'assets' && <div className="panel-overlay-tools"><Button variant="ghost" className="icon-button" data-testid="pin-assets" aria-label={t('redesign.shell.pin')} title={t('redesign.shell.pin')} onClick={() => setPanelOpen('assets', true)}><Icon name="lock" size={15} /></Button><Button variant="ghost" className="icon-button" aria-label={t('common.close')} onClick={() => setPanelOverlay(null)}><Icon name="close" size={15} /></Button></div>}
    {resizeHandle('assets', 'assetsWidth')}</PanelBoundary>
    <PanelBoundary name="canvas" visible={panelVisible('canvas')} scope={`${currentProject.current}:${workspaceMode}`} fallbackFocus="[data-testid=mobile-panel-canvas]">
    <section ref={canvasArea} className="canvas-area" data-canvas-editing={canvasEditingEnabled || undefined} aria-label={workspaceMode === 'canvas' ? t('shell.canvasWorkspace') : t('shell.editingWorkspace')} data-testid="active-workspace">{workspaceMode === 'canvas' && !format5 && <CanvasToolbar editing={canvasEditingEnabled ? {tidy: () => { void tidyCanvas(); }, tidyDisabled: !canTidyCanvas, hasSelection: canvasSelectedIds.size > 0,
      archive: <CanvasArchivePopover scope={canvasEditingScope} visible={panelVisible('canvas')} count={canvasEditing.archive.count}
        items={canvasEditing.archive.items} loading={canvasEditing.archive.loading} busy={canvasEditing.busy} readOnly={!canvasEditingWritable}
        error={canvasEditing.archive.error ? t('canvas.edit.error.loadArchive') : null} canRestoreAll={canvasEditing.archive.canRestoreAll}
        onOpen={open => { if (open) void canvasEditing.loadArchive(); }} onRetry={() => { void canvasEditing.loadArchive(); }}
        onLoadMore={canvasEditing.archive.hasMore ? () => { void canvasEditing.loadMoreArchive(); } : undefined}
        onRestore={item => { void canvasEditing.restore(item); }} onRestoreAll={() => { void canvasEditing.restoreAll(); }}
        renderPreview={item => {
          const preview = item.preview;
          const asset = preview && data.assets.find(value => value.id === preview.assetId && value.projectId === data.project?.id && value.mimeType === preview.mimeType);
          return asset ? <Media asset={asset} className="canvas-archive-thumbnail" /> : null;
        }} />} : undefined} scope={`${currentProject.current}:${projectEpoch.current}:${navigationEpoch.current}`} visible={panelVisible('canvas')} addingShot={Boolean(busy['shot-create'])} onAddShot={addShot} onAddPrevis={() => { void addPrevis(); }} previsDisabled={false} addingPrevis={Boolean(busy['previs-create'])} onAddText={() => addNode('text')} onAddImage={() => addNode('image')} onAddVideo={() => addNode('video')} onGenerateImage={() => { if (clipDraftRef.current?.hasPendingComposition()) return; markPanelIntent(); setShowTasks(false); setShowDelivery(false); setShowImage(true); }} />}
      <div className="main-stage">{loading ? <div className="canvas-loading" data-testid="workspace-loading"><span className="spinner" />{t('projects.opening')}</div> : workspaceMode === 'canvas' ? <div className="flow-wrap" data-testid="canvas-drop-zone" onDragOver={e => { if (e.dataTransfer.types.includes(ASSET_DRAG)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }} onDrop={canvasDrop} onPointerCancel={canvasEditingEnabled ? cancelCanvasPointer : undefined}>{format5 && format5BoardProjection ? <BoardUiLive board={format5BoardProjection} activeFilmId={format5ActiveFilmId} history={format5History} mount={format5BoardMount} selectedNodeId={selectedId || null} onSelectNode={format5SelectBoardNode} onDelete={nodeId => { void format5BoardDeleteNode(nodeId); }} run={format5BoardRun} runReference={format5ReferenceRun} runSubject={format5BoardRunSubject} inputs={format5Inputs} onUndoNotice={format5BoardUndoNotice} onDismissNotice={() => {setFormat5Notice(null); setFormat5NoticeActionId(null);}} notice={format5Notice} reduceMotion={uiPreferences.reduceMotion} busy={format5BoardBusy || format5SessionBusy} showErrors={false}
          onAssetDrop={(assetId, position) => {void format5BoardAssetDrop(assetId, position);}} revealNodeId={format5RevealNodeId}
          onAddPrevis={() => { void addPrevis(); }} addingPrevis={Boolean(busy['previs-create'])} previsDisabled={false}/> : <>{/* The editing control floats over the canvas as its sibling. The boundary is keyed by the selected shot or node, so a canvas inside it would remount on every selection, dropping a fit started for that selection and the inverse UI-scale zoom of `.flow-wrap > .react-flow`. */}<AgentEditingBoundary workspaceScope={editorSession.current||'unverified'} controlsOnly disabled={false} projectId={data.project?.id} targets={chosenShot ? [{kind:'shot',id:chosenShot.id,revision:0}] : chosenNode ? [{kind:'node',id:chosenNode.id,revision:0}] : []} canRelease={() => !shotDirtyRef.current && !dragging.current && !shotTextRef.current?.getNativeCloseSnapshot().dirty && !subjects.controller.getState().bindingDrafts[chosenShot?.id ?? ''] && !subjects.controller.getState().saving && !subjects.controller.getState().uncertain}>{null}</AgentEditingBoundary><ReactFlow key={data.project?.id || 'empty'} nodes={nodes.map(node => ({...node,
        ...(canvasEditingEnabled ? {selected: (boxSelection ?? canvasSelectedIds).has(node.id)} : {}),
        draggable: canvasEditingEnabled && canvasSelectedIds.size > 1
          ? canvasEditingWritable && !canvasEditing.busy && canvasSelectedIds.has(node.id)
          : (!canvasEditingEnabled || canvasEditingWritable && !canvasEditing.busy) &&
            agentEditingTargetActive(data.project?.id || '', canvasShotIds.has(node.id) ? 'shot' : 'node', node.id),
      }))} edges={edges as never} nodeTypes={nodeTypes} onNodesChange={canvasEditingEnabled ? canvasNodesChange : changes => setNodes(ns => applyNodeChanges(changes, ns))}
      onNodeClick={(event, node) => canvasEditingEnabled && event.shiftKey
        ? void selectCanvasCards(toggleCanvasSelection(canvasSelectedIds, node.id))
        : void inspect(node.id)}
      onNodeContextMenu={canvasEditingEnabled ? (event, node) => { void openCanvasMenu(event, node.id); } : undefined}
      onSelectionContextMenu={canvasEditingEnabled ? event => { void openCanvasMenu(event); } : undefined}
      onSelectionStart={canvasEditingEnabled ? () => { canvasBox.current = new Set(); setBoxSelection(canvasBox.current); } : undefined}
      onSelectionEnd={canvasEditingEnabled ? finishCanvasBox : undefined}
      selectionOnDrag={canvasEditingEnabled} selectionMode={canvasEditingEnabled ? SelectionMode.Partial : undefined}
      panOnDrag={canvasEditingEnabled ? [1, 2] : true} selectNodesOnDrag={canvasEditingEnabled ? false : undefined} onNodeDoubleClick={(_, node) => { const record = dataRef.current!.nodes.find(n => n.id === node.id); const shot = dataRef.current!.shots.find(s => s.id === node.id); const version = dataRef.current!.versions.find(v => v.id === shot?.selectedVersionId); const asset = dataRef.current!.assets.find(a => a.id === (record?.assetId || version?.assetId || shot?.referenceAssetIds?.[0])); if (asset) previewSource(asset); }} onNodeDragStart={(_, node, moved) => startCanvasDrag(node, moved)} onNodeDragStop={(event, node, moved) => { void stopCanvasDrag(event, node, moved); }}
      onConnect={connect} onEdgeClick={(_, edge) => { if (canvasEditingEnabled) void selectCanvasCards(new Set(), edge.id); else setSelectedEdgeId(edge.id); }}
      onPaneContextMenu={canvasEditingEnabled ? event => { void openCanvasMenu(event); } : undefined}
      onPaneClick={() => { if (canvasEditingEnabled) void selectCanvasCards(new Set()); else { setSelectedEdgeId(null); setStoryboardBatch(null); } }} onEdgesDelete={deleted => { setSelectedEdgeId(null); deleted.filter(edge => !isReferenceEdge(dataRef.current!.edges.find(item => item.id === edge.id))).forEach(edge => run(`delete-edge:${edge.id}`, 'edge.delete', { edgeId: edge.id })); }} onBeforeDelete={beforeDeleteEdges} onMove={(_, viewport) => setZoom(Math.round(viewport.zoom * 100))} onMoveEnd={(event, viewport) => { if (viewRef.current!.activeMode === 'canvas' && data.project?.id === currentProject.current) updateView('canvas', { viewport }, { passive: !event }); }} defaultViewport={view.canvas.viewport || { x: 0, y: 0, zoom: 1 }} minZoom={0.2} maxZoom={1.75} snapToGrid snapGrid={[12, 12]} defaultEdgeOptions={{ type: 'smoothstep' }} proOptions={{ hideAttribution: true }} deleteKeyCode={previsOpen || canvasEditingEnabled ? null : ['Backspace', 'Delete']} disableKeyboardA11y={canvasEditingEnabled} colorMode={resolvedTheme}>{!view.canvas.viewport && <InitialCanvasFit nodes={nodes} hasContent={data.shots.length + data.nodes.length > 0} />}<Background variant={BackgroundVariant.Dots} gap={24} size={1.5} color="var(--wb-canvas-dot)" />
      {canvasEditingEnabled && !boxSelection && canvasSelectedIds.size > 1 && <CanvasSelectionFrame ids={canvasSelectedIds} />}
      {storyboardSummary && storyboardTask && <StoryboardBatchFrame shotIds={storyboardSummary.shotIds} title={data.assets.find(asset => asset.id === storyboardTask.sourceAssetId)?.name ?? t('scene.task.unavailable')} detail={`· ${t('scene.batch.frame', { count: storyboardSummary.shotIds.length })} · ${sceneTime(storyboardSummary.seconds * 30)}`} time={renderMessage(sceneAgo(storyboardTask.updatedAt, Date.now()))} />}{miniMap && <MiniMap nodeColor={n => n.type === 'shot' ? 'var(--wb-video-edge)' : 'var(--wb-muted)'} maskColor="var(--wb-overlay)" pannable zoomable />}</ReactFlow>
      {selectedEdge && <div className="selected-edge-note" data-testid="selected-edge-note">{isReferenceEdge(selectedEdge) ? <><Icon name="link" size={13} /><span>{t('shell.referenceLink')}</span><Button variant="ghost" size="sm" onClick={() => inspect(selectedEdge.target)}>{t('shell.viewDisconnect')}</Button></> : <><span>{t('shell.visualLinkNoGeneration')}</span><span className="muted">{t('shell.deleteKey')}</span></>}</div>}
      {(!data.project || !nodes.length) && !loading && <CanvasEmptyState hasProject={Boolean(data.project)} onAddShot={addShot} onCreateProject={() => setShowCreate(true)} onCreateStructure={addStructure} structureBusy={Boolean(busy.structure)} onImportReference={() => fileInput.current?.click()} onGenerateImage={() => { if (clipDraftRef.current?.hasPendingComposition()) return; markPanelIntent(); setShowTasks(false); setShowDelivery(false); setShowImage(true); }} />}
      {loading && <div className="canvas-loading"><span className="spinner" />{t('projects.opening')}</div>}
      <div className="canvas-controls"><WorkbenchTooltip content={t('shell.zoomOutCanvas')}><Button variant="ghost" className="icon-button" aria-label={t('shell.zoomOut')} onClick={() => flow.zoomOut({ duration: 150 })}><Icon name="minus" size={16} /></Button></WorkbenchTooltip><span>{zoom}%</span><WorkbenchTooltip content={t('shell.zoomInCanvas')}><Button variant="ghost" className="icon-button" aria-label={t('shell.zoomIn')} onClick={() => flow.zoomIn({ duration: 150 })}><Icon name="plus" size={16} /></Button></WorkbenchTooltip><i /><WorkbenchTooltip content={t('shell.fitCanvasHint')}><Button variant="ghost" className="icon-button" aria-label={t('shell.fitCanvas')} data-testid="fit-canvas" onClick={() => flow.fitView({ padding: flowFitPadding(canvasFitPadding(0.18)), duration: 350, maxZoom: 1 })}><Icon name="zoom" size={16} /></Button></WorkbenchTooltip><Button variant="ghost" className={`icon-button ${miniMap ? 'active' : ''}`} aria-label={t('shell.showMinimap')} aria-pressed={miniMap} onClick={() => setMiniMap(!miniMap)}><Icon name="grid" size={16} /></Button></div>
      </>}</div> : <div className="preview-tab-panel"><Preview aspectFrame={aspectFrame} onRegisterMenuPlayback={registerMenuPlayback} onMenuStateChange={refreshMenuState} onBeforePlay={beforeMainPreviewPlay} audioPreview={audioPreview} onRegisterMediaPause={registerNativePreviewPause} key={data.project?.id || 'empty'} visible={panelVisible('canvas')} kind={previewKind} onKind={(kind: string) => { navigationEpoch.current++; setPreviewKind(kind); }} asset={sourceAsset} clip={quickAssetId ? null : chosenClip} timeline={timeline} job={previewJob as never} pendingJob={latestRender as never} playhead={playhead} onSeek={setPlayhead} playbackClock={playbackClock} onPlaybackCommit={settlePlayhead} sourceScope={sourceRangeScope} sourcePosition={sourceRanges.state?.position ?? 0} sourceSeek={sourceRanges.state?.seek} onSourcePosition={(frame: number, scope?: string | null) => (sourceRanges.controller as unknown as {position(frame: number, scope?: string | null): void}).position(frame, scope)} onCaptureFrame={((() => (frameExtraction.controller as unknown as {capture(): unknown}).capture()) as never)} captureBusy={frameCaptureBusy(frameExtraction.state)} onDetectScenes={!sourceAsset || !projectSessionReady() || !online || auth !== true || loading ? undefined : () => { if (sourceAsset) openSceneDetection(sourceAsset as AppAsset, true); }} sceneDetectIssue={sourceAsset ? sceneSourceIssueMessage(sourceAsset as never) : null} onRender={renderTimeline} busy={Boolean(busy['timeline:render:preview'])} onCanvas={() => changeMode('canvas')} onImport={() => data.project ? nativeWindow&&window.__mioonAssetImport ? void importFiles() : fileInput.current?.click() : setShowCreate(true)} canSeed={format5 ? false : Boolean(sortedShots.length && selectedCount === sortedShots.length)} seedBusy={timelineBusy} onSeed={format5 ? undefined : () => mutateTimeline('timeline.seed', {}, timeline?.revision)} speedPreview={clipSpeedPreview} transformBox={clipTransformBox()} /></div>}</div>
    {workspaceMode === 'canvas' && !format5 && <StoryboardStrip scope={`${currentProject.current}:${projectEpoch.current}:${navigationEpoch.current}`} open={sequenceOpen} onOpenChange={setSequenceOpen} shots={sortedShots as never[]} versions={data.versions} selectedId={selectedId || null} selectedIds={canvasEditingEnabled ? canvasSelectedIds : undefined} reordering={Boolean(busy.reorder)} assetDragType={ASSET_DRAG} onSelect={async shotId => { if (!await inspect(shotId)) return; flow.fitView({ nodes: [{ id: shotId }], padding: flowFitPadding(canvasFitPadding(.1)), duration: 250, maxZoom: 1 }); }} onReorder={reorder} onAddShot={addShot} timelineStatuses={shotStatuses} append={timeline ? { count: appendCandidates.length, disabledReason: !projectSessionReady() || !online || auth !== true || loading ? t('timeline.history.offline') : null, busy: timelineBusy, onAppend: () => { void appendShotsToTimeline(); } } : undefined} onViewInEditing={shotId => { void viewShotInEditing(shotId); }} renderThumbnail={shot => <Media version={data.versions.find(version => version.id === shot.selectedVersionId)} asset={data.assets.find(asset => asset.id === (shot as {referenceAssetIds?: string[]}).referenceAssetIds?.[0])} />} />}
    {canvasEditingEnabled && canvasEditing.toast && <CanvasEditToast kind={canvasEditing.toast.kind} count={canvasEditing.toast.count}
      placement={workspaceMode} undoConflict={canvasEditing.history?.undoConflict} canUndo={canvasEditing.canUndoToast} onUndo={() => { void canvasEditing.undoToast(); }} onClose={canvasEditing.dismissToast} />}
    {canvasEditingEnabled && canvasSelectedItems.length > 1 && !canvasEditing.toast && <CanvasSelectionSummary items={canvasSelectedItems} placement={workspaceMode} scope={canvasEditingScope} />}
    {canvasEditingEnabled && canvasContextMenu?.scope === canvasEditingScope && <CanvasSelectionMenu anchor={canvasContextMenu}
      canArchive={canvasEditingWritable && !canvasEditing.busy && canvasTargets.length > 0} canTidy={canTidyCanvas}
      copy={event => runCanvasClipboardMenu('copy', event)} paste={event => runCanvasClipboardMenu('paste', event)}
      duplicate={event => runCanvasClipboardMenu('duplicate', event)}
      copyDisabledReason={canvasCopyBlocked} pasteDisabledReason={canvasPasteBlocked} duplicateDisabledReason={canvasCopyBlocked}
      onArchive={() => { void archiveCanvasSelection(); }} onTidy={() => { void tidyCanvas(); }} onClose={() => setCanvasContextMenu(null)} />}
    {canvasEditingEnabled && <CanvasDeleteDialog review={canvasEditing.review} busy={canvasEditing.busy}
      onCancel={canvasEditing.cancelArchive} onConfirm={() => { void canvasEditing.confirmArchive(); }} />}
    {(!canvasEditingEnabled || !canvasEditing.toast) && storyboardToast && storyboardToast.projectId === data.project?.id && <StoryboardToast key={storyboardToast.taskId} count={storyboardToast.count} placement={workspaceMode} canView={!storyboardSummary || storyboardBatch?.taskId !== storyboardToast.taskId} undoDisabled={toastBlocked}
      onView={() => { void showStoryboard(storyboardToast.taskId); }} onUndo={() => { void undoStoryboard(storyboardToast.taskId); }} onClose={() => setStoryboardToast(null)} />}
    </section></PanelBoundary>
    {inspectorCollapsed && (geometry.narrow ? <PanelRecall name="inspector" label={rightDockTab === 'agent' ? t('redesign.shell.agent') : t('shell.properties')} icon="settings" expanded={panelOverlay === 'inspector'} onClick={() => togglePanelOverlay('inspector')} /> : <CompactPanelRail name="inspector" label={t('shell.inspectorTabs')} scope={`${currentProject.current}:${projectEpoch.current}:${workspaceMode}`} visible={workbenchReady} expanded={panelOverlay === 'inspector'} disabled={clipCompositionPending} onToggle={() => togglePanelOverlay('inspector')} actions={[
      { id: 'properties', label: t('shell.properties'), icon: 'properties', selected: rightDockTab === 'properties' && (workspaceMode !== 'canvas' || tab !== 'versions'), onClick: () => showCompactInspector('properties'), focusSelector: '[data-testid=right-dock-tab-properties]' },
      ...(workspaceMode === 'canvas' ? [{ id: 'versions', label: t('redesign.shell.versions'), icon: 'versions' as const, selected: rightDockTab === 'properties' && tab === 'versions', onClick: () => showCompactInspector('versions'), focusSelector: '[data-testid=right-dock-tab-versions]' }] : []),
      { id: 'agent', label: t('redesign.shell.agent'), icon: 'agent', selected: rightDockTab === 'agent', onClick: () => showCompactInspector('agent'), focusSelector: '[data-testid=right-dock-tab-agent]' },
    ]} />)}
    <PanelBoundary name="inspector" className={panelOverlay === 'inspector' ? 'panel-overlay' : ''} visible={panelVisible('inspector')} scope={`${currentProject.current}:${workspaceMode}`} fallbackFocus={panelFallback('inspector')}>
    <Collapsible open={!inspectorCollapsed || panelOverlay === 'inspector'} onOpenChange={open => { if (!open && panelOverlay === 'inspector') setPanelOverlay(null); else setInspectorCollapsed(!open); }} className={`inspector-region ${inspectorCollapsed && panelOverlay !== 'inspector' ? 'panel-collapsed' : ''}`} render={<section aria-label={t('shell.inspectorTabs')} />}><WorkbenchPanelHeader collapseLabel={t('shell.collapseInspector')} collapseTestId="toggle-inspector"><WorkbenchInspectorTabs mode={workspaceMode} value={rightDockTab === 'agent' ? 'agent' : workspaceMode === 'canvas' && tab === 'versions' ? 'versions' : 'properties'} agentDisabled={false} labels={{ workspace: t('shell.rightWorkspace'), properties: t('shell.properties'), versions: t('redesign.shell.versions'), agent: t('redesign.shell.agent') }} onValueChange={value => { if (clipDraftRef.current?.hasPendingComposition()) return; markPanelIntent(); if (value === 'agent') { setRightDockTab('agent'); setAgentPage('chat'); } else { setRightDockTab('properties'); if (workspaceMode === 'canvas') setTab(value === 'versions' ? 'versions' : 'settings'); } }} />{format5 && workspaceMode === 'canvas' && chosenShot ? <span className="workbench-panel-detail" data-testid="board-inspector-header-shot">{format5HeaderShotNumber ?? '01'} {chosenShot.title}</span> : null}</WorkbenchPanelHeader><CollapsibleContent keepMounted className="inspector-region-content"><AgentDockPane id="right-dock-properties" labelledBy={workspaceMode === "canvas" && tab === "versions" ? "right-dock-versions-tab" : "right-dock-properties-tab"} visible={rightDockTab === 'properties'} fallbackFocus="[data-testid=right-dock-tab-agent]"><AgentDockPane id="properties-inspector-pane" visible={propertiesPage === 'inspector' || propertiesPage === 'subtitle' && workspaceMode === 'canvas'} fallbackFocus="[data-testid=timeline-format-back]">{subjectPanel ? <div className="inspector-container">{subjectPanel}</div> : workspaceMode === 'canvas' ? <div className="inspector-container">
    {format5 && format5BoardProjection ? <BoardInspector board={format5BoardProjection} activeFilmId={format5ActiveFilmId} mount={format5BoardMount}
      selectedNodeId={selectedId || null} versions={data.versions} shots={data.shots} nodes={data.nodes} busy={format5BoardBusy}
      activeTab={workspaceMode === 'canvas' && tab === 'versions' ? 'versions' : 'settings'}
      dialogueSubjects={format5DialogueSubjects}
      dialogueCueCount={selectedId ? format5DialogueCues.counts.get(selectedId) ?? 0 : 0}
      onDialogueApplied={() => { const project = currentProject.current; if (!project) return;
        void refresh(project); void format5RefreshHistory(); void format5LoadBoard(); }}
      rpc={(operation, input) => rpc(operation, input)}
      providers={providers} generationOptions={generationOptions[selectedId as string]} inputs={format5Inputs}
      onGenerationOptionsChange={(shotId, options) => updateGenerationOptions(shotId, options as GenerationOptionState)}
      onInputRoleChange={format5InputRoleChange}
      onInputDetach={format5InputDetach}
      onInputPrimary={format5InputPrimary}
      onSelectVersion={(nodeId, versionId) => { void format5BoardVersion(nodeId, versionId); }}
      onDelete={nodeId => { void format5BoardDeleteNode(nodeId); }}
      onOpenInEditing={nodeId => { void format5OpenShotInTimeline(nodeId); }}
      onRestore={(archivedId, name) => { void format5BoardRestore(archivedId, name); }}
      onSetBindingMode={format5SetBindingMode} onDetachBinding={format5DetachBinding}
      onRestoreBinding={format5RestoreBinding} onDeleteSubjectCard={format5DeleteSubjectCard} onUpdateNode={format5BoardUpdateNode}
      onUpdateShot={format5BoardUpdateShot} onGenerateShot={format5GenerateShot}
      jobs={jobs}
      previsInspector={previsPanel}
      onOpenGenerationSettings={() => openGlobalSettings('models')}
      onCancelJob={async job => {
        const live = dataRef.current!.jobs.find(item => item.id === job.id);
        if (!live || live.projectId !== currentProject.current || live.status !== job.status
          || JSON.stringify(live.snapshot) !== JSON.stringify(job.snapshot)) return;
        if (!await confirm(msg('tasks.center.stopWaitConfirmation'))) return;
        return run(`cancel:${job.id}`, 'job.cancel', {jobId: job.id}, undefined, {canExecute: () => true});
      }}
      onRetryJob={job => retryGeneration(job as never)}
      onOpenTaskCenter={jobId => openTasks(undefined, jobId)} /> :
    canvasEditingEnabled && canvasSelectedItems.length > 1 ? <aside className="inspector"><CanvasSelectionInspector items={canvasSelectedItems} />
      <CanvasOverview shots={data.shots} versions={data.versions} jobs={jobs as React.ComponentProps<typeof CanvasOverview>['jobs']} nodes={data.nodes} />
    </aside> : storyboardPanel ?? previsPanel ?? <Inspector protectEditing={(content,onDiscard) => <AgentEditingBoundary workspaceScope={editorSession.current||'unverified'} onDiscard={onDiscard} disabled={false} projectId={data.project?.id} targets={chosenShot ? [{kind:'shot',id:chosenShot.id,revision:chosenShot.revision ?? 0}] : chosenNode ? [{kind:'node',id:chosenNode.id,revision:chosenNode.revision ?? 0}] : []} canRelease={() => !shotDirtyRef.current && !shotTextRef.current?.getNativeCloseSnapshot().dirty && !shotTextRef.current?.getState().pending && !subjects.controller.getState().bindingDrafts[chosenShot?.id ?? ''] && !subjects.controller.getState().saving && !subjects.controller.getState().uncertain && !isBusy(`save:${chosenShot?.id || chosenNode?.id}`)}>{content}</AgentEditingBoundary>} onEditImage={openImageEdit} annotations={annotations} annotationAsset={librarySource as never} assetSections={sceneSummary(librarySource as AppAsset | null)} annotationBlocked={annotationBlocked}  onShowTasks={() => openTasks()} shotTextContext={{ ...shotTextContext(), getCurrent: shotTextContext } as never} onShotTextController={registerShotText} onShotTextAccepted={((({ response }: {response: {projectId: string}}) => { if (currentProject.current === response.projectId) void refresh(response.projectId); }) as never)} actionScopeKey={`${rightDockTab}:${propertiesPage}`} subjects={subjects as never} subjectBlocked={subjectBlocked} shotDialogue={format5 && chosenShot ? <ShotDialogue shot={chosenShot as never} subjectNames={format5DialogueSubjects} projectId={data.project?.id ?? null} cueCount={format5DialogueCues.counts.get(chosenShot.id) ?? 0} dialogueStatus={format5Inputs && format5Inputs.shotId === chosenShot.id ? format5Inputs.dialogue : null} disabled={!online || auth !== true || loading || format5SessionBusy} rpc={format5Rpc} onApplied={() => { const project = currentProject.current; if (!project) return; void refresh(project); void format5RefreshHistory(); }}></ShotDialogue> : null} key={`${data.project?.id}:${selectedId || 'empty'}:${inspectorEpoch}`} highlightedVersionId={highlightedVersionId} shot={chosenShot} node={chosenNode} project={data.project} assets={data.assets} versions={data.versions} jobs={jobs} providers={providers} videoDirectoryUnavailable={videoDirectoryUnavailable} onRetryVideoDirectory={() => { void refresh(); }} showEnvironmentSetup={!nativeWindow} configureGeneration={configureVideoGeneration ? () => openGlobalSettings('models') : undefined} generationFrame={data.timelineFrameTransaction === true ? data.timeline : null} generationOptions={generationOptions[selectedId as string]} onGenerationOptionsChange={updateGenerationOptions as never} tab={tab} setTab={setTab} busy={busy} onSave={saveShot as never} onNodeSave={saveNode as never} onGenerate={generate as never} regenerationJobId={regenerationJobId} onRegenerate={(shot, options, job, stillCurrent) => generate(shot, options, { job, stillCurrent })} onCancelJob={(job, stillCurrent) => { const live = dataRef.current!.jobs.find(item => item.id === job.id); if (!stillCurrent() || live?.projectId !== currentProject.current || live?.status !== job.status || JSON.stringify(live.snapshot) !== JSON.stringify(job.snapshot)) return; return run(`cancel:${job.id}`, 'job.cancel', { jobId: job.id }, undefined, { canExecute: stillCurrent }); }} onRetryJob={retryGeneration} onSelectVersion={selectVersion as never} onCompare={setComparisonId} onOpenJobs={() => openTasks()} onDirtyChange={setShotDirty} shots={sortedShots as never[]} nodes={data.nodes as never[]} edges={data.edges as never[]} referenceBusy={referenceBusy} referencePending={referencePending} onAttachReference={attachReference} onDetachReference={detachReference} onInspect={((id: string, nextTab: string) => inspect(id, nextTab, null, { reveal: true })) as never} timelineStatus={shotTimelineView(chosenShot?.id)} onViewInEditing={viewShotInEditing} onAddVersion={(assetId: string) => addTimelineAsset(assetId)} />}
    </div> : quickAssetId && sourceAsset ? <AgentEditingBoundary workspaceScope={editorSession.current||'unverified'} disabled={false} projectId={data.project?.id} targets={[{kind:'asset_range',id:sourceAsset.id,revision:0}]} canRelease={() => !sourceDirtyRef.current && !sourceRanges.controller.getState().saving} onDiscard={()=>{if(sourceRanges.controller.getState().scope===sourceRanges.state?.scope)sourceRanges.controller.discard();}}><SourceRangeInspector asset={sourceAsset} state={sourceRanges.state} controller={sourceRanges.controller as never} timeline={timeline} blocked={sourceRangeBlocked} onAdd={addSavedSourceRange} sections={sceneSummary(sourceAsset as AppAsset | null)}>{<FrameExtractionPanel controller={frameExtraction.controller as never} revealTask={agentRecovery?.kind === 'frame' ? agentRecovery : null} />}</SourceRangeInspector></AgentEditingBoundary> : editingGenerateShot && editingGenerateClip ? <GenerateInEditingPanel shot={editingGenerateShot as never}
      shotLabel={`${String(Math.max(0, sortedShots.findIndex(item => item.id === editingGenerateShot.id)) + 1).padStart(2, '0')}`}
      inputs={format5Inputs} subjectNames={format5DialogueSubjects}
      cueCount={format5DialogueCues.counts.get(editingGenerateShot.id) ?? 0} job={editingGenerateJob as never}
      jobs={jobs} versions={data.versions}
      busy={format5SessionBusy || format5BoardBusy}
      generateBlocked={Boolean(editingGenerateJob && ['queued','running','submitted','pending','submission_unknown'].includes(String(editingGenerateJob.status)))
        || data.versions.some(version => version.shotId === editingGenerateShot.id)}
      resizable={(editingGenerateClip as {sourceState?: string}).sourceState === 'placeholder'}
      onSavePrompt={prompt => format5BoardUpdateShot(editingGenerateShot.id, {prompt}, Number(editingGenerateShot.revision) || 1)}
      onResize={duration => format5ResizeGeneration(editingGenerateShot.id, duration)}
      providers={providers as never}
      generationOptions={(generationOptions[editingGenerateShot.id] ?? {}) as Record<string, unknown>}
      onGenerationOptionsChange={options => updateGenerationOptions(editingGenerateShot.id, options as GenerationOptionState)}
      onOpenGenerationSettings={() => openGlobalSettings('models')}
      onCancelJob={async job => {
        const live = dataRef.current!.jobs.find(item => item.id === job.id);
        if (!live || live.projectId !== currentProject.current || live.status !== job.status
          || JSON.stringify(live.snapshot) !== JSON.stringify(job.snapshot)) return;
        if (!await confirm(msg('tasks.center.stopWaitConfirmation'))) return;
        return run(`cancel:${job.id}`, 'job.cancel', {jobId: job.id}, undefined, {canExecute: () => true});
      }}
      onRetryJob={job => retryGeneration(job as never)}
      onOpenTaskCenter={jobId => openTasks(undefined, jobId)}
      onGenerate={() => format5GenerateShot(editingGenerateShot.id)}
      onRevealOnBoard={() => format5RevealGenerationShot(editingGenerateShot.id)}
      rpc={(operation, input) => rpc(operation, input)}
      onDialogueApplied={() => { const project = currentProject.current; if (!project) return;
        void refresh(project); void format5RefreshHistory(); void format5LoadBoard(); }} />: displayedClipInspector ? <AgentEditingBoundary workspaceScope={editorSession.current||'unverified'} disabled={false} projectId={displayedClipInspector.projectId} targets={[{kind:'timeline_clip',id:displayedClipInspector.clip.id,revision:displayedClipInspector.timeline.revision ?? 0}]} canRelease={() => !clipDraftRef.current?.hasUnsaved() && !clipDraftRef.current?.hasPendingComposition() && !clipDraftRef.current?.getState().candidate && !clipDraftRef.current?.getState().businessPending && !clipDirtyRef.current} onDiscard={()=>{const controller=clipDraftRef.current;if(!controller)return;const token=controller.capture();if(token.clipId===displayedClipInspector.clip.id)return controller.discard(token);}}><TimelineInspector key={displayedClipInspector.key} format5={format5 && !clipInspectorRetained} requestedOpenGroup={speedEnabled ? requestedInspectorGroup : null} speedSection={speedEnabled && !clipInspectorRetained && clipSupportsSpeed(displayedClipInspector.clip as never, displayedClipInspector.asset as never) ? <ClipSpeedSection clip={displayedClipInspector.clip as never} fps={displayedClipInspector.timeline.fps || 30} playhead={effectivePlayhead} disabled={Boolean(timelineBusy || format5SessionBusy || lockedTrackIds.has(displayedClipInspector.clip.trackId) || !online || auth !== true || loading)} processing={selectClipProcessingItem(speedProcessing.items, displayedClipInspector.clip.id)} processingBusy={Boolean(selectClipProcessingItem(speedProcessing.items, displayedClipInspector.clip.id) && speedProcessing.busyTaskIds.has(selectClipProcessingItem(speedProcessing.items, displayedClipInspector.clip.id)!.taskId))} processingPollState={speedProcessing.pollState} onCommitSpeed={setting => format5SetClipSpeed(displayedClipInspector.clip.id, setting)} onRetryProcessing={taskId => { void speedProcessing.retry(taskId); }} onRefreshProcessing={speedProcessing.refresh} /> : undefined} onToggleClipMute={clipInspectorRetained ? undefined : (clipId => { void format5ToggleClipMute(clipId, !(displayedClipInspector?.clip.muted === true)); })} onSeparateSound={clipInspectorRetained ? undefined : (clipId => { void format5SeparateClipSound(clipId); })} onSaveClipAudio={clipInspectorRetained ? undefined : (clipId => { void saveClipAudioAsset(clipId); })} sequence={format5 && displayedClipInspector ? format5InspectorSequence(timeline, data.shots, data.versions, displayedClipInspector.clip.id, {onRevealShot: () => { void format5RevealShot(displayedClipInspector.clip.id); }, onVersionChoice: choice => { void format5ChooseVersion(displayedClipInspector.clip.id, choice); }}) : null} crossfadeCandidates={clipInspectorRetained ? undefined : timelineCrossfadeCandidates(displayedClipInspector.timeline.clips, data.assets, displayedClipInspector.clip.id, new Set(trackLocksRef.current[currentProject.current || ''] || []))} onCrossfade={clipInspectorRetained ? undefined : crossfadeTimelineClips} onSetTransform={clipInspectorRetained ? undefined : setTimelineClipTransform} transformFrame={clipTransformFrame(displayedClipInspector.clip, playhead)} transitionContext={clipTransitionContext()} onSetTransition={clipInspectorRetained ? undefined : setTimelineClipTransition} loudnessContext={clipLoudnessContext as never} onLoudnessUnauthorized={() => setAuth(false)} onReturnToSource={!clipInspectorRetained && clipSource ? () => returnToSource(displayedClipInspector.clip.assetId) : undefined} sourceDescription={(clipSource?.version && displayedClipInspector.clip.versionId === clipSource.version.id ? `${clipSource.shot?.title} · V${clipSource.version.number}` : clipSource?.asset?.name) as string | undefined} replacementContext={format5 ? undefined : clipReplacementContext()} staleSource={staleClips.get(displayedClipInspector.clip.id) as never} onReplaceSource={format5 ? undefined : replaceTimelineClipSource as never} onOpenRequests={() => openTasks()} clip={displayedClipInspector.clip} timeline={displayedClipInspector.timeline} asset={displayedClipInspector.asset} draftContext={{ collaboration: displayedClipInspector.collaboration, scope: displayedClipInspector.scope, projectId: displayedClipInspector.projectId,   audioRoleEditable, volumeEnvelopeEditable: !clipInspectorRetained && volumeEnvelopeEditable && online && auth === true,  }} draftConnected={!clipInspectorRetained && online && auth === true && !loading && !nativeLeaseRevoked.current} onCompositionPendingChange={setClipCompositionPending} onDraftController={registerClipDraft} onReviewBlockedChange={setAgentClipDraftBlocked} onSave={((clipId: string, patch: Record<string, unknown>, revision: number, draftOptions: unknown) => mutateTimeline('timeline.clip.update', { clipId, patch }, revision, { returnAfterNavigation: true, canExecute: (draftOptions as {canExecute?: () => boolean} | undefined)?.canExecute })) as never} onRemove={async (clipId: string) => { const result = await mutateTimeline('timeline.clip.remove', { clipId }); if (result) setSelectedClipId(null); }} onRippleRemove={format5 ? undefined : async (clipId: string) => { const result = await mutateTimeline('timeline.clip.rippleRemove', { clipId }); if (result) setSelectedClipId(null); }} onSplit={splitTimelineClip} splitDisabled={format5 ? !format5SplitState?.canSplit : !splitState.canSplit || clipInspectorRetained} onShowAsset={() => { if (!clipInspectorRetained && displayedClipInspector.projectId && displayedClipInspector.clip.assetId) void revealImageAsset(displayedClipInspector.clip.assetId, displayedClipInspector.projectId); }} onDirtyChange={setClipDirty} busy={timelineBusy||lockedTrackIds.has(displayedClipInspector.clip.trackId)} onPreview={() => { setQuickAssetId(null); setPreviewKind('source'); }} /></AgentEditingBoundary> : <aside className="inspector" data-testid="editing-inspector-empty"><header className="inspector-heading"><Icon name="layers" /><span>{t('shell.clipProperties')}</span></header><div className="inspector-empty"><h3>{t('shell.selectTimelineClip')}</h3></div></aside>}</AgentDockPane><AgentDockPane id="properties-subtitle-pane" visible={propertiesPage === 'subtitle' && workspaceMode === 'editing'} fallbackFocus="[data-testid=right-dock-tab-properties]"><AgentEditingBoundary autoAcquire workspaceScope={editorSession.current||'unverified'} disabled={false} projectId={subtitles.state?.projectId} targets={subtitles.state?.cueId ? [{kind:'timeline_subtitle',id:subtitles.state.cueId,revision:subtitles.state.baseRevision ?? 0}] : subtitles.state?.projectId ? [{kind:'timeline',id:subtitles.state.projectId,revision:subtitles.state.baseRevision ?? 0}] : []} canRelease={() => !subtitlesRef.current?.controller.hasUnsaved() && !subtitlesRef.current?.controller.getState().uncertain} onDiscard={()=>subtitles.controller.discardDraft(subtitles.state?.scope)}><SubtitleInspector state={subtitles.state} controller={subtitles.controller} renderJob={previewJob as never} onBack={() => setPropertiesPage('inspector')} onOpenTasks={() => openTasks()} /></AgentEditingBoundary></AgentDockPane><AgentDockPane id="properties-format-pane" visible={data.projectFormatVersion !== 4 && propertiesPage === 'format'} fallbackFocus="[data-testid=right-dock-tab-properties]"><AgentEditingBoundary workspaceScope={editorSession.current||'unverified'} disabled={false} projectId={timelineFormat.state?.projectId} targets={timelineFormat.state?.projectId ? [{kind:'timeline',id:timelineFormat.state.projectId,revision:timelineFormat.state.base?.timelineRevision ?? 0}] : []} canRelease={() => !timelineFormatRef.current?.controller.hasUnsaved() && !timelineFormatRef.current?.controller.getState().uncertain} onDiscard={()=>timelineFormat.controller.discardDraft(timelineFormat.state?.scope)}><TimelineFormatPanel state={timelineFormat.state} controller={timelineFormat.controller} onBack={() => setPropertiesPage('inspector')} onOpenTasks={() => openTasks()} /></AgentEditingBoundary></AgentDockPane></AgentDockPane><AgentDockPane id="right-dock-agent" labelledBy="right-dock-agent-tab" visible={rightDockTab === 'agent'} fallbackFocus="[data-testid=right-dock-tab-properties]">{<AgentWorkspace isAdmissionAllowed={()=>!nativeLeaseRevoked.current && !projectEntryIdentityRef.current!.getState().identityBlocked} onReviewProjectRules={showProjectRules} workspaceScope={editorSession.current||'unverified'} onOpenSettings={openGlobalSettings} settingsOverlayOpen={webSettingsOpen} nativeSettingsScope={nativeSettingsScope} nativeCloseRegistry={nativeCloseRegistry.current} navigationRegistry={settingsNavigation.current} projectId={data.project?.id} projectName={data.project?.name} timelineFps={timeline?.fps} targetName={(kind,id) => { if(kind==='shot')return data.shots.find(item=>item.id===id)?.title; if(kind==='node')return data.nodes.find(item=>item.id===id)?.label; if(kind==='asset')return data.assets.find(item=>item.id===id)?.name; if(kind==='timeline_track')return timeline?.tracks.find(item=>item.id===id)?.name; if(kind==='timeline_subtitle')return timeline?.subtitles?.cues.find(item=>item.id===id)?.text; if(kind==='timeline_clip'){const clip=timeline?.clips.find(item=>item.id===id);return data.assets.find(item=>item.id===clip?.assetId)?.name;} return undefined; }} selectedShot={chosenShot ? { id: chosenShot.id, revision: chosenShot.revision, title: chosenShot.title, prompt: chosenShot.prompt || '' } : null} selectedTimelineClip={agentTimelineSelection} timelineEditBlockedReason={agentTimelineBlockedReason as never} timelineEditBlockedDescriptor={agentTimelineBlockedDescriptor as never} selectedTimelineGainClip={agentTimelineGainSelection} timelineGainBlockedReason={gainBlockedReason} timelineGainBlockedDescriptor={gainBlockedDescriptor} onApplied={(projectId: string) => { if (currentProject.current === projectId) void refresh(projectId); }} onTaskApplied={(projectId, snapshot, landed = []) => { if (currentProject.current === projectId) { const fresh = changeMarks.accept(snapshot, landed); const epoch = projectEpoch.current; void refresh(projectId).then(next => { if (next && currentProject.current === projectId && projectEpoch.current === epoch) changeMarks.show(fresh); }); } }} onTaskOpenRequests={selectedId => openAgentRequests(selectedId)} onTaskLocate={change => { void locateTaskChange(change); }} onMioFollowFocus={receiveMioFollowFocus} onMioFollowLocate={locateMioFollowTarget} mioFollowTargetExists={mioFollowTargetExists} taskReveal={taskReveal} shotNumber={id => { const index = sortedShots.findIndex(shot => shot.id === id); return index < 0 ? undefined : index + 1; }} onTaskReview={(projectId, entries) => { if (currentProject.current === projectId) reviewMarks.show(entries); }} onTaskReviewLocate={entry => { void locateReviewIssue(entry); }} reviewReveal={reviewReveal} page={agentPage} onPage={setAgentPage} onCollapse={() => setPanelOpen('inspector', false)} onDraftChange={onAgentDraftChange} />}</AgentDockPane></CollapsibleContent></Collapsible>
    {panelOverlay === 'inspector' && <div className="panel-overlay-tools"><Button variant="ghost" className="icon-button" data-testid="pin-inspector" aria-label={t('redesign.shell.pin')} title={t('redesign.shell.pin')} onClick={() => setPanelOpen('inspector', true)}><Icon name="lock" size={15} /></Button><Button variant="ghost" className="icon-button" aria-label={t('common.close')} onClick={() => setPanelOverlay(null)}><Icon name="close" size={15} /></Button></div>}
    {resizeHandle('inspector', 'inspectorWidth')}</PanelBoundary>
    {workspaceMode === 'editing' && data.project && !loading && <><PanelBoundary name="timeline" visible={timelineContainerVisible} scope={`${currentProject.current}:editing`} fallbackFocus={panelFallback('timeline')}>{resizeHandle('timeline', 'timelineHeight')}<Timeline onClipContextMenu={openClipContextMenu} onRegisterMenuRemoval={registerMenuRemoval} onMenuStateChange={refreshMenuState} lockedTrackIds={lockedTrackIds} onToggleTrackLock={id=>{const projectId=currentProject.current;if(!projectId||loading||!timeline?.tracks.some(track=>track.id===id))return;setTrackLocks(previous=>{const ids=new Set(previous[projectId]||[]);if(ids.has(id))ids.delete(id);else ids.add(id);return {...previous,[projectId]:[...ids]};});}} staleClips={staleClips} notice={sourceBanner} editUiProjection={format5EditProjection} dialogueCues={format5 ? format5DialogueCues.marks : null} conflictClipIds={toast?.conflictIds?.length ? new Set(toast.conflictIds) : null} onPreviewDropConflict={format5 ? previewFormat5DropConflict : undefined} clipSpeedViews={clipSpeedViews} renderClipThumbnail={speedRenderClipThumbnail} waveformWindowForClip={speedWaveformWindowForClip} projectClipWaveform={speedProjectClipWaveform}  key={data.project.id} viewState={view.editing as never} onViewStateChange={(patch: Record<string, unknown>, options?: unknown) => { if (data.project?.id === currentProject.current && viewRef.current!.activeMode === 'editing') updateView('editing', patch, options as {passive?: boolean}); }} timeline={timeline} historyState={format5HistoryState} onHistory={changeTimelineHistory} splitState={format5 ? format5SplitState! : splitState} getSplitStateAt={format5 ? getFormat5SplitStateAt : getSplitStateAt} onSplit={splitTimelineClip} assets={data.assets} selectedClipId={propertiesPage === 'subtitle' ? null : selectedClipId} selectedCueId={propertiesPage === 'subtitle' ? subtitles.state?.cueId : null} onSelectSubtitle={(cueId: string) => openSubtitle(cueId)} onAddSubtitle={(frame: number) => openSubtitle(null, frame)} subtitleBlocked={!subtitles.state?.connected} onSelectClip={selectClip} onAddTransition={addTimelineTransition} transitionAddBlocked={clipDirty || clipCompositionPending ? msg('clip.transition.saveFirst') : null} onAddAsset={addTimelineAsset as never} onAdmitClipDrag={clipId => currentProject.current ? holdAgentEditingTarget(currentProject.current, {kind:'timeline_clip',id:clipId,revision:0}) : true} onMoveClip={moveTimelineClip as never} removalBlocked={clipDirty || subtitleDirty || formatDirty || timelinePending || !online || loading || auth !== true} onRemove={async (clipId: string) => { const result = await mutateTimeline('timeline.clip.remove', { clipId }); if (result) setSelectedClipId(null); }} onRippleRemove={format5 ? undefined : async (clipId: string) => { const result = await mutateTimeline('timeline.clip.rippleRemove', { clipId }); if (result) setSelectedClipId(null); }} onTrackAdd={addTimelineTrack} onTrackUpdate={updateTimelineTrack} onSeed={format5 ? undefined : () => mutateTimeline('timeline.seed', {}, timeline?.revision)} onRender={renderTimeline} onPasteClipboard={format5 ? () => { void format5PasteTimelineClip(); } : undefined} clipboardPasteAvailable={format5ClipboardReady} onGenerateInTimeline={format5 ? format5PlaceGeneration : undefined} onSeek={seekTimelineSound} playhead={effectivePlayhead} playbackClock={playbackClock} presentationVisible={timelineContainerVisible} visible={panelVisible('timeline')} collapsed={timelineCollapsed} onCollapse={toggleTimelinePanel} busy={timelineBusy || format5SessionBusy} canSeed={format5 ? false : Boolean(sortedShots.length && selectedCount === sortedShots.length)} renderJob={latestRender} /></PanelBoundary>{(format5 || speedEnabled) && <EditUiNoticeBar notice={format5Notice} onUndo={() => { void format5UndoNotice(); }} onDismiss={() => setFormat5Notice(null)} />}{format5 && <CopyMoveConfirmDialog request={format5CopyRequest} onConfirm={() => { void format5ConfirmCopy(); }} onCancel={format5CancelCopy} />}{(format5 || speedEnabled) && clipContextMenu && (() => {
        const clip = timeline?.clips.find(item => item.id === clipContextMenu.clipId);
        if (!clip) return null;
        const asset = data.assets.find(item => item.id === clip.assetId);
        const track = timeline?.tracks.find(item => item.id === clip.trackId);
        const plan = clipContextMenuPlan({format5, clip: clip as never, asset: asset as never, track: track as never});
        const canSplit = Boolean(format5SplitState?.canSplit) && format5SplitState?.clipId === clip.id;
        const clipMain = (clip as {trackId?: string; sequenceSource?: {kind?: string}});
        const mainTrackId = (timeline as {mainTrack?: {trackId?: string}} | null)?.mainTrack?.trackId ?? null;
        const isMainTrackClip = format5 && mainTrackId !== null && clipMain.trackId === mainTrackId;
        const generateAround = isMainTrackClip && clipMain.sequenceSource?.kind === 'shot';
        const liveFrame = playbackClock.getSnapshot() ?? effectivePlayhead;
        const speedMenu = speedEnabled ? {
          showSpeedActions: clipSupportsSpeed(clip as never, asset as never),
          reversed: settingFromClip(clip as never).direction === 'reverse',
          canFreeze: canFreezeClipAtPlayhead(clip as never, asset as never, track?.kind, liveFrame),
          onOpenSpeed: (id: string) => openClipSpeedInInspector(id),
          onToggleReverse: (id: string) => { void format5ToggleClipReverse(id); },
          onFreeze: (id: string) => { void format5FreezeTimelineClip(id); },
        } : null;
        return <TimelineClipContextMenu anchor={clipContextMenu} plan={plan} canSplit={canSplit}
          busy={format5SessionBusy} speedMenu={speedMenu} onSplit={() => { void splitTimelineClip(); }}
          {...(isMainTrackClip ? {onCopyAsNewShot: id => { void format5CopyClipAsNewShot(id); }} : {})}
          {...(generateAround ? {
            onGenerateBefore: () => { void format5GenerateAroundClip(clip.id, 'before'); },
            onGenerateAfter: () => { void format5GenerateAroundClip(clip.id, 'after'); },
          } : {})}
          onToggleMute={id => { void format5ToggleClipMute(id, clip.muted !== true); }}
          onSeparate={id => { void format5SeparateClipSound(id); }}
          onSaveAudio={id => { void saveClipAudioAsset(id); }}
          onClose={() => setClipContextMenu(null)} />;
      })()}<ClipAudioTaskToast target={clipAudioToast}
        read={(projectId, exportId) => rpc('clip.audio.export.get', {projectId, exportId})}
        cancel={(projectId, exportId) => rpc('export.cancel', {projectId, exportId})}
        retry={target => { void retryClipAudioAsset(target); }}
        viewAsset={assetId => { const projectId = currentProject.current; if (projectId) void revealImageAsset(assetId, projectId); }}
        onDone={(target) => { if (currentProject.current === target.projectId) void refresh(target.projectId); }}
        onClose={() => setClipAudioToast(null)} />{timelineCollapsed && geometry.narrow && <PanelRecall name="timeline" label={t('shell.timeline')} icon="layers" onClick={() => setPanelOpen('timeline', true)} />}</>}
    </div>
    {format5 && format5Unresolved && format5Unresolved.projectId === data.project?.id && <EditUiUnknownBar view={format5Unresolved}
      onRetry={() => { void format5RetryUnconfirmed(); }} onAbandon={format5AbandonUnconfirmed} />}    <nav className="mobile-nav" aria-label={t('shell.mobileNavigation')}>{[['assets', 'folder', t('assets.assets')], ['canvas', workspaceMode === 'canvas' ? 'grid' : 'play', workspaceMode === 'canvas' ? t('shell.canvas') : t('shell.preview')], ['inspector', rightDockTab === 'agent' ? 'sparkle' : 'settings', rightDockTab === 'agent' ? t('redesign.shell.agent') : t('shell.properties')], ...(workspaceMode === 'editing' ? [['timeline', 'layers', t('shell.timeline')]] : [])].map(([id, icon, label]) => <Button variant="ghost" className={mobilePanel === id ? 'active' : ''} key={id} data-testid={`mobile-panel-${id}`} aria-pressed={mobilePanel === id} onClick={() => mobileNavigate(id)}><Icon name={icon} size={17} />{label}</Button>)}</nav>

    <Dialog open={showImage} onOpenChange={open => { if (!open) { markPanelIntent(); setShowImage(false); } }}><WorkbenchDialogContent title={t('shell.images')} size="large" keepMounted hidden={!showImage} inert={!showImage} data-testid="image-generation-dialog"><AgentDockPane id="right-dock-image" labelledBy="right-dock-image-tab" visible={showImage} fallbackFocus="[data-testid=right-dock-tab-properties]">{<ImageGeneration mockAvailable={mockGenerationAvailable} revealTask={agentRecovery?.kind === 'image' ? agentRecovery : null} editIntent={imageEditIntent as never} isEditIntentCurrent={isImageEditIntentCurrent} onOpenSettings={openGlobalSettings} settingsOverlayOpen={webSettingsOpen} nativeSettingsScope={nativeSettingsScope} nativeCloseRegistry={nativeCloseRegistry.current} navigationRegistry={settingsNavigation.current} key={data.project?.id || 'no-project'} projectId={data.project?.id} projectName={data.project?.name} projectAssets={data.assets as never[]} onDirtyChange={onImageDraftChange as unknown as () => void} onGenerated={((projectId: string) => { if (currentProject.current === projectId) void refresh(projectId); }) as never} onRevealAsset={revealImageAsset} />}</AgentDockPane></WorkbenchDialogContent></Dialog>
    <Dialog open={showDelivery} onOpenChange={open => { if (!open) { markPanelIntent(); setShowDelivery(false); exportPreviewPause.current?.(); } }}><WorkbenchDialogContent title={t('redesign.shell.export')} size="large" keepMounted hidden={!showDelivery} inert={!showDelivery} data-testid="timeline-export-dialog"><AgentDockPane id="right-dock-delivery" labelledBy="right-dock-delivery-tab" visible={showDelivery} fallbackFocus="[data-testid=right-dock-tab-properties]"><DeliveryWorkspace page={showExports ? 'history' : 'compose'} onPage={page => { markPanelIntent(); setShowExports(page === 'history'); }}><AgentDockPane id="delivery-compose-pane" labelledBy="delivery-compose-tab" visible={!showExports} fallbackFocus="[data-testid=delivery-page-history]"><TimelineExportPreflight aspectFrameRatio={frame?.ratio} contentChoice={timeline?.clips?.length ? { value: exportContent, onChange: setExportContent, storyboardDisabledReason: !data.shots.length || selectedCount !== data.shots.length ? t('shell.generateAllShots') : null, storyboardBusy: Boolean(busy.export), onStoryboardExport: () => { void createExport(); } } : null} fileRecoveryEnabled={true} projectId={data.project?.id} activity={exportDetails.activity} output={exportDetails.output} cancelBusy={Boolean(busy['cancel-export'])} onCancel={() => { if (!exportDetails.current() || !formalExportRecord || !['queued','running'].includes(formalExportRecord.status)) return; const id=formalExportRecord.id, snapshot=JSON.stringify(formalExportRecord.snapshot), request=formalExportRecord.requestId; const allowed=()=>exportDetails.current()&&dataRef.current!.exports.some(item=>item.id===id&&item.projectId===currentProject.current&&item.requestId===request&&JSON.stringify(item.snapshot)===snapshot&&['queued','running'].includes(item.status)); return run('cancel-export','export.cancel',{projectId:currentProject.current,exportId:id},undefined,{canExecute:allowed}); }} onClose={() => {markPanelIntent();setShowDelivery(false);exportPreviewPause.current?.();}} onHistory={openExportHistory} onReexport={formalExportRecord ? () => reviewNewTimelineExport(formalExportRecord.id, false) : undefined} onLocateClip={(clipId:string)=>{if(!exportDetails.current()||!dataRef.current!.timeline?.clips.some(item=>item.id===clipId))return;setSelectedClipId(clipId);setQuickAssetId(null);setShowDelivery(false);setPanelOpen('inspector',true,'editing');}} preview={<ExportPreview
      result={exportPreviewResult(exportPreviewAttempt as never, data.exports as never, { scope: exportCheckView.scope, contextKey: sampleExportContextKey(), connected: Boolean(exportCheckView.connected), isRenderRecord: isTimelineRenderRecord, heldExportIds: undefined as never }) as never}
      visible={!comparisonId && workbenchReady && showDelivery && !showExports}
      canSelect={exportRangeContext().enabled && !localDelivery.state.busy && !pendingTimelineExport}
      canGenerate={Boolean(canCheckExport && exportRangeContext().enabled && !busy['timeline:render:export'] && !localDelivery.state.busy && !pendingTimelineExport && !dirtyRef.current && !formatDirty && !['checking', 'unknown'].includes(sampleExportPreflight.state?.phase as string) && (sampleRangeDraft?.scope !== exportCheckView.scope || isExportPreviewRange(sampleExportView.exportRange as never, timeline?.durationFrames as number)))}
      rangeDraft={(sampleRangeDraft?.scope === exportCheckView.scope ? sampleRangeDraft : null) as never} onRangeChange={chooseSampleExportRange as never}
      preflightState={sampleExportPreflight.state as never}
      onGenerate={generateSampleExport}
      onRegisterMediaPause={registerExportPreviewPause} onBeforePlay={beforeExportPreviewPlay}
    />} recoveryRequired={Boolean(localDelivery.state.candidate || localDelivery.state.baselineConflict || localDelivery.state.autosavePaused || localDelivery.state.draftFailure || localDelivery.state.draftError || localDelivery.state.intentUncertain || localDelivery.state.intentFailure || localDelivery.state.intentError || localDelivery.state.phase === 'error' || localDelivery.state.retainedPreparation && localDelivery.state.intent?.intentId !== localDelivery.state.retainedPreparation.intentId || localDelivery.state.intent && localDelivery.state.intent.outcome.status !== 'accepted')} loudness={<><TimelineDialogueLoudness loudness={dialogueLoudness} /><TimelineMixLoudness loudness={timelineMixLoudness} onRevokeApply={() => timelineLoudnessApply.controller!.revoke()} apply={<TimelineLoudnessApply apply={timelineLoudnessApply} observation={timelineMixLoudness.state} onOpenTasks={() => openTasks()} />} /></>} recovery={<DeliveryDraftRecovery state={localDelivery.state} controller={localDelivery.controller} disabled={!online || auth !== true || loading} onReexport={() => { void checkTimelineExport(exportCheckView); }} />} state={exportPreflight.state as never} timeline={timeline} deliveryName={deliveryName.value} deliveryNameError={deliveryName.error} deliveryNameDisabled={!deliveryNameContext().enabled} onDeliveryNameChange={(value: string) => { if (deliveryName.controller!.choose(value, deliveryName.scope, deliveryName.version)) exportPreflight.controller!.setContext(exportCheckContext()); }} rangeDraft={exportRange.draft} exportRange={exportRange.value} rangeError={exportRange.error} rangeDisabled={!exportRangeContext().enabled} onRangeChange={((draft: ExportRangeDraft) => { if (exportRange.controller!.chooseRange(draft, exportRange.scope, exportRange.version)) exportPreflight.controller!.setContext(exportCheckContext()); }) as never} exportSettings={exportSettings.value as never} settingsDisabled={!exportSettingsContext().enabled} onSettingsChange={(value: unknown) => { if (exportSettings.controller!.choose(value, exportSettings.scope, exportSettings.version)) exportPreflight.controller!.setContext(exportCheckContext()); }} projectName={data.project?.name} canCheck={canCheckExport} exportBusy={Boolean(busy['timeline:render:export']) || localDelivery.state.busy} pendingExport={pendingTimelineExport} dirty={inspectorDirty || formatDirty} onCheck={() => checkTimelineExport(exportCheckView)} onExport={(binding: unknown) => renderTimeline('export', binding)} onUncheckedExport={renderUncheckedTimeline} pendingExportCheck={pendingExportCheck} onContinuePending={() => { void continuePendingExport(); }} onDiscardPending={() => { void discardPendingExport(); }} onRetryPending={() => { const intent = localDelivery.state.intent; if (intent) void runPendingExportCheck(intent.intentId, true); }} reviewVersion={deliveryReviewVersion} downloadEnabled={true} renderRecord={formalExportRecord as never} onTasks={() => openTasks()} /></AgentDockPane><AgentDockPane id="delivery-history-pane" labelledBy="delivery-history-tab" visible={showExports} fallbackFocus="[data-testid=delivery-page-compose]"><ExportHistoryList outputAssets={data.assets} onClose={() => {markPanelIntent();setShowDelivery(false);exportPreviewPause.current?.();}} fileRecoveryEnabled={true} onReexport={exportId => reviewNewTimelineExport(exportId, true)} reexportDisabled={!timeline?.clips.length || pendingTimelineExport || Boolean(busy['timeline:render:export']) || localDelivery.state.busy} projectId={data.project?.id} samplePeak={exportSamplePeak as never} loudness={exportLoudness as never} orderedExports={orderedExports} projectName={data.project?.name} timelineRevision={timeline?.revision} /></AgentDockPane></DeliveryWorkspace></AgentDockPane></WorkbenchDialogContent></Dialog>
    <Dialog open={showTasks} onOpenChange={open => { if (!open) { markPanelIntent(); setShowTasks(false); } }}><WorkbenchDialogContent title={t('shell.tasks')} size="large" keepMounted hidden={!showTasks} inert={!showTasks} data-testid="task-center-dialog"><AgentDockPane id="right-dock-tasks" labelledBy="right-dock-tasks-tab" visible={showTasks} fallbackFocus="[data-testid=right-dock-tab-properties]"><TaskCenter processing={taskCenterProcessing} scenes={sceneTaskCenterEntries(sceneTasks, { ...sceneTaskContext, busy: scenes.state.phase !== 'idle' })} dispositions={taskDispositions} selectedTaskId={selectedTaskId} taskViewScope={taskViewScope} fcpExports={fcpExportTaskCenterEntries(projectFcpTasks, fcpTaskHandlers)} onOpenExportHistory={openExportHistory} captureView={captureTaskView} activeCount={activeCount + activeRenderCount + activeClipAudioCount + activeFcpExportCount + sceneTasks.filter(sceneTaskActive).length} pending={pending as never} busy={busy} jobs={jobs} data={data as never} reconcileIds={reconcileIds as never} setReconcileIds={setReconcileIds as never} run={run as never} retryGeneration={retryGeneration as never} mockGenerationAvailable={mockGenerationAvailable} onInspectJob={inspectTaskJob as never} context={context} confirm={confirm as never} isCurrent={isCurrent as never} tasks={taskState as never} onRecover={recoverTask as never} onReload={(() => tasksRef.current!.load(currentProject.current as string)) as never} onAdopt={adoptLegacyTask as never} /></AgentDockPane></WorkbenchDialogContent></Dialog>
    {showProjectChooser && <Modal title={t('projects.openWorkspace')} onClose={() => setShowProjectChooser(false)}><div className="project-chooser-list">{projects.map(project => <Button variant="ghost" key={project.id} onClick={async () => { if (await selectProject(project.id)) setShowProjectChooser(false); }}><Icon name="folder" size={16} />{project.name}</Button>)}</div></Modal>}
    {toast && <div className={`workbench-toast ${toast.type}`} data-testid="global-toast" data-text-selectable role={toast.type === 'error' ? 'alert' : 'status'}><Icon name={toast.type === 'success' ? 'check' : 'info'} size={17} /><span>{renderImportFeedback(locale, toast.message)}</span>{toast.action && <Button type="button" variant="ghost" size="sm" className="workbench-toast-action" data-testid="global-toast-action" onClick={() => { toast.action?.onClick(); }}>{renderImportFeedback(locale, toast.action.label)}</Button>}<Button variant="ghost" className="icon-button small" aria-label={t('shell.dismissNotice')} onClick={() => setToast(null)}><Icon name="close" size={15} /></Button></div>}
    {!nativeWindow && showCreate && <CreateProject newProjectFormatVersion={projectEntryIdentityRef.current!.getState().snapshot?.newProjectFormatVersion} onClose={() => { navigationEpoch.current++; setShowCreate(false); }} onCreate={createProject} busy={busy['project-create'] || busy['project-create-flow']} />}
    {previewAsset && <Modal title={previewAsset.name} subtitle={`${previewAsset.mimeType} · ${formatNumber(previewAsset.sizeBytes / 1024 / 1024, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MB`} onClose={() => setPreviewAsset(null)} wide><div className="asset-preview-large"><Media asset={previewAsset} controls /></div><div className="modal-footer"><Button variant="ghost" className="button primary" onClick={() => { addNode(assetKind(previewAsset), previewAsset); setPreviewAsset(null); }}><Icon name="plus" size={16} />{t('assets.addCanvas')}</Button></div></Modal>}
    {realConfirm && <Dialog open onOpenChange={open => { if (!open) closeGenerationReview(); }}><WorkbenchDialogContent size="confirm" className="generation-confirm-dialog" data-testid="generation-confirm-dialog" showCloseButton={false} title={<>{t('shell.generationConfirmTitle')} <WorkbenchTooltip content={t('shell.generationCosts')}><Button type="button" variant="ghost" size="icon-sm" className="pf-info" aria-label={t('shell.details')}><Icon name="info" size={14} /></Button></WorkbenchTooltip></>} footer={<><WorkbenchButton type="button" data-testid="cancel-live-generation" onClick={closeGenerationReview}>{t('common.cancel')}</WorkbenchButton><WorkbenchButton type="button" variant="primary" data-testid="confirm-live-generation" onClick={() => { void confirmGeneration(realConfirm); }}>{t('shell.generationConfirmSend')}</WorkbenchButton></>}><div className="confirmation-summary" data-text-selectable><strong>{realConfirm.connectionName || providerDisplayName(findGenerationProvider(providers, realConfirm.providerId, realConfirm.connectionId) || { id: realConfirm.providerId }, t)}</strong>{realConfirm.connectionId && <p data-testid="generation-connection-review">{realConfirm.connectionEndpoint && <>{realConfirm.connectionEndpoint}<br /></>}{t('video.providers.resolution')}: {String(realConfirm.shot.parameters?.resolution || '—')}{typeof realConfirm.shot.parameters?.generateAudio === 'boolean' ? ` · ${t('video.providers.generateAudio')}: ${t(realConfirm.shot.parameters.generateAudio ? 'video.providers.audioEnabled' : 'video.providers.audioDisabled')}` : ''}{typeof realConfirm.shot.parameters?.promptExtend === 'boolean' && <><br />{t('video.wan.promptExtend')}: {t(realConfirm.shot.parameters.promptExtend ? 'video.providers.audioEnabled' : 'video.providers.audioDisabled')}</>}{typeof realConfirm.shot.parameters?.watermark === 'boolean' && <><br />{t('video.wan.watermark')}: {t(realConfirm.shot.parameters.watermark ? 'video.providers.audioEnabled' : 'video.providers.audioDisabled')}</>}{realConfirm.shot.parameters?.seed !== undefined && <><br />{t('inspector.seed')}: {String(realConfirm.shot.parameters.seed)}</>}</p>}{realConfirm.retryJobId && <p>{t('shell.generationRetryScope')}</p>}{realConfirm.replacementJobId && <p>{t('tasks.center.regenerateVideoReview')}</p>}<span>{realConfirm.shot.videoInput || realConfirm.shot.parameters?.durationSeconds !== undefined || realConfirm.shot.parameters?.aspectRatio !== undefined ? t('video.wan.reviewParameters', { model: realConfirm.model as string, mode: renderMessage(inputModeDescriptor(realConfirm.inputMode as string)), duration: realConfirm.shot.parameters?.durationSeconds === -1 ? t('video.wan.smartDuration') : t('shell.durationSeconds', { seconds: Number(realConfirm.shot.parameters?.durationSeconds ?? realConfirm.shot.duration) }), ratio: realConfirm.shot.parameters?.aspectRatio === 'adaptive' ? t('video.wan.adaptive') : (realConfirm.shot.parameters?.aspectRatio ?? realConfirm.shot.aspectRatio) as string }) : t('shell.generationReviewParameters', { model: realConfirm.model as string, mode: renderMessage(inputModeDescriptor(realConfirm.inputMode as string)), seconds: realConfirm.shot.duration as number, ratio: realConfirm.shot.aspectRatio as string })}</span><p>{t('shell.generationDataScope', { count: generationReferences(realConfirm.shot, { frozen: Boolean(realConfirm.retryJobId), subjectReference: realConfirm.subjectReference }).references.length })}</p>{(realConfirm.subjectReference || realConfirm.shot.subjectReference) ? <><SubjectVideoSummary reference={realConfirm.subjectReference || realConfirm.shot.subjectReference} assets={realConfirm.referenceAssets} latestSubject={((subjects as never as {state?: {subjects: Record<string, unknown>}} | null)?.state?.subjects[((realConfirm.subjectReference || realConfirm.shot.subjectReference) as AppSubjectReference).subjectVersion.subjectId as string]) as never} /><p className="subject-warning" data-testid="paid-subject-face-warning">{renderMessage(realConfirm.providerId === 'ark' ? ARK_SUBJECT_WARNING_MESSAGE : MOCK_SUBJECT_WARNING_MESSAGE)}</p><p className="muted">{t('shell.generationSubjectScope')}</p></> : realConfirm.shot.videoInput ? <div data-testid="wan-video-review"><p>{realConfirm.shot.videoInput.prompt ?? realConfirm.shot.prompt}</p><ol>{realConfirm.shot.videoInput.images.map((image, index) => <li key={image.assetId}>{realConfirm.referenceAssets?.find(asset => asset.id === image.assetId) && projectMedia.canRead(realConfirm.referenceAssets.find(asset => asset.id === image.assetId)) && <img className="video-frame-thumbnail" src={assetUrl(realConfirm.referenceAssets.find(asset => asset.id === image.assetId)!)} alt={realConfirm.referenceAssets.find(asset => asset.id === image.assetId)!.name} style={{ width: 64, height: 64, objectFit: 'contain' }} />}<span>{t(realConfirm.providerId === 'ark' ? 'video.seedance.imageNumber' : 'video.wan.imageNumber', { number: index + 1, name: realConfirm.referenceAssets?.find(asset => asset.id === image.assetId)?.name || image.assetId })} · {t(image.role === 'first_frame' ? 'video.wan.firstFrame' : image.role === 'last_frame' ? 'generation.inputs.lastFrameRole' : 'video.wan.referenceImages')}</span></li>)}</ol>{realConfirm.providerId === 'ark' && realConfirm.shot.videoInput.mode === 'reference_images' && realConfirm.shot.videoInput.images.length > 0 && <p className="subject-warning" data-testid="paid-reference-face-warning">{t('video.seedance.faceWarning')}</p>}{realConfirm.shot.videoInput.audios?.length ? <ol data-testid="paid-reference-audios">{realConfirm.shot.videoInput.audios.map((audio, index) => { const asset = realConfirm.referenceAssets?.find(item => item.id === audio.assetId); return <li key={audio.assetId}>{t('video.seedance.audioNumber', { number: index + 1, name: asset?.name || audio.assetId, seconds: formatNumber(Number(asset?.duration) || 0, { maximumFractionDigits: 1 }) })}</li>; })}</ol> : null}</div> : <VideoFrameSummary shot={realConfirm.shot} assets={realConfirm.referenceAssets} frozen={Boolean(realConfirm.retryJobId)} />}</div></WorkbenchDialogContent></Dialog>}
    </WorkspaceVisibilityProvider>
    {comparisonId && <VersionComparison key={`${data.project?.id}:${projectEpoch.current}:${comparisonId}`} context={comparisonContext()} getContext={comparisonContext}
      onClose={() => setComparisonId(null)} onUse={useComparedVersion} onAdd={binding => { if (!timelineBusy && comparisonCurrent(binding, comparisonContext()) && !isBusy(`version:${binding.shotId}`)) addTimelineAsset(binding.assetId); }} busy={Boolean(busy[`version:${comparisonId}`])}
      onRegisterMediaPause={registerComparisonPreviewPause} onBeforePlay={() => { audioPreview.controller!.revoke(); nativePreviewPause.current?.(); exportPreviewPause.current?.(); }} />}
    {sceneTarget && sceneAsset && <SceneDetectionDialog key={`${sceneTarget.projectId}:${sceneTarget.assetId}`} asset={sceneAsset as never} state={scenes.state} controller={scenes.controller} autoStart={sceneTarget.autoStart} initialChoice={sceneTarget.choice ?? null}
      timelineClips={timeline?.clips?.filter(clip => clip.assetId === sceneAsset.id).length ?? 0} onSplit={splitTimelineAtScenes} onClose={() => setSceneTarget(null)}
      splitBlocked={timelineBusy ? msg('shell.timelinePending') : touchesLockedTrack('timeline.clip.splitAtScenes', { assetId: sceneAsset.id }, timeline, new Set(trackLocksRef.current[currentProject.current || ''] || [])) ? msg('edit.track.lockedHint') : null} />}
    <MioFollowLayer focus={mioFollowFocus}
      mode={workspaceMode} enabled={uiPreferences.mioFollow} reduceMotion={uiPreferences.reduceMotion} onReveal={revealMioFollowTarget}
      onLocate={locateMioFollowTarget} resolveLocation={resolveMioFollowLocation} />
    <TargetMarkLayer marks={changeMarks.marks} label={t('agent.mark.label')} ariaLabel={t('agent.mark.open')} onActivate={revealTaskChange} />
    <TargetMarkLayer marks={reviewMarks.marks} label={t('agent.review.mark')} icon="search" describe={owner => { const category = reviewMarks.category(owner); return category ? t('agent.review.markTitle', { category: t(`agent.review.category.${category}`) }) : undefined; }} onActivate={revealReviewIssueCard} />
    {data.project && <ProjectRulesController admission={rulesAdmission ?? undefined} interactionBlocked={!rulesAdmission?.isCurrent()} open={rulesOpen} projectId={data.project.id} projectFile={projectRegistration?.projectId === data.project.id ? projectRegistration.projectFile : undefined} onClose={() => {if (rulesAdmission?.isCurrent()) setRulesOpen(false);}} />}
    {format5 && format5DeleteReview && <Format5DeleteDialog count={format5DeleteReview.count} busy={format5BoardBusy}
      onCancel={() => setFormat5DeleteReview(null)} onConfirm={() => { void format5BoardConfirmDelete(); }} />}
    {historyLayer}
    {previsEditor}
    <FcpExportDialog
      open={fcpOpen}
      phase={fcpPhase}
      preview={fcpPreview}
      previewLoading={fcpPreviewLoading}
      previewError={fcpPreviewError}
      name={fcpName}
      copyMedia={fcpCopyMedia}
      displayPath={fcpDisplayPath}
      starting={fcpStarting}
      cancelling={fcpCancelling}
      task={fcpActiveTask}
      finalCutInstalled={fcpFinalCutInstalled}
      onOpenChange={open => { if (!open) closeFcpExport(); }}
      onNameChange={setFcpName}
      onCopyMediaChange={handleFcpCopyMediaChange}
      onChooseDestination={() => { void handleFcpChooseDestination(false); }}
      onStart={handleFcpStart}
      onCancelExport={() => { if (fcpActiveTask) void handleFcpCancelTask(fcpActiveTask); }}
      onReveal={() => { if (fcpActiveTask) handleFcpRevealTask(fcpActiveTask); }}
      onOpenInFinalCut={() => { if (fcpActiveTask) handleFcpOpenInFinalCutTask(fcpActiveTask); }}
      onRetry={() => { if (fcpActiveTask) handleFcpRetryTask(fcpActiveTask); }}
      onChangeLocation={() => { void handleFcpChooseDestination(true); }}
    />
    <FcpExportToast
      task={fcpDoneToast && fcpDoneToast.projectId === data.project?.id ? fcpDoneToast : null}
      onReveal={task => { handleFcpRevealTask(task); setFcpDoneToast(null); }}
      onDismiss={() => setFcpDoneToast(null)}
    />
    <ProjectMediaDialogs media={projectMedia} projectName={data.project?.name ?? ''} />
  </main></ProjectMediaProvider>;
}
