import path from 'node:path';
import {openServerTestStore} from '../../packages/business/src/project-file/test-store.ts';
import {createServices} from '../../packages/business/src/services.ts';
import {startWorker} from '../../packages/business/src/jobs.ts';
import {setProjectOutputPublicationTestHooks} from '../../packages/business/src/project-output-publication.ts';

const {root, projectFile} = JSON.parse(process.argv[2] ?? 'null') as {root: string; projectFile: string};
const store = openServerTestStore({projectFile, locate: () => ({
  localDir: path.join(root, 'local'), cacheDir: path.join(root, 'cache'), tempDir: path.join(root, 'tmp'),
})}, path.join(root, 'app'));
const providers = new Map();
const services = createServices(store, providers);
setProjectOutputPublicationTestHooks(store, {fault(point) {
  if (point === 'after_install') process.kill(process.pid, 'SIGKILL');
}});
const worker = startWorker(store, services, providers);
try {await worker.tick();}
finally {await worker.stop(); await services.drain(); store.close();}
throw Error('The export did not reach its visible install boundary');
