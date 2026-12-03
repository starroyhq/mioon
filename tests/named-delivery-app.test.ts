import type {DeliveryNameContext} from '../apps/web/src/export-delivery-state.ts';
type ExtractedAppFunction<S extends string>=S extends '  async function guardProjectNavigation('? (message:string)=>Promise<boolean>:S extends '  async function renderTimeline('?(purpose:string,binding?:unknown)=>Promise<unknown>:S extends '  function localDeliveryContext('?()=>LocalDeliveryContext:()=>void;
import type {LocalDeliveryClient} from '../apps/web/src/local-delivery-client.ts';
import type {LocalDeliverySupported,LocalDeliveryContext} from '../apps/web/src/local-delivery-state.ts';
import type {LocalDeliveryRenderInput} from '@mioon/contracts/local-delivery';
type DeliveryCall={[K in keyof LocalDeliveryClient]:{method:K;input:Parameters<LocalDeliveryClient[K]>[0]}}[keyof LocalDeliveryClient];
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {schemas,isTimelineMutationResponse,hasRequestNotAppliedProof} from '@mioon/contracts';
import {createLocalDeliveryController} from '../apps/web/src/local-delivery-state.ts';
import {createTimelineDeliveryNameController} from '../apps/web/src/export-delivery-state.ts';
import {createExportRangeController} from '../apps/web/src/export-range-state.ts';
import {readNativeLegacyClose} from '../apps/web/src/native-close-legacy.ts';
import {message as msg} from '../packages/i18n/src/index.ts';

import { lenientFunction, stripSourceTypes } from './helpers/eval-source.ts';
const Function = lenientFunction;
const source=readFileSync(new URL('../apps/web/src/App.tsx',import.meta.url),'utf8');
function actual<S extends string>(start:S,end: string,environment: { [s: string]: unknown; }|ArrayLike<unknown>){
 const first=source.indexOf(start),last=source.indexOf(end,first);
 assert.ok(first>=0&&last>first,'actual App function boundaries must remain present');
 return Function(...Object.keys(environment),`return (${source.slice(first,last).trim()});`)(...Object.values(environment)) as ExtractedAppFunction<S>;
}
const id='89100000-0000-4000-8000-000000000001';
const deferred=<T = unknown>()=>{let resolve!: (value?: T | PromiseLike<T>) => void;const promise=new Promise<T>(done=>{resolve=(done as (value?: T | PromiseLike<T>) => void);});return {promise,resolve};};
function nameFixture(context:DeliveryNameContext={scope:`${id}:1`,projectId:id,enabled:true}){
 let live={...context};const controller=createTimelineDeliveryNameController({getContext:()=>live});controller.setContext(live);
 return {controller,get live(){return live;},set(patch: { scope: string; projectId?: string; enabled?: boolean; }){live={...live,...patch};controller.setContext(live);},choose(value: string){return controller.choose(value,live.scope,controller.getVersion(live.scope));}};
}
function projectGuard(f: ReturnType<typeof nameFixture>,confirmation:()=>Promise<unknown>=async()=>true){
 const reference={current:{controller:f.controller}},events:(string|{message:unknown;dirty:unknown})[]=[],formatState={},settled:(string|null)[]=[];
 const guard=actual('  async function guardProjectNavigation(','  async function prepareSettingsDeparture(',{
  nativeWindow:null,clipDraftRef:{current:null},localDeliveryRef:{current:null},deliveryNameRef:reference,timelineFormatRef:{current:{controller:{getState:()=>formatState,hasUnsaved:()=>false,discardDraft:()=>events.push('discard-format')}}},
  currentProject:{current:f.live.projectId??null},settleDiscardedAgentEditingDrafts:(projectId:string|null)=>settled.push(projectId),
  guardNavigation:async(message: unknown,dirty: unknown)=>{events.push({message,dirty});return confirmation();},
 });
 return {guard,reference,events,settled};
}

test('actual project guard allows first project without a delivery draft and preserves cancelled drafts',async()=>{
 const empty=nameFixture({scope:'null:0',projectId:null,enabled:false}),first=projectGuard(empty);
 assert.equal(await first.guard('select first'),true);assert.equal((first.events[0] as {dirty:boolean}).dirty,false);
 assert.deepEqual(first.settled,[null]);
 const f=nameFixture();f.choose('版本 A');const h=projectGuard(f,async()=>false);
 assert.equal(await h.guard('discard?'),false);assert.equal(f.controller.getName(f.live.scope),'版本 A');assert.equal(f.controller.hasUnsaved(),true);
 assert.equal((h.events[0] as {dirty:boolean}).dirty,true);assert.ok(!h.events.includes('discard-format'));
 assert.deepEqual(h.settled,[]);
});

test('actual project guard rejects new typing and replacement controller during confirmation',async()=>{
 for(const replacement of [false,true]){
  const f=nameFixture();f.choose('版本 A');const wait=deferred(),h=projectGuard(f,()=>wait.promise);
  const result=h.guard('discard?');
  if(replacement)h.reference.current={controller:nameFixture().controller};else f.choose('更新的草稿');
  wait.resolve!(true);assert.equal(await result,false);assert.ok(!h.events.includes('discard-format'));
  assert.deepEqual(h.settled,[]);
  assert.equal(f.controller.hasUnsaved(),true);
 }
});

function renderHarness(f: ReturnType<typeof nameFixture>,{pending=false,submit,run,canPrepare=true}:{pending?:boolean;submit?:(...args:unknown[])=>unknown;run?:(...args:unknown[])=>unknown;canPrepare?:boolean}={}){
 const calls: unknown[][]=[],dataRef:{current:{project?:{id:string};timeline:{id:string;revision:number;clips:{id:string}[]}}}={current:{timeline:{id:'timeline',revision:7,clips:[{id:'clip'}]}}};
 const binding={projectId:id,expectedRevision:7,preflightSnapshotHash:'a'.repeat(64),deliveryName:'版本 A'};
 let submission: typeof binding | null=null, consumed=false, outcomeUnknown=false;
 const preflight={
  setContext(){},
  takeExportBinding(value: unknown){if(value!==binding||consumed)return null;consumed=true;return (submission=binding);},
  takeUncheckedExportIntent(){return null;},
  finishSubmission(value: unknown){assert.equal(value,submission);submission=null;},
 };
 const environment={msg,locale:'ja' as const,panelIntent:{current:0},openExportHistory:()=>calls.push(['history',true]),deliveryNameRef:{current:{controller:f.controller}},dataRef,currentProject:{current:id},
  exportCheckContext:()=>({scope:f.live.scope,projectId:id}),exportPreflight:{controller:preflight},
  isBusy:()=>false,pendingForProject:()=>pending?[{key:'timeline:render:export'}]:[],notify:(...args: unknown[])=>calls.push(['notify',...args]),openTasks:(canReveal=()=>true)=>{if(canReveal())calls.push(['jobs',true]);},
  localDeliveryRef:{current:{controller:{canPrepare:()=>canPrepare,getState:()=>({pending:outcomeUnknown}),
   submit:async(...args: Parameters<ReturnType<typeof createLocalDeliveryController>["submit"]>)=>{
    calls.push(['submit',...args]);const result=await submit?.(...args);outcomeUnknown=result==null;return result;
   }}}},
  context:()=>({scope:f.live.scope,projectId:environment.currentProject.current}),isCurrent:(captured: { scope: unknown; projectId: string; })=>captured.scope===f.live.scope&&captured.projectId===environment.currentProject.current,
  requestId:()=> 'named-app-key-0001',run:async(...args: unknown[])=>{calls.push(['run',...args]);return run?.(...args);},updateView(){},setPreviewKind(){},setShowExports:(value: unknown)=>calls.push(['history',value]),setDeliveryAttempt:(value: unknown)=>calls.push(['deliveryAttempt',value]),
 };
 return {render:actual('  async function renderTimeline(','  async function previewSource(',environment),binding,calls,environment};
}
const accepted=()=>({id:'89100000-0000-4000-8000-000000000002',projectId:id,mode:'timeline',purpose:'export',status:'queued',snapshot:{deliveryName:'版本 A'}});

const fixtureId=(n: number)=>`89100000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const stamp='2026-10-12T00:00:00.000Z';
const tickUntil=async (check: { (): boolean; (): boolean; (): boolean; (): unknown; })=>{for(let index=0;index<40&&!check();index++)await Promise.resolve();assert.ok(check(),'Expected async fixture phase');};
function exportReceipt(input:Pick<LocalDeliveryRenderInput,"requestId"|"expectedRevision"|"deliveryName"> & {projectId?:string;preflightSnapshotHash?:string}){
 const timelineId=fixtureId(3),trackId=fixtureId(4),assetId=fixtureId(5);
 return {id:fixtureId(2),projectId:id,requestId:input.requestId,mode:'timeline',purpose:'export',timelineRevision:input.expectedRevision,
  snapshot:{timeline:{id:timelineId,projectId:id,revision:input.expectedRevision,fps:30,width:720,height:1280,durationFrames:30,
   tracks:[{id:trackId,kind:'video',name:'Video',orderIndex:0,hidden:false,muted:false}],
   clips:[{id:fixtureId(6),trackId,assetId,name:'Image',startFrame:0,durationFrames:30,sourceInFrame:0,gain:1,rect:{x:0,y:0,width:720,height:1280}}],createdAt:stamp,updatedAt:stamp},
   assets:[{id:assetId,sha256:'b'.repeat(64),mimeType:'image/png',duration:0,width:1,height:1}],deliveryName:input.deliveryName},
  status:'queued',assetId:null,url:null,error:null,createdAt:stamp,updatedAt:stamp};
}
async function coordinatedRenderHarness(t: test.TestContext,{preparation,execution,refreshing,projectReady=true}:{preparation?:{promise:Promise<unknown>};execution?:{promise:Promise<unknown>};refreshing?:{promise:Promise<unknown>};projectReady?:boolean}={}){
 const f=nameFixture();f.choose('版本 A');const h=renderHarness(f),transportCalls:DeliveryCall[]=[],refreshes: (unknown)[]=[];
 h.environment.dataRef.current={project:{id},timeline:exportReceipt({...h.binding,requestId:'named-app-key-0001'}).snapshot.timeline};
 let stored:LocalDeliverySupported={supported:true,workspaceScope:'c'.repeat(64),instanceId:fixtureId(7),projectId:id,draftRevision:0,draft:null,intentRevision:0,intent:null,draftTargetStatus:'unset',intentTargetStatus:'unset'},sequence=100;
 const record=<K extends keyof LocalDeliveryClient>(method:K,input:Parameters<LocalDeliveryClient[K]>[0])=>transportCalls.push({method,input:structuredClone(input)} as DeliveryCall);
 const client={
  async get(projectId: Parameters<LocalDeliveryClient['get']>[0]){record('get',projectId);return structuredClone(stored);},
  async put(input: Parameters<LocalDeliveryClient['put']>[0]){record('put',input);stored={...stored,draftRevision:stored.draftRevision+1,draft:{draftId:input.draftId,timelineId:input.timelineId,baseRevision:input.baseRevision,raw:structuredClone(input.raw),updatedAt:stamp},draftTargetStatus:'matching'};return structuredClone(stored);},
  async prepare(input: Parameters<LocalDeliveryClient['prepare']>[0]){record('prepare',input);stored={...stored,intentRevision:stored.intentRevision+1,intent:{intentId:input.intentId,timelineId:input.timelineId,baseRevision:input.baseRevision,draft:structuredClone(input.draft),input:structuredClone(input.input),...(input.outputLocale?{outputLocale:input.outputLocale}:{}),createdAt:stamp,outcome:{status:'pending'}},intentTargetStatus:'matching'};if(preparation)await preparation.promise;return structuredClone(stored);},
  async execute(input: Parameters<LocalDeliveryClient['execute']>[0]){record('execute',input);if(execution)await execution.promise;const response=exportReceipt(stored.intent!.input);assert.equal(isTimelineMutationResponse('timeline.render',stored.intent!.input,response),true);
   stored={...stored,intentRevision:stored.intentRevision+1,intent:{...stored.intent!,outcome:{status:'accepted',exportId:response.id,responseSha256:'d'.repeat(64),resolvedAt:stamp}},draftRevision:stored.draftRevision+1,draft:null,draftTargetStatus:'unset'};return {envelope:structuredClone(stored),response};},
  async discard(){assert.fail('Export acknowledgement must not discard through the draft API');},
  async recover(){assert.fail('Fresh export must not replay through recovery');},
  async check(){assert.fail('Fresh export must not check a pending intent');},
  async discardIntent(){assert.fail('Fresh export must not discard an intent');},
 };
 const rangeController=createExportRangeController();rangeController.setContext({scope:f.live.scope,projectId:id,timelineId:h.environment.dataRef.current.timeline.id,revision:7,durationFrames:30,enabled:true});
 const localEnvironment={...h.environment,projectSessionReady:()=>projectReady,workbenchReady:projectReady,projectEpoch:{current:1},navigationEpoch:{current:0},exportSettings:{controller:{getVersion:()=>1}},exportRange:{controller:rangeController},online:true,auth:true,loading:false,showDelivery:true,showExports:false,deliveryName:{controller:f.controller}};
 let contextCallback=actual('  function localDeliveryContext(','  const localDelivery = useLocalDelivery(',localEnvironment);
 const localDeliveryContext=()=>contextCallback();
 const setDeliveryView=(patch: unknown)=>{Object.assign(localEnvironment,patch);contextCallback=actual('  function localDeliveryContext(','  const localDelivery = useLocalDelivery(',localEnvironment);};
 const hookEnvironment={localDeliveryContext,schemas,isTimelineMutationResponse,hasRequestNotAppliedProof,deliveryNameRef:h.environment.deliveryNameRef,currentProject:h.environment.currentProject,
  refresh:async (projectId: unknown)=>{refreshes.push(projectId);if(refreshing)await refreshing.promise;},
  useLocalDelivery:(options:Parameters<typeof createLocalDeliveryController>[0])=>({controller:createLocalDeliveryController({...options,client,delay:60000,createId:()=>fixtureId(sequence++)})})};
 const first=source.indexOf('  const localDelivery = useLocalDelivery('),last=source.indexOf('  localDeliveryRef.current = localDelivery;',first);
 assert.ok(first>=0&&last>first,'App coordinator options must have explicit extraction boundaries');
 const local=(Function(...Object.keys(hookEnvironment),`${source.slice(first,last)};return localDelivery;`)(...Object.values(hookEnvironment))) as {controller:ReturnType<typeof createLocalDeliveryController>};
 const originalSubmit=local.controller.submit;
 local.controller.submit=(...args: Parameters<typeof originalSubmit>)=>{h.calls.push(['submit',...args]);return originalSubmit(...args);};
 h.environment.localDeliveryRef.current=local;t.after(()=>local.controller.dispose());await local.controller.load();
 return {...h,f,local,transportCalls,refreshes,setDeliveryView,localContext:localDeliveryContext};
}

test('actual App options and real coordinator preserve the exact original render input through prepare, execute and refresh',async t=>{
 const h=await coordinatedRenderHarness(t);await h.render('export',h.binding);
 const exact={...h.binding,requestId:'named-app-key-0001',purpose:'export'};
 assert.deepEqual(h.calls.find(row=>row[0]==='submit')![1],exact);
 assert.deepEqual(h.transportCalls.map(call=>call.method),['get','put','prepare','execute']);
 assert.deepEqual(h.transportCalls.find(call=>call.method==='prepare')!.input.input,exact);
 assert.equal(h.transportCalls.find(call=>call.method==='prepare')!.input.outputLocale,'ja');
 assert.equal(h.local.controller.getState().intent!.outputLocale,'ja');
 assert.deepEqual(h.refreshes,[id]);assert.equal(h.calls.some(row=>row[0]==='run'),false);
 assert.equal(h.local.controller.getState().intent!.outcome.status,'accepted');assert.equal(h.f.controller.hasUnsaved(),false);
 assert.equal(h.f.controller.getName(h.f.live.scope),'版本 A');assert.deepEqual(h.calls.filter(row=>row[0]==='deliveryAttempt'),[['deliveryAttempt',{projectId:id,id:fixtureId(2)}]]);
});

test('actual named-delivery coordinator cannot read or submit before project opening is accepted',async t=>{
 const h=await coordinatedRenderHarness(t,{projectReady:false}),context=h.localContext();
 assert.equal(context.projectId,null);assert.equal(context.connected,false);assert.equal(context.visible,false);
 await h.render('export',h.binding);
 assert.deepEqual((h.transportCalls as unknown),[]);assert.deepEqual((h.refreshes as unknown),[]);
 assert.equal(h.calls.some(row=>row[0]==='submit'||row[0]==='run'||row[0]==='history'),false);
 assert.equal(h.f.controller.getName(h.f.live.scope),'版本 A');assert.equal(h.f.controller.hasUnsaved(),true);
});

for(const transition of ['dialog hide/show','history/compose'])test(`real App execution epoch blocks prepared export after ${transition} returns to the same view`,async t=>{
 const preparation=deferred(),h=await coordinatedRenderHarness(t,{preparation});
 const before=h.localContext(),result=h.render('export',h.binding);
 await tickUntil(()=>h.transportCalls.some(call=>call.method==='prepare'));
 const prepared=structuredClone(h.transportCalls.find(call=>call.method==='prepare')!.input);
 h.environment.panelIntent.current++;
 h.setDeliveryView(transition==='dialog hide/show'?{showDelivery:false}:{showExports:true});
 assert.equal(h.localContext().visible,false);
 h.environment.panelIntent.current++;
 h.setDeliveryView(transition==='dialog hide/show'?{showDelivery:true}:{showExports:false});
 const returned=h.localContext();assert.equal(returned.visible,true);
 assert.notEqual(returned.executionEpoch,before.executionEpoch);
 assert.equal(returned.deliveryName,before.deliveryName);assert.equal(returned.nameVersion,before.nameVersion);
 assert.equal(returned.scope,before.scope);assert.equal(returned.timelineRevision,before.timelineRevision);
 // The controller need not observe the transient hidden render. Its next
 // synchronous App context read must still distinguish this later visit.
 preparation.resolve!();await result;
 const state=h.local.controller.getState();
 assert.deepEqual(h.transportCalls.map(call=>call.method),['get','put','prepare']);
 assert.equal(state.intent!.intentId,prepared.intentId);assert.deepEqual(state.intent!.input,prepared.input);
 assert.deepEqual(state.intent!.draft,prepared.draft);assert.equal(state.intent!.outcome.status,'pending');assert.equal(state.pending,true);
 assert.equal(h.local.controller.canPrepare(),false);assert.deepEqual((h.refreshes as unknown),[]);
 assert.equal(h.calls.some(row=>row[0]==='run'||row[0]==='history'||row[0]==='deliveryAttempt'),false);
 assert.equal(h.f.controller.getName(h.f.live.scope),'版本 A');assert.equal(h.f.controller.hasUnsaved(),true);
 await h.render('export',h.binding);
 assert.equal(h.calls.filter(row=>row[0]==='submit').length,1);assert.deepEqual(h.transportCalls.map(call=>call.method),['get','put','prepare']);
});

for(const changeAt of ['execution','refresh'])test(`real coordinator ACK refresh cannot clear a newer name typed during ${changeAt}`,async t=>{
 const execution=deferred(),refreshing=deferred(),h=await coordinatedRenderHarness(t,{execution,refreshing});
 const result=h.render('export',h.binding);await tickUntil(()=>h.transportCalls.some(call=>call.method==='execute'));
 const original=structuredClone(h.transportCalls.find(call=>call.method==='prepare')!.input.input);
 if(changeAt==='execution')h.f.choose('更新的草稿');
 execution.resolve!();await tickUntil(()=>h.refreshes.length===1);
 if(changeAt==='refresh')h.f.choose('更新的草稿');
 refreshing.resolve!();await result;
 assert.deepEqual(h.local.controller.getState().intent!.input,original);assert.deepEqual(h.refreshes,[id]);
 assert.equal(h.f.controller.getName(h.f.live.scope),'更新的草稿');assert.equal(h.f.controller.hasUnsaved(),true);
 h.local.controller.capture();assert.equal(h.local.controller.getState().dirty,true);
 assert.equal(h.calls.some(row=>row[0]==='history'||row[0]==='run'||row[0]==='deliveryAttempt'),false);
 assert.equal(h.calls.filter(row=>row[0]==='submit').length,1);
});

test('actual normal export uses coordinator with exact captured input and marks only its matching acknowledgement clean',async()=>{
 const f=nameFixture();f.choose('版本 A');const h=renderHarness(f,{submit:async()=>accepted()});
 await h.render('export',h.binding);const request=h.calls.find(row=>row[0]==='submit');
 assert.deepEqual(request![1],{...h.binding,requestId:'named-app-key-0001',purpose:'export'});
 assert.equal((request![2] as {canExecute:()=>boolean}).canExecute(),true);assert.equal((request![2] as {nameCapture:{value:string}}).nameCapture.value,'版本 A');
 assert.equal(h.calls.filter(row=>row[0]==='run').length,0);
 assert.equal(f.controller.getName(f.live.scope),'版本 A');assert.equal(f.controller.hasUnsaved(),false);
});

test('timeline preview remains on the legacy runner and never submits or acknowledges a delivery draft',async()=>{
 const f=nameFixture();f.choose('版本 A');const h=renderHarness(f,{canPrepare:false,run:async()=>({...accepted(),purpose:'preview'})});
 await h.render('preview');
 assert.deepEqual(h.calls.find(row=>row[0]==='run')!.slice(1),['timeline:render:preview','timeline.render',{projectId:id,expectedRevision:7,requestId:'named-app-key-0001',purpose:'preview'}]);
 assert.equal(h.calls.filter(row=>row[0]==='submit').length,0);assert.equal(f.controller.hasUnsaved(),true);
});

test('normal export cannot fall through to legacy run when the private coordinator is not ready',async()=>{
 const f=nameFixture();f.choose('版本 A');const h=renderHarness(f,{canPrepare:false});await h.render('export',h.binding);
 assert.equal(h.calls.some(row=>row[0]==='submit'||row[0]==='run'),false);assert.equal(f.controller.hasUnsaved(),true);
});

test('actual render unknown outcome retains draft and existing pending key prevents new submission',async()=>{
 for(const pending of [false,true]){
  const f=nameFixture();f.choose('版本 A');const h=renderHarness(f,{pending,submit:async()=>null});
  await h.render('export',h.binding);assert.equal(f.controller.hasUnsaved(),true);assert.equal(f.controller.getName(f.live.scope),'版本 A');
  assert.equal(h.calls.filter(row=>row[0]==='submit').length,pending?0:1);
 }
});

test('actual render late acknowledgement cannot clear a changed draft or new project epoch',async()=>{
 for(const change of ['name','epoch']){
  const f=nameFixture();f.choose('版本 A');const waiting=deferred(),h=renderHarness(f,{submit:()=>waiting.promise});
  const result=h.render('export',h.binding);
  if(change==='name')f.choose('更新的草稿');else {f.set({scope:`${id}:2`});f.choose('新项目周期的草稿');}
  waiting.resolve!(accepted());await result;assert.equal(f.controller.hasUnsaved(),true);assert.notEqual(f.controller.getName(f.live.scope),'版本 A');
 }
});

test('cancelled project confirmation does not consume a valid render capture',async()=>{
 const f=nameFixture();f.choose('版本 A');const waiting=deferred(),h=renderHarness(f,{submit:()=>waiting.promise});
 const result=h.render('export',h.binding),guard=projectGuard(f,async()=>false);
 assert.equal(await guard.guard('discard?'),false);waiting.resolve!(accepted());await result;assert.equal(f.controller.hasUnsaved(),false);
});

test('App wires name scope, validation, view identity, disclosure and independent unload guard',()=>{
 assert.match(source,/useTimelineDeliveryName\(\{ \.\.\.deliveryNameContext\(\), getContext: deliveryNameContext \} as unknown as Parameters<typeof useTimelineDeliveryName>\[0\]\)/);
 assert.match(source,/deliveryNameRef\.current = deliveryName/);
 assert.match(source,/deliveryName: deliveryName\.controller!\.getName/);
 assert.match(source,/deliveryNameVersion: deliveryName\.controller!\.getVersion/);
 assert.match(source,/settingsVersion', 'deliveryNameVersion', 'rangeVersion'\]\.some/);
 assert.match(source,/!deliveryName\.error/);
 assert.match(source,/readLegacySnapshot: \(\) => readNativeLegacyClose\(\{[\s\S]*?delivery: deliveryNameRef\.current\?\.controller/);
 assert.match(source,/deliveryName=\{deliveryName\.value\}/);
 assert.match(source,/deliveryNameError=\{deliveryName\.error\}/);
});

test('actual App pure close read preserves an unacknowledged name and follows only its matching ACK',()=>{
 const f=nameFixture();
 // The actual App callback must read the real controller state without calling
 // context-synchronizing captures, acknowledgements, or other controller APIs.
 const delivery=new Proxy(f.controller,{get(target,key){assert.equal(key,'getState','Close must use only the pure delivery state getter');return target.getState;}});
 const readStart=source.indexOf('() => readNativeLegacyClose({ inspectorDirty:');
 const readEndMarker='subject: subjectsRef.current?.controller }),';
 const readEnd=source.indexOf(readEndMarker,readStart)+readEndMarker.length;
 assert.ok(readStart>0&&readEnd>readStart,'Actual App legacy close snapshot boundaries must remain present');
 const readSource=stripSourceTypes(source.slice(readStart,readEnd).replace(/,$/,''),{loader:'tsx'}).trim().replace(/;$/,'');
 const read=(Function('env',`with (env) { return (${readSource}); }`)({
  readNativeLegacyClose,dirtyRef:{current:false},shotTextRef:{current:null},shotCloseRef:{current:null},
  clipDraftRef:{current:null},timelineFormatRef:{current:null},deliveryNameRef:{current:{controller:delivery}},
  subtitlesRef:{current:null},subjectsRef:{current:null},
 })) as ()=>ReturnType<typeof readNativeLegacyClose>;
 assert.equal(read().dirty,false);
 f.choose('版本 A');const captured=f.controller.capture(),before=f.controller.getState(),first=read();
 assert.equal(first.dirty,true);assert.equal(f.controller.getState(),before);
 assert.equal(f.controller.getName(f.live.scope),'版本 A');assert.deepEqual(read().identity,first.identity);
 f.choose('更新的草稿');const changed=read();
 assert.equal(changed.dirty,true);assert.notDeepEqual(changed.identity,first.identity);
 assert.equal(f.controller.acknowledge(captured,accepted()),false);assert.equal(read().dirty,true);
 const current=f.controller.capture();
 assert.equal(f.controller.acknowledge(current,{...accepted(),snapshot:{deliveryName:'更新的草稿'}}),true);
 assert.equal(read().dirty,false);assert.equal(f.controller.getName(f.live.scope),'更新的草稿');
});

test('late accepted render cannot reopen delivery history after a newer panel or project choice',async()=>{
 for(const change of ['panel','project','name']){
  const f=nameFixture();f.choose('版本 A');const waiting=deferred(),h=renderHarness(f,{submit:()=>waiting.promise});
  const result=h.render('export',h.binding);
  if(change==='panel')h.environment.panelIntent.current++;
  if(change==='project')h.environment.currentProject.current='another-project';
  if(change==='name')f.choose('新草稿');
  waiting.resolve!(accepted());await result;
  assert.ok(!h.calls.some(row=>row[0]==='history'||row[0]==='deliveryAttempt'),change);
  assert.equal(h.calls.filter(row=>row[0]==='submit').length,1);
 }
});

test('actual history and compose open the independent dialog and keep the name draft',()=>{
 const f=nameFixture();f.choose('留在右栏的草稿');const calls: (string[] | unknown[])[]=[];
 const environment={clipDraftRef:{current:null},markPanelIntent:()=>calls.push(['intent']),setShowTasks:(value: unknown)=>calls.push(['tasks',value]),setShowImage:(value: unknown)=>calls.push(['image',value]),setShowExports:(value: unknown)=>calls.push(['history',value]),setShowDelivery:(value: unknown)=>calls.push(['dialog',value]),exportPreflight:{controller:{setVisible:(value: unknown)=>calls.push(['visible',value])}}};
 const open=actual('  function openExportHistory(','  async function createExport(',environment);
 const compose=actual('  function openTimelineExport(','  const historyState',environment);
 open();compose();
 assert.deepEqual(calls,[['intent'],['tasks',false],['image',false],['history',true],['dialog',true],['intent'],['tasks',false],['image',false],['history',false],['dialog',true],['visible',true]]);
 assert.equal(f.controller.getName(f.live.scope),'留在右栏的草稿');assert.equal(f.controller.hasUnsaved(),true);
});

test('delivery pages retain both forms with inherited visibility and never submit on open/hide',()=>{
 assert.match(source,/visible: workbenchReady && showDelivery && !showExports/);
 assert.match(source,/<AgentDockPane id="delivery-compose-pane"[^>]*visible=\{!showExports\}/);
 assert.match(source,/<AgentDockPane id="delivery-history-pane"[^>]*visible=\{showExports\}/);
 assert.match(source,/onPage=\{page => \{ markPanelIntent\(\); setShowExports\(page === 'history'\); \}\}/);
 assert.doesNotMatch(source,/showExports && <Modal|<Modal title="导出记录"/);
 const open=source.slice(source.indexOf('  function openExportHistory('),source.indexOf('  async function createExport('));
 assert.doesNotMatch(open,/rpc|run\(|requestId|acknowledge|discardDraft|choose\(|\.check\(/);
 const closeSource=source.match(/<Dialog open=\{showDelivery\} onOpenChange=\{(open => \{.*?\})\}><WorkbenchDialogContent/);
 assert.ok(closeSource,'the retained delivery dialog must expose its actual close handler');
 const calls: ("intent" | unknown[] | "pause-preview")[]=[],close=(Function('markPanelIntent','setShowDelivery','exportPreviewPause',`return (${closeSource[1]});`)(()=>calls.push('intent'),(value: unknown)=>calls.push(['dialog',value]),{current:()=>calls.push('pause-preview')})) as (open:boolean)=>void;
 close(true);assert.deepEqual((calls as unknown),[]);close(false);assert.deepEqual(calls,['intent',['dialog',false],'pause-preview']);
 assert.doesNotMatch(closeSource[1],/cancel|abort|discard|submit|execute|rpc|run\(/i,'closing only hides presentation and pauses playback, never cancels accepted work');
});
