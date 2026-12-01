import {z} from 'zod';
import {isNormalizedAbsolutePath} from './media-reference.ts';
import {PROJECT_FILE_EXTENSION, projectIdSchema} from './project-file.ts';
import {PROJECT_NAME_MAX_LENGTH, projectNameProblem} from './project-name.ts';
import {recentProjectSchema} from './project-registry.ts';
import type {RecentProject} from './project-registry.ts';
import type {ProjectEntriesResponse} from './project-entry.ts';
import {projectAdoptCopyInputSchema, projectCopyInputSchema, projectCopySourceSchema} from './project-copies.ts';
import type {ProjectCopyInput, ProjectCopyResponse, ProjectCopyToInput, ProjectTemplateInput} from './project-copies.ts';
import type {ProjectDeleteInput, ProjectDeleteResponse} from './project-lifecycle.ts';
import type {z as Zod} from 'zod';
import type {NativeAssetMediaPort} from './asset-media-native.ts';
import {timelineFpsSchema} from './timeline-fps.ts';
import type {NativeFcpExportControlPort} from './project-entry-control.ts';
export type {NativeFcpExportControlPort} from './project-entry-control.ts';
import {projectFormatReadOnlyViewSchema, projectFormatUpgradePreviewSchema, projectFormatUpgradeActionSchema,
  projectFormatUpgradeConfirmSchema, projectFormatUpgradeStatusInputSchema} from './project-format-upgrade.ts';
import type {ProjectFormatReadOnlyView, ProjectFormatUpgradeProgress, ProjectFormatUpgradeStatus} from './project-format-upgrade.ts';

/** Trusted utility control payloads, not HTTP/renderer messages. The main
 * process generates opaque UUID window owners; these are not BrowserWindow's
 * numeric IDs. Instance ownership belongs to the port's server closure. */
const windowId = z.string().uuid();
const absolutePath = z.string().min(1).max(4096).refine(isNormalizedAbsolutePath, 'Use a normalized absolute path.');
export const projectEntryCreateInputSchema = z.object({
  name: z.string().min(1).max(PROJECT_NAME_MAX_LENGTH).refine(name => projectNameProblem(name) === null, 'Invalid project name.'),
  description: z.string().max(2000).optional(),
  timelinePresetId: z.enum(['portrait_1080', 'landscape_1080', 'square_1080']).optional(),
  timelineFps: timelineFpsSchema.optional(),
  parentDir: absolutePath.optional(),
  projectFile: absolutePath.refine(file => file.endsWith(PROJECT_FILE_EXTENSION), 'Choose a .mioon file.').optional(),
}).strict().refine(value => value.parentDir === undefined || value.projectFile === undefined, 'Choose one project location.');
export const projectFormatSourceSchema = z.object({
  projectFile: absolutePath,
  identity: z.object({dev:z.string().regex(/^\d+$/u),ino:z.string().regex(/^\d+$/u)}).strict(),
  preview: projectFormatUpgradePreviewSchema,
}).strict();
export const projectEntryOpenPathInputSchema = z.object({projectFile: absolutePath, windowId, deferRecent: z.literal(true).optional(), formatUpgrade: projectFormatSourceSchema.optional()}).strict();
export const projectEntryPrepareAcquireInputSchema = z.object({projectId: projectIdSchema}).strict();
export const projectEntryAcquireInputSchema = z.object({projectId: projectIdSchema, windowId, expectedProjectFile:absolutePath.optional(), deferRecent: z.literal(true).optional(), formatUpgrade: projectFormatSourceSchema.optional()}).strict();
export const projectEntryMarkOpenedInputSchema = z.object({windowId, contextId: windowId}).strict();
export const projectEntryReleaseInputSchema = z.object({windowId, closed:z.literal(true).optional()}).strict();
export const projectEntryWindowSchema = z.object({windowId, project: recentProjectSchema}).strict();
export const projectEntryWindowRevokedSchema = z.object({windowId, projectId: projectIdSchema}).strict();
/** A trusted read-only observation. File identities/stamps never reach the page. */
export const projectEntrySourceObservationSchema = z.object({
  source: projectCopySourceSchema,
  name: z.string().min(1).max(PROJECT_NAME_MAX_LENGTH),
  original: recentProjectSchema.nullable(),
}).strict();
export const projectEntryReadOnlyFormatSchema = projectFormatSourceSchema;
export const projectEntryReadOnlyFormatResultSchema = projectFormatReadOnlyViewSchema;
export const projectEntryFormatUpgradeStatusInputSchema = projectFormatUpgradeStatusInputSchema.extend({windowId, contextId: windowId});
export const projectEntryConfirmFormatUpgradeInputSchema = z.object({
  ...projectEntryFormatUpgradeStatusInputSchema.shape, preview: projectFormatUpgradePreviewSchema, action: projectFormatUpgradeActionSchema,
}).strict().refine(({windowId: _window, contextId: _context, ...input}) => projectFormatUpgradeConfirmSchema.safeParse(input).success);
export const projectEntryObserveFormatInputSchema = z.object({projectFile: absolutePath, preview: projectFormatUpgradePreviewSchema}).strict();
export type ProjectFormatSource = z.infer<typeof projectFormatSourceSchema>;
export type ProjectEntrySourceObservation = z.infer<typeof projectEntrySourceObservationSchema>;
export const projectEntrySaveAsInputSchema = projectCopyInputSchema.extend({windowId});
export const projectEntryAdoptCopyInputSchema = projectAdoptCopyInputSchema.extend({windowId});
export type ProjectEntryCreateInput = z.infer<typeof projectEntryCreateInputSchema>;
export type ProjectEntryOpenPathInput = z.infer<typeof projectEntryOpenPathInputSchema>;
export type ProjectEntryAcquireInput = z.infer<typeof projectEntryAcquireInputSchema>;
export type ProjectEntryReleaseInput = z.infer<typeof projectEntryReleaseInputSchema>;
export type ProjectEntryWindow = z.infer<typeof projectEntryWindowSchema>;
export type ProjectEntryWindowRevoked = z.infer<typeof projectEntryWindowRevokedSchema>;
export type ProjectEntrySaveAsInput = z.infer<typeof projectEntrySaveAsInputSchema>;
export type ProjectEntryAdoptCopyInput = z.infer<typeof projectEntryAdoptCopyInputSchema>;

/** No server types, SQL, caller-selected lease kinds or persisted lease IDs. */
export interface ProjectEntryControlPort {
  readonly templates?: readonly import('./project-entry-desktop.ts').ProjectDesktopTemplate[];
  readonly nativeRelink?: NativeAssetMediaPort;
  readonly nativeFcpExport?: NativeFcpExportControlPort;
  listRecent(): Promise<ProjectEntriesResponse>;
  /** Main-to-utility read of app-wide durable task activity. */
  updateActivity?(): import('./desktop-update.ts').DesktopUpdateActivity;
  create(input: ProjectEntryCreateInput): Promise<RecentProject>;
  openPath(input: ProjectEntryOpenPathInput): Promise<ProjectEntryWindow>;
  acquire(input: ProjectEntryAcquireInput): Promise<ProjectEntryWindow>;
  /** Main confirms readiness for a live window lease it opened provisionally. */
  markOpened?(input: z.infer<typeof projectEntryMarkOpenedInputSchema>): Promise<true> | true;
  /** Resolve current registration before the native volume admission; no lease. */
  prepareAcquire?(input: {projectId:string}): Promise<RecentProject>;
  /** closed is evidence from native window destruction; ordinary lease cleanup omits it. */
  release(input: ProjectEntryReleaseInput): void;
  duplicate?(input: ProjectCopyInput): Promise<ProjectCopyResponse>;
  saveAs?(input: ProjectEntrySaveAsInput): Promise<{copy: ProjectCopyResponse; window: ProjectEntryWindow}>;
  adoptCopy?(input: ProjectEntryAdoptCopyInput): Promise<{copy: ProjectCopyResponse; window: ProjectEntryWindow}>;
  copyTo?(input: ProjectCopyToInput): Promise<ProjectCopyResponse>;
  instantiateTemplate?(input: ProjectTemplateInput): Promise<ProjectCopyResponse>;
  trash?(input: ProjectDeleteInput): Promise<ProjectDeleteResponse>;
  onWindowRevoked(listener: (event: ProjectEntryWindowRevoked) => void): () => void;
  /** Read-only selected-copy observation; never a renderer-supplied stamp. */
  inspectSelectedCopy?(input: {projectFile:string}): Promise<Zod.infer<typeof projectCopySourceSchema>>;
  observeSource?(input: {projectFile:string}): Promise<ProjectEntrySourceObservation>;
  observeFormat?(input: z.infer<typeof projectEntryObserveFormatInputSchema>): Promise<ProjectFormatSource>;
  readOnlyFormat?(input: ProjectFormatSource): Promise<ProjectFormatReadOnlyView>;
  confirmFormatUpgrade?(input: z.infer<typeof projectEntryConfirmFormatUpgradeInputSchema>,
    progress?: (event: ProjectFormatUpgradeProgress) => void): ProjectFormatUpgradeStatus | Promise<ProjectFormatUpgradeStatus>;
  formatUpgradeStatus?(input: z.infer<typeof projectEntryFormatUpgradeStatusInputSchema>): ProjectFormatUpgradeStatus | Promise<ProjectFormatUpgradeStatus>;
}
