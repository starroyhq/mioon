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
  if (!root) throw new Error('The persisted fixture root is required');
  const options = format5PerformanceOpenOptions(root);
  const started = performance.now();
  const store = openProjectStore(options);
  const elapsed = performance.now() - started;
  store.close();
  process.stdout.write(JSON.stringify(elapsed));
}
