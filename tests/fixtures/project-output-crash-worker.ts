import path from 'node:path';
import {mock} from 'node:test';
import {openProjectStore} from '../../packages/business/src/project-file/index.ts';
import {registerProjectMediaStore} from '../../packages/business/src/project-media-storage.ts';
import {publishProjectOutput,assertPublishedProjectOutput,markProjectOutputRegistered,setProjectOutputPublicationTestHooks} from '../../packages/business/src/project-output-publication.ts';
import type {ProjectOutputInput,PublishedProjectOutput} from '../../packages/business/src/project-output-publication.ts';
import {appleDoubleFixture,nativeAppleDoubleFixture} from '../helpers/apple-double-fixture.ts';
import {failProjectMountRead} from '../helpers/project-volume-fixture.ts';

const input=JSON.parse(process.argv[2]??'null') as {root:string;projectFile:string;publication:ProjectOutputInput;point:string;forceCopy:boolean;unknownMount?:boolean; companion?:'native'|'manual'};
if(input.unknownMount)failProjectMountRead({mock,after(){}});
const store=openProjectStore({projectFile:input.projectFile,locate:()=>({localDir:path.join(input.root,'local'),cacheDir:path.join(input.root,'cache'),tempDir:path.join(input.root,'tmp')})});
registerProjectMediaStore(store);
const crash=()=>{process.kill(process.pid,'SIGKILL');throw Error('SIGKILL did not terminate the worker');};
setProjectOutputPublicationTestHooks(store,{forceCopy:input.forceCopy,fault:(point,proof,workingFile)=>{
 if(point==='after_target_identity'&&input.companion==='native') nativeAppleDoubleFixture(workingFile!, 'original');
 if(point==='after_visible_create'&&input.companion==='manual') appleDoubleFixture(path.join(store.projectDir,proof.relativePath));
 if(point===input.point)crash();
}});
const atomicExport=input.publication.targetKind==='exports';
const register=(output:PublishedProjectOutput):void=>{
 const {relativePath:_relative,...stored}=output;
 store.put('assets',{id:input.publication.assetId,projectId:store.projectId,name:'Crash output.png',mimeType:'image/png',width:64,height:64,...stored,provenance:atomicExport?'export':'generated',createdAt:'2026-11-03T00:00:00.000Z'});
};
const output=await publishProjectOutput(store,input.publication,{},atomicExport?register:undefined);
if(input.point==='before_database_commit')crash();
if(!atomicExport)store.tx(()=>{assertPublishedProjectOutput(store,output.publication);register(output);});
if(input.point==='after_database_commit')crash();
await markProjectOutputRegistered(store,output.publication);
throw Error('The requested crash point was not reached');
