import type {DatabaseSync} from 'node:sqlite';
import {CANVAS_EDIT_LIMITS, canvasEditingResponses} from '../../../contracts/src/canvas-editing.ts';
import {isMioCanvasOperation} from '../../../contracts/src/mio-canvas.ts';
import {readMioCanvasUndo} from '../canvas-mio-editing.ts';
import {CANVAS_ARCHIVE_ORDER_FIELD, decodeCanvasPatch, isCanvasGuardEvidence, isCanvasOrderAnchor} from '../canvas-patch.ts';
import {schemas} from '../../../contracts/src/index.ts';
import {assetMediaRecordSchema} from '../../../contracts/src/asset-media.ts';
import {mediaReferenceSchema} from '../../../contracts/src/media-reference.ts';
import {isLocalMutationResponse} from '../../../contracts/src/local-mutations.ts';
import {isSubjectReference} from '../../../contracts/src/subject-generation.ts';
import {subjectVersionResponseSchema, isSubjectMutationResponse} from '../../../contracts/src/subjects.ts';
import {isAssetAnnotationResponse} from '../../../contracts/src/asset-annotations.ts';
import {isAssetDispositionResponse} from '../../../contracts/src/asset-disposition.ts';
import {isSourceRangeResponse} from '../../../contracts/src/source-range.ts';
import {isTimelineRecordFor,isTimelineRenderRecordFor,timelineRecordFormatOf} from '../timeline-record-format.ts';
import type {TimelineRecord} from '../timeline-inputs.ts';
import {isClipLayoutRect} from '../../../contracts/src/timeline-clip-layout.ts';
import {timelineFrameSetSchema} from '../../../contracts/src/timeline-format.ts';
import {timelineRenderDeliveryFields} from '../../../contracts/src/timeline-delivery.ts';
import {isReferenceShotRecord, isReferenceEdgeRecord} from '../../../contracts/src/reference-acknowledgement.ts';
import {isPrevisNodeRecord} from '../../../contracts/src/previs.ts';
import {imageSnapshotSchema, imageReceiptSchema, imageVersionResponseSchema, isImageMutationResponse} from '../../../contracts/src/images.ts';
import {imageReviewIntentSchema} from '../../../contracts/src/image-reviews.ts';
import {frameSnapshotSchema, frameReceiptSchema, isFrameMutationResponse} from '../../../contracts/src/frame-extraction.ts';
import {sceneSnapshotSchema, sceneShotsSnapshotSchema, sceneShotsReceiptSchema, sceneShotsOutcomeSchema, isSceneMutationResponse} from '../../../contracts/src/scene-tasks.ts';
import {subjectVariantSnapshotSchema, isSubjectVariantMutationResponse} from '../../../contracts/src/subject-variants.ts';
import {wanVideoInputSchema} from '../../../contracts/src/wan-video.ts';
import {agentTaskChangeSchema} from '../../../contracts/src/agent-tasks-v2.ts';
import {MIO_PROJECT_FILE_IMPORT_OPERATION} from '../../../contracts/src/mio-project-import.ts';
import {FORMAT5_LIMITS, format5DialogueSchema, format5EdgeSchema, format5SequenceRootSchema, format5SubjectBindingSchema,
  format5SubjectCardSchema, format5SyncBaselineSchema, getFormat5ClipIssue, getFormat5CueIssue, getFormat5TimelineHeaderIssue,
  getFormat5TrackIssue, type Format5TimelineHeader} from '../../../contracts/src/project-format5.ts';
import {sequenceEditHistoryEntrySchema, sequenceEditReceiptSchema} from '../../../contracts/src/sequence-edit.ts';
import {processingInputWithClipSchema} from '../../../contracts/src/timeline-processing-storage.ts';
import {CROSS_FILE_RELATIONS, FORMAT4_CROSS_FILE_RELATIONS, FORMAT6_CROSS_FILE_RELATIONS} from '../project-file/cross-file/relations.ts';
import {FORMAT4_HISTORY_SCHEMA_VERSION, FORMAT4_PROJECT_SCHEMA_VERSION, FORMAT5_HISTORY_SCHEMA_VERSION,
  FORMAT6_HISTORY_SCHEMA_VERSION} from '../project-file/schema/databases.ts';
import {CANVAS_HISTORY_TABLES} from '../project-file/schema/tables.ts';
import type {ProjectStore} from '../project-file/store.ts';
import {assertProjectStore} from '../store-runtime.ts';
import {INSPECTION_ROW_LIMITS} from '../inspection-query.ts';
import {projectRetainedTimelineReceipt,readWrappedTimelineReceipt,TIMELINE_RECEIPT_WRAPPER_OPERATIONS} from '../timeline-retained-receipts.ts';
import {walkTimelineFormatHistory} from '../timeline-format.ts';
import {restoreTimelineEditableSnapshot} from '../timeline-recovery.ts';
import {usesTimelineFrameTransaction} from '../store-capabilities.ts';
import {decodeProjectDocument} from '../project-versions/codec.ts';
import {clipDraftSlotSchema, LOCAL_DRAFT_LIMITS} from '../../../contracts/src/local-drafts.ts';

export type MioProjectImportDependencyResult = {readonly status: 'clear'}
  | {readonly status: 'referenced'; readonly source: string}
  | {readonly status: 'unproven'; readonly reason: 'invalid' | 'limit' | 'unsupported'};
/** An undo proof has its own bounded read budget. Hitting it refuses the
 * compensation; it never truncates evidence and calls the remainder empty. */
export const MIO_PROJECT_IMPORT_DEPENDENCY_LIMITS = Object.freeze({rows: 8192, cells: 32768,
  cellBytes: 4 * 1024 * 1024, totalBytes: 16 * 1024 * 1024, depth: 64, nodes: 200000,
  versionBlobs: 64, compressedVersionBytes: 8 * 1024 * 1024});
type Value = Record<string, unknown>;
type Schema = {safeParse(value: unknown): {success: boolean}};
const object = (value: unknown): value is Value => value !== null && typeof value === 'object' && !Array.isArray(value);
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu.test(value);
const quote = (value: string): string => `"${value.replaceAll('"', '""')}"`;
const fields = (value: Value, allowed: readonly string[]): boolean => Object.keys(value).every(key => allowed.includes(key));
const clear = Object.freeze({status: 'clear'} as const);
class Refusal extends Error {
  readonly result: Exclude<MioProjectImportDependencyResult, {status: 'clear'}>;
  constructor(result: Exclude<MioProjectImportDependencyResult, {status: 'clear'}>) {super(result.status); this.result = result;}
}
function deny(reason: 'invalid' | 'limit' | 'unsupported'): never {throw new Refusal({status: 'unproven', reason});}

// This ledger classifies every kernel table. A newly added table cannot silently
// become a hole in an old deletion proof, even when it has no SQL foreign key.
// Revision tombstones, Mio transcripts and S1 idempotency are retained audit,
// not media consumers. mio_imports is still checked through its actual FK.
// V5's project_history_resolution is the fixed completed-switch ACK (project
// content stamp and archive name), not a retained media/restore input.
// S8 scope state, delivery names/render intents and shot text/patches contain
// no asset identities. Clip drafts retain an explicit source even when their
// current timeline clip has gone, so their typed data is a consumer below.
const ignored = {
  project: ['schema_version', 'project_file', 'agent_task_target_revisions_v2', 'asset_annotations', 'asset_dispositions', 'asset_ranges',
    'subjects', 'subject_bindings', 'image_groups', 'scene_results', 'project_lut_resources'],
  main: ['schema_version', 'history_state', 'project_history_resolution', 'idempotency', 'project_mutation_requests', 'timeline_format_requests',
    'lut_import_requests', 'task_disposition_requests', 'job_events', 'image_remote_runs', 'image_remote_observations',
    'subject_variant_items', 'task_dispositions', 'mock_provider_submissions', 'timeline_history_cursors',
    'mio_storage_counters', 'mio_blobs', 'mio_conversations', 'mio_runs', 'mio_entries', 'mio_steps', 'mio_requests',
    'mio_controls', 'mio_control_states', 'mio_imports', 'mio_job_origins', 'mio_edit_claims', 'mio_edit_owners', 'mio_edit_receipts',
    'mio_conversation_policies', 'mio_conversation_policy_requests', 'mio_events', 'mio_process_target_revisions', 'mio_rule_writes',
    'project_version_blobs', 'project_versions', 'project_version_requests', 'project_version_capture_marks',
    'local_draft_states', 'local_delivery_drafts', 'local_shot_text_drafts'],
  cache: ['schema_version', 'waveform_cache', 'previs_thumbnails'],
} as const;
const dataFields = {
  projects: ['id', 'name', 'description', 'notes', 'revision', 'createdAt', 'updatedAt'],
  assets: ['id', 'projectId', 'name', 'mimeType', 'sizeBytes', 'width', 'height', 'duration', 'hasAudio', 'hasVideo', 'provenance',
    'createdAt', 'reference', 'referenceRevision', 'sha256', 'url', 'producer', 'publication', 'frameResult', 'sceneResult', 'previsOutput'],
  nodes: ['id', 'projectId', 'type', 'label', 'text', 'position', 'revision', 'sceneRevision', 'scene', 'createdAt', 'updatedAt', 'assetId', 'shotId'],
  edges: ['id', 'projectId', 'source', 'target', 'from', 'to', 'kind', 'role', 'sourceAssetId', 'createdAt'],
  versions: ['id', 'projectId', 'shotId', 'jobId', 'number', 'providerId', 'model', 'isMock', 'snapshot', 'assetId', 'url', 'sha256', 'createdAt'],
  jobs: ['id', 'projectId', 'shotId', 'requestId', 'requestHash', 'providerId', 'model', 'revision', 'status', 'phase', 'progress', 'snapshot',
    'providerJobId', 'submissionCount', 'error', 'createdAt', 'updatedAt', 'versionId', 'cancelScope', 'retryOfJobId', 'assetId'],
  exports: ['id', 'projectId', 'requestId', 'mode', 'purpose', 'timelineRevision', 'snapshot', 'status', 'assetId', 'url', 'error', 'createdAt',
    'updatedAt', 'orderedVersionIds', 'outputGeometry', 'audioCheck', 'revision', 'phase', 'progress'],
} as const;
const sequenceNodeFields = [...dataFields.nodes, 'name'];
const snapshotFields = ['shotId', 'shotRevision', 'title', 'prompt', 'referenceAssetIds', 'lastFrameAssetId', 'referenceAssets', 'referenceAudios',
  'referenceConnections', 'referenceBindings', 'aspectRatio', 'duration', 'providerId', 'model', 'parameters', 'capabilities', 'inputProfileVersion',
  'inputProfileId', 'providerRegion', 'subjectReference', 'projectId', 'executionBinding', 'executionConnectionName', 'videoInput'];
const consumerCells = {
  project: {projects: ['data'], assets: ['data'], shots: ['data'], nodes: ['data'], edges: ['data'], versions: ['data'], timelines: ['data'],
    subject_versions: ['data'], image_versions: ['data']},
  main: {mutation_requests: ['canonicalInput', 'response'], asset_annotation_requests: ['canonicalInput', 'response'],
    asset_disposition_requests: ['canonicalInput', 'response'], asset_range_requests: ['canonicalInput', 'response'],
    timeline_requests: ['response'], reference_requests: ['response'], image_requests: ['canonicalInput', 'response'],
    frame_requests: ['canonicalInput', 'response'], scene_requests: ['canonicalInput', 'response'], subject_requests: ['canonicalInput', 'response'],
    subject_variant_requests: ['canonicalInput', 'response'], previs_requests: ['response'], jobs: ['data'], exports: ['data'],
    edit_tasks: ['input'], image_tasks: ['input', 'snapshot', 'stagedReceipt'], image_reviews: ['canonicalInput', 'canonicalIntent'],
    frame_tasks: ['input', 'snapshot', 'stagedReceipt'], scene_tasks: ['input', 'snapshot', 'stagedReceipt', 'outcome'],
    subject_variant_batches: ['input', 'snapshot'], mock_provider_tasks: ['snapshot_json'], timeline_history: ['beforeSnapshot', 'afterSnapshot'], mio_changes: ['data'],
    local_clip_drafts: ['data']},
  cache: {},
} as const;
const sequenceProjectCells = {timeline_clips: ['data'], timeline_cues: ['data'], sequence_sync_state: ['baseline']} as const;
// Adoptions only point to versions, whose rows and asset FKs are already
// checked. These editor tables hold cursors, storage counters or a window.
const sequenceMetadata = {project: ['shot_version_adoptions'],
  main: ['editor_history_state', 'editor_storage_counters', 'editor_receipt_window']} as const;
const sequenceHistoryCells = {editor_history_entries: ['beforePatch', 'afterPatch'], editor_requests: ['response']} as const;
const singleAssetKeys = new Set(['assetId', 'sourceAssetId', 'lastFrameAssetId']);
const manyAssetKeys = new Set(['referenceAssetIds', 'assetIds', 'exports']);
const frozenAssetKeys = new Set(['referenceAssets', 'referenceAudios', 'assets']);
const parameterKeys = ['scenario', 'delayMs', 'seed', 'durationSeconds', 'aspectRatio', 'promptExtend', 'watermark', 'resolution', 'generateAudio'];

/** Read the exact live owner's complete bounded evidence, inside the caller's
 * transaction. This grants no deletion authority, never reads media or private
 * receipts, and never changes a row. The caller separately checks creation
 * attribution, unchanged asset/revision/claims, then removes exactly that row. */
export function readMioProjectImportDependenciesInside(store: ProjectStore, assetId: string): MioProjectImportDependencyResult {
  assertProjectStore(store);
  if (!store.db.isTransaction) throw new TypeError('Import dependency proof requires the live project transaction');
  if (!uuid(assetId)) throw new TypeError('Import dependency proof requires an asset identity');
  const db = store.db, limits = MIO_PROJECT_IMPORT_DEPENDENCY_LIMITS, frameTransaction=usesTimelineFrameTransaction(db);
  let rows = 0, cells = 0, bytes = 0, nodes = 0;
  let nativeSequence = false;
  let nativeHeader: Format5TimelineHeader | undefined;
  const referenced = (source: string): never => {throw new Refusal({status: 'referenced', source});};
  const countRow = (): void => {if (++rows > limits.rows) deny('limit');};
  function tree(value: unknown, source: string, depth = 0): void {
    if (++nodes > limits.nodes || depth > limits.depth) deny('limit');
    if (value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {for (const item of value) tree(item, source, depth + 1); return;}
    for (const [key, item] of Object.entries(value)) {
      if (singleAssetKeys.has(key)) {
        if (item !== null && !uuid(item)) deny('invalid');
        if (item === assetId) referenced(source);
      } else if (manyAssetKeys.has(key)) {
        if (!Array.isArray(item) || !item.every(uuid)) deny('invalid');
        if (item.includes(assetId)) referenced(source);
      } else if (frozenAssetKeys.has(key)) {
        if (!Array.isArray(item) || item.some(entry => !object(entry) || !uuid(entry.id))) deny('invalid');
        if (item.some(entry => object(entry) && entry.id === assetId)) referenced(source);
        for (const entry of item) {
          if (!object(entry) || !fields(entry, [...dataFields.assets, 'role', 'durationSeconds', 'relativePath', 'path', 'fingerprint',
            'hashState', 'videoStreamIndex', 'audioStreamIndex', 'colourProbe', 'colourImageEvidence', 'colourSourceIdentity'])) deny('unsupported');
          if (Object.hasOwn(entry, 'projectId') && entry.projectId !== store.projectId) deny('invalid');
        }
      } else if (/asset/iu.test(key)) {
        // No inference from arbitrary UUID-valued user text. A new semantic
        // asset field, however, needs an explicit classification before undo.
        deny('unsupported');
      }
      if (key === 'schemaVersion' && ![1, 2, 3, 4, 5].includes(Number(item)) &&
        !(item === 6 && depth === 0 && source === 'main.image_reviews.canonicalIntent')) deny('unsupported');
      if (key === 'parameters' && (!object(item) || !fields(item, parameterKeys)
        || Object.values(item).some(entry => entry !== null && typeof entry === 'object'))) deny('unsupported');
      if (key === 'videoInput' && !wanVideoInputSchema.safeParse(item).success) deny('invalid');
      if (key === 'subjectReference' && !isSubjectReference(item)) deny('invalid');
      if (key === 'reference' && !mediaReferenceSchema.safeParse(item).success) deny('invalid');
      if (key === 'referenceBindings' && (!Array.isArray(item) || item.some(entry => !object(entry)
        || !fields(entry, ['role', 'assetId', 'sha256'])))) deny('unsupported');
      if (key === 'referenceConnections' && (!Array.isArray(item) || item.some(entry => !object(entry)
        || !fields(entry, ['role', 'assetId', 'sourceAssetId', 'sourceNodeId', 'targetShotId', 'edgeId', 'projectId'])))) deny('unsupported');
      tree(item, source, depth + 1);
    }
  }
  const duplicateKeys = db.prepare("SELECT 1 FROM json_tree(?) WHERE typeof(key)='text' GROUP BY parent,key HAVING count(*)>1 LIMIT 1");
  function parseStoredJson(raw: string): unknown {
    // SQL checks duplicates before JSON.parse can erase a conflicting key.
    try {
      if (!duplicateKeys.get(raw)) return JSON.parse(raw);
    } catch {deny('invalid');}
    return deny('invalid');
  }
  function decode(raw: unknown, source: string, maximum = limits.cellBytes): unknown {
    if (typeof raw !== 'string') deny('invalid');
    if (++cells > limits.cells || Buffer.byteLength(raw) > maximum || (bytes += Buffer.byteLength(raw)) > limits.totalBytes) deny('limit');
    const value = parseStoredJson(raw);
    // The bound is checked before downstream recursive schema validators run.
    const pending = [{value, depth: 0}]; let count = 0;
    while (pending.length) {
      const item = pending.pop()!;
      if (++count + nodes > limits.nodes || item.depth > limits.depth) deny('limit');
      if (item.value && typeof item.value === 'object') for (const child of Object.values(item.value)) pending.push({value: child, depth: item.depth + 1});
    }
    return value;
  }
  function parseWith(schema: Schema, value: unknown): void {if (!schema.safeParse(value).success) deny('invalid');}
  function owner(value: unknown): asserts value is Value {
    if (!object(value) || value.projectId !== store.projectId) deny('invalid');
  }
  function timeline(value: unknown, source: string): void {
    if (!isTimelineRecordFor(store.db, value, {projectId: store.projectId})) deny('invalid');
    tree(value, source);
  }
  function generationSnapshot(value: unknown): void {
    if (!object(value) || !fields(value, snapshotFields)) deny('unsupported');
    if (Object.hasOwn(value, 'projectId') && value.projectId !== store.projectId) deny('invalid');
    if (!Array.isArray(value.referenceAssetIds) || !Array.isArray(value.referenceAssets) || !uuid(value.shotId)) deny('invalid');
  }
  function content(table: string, raw: unknown, source: string, rowId?: unknown, archivedShot = false,
    native = nativeSequence): void {
    if (table === 'projects') {
      if (!object(raw) || raw.id !== store.projectId || !fields(raw, dataFields.projects)) deny('invalid');
    } else {owner(raw); if (!uuid(raw.id) || rowId !== undefined && raw.id !== rowId) deny('invalid');}
    if (!object(raw)) deny('invalid');
    let value = raw;
    if (table === 'shots') {
      // Only real archived content rows, including a decoded version's rows,
      // can carry private order anchors. Immutable public receipts stay strict.
      if (archivedShot && Object.hasOwn(raw, CANVAS_ARCHIVE_ORDER_FIELD)) {
        const {[CANVAS_ARCHIVE_ORDER_FIELD]: order, ...shot} = raw;
        if (typeof raw.id !== 'string' || !isCanvasOrderAnchor(order, raw.id)) deny('invalid');
        value = shot;
      }
      const {dialogue, ...core} = value;
      if (native && Object.hasOwn(value, 'dialogue')) parseWith(format5DialogueSchema, dialogue);
      // Native board append stores a sparse shot until generation settings
      // are filled in. Defaults are for validating absence, never persisted.
      const shot = native ? {prompt: '', referenceAssetIds: [], aspectRatio: '9:16', parameters: {}, ...core} : value;
      if (!isReferenceShotRecord(shot, {projectId: store.projectId})) deny('invalid');
    } else if (table === 'timelines') {timeline(value, source); return;}
    else if (table === 'nodes') {
      if (native && value.type === 'sequence_root') parseWith(format5SequenceRootSchema, value);
      else if (native && value.type === 'subject_card') parseWith(format5SubjectCardSchema, value);
      else {
        if (!fields(value, native ? sequenceNodeFields : dataFields.nodes) ||
          !['text', 'image', 'video', 'audio', 'asset', 'shot', 'previs'].includes(String(value.type))) deny('unsupported');
        if (value.type === 'previs' && !isPrevisNodeRecord(value)) deny('invalid');
      }
    } else if (table === 'edges') {
      if (native && value.kind !== 'decorative') parseWith(format5EdgeSchema, value);
      else {
        if (!fields(value, dataFields.edges)) deny('unsupported');
        if (value.kind === 'reference' && !isReferenceEdgeRecord(value, {projectId: store.projectId})) deny('invalid');
        if (!['reference', 'decorative'].includes(String(value.kind))) deny('unsupported');
      }
    } else if (table === 'assets') {
      if (!fields(value, dataFields.assets)) deny('unsupported');
      const {url: _url, ...record} = value;
      parseWith(assetMediaRecordSchema, record);
      // The creation row's own identity/publication is not its consumer.
      if (value.id === assetId) return;
    } else if (table === 'versions' || table === 'jobs') {
      if (!fields(value, dataFields[table])) deny('unsupported');
      if (table === 'jobs' && !['queued', 'submitting', 'running', 'downloading', 'submission_unknown', 'failed', 'cancelled', 'succeeded'].includes(String(value.status))) deny('unsupported');
      generationSnapshot(value.snapshot);
      if (table === 'versions' && !uuid(value.assetId)) deny('invalid');
    } else if (table === 'exports') {
      if (!fields(value, dataFields.exports)) deny('unsupported');
      if (value.mode === 'timeline') {
        if (!isTimelineRenderRecordFor(store.db, value, {projectId: store.projectId, requestId: value.requestId, expectedRevision: value.timelineRevision,
          purpose: value.purpose, ...timelineRenderDeliveryFields(value.snapshot)})) deny('invalid');
      } else if (!Array.isArray(value.snapshot) || value.snapshot.some(entry => !object(entry) || !uuid(entry.assetId)
        || !fields(entry, ['versionId', 'assetId', 'sha256', 'shotId']))) deny('invalid');
    } else if (table === 'image_versions') parseWith(imageVersionResponseSchema, value);
    else if (table === 'subject_versions') parseWith(subjectVersionResponseSchema, value);
    else if (!['projects', 'shots', 'nodes', 'edges', 'assets', 'versions', 'jobs', 'exports'].includes(table)) deny('unsupported');
    tree(value, source);
  }
  function sequenceHeader(value: unknown, id: unknown): Format5TimelineHeader {
    if (!object(value) || value.id !== id || getFormat5TimelineHeaderIssue(value, {projectId: store.projectId, formatVersion: timelineRecordFormatOf(db)})) deny('invalid');
    return value as unknown as Format5TimelineHeader;
  }
  function sequenceClip(value: unknown, source: string, header: Format5TimelineHeader,
    frame: {width: number; height: number; fps: number} = header, tracks = header.tracks,
    formatVersion = timelineRecordFormatOf(db)): void {
    if (!object(value)) deny('invalid');
    const track = tracks.find(item => item.id === value.trackId);
    if (!track || getFormat5ClipIssue(value, {...frame, trackKind: track.kind, main: track.id === header.mainTrack.trackId,
      formatVersion})) deny('invalid');
    tree(value, source);
  }
  function sequenceCell(table: string, row: Value, value: unknown, source: string, header = nativeHeader,
    formatVersion = timelineRecordFormatOf(db)): void {
    if (!header || row.timelineId !== header.id || row.projectId !== store.projectId) deny('invalid');
    if (table === 'sequence_sync_state') {
      if (row.sequenceNodeId !== header.mainTrack.sequenceNodeId) deny('invalid');
      parseWith(format5SyncBaselineSchema, value);
      tree(value, source);
      return;
    }
    if (!object(value) || value.id !== row.id) deny('invalid');
    if (table === 'timeline_clips') {
      // The SQL projection is read independently by timeline and commit
      // checks. Both encodings must agree before either proves absence.
      if (row.assetId !== value.assetId) deny('invalid');
      sequenceClip(value, source, header, header, header.tracks, formatVersion);
    }
    else if (getFormat5CueIssue(value, header)) deny('invalid');
  }
  function sequenceHistory(row: Value, beforePatch: unknown, afterPatch: unknown): void {
    const {actionId, projectId, epoch, position, operation, origin, createdAt} = row;
    const entry = sequenceEditHistoryEntrySchema.safeParse({actionId, projectId, epoch, position, operation, origin, createdAt, beforePatch, afterPatch});
    if (!entry.success || projectId !== store.projectId) deny('invalid');
    for (const side of ['beforePatch', 'afterPatch'] as const) {
      const source = `main.editor_history_entries.${side}`;
      const {board, timeline: delta} = entry.data[side];
      for (const entity of [...board.writes, ...board.removals]) {
        const {data, id} = entity;
        if (entity.kind === 'subject_binding') {
          if (data.id !== id || data.projectId !== store.projectId) deny('invalid');
          parseWith(format5SubjectBindingSchema, data);
        } else if (entity.kind === 'adoption') {
          if (data.id !== id || data.projectId !== store.projectId || !uuid(data.shotId) || !uuid(data.versionId) ||
            !fields(data, ['id', 'projectId', 'shotId', 'versionId', 'createdAt'])) deny('unsupported');
        } else content(`${entity.kind}s`, data, source, id, true);
      }
      if (delta.baseline.kind === 'set') tree(delta.baseline.value, source);
      if (delta.tracks?.some(track => getFormat5TrackIssue(track))) deny('invalid');
      for (const cue of delta.cues) if (getFormat5CueIssue(cue, {durationFrames: FORMAT5_LIMITS.durationFrames})) deny('invalid');
      for (const clip of delta.clips) {
        // Retained clips can be restored on either side of the cursor. If
        // their old track or frame cannot be interpreted, refuse compensation.
        if (!nativeHeader) deny('unsupported');
        const frame = delta.header?.kind === 'set' ? delta.header.value : nativeHeader;
        sequenceClip(clip, source, nativeHeader, frame, delta.tracks as Format5TimelineHeader['tracks'] | undefined);
      }
    }
  }
  function receipt(value: unknown, source: string, identity: unknown): void {
    if (frameTransaction && object(value) && TIMELINE_RECEIPT_WRAPPER_OPERATIONS.includes(value.operation as string)) {
      if (typeof identity !== 'string' || !readWrappedTimelineReceipt(value, store.projectId, identity, timelineRecordFormatOf(store.db))) deny('invalid');
      tree(value, source);
      return;
    }
    const projected = projectRetainedTimelineReceipt(value, identity, timelineRecordFormatOf(store.db));
    if (object(projected) && object(projected.snapshot)) {
      if (!isTimelineRenderRecordFor(store.db, projected, {projectId: store.projectId, requestId: identity,
        expectedRevision: projected.timelineRevision, purpose: projected.purpose, ...timelineRenderDeliveryFields(projected.snapshot)})) deny('invalid');
      tree(projected, source);
    } else timeline(projected, source);
  }
  function recoverableChange(value: unknown, source: string, row: Value): void {
    const parsed = agentTaskChangeSchema.safeParse(value);
    if (!parsed.success || parsed.data.projectId !== store.projectId || parsed.data.id !== row.id
      || parsed.data.runId !== row.runId || parsed.data.stepId !== row.stepId) deny('invalid');
    const change = parsed.data;
    if (!change.reversible || change.status !== 'applied') return;
    if (change.operation === MIO_PROJECT_FILE_IMPORT_OPERATION) {
      // Its creation-only after snapshot is an attribution fact, not a future
      // restoration of a removed reference. The actual compensator separately
      // validates the full S1 creation proof, row digest and target revision.
      if (!Array.isArray(change.undo) || change.undo.length !== 1 || !object(change.undo[0]) || change.undo[0].before !== undefined
        || !object(change.undo[0].after) || change.undo[0].after.kind !== 'asset' || change.undo[0].after.table !== 'assets'
        || !Array.isArray(change.before) || change.before.length !== 1 || change.before[0] !== null) deny('invalid');
      return;
    }
    if (isMioCanvasOperation(change.operation)) {
      if (db.prepare('PRAGMA project.user_version').get()?.user_version !== FORMAT4_PROJECT_SCHEMA_VERSION ||
          !Array.isArray(change.undo) || change.undo.length !== 1 || change.before !== null || !Array.isArray(change.after)) deny('invalid');
      try {
        const {after} = readMioCanvasUndo(change.undo[0], change.targets);
        if (change.after.length !== after.rows.length || change.after.some((row, index) => !object(row) ||
            !fields(row, ['kind', 'id', 'value']) || row.kind !== after.rows[index]?.kind || row.id !== after.rows[index]?.id ||
            !object(row.value) || !fields(row.value, ['title', 'name', 'label']) ||
            Object.values(row.value).some(value => typeof value !== 'string'))) deny('invalid');
      } catch { deny('invalid'); }
      return;
    }
    if (!Object.hasOwn(schemas, change.operation)) deny('unsupported');
    if (!Array.isArray(change.undo) || !change.undo.length) deny('invalid');
    for (const entry of change.undo) {
      if (!object(entry) || !fields(entry, ['before', 'after'])) deny('invalid');
      const identity = entry.after ?? entry.before;
      if (!object(identity) || !change.targets.some(target => target.kind === identity.kind && target.id === identity.id)) deny('invalid');
      for (const side of [entry.before, entry.after]) {
        if (side === undefined) continue;
        if (!object(side) || !fields(side, ['kind', 'id', 'table', 'value', 'revision']) || side.id !== identity.id || side.kind !== identity.kind
          || side.table !== identity.table || !object(side.value) || !Number.isSafeInteger(side.revision) || Number(side.revision) < 1) deny('invalid');
      }
      if (!object(entry.before)) continue;
      const before = entry.before;
      if (typeof before.table !== 'string' || !object(before.value)) deny('invalid');
      if (['projects', 'assets', 'shots', 'nodes', 'edges', 'versions', 'timelines', 'subject_versions', 'image_versions'].includes(before.table))
        content(before.table, before.value, source, before.id);
      else if (['asset_ranges', 'asset_dispositions', 'asset_annotations', 'subject_bindings', 'tracks', 'subtitles', 'timeline_format'].includes(before.table))
        tree(before.value, source);
      else if (before.table === 'clips') {
        if (!fields(before.value, ['id', 'trackId', 'assetId', 'name', 'startFrame', 'durationFrames', 'sourceInFrame', 'rect', 'gain',
          'fadeInFrames', 'fadeOutFrames', 'colour', 'audioRole', 'volumeEnvelope', 'transform', 'transitionIn', 'hidden', 'muted', 'versionId', 'shotId', 'jobId','layout'])) deny('unsupported');
        if(Object.hasOwn(before.value,'layout')&&!isClipLayoutRect(before.value,null))deny('invalid');
        tree(before.value, source);
      } else deny('unsupported');
    }
  }
  try {
    const target = db.prepare('SELECT id,projectId FROM project.assets WHERE id=?').get(assetId);
    if (!target || target.projectId !== store.projectId) deny('invalid');
    const tables: {schema: 'main' | 'project' | 'cache'; table: string}[] = [];
    const historyVersion = db.prepare('SELECT version FROM main.schema_version').get()?.version;
    const processingHistory = historyVersion === FORMAT6_HISTORY_SCHEMA_VERSION;
    nativeSequence = historyVersion === FORMAT5_HISTORY_SCHEMA_VERSION || processingHistory;
    const hasCanvasHistory = historyVersion === FORMAT4_HISTORY_SCHEMA_VERSION || nativeSequence;
    if (processingHistory) {
      // An active attempt may still read the frozen asset after its clip is
      // removed. Terminal results are derived, and retries require a current
      // demand. Retry receipts themselves hold task and request IDs only.
      const source = 'main.timeline_processing_tasks.input';
      const pending = db.prepare(`SELECT kind,CASE WHEN length(CAST(input AS BLOB))<=65536 THEN input END AS input
        FROM main.timeline_processing_tasks WHERE projectId=? AND state IN ('queued','running') LIMIT ?`);
      for (const row of pending.iterate(store.projectId, limits.rows + 1)) {
        countRow();
        const input = processingInputWithClipSchema.safeParse(decode(row.input, source, 65536));
        if (!input.success || input.data.frozen.kind !== row.kind) deny('invalid');
        if (input.data.frozen.assetId === assetId) referenced(source);
      }
    }
    const inspected = nativeSequence ? {project: {...consumerCells.project, ...sequenceProjectCells},
      main: {...consumerCells.main, ...sequenceHistoryCells}, cache: consumerCells.cache} : consumerCells;
    for (const schema of ['project', 'main', 'cache'] as const) {
      const knownMetadata = nativeSequence && schema !== 'cache' ? sequenceMetadata[schema] : [];
      const expected = new Set<string>([...ignored[schema], ...knownMetadata, ...Object.keys(inspected[schema])]);
      if (schema === 'main' && processingHistory) expected.add('timeline_processing_tasks').add('timeline_processing_retries');
      if (schema === 'main' && hasCanvasHistory) {
        for (const table of CANVAS_HISTORY_TABLES) expected.add(table);
        // Canvas entries change position, order and archive fields only. They
        // carry canvas IDs and dependency digests; the retained content rows
        // scanned below are where asset references actually remain.
        const entries = db.prepare('SELECT projectId,beforePatch,afterPatch FROM main.canvas_history_entries LIMIT ?');
        let entryCount = 0;
        for (const row of entries.iterate(CANVAS_EDIT_LIMITS.historyEntries + 1)) {
          if (++entryCount > CANVAS_EDIT_LIMITS.historyEntries) deny('limit');
          countRow();
          if (row.projectId !== store.projectId) deny('invalid');
          for (const raw of [row.beforePatch, row.afterPatch]) {
            decode(raw, 'main.canvas_history_entries', 1024 * 1024);
            try { decodeCanvasPatch(raw); } catch { deny('unsupported'); }
          }
        }
        for (const row of db.prepare('SELECT projectId,evidence FROM main.canvas_history_state').iterate()) {
          countRow();
          const evidence = decode(row.evidence, 'main.canvas_history_state', 1024 * 1024);
          if (row.projectId !== store.projectId || !object(evidence) || Object.entries(evidence).some(([key, revision]) =>
            !/^(shot|node|edge):/u.test(key) || !uuid(key.slice(key.indexOf(':') + 1)) || !isCanvasGuardEvidence(revision))) deny('unsupported');
        }
        const windows = db.prepare('SELECT singleton,epoch,floor FROM main.canvas_receipt_window LIMIT 2').all();
        if (windows.length > 1 || windows.some(row => row.singleton !== 1 || typeof row.epoch !== 'string' ||
          !/^[a-f0-9]{32}$/u.test(row.epoch) || typeof row.floor !== 'number' || !Number.isSafeInteger(row.floor) || row.floor < 0)) deny('unsupported');
        // Receipts carry only typed, asset-free acknowledgements. Check
        // every retained shape without spending the asset traversal budget.
        const receipts = db.prepare(`SELECT projectId,CASE WHEN typeof(response)='text'
          AND length(CAST(response AS BLOB)) BETWEEN 2 AND 65536 THEN response END AS response FROM main.canvas_requests`);
        for (const row of receipts.iterate()) {
          if (typeof row.response !== 'string') deny('invalid');
          const response = canvasEditingResponses['canvas.apply'].safeParse(parseStoredJson(row.response));
          if (row.projectId !== store.projectId || !response.success || response.data.projectId !== store.projectId) deny('unsupported');
        }
      }
      for (const row of db.prepare(`SELECT name,type FROM ${schema}.sqlite_schema WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' LIMIT 257`).iterate()) {
        if (typeof row.name !== 'string' || row.type !== 'table' || !expected.delete(row.name)) deny('unsupported');
        tables.push({schema, table: row.name});
        if (tables.length > 256) deny('limit');
      }
      if (expected.size) deny('invalid');
    }
    // Native FKs are discovered from the real catalog, never copied from a
    // convenient content-only list. Cross-file guards use the kernel's ledger.
    for (const {schema, table} of tables) for (const fk of db.prepare(`PRAGMA ${schema}.foreign_key_list(${quote(table)})`).all()) {
      if (fk.table !== 'assets') continue;
      if (schema !== 'project' || fk.to !== 'id' || typeof fk.from !== 'string' || fk.seq !== 0) deny('unsupported');
      if (db.prepare(`SELECT 1 FROM ${schema}.${quote(table)} WHERE ${quote(fk.from)} IS ? LIMIT 1`).get(assetId)) referenced(`${schema}.${table}.${fk.from}`);
    }
    const relations = processingHistory ? FORMAT6_CROSS_FILE_RELATIONS
      : hasCanvasHistory ? FORMAT4_CROSS_FILE_RELATIONS : CROSS_FILE_RELATIONS;
    for (const relation of relations) {
      if (relation.parent.table !== 'assets') continue;
      const column = relation.child.columns[0];
      if (relation.parent.columns.length !== 1 || relation.parent.columns[0] !== 'id' || relation.child.columns.length !== 1 || typeof column !== 'string') deny('unsupported');
      if (db.prepare(`SELECT 1 FROM ${relation.child.schema}.${quote(relation.child.table)} WHERE ${quote(column)} IS ? LIMIT 1`).get(assetId))
        referenced(`${relation.child.schema}.${relation.child.table}.${column}`);
    }
    let currentTimeline: TimelineRecord|null=null;
    let hasNativeBaseline = false;
    for (const schema of ['project', 'main'] as const) for (const [table, columns] of Object.entries(inspected[schema])) {
      const info = db.prepare(`PRAGMA ${schema}.table_info(${quote(table)})`).all(), columnNames = new Set(info.map(row => row.name));
      const metadata = ['id', 'projectId', 'operation', 'requestId', 'kind', 'runId', 'stepId',
        ...(table === 'local_clip_drafts' ? ['timelineId', 'clipId', 'revision'] : []),
        ...(schema === 'project' && Object.hasOwn(sequenceProjectCells, table) ? ['timelineId', 'assetId', 'sequenceNodeId'] : []),
        ...(table === 'editor_history_entries' ? ['actionId', 'epoch', 'position', 'origin', 'createdAt'] : []),
        ...(schema === 'project' && table === 'shots' && hasCanvasHistory ? ['archivedAt'] : [])].filter(key => columnNames.has(key));
      const maximum = table === 'local_clip_drafts' ? LOCAL_DRAFT_LIMITS.rowBytes
        : table === 'editor_requests' ? FORMAT5_LIMITS.receiptResponseBytes
        : (INSPECTION_ROW_LIMITS as Readonly<Record<string, number>>)[table] ?? limits.cellBytes;
      const select = columns.flatMap(column => [`CASE WHEN ${quote(column)} IS NULL THEN NULL WHEN typeof(${quote(column)})='text'
        AND length(CAST(${quote(column)} AS BLOB)) BETWEEN 1 AND ${maximum} THEN ${quote(column)} ELSE 0 END AS ${quote(column)}`]);
      for (const row of db.prepare(`SELECT ${[...metadata.map(quote), ...select].join(',')} FROM ${schema}.${quote(table)} LIMIT ${limits.rows + 1}`).iterate()) {
        countRow();
        if (columnNames.has('projectId') && row.projectId !== store.projectId) deny('invalid');
        if (table === 'editor_history_entries') {
          if (row.beforePatch === 0 || row.afterPatch === 0) deny('limit');
          sequenceHistory(row, decode(row.beforePatch, 'main.editor_history_entries.beforePatch'),
            decode(row.afterPatch, 'main.editor_history_entries.afterPatch'));
          continue;
        }
        let originalInput: unknown;
        for (const column of columns) {
          const source = `${schema}.${table}.${column}`;
          if (row[column] === null && ['stagedReceipt', 'outcome'].includes(column)) continue;
          if (row[column] === 0) deny('limit');
          const value = decode(row[column], source, maximum);
          if (schema === 'project' && table === 'timelines' && nativeSequence) {
            if (nativeHeader) deny('invalid');
            nativeHeader = sequenceHeader(value, row.id);
            // Historical format-4 snapshots restore on top of a legacy frame,
            // not a native timeline with a mainTrack field.
            const {mainTrack: _mainTrack, subtitles: _subtitles, ...legacyFrame} = nativeHeader;
            currentTimeline = {...legacyFrame, clips: []};
          } else if (schema === 'project' && Object.hasOwn(sequenceProjectCells, table)) {
            sequenceCell(table, row, value, source);
            if (table === 'sequence_sync_state') hasNativeBaseline = true;
          }
          else if (table === 'editor_requests') {
            const receipt = sequenceEditReceiptSchema.safeParse(value);
            if (!receipt.success || receipt.data.projectId !== store.projectId) deny('invalid');
          } else if (schema === 'project' && ['projects', 'assets', 'shots', 'nodes', 'edges', 'versions', 'timelines', 'subject_versions', 'image_versions'].includes(table)) {
            content(table, value, source, row.id, table === 'shots' && typeof row.archivedAt === 'string');
            // content() has already validated the full timeline here.
            if (table === 'timelines') currentTimeline = value as TimelineRecord;
          } else if (table === 'local_clip_drafts') {
            const slot = clipDraftSlotSchema.safeParse(value);
            if (!slot.success || slot.data.projectId !== store.projectId
              || slot.data.timelineId !== row.timelineId || slot.data.clipId !== row.clipId || slot.data.revision !== row.revision) deny('invalid');
            // Scan only the validated semantic source: raw UI strings are not
            // references and assetSha256 is a fingerprint, not another ID.
            if (slot.data.draft?.source.assetId === assetId) referenced(source);
          } else if (table === 'jobs' || table === 'exports') content(table, value, source, row.id);
          else if (table === 'mio_changes') recoverableChange(value, source, row);
          else if (table === 'timeline_requests') receipt(value, source, row.requestId);
          else if (table === 'timeline_history') {
            if (!currentTimeline) deny('invalid');
            if (!frameTransaction) timeline(restoreTimelineEditableSnapshot(currentTimeline,value),source);
            // For format 4, decode above still enforces the proof budget and detects duplicate keys.
            // Read both sides together below, using the frame at the saved cursor.
          } else if (column === 'canonicalInput' || column === 'input') {
            const operation = table === 'image_tasks' || table === 'image_reviews' ? 'image.generate' : table === 'frame_tasks' ? 'frame.extract'
              : table === 'scene_tasks' ? row.kind === 'detect' ? 'scene.detect' : 'scene.shots.create'
                : table === 'subject_variant_batches' ? 'subject.variants.create' : row.operation;
            if (typeof operation !== 'string' || !Object.hasOwn(schemas, operation)) deny('unsupported');
            const schema = frameTransaction && operation === 'timeline.format.set' ? timelineFrameSetSchema : (schemas as Readonly<Record<string, Schema>>)[operation];
            if (!schema) deny('unsupported');
            parseWith(schema, value);
            originalInput = value;
            if (object(value) && Object.hasOwn(value, 'projectId') && value.projectId !== store.projectId) deny('invalid');
            tree(value, source);
          } else if (column === 'snapshot') {
            const validator = table === 'image_tasks' ? imageSnapshotSchema : table === 'frame_tasks' ? frameSnapshotSchema
              : table === 'scene_tasks' ? row.kind === 'detect' ? sceneSnapshotSchema : sceneShotsSnapshotSchema : subjectVariantSnapshotSchema;
            parseWith(validator, value); owner(value); tree(value, source);
          } else if (column === 'stagedReceipt') {
            parseWith(table === 'image_tasks' ? imageReceiptSchema : table === 'frame_tasks' ? frameReceiptSchema : sceneShotsReceiptSchema, value);
            owner(value); tree(value, source);
          } else if (column === 'canonicalIntent') {parseWith(imageReviewIntentSchema, value); tree(value, source);}
          else if (table === 'mock_provider_tasks') {generationSnapshot(value); tree(value, source);}
          else {
            if (!object(value)) deny('invalid');
            // A known operation owns a structured immutable response. These
            // receipts are checked for semantic links, not arbitrary strings.
            if (columnNames.has('operation') && (typeof row.operation !== 'string' || !Object.hasOwn(schemas, row.operation))) deny('unsupported');
            if (Object.hasOwn(value, 'projectId') && value.projectId !== store.projectId) deny('invalid');
            if (table === 'reference_requests') {
              if (!fields(value, ['edge', 'shot', 'detached']) || !isReferenceShotRecord(value.shot, {projectId: store.projectId})
                || !isReferenceEdgeRecord(value.edge, {projectId: store.projectId}) || Object.hasOwn(value, 'detached') && value.detached !== true) deny('invalid');
            } else if (table === 'previs_requests') {if (!isPrevisNodeRecord(value)) deny('invalid');}
            else if (table === 'mutation_requests') {
              if (!isLocalMutationResponse(row.operation, originalInput, value, {projectId: store.projectId})) deny('invalid');
              const kind = String(row.operation).startsWith('node.') ? 'nodes' : row.operation === 'shot.reorder' ? 'projects' : 'shots';
              content(kind, value, source);
            } else if (table === 'asset_annotation_requests') {if (!isAssetAnnotationResponse(value)) deny('invalid');}
            else if (table === 'asset_disposition_requests') {if (!isAssetDispositionResponse(value)) deny('invalid');}
            else if (table === 'asset_range_requests') {if (!isSourceRangeResponse(value)) deny('invalid');}
            else if (table === 'image_requests') {if (!isImageMutationResponse(row.operation, originalInput, value)) deny('invalid');}
            else if (table === 'frame_requests') {if (!isFrameMutationResponse(row.operation, originalInput, value)) deny('invalid');}
            else if (table === 'scene_requests') {if (!isSceneMutationResponse(row.operation, originalInput, value)) deny('invalid');}
            else if (table === 'subject_requests') {if (!isSubjectMutationResponse(row.operation, originalInput, value)) deny('invalid');}
            else if (table === 'subject_variant_requests') {if (!isSubjectVariantMutationResponse(row.operation, originalInput, value)) deny('invalid');}
            else if (table === 'scene_tasks' && column === 'outcome') parseWith(sceneShotsOutcomeSchema, value);
            else deny('unsupported');
            tree(value, source);
          }
        }
      }
    }
    if (nativeHeader && !hasNativeBaseline) deny('invalid');
    if (frameTransaction) walkTimelineFormatHistory(db, store.projectId, currentTimeline, (value, _position, side) => timeline(value, `main.timeline_history.${side}Snapshot`));
    const blobs = new Map<string, number>(); let compressedBytes = 0;
    for (const row of db.prepare(`SELECT v.projectId,v.contentSequence,v.blobHash,b.profile,b.codec,b.rawBytes,b.compressedBytes,
      typeof(b.payload) AS payloadType,length(b.payload) AS payloadBytes
      FROM main.project_versions v LEFT JOIN main.project_version_blobs b ON b.hash=v.blobHash LIMIT ${limits.rows + 1}`).iterate()) {
      countRow();
      if (row.projectId !== store.projectId || typeof row.blobHash !== 'string') deny('invalid');
      if (blobs.has(row.blobHash)) {if (blobs.get(row.blobHash) !== row.contentSequence) deny('invalid'); continue;}
      if (blobs.size >= limits.versionBlobs || typeof row.rawBytes !== 'number' || row.rawBytes < 1 || typeof row.compressedBytes !== 'number' || row.compressedBytes < 1
        || (bytes += row.rawBytes) > limits.totalBytes || (compressedBytes += row.compressedBytes) > limits.compressedVersionBytes) deny('limit');
      if (row.payloadType !== 'blob' || row.payloadBytes !== row.compressedBytes) deny('invalid');
      if (row.profile !== 1 || row.codec !== 'gzip') deny('unsupported');
      const payload = db.prepare('SELECT payload FROM main.project_version_blobs WHERE hash=? AND length(payload)=?').get(row.blobHash, row.compressedBytes)?.payload;
      if (!(payload instanceof Uint8Array)) deny('invalid');
      const document = decodeProjectDocument({hash: row.blobHash, profile: row.profile, codec: row.codec, rawBytes: row.rawBytes,
        compressedBytes: row.compressedBytes, payload});
      if (document.projectId !== store.projectId || document.evidence.contentSequence !== row.contentSequence) deny('invalid');
      blobs.set(row.blobHash, document.evidence.contentSequence);
      // A recoverable content version retains the asset identity itself, even
      // when no currently visible clip or canvas node refers to it.
      if (document.tables.assets.some(asset => asset.id === assetId)) referenced('main.project_versions.assets');
      const native = Object.hasOwn(document.tables, 'timeline_clips');
      const headerRows = document.tables.timelines;
      if (native && headerRows.length > 1) deny('invalid');
      const header = native ? headerRows[0] : undefined;
      const versionHeader = header ? sequenceHeader(decode(header.data, 'main.project_versions.timelines'), header.id) : undefined;
      for (const [table, saved] of Object.entries(document.tables)) for (const item of saved) {
        countRow();
        const source = `main.project_versions.${table}`;
        if (table === 'timelines' && native) continue;
        if (Object.hasOwn(sequenceProjectCells, table)) {
          if (!versionHeader) deny('invalid');
          const raw = table === 'sequence_sync_state' ? item.baseline : item.data;
          sequenceCell(table, item, decode(raw, source), source, versionHeader, document.projectFormatVersion);
          continue;
        }
        if (typeof item.data === 'string') {
          const archivedShot = table === 'shots' && (native || document.projectFormatVersion === FORMAT4_PROJECT_SCHEMA_VERSION) && typeof item.archivedAt === 'string';
          content(table, decode(item.data, source), source, item.id, archivedShot, native);
        }
      }
    }
    return clear;
  } catch (error) {
    if (error instanceof Refusal) return error.result;
    // V5 preserves format-1 blobs byte-for-byte but deliberately offers no
    // business restore decoder for them. Preservation is not proof that their
    // old business rows can be safely inspected as today's media semantics.
    if (object(error) && error.code === 'PROJECT_VERSION_SNAPSHOT_UNSUPPORTED') return {status: 'unproven', reason: 'unsupported'};
    // SQL corruption, malformed JSON and unsupported retained contracts never
    // become evidence of absence. No repair or observer runs on this path.
    return {status: 'unproven', reason: 'invalid'};
  }
}

/** Read-only preview uses the same snapshot as transactional compensation.
 * Never commit or roll back a transaction that belongs to the caller. */
export function readMioProjectImportDependencies(store: ProjectStore, assetId: string): MioProjectImportDependencyResult {
  assertProjectStore(store);
  const db: DatabaseSync = store.db, outer = db.isTransaction;
  if (!outer) db.exec('BEGIN DEFERRED');
  try {
    const result = readMioProjectImportDependenciesInside(store, assetId);
    if (!outer) db.exec(result.status === 'unproven' ? 'ROLLBACK' : 'COMMIT');
    return result;
  } catch (error) {if (!outer && db.isTransaction) db.exec('ROLLBACK'); throw error;}
}
