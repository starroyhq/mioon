import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {testEnv} from './test-env.ts';

export type FcpSourceRelease = 'v0.5.0' | 'v0.5.1';

const repository = fileURLToPath(new URL('../../', import.meta.url));
const packages = ['packages/business', 'packages/contracts', 'packages/i18n', 'packages/node-host', 'apps/server'] as const;
type Manifest = {readonly name: string; readonly version: string; readonly dependencies?: Readonly<Record<string, string>>};
const manifestAt = (directory: string): Manifest => JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8')) as Manifest;

export function findFcpReleaseRevision(tag: FcpSourceRelease): string | null {
  const existing = execFileSync('git', ['-C', repository, 'tag', '--list', tag], {encoding: 'utf8', env: testEnv()}).trim();
  if (!existing) return null;
  assert.equal(existing, tag);
  return execFileSync('git', ['-C', repository, 'rev-parse', '--verify', `refs/tags/${tag}^{commit}`],
    {encoding: 'utf8', env: testEnv()}).trim();
}

/** Run the released decoder and recovery code. Reuse installed third-party
 * modules, resolving workspace imports to the archived source exclusively. */
export function prepareFcpRelease(root: string, tag: FcpSourceRelease) {
  const revision = findFcpReleaseRevision(tag);
  assert.ok(revision, `The published ${tag} tag must be available`);
  const directory = mkdtempSync(path.join(root, `fcp-${tag}-`));
  const source = path.join(directory, 'source'), archive = path.join(directory, 'source.tar');
  mkdirSync(source, {mode: 0o700});
  execFileSync('git', ['-C', repository, 'archive', '--format=tar', '--output', archive, revision, '--', 'package.json',
    ...packages.flatMap(pkg => [`${pkg}/package.json`, `${pkg}/src`])], {env: testEnv()});
  execFileSync('tar', ['-xf', archive, '-C', source], {env: testEnv()});
  rmSync(archive);

  const manifests = packages.map(relative => ({relative, manifest: manifestAt(path.join(source, relative))}));
  const workspace = new Map(manifests.map(({relative, manifest}) => [manifest.name, path.join(source, relative)]));
  for (const {relative, manifest} of manifests) {
    const modules = path.join(source, relative, 'node_modules');
    for (const [name, version] of Object.entries(manifest.dependencies ?? {})) {
      const link = path.join(modules, name);
      let target: string;
      if (version.startsWith('workspace:')) {
        const archived = workspace.get(name);
        assert.ok(archived, `The released workspace dependency ${name} must be archived`);
        target = archived;
      } else {
        target = realpathSync(path.join(repository, relative, 'node_modules', name));
        assert.equal(manifestAt(target).version, version, `Installed ${name} must match the ${tag} release`);
      }
      mkdirSync(path.dirname(link), {recursive: true});
      symlinkSync(target, link, 'junction');
    }
  }

  return {tag, revision, async load<T>(relativePath: string): Promise<T> {
    const file = path.resolve(source, relativePath), relative = path.relative(source, file);
    assert.ok(relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
    return await import(pathToFileURL(file).href) as T;
  }};
}
