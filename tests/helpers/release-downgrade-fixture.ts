import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {testEnv} from './test-env.ts';

const repository = fileURLToPath(new URL('../../', import.meta.url));
const stableTag = /^v\d+\.\d+\.\d+$/u;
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

export function previousStableReleaseTag(directory: string): string {
  const tags = (...args: string[]) => execFileSync('git', ['-C', directory, 'tag', '--no-column', ...args],
    {encoding: 'utf8', env: testEnv()}).trim().split(/\r?\n/u);
  const checkoutTags = new Set(tags('--points-at', 'HEAD'));
  // Merge parents can carry a newer release than the first-parent chain.
  // Compare stable versions and exclude tags on the release under test.
  const tag = tags('--merged', 'HEAD', '--sort=-version:refname')
    .find(candidate => stableTag.test(candidate) && !checkoutTags.has(candidate));
  assert.ok(tag, 'No preceding stable release is reachable from the checkout');
  return tag;
}

export function prepareDowngradeRelease(root: string, releaseTag?: string) {
  const tag = releaseTag ?? previousStableReleaseTag(repository);
  assert.match(tag, stableTag);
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
