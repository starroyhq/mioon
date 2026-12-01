import {once} from 'node:events';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {openProjectStore} from '../../packages/business/src/project-file/store.ts';

export function format5PerformanceOpenOptions(root: string) {
  return {
    projectFile: path.join(root, 'project.mioon'),
    locate: () => ({localDir: path.join(root, 'records'), cacheDir: path.join(root, 'cache'), tempDir: path.join(root, 'temp')}),
  };
}

if (import.meta.main) {
  const root = process.argv[2];
  if (!root || !process.send) throw new Error('The persisted fixture and a parent process are required');
  const options = format5PerformanceOpenOptions(root);
  const go = once(process, 'message');
  process.send('ready');
  if ((await go)[0] !== 'open') throw new Error('Unexpected first-open command');
  const started = performance.now();
  const store = openProjectStore(options);
  const elapsed = performance.now() - started;
  store.close();
  process.send(elapsed, () => process.disconnect!());
}
