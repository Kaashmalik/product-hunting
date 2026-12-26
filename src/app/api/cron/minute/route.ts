import { cronProblem, json } from '@/lib/server/api';
import { runDueJobs } from '@/lib/server/jobs';
import { sendNotices } from '@/lib/server/mtk-crm';
import { logError } from '@/lib/server/ops';
import { linkTo } from '@/lib/server/site';

export const maxDuration = 60;

/** Every minute (vercel.json): runs queued website checks and CRM sends, and tells the CRM who asked not to be contacted. */
export async function GET(req: Request) {
  const denied = await cronProblem(req);
  if (denied) return denied;
  const [done, notices] = await Promise.all([
    runDueJobs(),
    sendNotices(linkTo).catch(async (error) => {
      await logError('crm notices', error);
      return { sent: 0 };
    }),
  ]);
  return json({ done, notices: notices.sent });
}
