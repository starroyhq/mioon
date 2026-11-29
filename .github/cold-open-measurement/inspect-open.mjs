import {execFileSync} from 'node:child_process';
import {registerHooks} from 'node:module';

const mode = process.env.COLD_OPEN_INJECTION;
const baseline = process.env.COLD_OPEN_VARIANT === 'baseline'
  ? execFileSync('git', ['show', '6ddd64557e4012f3d93c8430bd222de236a79cd7:tests/project-format5-performance.test.ts'], {encoding: 'utf8'})
  : undefined;
registerHooks({load(url, context, nextLoad) {
  const result = nextLoad(url, context);
  if (!url.endsWith('/tests/project-format5-performance.test.ts')) return result;
  const input = baseline ?? Buffer.from(result.source).toString('utf8');
  const call = 'store = openProjectStore(options);';
  const start = '  try {\n    const timeline = fixture(total);';
  const diagnostic = 'coldOpenMs: round(coldOpenMs),';
  for (const marker of [call, start, diagnostic]) {
    if (!input.includes(marker)) throw new Error('missing cold-open measurement anchor: ' + marker);
  }
  const source = input.replace(call, 'store = measureOpen();')
    .replace(start, `  try {
    const observations = [];
    const measureOpen = () => {
      const cpuStart = process.cpuUsage();
      const resourcesBefore = process.resourceUsage();
      const wallStart = performance.now();
      if (${JSON.stringify(mode)} === 'sustained' || (${JSON.stringify(mode)} === 'single' && observations.length === 0)) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 450);
      }
      const opened = openProjectStore(options);
      const wallMs = performance.now() - wallStart;
      const cpu = process.cpuUsage(cpuStart);
      const resourcesAfter = process.resourceUsage();
      observations.push({wallMs, cpuMs: (cpu.user + cpu.system)/1000,
        involuntary: resourcesAfter.involuntaryContextSwitches - resourcesBefore.involuntaryContextSwitches,
        voluntary: resourcesAfter.voluntaryContextSwitches - resourcesBefore.voluntaryContextSwitches,
        fsRead: resourcesAfter.fsRead - resourcesBefore.fsRead,
        fsWrite: resourcesAfter.fsWrite - resourcesBefore.fsWrite,
        majorPageFault: resourcesAfter.majorPageFault - resourcesBefore.majorPageFault});
      return opened;
    };
    const timeline = fixture(total);`)
    .replace(diagnostic, diagnostic + ' observations,');
  return {...result, source};
}});
