import {closeSync,constants,fstatSync,fsyncSync,lstatSync,openSync,readFileSync,readSync,rmSync,statfsSync} from 'node:fs';
import type {BigIntStats} from 'node:fs';
import path from 'node:path';
import {backup,DatabaseSync} from 'node:sqlite';
import {ensurePrivateDirectory,PrivateStorageError,validateManagedFile,validatePrivateDirectory} from '../../../contracts/src/private-storage.ts';
import {AppError} from '../../../contracts/src/app-error.ts';
import {isProjectId} from '../../../contracts/src/project-file.ts';
import {AGENT_TASK_STATUSES} from '../../../contracts/src/agent-tasks-v2.ts';
import {isAppLibraryHeld} from '../app-db/connection.ts';
import {fileIdentityOfStats} from '../app-db/identity.ts';
import {isProjectFileHeld} from './held-files.ts';
import {readTimelineStorage} from './timeline-storage.ts';
import {assertNoFormat4Restore,inspectProjectFileReadOnly,openClosedProjectSnapshotConnection} from './connection.ts';
import type {ProjectReadFormatOptions} from './connection.ts';
import {isHotJournal,isSuperJournalInUse,superJournalsIn} from './journals.ts';
import {projectFileError,isSqliteBusy,isSqliteCorrupt,PROJECT_COPY_SOURCE_STATE_FIELDS} from './errors.ts';
import {FORMAT4_HISTORY_SCHEMA_VERSION,FORMAT4_PROJECT_SCHEMA_VERSION,FORMAT5_HISTORY_SCHEMA_VERSION,FORMAT5_PROJECT_SCHEMA_VERSION,FORMAT6_HISTORY_SCHEMA_VERSION,FORMAT6_PROJECT_SCHEMA_VERSION,HISTORY_APPLICATION_ID,HISTORY_SCHEMA_VERSION,PROJECT_FILE_APPLICATION_ID,PROJECT_FILE_SCHEMA_VERSION} from './schema/databases.ts';
import {HISTORY_UPGRADES} from './schema/history-upgrades.ts';
import {compareManifest,readSchemaManifest} from './schema/manifest-check.ts';
import {historyManifestForVersion} from './schema/format-manifests.ts';
import {sameContentStamp} from './content-stamp.ts';
import {PROJECT_BACKUP_APPLICATION_ID,readCopiedProjectIdentity,syncCopiedFile} from './backup.ts';
import type {ProjectBackupIdentity} from './backup.ts';
import {PROJECT_FORMAT_READ_ONLY_LIMITS, projectFormatReadOnlyViewSchema} from '../../../contracts/src/project-format-upgrade.ts';
import type {ProjectFormatReadOnlyView, ProjectFormatUpgradePreview} from '../../../contracts/src/project-format-upgrade.ts';

export interface CaptureClosedProjectSnapshotOptions {
 readonly projectFile:string;
 readonly historyFile:(projectId:string)=>string;
 /** An application-private, request-owned staging directory, never the source records. */
 readonly directory:string;
 /** A signed template binds its prior byte verification to this exact generation. */
 readonly expectedProjectGeneration?:string;
 readonly format4?:ProjectReadFormatOptions;
 readonly assertMutationAllowed?:()=>void;
 /** Trusted crash/concurrency seam, never taken from an external request. */
 readonly onBoundary?:(boundary:'locked'|'project-copied'|'history-copied')=>void|Promise<void>;
}
export interface ClosedProjectSnapshot {
 readonly identity:ProjectBackupIdentity;
 /** Verified private MioB input for the ordinary owner-change copy builder. */
 readonly projectFile:string;
 readonly historyFile:string|null;
}
export interface ProjectTrashFileGeneration {
 readonly dev:string;
 readonly ino:string;
 readonly size:number;
 readonly mtimeNs:string;
 readonly ctimeNs:string;
 readonly birthtimeNs:string;
}
interface ClosedProjectTrashHistory {
 readonly formatVersion:number;
 readonly seenContentSequence:number;
 readonly seenContentToken:string|null;
 readonly hasBlockingMio:boolean;
}
export interface ClosedProjectTrashInspection {
 readonly projectFile:string;
 readonly identity:ProjectBackupIdentity;
 readonly revision:number;
 readonly generation:ProjectTrashFileGeneration;
 readonly history:ClosedProjectTrashHistory|null;
}
export interface InspectClosedProjectForTrashOptions {
 readonly projectFile:string;
 readonly historyFile:(projectId:string)=>string;
 readonly format4?:ProjectReadFormatOptions;
 readonly assertMutationAllowed?:()=>void;
 /** A trusted caller can check ownership inside the validated read-only pair. */
 readonly assertHistory?:(db:DatabaseSync,projectId:string)=>void;
}
const pragma=(db:DatabaseSync,name:string):unknown=>Object.values(db.prepare(`PRAGMA ${name}`).get()??{})[0];
const invalid=(database:'project'|'history',reason:'schema'|'metadata'|'hot-journal'|'not-a-regular-file'|'unusable'|'foreign-key'|'project-mismatch'|'application-id'='schema'):AppError=>
 projectFileError('PROJECT_INVALID',{database,reason});
const stamp=(info:BigIntStats):string=>PROJECT_COPY_SOURCE_STATE_FIELDS.map(field=>info[field]).join(':');
function metadata(file:string,database:'project'|'history'):BigIntStats {
 const info=lstatSync(file,{bigint:true});
 if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1n)throw invalid(database,'not-a-regular-file');
 if(isProjectFileHeld({dev:String(info.dev),ino:String(info.ino)})||isAppLibraryHeld({dev:String(info.dev),ino:String(info.ino)}))
  throw projectFileError('PROJECT_LOCKED',{database,reason:'locked'});
 return info;
}
function journals(file:string,database:'project'|'history'):void {
 for(const suffix of ['-journal','-wal','-shm']){
  const entry=lstatSync(file+suffix,{bigint:true,throwIfNoEntry:false});
  if(!entry)continue;
  // Journal reads must not close an alias of another held SQLite inode.
  metadata(file+suffix,database);
  if(suffix!=='-journal'||isHotJournal(file+suffix))throw invalid(database,'hot-journal');
 }
}
function historyHeader(file:string,expected:BigIntStats):void {
 const fd=openSync(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{
  const actual=fstatSync(fd,{bigint:true}),header=Buffer.alloc(100);
  if(stamp(actual)!==stamp(expected)||readSync(fd,header,0,100,0)!==100||header.toString('latin1',0,16)!=='SQLite format 3\u0000')throw invalid('history');
  if(header.readUInt32BE(68)!==HISTORY_APPLICATION_ID)throw invalid('history','application-id');
  if(header[18]!==1||header[19]!==1)throw invalid('history');
 }finally{closeSync(fd);}
}

function assertSameCopySourceState(database: 'project' | 'history', before: BigIntStats, after: BigIntStats): void {
 if (stamp(after) === stamp(before)) return;
 const sourceStateChanges = Object.fromEntries(PROJECT_COPY_SOURCE_STATE_FIELDS
  .filter(field => before[field] !== after[field])
  .map(field => [field, {before: String(before[field]), after: String(after[field])}]));
 throw projectFileError('PROJECT_INVALID', {database, reason: 'unusable', sourceStateChanges});
}
function assertCopySourceState(file: string, database: 'project' | 'history', before: BigIntStats): void {
 assertSameCopySourceState(database, before, lstatSync(file, {bigint: true}));
}

function needsDarwinCopySourceSync(file: string): boolean {
 if(process.platform!=='darwin')return false;
 // The type number is boot-local. Compare with this Mac's APFS Data volume
 // without making snapshot preparation depend on a mount-table subprocess.
 try {
  const apfs=statfsSync('/System/Volumes/Data').type,source=statfsSync(file).type;
  return apfs!==0&&source!==0&&source!==apfs;
 }catch{return false;}
}

function captureProjectMetadata(file: string, before: BigIntStats): BigIntStats {
 if(!needsDarwinCopySourceSync(file))return before;
 const sameFile=(actual: BigIntStats): boolean=>actual.isFile()&&actual.nlink===1n&&actual.dev===before.dev&&
  actual.ino===before.ino&&actual.birthtimeNs===before.birthtimeNs&&actual.size===before.size;
 // Close this descriptor before SQLite acquires POSIX locks on the source.
 const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try {
  const opened=fstatSync(fd,{bigint:true});
  if(!sameFile(opened))throw invalid('project','unusable');
  assertSameCopySourceState('project',before,opened);
  // FAT can expose a deferred modification time while the backup reads the
  // vnode. Flush once before fixing the baseline. Never retry a changed source.
  try {fsyncSync(fd);}
  catch(error){
   const code=(error as NodeJS.ErrnoException).code;
   if(!['ENOTSUP','EOPNOTSUPP','EINVAL','EROFS','EBADF','EACCES','EPERM'].includes(code??''))throw error;
   const named=metadata(file,'project');
   if(!sameFile(named))throw invalid('project','unusable');
   assertSameCopySourceState('project',before,named);
   return before;
  }
  const synced=fstatSync(fd,{bigint:true}),named=metadata(file,'project');
  if(!sameFile(synced)||!sameFile(named))throw invalid('project','unusable');
  assertSameCopySourceState('project',synced,named);
  return named;
 }finally{closeSync(fd);}
}

function validateHistory(db:DatabaseSync,schema:string,identity:Pick<ProjectBackupIdentity,'projectId'|'formatVersion'>,format4?:ProjectReadFormatOptions):Omit<ClosedProjectTrashHistory,'hasBlockingMio'> {
 if(pragma(db,`${schema}.application_id`)!==HISTORY_APPLICATION_ID||pragma(db,`${schema}.journal_mode`)!=='delete'||pragma(db,`${schema}.encoding`)!=='UTF-8')throw invalid('history');
 const versions=db.prepare(`SELECT version FROM ${schema}.schema_version`).all();
 if(versions.length!==1||typeof versions[0].version!=='number')throw invalid('history');
 const version=versions[0].version;
 const maximum=format4?.allowFormat6&&identity.formatVersion===FORMAT6_PROJECT_SCHEMA_VERSION?FORMAT6_HISTORY_SCHEMA_VERSION
  :format4&&!format4.allowFormat6?FORMAT4_HISTORY_SCHEMA_VERSION:FORMAT5_HISTORY_SCHEMA_VERSION;
 if(version>maximum)throw projectFileError('PROJECT_FORMAT_NEWER',{database:'history',reason:'format-newer',formatVersion:version,supportedFormatVersion:maximum});
 const expected=historyManifestForVersion(version)??HISTORY_UPGRADES.find(item=>item.from.version===version)?.from;
 if(!expected)throw invalid('history');
 const diff=compareManifest(readSchemaManifest(db,schema),expected.entries);
 if(diff.changed.length||diff.missing.length||diff.unexpected.length)throw invalid('history');
 const states=db.prepare(`SELECT * FROM ${schema}.history_state`).all(),row=states[0];
 if(states.length!==1||row.singleton!==1||row.projectId!==identity.projectId||!isProjectId(row.projectId))throw invalid('history','project-mismatch');
 if(typeof row.seenContentSequence!=='number'||!Number.isSafeInteger(row.seenContentSequence)||row.seenContentSequence<0
  ||Object.hasOwn(row,'seenContentToken')&&row.seenContentToken!==null&&(typeof row.seenContentToken!=='string'||!/^[a-f0-9]{32}$/u.test(row.seenContentToken)))throw invalid('history','metadata');
 if(pragma(db,`${schema}.quick_check`)!=='ok')throw invalid('history');
 if(db.prepare(`PRAGMA ${schema}.foreign_key_check`).get()!==undefined)throw invalid('history','foreign-key');
 return {formatVersion:version,seenContentSequence:row.seenContentSequence,seenContentToken:typeof row.seenContentToken==='string'?row.seenContentToken:null};
}

/** Read the actual persisted state, including runs older than journal.list's
 * last-100 window. Callers own the already-validated connection/profile. */
export function hasBlockingMioRun(db:DatabaseSync,projectId:string,schema:'main'|'history'='main'):boolean {
 if(!isProjectId(projectId)||!['main','history'].includes(schema))throw new TypeError('Mio admission requires a project ID and a fixed database schema');
 const tables=db.prepare(`SELECT name FROM ${schema}.sqlite_schema WHERE type='table' AND name IN ('mio_runs','agent_task_runs_v2')`).all();
 const table=tables.some(row=>row.name==='mio_runs')?'mio_runs':tables.some(row=>row.name==='agent_task_runs_v2')?'agent_task_runs_v2':null;
 if(!table)throw invalid('history','schema');
 // The frozen v2 table had no enum CHECK; an unknown state is not idle.
 if(table==='agent_task_runs_v2'&&db.prepare(`SELECT 1 FROM ${schema}.${table} WHERE projectId=? AND status NOT IN (${AGENT_TASK_STATUSES.map(()=>'?').join(',')}) LIMIT 1`).get(projectId,...AGENT_TASK_STATUSES)!==undefined)throw invalid('history','metadata');
 return db.prepare(`SELECT 1 FROM ${schema}.${table} WHERE projectId=? AND status IN ('accepted','running','paused','awaiting_approval','awaiting_answer','interrupted') LIMIT 1`).get(projectId)!==undefined;
}

/** Closed callers have already checked the exact history manifest. Live callers
 * have a validated store, but may be on a format without a processing table. */
export function hasPendingTimelineProcessing(db:DatabaseSync,projectId:string,schema:'main'|'history'='main'):boolean {
 if(!db.prepare(`SELECT 1 FROM ${schema}.sqlite_schema WHERE type='table' AND name='timeline_processing_tasks'`).get())return false;
 return db.prepare(`SELECT 1 FROM ${schema}.timeline_processing_tasks
  WHERE projectId IS NOT ? OR state IS NULL OR state NOT IN ('ready','failed','cancelled') LIMIT 1`).get(projectId)!==undefined;
}

const trashGeneration=(info:BigIntStats):ProjectTrashFileGeneration=>{
 const size=Number(info.size);
 if(!Number.isSafeInteger(size)||size<0)throw invalid('project','metadata');
 return {...fileIdentityOfStats(info),size,mtimeNs:String(info.mtimeNs),ctimeNs:String(info.ctimeNs),birthtimeNs:String(info.birthtimeNs)};
};
const trashStamp=(info:BigIntStats):string=>[stamp(info),info.birthtimeNs].join(':');
function checkTrashGeneration(file:string,before:BigIntStats,database:'project'|'history'):void {
 const after=lstatSync(file,{bigint:true});
 if(!after.isFile()||after.isSymbolicLink()||after.nlink!==1n||trashStamp(after)!==trashStamp(before))throw invalid(database,'unusable');
}
function trashSuperJournals(directory:string,database:'project'|'history'):void {
 for(const journal of superJournalsIn(directory)){
  metadata(journal,database);
  // A forged super-journal can list an alias of a live SQLite database.
  // Refuse every such inode before the journal parser opens any of them.
  for(const listed of readFileSync(journal,'utf8').split('\u0000').filter(Boolean)){
   if(!path.isAbsolute(listed))throw invalid(database,'hot-journal');
   if(lstatSync(listed,{throwIfNoEntry:false}))metadata(listed,database);
  }
  if(isSuperJournalInUse(journal))throw invalid(database,'hot-journal');
 }
}

/** Only for checks that finish before dispatching a move or rename. */
export function processingHistoryUnverified(projectId:string,code:'PROJECT_HOST_BUSY'|'LOCAL_RECORDS_IN_USE'):AppError {
 return new AppError(code,'无法查证本机记录。请检查本机记录的访问权限后重试。',409,
  {projectId,reason:'PROCESSING_HISTORY_UNVERIFIED',mutationOutcome:'not_applied'});
}

/** Orphan records have no portable project to pair with. Prove their history
 * stands alone, without recovering journals or opening a writer. */
export function inspectClosedHistoryProcessing(directory:string,projectId:string):boolean {
 const file=path.join(directory,'history.db');
 if(!validatePrivateDirectory(directory,{allowMissing:true}))return false;
 assertNoFormat4Restore(directory,projectId);
 if(lstatSync(path.join(directory,'history-switch-active.json'),{throwIfNoEntry:false}))throw invalid('history','unusable');
 trashSuperJournals(directory,'history');
 if(!lstatSync(file,{throwIfNoEntry:false})){
  for(const suffix of ['-journal','-wal','-shm'])if(lstatSync(file+suffix,{throwIfNoEntry:false}))throw invalid('history','hot-journal');
  return false;
 }
 validateManagedFile(file,{root:directory});
 const before=metadata(file,'history');
 journals(file,'history');
 historyHeader(file,before);
 const connection=openClosedProjectSnapshotConnection({projectFile:file});
 let pending:boolean;
 try{
  const db=connection.db;
  db.exec('BEGIN');
  validateHistory(db,'main',{projectId,formatVersion:FORMAT6_PROJECT_SCHEMA_VERSION},{allowFormat6:true});
  pending=hasPendingTimelineProcessing(db,projectId);
  db.exec('COMMIT');
 }finally{connection.close();}
 checkTrashGeneration(file,before,'history');
 journals(file,'history');
 return pending;
}

/** Closed-source inspection only: no writable opener, upgrades, snapshots or
 * records creation. Every descriptor is released before the OS trash call. */
export function inspectClosedProjectForTrash(options:InspectClosedProjectForTrashOptions):ClosedProjectTrashInspection {
 if(!path.isAbsolute(options.projectFile))throw new TypeError('Closed project inspection requires an absolute project path');
 const projectFile=path.resolve(options.projectFile),assertAllowed=options.assertMutationAllowed??(()=>{});
 assertAllowed();
 let connection:ReturnType<typeof openClosedProjectSnapshotConnection>|undefined,active:'project'|'history'='project';
 try{
  const before=metadata(projectFile,'project');journals(projectFile,'project');
  trashSuperJournals(path.dirname(projectFile),'project');
  const inspected=inspectProjectFileReadOnly(projectFile,options.format4),historyFile=options.historyFile(inspected.projectId);
  if(typeof historyFile!=='string'||!path.isAbsolute(historyFile))throw new TypeError('Closed project inspection requires an absolute history path');
  const history=path.resolve(historyFile);
  active='history';
  const historyInfo=lstatSync(history,{bigint:true,throwIfNoEntry:false});
  assertNoFormat4Restore(path.dirname(history),inspected.projectId);
  if(lstatSync(path.join(path.dirname(history),'history-switch-active.json'),{throwIfNoEntry:false}))
   throw new AppError('PROJECT_HISTORY_SWITCH_PENDING','本机记录切换尚未完成，未更改项目。',409,{projectId:inspected.projectId});
  let historyBefore:BigIntStats|undefined;
  if(historyInfo){
   historyBefore=metadata(history,'history');validateManagedFile(history,{root:path.dirname(history)});journals(history,'history');
   historyHeader(history,historyBefore);
  }else{
   // Orphan sidecars are uncertainty, not evidence of an empty local history.
   for(const suffix of ['-journal','-wal','-shm'])if(lstatSync(history+suffix,{throwIfNoEntry:false}))throw invalid('history','hot-journal');
  }
  trashSuperJournals(path.dirname(history),'history');
  active=historyBefore?'history':'project';
  connection=openClosedProjectSnapshotConnection({projectFile,...(historyBefore?{historyFile:history}:{})});
  const db=connection.db;db.exec('BEGIN');active='project';
  const identity=readCopiedProjectIdentity(db,PROJECT_FILE_APPLICATION_ID,Number(before.size));
  if(identity.projectId!==inspected.projectId||identity.contentSequence!==inspected.contentSequence||identity.contentToken!==inspected.contentToken)throw invalid('project','metadata');
  const row=db.prepare('SELECT data FROM projects WHERE id=?').get(identity.projectId);
  let project:unknown;
  try{if(typeof row?.data!=='string'||Buffer.byteLength(row.data)>4*1024*1024)throw invalid('project','metadata');project=JSON.parse(row.data);}catch{throw invalid('project','metadata');}
  if(project===null||typeof project!=='object'||Array.isArray(project)||!('id' in project)||project.id!==identity.projectId
   ||!('revision' in project)||typeof project.revision!=='number'||!Number.isSafeInteger(project.revision)||project.revision<1)throw invalid('project','metadata');
  let historyResult:ClosedProjectTrashHistory|null=null;
  if(historyBefore){
   active='history';
   historyResult={...validateHistory(db,'history',identity,options.format4),hasBlockingMio:hasBlockingMioRun(db,identity.projectId,'history')};
   options.assertHistory?.(db,identity.projectId);
  }
  active='history';
  assertNoFormat4Restore(path.dirname(history),identity.projectId);
  assertAllowed();
  active='project';checkTrashGeneration(projectFile,before,'project');
  if(historyBefore){active='history';checkTrashGeneration(history,historyBefore,'history');}
  db.exec('COMMIT');connection.close();connection=undefined;
  // Recheck after releasing our own held identities; no handle escapes.
  active='project';checkTrashGeneration(projectFile,before,'project');
  active='history';if(historyBefore)checkTrashGeneration(history,historyBefore,'history');
  assertNoFormat4Restore(path.dirname(history),identity.projectId);
  assertAllowed();
  return {projectFile,identity,revision:project.revision,generation:trashGeneration(before),history:historyResult};
 }catch(error){
  if(connection?.db.isOpen&&connection.db.isTransaction)connection.db.exec('ROLLBACK');
  if(error instanceof AppError)throw error;
  const code=(error as {code?:unknown}|null)?.code;
  if(active==='history'&&(code==='EACCES'||code==='EPERM'||code==='EIO'||error instanceof PrivateStorageError&&error.reason==='IO_ERROR'))
   throw projectFileError('PROJECT_ACCESS_DENIED',{database:'history',reason:'access-denied'});
  if(isSqliteBusy(error))throw projectFileError('PROJECT_LOCKED',{database:active,reason:'locked'});
  if(isSqliteCorrupt(error))throw invalid(active);
  if((error as {code?:unknown})?.code==='ENOENT')throw projectFileError(active==='project'?'PROJECT_MISSING':'PROJECT_INVALID',{database:active,reason:active==='project'?'missing':'unusable'});
  throw error;
 }finally{connection?.close();}
}

/** A cold portable-project view. Keep the descriptor and transaction entirely
 * inside the kernel and leave the paired records, cache and media unopened. */
export function previewClosedProjectFormatUpgrade(file: string, projectId: string, historyFile: string): ProjectFormatUpgradePreview {
 const projectFile=path.resolve(file);
 let connection:ReturnType<typeof openClosedProjectSnapshotConnection>|undefined,active:'project'|'history'='project';
 try{
  const before=metadata(projectFile,'project');journals(projectFile,'project');
  const source=inspectProjectFileReadOnly(projectFile);
  if(source.projectId!==projectId)throw invalid('project','project-mismatch');
  assertNoFormat4Restore(path.dirname(historyFile),projectId);
  active='history';journals(historyFile,'history');
  const history=lstatSync(historyFile,{bigint:true,throwIfNoEntry:false})?metadata(historyFile,'history'):undefined;
  if(history){validateManagedFile(historyFile,{root:path.dirname(historyFile)});historyHeader(historyFile,history);}
  active='project';connection=openClosedProjectSnapshotConnection({projectFile,...(history?{historyFile}:{})});
  const db=connection.db;db.exec('BEGIN');
  const identity=readCopiedProjectIdentity(db,PROJECT_FILE_APPLICATION_ID,Number(before.size));
  if(identity.projectId!==projectId||!sameContentStamp(source,identity))throw invalid('project','metadata');
  active='history';const historyVersion=history?validateHistory(db,'history',identity).formatVersion:null;
  if(history&&stamp(lstatSync(historyFile,{bigint:true}))!==stamp(history))throw invalid('history','unusable');
  active='project';if(stamp(lstatSync(projectFile,{bigint:true}))!==stamp(before))throw invalid('project','unusable');
  db.exec('COMMIT');
  return {...source,projectVersion:PROJECT_FILE_SCHEMA_VERSION,historyVersion,targetProjectVersion:FORMAT4_PROJECT_SCHEMA_VERSION,targetHistoryVersion:FORMAT4_HISTORY_SCHEMA_VERSION};
 }catch(error){
  if(error instanceof AppError)throw error;
  if(isSqliteBusy(error))throw projectFileError('PROJECT_LOCKED',{database:active,reason:'locked'});
  const code=(error as {code?:unknown})?.code;
  if(code==='ENOENT'&&active==='project')throw projectFileError('PROJECT_MISSING',{database:'project',reason:'missing'});
  if(code==='EACCES'||code==='EPERM')throw projectFileError('PROJECT_ACCESS_DENIED',{database:active,reason:'access-denied'});
  throw invalid(active,'metadata');
 }finally{connection?.close();}
}

export function readClosedProjectForFormatUpgrade(file: string, projectId: string, expected?: ProjectFormatUpgradePreview,
  admitFormat5?: true): ProjectFormatReadOnlyView {
 const projectFile=path.resolve(file),limit=PROJECT_FORMAT_READ_ONLY_LIMITS.items;
 let connection:ReturnType<typeof openClosedProjectSnapshotConnection>|undefined;
 try{
  const before=metadata(projectFile,'project');journals(projectFile,'project');
  const inspected=inspectProjectFileReadOnly(projectFile,admitFormat5?undefined:{});
  if(inspected.projectId!==projectId||expected&&!sameContentStamp(inspected,expected))throw invalid('project','project-mismatch');
  connection=openClosedProjectSnapshotConnection({projectFile});
  const db=connection.db;db.exec('BEGIN');
  const identity=readCopiedProjectIdentity(db,PROJECT_FILE_APPLICATION_ID,Number(before.size));
  if(identity.projectId!==projectId
    || identity.formatVersion!==PROJECT_FILE_SCHEMA_VERSION&&identity.formatVersion!==FORMAT4_PROJECT_SCHEMA_VERSION&&
        !(admitFormat5&&identity.formatVersion===FORMAT5_PROJECT_SCHEMA_VERSION)
    ||!sameContentStamp(inspected,identity))throw invalid('project','metadata');
  const project=db.prepare(`SELECT json_extract(data,'$.name') AS name,json_extract(data,'$.description') AS description FROM projects WHERE id=?`).get(projectId);
  if(!project)throw invalid('project','metadata');
  const versionCounts=db.prepare(`SELECT json_extract(data,'$.shotId') AS id,count(*) AS count FROM versions WHERE projectId=? GROUP BY 1`).all(projectId);
  const versions=new Map(versionCounts.map(row=>[row.id,row.count]));
  const active = identity.formatVersion === FORMAT5_PROJECT_SCHEMA_VERSION ? ' AND archivedAt IS NULL' : '';
  const visibleNodes = active ? " AND json_extract(data,'$.type') IN ('text','image','video','audio','previs')" : '';
  const shots=db.prepare(`SELECT id,json_extract(data,'$.title') AS title,json_extract(data,'$.orderIndex') AS orderIndex,
     json_extract(data,'$.duration') AS duration FROM shots WHERE projectId=?${active} ORDER BY orderIndex,id LIMIT ?`).all(projectId,limit+1);
  const nodes=db.prepare(`SELECT id,json_extract(data,'$.label') AS label,json_extract(data,'$.type') AS type
     FROM nodes WHERE projectId=?${active}${visibleNodes} ORDER BY id LIMIT ?`).all(projectId,limit+1);
  const timelineSnapshot=readTimelineStorage(db,projectId,{maxBytes:16*1024*1024});
  const display=(value:unknown, max:number=PROJECT_FORMAT_READ_ONLY_LIMITS.text)=>typeof value==='string'?value.slice(0,max).replace(/[\uD800-\uDBFF]$/u,''):'';
  const projectDescription=display(project.description,2000);
  let truncated=shots.length>limit||nodes.length>limit;
  let timeline:unknown=null;
  if(timelineSnapshot){
   if(timelineSnapshot.timeline===null||typeof timelineSnapshot.timeline!=='object')throw invalid('project','metadata');
   const {width,height,fps,durationFrames,tracks,clips}=timelineSnapshot.timeline as Record<string,unknown>;
   if(!Array.isArray(tracks)||!Array.isArray(clips))throw invalid('project','metadata');
   truncated ||= tracks.length>limit||clips.length>limit;
   timeline={width,height,fps,durationFrames,tracks:tracks.slice(0,limit).map(({id,name,kind})=>({id,name:display(name),kind})),
    clips:clips.slice(0,limit).map(({id,name,trackId,startFrame,durationFrames})=>({id,name:display(name),trackId,startFrame,durationFrames}))};
  }
  const result=projectFormatReadOnlyViewSchema.safeParse({projectId,name:display(project.name),description:projectDescription,
   projectVersion:identity.formatVersion,shots:shots.slice(0,limit).map(row=>({...row,title:display(row.title),versionCount:versions.get(row.id)??0})),
   nodes:nodes.slice(0,limit).map(row=>({...row,label:display(row.label)})),timeline,truncated});
  if(!result.success||Buffer.byteLength(JSON.stringify(result.data))>PROJECT_FORMAT_READ_ONLY_LIMITS.bytes)throw invalid('project','metadata');
  if(stamp(lstatSync(projectFile,{bigint:true}))!==stamp(before))throw invalid('project','unusable');
  db.exec('COMMIT');return result.data;
 }catch(error){
  if(error instanceof AppError)throw error;
  if(isSqliteBusy(error))throw projectFileError('PROJECT_LOCKED',{database:'project',reason:'locked'});
  const code=(error as {code?:unknown})?.code;
  if(code==='ENOENT')throw projectFileError('PROJECT_MISSING',{database:'project',reason:'missing'});
  if(code==='EACCES'||code==='EPERM')throw projectFileError('PROJECT_ACCESS_DENIED',{database:'project',reason:'access-denied'});
  throw invalid('project','metadata');
 }finally{connection?.close();}
}

/** No normal opener, migrations, runtime, source writes or source records
 * creation. Both native backups run under one R/O connection/read transaction;
 * acquiring both snapshots first prevents mixing cross-file commits. */
export async function captureClosedProjectSnapshot(options:CaptureClosedProjectSnapshotOptions):Promise<ClosedProjectSnapshot> {
 const project=path.resolve(options.projectFile),directory=path.resolve(options.directory),assertAllowed=options.assertMutationAllowed??(()=>{});
 if(!path.isAbsolute(options.projectFile)||!path.isAbsolute(options.directory))throw new TypeError('Closed project copies require absolute paths');
 assertAllowed();
 let connection:ReturnType<typeof openClosedProjectSnapshotConnection>|undefined,source:DatabaseSync|undefined,active:'project'|'history'='project';
 const created:string[]=[];
 try{
  const observed=metadata(project,'project');
  if(options.expectedProjectGeneration!==undefined&&stamp(observed)!==options.expectedProjectGeneration)
   throw new AppError('PROJECT_COPY_SOURCE_CHANGED','所选源项目内容已改变。',409);
  const before=options.expectedProjectGeneration===undefined?captureProjectMetadata(project,observed):observed;
  journals(project,'project');
  const inspected=inspectProjectFileReadOnly(project,options.format4);
  const history=path.resolve(options.historyFile(inspected.projectId));
  const historyInfo=lstatSync(history,{bigint:true,throwIfNoEntry:false});
  assertNoFormat4Restore(path.dirname(history),inspected.projectId);
  if(lstatSync(path.join(path.dirname(history),'history-switch-active.json'),{throwIfNoEntry:false}))
   throw new AppError('PROJECT_HISTORY_SWITCH_PENDING','本机记录切换尚未完成，未复制项目。',409,{projectId:inspected.projectId});
  let historyBefore:BigIntStats|undefined;
  if(historyInfo){
   active='history';historyBefore=metadata(history,'history');
   // Normal SQLite-created history files can be 0644 inside the private
   // records directory. Preserve that existing kernel contract; never chmod
   // the source merely to copy it.
   validateManagedFile(history,{root:path.dirname(history)});journals(history,'history');
   for(const journal of superJournalsIn(path.dirname(history))){metadata(journal,'history');if(isSuperJournalInUse(journal))throw invalid('history','hot-journal');}
   historyHeader(history,historyBefore);
  }
  active=historyBefore?'history':'project';connection=openClosedProjectSnapshotConnection({projectFile:project,...(historyBefore?{historyFile:history}:{})});source=connection.db;
  active='project';source.exec('BEGIN');
  const identity=readCopiedProjectIdentity(source,PROJECT_FILE_APPLICATION_ID,Number(before.size));
  if(identity.projectId!==inspected.projectId||identity.contentSequence!==inspected.contentSequence||identity.contentToken!==inspected.contentToken)throw invalid('project','metadata');
  if(historyBefore)active='history';
  const historyIdentity=historyBefore?validateHistory(source,'history',identity,options.format4):null;
  assertNoFormat4Restore(path.dirname(history),identity.projectId);
  if(options.onBoundary)await options.onBoundary('locked');
  assertAllowed();
  ensurePrivateDirectory(directory,{create:true});
  const projectFile=path.join(directory,'project.source.sqlite'),historyFile=historyBefore?path.join(directory,'history.source.sqlite'):null;
  // Native backup overwrites its destination. Reserve every path ourselves.
  for(const file of [projectFile,...(historyFile?[historyFile]:[])]){
   try{closeSync(openSync(file,'wx',0o600));created.push(file);}
   catch(error){if((error as {code?:unknown})?.code==='EEXIST')throw projectFileError('PROJECT_FILE_EXISTS',{database:'project',reason:'exists'});throw error;}
  }
  active='project';await backup(source,projectFile,{source:'main'});assertAllowed();
  if(options.onBoundary)await options.onBoundary('project-copied');
  if(historyFile){active='history';await backup(source,historyFile,{source:'history'});assertAllowed();if(options.onBoundary)await options.onBoundary('history-copied');}
  assertCopySourceState(project, 'project', before);
  if (historyBefore) assertCopySourceState(history, 'history', historyBefore);
  source.exec('COMMIT');connection.close();connection=undefined;source=undefined;
  // Only the private, complete snapshot receives the dedicated backup marker.
  const copied=new DatabaseSync(projectFile,{timeout:0,defensive:true});
  let actual:ProjectBackupIdentity;
  try{copied.exec(`PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; PRAGMA application_id=${PROJECT_BACKUP_APPLICATION_ID}`);actual=readCopiedProjectIdentity(copied,PROJECT_BACKUP_APPLICATION_ID,Number(lstatSync(projectFile).size));}
  finally{copied.close();}
  if(actual.projectId!==identity.projectId||actual.formatVersion!==identity.formatVersion||!sameContentStamp(actual,identity))throw invalid('project','metadata');
  if(historyFile&&historyIdentity){
   const copiedHistory=new DatabaseSync(historyFile,{readOnly:true,timeout:0,defensive:true});
   try{
    const actualHistory=validateHistory(copiedHistory,'main',actual,options.format4);
    if(actualHistory.formatVersion!==historyIdentity.formatVersion||actualHistory.seenContentSequence!==historyIdentity.seenContentSequence
     ||actualHistory.seenContentToken!==historyIdentity.seenContentToken)throw invalid('history','metadata');
   }finally{copiedHistory.close();}
  }
  assertAllowed();for(const file of created)syncCopiedFile(file);
  return {identity:actual,projectFile,historyFile};
 }catch(error){
  if(source?.isOpen){try{if(source.isTransaction)source.exec('ROLLBACK');}finally{connection?.close();connection=undefined;source=undefined;}}
  for(const file of created){rmSync(file,{force:true});rmSync(file+'-journal',{force:true});}
  if(error instanceof AppError)throw error;
  if(isSqliteBusy(error))throw projectFileError('PROJECT_LOCKED',{database:active,reason:'locked'});
  if(isSqliteCorrupt(error))throw invalid(active);
  throw error;
 }finally{connection?.close();}
}
