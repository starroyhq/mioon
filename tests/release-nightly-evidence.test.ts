import {testEnv} from './helpers/test-env.ts';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {checkedOutNightlySha, decideNightlyEvidence, readNightlyFailedFiles} from '../.github/scripts/release-nightly-evidence.ts';

const execute = promisify(execFile);
const workflowPath = '.github/workflows/macos-nightly.yml';
const script = fileURLToPath(new URL('../.github/scripts/release-nightly-evidence.ts', import.meta.url));
const now = Date.parse('2026-12-03T12:00:00Z');
const freshStart = '2026-12-02T18:00:00Z';
const freshEnd = '2026-12-02T19:00:00Z';
const ancestor = 'a'.repeat(40), unrelated = 'b'.repeat(40), target = {
  repository: 'test/repo', server: 'https://github.com', sha: 'c'.repeat(40),
};

function run(id: number, patch: Record<string, unknown> = {}) {
  return {
    id, run_attempt: 1, head_sha: ancestor, name: 'macOS nightly full', path: workflowPath, head_branch: 'main',
    status: 'completed', conclusion: 'success', created_at: freshStart, run_started_at: freshStart, event: 'schedule',
    html_url: `${target.server}/${target.repository}/actions/runs/${id}`,
    repository: {full_name: target.repository}, head_repository: {full_name: target.repository}, ...patch,
  };
}

function job(candidate: ReturnType<typeof run>, patch: Record<string, unknown> = {}, result = 'success') {
  return {
    id: 150, run_id: candidate.id, run_attempt: candidate.run_attempt, head_sha: candidate.head_sha,
    completed_at: freshEnd, status: 'completed', name: 'macOS arm64 full-darwin nightly', conclusion: result,
    steps: [
      {name: 'Checkout the nightly revision', conclusion: 'success', started_at: freshStart, completed_at: freshStart},
      {name: 'Decide whether main changed since the last successful nightly', conclusion: 'success'},
      {name: 'Run the complete macOS full-darwin lane', conclusion: result},
    ],
    ...patch,
  };
}

function fakeGh(candidates: ReturnType<typeof run>[], options: {
  jobs?: ReturnType<typeof job>[];
  failedFiles?: string[];
  checkout?: boolean;
} = {}): Parameters<typeof decideNightlyEvidence>[1] {
  const jobs = options.jobs ?? candidates.map(candidate => job(candidate));
  return {
    listRuns: async () => candidates.map(candidate => ({workflow_runs: [candidate]})),
    listJobs: async queried => ({jobs: jobs.filter(item => item.run_id === queried.id && item.run_attempt === queried.attempt)}),
    isAncestor: async sha => sha === ancestor,
    verifyCheckout: async () => options.checkout ?? true,
    failedFiles: async () => options.failedFiles ?? [],
  };
}

test('accepts the latest green ancestor at exactly 72 hours', async () => {
  const older = run(11, {run_started_at: '2026-11-29T11:00:00Z'}), ended = '2026-11-30T12:00:00Z';
  const decision = await decideNightlyEvidence(target, fakeGh([older], {jobs: [job(older, {completed_at: ended})]}), now);
  assert.equal(decision.ok, true);
  assert.match(decision.message, /actions\/runs\/11.*attempt 1/);
});

test('rejects the latest red run instead of accepting an earlier green; names failed files', async () => {
  const green = run(9), red = run(10, {conclusion: 'failure'});
  const outcome = await decideNightlyEvidence(target, fakeGh([green, red], {
    jobs: [job(green), job(red, {}, 'failure')], failedFiles: ['tests/source-range-transports.test.ts'],
  }), now);
  assert.equal(outcome.ok, false);
  assert.match(outcome.message, /actions\/runs\/10.*source a{40}.*failure/);
  assert.match(outcome.message, /Failed files: tests\/source-range-transports\.test\.ts/);
});

test('rejects expired ancestor evidence and accepts the same old run on the exact release SHA', async () => {
  const old = run(12, {run_started_at: '2026-11-29T11:00:00Z'}), completed = {completed_at: '2026-11-30T11:59:59Z'};
  const source = fakeGh([old], {jobs: [job(old, completed)]});
  const outcome = await decideNightlyEvidence(target, source, now);
  assert.equal(outcome.ok, false);
  assert.match(outcome.message, /more than 72 hours/);
  assert.equal((await decideNightlyEvidence({...target, sha: ancestor}, source, now)).ok, true);
});

test('rejects the latest green run if it is not an ancestor even when an earlier green is related', async () => {
  const outcome = await decideNightlyEvidence(target, fakeGh([run(11), run(12, {head_sha: unrelated})]), now);
  assert.equal(outcome.ok, false);
  assert.match(outcome.message, /outside the release ancestry/);
});

test('ignores cancelled runs and a workflow failure caused by runner allocation cancellation', async () => {
  const green = run(9), canceled = run(10, {conclusion: 'cancelled'}), failed = run(11, {conclusion: 'failure'});
  const result = await decideNightlyEvidence(target, fakeGh([failed, canceled, green], {
    jobs: [job(failed, {steps: []}, 'cancelled'), job(green)],
  }), now);
  assert.equal(result.ok, true);
  assert.match(result.message, /actions\/runs\/9\b/);
});

test('ignores a successful gate skip but blocks a setup failure before a skipped test step', async () => {
  const green = run(9), skipped = run(10), failed = run(11, {conclusion: 'failure'});
  const noTests = job(skipped, {
    steps: [{name: 'Decide whether main changed since the last successful nightly', conclusion: 'success'},
      {name: 'Run the complete macOS full-darwin lane', conclusion: 'skipped'}],
  });
  const result = await decideNightlyEvidence(target, fakeGh([skipped, green], {jobs: [noTests, job(green)]}), now);
  assert.equal(result.ok, true);
  assert.match(result.message, /actions\/runs\/9\b/);
  const failure = await decideNightlyEvidence(target, fakeGh([failed, green], {
    jobs: [job(failed, {steps: noTests.steps}, 'failure'), job(green)],
  }), now);
  assert.equal(failure.ok, false);
  assert.match(failure.message, /did not pass/);
});

test('waits for a newer relevant queued or running nightly and ignores older or unrelated ones', async () => {
  const complete = run(9);
  for (const status of ['queued', 'in_progress']) {
    const pending = run(8, {run_started_at: '2026-12-03T05:00:00Z', status, conclusion: null, run_attempt: 2});
    const blocked = await decideNightlyEvidence(target, fakeGh([complete, pending]), now);
    assert.equal(blocked.ok, false);
    assert.match(blocked.message, /Waiting.*actions\/runs\/8.*attempt 2/);
    assert.equal((await decideNightlyEvidence(target, fakeGh([complete, {...pending, head_sha: unrelated}]), now)).ok, true);
    assert.equal((await decideNightlyEvidence(target, fakeGh([complete, {...pending, run_started_at: freshStart}]), now)).ok, true);
  }
});

test('rejects mismatched checkout evidence and chooses only the same-repository main workflow', async () => {
  const real = run(9), foreign = run(100, {head_repository: {full_name: 'fork/repo'}}), branch = run(101, {head_branch: 'staging'});
  const restricted = await decideNightlyEvidence(target, fakeGh([foreign, branch, real], {checkout: false}), now);
  assert.equal(restricted.ok, false);
  assert.match(restricted.message, /checkout could not be verified.*\n.*actions\/runs\/9/);
  const wrongAttempt = await decideNightlyEvidence(target, fakeGh([real], {jobs: [job(real, {run_attempt: 2})]}), now);
  assert.equal(wrongAttempt.ok, false);
  assert.match(wrongAttempt.message, /job could not be verified/);
});

test('legacy checkout SHA must occur as the output of the trusted checkout step', () => {
  const start = Date.parse(freshStart);
  const actual = `2026-12-02T18:00:00.8104680Z [command]/opt/homebrew/bin/git log -1 --format=%H\n2026-12-02T18:00:00.8266320Z ${ancestor}`;
  assert.equal(checkedOutNightlySha(actual, start, start), ancestor);
  assert.equal(checkedOutNightlySha(actual, start - 2_000, start - 1_000), undefined);
  assert.equal(checkedOutNightlySha(actual + '\n' + actual, start, start), undefined);
  assert.equal(checkedOutNightlySha(actual.split('\n')[1]!, start, start), undefined);
  assert.deepEqual(readNightlyFailedFiles({schema: 1, failures: [{file: 'tests/a.test.ts'}, {file: 'tests/a.test.ts'}]}), ['tests/a.test.ts']);
  assert.throws(() => readNightlyFailedFiles({schema: 1, failures: [{file: 'tests/../unknown.test.ts'}]}));
});

test('CLI blocks a red result parsed from fake gh JSON and its failure artifact', async t => {
  if (process.platform === 'win32') return t.skip('The fake GitHub CLI uses a POSIX executable shim');
  const directory = await mkdtemp(path.join(await realpath(tmpdir()), 'mioon-nightly-evidence-test-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const red = run(10, {conclusion: 'failure', run_attempt: 2});
  await writeFile(path.join(directory, 'gh'), `#!/usr/bin/env node
const {mkdirSync, writeFileSync} = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === 'api' && args.includes('--paginate') && args.includes('--slurp')) {
  process.stdout.write(JSON.stringify(${JSON.stringify([{workflow_runs: [red]}])}));
} else if (args[0] === 'api' && args.at(-1).includes('/runs/10/attempts/2/jobs')) {
  process.stdout.write(JSON.stringify(${JSON.stringify({jobs: [job(red, {}, 'failure')]})}));
} else if (args[0] === 'run' && args[1] === 'download' &&
    args.includes('macos-nightly-evidence-10-2')) {
  const parent = args[args.indexOf('--dir') + 1] + '/macos-nightly';
  mkdirSync(parent, {recursive: true});
  writeFileSync(parent + '/failures.json', '{"schema":1,"failures":[{"file":"tests/example.test.ts"}]}');
} else { process.exitCode = 2; }
`, {mode: 0o700});
  const environment = testEnv();
  await assert.rejects(execute(process.execPath, [script, '--repo', target.repository, '--sha', target.sha], {
    env: {...environment, PATH: directory + path.delimiter + path.dirname(process.execPath) + path.delimiter + environment.PATH,
      GITHUB_STEP_SUMMARY: path.join(directory, 'summary.md'), GITHUB_SERVER_URL: target.server},
  }), error => {
    assert.equal((error as NodeJS.ErrnoException).code, 1);
    assert.match(String((error as {stdout?: string}).stdout), /Failed files: tests\/example\.test\.ts/);
    return true;
  });
  assert.match(await readFile(path.join(directory, 'summary.md'), 'utf8'), /actions\/runs\/10.*attempt 2/);
});

test('release workflow checks the trusted script after source CI and forces it only for publishing', async () => {
  const release = await readFile(new URL('../.github/workflows/release-desktop.yml', import.meta.url), 'utf8');
  const nightly = await readFile(new URL('../.github/workflows/macos-nightly.yml', import.meta.url), 'utf8');
  const position = release.indexOf('name: Check main macOS nightly release evidence');
  assert.ok(position > release.indexOf('name: Resolve source check evidence'));
  const step = release.slice(position, release.indexOf('name: Upload source check decision', position));
  assert.match(step, /continue-on-error: \$\{\{ steps\.release\.outputs\.should_publish != 'true' \}\}/);
  assert.match(step, /git show "\$GITHUB_WORKFLOW_SHA:\.github\/scripts\/release-nightly-evidence\.ts"/);
  assert.match(step, /node "\$evidence_script"/);
  assert.match(nightly, /ref: \$\{\{ github\.sha \}\}/);
  assert.match(nightly, /name: macos-nightly-evidence-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
});
