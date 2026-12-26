import { fail, json, readJson } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { staffDo, withStaff } from '@/lib/server/staff';
import { int } from '@/lib/validate';

/** What waits, and what failed for good: whose and what kind, never which prospect or the error text. */
export function GET(req: Request) {
  return withStaff(req, 'work.read', async () => json(await systemDb.rpc('staff_jobs')));
}

/** Starts one failed piece of work again. The next run of the minute job picks it up. */
export function POST(req: Request) {
  return withStaff(req, 'jobs.retry', async (s) => {
    const body = await readJson(req);
    const id = int(body.id, 1, Number.MAX_SAFE_INTEGER);
    if (!id) return fail('Choose the work to try again.');
    await staffDo(req, s, 'staff_retry_job', { p_job: id }, body.reason);
    return json({ ok: true });
  });
}
