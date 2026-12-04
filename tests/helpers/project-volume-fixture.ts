import assert from 'node:assert/strict';
import childProcess, {spawnSync} from 'node:child_process';
import type {SpawnSyncReturns} from 'node:child_process';
import {randomInt} from 'node:crypto';
import {closeSync, fstatSync, fsyncSync, ftruncateSync, lstatSync, openSync, readFileSync, unlinkSync, writeFileSync, writeSync} from 'node:fs';
import type {BigIntStats} from 'node:fs';
import fsPromises from 'node:fs/promises';
import {mkdir,mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {syncBuiltinESMExports} from 'node:module';
import path from 'node:path';
import type {TestContext} from 'node:test';
import {promisify} from 'node:util';
import {gunzipSync} from 'node:zlib';
import {inspectLocation} from '../../packages/business/src/media-reference/location.ts';
import {testEnv} from './test-env.ts';

const commandTimeoutMs = 20_000;
const stderrLimit = 2_048;
const imageSizeMiB = 128;
const sectorBytes = 512;
const fat32Template = new URL('../fixtures/project-volumes/fat32-mbr-prefix.img.gz', import.meta.url);
type DiskImageResult = SpawnSyncReturns<Buffer> & {elapsedMs: number};

function runDiskImageCommand(file: string, args: string[], env: Record<string,string>): DiskImageResult {
 const start = performance.now();
 const result = spawnSync(file, args, {stdio:'pipe', timeout:commandTimeoutMs, env:{...testEnv(), ...env}});
 return {...result, elapsedMs:performance.now()-start};
}

export function describeDiskImageFailure(command: string, result: Pick<DiskImageResult, 'status'|'signal'|'error'|'stderr'|'elapsedMs'>): string {
 const bytes = result.stderr ?? Buffer.alloc(0);
 const truncated = bytes.length > stderrLimit;
 const half = stderrLimit / 2;
 const stderr = truncated
  ? bytes.subarray(0, half).toString('utf8').trim() + ' … ' + bytes.subarray(-half).toString('utf8').trim()
  : bytes.toString('utf8').trim();
 const error = result.error?.message ? `, error=${JSON.stringify(result.error.message)}` : '';
 return `${command} failed (exit=${result.status ?? 'none'}, signal=${result.signal ?? 'none'}, ` +
  `elapsed=${Math.round(result.elapsedMs)} ms${error}, stderr=${JSON.stringify(stderr)}${truncated?' (truncated)':''})`;
}

function copyFat32Image(image: string): void {
 // The empty MBR image has a zero-filled tail. Only its formatted prefix
 // is stored so every test can create an independent sparse copy.
 const prefix = gunzipSync(readFileSync(fat32Template));
 const firstPartitionLba = prefix.readUInt32LE(454);
 const boot = firstPartitionLba * sectorBytes;
 const backup = boot + prefix.readUInt16LE(boot + 50) * sectorBytes;
 const serial = randomInt(1, 0xffffffff);
 for (const sector of [boot, backup]) prefix.writeUInt32LE(serial, sector + 67);
 const fd = openSync(image, 'wx', 0o600);
 try {
  writeFileSync(fd, prefix);
  ftruncateSync(fd, imageSizeMiB * 1024 * 1024);
 }
 finally {closeSync(fd);}
}

function diagnoseVolumeIdentity(t: TestContext, format: 'exFAT'|'FAT32', mount: string): void {
 const probe = path.join(mount, 'inode-probe');
 const stat = (info: BigIntStats) =>
  `dev=${info.dev} ino=${info.ino} birthtimeNs=${info.birthtimeNs} size=${info.size}`;
 const fd = openSync(probe, 'wx');
 try {
  const sample = (phase: string) =>
   t.diagnostic(`FAT stat ${format} ${phase} fd[${stat(fstatSync(fd, {bigint:true}))}] path[${stat(lstatSync(probe, {bigint:true}))}]`);
  sample('empty');
  ftruncateSync(fd, 1);
  sample('truncate');
  assert.equal(writeSync(fd, Buffer.from([1]), 0, 1, 0), 1);
  sample('first-write');
  fsyncSync(fd);
  sample('synced');
 } finally {
  closeSync(fd);
  try {t.diagnostic(`FAT stat ${format} closed path[${stat(lstatSync(probe, {bigint:true}))}]`);}
  finally {unlinkSync(probe);}
 }
}

/** The image is the project volume. The containing scratch directory holds
 * application data and receipts on the host filesystem. */
export async function mountProjectVolumeFixture(t:TestContext,format:'exFAT'|'FAT32') {
 const required = process.env.MIOON_REQUIRE_PROJECT_VOLUME_FIXTURES === '1';
 if(process.platform!=='darwin'){
  const reason=`${format} disk image fixture requires macOS hdiutil`;
  if(required) assert.fail(reason);
  t.skip(reason);
  return;
 }
 const root=await mkdtemp(path.join(await realpath(tmpdir()),'mioon-project-volume-'));
 const mount=path.join(root,'volume'),home=path.join(root,'home'),temp=path.join(root,'temp');
 const image=path.join(root,format==='FAT32'?'fixture.img':'fixture.dmg'),hostDevice=lstatSync(root).dev;
 const env={HOME:home,CFFIXED_USER_HOME:home,TMPDIR:temp};
 const hdiutil=(...args:string[])=>runDiskImageCommand('/usr/bin/hdiutil',args,env);
 const mounted=()=>{
  const info=lstatSync(mount,{throwIfNoEntry:false});
  return info!==undefined&&info.dev!==hostDevice;
 };
 t.after(async()=>{
  if(mounted()){
   const detach=hdiutil('detach',mount);
   if(detach.status!==0){
    const failure=describeDiskImageFailure('hdiutil detach',detach);
    if(mounted()){
     const forced=hdiutil('detach','-force',mount);
     assert.equal(forced.status,0,failure+'; '+describeDiskImageFailure('hdiutil detach -force',forced));
    }
    t.diagnostic(failure);
   }
   assert.equal(mounted(),false,'never traverse a mounted image during test cleanup');
  }
  await rm(root,{recursive:true,force:true});
 });
 await Promise.all([mkdir(mount),mkdir(home),mkdir(temp)]);
 if(format==='FAT32'){
  copyFat32Image(image);
 }else{
  const create=hdiutil('create','-size',`${imageSizeMiB}m`,'-fs','ExFAT','-volname','MIOONTEST','-layout','MBRSPUD','-type','UDIF',image);
  assert.equal(create.status,0,`${format} image creation unavailable: ${describeDiskImageFailure('hdiutil create',create)}`);
 }
 const attach=hdiutil('attach','-nobrowse','-noautoopen','-mountpoint',mount,image);
 assert.equal(attach.status,0,`${format} image mount unavailable: ${describeDiskImageFailure('hdiutil attach',attach)}`);
 assert.ok(mounted(),`hdiutil did not mount the ${format} image at the test mountpoint: ${describeDiskImageFailure('hdiutil attach',attach)}`);
 if(required) diagnoseVolumeIdentity(t,format,mount);
 return {root,mount,
  detach() {
   const detach=hdiutil('detach',mount);
   assert.equal(detach.status,0,describeDiskImageFailure('hdiutil detach',detach));
   assert.equal(mounted(),false,`the original volume should be offline: ${describeDiskImageFailure('hdiutil detach',detach)}`);
  },
  async reattach() {
   await mkdir(mount,{recursive:true});
   const attach=hdiutil('attach','-nobrowse','-noautoopen','-mountpoint',mount,image);
   assert.equal(attach.status,0,describeDiskImageFailure('hdiutil attach',attach));
   assert.equal(mounted(),true,`the original volume should be mounted: ${describeDiskImageFailure('hdiutil attach',attach)}`);
  },
 };
}

export async function projectWriteVolumeFixture(t: TestContext, format: 'APFS'|'exFAT'|'FAT32') {
 if (format !== 'APFS') return mountProjectVolumeFixture(t, format);
 if (process.platform !== 'darwin') {
  t.skip('APFS project fixture requires a macOS host');
  return;
 }
 const root = await mkdtemp(path.join(await realpath(tmpdir()), 'mioon-project-volume-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 const mount = path.join(root, 'volume');
 await mkdir(mount);
 assert.equal((await inspectLocation(path.join(mount, 'probe.mioon'))).fileSystem, 'apfs');
 return {root, mount};
}

/** Make the system mount table unavailable after the fixture is mounted. */
export function failProjectMountRead(t: Pick<TestContext, 'mock' | 'after'>) {
 return mockProjectMountRead(t, () => {
  throw Object.assign(new Error('Synthetic mount table process limit'), {code: 'EAGAIN'});
 }, {hideStartupType: true});
}

export function mockProjectMountRead(t: Pick<TestContext, 'mock' | 'after'>,
 read: (timeout: number, signal?: AbortSignal) => string | Promise<string>, {hideStartupType = false, hideStartupDevice = false} = {}) {
 const original = childProcess.execFile;
 let calls = 0;
 const query = (file: string, _args: string[], {timeout}: {timeout: number}) => {
  assert.equal(file, '/sbin/mount', 'unexpected execFile in the mount fixture');
  calls++;
  const cancellation = new AbortController();
  const child = new childProcess.ChildProcess();
  child.kill = () => {cancellation.abort(); return true;};
  const result = (async () => ({stdout: await read(timeout, cancellation.signal), stderr: ''}))();
  return Object.assign(result.finally(() => child.emit('close')), {child});
 };
 // Match execFile's promisified result and let the caller cancel the child.
 Object.defineProperty(query, promisify.custom, {value: query, configurable: true});
 Object.defineProperty(childProcess, 'execFile', {value: query});
 const statfs = fsPromises.statfs;
 const probe = hideStartupType ? t.mock.method(fsPromises, 'statfs', (...args: Parameters<typeof statfs>) => {
  if (args[0] === '/System/Volumes/Data') return Promise.reject(Object.assign(new Error('Synthetic missing startup type'), {code: 'EIO'}));
  return statfs(...args);
 }) : undefined;
 const lstat = fsPromises.lstat;
 const device = hideStartupDevice ? t.mock.method(fsPromises, 'lstat', (...args: Parameters<typeof lstat>) => {
  if (args[0] === '/System/Volumes/Data') return Promise.reject(Object.assign(new Error('Synthetic missing startup device'), {code: 'EIO'}));
  return lstat(...args);
 }) : undefined;
 syncBuiltinESMExports();
 t.after(() => {childProcess.execFile = original; probe?.mock.restore(); device?.mock.restore(); syncBuiltinESMExports();});
 return {get calls() {return calls;}};
}
