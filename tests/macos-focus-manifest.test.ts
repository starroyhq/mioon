import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {parseTestTimings, TIMINGS_FILE} from '../.github/scripts/test-shard.ts';
import {
  discoverTests, MACOS_DESKTOP_TEST_FILES, MACOS_FOCUS_TEST_FILES,
  MACOS_MEDIA_TEST_FILES, PORTABLE_TEST_FILES,
} from '../scripts/lib/local-tooling.ts';

const root = path.resolve(import.meta.dirname, '..');
const groups = [
  {files: PORTABLE_TEST_FILES, concurrency: 1},
  {files: MACOS_DESKTOP_TEST_FILES, concurrency: 2},
  {files: MACOS_MEDIA_TEST_FILES, concurrency: 2},
  ...['ci-helpers', 'fcp', 'project-volumes', 'project-downgrade', 'supplement'].map(step => ({
    files: MACOS_FOCUS_TEST_FILES.filter(entry => entry.step === step).map(entry => entry.file),
    concurrency: 1,
  })),
];
const selected = groups.flatMap(group => group.files);
const volumeFixture = /['"][^'"]*\/project-volume-fixture\.[mt]s['"]/u;
const darwinGate = /(?:process\.platform|(?:os\.)?platform\(\))[^\n]*['"]darwin['"]|['"]darwin['"][^\n]*(?:process\.platform|(?:os\.)?platform\(\))/u;

// Linux has no samples for these files or for setup. Use prior macOS timing
// or a conservative estimate until the next timing refresh includes the file.
const macOSEstimatedSeconds = new Map([
  ['fcp-export.test.ts', 131],
  ['project-release-downgrade.test.ts', 123], // Includes the short reverse proxy and a released-host restart.
  ['project-volume-fixture.test.ts', 10],
  ['format6-sequence-speed.test.ts', 10], // 2.8s for the synthetic SQLite suite on macOS
  ['project-reader-requirements.test.ts', 5],
  ['project-reader-requirements-copies.test.ts', 8],
  ['project-reader-requirements-transports.test.ts', 10],
  ['desktop-cli-install.test.ts', 20],
  ['desktop-cli-launcher.test.ts', 20],
  ['desktop-external-agents-host.test.ts', 5],
]);
const setupSeconds = 200;
const hardBudgetSeconds = 25 * 60;
// First focus run (47046502248). Keep real wall time as the anchor and use
// the Linux timing model to estimate the cost of later catalog changes.
const firstJobSeconds = 1109;
const firstModelSeconds = 1385;
const budgetSeconds = Math.min(hardBudgetSeconds, Math.ceil(firstJobSeconds * 1.1));

test('macOS focus groups are disjoint parts of both authoritative full suites', async () => {
  assert.equal(selected.length, new Set(selected).size, 'every file runs at most once in the macOS job');
  for (const [suite, platform] of [['full', 'linux'], ['full-darwin', 'darwin']] as const) {
    const full = new Set(await discoverTests(root, {suite, platform}));
    assert.deepEqual(selected.filter(file => !full.has('tests/' + file)), [], suite);
  }
  const workflow = await readFile(path.join(root, '.github/workflows/checks.yml'), 'utf8');
  const job = workflow.split(/^  macos:\s*$/mu)[1]?.split(/^  \S+:\s*$/mu)[0];
  assert.ok(job);
  const inlineFiles = [...job.matchAll(/\btests\/([\w.-]+\.test\.[mt]s)\b/gu)].map(match => match[1]!);
  assert.deepEqual(inlineFiles.sort(), MACOS_FOCUS_TEST_FILES
    .filter(entry => entry.step !== 'supplement').map(entry => entry.file).sort());
  assert.deepEqual(await discoverTests(root, {suite: 'macos-focus', platform: 'darwin'}),
    MACOS_FOCUS_TEST_FILES.filter(entry => entry.step === 'supplement').map(entry => 'tests/' + entry.file).sort());
  for (const entry of MACOS_FOCUS_TEST_FILES.filter(entry => entry.reason === 'nightly-failure')) {
    assert.ok(entry.nightlyRun && Number.isSafeInteger(entry.nightlyRun), entry.file);
  }
});

test('files with native volume fixtures or darwin gates have a macOS group', async () => {
  const files = await discoverTests(root, {suite: 'full', platform: 'linux'});
  const covered = new Set(selected);
  const uncovered: string[] = [];
  for (const file of files) {
    if (covered.has(path.basename(file))) continue;
    const source = await readFile(path.join(root, file), 'utf8');
    if (volumeFixture.test(source) || darwinGate.test(source)) uncovered.push(file);
  }
  assert.deepEqual(uncovered, []);
});

test('the macOS focus catalog fits the full job budget', async t => {
  const timings = parseTestTimings(await readFile(path.join(root, TIMINGS_FILE), 'utf8'));
  let estimated = setupSeconds;
  for (const group of groups) {
    const durations = group.files.map(file => {
      const estimate = macOSEstimatedSeconds.get(file);
      if (estimate !== undefined) return estimate;
      const linux = timings.get('tests/' + file);
      assert.ok(linux !== undefined, `Missing timing for ${file}; record a macOS estimate if it has no Linux sample`);
      return linux * 1.5;
    });
    estimated += Math.max(...durations, durations.reduce((sum, duration) => sum + duration, 0) / group.concurrency);
  }
  const projected = firstJobSeconds + Math.ceil(estimated) - firstModelSeconds;
  t.diagnostic(`macOS focus projection ${projected}s; budget ${budgetSeconds}s`);
  assert.ok(budgetSeconds <= hardBudgetSeconds);
  assert.ok(projected <= budgetSeconds, `macOS focus projection ${projected}s exceeds ${budgetSeconds}s`);
});
