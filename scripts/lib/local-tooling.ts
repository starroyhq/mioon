import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {constants} from 'node:os';
import {constants as fsConstants,lstatSync,realpathSync} from 'node:fs';
import type {Stats} from 'node:fs';
import {createRequire} from 'node:module';
import {access, readFile, realpath, readdir, stat, lstat} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import type {ChildProcess} from 'node:child_process';
import desktopIdentity from '../../apps/desktop/identity.ts';
import type {DesktopChannel} from '../../apps/desktop/identity.ts';
import buildMetadata from '../../apps/desktop/build-metadata.ts';
import type {BuildMetadata} from '../../apps/desktop/build-metadata.ts';
import {mediaEnvironment} from '../../packages/business/src/media-environment.ts';
import {run as runMedia} from '../../packages/business/src/media-runtime.ts';

export type ToolingCommand = 'doctor' | 'build' | 'test' | 'typecheck';
export type TestSuite = 'portable' | 'full' | 'full-darwin' | 'macos-desktop' | 'macos-media' | 'macos-focus';
export interface ParsedArguments {
  readonly command: ToolingCommand;
  channel: DesktopChannel;
  concurrency: number;
  suite: TestSuite;
  files: string[];
  nativeReady: boolean;
  reporter?: 'tap' | 'spec';
  compileCache?: boolean;
  timings?: string;
  [key: string]: unknown;
}
export interface NativeReadiness {
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly status: 'blocked' | 'unverified';
  readonly ready: false;
  readonly blocker: string;
  readonly note: string;
}
export interface InstalledPackage {readonly version: string; readonly entry: string}
export interface PackageManagerObservation {
  readonly name: 'pnpm';
  readonly status: 'unverified' | 'matched' | 'mismatch' | 'missing';
  readonly requiredVersion: string | null;
  readonly observedVersion: string | null;
  readonly source: 'package-metadata' | null;
  readonly code?: string;
  readonly nextStep?: string;
}
export interface CommandSpec {readonly command: string; readonly args: string[]; readonly cwd?: string}
export interface CommandResult {readonly code: number; readonly signal: string | null}
export interface NativeReadinessInput {readonly platform?: NodeJS.Platform; readonly arch?: string}
export interface ToolingEnvironmentOptions {readonly platform?: NodeJS.Platform; readonly mediaPaths?: boolean}
export interface PackageManagerInspectionOptions {readonly env?: NodeJS.ProcessEnv; readonly platform?: NodeJS.Platform}
export interface PreflightCheck {readonly name: string; readonly status: 'passed' | 'failed' | 'not-run'; readonly code?: string; [key: string]: unknown}
export interface PreflightReport {
  readonly schemaVersion: 1;
  readonly scope: 'local-prerequisites';
  readonly checks: PreflightCheck[];
  readonly buildReady: boolean;
  readonly prerequisitesReady: boolean;
  readonly nativeReadiness: NativeReadiness;
  readonly packageManager?: PackageManagerObservation;
  readonly note?: string;
}
export interface PreflightResult {
  readonly report: PreflightReport;
  readonly entries: Record<string, InstalledPackage>;
  readonly metadata: Readonly<BuildMetadata> | undefined;
}
export interface PreflightOptions {
  channel?: DesktopChannel;
  media?: boolean;
  probe?: typeof runMedia;
  nodeVersion?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  packageManagerEnvironment?: NodeJS.ProcessEnv;
}
export interface DiscoverTestsOptions {suite?: TestSuite; files?: readonly string[]; platform?: NodeJS.Platform}
export interface ExecuteCommandOptions {
  env?: NodeJS.ProcessEnv;
  spawnChild?: typeof spawn;
  signalSource?: NodeJS.Process;
}
interface CodedError extends Error { code: string }

const fail = (code: string, message: string): CodedError => Object.assign(new Error(message), {code});
function errorCode(error: unknown): string | undefined {
  return error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
}
function recordOf(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
const localPackages: readonly {readonly name: string; readonly scope: string; readonly entry: string}[] = [
  {name: 'vite', scope: 'apps/web', entry: 'bin/vite.js'},
  {name: 'esbuild', scope: '', entry: 'lib/main.js'},
  {name: 'electron', scope: '', entry: 'index.js'},
];
export const PORTABLE_TEST_FILES: readonly string[] = Object.freeze([
  'agent-protocol.test.ts', 'mutation-contracts.test.ts',
  'workspace-layout.test.ts', 'workspace-state.test.ts', 'workspace-panel-intent.test.ts',
  'desktop-build-metadata.test.ts', 'local-tooling.test.ts',
  'typecheck-contract.test.ts', 'typecheck-tooling.test.ts',
]);
// The desktop group complements the portable and CI helper steps on the same
// runner. The nightly full-darwin lane still discovers the whole catalog.
export const MACOS_DESKTOP_TEST_FILES: readonly string[] = Object.freeze([
  'actions-apple-keychain.test.ts',
  'actions-mac-update-feed.test.ts',
  'clip-actions-menu-ui.test.ts', 'desktop-agent-recovery-copy.test.ts', 'desktop-agent-secrets.test.ts',
  'desktop-appearance-cache.test.ts', 'desktop-application-menu.test.ts', 'desktop-archive-member.test.ts', 'desktop-asset-relink.test.ts',
  'desktop-async-secrets.test.ts', 'desktop-backend-lease.test.ts',
  'desktop-cli-install.test.ts', 'desktop-cli-launcher.test.ts', 'desktop-custom-image-secrets.test.ts',
  'desktop-editor-lease-revoked.test.ts', 'desktop-exit-backend.test.ts', 'desktop-exit-diagnostics-store.test.ts', 'desktop-exit-recovery.test.ts',
  'desktop-exit-supervisor.test.ts', 'desktop-identity.test.ts', 'desktop-image-secrets.test.ts', 'desktop-language-broadcast.test.ts',
  'desktop-launcher-root.test.ts', 'desktop-launcher-state.test.ts', 'desktop-linux-secret-compatibility.test.ts', 'desktop-lut-recovery-controller.test.ts',
  'desktop-lut-recovery-host.test.ts', 'desktop-lut-recovery-preload.test.ts', 'desktop-lut-recovery-restart.test.ts', 'desktop-lut-recovery-store.test.ts',
  'desktop-media-shutdown.test.ts', 'desktop-menu-command-bridge.test.ts', 'desktop-menu-renderer.test.ts', 'desktop-multiple-window-download.test.ts',
  'desktop-native-close-admission.test.ts', 'desktop-package-entrypoints.test.ts', 'desktop-preferences-close.test.ts', 'desktop-project-entry-admission.test.ts',
  'desktop-project-entry-control.test.ts', 'desktop-project-entry-desktop.test.ts', 'desktop-project-file-open.test.ts', 'desktop-project-location-help.test.ts',
  'desktop-project-location-probe.test.ts', 'desktop-project-location-volume.test.ts', 'desktop-project-navigation.test.ts', 'desktop-project-notices.test.ts',
  'desktop-project-template-entry.test.ts', 'desktop-project-trash-broker.test.ts', 'desktop-project-window-host.test.ts', 'desktop-project-window-recovery.test.ts',
  'desktop-renderer-diagnostics.test.ts', 'desktop-runtime-notices.test.ts', 'desktop-runtime.test.ts', 'desktop-security.test.ts',
  'desktop-settings-window.test.ts', 'desktop-startup-restart-race.test.ts', 'desktop-static-adapters.test.ts', 'desktop-storage.test.ts',
  'desktop-tray-host.test.ts', 'desktop-tray-icons.test.ts', 'desktop-tray-packaging.test.ts', 'desktop-update-lifecycle.test.ts',
  'desktop-update-mac-verify.test.ts', 'desktop-update-network.test.ts', 'desktop-update-ui.test.ts', 'desktop-update.test.ts',
  'desktop-video-secrets.test.ts', 'desktop-window-appearance.test.ts', 'desktop-window-chrome.test.ts', 'desktop-window-ownership.test.ts',
  'desktop-window-preload.test.ts', 'desktop-window-unknown-close.test.ts', 'dialogue-ducking-state.test.ts', 'dialogue-ducking-ui.test.ts',
  'dialogue-loudness-state.test.ts', 'dialogue-loudness-ui.test.ts', 'editor-window-close.test.ts', 'editor-window-inputs.test.ts',
  'editor-window-modal-observation.test.ts', 'editor-window-remember.test.ts', 'keychain-timeout-audit.test.ts',
  'model-picker-dialog.test.ts', 'native-project-desktop-state.test.ts', 'native-project-entry-dialog-bindings.test.ts',
  'native-window-close-lifecycle.test.ts', 'native-window-unknown-state.test.ts', 'project-entry-dialog.test.ts', 'project-file-asset-hash.test.ts',
  'project-file-backups.test.ts', 'project-file-business-seams.test.ts', 'project-file-closed-copy.test.ts', 'project-file-content-stamp.test.ts',
  'project-file-crash.test.ts', 'project-file-guard.test.ts', 'project-file-latency.test.ts', 'project-file-open.test.ts',
  'project-file-recover.test.ts', 'project-file-schema.test.ts', 'project-file-store.test.ts', 'project-file-trash-inspection.test.ts',
  'project-package-client.test.ts', 'project-package-http.test.ts', 'project-package-native.test.ts', 'project-package-service.test.ts',
  'project-package.test.ts', 'settings-appearance.test.ts', 'settings-keychain-readiness.test.ts', 'subtitles-package.test.ts',
  'ui-appearance.test.ts', 'web-project-package-client.test.ts',
  'web-project-package-flow.test.ts', 'web-project-package-ui.test.ts',
]);
// The macOS media group reflects the H0 evidence set: the 26 test files that
// failed on a Homebrew FFmpeg without drawtext/subtitles/zscale/libwebp and
// then passed with the complete toolchain. The macOS media toolchain job
// installs Homebrew ffmpeg-full before running this explicit manifest.
export const MACOS_MEDIA_TEST_FILES: readonly string[] = Object.freeze([
  'cli-v4.test.ts', 'export-settings-media.test.ts', 'integration.test.ts',
  'look-pack-portability.test.ts', 'mcp.test.ts', 'media-runtime-bounds.test.ts',
  'media-runtime-paths.test.ts', 'providers.test.ts', 'subject-video-provider.test.ts',
  'subtitles-media.test.ts', 'timeline-colour-media.test.ts', 'timeline-colour-worker.test.ts',
  'timeline-export-range-media.test.ts', 'timeline-float-media.test.ts', 'timeline-image-concurrency.test.ts',
  'timeline-image-filter.test.ts', 'timeline-image-media.test.ts', 'timeline-image-restored-render.test.ts',
  'timeline-jpeg-concurrency.test.ts', 'timeline-jpeg-decode.test.ts', 'timeline-jpeg-restored-render.test.ts',
  'timeline-mcp.test.ts', 'timeline-media.test.ts', 'timeline-preflight-business.test.ts',
  'version-comparison-media.test.ts', 'workspace-restore-local-execution.test.ts',
]);

type MacOSFocusReason = 'volume-fixture' | 'darwin-gated' | 'desktop-main' | 'media-toolchain' |
  'process-signals' | 'keychain' | 'fcp' | 'downgrade' | 'project-storage' | 'nightly-failure';
type MacOSFocusEntry = {
  readonly file: string;
  readonly step: 'ci-helpers' | 'fcp' | 'project-volumes' | 'project-downgrade' | 'supplement';
  readonly reason: MacOSFocusReason;
  readonly nightlyRun?: number;
};

// Additional macOS steps. Revisit nightly-failure entries monthly and keep a
// reproduction run with each entry. Changes must fit the measured budget.
export const MACOS_FOCUS_TEST_FILES: readonly MacOSFocusEntry[] = Object.freeze([
  {file: 'actions-release.test.ts', step: 'ci-helpers', reason: 'desktop-main'},
  {file: 'actions-desktop-helpers.test.ts', step: 'ci-helpers', reason: 'desktop-main'},
  {file: 'actions-ffmpeg-install.test.ts', step: 'ci-helpers', reason: 'media-toolchain'},
  {file: 'actions-ffmpeg-toolchain.test.ts', step: 'ci-helpers', reason: 'media-toolchain'},
  {file: 'actions-test-shards.test.ts', step: 'ci-helpers', reason: 'desktop-main'},
  {file: 'fcp-export.test.ts', step: 'fcp', reason: 'fcp'},
  {file: 'project-output-publication.test.ts', step: 'project-volumes', reason: 'volume-fixture'},
  {file: 'project-output-crash-recovery.test.ts', step: 'project-volumes', reason: 'volume-fixture'},
  {file: 'project-volume-fixture.test.ts', step: 'project-volumes', reason: 'volume-fixture'},
  {file: 'project-copy-startup-recovery.test.ts', step: 'project-volumes', reason: 'volume-fixture'},
  {file: 'project-template-server.test.ts', step: 'project-volumes', reason: 'volume-fixture'},
  {file: 'image-generation-recovery.test.ts', step: 'project-volumes', reason: 'volume-fixture'},
  {file: 'referenced-asset-unpublished.test.ts', step: 'project-volumes', reason: 'volume-fixture'},
  {file: 'job-output-artifacts.test.ts', step: 'project-volumes', reason: 'volume-fixture'},
  {file: 'project-release-downgrade.test.ts', step: 'project-downgrade', reason: 'downgrade'},
  {file: 'format6-sequence-speed.test.ts', step: 'supplement', reason: 'project-storage'},
  {file: 'project-reader-requirements.test.ts', step: 'supplement', reason: 'project-storage'},
  {file: 'project-reader-requirements-copies.test.ts', step: 'supplement', reason: 'project-storage'},
  {file: 'project-reader-requirements-transports.test.ts', step: 'supplement', reason: 'project-storage'},
  {file: 'source-range-transports.test.ts', step: 'supplement', reason: 'nightly-failure', nightlyRun: 46324588531},
  {file: 'comfy-module-business.test.ts', step: 'supplement', reason: 'nightly-failure', nightlyRun: 46852299612},
  {file: 'mio-run-usage.test.ts', step: 'supplement', reason: 'process-signals', nightlyRun: 45736348035},
  {file: 'desktop-external-agents-host.test.ts', step: 'supplement', reason: 'darwin-gated'},
  {file: 'media-reference-location.test.ts', step: 'supplement', reason: 'darwin-gated'},
]);

/** Per-file test timings may only be written under the repository's artifacts directory. */
export const TIMINGS_PATH = /^artifacts(?:\/[a-zA-Z0-9][a-zA-Z0-9._-]*)+\.json$/;
export function parseArguments(args: readonly string[]): ParsedArguments {
  const [command, ...flags] = args;
  if (!['doctor', 'build', 'test', 'typecheck'].includes(command)) throw fail('TOOLING_USAGE', 'Usage: tooling.ts doctor|build|test|typecheck [documented options]');
  if (command === 'typecheck' && flags.length) throw fail('TOOLING_USAGE', 'The typecheck command accepts no options or compiler arguments.');
  const result: ParsedArguments = {command: command as ToolingCommand, channel: 'development', concurrency: 1, suite: 'portable', files: [], nativeReady: false};
  const seen = new Set<string>();
  for (const flag of flags) {
    const [key, ...parts] = flag.split('='), value = parts.join('=');
    if (key !== '--file' && seen.has(key)) throw fail('TOOLING_USAGE', 'Duplicate tooling option.');
    seen.add(key);
    if (key === '--channel' && command !== 'test') result.channel = desktopIdentity.identityForChannel(value).channel;
    else if (key === '--native-ready' && flag === key && command === 'doctor') result.nativeReady = true;
    else if (key === '--reporter' && command === 'test' && ['tap', 'spec'].includes(value)) result.reporter = value as 'tap' | 'spec';
    else if (key === '--compile-cache' && flag === key && command === 'test') result.compileCache = true;
    else if (key === '--timings' && command === 'test' && TIMINGS_PATH.test(value)) result.timings = value;
    else if (key === '--concurrency' && command === 'test' && /^[1-4]$/.test(value)) result.concurrency = Number(value);
    else if (key === '--suite' && command === 'test' && ['portable', 'full', 'full-darwin', 'macos-desktop', 'macos-media', 'macos-focus'].includes(value)) result.suite = value as TestSuite;
    else if (key === '--file' && command === 'test' && /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.test\.(?:mjs|ts)$/.test(value) && !result.files.includes(value)) result.files.push(value);
    else throw fail('TOOLING_USAGE', 'Unknown or invalid tooling option. See docs/PORTABLE-TOOLING.md.');
  }
  // The timing reporter runs beside the chosen one; Node needs every reporter's destination named.
  if (result.timings !== undefined && result.reporter === undefined) throw fail('TOOLING_USAGE', 'Test timings require an explicit --reporter.');
  return result;
}

export function nativeReadiness(platform: NodeJS.Platform = process.platform, arch: string = process.arch): NativeReadiness {
  const blocker = platform === 'win32' ? 'WINDOWS_ACL_UNIMPLEMENTED'
    : platform === 'darwin' ? 'MACOS_NATIVE_SIGNING_QA_UNVERIFIED'
      : platform === 'linux' ? 'EXACT_ARTIFACT_NATIVE_QA_REQUIRED' : 'UNSUPPORTED_NATIVE_PLATFORM';
  return {platform, arch, status: platform === 'win32' ? 'blocked' : 'unverified', ready: false, blocker,
    note: 'Prerequisite checks and a successful source build do not verify private storage, packaging, signing, native UI or release readiness.'};
}

// The same explicit OS/temp/locale allowlist as media processes, with only the
// two deliberately selected executable overrides added for local tests.
export function toolingEnvironment(source: NodeJS.ProcessEnv = process.env, {platform = process.platform, mediaPaths = false}: ToolingEnvironmentOptions = {}): Record<string, string> {
  const result = mediaEnvironment(source, {platform});
  if (mediaPaths) for (const key of ['MIOON_FFMPEG_PATH', 'MIOON_FFPROBE_PATH']) {
    if (typeof source[key] === 'string' && source[key]) result[key] = source[key];
  }
  // Nightly performance evidence is an explicit, validated opt-in: the macOS
  // nightly sets the record-only switch, and tests append the measured values
  // to a JSON-lines file under artifacts/. Neither value can carry credentials,
  // arbitrary paths or host configuration.
  if (source.MIOON_PERF_RECORD_ONLY === '1') result.MIOON_PERF_RECORD_ONLY = '1';
  const evidence = source.MIOON_PERF_EVIDENCE;
  if (typeof evidence === 'string' && /^artifacts\/[a-z0-9/-]+\.jsonl$/u.test(evidence)) result.MIOON_PERF_EVIDENCE = evidence;
  return result;
}
/** The canonical macOS private temp root used by test children. The default
 * `/var/folders/...` TMPDIR traverses the `/var` symlink, which the reviewed
 * private-storage path policy rejects; `/private/tmp` is a real directory and
 * is also the fixed root used by the Linux Docker gate. */
export const MACOS_TEST_TMPDIR = '/private/tmp';
export function testEnvironment(source: NodeJS.ProcessEnv = process.env,
  {platform = process.platform, mediaPaths = true}: {platform?: NodeJS.Platform; mediaPaths?: boolean} = {}): Record<string, string> {
  const environment = toolingEnvironment(source, {platform, mediaPaths});
  if (platform === 'darwin') {
    const temporary = environment.TMPDIR;
    environment.TMPDIR = MACOS_TEST_TMPDIR;
    if (temporary && isContainedPath(MACOS_TEST_TMPDIR, temporary, path.posix)) {
      try {
        const directory = lstatSync(temporary);
        if (directory.isDirectory() && directory.uid === process.getuid?.() &&
            (directory.mode & 0o077) === 0 && realpathSync(temporary) === temporary) {
          environment.TMPDIR = temporary;
          if (environment.HOME && source.CFFIXED_USER_HOME === environment.HOME) environment.CFFIXED_USER_HOME = environment.HOME;
        }
      } catch { /* Fall back to the canonical root when an override is unavailable. */ }
    }
  }
  return environment;
}

export function isContainedPath(parent: string, child: string, paths: typeof path = path): boolean {
  const relative = paths.relative(parent, child);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${paths.sep}`) && !paths.isAbsolute(relative);
}
export async function installedPackages(root: string): Promise<Record<string, InstalledPackage>> {
  const modules = await realpath(path.join(root, 'node_modules')).catch(() => {throw fail('LOCAL_DEPENDENCY_MISSING', 'Install the repository lockfile dependencies through the approved package-manager workflow first.');});
  const repository = await realpath(root);
  if (!isContainedPath(repository, modules)) throw fail('LOCAL_DEPENDENCY_INVALID', 'Repository node_modules must resolve inside the repository; external dependency fallbacks are not executed.');
  const result: Record<string, InstalledPackage> = {};
  for (const definition of localPackages) {
    try {
      const manifestPath = path.join(root, definition.scope, 'package.json');
      const declared = recordOf(JSON.parse(await readFile(manifestPath, 'utf8')));
      const devDependencies = recordOf(declared?.devDependencies), dependencies = recordOf(declared?.dependencies);
      const expected = buildMetadata.requireExactVersion(devDependencies?.[definition.name] ?? dependencies?.[definition.name], 'Local dependency version');
      const require = createRequire(manifestPath);
      const packageFile = await realpath(require.resolve(`${definition.name}/package.json`));
      if (!isContainedPath(modules, packageFile)) throw Error();
      const actual = recordOf(JSON.parse(await readFile(packageFile, 'utf8')));
      if (actual?.name !== definition.name || actual.version !== expected) throw Error();
      const entry = await realpath(path.join(path.dirname(packageFile), definition.entry));
      if (!isContainedPath(path.dirname(packageFile), entry) || !(await stat(entry)).isFile()) throw Error();
      if (definition.name === 'vite' && recordOf(actual.bin)?.vite !== definition.entry) throw Error();
      result[definition.name] = {version: expected, entry};
    } catch {
      throw fail('LOCAL_DEPENDENCY_INVALID', `Installed ${definition.name} must match its exact local manifest pin and expected entrypoint; restore dependencies from the reviewed lockfile.`);
    }
  }
  return result;
}

// Resolve only the explicitly declared classic JavaScript compiler in this
// repository. Never consult PATH, global packages, package-manager shims or an
// ancestor node_modules. Normal pnpm links into this local tree remain valid.
export async function installedTypeScript(root: string): Promise<{readonly version: string; readonly entry: string}> {
  let repository: string, modules: string;
  try {
    repository = await realpath(root);
    modules = await realpath(path.join(repository, 'node_modules'));
  } catch {
    throw fail('TYPECHECK_DEPENDENCY_MISSING', 'Repository-local TypeScript is missing. Prepare the reviewed lockfile dependencies explicitly before typechecking; no installation was attempted.');
  }
  try {
    if (!isContainedPath(repository, modules) || !(await stat(modules)).isDirectory()) throw Error();
    const rootManifest = path.join(repository, 'package.json');
    if (await realpath(rootManifest) !== rootManifest || !(await stat(rootManifest)).isFile()) throw Error();
    const declared = recordOf(JSON.parse(await readFile(rootManifest, 'utf8')));
    const expected = buildMetadata.requireExactVersion(recordOf(declared?.devDependencies)?.typescript, 'Local TypeScript version');
    const packageRoot = await realpath(path.join(modules, 'typescript'));
    if (!isContainedPath(modules, packageRoot) || !(await stat(packageRoot)).isDirectory()) throw Error();
    const packageFile = path.join(packageRoot, 'package.json');
    if (await realpath(packageFile) !== packageFile || !(await stat(packageFile)).isFile()) throw Error();
    const actual = recordOf(JSON.parse(await readFile(packageFile, 'utf8')));
    if (actual?.name !== 'typescript' || actual.version !== expected || recordOf(actual.bin)?.tsc !== './bin/tsc') throw Error();
    // These exact regular paths are the reviewed JS compiler layout. A symlink
    // to another entry, including one elsewhere inside the package, is invalid.
    for (const relative of ['bin/tsc', 'lib/tsc.js', 'lib/_tsc.js']) {
      const entry = path.join(packageRoot, relative);
      if (await realpath(entry) !== entry || !(await stat(entry)).isFile()) throw Error();
    }
    return {version: expected, entry: path.join(packageRoot, 'lib/tsc.js')};
  } catch {
    throw fail('TYPECHECK_DEPENDENCY_INVALID', 'Installed TypeScript must match the exact root devDependency pin, expected JavaScript compiler entries and repository-local paths. Restore the reviewed lockfile dependencies explicitly; no installation or repair was attempted.');
  }
}

export async function typecheckCommands(root: string, execPath: string = process.execPath): Promise<CommandSpec[]> {
  await verifySourceLanguages(root);
  const compiler = await installedTypeScript(root);
  // The complete tests catalog is split into two reviewed strict projects so
  // every compiler stays inside a fixed 4 GiB budget. Each child gets that
  // local budget independently of caller-provided NODE_OPTIONS.
  return ([
    ['tests/typecheck/tsconfig.foundation.json', 4096],
    ['tests/typecheck/tsconfig.browser.json', 4096],
    ['tests/tsconfig.tests-runtime.json', 4096],
    ['tests/tsconfig.tests-media.json', 4096],
  ] as const).map(([project, heap]) => ({
    command: execPath, args: [`--max-old-space-size=${heap}`, compiler.entry, '--project', project, '--noEmit', '--pretty', 'false'], cwd: root,
  }));
}

// Runtime application source is TypeScript-only. The empty checked allowlist is
// retained as a fail-closed policy marker: any legacy JavaScript path, including
// a stale allowlist entry, is rejected rather than silently grandfathered.
export async function verifySourceLanguages(root: string): Promise<void> {
  let legacy: unknown;
  try {
    legacy = JSON.parse(await readFile(path.join(root, 'config/typecheck-legacy-sources.json'), 'utf8'));
    if (!Array.isArray(legacy) || legacy.length !== 0) throw Error();
  } catch {
    throw fail('TYPECHECK_SOURCE_POLICY_INVALID', 'The runtime JavaScript allowlist must be present and empty; application source is TypeScript-only.');
  }
  let examined = 0;
  const visit = async (relative: string): Promise<void> => {
    for (const entry of await readdir(path.join(root, relative), {withFileTypes: true})) {
      if (++examined > 20000) throw fail('TYPECHECK_SOURCE_POLICY_INVALID', 'Runtime source traversal exceeded the reviewed 20000-entry bound.');
      const file = `${relative}/${entry.name}`;
      if (entry.isSymbolicLink()) throw fail('TYPECHECK_SOURCE_POLICY_INVALID', 'Runtime source symlinks are not followed by the language guard.');
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile() && /\.(?:js|jsx|mjs|cjs)$/.test(entry.name)) {
        throw fail('TYPECHECK_NEW_JAVASCRIPT', `Runtime application source must use .ts/.tsx: ${file}`);
      } else if (entry.isFile() && /\.tsx$/.test(entry.name) && !/^(?:apps\/web|packages\/ui)\/src\//.test(file)) {
        throw fail('TYPECHECK_UNSUPPORTED_TSX', `TSX source is only supported in the browser build: ${file}`);
      } else if (entry.isFile() && /\.(?:mts|cts)$/.test(entry.name)) {
        throw fail('TYPECHECK_SOURCE_POLICY_INVALID', 'Runtime TypeScript source must use the checked .ts/.tsx extensions.');
      }
    }
  };
  for (const group of ['apps', 'packages']) {
    const directory = path.join(root, group);
    const groupInfo: Stats | null = await lstat(directory).catch(error => {if (errorCode(error) === 'ENOENT') return null; throw error;});
    if (!groupInfo) continue;
    if (!groupInfo.isDirectory() || groupInfo.isSymbolicLink()) throw fail('TYPECHECK_SOURCE_POLICY_INVALID', 'Runtime source groups must be repository-local directories.');
    for (const workspace of await readdir(directory, {withFileTypes: true})) {
      if (++examined > 20000) throw fail('TYPECHECK_SOURCE_POLICY_INVALID', 'Runtime source traversal exceeded the reviewed 20000-entry bound.');
      if (workspace.isSymbolicLink()) throw fail('TYPECHECK_SOURCE_POLICY_INVALID', 'Runtime workspace symlinks are not followed by the language guard.');
      if (!workspace.isDirectory()) continue;
      const relative = `${group}/${workspace.name}/src`;
      const source: Stats | null = await lstat(path.join(root, relative)).catch(error => {if (errorCode(error) === 'ENOENT') return null; throw error;});
      if (!source) continue;
      if (!source.isDirectory() || source.isSymbolicLink()) throw fail('TYPECHECK_SOURCE_POLICY_INVALID', 'Runtime source roots must be repository-local directories.');
      await visit(relative);
    }
  }
}

// Advisory only: running even `pnpm --version` can download the project's pinned
// manager. Inspect a recognizable POSIX installation, never execute a shim or
// skip an unknown first candidate to report a different command's version.
export async function inspectPackageManager(root: string, {env = process.env, platform = process.platform}: PackageManagerInspectionOptions = {}): Promise<PackageManagerObservation> {
  let requiredVersion: string;
  try {
    const manifest = recordOf(JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')));
    requiredVersion = buildMetadata.requireExactVersion(typeof manifest?.packageManager === 'string' ? /^pnpm@(.+)$/.exec(manifest.packageManager)?.[1] : undefined, 'pnpm version');
  } catch {
    return {name: 'pnpm', status: 'unverified', requiredVersion: null, observedVersion: null, source: null,
      code: 'PNPM_DECLARATION_INVALID', nextStep: 'Check the exact pnpm pin in package.json before preparing dependencies.'};
  }
  const result = (status: PackageManagerObservation['status'], observedVersion: string | null = null): PackageManagerObservation => ({name: 'pnpm', status, requiredVersion, observedVersion,
    source: observedVersion === null ? null : 'package-metadata',
    ...(status === 'matched' ? {} : {code: `PNPM_${status.toUpperCase()}`,
      nextStep: `Prepare pnpm ${requiredVersion} before installing dependencies. This is a static observation; no pnpm command was executed. Unknown shims or wrappers require separate verification.`})});
  // Windows shims/standalone executables and implicit/relative PATH lookup have
  // no reliable package metadata mapping here. Unknown is not missing or passed.
  const searchPath = env.PATH;
  if (platform === 'win32' || typeof searchPath !== 'string' || !searchPath) return result('unverified');
  for (const directory of searchPath.split(path.delimiter)) {
    if (!path.isAbsolute(directory)) return result('unverified');
    let executable: string;
    try {
      executable = await realpath(path.join(directory, 'pnpm'));
      if (!(await stat(executable)).isFile()) continue;
      await access(executable, fsConstants.X_OK);
    } catch (error) {
      if (['ENOENT', 'ENOTDIR', 'EACCES'].includes(errorCode(error) ?? '')) continue;
      return result('unverified');
    }
    try {
      const packageRoot = path.dirname(path.dirname(executable));
      const packageFile = await realpath(path.join(packageRoot, 'package.json'));
      const packageInfo = await stat(packageFile);
      if (path.dirname(packageFile) !== packageRoot || !packageInfo.isFile() || packageInfo.size > 64 * 1024) throw Error();
      const metadata = recordOf(JSON.parse(await readFile(packageFile, 'utf8')));
      if (metadata?.name !== 'pnpm' || typeof recordOf(metadata.bin)?.pnpm !== 'string' || path.isAbsolute(recordOf(metadata.bin)?.pnpm as string)) throw Error();
      const version = buildMetadata.requireExactVersion(metadata.version, 'Installed pnpm version');
      const declaredEntry = path.resolve(packageRoot, recordOf(metadata.bin)?.pnpm as string);
      if (!isContainedPath(packageRoot, declaredEntry) || await realpath(declaredEntry) !== executable) throw Error();
      return result(version === requiredVersion ? 'matched' : 'mismatch', version);
    } catch { return result('unverified'); }
  }
  return result('missing');
}

function prerequisiteFailure(name: string, error: unknown): PreflightCheck {
  const failures: Readonly<Record<string, readonly [string, string]>> = {
    NODE_VERSION_REQUIRED: ['Node.js 24 or newer is required.', 'Select Node.js >=24 and rerun this command.'],
    BUILD_METADATA_INVALID: ['Root and desktop application versions or the Electron pin are invalid.', 'Check the root and desktop package.json versions and exact Electron pin before rebuilding.'],
    LOCAL_DEPENDENCY_MISSING: ['Repository node_modules is missing or cannot be resolved.', 'Prepare the package.json-pinned pnpm, then explicitly run pnpm install --frozen-lockfile. No installation was attempted.'],
    LOCAL_DEPENDENCY_INVALID: ['Local Vite, esbuild or Electron metadata, entrypoint or path containment failed validation.', 'Check repository-local dependency paths and exact pins; restore lockfile dependencies with the pinned pnpm after resolving the path issue.'],
    MEDIA_INVALID_CONFIGURATION: ['The media executable override is invalid.', 'Use an absolute executable path for the corresponding MIOON_FFMPEG_PATH or MIOON_FFPROBE_PATH override.'],
    MEDIA_SPAWN_FAILED: ['The selected media tool could not be started; it may be missing, inaccessible or incompatible.', 'Check PATH or the corresponding MIOON_FFMPEG_PATH / MIOON_FFPROBE_PATH override, executable permission and OS/CPU compatibility.'],
    MEDIA_TIMEOUT: ['The media version probe timed out.', 'Check that the selected executable can return -version promptly; no application or media operation was started.'],
    MEDIA_EXIT_FAILED: ['The media version probe exited unsuccessfully.', 'Check the selected executable and its required libraries using -version; no installation or repair was attempted.'],
    MEDIA_VERSION_INVALID: ['The executable did not return the expected media version header.', 'Select the actual ffmpeg or ffprobe executable, rather than another binary or wrapper.'],
    MEDIA_OUTPUT_LIMIT: ['The media version probe exceeded its output limit.', 'Check that the override selects the actual ffmpeg or ffprobe executable.'],
    MEDIA_PROCESS_FAILED: ['The media probe process or its output stream failed.', 'Check the selected executable and local runtime, then rerun doctor.'],
    MEDIA_CANCELLED: ['The media version probe was interrupted.', 'Rerun doctor after the interruption is resolved.'],
    MEDIA_TERMINATION_UNCONFIRMED: ['A previous media probe has not confirmed its exit.', 'Check the owned probe process before rerunning doctor; no replacement process was started.'],
  };
  const candidate = errorCode(error);
  const code = candidate !== undefined && Object.hasOwn(failures, candidate) ? candidate : 'PREREQUISITE_FAILED';
  const [message, nextStep] = failures[code] || ['Local prerequisite check failed.',
    name === 'sqliteMemory' ? 'Check that this Node runtime provides working node:sqlite support; no workspace database was opened.'
      : 'Check the documented local prerequisite. Raw errors and tool output are intentionally omitted.'];
  return {name, status: 'failed', code, message, nextStep};
}

export async function preflight(root: string, {channel = 'development', media = false, probe = runMedia,
  nodeVersion = process.versions.node, platform = process.platform, arch = process.arch,
  packageManagerEnvironment = process.env}: PreflightOptions = {}): Promise<PreflightResult> {
  const checks: PreflightCheck[] = [], entries: Record<string, InstalledPackage> = {};
  const check = async (name: string, fn: () => object | Promise<object>): Promise<void> => {
    try {const detail = await fn(); checks.push({name, status: 'passed', ...detail});}
    catch (error) {checks.push(prerequisiteFailure(name, error));}
  };
  await check('node', async () => {
    if (!/^\d+\./.test(nodeVersion) || Number(nodeVersion.split('.')[0]) < 24) throw fail('NODE_VERSION_REQUIRED', 'Node.js 24 or newer is required.');
    return {version: nodeVersion};
  });
  let metadata: Readonly<BuildMetadata> | undefined;
  await check('buildIdentity', async () => {try {metadata = buildMetadata.readBuildMetadata(root);} catch {throw fail('BUILD_METADATA_INVALID', 'Root and desktop package.json must be readable, have matching exact application versions, and pin an exact root Electron version. Update the source manifests before rebuilding; existing staging is preserved.');} return {appVersion: metadata.appVersion, electronVersion: metadata.electronVersion, identity: desktopIdentity.identityForChannel(channel)};});
  await check('installedDependencies', async () => {Object.assign(entries, await installedPackages(root)); return {versions: Object.fromEntries(Object.entries(entries).map(([name, item]) => [name, item.version]))};});
  if (checks[0].status === 'passed') await check('sqliteMemory', async () => {
    const {DatabaseSync} = await import('node:sqlite'); const db = new DatabaseSync(':memory:');
    try {return {version: (db.prepare('SELECT sqlite_version() AS version').get() as {version?: unknown}).version};} finally {db.close();}
  });
  else checks.push({name: 'sqliteMemory', status: 'not-run', code: 'NODE_VERSION_REQUIRED'});
  const buildReady = checks.every(item => item.status === 'passed');
  if (media) for (const name of ['ffmpeg', 'ffprobe']) await check(name, async () => {
    const output = await probe(name, ['-version'], {timeout: 10000, maxStdoutBytes: 64 * 1024, maxStderrBytes: 64 * 1024});
    const match = new RegExp(`^${name} version ([A-Za-z0-9._+\\-]{1,100})(?:\\s|$)`).exec(output);
    if (!match) throw fail('MEDIA_VERSION_INVALID', 'Unexpected local media version response.');
    return {version: match[1]};
  });
  return {report: {schemaVersion: 1, scope: 'local-prerequisites', checks, buildReady,
    prerequisitesReady: checks.every(item => item.status === 'passed'), nativeReadiness: nativeReadiness(platform, arch),
    ...(media ? {packageManager: await inspectPackageManager(root, {env: packageManagerEnvironment, platform}),
      note: 'buildReady checks installed source-build prerequisites, not a completed build. prerequisitesReady also includes media version probes. The pnpm observation is advisory for dependency installation and does not change these flags or exit codes. Native release verification is separate.'} : {})}, entries, metadata};
}

export async function discoverTests(root: string, {suite = 'portable', files = [], platform = process.platform}: DiscoverTestsOptions = {}): Promise<string[]> {
  if (!['portable', 'full', 'full-darwin', 'macos-desktop', 'macos-media', 'macos-focus'].includes(suite)) throw fail('TOOLING_USAGE', 'Unknown test suite.');
  // The complete catalog has native storage assumptions that are reviewed for
  // each platform separately: Linux keeps `full`, macOS must use the explicit
  // `full-darwin` entry, and neither suite silently runs on the other platform.
  if (suite === 'full' && platform !== 'linux') throw fail('NATIVE_TEST_LANE_BLOCKED', 'The full suite is Linux-only. On macOS use the explicit full-darwin suite; native platform validation remains required.');
  if (suite === 'full-darwin' && platform !== 'darwin') throw fail('NATIVE_TEST_LANE_BLOCKED', 'The full-darwin suite is macOS-only. On Linux use the full suite.');
  if (suite === 'macos-desktop' && platform !== 'darwin') throw fail('NATIVE_TEST_LANE_BLOCKED', 'The macos-desktop group is macOS-only. Run the reviewed Linux full lane instead.');
  if (suite === 'macos-focus' && platform !== 'darwin') throw fail('NATIVE_TEST_LANE_BLOCKED', 'The macos-focus group is macOS-only. Run the reviewed Linux full lane instead.');
  if (suite === 'macos-media' && platform !== 'darwin') throw fail('NATIVE_TEST_LANE_BLOCKED', 'The macos-media group is macOS-only and requires the macOS ffmpeg-full toolchain job.');
  // Current suites use TypeScript. Retained explicit .mjs selections may name
  // their .ts successor, without widening the reviewed portable allowlist.
  const available = (await readdir(path.join(root, 'tests'), {withFileTypes: true}))
    .filter(item => item.isFile() && /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.test\.(?:mjs|ts)$/.test(item.name)).map(item => item.name).sort();
  const resolve = (file: string): string | null => {
    if (available.includes(file)) return file;
    const migrated = file.replace(/\.mjs$/, '.ts');
    return available.includes(migrated) ? migrated : null;
  };
  const allowed: readonly string[] = suite === 'portable' ? PORTABLE_TEST_FILES
    : suite === 'macos-desktop' ? MACOS_DESKTOP_TEST_FILES
      : suite === 'macos-media' ? MACOS_MEDIA_TEST_FILES
        : suite === 'macos-focus' ? MACOS_FOCUS_TEST_FILES.filter(entry => entry.step === 'supplement').map(entry => entry.file) : available;
  const selected = files.length ? files : allowed;
  const resolved = selected.map(resolve);
  if (!selected.length || selected.length > 2048 || new Set(resolved).size !== resolved.length ||
      selected.some((_, index) => resolved[index] === null || !allowed.includes(resolved[index]!))) throw fail('TEST_SELECTION_INVALID', 'Test selection is missing, duplicated, or outside the chosen reviewed suite.');
  const result = (resolved as string[]).sort().map(file => `tests/${file}`);
  if (result.join(' ').length > 131072) throw fail('TEST_SELECTION_LIMIT', 'Test command exceeds the reviewed argument budget; select a smaller explicit file group.');
  return result;
}
export function buildCommands(root: string, entries: Record<string, InstalledPackage>, channel: DesktopChannel, execPath: string = process.execPath): CommandSpec[] {
  desktopIdentity.identityForChannel(channel);
  // Measured with the heap probe on Node 24.21: the web bundle peaked at
  // 690 MB old space / 762 MB heapUsed against the former 768 MB limit, and
  // main CI runs hit the fatal mark-compact at ~720-737 MB on Linux. 1024 MB
  // reserves ~48% headroom over the measured old-space peak while staying well
  // inside the 16 GB Linux runner, the 7 GB macOS runner and a source-build
  // workstation. BUILD_TIMING reports each run's actual peak and warns above 80%.
  const heapLimitMb = 1024;
  const heapProbe = pathToFileURL(path.join(root, 'scripts/lib/build-heap-probe.ts')).href;
  return [
    {command: execPath, args: [`--max-old-space-size=${heapLimitMb}`, `--import=${heapProbe}`, entries.vite.entry, 'build'], cwd: path.join(root, 'apps/web')},
    {command: execPath, args: [path.join(root, 'apps/desktop/scripts/build.ts'), `--channel=${channel}`], cwd: root},
  ];
}
export function testCommand(root: string, files: readonly string[], concurrency = 1, execPath: string = process.execPath, reporter?: 'tap' | 'spec', timings?: string): CommandSpec {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) throw fail('TOOLING_USAGE', 'Test concurrency must be between 1 and 4.');
  if (reporter !== undefined && !['tap', 'spec'].includes(reporter)) throw fail('TOOLING_USAGE', 'Test reporter must be tap or spec.');
  if (timings !== undefined && (reporter === undefined || !TIMINGS_PATH.test(timings))) throw fail('TOOLING_USAGE', 'Test timings need an explicit reporter and a JSON path under artifacts/.');
  const reporters = timings === undefined ? (reporter ? [`--test-reporter=${reporter}`] : [])
    : [`--test-reporter=${reporter}`, '--test-reporter-destination=stdout', `--test-reporter=${path.join(root, 'scripts/lib/test-timing-reporter.ts')}`, `--test-reporter-destination=${path.join(root, ...timings.split('/'))}`];
  return {command: execPath, args: ['--test', ...reporters, `--test-concurrency=${concurrency}`, ...files], cwd: root};
}

// Owned direct child only; never a shell, numeric PID signal, or automatic retry.
export function executeCommand(spec: CommandSpec, {env = toolingEnvironment(), spawnChild = spawn, signalSource = process}: ExecuteCommandOptions = {}): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess, settled = false, forwardedSignal: NodeJS.Signals | undefined;
    const signals: readonly NodeJS.Signals[] = ['SIGINT', 'SIGTERM'];
    const forward = (signal: NodeJS.Signals) => {if (!settled) {forwardedSignal ||= signal; try {child.kill(signal);} catch { /* close/error determines outcome */ }}};
    const listeners = signals.map(signal => [signal, () => forward(signal)] as const);
    const cleanup = () => {for (const [signal, fn] of listeners) signalSource.off(signal, fn);};
    try {child = spawnChild(spec.command, spec.args, {cwd: spec.cwd, env, shell: false, windowsHide: true, stdio: 'inherit'});}
    catch {reject(fail('TOOL_START_FAILED', 'Could not start the verified local tooling entrypoint.')); return;}
    for (const [signal, fn] of listeners) signalSource.on(signal, fn);
    child.once('error', () => {if (!settled) {settled = true; cleanup(); reject(fail('TOOL_START_FAILED', 'Could not start the verified local tooling entrypoint.'));}});
    child.once('close', (code, signal) => {if (!settled) {settled = true; cleanup(); const terminalSignal = forwardedSignal || signal; resolve({code: terminalSignal ? 128 + ((constants.signals as Readonly<Record<string, number>>)[terminalSignal] || 1) : Number.isInteger(code) ? code as number : 1, signal: terminalSignal || null});}});
  });
}
