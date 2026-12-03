import assert from 'node:assert/strict';
import childProcess, {spawnSync} from 'node:child_process';
import {closeSync, fstatSync, fsyncSync, ftruncateSync, lstatSync, openSync, unlinkSync, writeSync} from 'node:fs';
import type {BigIntStats} from 'node:fs';
import fsPromises from 'node:fs/promises';
import {mkdir,mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {syncBuiltinESMExports} from 'node:module';
import path from 'node:path';
import type {TestContext} from 'node:test';
import {promisify} from 'node:util';
import {inspectLocation} from '../../packages/business/src/media-reference/location.ts';
import {testEnv} from './test-env.ts';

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
 const unavailable = (reason: string) => {
  if (required) assert.fail(reason);
  t.skip(reason);
 };
 if(process.platform!=='darwin'){unavailable(`${format} disk image fixture requires macOS hdiutil`);return;}
 const root=await mkdtemp(path.join(await realpath(tmpdir()),'mioon-project-volume-'));
 const mount=path.join(root,'volume'),home=path.join(root,'home'),temp=path.join(root,'temp');
 const image=path.join(root,'fixture.dmg'),hostDevice=lstatSync(root).dev;
 const hdiutil=(...args:string[])=>spawnSync('/usr/bin/hdiutil',args,{
  stdio:'pipe',timeout:20000,env:{...testEnv(),HOME:home,CFFIXED_USER_HOME:home,TMPDIR:temp},
 });
 const mounted=()=>{
  const info=lstatSync(mount,{throwIfNoEntry:false});
  return info!==undefined&&info.dev!==hostDevice;
 };
 t.after(async()=>{
  if(mounted()){
   const detach=hdiutil('detach',mount);
   if(detach.status!==0&&mounted())assert.equal(hdiutil('detach','-force',mount).status,0,'detach the project volume fixture');
   assert.equal(mounted(),false,'never traverse a mounted image during test cleanup');
  }
  await rm(root,{recursive:true,force:true});
 });
 await Promise.all([mkdir(mount),mkdir(home),mkdir(temp)]);
 const create=hdiutil('create','-size','128m','-fs',format==='exFAT'?'ExFAT':'MS-DOS FAT32','-volname','MIOONTEST','-layout','MBRSPUD','-type','UDIF',image);
 if(create.status!==0){unavailable(`${format} image creation unavailable (hdiutil ${create.error?.message??create.signal??create.status})`);return;}
 const attach=hdiutil('attach','-nobrowse','-noautoopen','-mountpoint',mount,image);
 if(attach.status!==0){unavailable(`${format} image mount unavailable (hdiutil ${attach.error?.message??attach.signal??attach.status})`);return;}
 if(!mounted()){unavailable(`hdiutil did not mount the ${format} image at the test mountpoint`);return;}
 if(required) diagnoseVolumeIdentity(t,format,mount);
 return {root,mount,
  detach() {
   assert.equal(hdiutil('detach',mount).status,0,'detach the test volume');
   assert.equal(mounted(),false,'the original volume is offline');
  },
  async reattach() {
   await mkdir(mount,{recursive:true});
   assert.equal(hdiutil('attach','-nobrowse','-noautoopen','-mountpoint',mount,image).status,0,'reattach the original test volume');
   assert.equal(mounted(),true);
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
 const query = async (file: string, _args: string[], {timeout, signal}: {timeout: number; signal?: AbortSignal}) => {
  assert.equal(file, '/sbin/mount', 'unexpected execFile in the mount fixture');
  calls++;
  return {stdout: await read(timeout, signal), stderr: ''};
 };
 // Match execFile's promisified shape with separate stdout and stderr fields.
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
