import { json } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { withStaff } from '@/lib/server/staff';

/** Companies, queue, errors, AI spending and switches, in totals. */
export function GET(req: Request) {
  return withStaff(req, 'companies.read', async () => json({ ...(await systemDb.rpc<Record<string, unknown>>('staff_overview')), aiMonthCapUsd: Number(process.env.AI_MONTHLY_CAP_USD || 25) }));
}
