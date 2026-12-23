import { bearerOk, fail, json } from '@/lib/server/api';
import { runDueJobs } from '@/lib/server/jobs';

export const maxDuration = 60;

/** Every minute (vercel.json): runs queued website checks and CRM sends. */
export async function GET(req: Request) {
  if (!bearerOk(req, 'CRON_SECRET')) return fail('Not allowed.', 401);
  return json({ done: await runDueJobs() });
}
