/** Batches of work and what state they are in. Pure and client-safe. */
export type Run = {
  id: string;
  kind: 'check' | 'search';
  label: string;
  params: SearchParams | null;
  state: 'queued' | 'succeeded' | 'failed';
  found: number;
  added: number;
  duplicates: number;
  message: string | null;
  created_at: string;
  cancelled_at: string | null;
  ended_at: string | null;
  by_name: string | null;
  total: number;
  done: number;
  unclear: number;
  failed: number;
  waiting: number;
  cancelled: number;
};
export type SearchParams = { country: string; city: string; trade: string; keyword: string | null; limit: number };
export type SavedSearch = { id: string; label: string; params: SearchParams; every_days: 7 | 30; paused: boolean; next_run_at: string };
export type RunState = 'queued' | 'running' | 'succeeded' | 'partial' | 'failed' | 'cancelled';
export const RUN_LABELS: Record<RunState, string> = { queued: 'Waiting', running: 'Running', succeeded: 'Finished', partial: 'Partly finished', failed: 'Failed', cancelled: 'Cancelled' };

/** Partly finished: something worked and something did not. A search that found nothing still succeeded. */
export function runState(r: Pick<Run, 'kind' | 'state' | 'cancelled_at' | 'total' | 'done' | 'failed' | 'waiting'>): RunState {
  if (r.cancelled_at) return 'cancelled';
  if (r.kind === 'search') return r.state;
  if (r.waiting) return r.done || r.failed ? 'running' : 'queued';
  if (r.failed) return r.done ? 'partial' : 'failed';
  // Merged or deleted prospects take their checks with them, so an empty run is finished, not failed.
  return 'succeeded';
}
export const isOpen = (s: RunState) => s === 'queued' || s === 'running';
