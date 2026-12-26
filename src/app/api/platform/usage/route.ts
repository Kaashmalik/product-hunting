import { json } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { withStaff } from '@/lib/server/staff';

/** This month's use of AI, the map service, email and CRM sends, in all and per company. */
export function GET(req: Request) {
  return withStaff(req, 'usage.read', async () => {
    const [usage, companies] = await Promise.all([systemDb.rpc<Record<string, unknown>>('staff_usage'), systemDb.rpc('staff_companies')]);
    return json({ ...usage, companies, aiMonthCapUsd: Number(process.env.AI_MONTHLY_CAP_USD || 25) });
  });
}
