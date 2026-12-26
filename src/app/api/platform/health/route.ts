import { bearerProblem, json } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';

/** MTK staff only: queue, errors, AI spending, switches and totals per company. Never shows a company's prospects. */
export async function GET(req: Request) {
  const denied = await bearerProblem(req, 'PLATFORM_ADMIN_SECRET');
  if (denied) return denied;
  return json({ ...(await systemDb.rpc<Record<string, unknown>>('platform_health')), aiMonthCapUsd: Number(process.env.AI_MONTHLY_CAP_USD || 25) });
}
