import {execFileSync} from 'node:child_process';
import {registerHooks} from 'node:module';

const baseline = process.env.MIOON_COLD_CONTROL === 'baseline'
  ? execFileSync('git', ['show', 'b62be31297cb1adc6035bdf0b43bf1bc9a249261:tests/project-format5-performance.test.ts'], {encoding: 'utf8'})
  : null;
const control = process.env.MIOON_COLD_CONTROL;
const controlFile = new URL(import.meta.url).pathname;
function checkedReplace(source, from, to) {
  if (!source.includes(from)) throw new Error('The measurement anchor has changed');
  return source.replace(from, to);
}
registerHooks({load(url, context, nextLoad) {
  const result = nextLoad(url, context);
  if (url.endsWith('/tests/project-format5-performance.test.ts')) {
    if (baseline) return {...result, source: baseline};
    if (control === 'single' || control === 'all') {
      return {...result, source: checkedReplace(Buffer.from(result.source).toString('utf8'),
        '[runner, fixture]', `['--import', ${JSON.stringify(controlFile)}, runner, fixture]`)};
    }
  }
  if (url.endsWith('/tests/helpers/format5-performance-open.ts') && (control === 'single' || control === 'all')) {
    return {...result, source: checkedReplace(Buffer.from(result.source).toString('utf8'),
      '  const store = openProjectStore(options);', `
  if (${JSON.stringify(control)} === 'all' || path.basename(root) === '0') {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 450);
  }
  const store = openProjectStore(options);`)};
  }
  return result;
}});
