import { bearerOk, fail, json } from '@/lib/server/api';
import { logError } from '@/lib/server/ops';
import { monthlyInvoices, planStatuses, retention } from '@/lib/server/sweeps';

export const maxDuration = 60;

/** Once a day (vercel.json): invoices, overdue plans and clearing old records. One failing step does not stop the others. */
export async function GET(req: Request) {
  if (!bearerOk(req, 'CRON_SECRET')) return fail('Not allowed.', 401);
  const failed: string[] = [];
  const step = async <T>(name: string, run: () => Promise<T>) =>
    run().catch(async (error) => {
      failed.push(name);
      await logError(`daily ${name}`, error);
      return null;
    });
  const invoices = await step('invoices', () => monthlyInvoices());
  const changed = await step('plan statuses', () => planStatuses());
  await step('retention', () => retention());
  return json({ invoices, changed, failed }, failed.length ? 500 : 200);
}
