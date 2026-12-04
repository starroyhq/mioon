import type {HookSlot,ElementProps} from './helpers/strict-timeline-audio-harness-types.ts';
type PreviewTree=PreviewNode|string|number|boolean|null|undefined|PreviewTree[];
interface PreviewNode{type:unknown;props:ElementProps&{ref:{current:unknown};src:unknown;onPlay(...args:unknown[]):unknown;onPlaying(...args:unknown[]):unknown;onLoadedMetadata(...args:unknown[]):unknown};children:PreviewTree[]}
type FormalRecord={id:string;status:string;url?:string;assetId?:string}|null;
import type {ElementModule} from './helpers/strict-timeline-audio-harness-types.ts';
import type {ElementTree} from './helpers/strict-timeline-audio-harness-types.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { translate } from '../packages/i18n/src/index.ts';
import { mediaUrl } from '../apps/web/src/api.ts';
import {projectMediaPath} from '../packages/contracts/src/project-file.ts';
const code = transformSync(readFileSync(new URL('../apps/web/src/ExportPreview.tsx', import.meta.url), 'utf8'), { loader: 'tsx', format: 'cjs' }).code;
const mediaGateCode = transformSync(readFileSync(new URL('../apps/web/src/project-media-read-gate.tsx', import.meta.url), 'utf8'), {loader: 'tsx', format: 'cjs'}).code;
function harness(locale = 'en') {
  const hooks:HookSlot[] = [], pending:(()=>void)[] = [], events = new Map(); let cursor = 0, tree:PreviewTree, ownerCalls = 0, registered: (() => unknown)|null,workflowStep=1,formal:{record:FormalRecord;enabled:boolean;awaitingRecovery:boolean;projectId?:string|null}={record:null,enabled:false,awaitingRecovery:false};
  const document = { visibilityState: 'visible', addEventListener: (key: unknown, value: unknown) => events.set(key, value), removeEventListener: (key: unknown) => events.delete(key) };
  const window = { addEventListener: (key: unknown, value: unknown) => events.set(key, value), removeEventListener: (key: unknown) => events.delete(key) };
  const effect = (fn:()=>void|(()=>void), deps: unknown[]) => {
    const index = cursor++, old = hooks[index];
    if (!old || !deps || deps.some((value: unknown, at:number) => value !== old.deps?.[at])) pending.push(() => { old?.cleanup?.(); hooks[index] = { deps, cleanup: fn() }; });
  };
  const react = { createElement: (type: unknown, props:Record<string,unknown>|null,...children:PreviewTree[]) => ({ type, props: props || {}, children }), Fragment: 'fragment',
    createContext<T>(value: T) {return {Provider: 'provider', value};}, useContext<T>(context: {value: T}): T {return context.value;},
    useRef(initial: unknown) { const index = cursor++; return hooks[index] ||= { current: initial }; },
    useState(initial: unknown) { const index = cursor++; hooks[index] ||= { value: initial }; return [hooks[index].value, (next: unknown) => { hooks[index].value = typeof next === 'function' ? next(hooks[index].value) : next; }]; },
    useEffect: effect, useLayoutEffect: effect };
  // These player tests mount without an application media Provider. Execute
  // its real default context instead of inventing a verified readable gate.
  const mediaGate = {exports: {}} as {exports: typeof import('../apps/web/src/project-media-read-gate.tsx')};
  Function('module', 'exports', 'require', mediaGateCode)(mediaGate, mediaGate.exports, (name: string) => {
    if (name === 'react') return react;
    assert.equal(name, './project-file/MediaStatus.tsx'); return {MediaStatusBadge: 'badge', MediaStatusNote: 'note'};
  });
  assert.equal(mediaGate.exports.useProjectMediaReadGate(), null);
  const module={exports:{}} as {exports:{default(props:Record<string,unknown>):PreviewTree}};
  Function('module', 'exports', 'require', 'document', 'window', code)(module, module.exports, (name: string) => name === 'react' ? react : name === './project-media-read-gate.tsx' ? mediaGate.exports : name.includes('I18nProvider') ? { useI18n: () => ({ t: (key: unknown, params: { readonly [x: string]: string|number; }) => (translate as (locale:Parameters<typeof translate>[0],key:Parameters<typeof translate>[1],params?:Readonly<Record<string,string|number>>)=>string)((locale as unknown as Parameters<typeof translate>[0]), (key as unknown as Parameters<typeof translate>[1]), params) }) } : name.endsWith('ExportWorkflow.tsx')?{useExportWorkflowStep:()=>workflowStep,useExportWorkflowMedia:()=>formal}:name.includes('button') ? { Button: 'button' } : name === './api.ts' ? { mediaUrl } : { __esModule: true, default: 'summary' }, document, window);
  const find = (node: PreviewTree, predicate: (node:PreviewNode)=>boolean) :PreviewNode|null => {
    if (!node || typeof node !== 'object') return null;
    if (predicate((node as PreviewNode))) return (node as PreviewNode);
    for (const child of (Array.isArray(node) ? node : (node as PreviewNode).children || [])) { const result = find(child, predicate); if (result) return result; }
    return null;
  };
  let element: { src: unknown; paused?: boolean; pauseCount?: number; playCount?: number; currentTime?: number; duration?: number; play?: () => Promise<void>; pause?: () => void; getAttribute?: () => unknown; }|null = null;
  const props = { result: { phase: 'succeeded', record: { id: 'exact-export', snapshot: {} }, stale: false, url: projectMediaPath('f1000000-0000-4000-8000-000000000001','f1000000-0000-4000-8000-000000000002') + '?preview=1&exportId=exact-export' }, visible: true,
    canSelect: true, canGenerate: true, canCheck: true, onCheck() {}, onSelect() {}, onGenerate() {}, onRangeChange() {}, rangeDraft: null, preflightState: null,
    onBeforePlay: () => ownerCalls++, onRegisterMediaPause(pause:()=>unknown) { registered = pause; return () => { registered = null; }; } };
  function render(patch = {}) {
    Object.assign(props, patch); cursor = 0; tree = module.exports.default(props);
    const video = find(tree, (node: PreviewNode) => node.type === 'video');
    if (video) {
      if (!element || element.src !== video.props.src) element = { src: video.props.src, paused: true,pauseCount:0,playCount:0,currentTime:0,duration:10,play(){this.paused=false;this.playCount!++;return Promise.resolve();}, pause() { this.paused=true;this.pauseCount!++; }, getAttribute() { return this.src; } };
      video.props.ref.current = element;
    } else if (hooks[0]) hooks[0].current = null;
    while (pending.length) pending.shift()!();
    return video;
  }
  return { render, props,setWorkflow(step:number,record:FormalRecord=null,enabled=false,projectId:string|null=null,awaitingRecovery=false){workflowStep=step;formal={record,enabled,projectId,awaitingRecovery};}, find:(predicate:(node:PreviewNode)=>boolean) => find(tree, predicate), ownerCalls: () => ownerCalls, element: () => element, document, events, pause: () => registered?.(), unmount: () => { hooks.forEach(hook => hook.cleanup?.()); hooks[0].current = null; } };
}
test('actual TSX guards both play events and reciprocal pause without autoplay', () => {
  const h = harness(), video = h.render(), element = h.element();
  assert.equal(video!.props.autoPlay, undefined);
  video!.props.onPlay({ currentTarget: element }); video!.props.onPlaying({ currentTarget: element }); assert.equal(h.ownerCalls(), 2);
  h.pause(); assert.ok((element!.paused as unknown as number)>0);
  const detached = { pauseCount: 0, pause() { this.pauseCount++; }, getAttribute() { return element!.src; } };
  video!.props.onPlaying({ currentTarget: detached }); assert.equal(detached.pauseCount, 1); assert.equal(h.ownerCalls(), 2);
  h.unmount();
});
test('late events cannot restart hidden, stale, background or unmounted media', () => {
  for (const mode of ['hidden', 'stale', 'background', 'unmounted']) {
    const h = harness(), video = h.render(), element = h.element();
    if (mode === 'hidden') h.render({ visible: false });
    if (mode === 'stale') h.render({ result: { ...h.props.result, stale: true, url: null } });
    if (mode === 'background') { h.document.visibilityState = 'hidden'; h.events.get('visibilitychange')(); }
    if (mode === 'unmounted') { h.unmount(); }
    video!.props.onPlaying({ currentTarget: element }); assert.equal(h.ownerCalls(), 0, mode); assert.ok((element!.paused as unknown as number)>0, mode);
  }
});
test('all four locales render the player without explanatory disclosures', () => {
  for (const locale of ['zh-Hans', 'zh-Hant', 'en', 'ja']) {
    const h = harness(locale); let generated = 0, changed = 0;
    const video = h.render({ onGenerate: () => generated++, onRangeChange: () => changed++ }); assert.ok(video);
    assert.equal(h.find((node: PreviewNode) => node.props?.['data-testid'] === 'export-preview-details'), null);
    assert.equal(generated, 0); assert.equal(changed, 0);
    h.unmount();
  }
});


test('step-specific preview never labels a sample as a running or completed formal output',()=>{
 const h=harness();h.setWorkflow(4,{id:'formal',status:'running'},false);assert.equal(h.render(),null);
 // The formal output plays at its project's address, never at the stored url.
 const formalProject='f0000000-0000-4000-8000-000000000001',formalAsset='f0000000-0000-4000-8000-000000000002';
 h.setWorkflow(5,{id:'formal',status:'succeeded',url:'/media/formal-immutable-output',assetId:formalAsset},true,formalProject);let video=h.render();assert.equal(video!.props.src,`/api/projects/${formalProject}/media/${formalAsset}`);assert.equal(video!.props.controls,undefined);assert.equal(video!.props.autoPlay,undefined);
 h.setWorkflow(5,{id:'formal',status:'succeeded',url:'/media/formal-immutable-output',assetId:formalAsset},false,formalProject);assert.equal(h.render(),null,'held output cannot borrow the sample URL');h.unmount();
});

test('unconfirmed export preview displays only the shared recovery status until a receipt is found', () => {
  const h = harness('zh-Hans');
  const title = () => h.find(node => node.type === 'h3')?.children;
  h.setWorkflow(3);
  assert.ok(h.render(), 'review can show the existing sample while prepare is in flight');
  assert.deepEqual(title(), ['样片预览']);

  h.setWorkflow(4, null, false, null, true);
  assert.equal(h.render(), null, 'recovery cannot borrow the existing sample');
  assert.deepEqual(title(), ['导出结果待确认']);
  assert.equal(h.find(node => node.type === 'section')?.props['aria-label'], '导出结果待确认');
  assert.equal(h.find(node => node.type === 'p' || node.type === 'output' ||
    node.props?.['data-testid'] === 'export-preview-play' ||
    node.type === 'input' && node.props.type === 'range'), null);

  h.setWorkflow(4);
  h.render();
  assert.deepEqual(title(), ['样片预览'], 'cleared recovery must not claim encoding while the step resets');

  h.setWorkflow(4, {id: 'checked-receipt', status: 'running'});
  h.render();
  assert.deepEqual(title(), ['编码预览']);
  assert.deepEqual(h.find(node => node.type === 'p')?.children, ['正在编码']);
  h.unmount();
});
test('custom player controls play and seek only their exact visible media owner',async()=>{
 const h=harness();let video=h.render(),element=h.element();video!.props.onLoadedMetadata({currentTarget:element});h.render();
 const play=h.find((node: PreviewNode)=>node.props?.['data-testid']==='export-preview-play');play!.props.onClick();await Promise.resolve();assert.equal(element!.playCount,1);
 const seek=h.find((node: PreviewNode)=>node.type==='input'&&node.props?.type==='range');seek!.props.onChange({currentTarget:{value:'3.2'}});assert.equal(element!.currentTime,3.2);
 h.render({visible:false});play!.props.onClick();seek!.props.onChange({currentTarget:{value:'9'}});assert.equal(element!.playCount,1);assert.equal(element!.currentTime,3.2);h.unmount();
});

test('all three review steps expose a real empty-player action and one compact range row', async () => {
  for (const locale of ['zh-Hans', 'zh-Hant', 'en', 'ja']) {
    for (const step of [1, 2, 3]) {
      const h = harness(locale), calls: ("generate")[] = [];
      h.setWorkflow(step);
      h.render({ result: { phase: 'idle', record: null, stale: false, url: null }, onGenerate: () => { calls.push('generate'); } });
      assert.deepEqual((calls as unknown), [], `${locale}/${step}: mounting is passive`);
      const empty = h.find((node: PreviewNode) => node.props?.['data-testid'] === 'export-preview-empty-generate');
      const range = h.find((node: PreviewNode) => node.props?.['data-testid'] === 'export-preview-range-controls');
      const generate = h.find((node: PreviewNode) => node.props?.['data-testid'] === 'export-preview-generate');
      assert.ok(empty); assert.equal(empty.props.disabled, false); assert.ok(range); assert.ok(generate);
      await empty.props.onClick();
      assert.deepEqual(calls, ['generate']);
      h.render();
      await h.find((node: PreviewNode) => node.props?.['data-testid'] === 'export-preview-generate')!.props.onClick();
      assert.deepEqual(calls, ['generate', 'generate']);
      h.unmount();
    }
  }
});

test('sample generation is single-flight and old actions lose authority after visibility or step changes', async () => {
  const h = harness(), calls: ("generate")[] = []; let resolve;
  const pending = new Promise(done => { resolve = done; });
  h.render({ result: { phase: 'idle', record: null, stale: false, url: null }, onGenerate: () => { calls.push('generate'); return pending; } });
  const empty = h.find((node: PreviewNode) => node.props?.['data-testid'] === 'export-preview-empty-generate');
  const range = h.find((node: PreviewNode) => node.props?.['data-testid'] === 'export-preview-generate');
  const first = empty!.props.onClick(); await range!.props.onClick();
  assert.deepEqual(calls, ['generate'], 'two controls share one admission flight');
  h.render({ visible: false }); await empty!.props.onClick(); assert.equal(calls.length, 1);
  resolve!(); await first;
  h.render({ visible: true });
  const retained = h.find((node: PreviewNode) => node.props?.['data-testid'] === 'export-preview-empty-generate');
  h.setWorkflow(4, { id: 'formal', status: 'running' }, false); h.render();
  await retained!.props.onClick();
  assert.equal(calls.length, 1, 'a review action cannot generate after a formal task replaces it');
  assert.equal(h.find((node: PreviewNode) => node.props?.['data-testid'] === 'export-preview-empty-generate'), null);
  h.unmount();
});

test('checking, a running sample, unknown outcome and disabled admission cannot dispatch a new sample', async () => {
  for (const patch of [
    { preflightState: { phase: 'checking' } },
    { result: { phase: 'running', record: null, stale: false, url: null } },
    { result: { phase: 'unknown', record: null, stale: false, url: null } },
    { canGenerate: false },
    { visible: false },
  ]) {
    const h = harness(); let calls = 0;
    h.render({ result: { phase: 'idle', record: null, stale: false, url: null }, onGenerate: () => { calls++; }, ...patch });
    const generate = h.find((node: PreviewNode) => node.props?.['data-testid'] === 'export-preview-generate');
    assert.equal(generate!.props.disabled, true);
    await generate!.props.onClick(); assert.equal(calls, 0); h.unmount();
  }
  const h = harness();
  h.render({ preflightState: { phase: 'error' } });
  assert.equal(h.find((node: PreviewNode) => node.props?.['data-testid'] === 'export-preview-details'), null, 'no explanatory disclosure is rendered');
  h.unmount();
});

test('sample completion wording uses the normal export term in every locale', () => {
  for (const locale of ['zh-Hans', 'zh-Hant', 'en', 'ja'] as const) {
    const text = (translate as (locale: Parameters<typeof translate>[0], key: Parameters<typeof translate>[1]) => string)(locale, 'export.sample.phase.succeeded');
    assert.doesNotMatch(text, /试导出|試導出|導出/, `${locale}: ${text}`);
  }
  assert.equal((translate as (locale: Parameters<typeof translate>[0], key: Parameters<typeof translate>[1]) => string)('zh-Hant', 'export.sample.phase.succeeded'), '樣片匯出完成');
});

test('a failed formal export preview states that it did not finish instead of claiming to encode', () => {
  for (const locale of ['zh-Hans', 'zh-Hant', 'en', 'ja'] as const) {
    const h = harness(locale);
    h.setWorkflow(4, { id: 'failed-export', status: 'failed' }, false);
    h.render();
    const section = h.find((node: PreviewNode) => node.props?.['data-testid'] === 'export-preview');
    assert.ok(section, locale);
    assert.equal(section!.props['aria-label'], translate(locale, 'redesign.export.failedPreview'));
    const help = h.find((node: PreviewNode) => node.type === 'p' && JSON.stringify(node.children).includes(translate(locale, 'redesign.export.failedPreviewHelp').slice(0, 8)));
    assert.ok(help, `${locale}: failed preview help`);
    assert.doesNotMatch(JSON.stringify(help!.children), /正在編碼|正在编码|Encoding/);
    h.unmount();
  }
});
