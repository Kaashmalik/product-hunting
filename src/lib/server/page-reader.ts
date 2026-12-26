import { Worker } from 'node:worker_threads';
import type { Finding, PageInput } from '@/lib/audit';

/**
 * Reads a stranger's page in its own thread. A time limit in the same thread could only be noticed
 * after slow work ended; a thread can be stopped in the middle, and its memory is limited apart
 * from the app's.
 */
export type PageTask = { kind: 'findings'; input: PageInput } | { kind: 'links'; html: string; home: string };

/** Several times what the largest accepted pages need. */
export const READ_LIMIT_MS = 2_500;
export const WORKER_LIMITS = { maxOldGenerationSizeMb: 192, maxYoungGenerationSizeMb: 32 };

export class PageTooHardError extends Error {
  constructor() {
    super('The page could not be read by an automatic check. Look at it yourself.');
  }
}

/** Sends one task and always ends the thread. Rejects with PageTooHardError when it is stopped or runs out of memory. */
export async function runLimited<T>(worker: Worker, task: unknown, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<T>((resolve, reject) => {
      timer = setTimeout(() => reject(new PageTooHardError()), ms);
      worker.once('message', resolve);
      worker.once('error', (error: NodeJS.ErrnoException) => reject(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? new PageTooHardError() : error));
      worker.once('exit', () => reject(new PageTooHardError()));
      worker.postMessage(task);
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

export function readPage(task: Extract<PageTask, { kind: 'findings' }>): Promise<Finding[]>;
export function readPage(task: Extract<PageTask, { kind: 'links' }>): Promise<string[]>;
export function readPage(task: PageTask): Promise<Finding[] | string[]> {
  return runLimited(new Worker(new URL('./page-worker.ts', import.meta.url), { resourceLimits: WORKER_LIMITS }), task, READ_LIMIT_MS);
}
