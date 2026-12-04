import test from 'node:test';
import {projectApiPath} from '../packages/contracts/src/project-file.ts';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,readdir,rm,symlink} from 'node:fs/promises';
import http from 'node:http';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {openStore} from '../packages/business/src/project-file/test-store.ts';
import {createServices,hash} from '../packages/business/src/services.ts';
import {startServer} from './helpers/test-server.ts';
import type {InspectProject} from './helpers/test-server.ts';
import {createServerProject,openServerProject} from './helpers/project-database.ts';
import {mp4HeaderFixture} from './helpers/media-reference-fixtures.ts';
import {publishProjectOutput} from '../packages/business/src/project-output-publication.ts';
import {isProjectExportObservation} from '../packages/business/src/project-export-observation.ts';
import {readOwnedTimelineAsset} from '../packages/business/src/timeline-sources.ts';
import {exportOutputArtifactIdentity} from '../packages/contracts/src/output-artifact.ts';
test('missing export recovery verifies original bytes, never overwrites and preserves frozen rows', {timeout:60000},async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'mioon-export-recovery-')),token='synthetic-export-file-recovery-token',bytes=mp4HeaderFixture('synthetic immutable export fixture');
 // Filled before the server starts and closed before it does.
 const created=createServerProject(root,{name:'Output recovery'}),projectRoot=created.store.projectDir;
 let store:ReturnType<typeof openStore>=created.store;const services=createServices(store,new Map()),project={id:created.projectId},id=randomUUID(),assetId=randomUUID(),requestId=randomUUID(),versionId=randomUUID(),sourceId=randomUUID(),shotId=randomUUID(),stamp='2026-10-19T00:00:00.000Z';
 const record={id,projectId:project.id,requestId,status:'succeeded',orderedVersionIds:[versionId],snapshot:[{versionId,shotId,assetId:sourceId,sha256:'b'.repeat(64)}],assetId,url:`/media/${assetId}`,error:null,createdAt:stamp,updatedAt:stamp};
 const recoveryDirectory=path.join(store.tempDir,'export-recovery'),sha256=createHash('sha256').update(bytes).digest('hex'),stageFile=path.join(store.tempDir,`${assetId}.mp4`);await writeFile(stageFile,bytes,{mode:0o600});
 const {relativePath,...published}=await publishProjectOutput(store,{owner:{kind:'export',id,requestId,inputHash:createHash('sha256').update(exportOutputArtifactIdentity(record)).digest('hex')},assetId,targetKind:'exports',stageFile,mimeType:'video/mp4',sha256,sizeBytes:bytes.length});
 const asset={id:assetId,projectId:project.id,name:'film.mp4',mimeType:'video/mp4',provenance:'export',producer:{kind:'export',id},...published,width:1080,height:1920,duration:1,hasVideo:true,hasAudio:true,url:`/media/${assetId}`,createdAt:stamp};
 store.put('assets',asset);const storedAsset=store.get('assets',assetId);await rm(path.join(projectRoot,relativePath));
 store.put('exports',record);store.db.prepare('INSERT INTO idempotency VALUES(?,?,?,?)').run('export',requestId,hash({projectId:project.id,requestId}),id);await services.drain();store.close();
 let inspect: InspectProject|undefined;
 let server=await startServer({dataDir:root,port:0,token,inspectProject:value=>{inspect=value;}});t.after(async()=>{await server.close();await rm(root,{recursive:true,force:true});});
 const route=()=>`${server.url}${projectApiPath(project.id,'export-files')}?projectId=${project.id}&exportId=${id}`;
 const requestStatus=()=>fetch(route(),{headers:{authorization:`Bearer ${token}`}});
 const get=async()=>{const response=await requestStatus();const value=await response.json();assert.equal(response.status,200,JSON.stringify(value));return value.data;};
 const post=async (body: Buffer)=>fetch(route(),{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/octet-stream'},body: body as BodyInit});
 assert.equal((await fetch(route())).status,401);assert.equal((await get()).status,'missing');
 await t.test('retained-export reads bind the owner and frozen proof and enforce the row byte limit without repairing anything',async()=>{
  assert.ok(inspect);
  const use=inspect;
  const saved=()=>use(project.id,db=>({
   owner:db.prepare('SELECT * FROM exports WHERE id=?').get(id),
   asset:db.prepare('SELECT * FROM assets WHERE id=?').get(assetId),
   receipt:db.prepare("SELECT * FROM idempotency WHERE scope='export' AND requestId=?").get(requestId),
  }));
  const observed=()=>use(project.id,db=>{
   const output=readOwnedTimelineAsset(db,project.id,assetId);
   assert.ok(output);
   return isProjectExportObservation(db,project.id,id,{...output});
  });
  const original=saved(),originalData=original.owner?.data;
  assert.ok(typeof originalData==='string');
  assert.equal(observed(),true,'the metadata proof does not require the missing file');
  const setOwner=(data:string)=>use(project.id,db=>db.prepare('UPDATE exports SET data=? WHERE id=?').run(data,id));
  const setReceipt=(resourceId:string)=>use(project.id,db=>db.prepare("UPDATE idempotency SET resourceId=? WHERE scope='export' AND requestId=?").run(resourceId,requestId));
  const oversized=JSON.stringify({...record,padding:'界'.repeat(1_400_000)});
  const byteLimit=4*1024*1024;
  assert.ok(oversized.length<byteLimit&&Buffer.byteLength(oversized)>byteLimit);
  const damagedOwners=[
   ['different JSON owner',{...record,id:randomUUID()}],
   ['frozen source changed',{...record,snapshot:[{...record.snapshot[0],sha256:'c'.repeat(64)}]}],
  ] as const;
  const expectUnavailable=async (label:string,expectedObservation:boolean)=>{
   const damaged=saved();
   assert.equal(observed(),expectedObservation,label);
   const reply=await requestStatus();
   assert.equal(reply.status,409,label);
   assert.equal((await reply.json()).error.code,'EXPORT_FILE_UNAVAILABLE',label);
   assert.deepEqual(saved(),damaged,label);
  };
  try{
   for(const [label,owner] of damagedOwners){
    setOwner(JSON.stringify(owner));
    await expectUnavailable(label,false);
   }
   setOwner(oversized);
   await expectUnavailable('the row crosses the UTF-8 byte limit',false);
   setOwner(originalData);
   setReceipt(randomUUID());
   await expectUnavailable('the recovery receipt belongs to a different export',true);
  }finally{
   setOwner(originalData);
   setReceipt(id);
  }
  assert.deepEqual(saved(),original);
  assert.equal((await get()).status,'missing');
  await assert.rejects(readFile(path.join(projectRoot,relativePath)),{code:'ENOENT'});
 });
 let response=await post(bytes.subarray(0,-1));assert.equal(response.status,400);assert.equal((await response.json()).error.code,'EXPORT_FILE_SIZE_MISMATCH');
 await assert.rejects(readdir(recoveryDirectory),{code:'ENOENT'});
 response=await post(Buffer.alloc(bytes.length,'z'));assert.equal(response.status,400);assert.equal((await response.json()).error.code,'EXPORT_FILE_HASH_MISMATCH');assert.equal((await get()).status,'missing');
 response=await post(bytes);assert.equal(response.status,200);assert.equal((await response.json()).data.status,'present');assert.deepEqual(await readFile(path.join(projectRoot,relativePath)),bytes);
 response=await post(Buffer.from('must never replace'));assert.equal(response.status,200);await response.arrayBuffer();assert.deepEqual(await readFile(path.join(projectRoot,relativePath)),bytes);
 for(const contender of [Buffer.from('newly appeared foreign bytes'),bytes]){
  await rm(path.join(projectRoot,relativePath));
  const priorStages=new Set(await readdir(recoveryDirectory));
  const request=http.request(route(),{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/octet-stream','content-length':bytes.length}});
  const reply=new Promise<number>((resolve,reject)=>{request.on('response',reply=>{reply.resume();reply.on('end',()=>resolve(reply.statusCode!));});request.on('error',reject);});
  const half=Math.floor(bytes.length/2);request.write(bytes.subarray(0,half));
  const deadline=Date.now()+5000;
  while(!(await readdir(recoveryDirectory)).some(name=>name.startsWith('.recover-')&&!priorStages.has(name))){assert.ok(Date.now()<deadline,'recovery created its private stage');await new Promise(resolve=>setTimeout(resolve,10));}
  await writeFile(path.join(projectRoot,relativePath),contender,{flag:'wx',mode:0o600});request.end(bytes.subarray(half));
  assert.ok(await reply>=400,'an output that reappears during recovery is never adopted');assert.deepEqual(await readFile(path.join(projectRoot,relativePath)),contender);
 }
 await server.close();store=openServerProject(root,project.id);assert.deepEqual(store.get('exports',id),record);assert.deepEqual(store.get('assets',assetId),storedAsset);store.close();
 await rm(path.join(projectRoot,relativePath));await writeFile(path.join(root,'external'),bytes,{mode:0o600});await symlink(path.join(root,'external'),path.join(projectRoot,relativePath));
 server=await startServer({dataDir:root,port:0,token});response=await post(bytes);assert.ok(response.status>=400);await response.arrayBuffer();assert.deepEqual(await readFile(path.join(root,'external')),bytes);
});
