import {lstatSync} from 'node:fs';
import {createFcpExportServices} from '../../packages/business/src/fcp-export.ts';
import {openProjectStore} from '../../packages/business/src/project-file/store.ts';
import {openAppLibrary} from '../../packages/business/src/app-db/index.ts';
import {createProjectServiceApplication} from '../../packages/business/src/project-service-application.ts';
import type {FcpExportStartInput} from '../../packages/contracts/src/fcp-export.ts';

const args = JSON.parse(process.argv[2] ?? 'null') as {projectFile: string; locations: ReturnType<Parameters<typeof openProjectStore>[0]['locate']>;
  dataDir: string; destination: string; input: FcpExportStartInput; point: string; occurrence?: number};
if (args.input.destination.kind !== 'chosen') throw new Error('Expected a selected test destination');
const store = openProjectStore({projectFile: args.projectFile, locate: () => args.locations});
const library = openAppLibrary({dataDir: args.dataDir});
let matchingBoundaries = 0;
const service = createFcpExportServices(store, {...createProjectServiceApplication(library), onOutputBoundary(point) {
  if (point === args.point && ++matchingBoundaries === (args.occurrence ?? 1)) process.kill(process.pid, 'SIGKILL');
}});
const info = lstatSync(args.destination, {bigint: true});
service.chooseDestination({projectId: args.input.projectId, token: args.input.destination.token, directory: args.destination,
  device: String(info.dev), inode: String(info.ino)});
service.start(args.input);
