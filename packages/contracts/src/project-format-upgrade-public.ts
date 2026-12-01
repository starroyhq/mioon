import {z} from 'zod';
import type {OperationEffect} from './operation-effects.ts';
import {projectFormatUpgradePreviewSchema, projectFormatUpgradeStatusInputSchema} from './project-format-upgrade.ts';

export const projectFormatUpgradeOperation = 'project.format.upgrade';
export const projectFormatUpgradeReadOperation = 'project.format.upgrade.get';

const lookup = projectFormatUpgradeStatusInputSchema;
const confirm = lookup.extend({
  preview: projectFormatUpgradePreviewSchema.describe('The exact formatUpgrade preview from the rejected edit.'),
  confirm: z.literal(true).describe('Set only after the user explicitly approves the irreversible upgrade.'),
}).superRefine(({projectId, preview}, context) => {
  if (preview.projectId !== projectId || preview.projectVersion !== 5 || preview.targetProjectVersion !== 6) {
    context.addIssue({code: z.ZodIssueCode.custom, message: 'Expected an upgrade preview for this project.', path: ['preview']});
  }
});

/** Explicit CLI and MCP operations. Mio upgrades through its own approval. */
export const projectFormatUpgradePublicSchemas = {
  [projectFormatUpgradeOperation]: confirm,
  [projectFormatUpgradeReadOperation]: lookup,
};
export type ProjectFormatUpgradePublicOperation = keyof typeof projectFormatUpgradePublicSchemas;
export const isProjectFormatUpgradePublicOperation = (operation: string): operation is ProjectFormatUpgradePublicOperation =>
  Object.hasOwn(projectFormatUpgradePublicSchemas, operation);

export const projectFormatUpgradePublicDescriptions = {
  [projectFormatUpgradeOperation]: '升级前会自动备份。升级不可撤销，Mioon 0.5 及更早版本将无法打开此项目。先询问用户，确认后传入原预览。结果不明时查询原请求。',
  [projectFormatUpgradeReadOperation]: '用原请求 ID 查看项目格式升级结果。响应不明时查询原回执。',
};

const read: Readonly<OperationEffect> = Object.freeze({
  readOnly: true, idempotent: true, destructive: false, openWorld: false,
  databaseWrite: false, fileWrite: false, externalIO: false, localProcess: false, paidGeneration: false,
  notes: 'Reads the retained result of a single project format upgrade by its original request ID.',
});
export const projectFormatUpgradePublicEffects: Readonly<Record<ProjectFormatUpgradePublicOperation, Readonly<OperationEffect>>> = Object.freeze({
  [projectFormatUpgradeOperation]: Object.freeze({
    ...read, readOnly: false, destructive: true, databaseWrite: true, fileWrite: true,
    notes: 'Backs up and irreversibly upgrades one reviewed project. Ask the user for explicit confirmation first. Query the original request ID if the response is unknown.',
  }),
  [projectFormatUpgradeReadOperation]: read,
});
