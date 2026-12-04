import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {agentTaskDisplaySchema} from '../packages/contracts/src/agent-tasks-v2.ts';
import type {AgentTaskChange,AgentTaskJson,AgentTaskStep} from '../packages/contracts/src/agent-tasks-v2.ts';
import {agentTaskDisplayTargetReader,projectAgentTaskChangeDisplay,projectAgentTaskStepDisplay} from '../packages/business/src/agent/task-display-v2.ts';
import {openStore} from '../packages/business/src/project-file/test-store.ts';
import {taskCurrentEntries,taskDisplayEntries,taskOperationTitle,taskStepTitle} from '../apps/web/src/agent-task-presentation.ts';
import {translate} from '../packages/i18n/src/index.ts';

const now='2026-10-21T00:00:00.000Z';
test('the model-only loading step uses the actual four-language panel caption without requiring model prose',()=>{
 const loader=step('mioon_tools_load',{groups:['canvas']}),display=projectAgentTaskStepDisplay(loader);
 assert.ok(display);assert.equal(display.operation,'tools.load');
 const expected={'zh-Hans':'加载工具','zh-Hant':'載入工具',en:'Load tools',ja:'ツールを読み込む'};
 for(const locale of ['zh-Hans','zh-Hant','en','ja'] as const){
  assert.equal(taskStepTitle({...loader,display},locale),expected[locale]);
  assert.equal(taskStepTitle(loader,locale),expected[locale]);
 }
});
test('submission, lifecycle and result publication have distinct localized audit labels',()=>{
 for(const locale of ['zh-Hans','zh-Hant','en','ja'] as const){
  const operations=['generation.submit','generation.status','generation.publish'];
  const titles=operations.map(operation=>taskOperationTitle(projectAgentTaskChangeDisplay(change(operation,'job',null,{status:'succeeded'})).operation,locale));
  assert.equal(new Set(titles).size,3);assert.ok(titles.every(title=>title.length>0&&!title.includes('agent.display.')));
 }
});
test('legacy generation lifecycle labels are corrected without rewriting saved audit evidence',()=>{
 const original=change('generation.submit','job',{status:'running',nextPollAt:1000},{status:'running',nextPollAt:2000}),saved=structuredClone(original);
 assert.equal(projectAgentTaskChangeDisplay(original).operation,'generation.status');assert.deepEqual(original,saved);
 const assetId=randomUUID(),published={...original,targets:[...original.targets,{kind:'asset',id:assetId,revision:1}],after:[...(original.after as AgentTaskJson[]),{kind:'asset',id:assetId,table:'assets',value:{name:'Result.mp4'},revision:1}]};
 assert.equal(projectAgentTaskChangeDisplay(published).operation,'generation.publish');assert.equal(original.operation,'generation.submit');
 assert.equal(projectAgentTaskChangeDisplay(change('generation.submit','job',null,{status:'queued'})).operation,'generation.submit');
});
function change(operation:string,kind:string,before:Record<string,AgentTaskJson>|null,after:Record<string,AgentTaskJson>|null):AgentTaskChange {
  const id=randomUUID();
  return {id:randomUUID(),projectId:randomUUID(),runId:randomUUID(),stepId:randomUUID(),operation,targets:[{kind,id,revision:2}],before:before?[{kind,id,table:'PRIVATE_TABLE',value:before,revision:1}]:[],after:after?[{kind,id,table:'PRIVATE_TABLE',value:after,revision:2}]:[],undo:{private:'UNDO_MUST_STAY_PRIVATE'},summary:'MODEL_SUMMARY_MUST_NOT_BE_USED',reversible:true,status:'applied',createdAt:now};
}
function step(name:string,args:AgentTaskJson,target?:{kind:string;id:string}):AgentTaskStep {
  return {id:randomUUID(),runId:randomUUID(),position:2,kind:'tool',status:'awaiting_approval',createdAt:now,updatedAt:now,toolCall:{id:'call_synthetic',name,arguments:args},...(target?{targets:[{...target,revision:1}]}:{})};
}
test('canvas archive approval projects only the selected objects and server-prepared shot impact',()=>{
  // Fixed ids keep the leak assertion deterministic: a random UUID can contain
  // "999" legitimately, without any leaked approval data.
  const first='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222';
  const node='33333333-3333-4333-8333-333333333333',guard='44444444-4444-4444-8444-444444444444',foreign='55555555-5555-4555-8555-555555555555';
  const planned=step('mioon_canvas_archive',{shotId:foreign,versions:999,clips:999,usedVersions:999});
  const selected=[{kind:'node',id:node},{kind:'shot',id:second},{kind:'shot',id:first}];
  planned.targets=[{kind:'shot',id:guard,revision:5},...selected.map(item=>({...item,revision:5}))];
  planned.data={canvasArchiveImpact:{selected,shotIds:[first,second,guard,foreign],shots:[
    {id:first,title:'Closing shot'},{id:second,title:'Closing shot'},{id:guard,title:'DEPENDENCY_ONLY'},{id:foreign,title:'FOREIGN_SHOT'},
  ],versions:2,clips:3,usedVersions:1,shotImpacts:[
    {id:first,number:1,versions:2,clips:2,usedVersions:1},
    {id:second,number:2,versions:0,clips:1,usedVersions:0},
    {id:guard,number:3,versions:9,clips:9,usedVersions:9},
  ],private:'INTERNAL_APPROVAL_DATA'}};
  const display=projectAgentTaskStepDisplay(planned,({id})=>id===node?{name:'Notes'}:{title:'Unbound title'});
  assert.ok(display);
  assert.deepEqual(agentTaskDisplaySchema.parse(display),display);
  assert.equal(display.operation,'canvas.archive');
  assert.equal(display.targetCount,3);
  assert.deepEqual(display.targets.map(item=>({id:item.id,name:item.name})),[
    {id:first,name:'#01 · Closing shot'},{id:second,name:'#02 · Closing shot'},{id:node,name:'Notes'},
  ]);
  assert.deepEqual(display.fields.map(({targetIndex,property,after})=>[targetIndex,property,after]),[
    [undefined,'canvasVersionCount',2],[undefined,'canvasTimelineClipCount',3],[undefined,'canvasTimelineUsedVersionCount',1],
    [0,'canvasVersionCount',2],[0,'canvasTimelineClipCount',2],[0,'canvasTimelineUsedVersionCount',1],
    [1,'canvasVersionCount',0],[1,'canvasTimelineClipCount',1],[1,'canvasTimelineUsedVersionCount',0],
  ]);
  assert.doesNotMatch(JSON.stringify(display),/999|DEPENDENCY_ONLY|FOREIGN_SHOT|INTERNAL_APPROVAL_DATA/u);
  const entries=taskDisplayEntries(display,'en');
  assert.ok(entries.some(item=>item.label.includes('#01 · Closing shot')&&item.label.includes('Generated video versions')&&item.value==='2'));
  assert.ok(entries.some(item=>item.label.includes('#01 · Closing shot')&&item.label.includes('Clips used on the timeline')&&item.value==='2'));
  const versionLabels={
    'zh-Hans':'时间线中已使用的视频版本',
    'zh-Hant':'時間軸中已使用的影片版本',
    en:'Video versions used on the timeline',
    ja:'タイムラインで使用中の動画バージョン',
  };
  for(const locale of ['zh-Hans','zh-Hant','en','ja'] as const){
    const localized=taskDisplayEntries(display,locale);
    assert.ok(localized.some(item=>item.label===versionLabels[locale]&&item.value==='1'));
    assert.ok(localized.some(item=>item.label.endsWith(`#01 · Closing shot · ${versionLabels[locale]}`)&&item.value==='1'));
  }
  assert.deepEqual(projectAgentTaskStepDisplay({...planned,status:'completed'})?.fields,[]);
});
test('canvas changes show saved labels for changed rows without exposing unchanged guards',()=>{
  const archived=change('canvas.archive','shot',null,{title:'Selected shot',private:'HIDDEN_CANVAS_PAYLOAD'});
  const [{id}]=archived.targets;
  archived.targets.push({kind:'edge',id:randomUUID(),revision:1});
  const display=projectAgentTaskChangeDisplay(archived);
  assert.equal(display.targetCount,1);
  assert.deepEqual(display.targets,[{kind:'shot',id,name:'Selected shot'}]);
  assert.doesNotMatch(JSON.stringify(display),/HIDDEN_CANVAS_PAYLOAD/u);
});
test('canvas approval falls back to a valid aggregate and rejects impact on other operations',()=>{
  const id=randomUUID(),planned=step('mioon_canvas_archive',{versions:999},{kind:'shot',id});
  planned.data={canvasArchiveImpact:{shotIds:[id],versions:0,clips:4}};
  const display=projectAgentTaskStepDisplay(planned,()=>({title:'Saved shot'}));
  assert.ok(display);
  assert.equal(display.targets[0]?.name,'Saved shot');
  assert.deepEqual(display.fields.map(({targetIndex,after})=>[targetIndex,after]),[[undefined,0],[undefined,4]]);
  assert.equal(taskDisplayEntries({...display,operation:'canvas.restore'},'en').length,0);
  assert.equal(taskDisplayEntries({...display,fields:[{property:'canvasVersionCount',unit:'count',after:'not a count'}]},'en').length,0);
  planned.data={canvasArchiveImpact:{shotIds:[id],versions:2,clips:1,usedVersions:2}};
  assert.deepEqual(projectAgentTaskStepDisplay(planned)?.fields.map(({property,after})=>[property,after]),[
    ['canvasVersionCount',2],['canvasTimelineClipCount',1],
  ]);
  planned.data={canvasArchiveImpact:{shotIds:[id],versions:-1,clips:4}};
  assert.deepEqual(projectAgentTaskStepDisplay(planned)?.fields,[]);
  for(const locale of ['zh-Hans','zh-Hant','en','ja'] as const){
    const tools=['layout','archive','restore'] as const;
    const titles=tools.map(operation=>taskOperationTitle(`mioon_canvas_${operation}`,locale));
    assert.deepEqual(titles,tools.map(operation=>translate(locale,`agent.display.operation.canvas.${operation}`)));
    assert.equal(new Set(titles).size,3);
  }
});
test('display names preserve slashes in project content and shorten only media filenames',()=>{
  for(const [kind,key,text,expected] of [
    ['timeline_subtitle','text','A/B 对比：雨后的城市','A/B 对比：雨后的城市'],
    ['shot','title','左/右机位','左/右机位'],
    ['project','name','A/B 项目','A/B 项目'],
    ['timeline_clip','name','clips/a.mp4','a.mp4'],
    ['asset','name','clips/a.mp4','a.mp4'],
    ['shot','title','左\\右机位','左\\右机位'],
    ['timeline_clip','name','clips\\a.mp4','a.mp4'],
  ] as const){
    const record={[key]:text},display=projectAgentTaskChangeDisplay(change('other',kind,null,record));
    assert.equal(display.targets[0]?.name,expected);assert.ok(agentTaskDisplaySchema.safeParse(display).success);
    const id=randomUUID(),planned=projectAgentTaskStepDisplay(step('other',{}, {kind,id}),()=>record);
    assert.equal(planned?.targets[0]?.name,expected);assert.ok(agentTaskDisplaySchema.safeParse(planned).success);
  }
});
test('clip display exposes only changed timing, transform, audio values and a basename without mutating retained evidence',()=>{
  const original=change('timeline.clip.update','timeline_clip',{name:'/private/project/source.mp4',durationFrames:90,sourceInFrame:10,startFrame:30,gain:1,fadeInFrames:0,fadeOutFrames:0,rect:{x:0,y:0,width:1080,height:1920},path:'DO_NOT_EXPOSE_SOURCE_PATH',colour:{prompt:'DO_NOT_EXPOSE_COLOUR'}},{name:'/private/project/source.mp4',durationFrames:60,sourceInFrame:20,startFrame:0,gain:0.5,fadeInFrames:5,fadeOutFrames:10,rect:{x:10,y:20,width:720,height:1280},apiKey:'DO_NOT_EXPOSE_CREDENTIAL'}),copy=structuredClone(original);
  const display=projectAgentTaskChangeDisplay(original);assert.ok(agentTaskDisplaySchema.safeParse(display).success);assert.equal(display.targets[0]?.name,'source.mp4');
  const fields=Object.fromEntries(display.fields.map(field=>[field.property,field]));
  assert.deepEqual(fields.sourceOutFrame,{targetIndex:0,property:'sourceOutFrame',unit:'frames',before:100,after:80});
  assert.deepEqual(fields.gainDb,{targetIndex:0,property:'gainDb',unit:'db',before:0,after:20*Math.log10(0.5)});
  assert.equal(fields.startFrame?.after,0);assert.equal(fields.positionX?.unit,'pixels');assert.equal(fields.positionY?.after,20);assert.equal(fields.width?.after,720);assert.equal(fields.fadeOutFrames?.after,10);
  assert.doesNotMatch(JSON.stringify(display),/DO_NOT_EXPOSE|PRIVATE_TABLE|MODEL_SUMMARY|UNDO_MUST|private\/project/u);assert.deepEqual(original,copy);
  const muted=projectAgentTaskChangeDisplay(change('timeline.clip.update','timeline_clip',{gain:1},{gain:0}));assert.equal(muted.fields[0]?.after,'muted');
  const tiny=projectAgentTaskChangeDisplay(change('timeline.clip.update','timeline_clip',{gain:1},{gain:1.0001}));assert.equal(tiny.fields.length,1);assert.notEqual(tiny.fields[0]?.before,tiny.fields[0]?.after);
});
test('clip previews and audit retain the valid ultrawide basis values and reject out-of-range axes',()=>{
  const rect={x:0,y:0,width:2520,height:1080},id=randomUUID();
  const pending=projectAgentTaskStepDisplay(step('mioon_timeline_clip_add',{rect}));
  assert.equal(pending?.fields.find(field=>field.property==='width')?.after,2520);
  const audit=projectAgentTaskChangeDisplay(change('timeline.clip.add','timeline_clip',null,{rect}));
  assert.equal(audit.fields.find(field=>field.property==='width')?.after,2520);
  const atEdge=projectAgentTaskStepDisplay(step('mioon_timeline_clip_update',{clipId:id,patch:{rect:{x:2518,y:1918,width:2,height:2}}}));
  assert.deepEqual(atEdge?.fields.map(({property,after})=>[property,after]),[['positionX',2518],['positionY',1918],['width',2],['height',2]]);
  for(const rect of [{x:2520,y:1920,width:2522,height:1922},{x:-2,y:1.5,width:NaN,height:Infinity}]){
    const invalid=projectAgentTaskStepDisplay(step('mioon_timeline_clip_add',{rect}));
    assert.deepEqual(invalid?.fields,[]);
  }
});
test('canvas format confirmation and audit display only canonical dimensions on the retained timeline target',()=>{
  const id=randomUUID(),target={kind:'timeline',id},portrait={fps:30,width:1080,height:1920},wide={fps:30,width:2520,height:1080};
  const command=step('mioon_timeline_format_set',{presetId:'ultrawide_1080',expectedRevision:4,expectedProjectRevision:5,width:9999,aspectRatio:'PRIVATE_RATIO'},target);
  const planned=projectAgentTaskStepDisplay(command,()=>portrait,true);assert.ok(planned);
  assert.deepEqual(planned.fields,[
    {targetIndex:0,property:'aspectRatio',unit:'ratio',after:'21:9',current:'9:16'},
    {targetIndex:0,property:'width',unit:'pixels',after:2520,current:1080},
    {targetIndex:0,property:'height',unit:'pixels',after:1080,current:1920},
  ]);
  const audit=projectAgentTaskChangeDisplay(change('timeline.format.set','timeline',{...portrait,aspectRatio:'PRIVATE_RATIO'},wide));
  assert.deepEqual(audit.fields.map(({property,before,after})=>[property,before,after]),[['aspectRatio','9:16','21:9'],['width',1080,2520],['height',1920,1080]]);
  for(const display of [planned,audit]){
    assert.ok(agentTaskDisplaySchema.safeParse(display).success);
    assert.doesNotMatch(JSON.stringify(display),/9999|PRIVATE_RATIO|expectedRevision|presetId/u);
    for(const locale of ['zh-Hans','zh-Hant','en','ja'] as const){
      const entries=taskDisplayEntries(display,locale);
      const px=(value:number)=>translate(locale,'agent.display.unit.pixels',{value:new Intl.NumberFormat(locale).format(value)});
      const labels=['agent.display.field.aspectRatio','agent.display.field.width','agent.display.field.height'] as const;
      assert.deepEqual(entries.map(entry=>entry.label),labels.map(label=>translate(locale,label)));
      assert.deepEqual(entries.map(entry=>entry.value),display===planned?['21:9',px(2520),px(1080)]:['9:16 → 21:9',`${px(1080)} → ${px(2520)}`,`${px(1920)} → ${px(1080)}`]);
    }
  }
  assert.equal(taskCurrentEntries(planned,'en')[0]?.value,'9:16');
  assert.deepEqual(projectAgentTaskStepDisplay(step('mioon_timeline_format_set',{presetId:'PRIVATE_PRESET',...wide},target))?.fields,[]);
  assert.deepEqual(projectAgentTaskStepDisplay(step('mioon_timeline_format_set',{presetId:wide},target))?.fields,[]);
  assert.deepEqual(projectAgentTaskStepDisplay(step('mioon_timeline_format_set',{presetId:'ultrawide_1080'}))?.fields,[]);
  assert.deepEqual(projectAgentTaskChangeDisplay(change('timeline.format.set','timeline',{...wide,width:9999,presetId:'ultrawide_1080'},{...portrait,fps:60})).fields,[]);
  assert.deepEqual(taskDisplayEntries({...planned,fields:[{targetIndex:0,property:'width',unit:'pixels',after:9999},{property:'height',unit:'pixels',after:1080}]},'en'),[]);
});
test('shot description and subtitle are the only prose fields, normalized and bounded; other operations have no field values',()=>{
  const targetId=randomUUID(),prose=`A scene\u202e /private/hidden.mov ${targetId} bearer SYNTHETIC_LONG_VALUE apiKey=SYNTHETIC_VALUE ${'景'.repeat(300)}`;
  const shot=projectAgentTaskChangeDisplay(change('shot.update','shot',{title:targetId,prompt:'before',duration:2,aspectRatio:'9:16'},{title:targetId,prompt:prose,duration:4,aspectRatio:'16:9',description:'ARBITRARY_DESCRIPTION_FIELD',text:'UNREVIEWED_TEXT'}));
  const description=shot.fields.find(field=>field.property==='description');assert.equal(typeof description?.after,'string');assert.ok(String(description?.after).length<=240);assert.ok(String(description?.after).startsWith(`A scene /private/hidden.mov ${targetId} bearer SYNTHETIC_LONG_VALUE apiKey=SYNTHETIC_VALUE `));assert.doesNotMatch(String(description?.after),/\u202e/u);assert.equal(shot.targets[0]?.name,targetId);assert.ok(agentTaskDisplaySchema.safeParse(shot).success);
  const subtitle=projectAgentTaskChangeDisplay(change('timeline.subtitle.update','timeline_subtitle',{text:'旧字幕'},{text:'新字幕',prompt:'UNREVIEWED_SUBTITLE_PROMPT'}));assert.deepEqual(subtitle.fields.map(field=>[field.property,field.before,field.after]),[['subtitleText','旧字幕','新字幕']]);
  const fallback=projectAgentTaskChangeDisplay(change('node.update','node',{label:'Document',text:'PRIVATE_BEFORE'},{label:'Document',text:'PRIVATE_AFTER',gain:0.3,prompt:'PRIVATE_PROMPT'}));assert.equal(fallback.operation,'node.update');assert.equal(fallback.targets[0]?.name,'Document');assert.deepEqual(fallback.fields,[]);assert.doesNotMatch(JSON.stringify(fallback),/PRIVATE_/u);
});
for(const text of ['镜头从左/右两侧推进','A/B 对比','16/9 画幅','慢慢推近 1/2 速度','台词：密码：芝麻开门'])test(`whitelisted description and subtitle retain the exact user text: ${text}`,()=>{
  for(const [operation,kind,property,inputKey] of [['shot.update','shot','description','prompt'],['timeline.subtitle.update','timeline_subtitle','subtitleText','text']] as const){
    const display=projectAgentTaskChangeDisplay(change(operation,kind,{[inputKey]:'previous'},{[inputKey]:text}));assert.equal(display.fields.find(field=>field.property===property)?.after,text);assert.ok(agentTaskDisplaySchema.safeParse(display).success);
    const id=randomUUID(),args:AgentTaskJson=operation==='shot.update'?{shotId:id,patch:{prompt:text}}:{cueId:id,text},planned=projectAgentTaskStepDisplay(step(`mioon_${operation.replaceAll('.','_')}`,args,{kind,id}),()=>({[inputKey]:text}),true);
    assert.ok(planned);const field=planned.fields.find(item=>item.property===property);assert.equal(field?.after,text);assert.equal(field?.current,text);assert.ok(agentTaskDisplaySchema.safeParse(planned).success);
  }
});
test('whitelisted prose keeps URLs, paths, UUIDs, identity prefixes and credential-like story text',()=>{
  for(const text of ['https://example.com/story/reference','/Scenes/Opening and C:\\Media\\story.mov',randomUUID(),'shot_opening_12345678','The password is sesame; apiKey=fictional-prop and Bearer SYNTHETIC_STORY_WORDS']){
    const display=projectAgentTaskChangeDisplay(change('shot.update','shot',null,{prompt:text}));assert.equal(display.fields.find(field=>field.property==='description')?.after,text);assert.ok(agentTaskDisplaySchema.safeParse(display).success);
  }
  for(const name of ['/Scenes/source.mp4','C:\\Media\\source.mp4','https://example.com/story/source.mp4'])assert.equal(projectAgentTaskChangeDisplay(change('timeline.clip.update','timeline_clip',null,{name,durationFrames:1})).targets[0]?.name,'source.mp4');
});
test('display text normalizes C0/C1 and every directional control while retaining ordinary Unicode text',()=>{
  const controls=['\u0000','\u001f','\u007f','\u0080','\u009f','\u061c','\u200e','\u200f','\u202a','\u202b','\u202c','\u202d','\u202e','\u2066','\u2067','\u2068','\u2069'];
  for(const control of controls){const display=projectAgentTaskChangeDisplay(change('shot.update','shot',null,{prompt:` \talpha${control}beta\n  gamma  `}));assert.equal(display.fields.find(field=>field.property==='description')?.after,'alpha beta gamma');}
  const text='雨 👩‍🎨 cafe\u0301',display=projectAgentTaskChangeDisplay(change('timeline.subtitle.update','timeline_subtitle',null,{text}));assert.equal(display.fields.find(field=>field.property==='subtitleText')?.after,text);
});
test('display truncation preserves complete Unicode characters within existing UTF-16 schema limits',()=>{
  for(const [text,expected] of [['景'.repeat(238)+'😀tail','景'.repeat(238)+'😀'],['景'.repeat(239)+'😀','景'.repeat(239)],['\n'.repeat(8190)+'😀tail','😀']] as const){
    const display=projectAgentTaskChangeDisplay(change('shot.update','shot',null,{prompt:text}));assert.equal(display.fields.find(field=>field.property==='description')?.after,expected);assert.ok(agentTaskDisplaySchema.safeParse(display).success);
  }
  const noPartial=projectAgentTaskChangeDisplay(change('shot.update','shot',null,{prompt:'\n'.repeat(8191)+'😀'}));assert.equal(noPartial.fields.find(field=>field.property==='description'),undefined);
  for(const [name,expected] of [['a'.repeat(78)+'😀tail','a'.repeat(78)+'😀'],['a'.repeat(79)+'😀','a'.repeat(79)]] as const){const display=projectAgentTaskChangeDisplay(change('shot.update','shot',null,{title:name}));assert.equal(display.targets[0]?.name,expected);assert.ok(agentTaskDisplaySchema.safeParse(display).success);}
});
test('generation changes project typed frozen parameters, image input and completed version number without prompts or authority',()=>{
  const video=projectAgentTaskChangeDisplay(change('generation.submit','job',null,{providerId:'mock',model:'mock-video',snapshot:{prompt:'PRIVATE_GENERATION_PROMPT',duration:6,aspectRatio:'16:9',referenceAssetIds:[],parameters:{resolution:'1080p',generateAudio:true,seed:123,scenario:'PRIVATE_SCENARIO'},referenceAssets:[{relativePath:'PRIVATE_MEDIA_PATH'}]},configuration:{secret:'PRIVATE_SECRET'}}));
  assert.deepEqual(video.fields.map(field=>field.property),['provider','model','aspectRatio','durationSeconds','mode','resolution','generateAudio','seed']);assert.equal(video.fields.find(field=>field.property==='mode')?.after,'text_to_video');assert.doesNotMatch(JSON.stringify(video),/PRIVATE_|snapshot|configuration|referenceAssets/u);
  const image=projectAgentTaskChangeDisplay(change('image.generate','image_task',null,{input:JSON.stringify({providerId:'mock',model:'mock-image',purpose:'generate',prompt:'PRIVATE_IMAGE_PROMPT',options:{size:'1024x1024',n:1,quality:'low',outputFormat:'png',background:'opaque'}})}));
  assert.equal(image.fields.find(field=>field.property==='resolution')?.after,'1024x1024');assert.equal(image.fields.find(field=>field.property==='mode')?.after,'text_to_image');assert.equal(image.fields.find(field=>field.property==='count')?.after,1);assert.doesNotMatch(JSON.stringify(image),/PRIVATE_IMAGE|prompt|input/u);
  const version=projectAgentTaskChangeDisplay(change('generation.submit','version',null,{number:3,providerId:'mock',model:'mock-video'}));assert.equal(version.fields.find(field=>field.property==='versionNumber')?.after,3);
  const model=randomUUID(),identity=projectAgentTaskChangeDisplay(change('generation.submit','job',null,{providerId:'mock',model}));assert.equal(identity.fields.find(field=>field.property==='model')?.after,model);
});
test('approval target names remain project-local and metadata lookup is read-only, including unknown historical kinds',()=>{
  const root=mkdtempSync(join(realpathSync(tmpdir()),'mioon-task-display-')),store=openStore(root),foreignStore=openStore(join(root,'foreign')),projectId=store.projectId,foreignProject=foreignStore.projectId,id=randomUUID(),foreignId=randomUUID();
  try{
    for(const selected of [store,foreignStore])selected.put('projects',{id:selected.projectId,name:'Project',revision:1,createdAt:now,updatedAt:now});
    store.put('shots',{id,projectId,title:'Current scene',revision:1,createdAt:now,updatedAt:now});foreignStore.put('shots',{id:foreignId,projectId:foreignProject,title:'PRIVATE_FOREIGN_TARGET',revision:1,createdAt:now,updatedAt:now});
    const read=agentTaskDisplayTargetReader(store,projectId),changes=store.db.prepare('SELECT total_changes() AS n').get()?.n,foreignChanges=foreignStore.db.prepare('SELECT total_changes() AS n').get()?.n,foreignRows=foreignStore.db.prepare('SELECT * FROM shots ORDER BY id').all();
    assert.equal(read({kind:'shot',id})?.title,'Current scene');assert.equal(read({kind:'shot',id:foreignId}),undefined);assert.equal(read({kind:'project',id:foreignProject}),undefined);assert.equal(read({kind:'constructor',id}),undefined);assert.equal(read({kind:'shot',id:'/private/path'}),undefined);
    const foreign=projectAgentTaskStepDisplay(step('mioon_shot_update',{shotId:foreignId,patch:{duration:3}},{kind:'shot',id:foreignId}),read);assert.equal(foreign?.targets[0]?.name,undefined);assert.doesNotMatch(JSON.stringify(foreign),/PRIVATE_FOREIGN_TARGET/u);assert.equal(store.db.prepare('SELECT total_changes() AS n').get()?.n,changes);assert.equal(foreignStore.db.prepare('SELECT total_changes() AS n').get()?.n,foreignChanges);assert.deepEqual(foreignStore.db.prepare('SELECT * FROM shots ORDER BY id').all(),foreignRows);

    const exportId=randomUUID(),exported={id:exportId,projectId,status:'queued',snapshot:[]};
    const exportRow=store.db.prepare('SELECT data FROM exports WHERE id=?');
    const insert=store.db.prepare('INSERT INTO exports(id,projectId,data) VALUES(?,?,?)');
    insert.run(exportId,projectId,JSON.stringify(exported));
    assert.deepEqual(read({kind:'export',id:exportId}),exported);
    const wrongOwner=JSON.stringify({...exported,projectId:foreignProject});
    store.db.prepare('UPDATE exports SET data=? WHERE id=?').run(wrongOwner,exportId);
    assert.equal(read({kind:'export',id:exportId}),undefined);
    assert.equal(exportRow.get(exportId)?.data,wrongOwner);
  }finally{store.close();foreignStore.close();rmSync(root,{recursive:true,force:true});}
});
test('pending tools use exact retained arguments, one-sided global creation parameters and revision-checked generation metadata',()=>{
  const id=randomUUID(),pending=step('mioon_timeline_clip_update',{clipId:id,patch:{gain:0.5,startFrame:90,rect:{x:20,y:30,width:640,height:360},path:'PRIVATE_PATH'}},{kind:'timeline_clip',id});
  const display=projectAgentTaskStepDisplay(pending,()=>({name:'Preview.mp4'}));assert.ok(display);assert.equal(display.targets[0]?.name,'Preview.mp4');assert.ok(display.fields.every(field=>!Object.hasOwn(field,'before')));assert.equal(display.fields.find(field=>field.property==='gainDb')?.after,20*Math.log10(0.5));assert.doesNotMatch(JSON.stringify(display),/PRIVATE_PATH|patch/u);
  const current=projectAgentTaskStepDisplay(pending,()=>({name:'Preview.mp4',gain:1,startFrame:30,durationFrames:120,rect:{x:10,y:15,width:1920,height:1080},private:'PRIVATE_CURRENT'}),true);assert.ok(current);assert.equal(current.fields.find(field=>field.property==='gainDb')?.current,0);assert.equal(current.fields.find(field=>field.property==='startFrame')?.current,30);assert.equal(current.fields.find(field=>field.property==='durationFrames'),undefined);assert.ok(current.fields.every(field=>field.before===undefined));assert.doesNotMatch(JSON.stringify(current),/PRIVATE_CURRENT/u);assert.ok(display.fields.every(field=>field.current===undefined));
  const prose=projectAgentTaskStepDisplay(step('mioon_shot_update',{shotId:id,patch:{prompt:'planned'}},{kind:'shot',id}),()=>({prompt:'Saved description /private/secret bearer SYNTHETIC_SAVED_VALUE',duration:9}),true);assert.ok(prose);assert.equal(prose.fields.length,1);assert.equal(prose.fields[0]?.current,'Saved description /private/secret bearer SYNTHETIC_SAVED_VALUE');
  const image=projectAgentTaskStepDisplay(step('mioon_image_generate',{providerId:'mock',model:'mock-image',purpose:'generate',prompt:'PRIVATE_PROMPT',options:{size:'1024x1024',n:1,quality:'low',outputFormat:'png',background:'opaque'}}));assert.ok(image);assert.equal(image.targets.length,0);assert.ok(image.fields.length>0);assert.ok(image.fields.every(field=>field.targetIndex===undefined));assert.ok(agentTaskDisplaySchema.safeParse(image).success);
  const submitted=step('mioon_generation_submit',{shotId:id,expectedRevision:2,providerId:'mock',model:'mock-video',parameters:{resolution:'1080p'}},{kind:'shot',id});
  const fresh=projectAgentTaskStepDisplay(submitted,()=>({title:'Scene',revision:2,duration:4,aspectRatio:'9:16',referenceAssetIds:[randomUUID()]}));assert.equal(fresh?.fields.find(field=>field.property==='mode')?.after,'image_to_video');assert.equal(fresh?.fields.find(field=>field.property==='durationSeconds')?.after,4);assert.equal(fresh?.fields.find(field=>field.property==='versionNumber'),undefined);
  const stale=projectAgentTaskStepDisplay(submitted,()=>({title:'Scene',revision:3,duration:8,aspectRatio:'16:9',referenceAssetIds:[]}));assert.ok(stale);assert.equal(stale.fields.find(field=>field.property==='durationSeconds'),undefined);assert.equal(stale.fields.find(field=>field.property==='mode'),undefined);
});
test('generation approval displays the requested project or explicit ratio and revision-checked shot ratio',()=>{
  const id=randomUUID(),target={kind:'shot',id};
  const args={shotId:id,expectedRevision:2,providerId:'wan',model:'wan3.0',parameters:{resolution:'720P',aspectRatio:'9:16'}};
  const read=(revision:number)=>()=>({title:'Scene',revision,duration:4,aspectRatio:'9:16',referenceAssetIds:[]});
  for(const [source,ratio] of [
    [{kind:'project',expectedTimelineRevision:7,aspectRatio:'21:9'},'21:9'],
    [{kind:'explicit',aspectRatio:'adaptive'},'adaptive'],
    [{kind:'explicit',aspectRatio:'1:1'},'1:1'],
    [{kind:'shot'},'9:16'],
    [{kind:'project',expectedTimelineRevision:-1,aspectRatio:'16:9'},undefined],
    [{kind:'explicit',aspectRatio:'PRIVATE_RATIO'},undefined],
  ] as const){
    const pending=step('mioon_generation_submit',{...args,aspectSource:source},target);
    const display=projectAgentTaskStepDisplay(pending,read(2));
    assert.ok(agentTaskDisplaySchema.safeParse(display).success);
    assert.equal(display?.fields.find(field=>field.property==='aspectRatio')?.after,ratio);
    assert.doesNotMatch(JSON.stringify(display),/PRIVATE_RATIO|expectedTimelineRevision|aspectSource/u);
  }
  const legacy=projectAgentTaskStepDisplay(step('mioon_generation_submit',args,target),read(2));
  assert.equal(legacy?.fields.find(field=>field.property==='aspectRatio')?.after,'9:16');
  const stale=projectAgentTaskStepDisplay(step('mioon_generation_submit',{...args,aspectSource:{kind:'shot'}},target),read(3));
  assert.equal(stale?.fields.find(field=>field.property==='aspectRatio'),undefined);
  const adaptive=projectAgentTaskStepDisplay(step('mioon_generation_submit',{...args,aspectSource:{kind:'explicit',aspectRatio:'adaptive'}},target),read(2));
  for(const locale of ['zh-Hans','zh-Hant','en','ja'] as const){
    const ratioLabel=translate(locale,'agent.display.field.aspectRatio');
    assert.equal(taskDisplayEntries(adaptive,locale).find(entry=>entry.label===ratioLabel)?.value,translate(locale,'video.wan.adaptive'));
  }
});
test('strict shared display schema rejects arbitrary properties, object values, invalid targets and oversized or nonfinite values',()=>{
  const valid=projectAgentTaskChangeDisplay(change('shot.update','shot',{duration:2},{duration:3}));assert.ok(agentTaskDisplaySchema.safeParse(valid).success);assert.ok(agentTaskDisplaySchema.safeParse({...valid,conflict:true}).success);assert.equal(agentTaskDisplaySchema.safeParse({...valid,conflict:false}).success,false);assert.equal(projectAgentTaskStepDisplay(step('mioon_shot_update',{conflict:true}))?.conflict,undefined);
  for(const altered of [{...valid,snapshot:{}},{...valid,fields:[{...valid.fields[0],property:'prompt'}]},{...valid,fields:[{...valid.fields[0],after:{secret:true}}]},{...valid,fields:[{...valid.fields[0],after:Infinity}]},{...valid,fields:[{...valid.fields[0],current:Infinity}]},{...valid,fields:[{...valid.fields[0],current:'x'.repeat(241)}]},{...valid,fields:[{...valid.fields[0],current:{private:true}}]},{...valid,fields:[{...valid.fields[0],after:'x'.repeat(241)}]},{...valid,fields:[{...valid.fields[0],targetIndex:1}]},{...valid,targets:[{kind:'shot',id:'/private/path'}]}])assert.equal(agentTaskDisplaySchema.safeParse(altered).success,false);
  const emoji=projectAgentTaskChangeDisplay(change('shot.update','shot',null,{prompt:'😀'.repeat(200)}));assert.ok(agentTaskDisplaySchema.safeParse(emoji).success);
});

test('Mio timeline generate approval shows the same generation card fields and title',()=>{
  const shot='11111111-1111-4111-8111-111111111111',clip='22222222-2222-4222-8222-222222222222';
  const planned=step('mioon_sequence_timeline_edit',{kind:'generate',placement:{kind:'main',beforeClipId:clip},
    settings:{providerId:'mock',model:'mock-motion-v1',region:'local',prompt:'PRIVATE_PROMPT_MUST_NOT_LEAK',aspectRatio:'9:16',
      duration:4,parameters:{resolution:'1080p',generateAudio:true,seed:7}}});
  planned.targets=[{kind:'timeline_clip',id:clip,revision:3}];
  const display=projectAgentTaskStepDisplay(planned);
  assert.ok(display);
  assert.equal(display.operation,'generation.submit');
  assert.deepEqual(display.fields.map(field=>field.property),['provider','model','aspectRatio','durationSeconds','mode','resolution','generateAudio','seed']);
  assert.equal(display.fields.find(field=>field.property==='mode')?.after,'text_to_video');
  const entries=taskDisplayEntries(display,'zh-Hans');
  assert.ok(entries.some(entry=>entry.value.includes('mock-motion-v1')));
  assert.equal(taskOperationTitle(display.operation,'zh-Hans'),taskOperationTitle('generation.submit','zh-Hans'));
  assert.doesNotMatch(JSON.stringify(display),/PRIVATE_PROMPT|prompt/u);
  assert.equal(agentTaskDisplaySchema.safeParse(display).success,true);
});
