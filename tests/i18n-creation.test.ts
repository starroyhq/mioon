import {testEnv} from './helpers/test-env.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { LOCALES, translate, renderMessage, validateCatalogs } from '../packages/i18n/src/index.ts';
import { creationMessages } from '../packages/i18n/src/catalogs/creation.ts';
import { imageTaskLabelDescriptor, imageTaskMessageDescriptor, imageInputIssue, imageInputIssueDescriptor } from '../apps/web/src/image-generation.ts';
import { jobStatusDescriptor, taskErrorDescriptor, generationFailureDescriptor, safeTaskErrorCode, providerDisplayName, videoJobConnection } from '../apps/web/src/creation-i18n.ts';
import { providerAvailabilityDescriptor, generationInputIssueDescriptor } from '../apps/web/src/generation-settings.ts';

test('creation catalog has complete four-language templates with exact placeholder parity', () => {
  assert.deepEqual(validateCatalogs(creationMessages), []);
  for (const [key, entry] of Object.entries(creationMessages)) {
    const base = entry['zh-Hans'];
    const templates = typeof base === 'string' ? [base] : Object.values(base);
    const params = Object.fromEntries(templates.flatMap(template => [...template.matchAll(/\{(\w+)\}/g)].map(match => [match[1], 2])));
    if (typeof base !== 'string') params.count = 2;
    for (const locale of LOCALES) { assert.ok(translate(locale, key as never, params as never).length); assert.doesNotMatch(translate(locale, key as never, params as never), /\{\w+\}/); }
  }
});

test('creation diagnostics map only stable codes, handle prototype-shaped codes, and preserve original DTOs', () => {
  const original = { phase: 'output_review_required', status: 'succeeded', error: { code: 'NETWORK_ERROR', message: 'private provider text', details: { secret: 'not for UI' } }, snapshot: { prompt: '用户原文 / user <script> / 日本語' } };
  const before = JSON.stringify(original);
  const descriptors = [jobStatusDescriptor(original), taskErrorDescriptor(original.error), imageTaskLabelDescriptor('outcome_unknown'), imageTaskMessageDescriptor('outcome_unknown')];
  for (const locale of LOCALES) for (const descriptor of descriptors) { const rendered = renderMessage(locale, descriptor); assert.ok(rendered); assert.doesNotMatch(rendered, /private provider|secret|<script>/); }
  assert.equal(JSON.stringify(original), before);
  assert.equal(safeTaskErrorCode(original.error), 'NETWORK_ERROR');
  const outputFailure = imageTaskMessageDescriptor('failed', 'IMAGE_OUTPUT_RECOVERY_FAILED');
  assert.equal(outputFailure?.key, 'image.state.outputRecoveryFailed');
  assert.match(renderMessage('zh-Hans', outputFailure), /文件身份.*文件已保留.*无法恢复/);
  const companionConflict = { code: 'OUTPUT_COMPANION_CONFLICT' };
  for (const locale of LOCALES) {
    const expected = translate(locale, 'redesign.export.failure.companionConflict');
    assert.equal(renderMessage(locale, imageTaskMessageDescriptor('failed', companionConflict.code)), expected);
    assert.equal(renderMessage(locale, taskErrorDescriptor(companionConflict)), expected);
    assert.equal(renderMessage(locale, generationFailureDescriptor(companionConflict)), expected);
  }
  for (const code of ['__proto__', 'constructor', 'toString', 'Raw private body with spaces']) {
    assert.equal(imageTaskLabelDescriptor(code).key, 'image.state.statusUnconfirmed');
    assert.equal(imageTaskMessageDescriptor(code), null); assert.equal(safeTaskErrorCode({ code }), null);
  }
});

test('video connection diagnostics require the safe structured payload and an active credential phase', () => {
  const legacy = {status: 'running', phase: 'connection_required', error: {code: 'VIDEO_CREDENTIAL_UNAVAILABLE', message: 'UNTRUSTED_PRIVATE_MESSAGE'}};
  const diagnostic = {kind: 'video_credential', cause: 'VIDEO_SETTINGS_STORAGE_UNAVAILABLE', recovery: 'automatic'};
  const invalid = [
    {...diagnostic, cause: 'UNTRUSTED_PRIVATE_DIAGNOSTIC'},
    {...diagnostic, recovery: 'user_action'},
    {...diagnostic, privateText: 'UNTRUSTED_PRIVATE_DIAGNOSTIC'},
    {...diagnostic, kind: 'http'},
  ];
  for (const value of invalid) {
    const display = videoJobConnection({...legacy, error: {...legacy.error, diagnostic: value}});
    assert.equal(display?.detail?.key, 'tasks.error.videoConnectionUnclassified');
    assert.equal(display?.diagnosticCode, legacy.error.code);
    assert.equal(display?.result, null);
    assert.equal(display?.requiresAction, false);
  }
  const job = {...legacy, phase: 'connection_retrying', error: {...legacy.error, diagnostic}};
  const original = structuredClone(job);
  const waiting = videoJobConnection(job);
  assert.equal(waiting?.status.key, 'tasks.status.videoSecretStoreWaiting');
  assert.equal(waiting?.detail, null);
  assert.equal(waiting?.canCheckAgain, false);
  assert.equal(waiting?.diagnosticCode, 'VIDEO_SETTINGS_STORAGE_UNAVAILABLE');
  const oldUnavailable = {...diagnostic, cause: 'VIDEO_CREDENTIAL_UNAVAILABLE'};
  const unavailable = videoJobConnection({...job, error: {...legacy.error, diagnostic: oldUnavailable}});
  assert.equal(unavailable?.requiresAction, true);
  assert.equal(unavailable?.detail?.key, 'tasks.error.videoCredentialUnavailable');
  assert.equal(unavailable?.storageBlocked, false);
  assert.deepEqual(job, original);
  assert.equal(videoJobConnection({...job, phase: 'polling'}), null);
  assert.equal(videoJobConnection({...job, status: 'cancelled'}), null);
  assert.equal(jobStatusDescriptor({...job, status: 'succeeded'}).key, 'tasks.status.succeeded');
});

test('validation display sidecars preserve the old validation decision without translating or mutating drafts', () => {
  for (const prompt of ['', '  ', 'line 1\n日本語\t原文', 'x\u0000y', 'x'.repeat(17000)]) {
    const draft = { name: 'Exact original name', prompt }, before = JSON.stringify(draft);
    assert.equal(Boolean(imageInputIssueDescriptor(draft)), Boolean(imageInputIssue(draft))); assert.equal(JSON.stringify(draft), before);
  }
});

test('generation provider display ignores backend translated labels and instructions', () => {
  for (const id of ['mock', 'runway', 'ark', 'veo', 'minimax', 'vidu']) for (const locale of LOCALES) {
    const t = ((key: string, params?: Record<string, unknown>) => translate(locale, key as never, params as never)) as never;
    const provider = { id, name: 'INJECTED DISPLAY', configured: false, enabled: false };
    assert.equal(providerDisplayName(provider, t), providerDisplayName({ id }, t));
    assert.doesNotMatch(renderMessage(locale, providerAvailabilityDescriptor(provider)), /INJECTED DISPLAY/);
  }
});

test('creation renderer text and lifecycle dependencies are locale-safe', () => {
  for (const filename of ['AgentWorkspace.tsx', 'ImageGeneration.tsx', 'ComfyImageDetails.tsx', 'GenerationInputSummary.tsx', 'ProviderSettings.tsx', 'TaskCenter.tsx', 'TaskWorkspace.tsx', 'PendingSubmission.tsx']) {
    const source = readFileSync(new URL(`../apps/web/src/${filename}`, import.meta.url), 'utf8');
    const ast = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, filename.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.JSX);
    const visit = (node: ts.Node) => {
      if (ts.isJsxText(node) || ts.isStringLiteralLike(node)) assert.doesNotMatch(node.text, /[\u3400-\u9fff]/, filename);
      if (ts.isCallExpression(node) && ['useEffect', 'useLayoutEffect', 'useMemo'].includes(node.expression.getText(ast))) {
        const deps = node.arguments[1]; if (deps) assert.doesNotMatch(deps.getText(ast), /\blocale\b|\bt\b|\brenderMessage\b/, filename);
      }
      ts.forEachChild(node, visit);
    };
    visit(ast); assert.doesNotMatch(source, /key=\{locale\}/);
  }
});


test('first/last-frame validation retains specific guidance from stable issue code and path', () => {
  const first = '11111111-1111-4111-8111-111111111111', tail = '22222222-2222-4222-8222-222222222222';
  const provider = { id: 'ark', configured: true, enabled: true };
  const missing = generationInputIssueDescriptor({ referenceAssetIds: [], lastFrameAssetId: tail }, provider, '', [], 'image');
  const same = generationInputIssueDescriptor({ referenceAssetIds: [first], lastFrameAssetId: first }, provider, '', [], 'image');
  assert.equal((missing as {key: string}).key, 'generation.frame.tailNeedsFirst'); assert.equal((same as {key: string}).key, 'generation.frame.distinctFrames');
  assert.match(renderMessage('zh-Hans', missing), /尾帧必须与一张首帧/); assert.match(renderMessage('zh-Hans', same), /首尾帧须使用不同素材/);
  for (const locale of LOCALES) { assert.ok(renderMessage(locale, missing)); assert.ok(renderMessage(locale, same)); }
});

test('actual provider renders creation details in all four locales', async () => {
  const { execFileSync } = await import('node:child_process');
  const { dirname, resolve } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const source = `
    import React from 'react';
    import { renderToStaticMarkup } from 'react-dom/server.browser';
    import { I18nProvider, createLanguageStore } from './i18n/I18nProvider.tsx';
    import ProviderSettings from './ProviderSettings.tsx';
    import { ComfyImageTaskDetails } from './ComfyImageDetails.tsx';
    import TaskWorkspace from './TaskWorkspace.tsx';
    export async function renderAll() {
      const result = {};
      const provider = { id: 'mock', name: 'UNTRUSTED BACKEND LABEL', mock: true, status: 'available', models: ['fixed-model-id'], configured: true, enabled: true };
      for (const locale of ['zh-Hans', 'zh-Hant', 'en', 'ja']) {
        const store = createLanguageStore({ systemLanguages: [locale] });
        await store.setPreference(locale);
        result[locale] = renderToStaticMarkup(<I18nProvider store={store}>
          <ProviderSettings providers={[provider]} provider={provider} model="fixed-model-id" onChange={() => { throw Error('Render must not select a provider'); }} />
          <ComfyImageTaskDetails task={{model:'fixed-model-id'}} review={null} remoteState={{remote:{state:'submission_unknown'},observation:{state:'interrupted'}}} />
          <TaskWorkspace activeCount={1}><p>request-id-unchanged</p></TaskWorkspace>
        </I18nProvider>);
        store.dispose();
      }
      return result;
    }
  `;
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  // The browser SSR build creates a MessageChannel. Isolate it like the existing
  // renderer tests so a successful read-only render cannot retain the test worker.
  const script = `
    import { build } from 'esbuild';
    const { outputFiles } = await build({ stdin: { contents: ${JSON.stringify(source)}, loader: 'tsx', resolveDir: ${JSON.stringify(resolve(root, 'apps/web/src'))} }, bundle: true, format: 'esm', platform: 'browser', write: false, loader: { '.css': 'empty' }, define: { 'process.env.NODE_ENV': '\"production\"' }, logLevel: 'silent' });
    const fixture = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
    process.stdout.write(JSON.stringify(await fixture.renderAll())); process.exit(0);
  `;
  const rendered = JSON.parse(execFileSync(process.execPath, ['--input-type=module'], { env: testEnv(), cwd: root, input: script, encoding: 'utf8', timeout: 30_000 }));
  for (const locale of LOCALES) {
    const html = rendered[locale];
    for (const key of ['generation.provider.provider', 'generation.provider.simulationWarning', 'image.comfy.details.observationScope', 'tasks.workspace.heading']) assert.ok(html.includes(translate(locale, key as never)), `${locale}/${key}`);
    assert.ok(html.includes('request-id-unchanged')); assert.ok(html.includes('fixed-model-id'));
    assert.doesNotMatch(html, /<script|UNTRUSTED BACKEND LABEL/);
  }
});
