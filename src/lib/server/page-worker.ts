// The thread started by page-reader.ts. Imports end in .ts so that plain Node can run it in tests.
import { parentPort } from 'node:worker_threads';
import { analysePage, otherPages } from '../audit.ts';
import type { PageTask } from './page-reader.ts';

parentPort!.on('message', (task: PageTask) => parentPort!.postMessage(task.kind === 'findings' ? analysePage(task.input) : otherPages(task.html, task.home)));
