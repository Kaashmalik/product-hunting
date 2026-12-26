import { cronProblem, json } from '@/lib/server/api';
import { logError } from '@/lib/server/ops';
import { dueSearches, expiredLists, monthlyInvoices, planStatuses, retention, subscriptions } from '@/lib/server/sweeps';

export const maxDuration = 60;

/** Once a day (vercel.json): invoices, subscriptions, overdue plans, repeating searches and clearing old records. One failing step does not stop the others. */
export async function GET(req: Request) {
  const denied = await cronProblem(req);
  if (denied) return denied;
  const failed: string[] = [];
  const step = async <T>(name: string, run: () => Promise<T>) =>
    run().catch(async (error) => {
      failed.push(name);
      await logError(`daily ${name}`, error);
      return null;
    });
  const invoices = await step('invoices', () => monthlyInvoices());
  const changed = await step('plan statuses', () => planStatuses());
  const renewals = await step('subscriptions', () => subscriptions());
  const expired = await step('expired lists', () => expiredLists());
  const searches = await step('repeat searches', () => dueSearches());
  await step('retention', () => retention());
  return json({ invoices, renewals, changed, searches, expired, failed }, failed.length ? 500 : 200);
}
