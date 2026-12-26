import { bearerProblem, json } from '@/lib/server/api';
import { runDueJobs } from '@/lib/server/jobs';

export const maxDuration = 60;

/** Every minute (vercel.json): runs queued website checks and CRM sends. */
export async function GET(req: Request) {
  const denied = await bearerProblem(req, 'CRON_SECRET');
  if (denied) return denied;
  return json({ done: await runDueJobs() });
}
