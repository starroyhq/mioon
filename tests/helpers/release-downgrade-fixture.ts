import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {testEnv} from './test-env.ts';

const repository = fileURLToPath(new URL('../../', import.meta.url));
interface Manifest {
  name: string;
  version: string;
  dependencies?: Record<string, string>;
}
function manifest(directory: string): Manifest {
  return JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8')) as Manifest;
}

/** Link workspace imports to the archived sources and reuse only identical
 * third-party versions from the installed lockfile. Tests never install code. */
function linkDependencies(source: string): void {
  const folders = ['apps/server', ...readdirSync(path.join(source, 'packages')).map(name => 'packages/' + name)];
  const workspaces = new Map(folders.filter(folder => existsSync(path.join(source, folder, 'package.json')))
    .map(folder => [manifest(path.join(source, folder)).name, folder]));
  const linked = new Set<string>();
  const visit = (folder: string): void => {
    if (linked.has(folder)) return;
    linked.add(folder);
    const directory = path.join(source, folder);
    for (const [name, version] of Object.entries(manifest(directory).dependencies ?? {})) {
      const target = path.join(directory, 'node_modules', name);
      mkdirSync(path.dirname(target), {recursive: true});
      const workspace = workspaces.get(name);
      if (workspace) {
        symlinkSync(path.join(source, workspace), target, 'junction');
        visit(workspace);
      } else {
        const installed = realpathSync(path.join(repository, folder, 'node_modules', name));
        assert.equal(manifest(installed).version, version, name + ' must match the previous release');
        symlinkSync(installed, target, 'junction');
      }
    }
  };
  visit('apps/server');
}

export function prepareDowngradeRelease(root: string, releaseTag?: string) {
  // A release-ref build must exercise its predecessor even if HEAD is tagged.
  // A stacked branch can reach the newest release through a main merge.
  const stable = /^v\d+\.\d+\.\d+$/u;
  const tag = releaseTag ?? execFileSync('git', ['-C', repository, 'tag', '--merged', 'HEAD^',
    '--sort=-version:refname', '--list', 'v[0-9]*.[0-9]*.[0-9]*'], {encoding: 'utf8', env: testEnv()})
    .split('\n').find(candidate => stable.test(candidate));
  assert.ok(tag && stable.test(tag), 'A previous stable release tag must be reachable');
  const revision = execFileSync('git', ['-C', repository, 'rev-parse', `refs/tags/${tag}^{commit}`], {encoding: 'utf8', env: testEnv()}).trim();
  const source = path.join(root, 'release'), archive = path.join(root, 'release.tar');
  mkdirSync(source, {mode: 0o700});
  execFileSync('git', ['-C', repository, 'archive', '--format=tar', '--output', archive, revision, '--',
    'package.json', 'apps/server', 'packages'], {env: testEnv()});
  execFileSync('tar', ['-xf', archive, '-C', source], {env: testEnv()});
  rmSync(archive);
  assert.equal('v' + manifest(source).version, tag);
  linkDependencies(source);
  return {tag, revision, source, load: (relativePath: string): Promise<unknown> =>
    import(pathToFileURL(path.join(source, relativePath)).href)};
}
