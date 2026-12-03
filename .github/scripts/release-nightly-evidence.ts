import {execFile} from 'node:child_process';
import {appendFile, mkdtemp, readFile, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {promisify} from 'node:util';

const execute = promisify(execFile);
const workflow = 'macos-nightly.yml';
const fullJob = 'macOS arm64 full-darwin nightly';
const fullStep = 'Run the complete macOS full-darwin lane';
const checkoutStep = 'Checkout the nightly revision';
const shaPattern = /^[a-f0-9]{40}$/u;
const filePattern = /^tests\/(?:[\w.-]+\/)*[\w.-]+\.test\.[mt]s$/u;
const windowMs = 72 * 60 * 60 * 1000;
const pendingStatuses = new Set(['queued', 'in_progress', 'waiting', 'pending', 'requested']);
const completedConclusions = new Set([
  'success', 'failure', 'neutral', 'skipped', 'cancelled', 'timed_out', 'action_required', 'stale', 'startup_failure',
]);

interface ReleaseTarget {
  readonly repository: string;
  readonly server: string;
  readonly sha: string;
}

interface NightlyRun {
  readonly id: number;
  readonly attempt: number;
  readonly sha: string;
  readonly url: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly started: number;
}

interface NightlySources {
  listRuns(): Promise<unknown>;
  listJobs(run: NightlyRun): Promise<unknown>;
  isAncestor(sha: string): Promise<boolean>;
  verifyCheckout(run: NightlyRun, jobId: number, stepStart: number, stepEnd: number): Promise<boolean>;
  failedFiles(run: NightlyRun): Promise<string[]>;
}

interface NightlyDecision {
  readonly ok: boolean;
  readonly message: string;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function timestamp(value: unknown): number {
  return typeof value === 'string' ? Date.parse(value) : NaN;
}

function nightlyRuns(value: unknown, target: ReleaseTarget): NightlyRun[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error('Invalid nightly workflow run pages');
  const runs: NightlyRun[] = [];
  for (const page of value) {
    const candidates = record(page)?.workflow_runs;
    if (!Array.isArray(candidates)) throw new Error('Invalid nightly workflow run page');
    for (const candidate of candidates) {
      const run = record(candidate);
      if (!run || run.head_branch !== 'main' || run.path !== `.github/workflows/${workflow}` ||
          run.name !== 'macOS nightly full' || (run.event !== 'schedule' && run.event !== 'workflow_dispatch') ||
          record(run.repository)?.full_name !== target.repository || record(run.head_repository)?.full_name !== target.repository) continue;
      const {id, run_attempt: attempt, head_sha: sha, status, conclusion} = run;
      const started = timestamp(run.run_started_at ?? run.created_at);
      if (!positiveInteger(id) || !positiveInteger(attempt) || typeof sha !== 'string' || !shaPattern.test(sha) ||
          !Number.isFinite(started) || typeof status !== 'string' ||
          (status === 'completed' ? typeof conclusion !== 'string' || !completedConclusions.has(conclusion)
            : !pendingStatuses.has(status) || conclusion !== null)) throw new Error('Invalid main nightly run');
      const url = new URL(`/${target.repository}/actions/runs/${id}`, target.server).href;
      if (run.html_url !== url) throw new Error('Invalid main nightly run link');
      runs.push({id, attempt, sha, status, conclusion: typeof conclusion === 'string' ? conclusion : null, url, started});
    }
  }
  return runs.sort((a, b) => b.started - a.started || b.id - a.id || b.attempt - a.attempt);
}

function nightlyJob(value: unknown, run: NightlyRun): Record<string, unknown> {
  const jobs = record(value)?.jobs;
  if (!Array.isArray(jobs)) throw new Error('Invalid nightly workflow job list');
  const matches = jobs.map(record).filter(job => job?.name === fullJob);
  const job = matches[0];
  if (matches.length !== 1 || !job || job.run_id !== run.id || job.run_attempt !== run.attempt ||
      job.head_sha !== run.sha || job.status !== 'completed' || !Array.isArray(job.steps)) {
    throw new Error('Missing or invalid completed nightly job');
  }
  return job;
}

function runDetails(run: NightlyRun): string {
  return `Run ${run.url} (attempt ${run.attempt}) · source ${run.sha} · ${run.conclusion ?? run.status}`;
}

export async function decideNightlyEvidence(target: ReleaseTarget, sources: NightlySources,
  now = Date.now()): Promise<NightlyDecision> {
  for (const run of nightlyRuns(await sources.listRuns(), target)) {
    if (run.conclusion === 'cancelled') continue;
    const reject = (reason: string, details = 'Failed files unavailable.'): NightlyDecision =>
      ({ok: false, message: `${reason}\n${runDetails(run)}\n${details}`});
    if (run.status !== 'completed') {
      if (run.sha === target.sha || await sources.isAncestor(run.sha)) {
        return {ok: false, message: `Waiting for a newer relevant macOS nightly. ${runDetails(run)}`};
      }
      continue;
    }
    const job = await sources.listJobs(run).then(value => nightlyJob(value, run)).catch(() => undefined);
    if (!job) return reject('The latest macOS nightly job could not be verified.');
    const steps = (job.steps as unknown[]).map(record);
    const gate = steps.find(step => step?.name === 'Decide whether main changed since the last successful nightly');
    const full = steps.find(step => step?.name === fullStep);
    // Runner allocation cancellation can conclude the workflow as failure.
    if (job.conclusion === 'cancelled') continue;
    if (run.conclusion === 'success' && job.conclusion === 'success' && gate?.conclusion === 'success' && full?.conclusion === 'skipped') continue;

    if (run.conclusion !== 'success' || job.conclusion !== 'success' || full?.conclusion !== 'success') {
      const files = await sources.failedFiles(run).catch(() => []);
      return reject('The latest macOS nightly did not pass.', files.length ? `Failed files: ${files.join(', ')}` : undefined);
    }
    if (run.sha !== target.sha && !await sources.isAncestor(run.sha)) {
      return reject('The latest macOS nightly source is outside the release ancestry.', 'Failed files: none.');
    }
    const ended = timestamp(job.completed_at);
    if (!Number.isFinite(ended) || ended < run.started || ended > now) {
      return reject('The latest macOS nightly has an invalid completion time.');
    }
    if (run.sha !== target.sha && now - ended > windowMs) {
      return reject('The latest macOS nightly finished more than 72 hours ago.', 'Failed files: none.');
    }
    const checkout = steps.find(step => step?.name === checkoutStep);
    if (!positiveInteger(job.id) || checkout?.conclusion !== 'success' ||
        !await sources.verifyCheckout(run, job.id, timestamp(checkout.started_at), timestamp(checkout.completed_at)).catch(() => false)) {
      return reject('The latest macOS nightly checkout could not be verified.');
    }
    return {ok: true, message: `macOS nightly release evidence passed. ${runDetails(run)}`};
  }
  return {ok: false, message: 'No completed main macOS nightly with usable evidence was found.'};
}

/** actions/checkout prints the exact HEAD directly after this command. */
export function checkedOutNightlySha(log: string, stepStart: number, stepEnd: number): string | undefined {
  if (!Number.isFinite(stepStart) || !Number.isFinite(stepEnd) || stepEnd < stepStart) return;
  const lines = log.split(/\r?\n/u);
  const command = /^(\S+) \[command\]\S+\/git log -1 --format=%H$/u;
  const result = /^(\S+) ([a-f0-9]{40})$/u;
  const inStep = (value: string) => Date.parse(value) >= stepStart && Date.parse(value) < stepEnd + 1_000;
  const matches: string[] = [];
  for (let index = 0; index < lines.length - 1; index++) {
    const call = command.exec(lines[index]!);
    const response = result.exec(lines[index + 1]!);
    if (call && response && inStep(call[1]!) && inStep(response[1]!)) matches.push(response[2]!);
  }
  return matches.length === 1 ? matches[0] : undefined;
}

export function readNightlyFailedFiles(report: unknown): string[] {
  const evidence = record(report);
  if (evidence?.schema !== 1 || !Array.isArray(evidence.failures)) throw new Error('Invalid nightly failure report');
  return [...new Set(evidence.failures.map(failure => {
    const file = record(failure)?.file;
    if (typeof file !== 'string' || !filePattern.test(file) || file.split('/').some(part => part === '..' || part === '.')) {
      throw new Error('Invalid nightly failure file');
    }
    return file;
  }))].sort();
}

function releaseTarget(args: string[], env: NodeJS.ProcessEnv): ReleaseTarget {
  let repository = env.GITHUB_REPOSITORY ?? '';
  let sha = env.MIOON_RELEASE_SHA ?? '';
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index], value = args[index + 1];
    if (!value || value.startsWith('--')) throw new Error('Missing release evidence argument value');
    if (flag === '--repo') repository = value;
    else if (flag === '--sha') sha = value;
    else throw new Error('Unexpected release evidence argument; see --help');
  }
  const server = new URL(env.GITHUB_SERVER_URL ?? 'https://github.com');
  if (server.protocol !== 'https:' || server.username || server.password ||
      !/^[\w.-]+\/[\w.-]+$/u.test(repository) || repository.split('/').some(part => part === '..' || part === '.') ||
      !shaPattern.test(sha)) throw new Error('Invalid release evidence repository or source SHA; see --help');
  return {repository, sha, server: server.origin};
}

function githubNightlySources(target: ReleaseTarget): NightlySources {
  const host = new URL(target.server).hostname;
  const ghApi = async (endpoint: string, extra: string[] = [], maxBuffer = 16 * 1024 * 1024) => {
    const {stdout} = await execute('gh', ['api', '--hostname', host, ...extra, `repos/${target.repository}/${endpoint}`],
      {maxBuffer, timeout: 60_000});
    return stdout;
  };
  const json = async (endpoint: string, extra?: string[]): Promise<unknown> => {
    try {return JSON.parse(await ghApi(endpoint, extra));}
    catch {throw new Error('Could not read macOS nightly Actions metadata');}
  };
  return {
    listRuns: () => json(`actions/workflows/${workflow}/runs?branch=main&per_page=100`, ['--paginate', '--slurp']),
    listJobs: run => json(`actions/runs/${run.id}/attempts/${run.attempt}/jobs?per_page=100`),
    async isAncestor(sha) {
      try {
        await execute('git', ['merge-base', '--is-ancestor', sha, target.sha], {timeout: 10_000});
        return true;
      } catch (error) {
        if (record(error)?.code === 1) return false;
        // With full release history, a commit absent locally cannot be an ancestor.
        if (record(error)?.code === 128 && typeof record(error)?.stderr === 'string' &&
            /^fatal: Not a valid commit name [a-f0-9]{40}/mu.test(String(record(error)?.stderr))) return false;
        throw new Error('Unable to verify nightly source ancestry; use a checkout with full history');
      }
    },
    async verifyCheckout(run, jobId, stepStart, stepEnd) {
      const {stdout} = await execute('git', ['show', `${run.sha}:.github/workflows/${workflow}`], {timeout: 10_000});
      const checkout = stdout.split(/^      - name: /mu).find(step => step.startsWith(`${checkoutStep}\n`));
      if (checkout && /^          ref: \$\{\{ github\.sha \}\}$/mu.test(checkout)) return true;
      const log = await ghApi(`actions/jobs/${jobId}/logs`, ['--allow-escape-sequences'], 64 * 1024 * 1024);
      return checkedOutNightlySha(log, stepStart, stepEnd) === run.sha;
    },
    async failedFiles(run) {
      const directory = await mkdtemp(path.join(tmpdir(), 'mioon-nightly-evidence-'));
      const name = `macos-nightly-evidence-${run.id}`;
      const download = (artifact: string) => execute('gh', ['run', 'download', String(run.id), '--repo',
        `${host}/${target.repository}`, '--name', artifact, '--dir', directory], {timeout: 60_000});
      try {
        try {await download(`${name}-${run.attempt}`);} catch {if (run.attempt === 1) await download(name); else return [];}
        const file = path.join(directory, 'macos-nightly', 'failures.json');
        if ((await stat(file)).size > 1024 * 1024) throw new Error('Nightly failure report exceeds its size limit');
        return readNightlyFailedFiles(JSON.parse(await readFile(file, 'utf8')));
      } finally {
        await rm(directory, {recursive: true, force: true});
      }
    },
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log(`Usage: node .github/scripts/release-nightly-evidence.ts --repo owner/repo --sha <40-character commit SHA>

Run this from a full git checkout before tagging. Sign in with gh auth login
or provide GH_TOKEN with Actions read access. In CI, GITHUB_REPOSITORY and
MIOON_RELEASE_SHA supply the repository and release commit.

The latest completed main macOS nightly must pass on the release commit or
an ancestor. An ancestor's evidence expires 72 hours after completion.
A newer relevant nightly still running blocks the check until completion.`);
    return;
  }
  const target = releaseTarget(args, process.env);
  const message = await decideNightlyEvidence(target, githubNightlySources(target));
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${message.message}\n`);
  console.log(message.message);
  if (!message.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error instanceof Error && !('cmd' in error) ? error.message : 'Could not collect macOS nightly release evidence');
    process.exitCode = 1;
  });
}
