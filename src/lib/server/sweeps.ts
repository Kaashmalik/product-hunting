import { buildInvoice, currencyFor, isOverdue, previousMonth } from '@/lib/plans';
import type { Tenant } from '@/lib/types';
import { systemDb, tenantDb } from '@/lib/server/db';
import { audit, logError } from '@/lib/server/ops';

/** Daily work across companies (cron has no session); writes go through tenantDb. Adapted from MTK Tijarat. */
const DAY = 86_400_000;

/** Last month's invoice for each company on a paid plan, once per company and month. */
export async function monthlyInvoices(now = Date.now()): Promise<number> {
  const period = previousMonth(now);
  const taxBps = Number.parseInt(process.env.SALES_TAX_BPS ?? '0', 10) || 0;
  let created = 0;
  for (const t of await systemDb.selectAll<Tenant>('tenants', { active_since: 'not.is.null', plan_status: 'in.(active,past_due)' })) {
    try {
      const currency = currencyFor(t.country);
      const invoice = buildInvoice(t.plan, currency, t.active_since!, period, currency === 'PKR' ? taxBps : 0);
      if (!invoice) continue;
      const rows = await tenantDb(t.id).insert(
        'invoices',
        { number: `MP-${period.start.slice(0, 7)}-${t.id.slice(0, 8).toUpperCase()}`, period_start: period.start, period_end: period.end, currency, ...invoice },
        { onConflict: 'tenant_id,period_start', ignoreDuplicates: true },
      );
      if (!rows.length) continue;
      created += 1;
      await audit(t.id, 'system', 'invoice.created', undefined, { period: period.start, total: invoice.total });
    } catch (error) {
      await logError('invoice', error, t.id);
    }
  }
  return created;
}

/** An unpaid invoice past its due date makes a company past due; paying everything makes it active again. */
export async function planStatuses(now = Date.now()): Promise<number> {
  const [tenants, open] = await Promise.all([
    systemDb.selectAll<Tenant>('tenants', { plan_status: 'in.(active,past_due)' }),
    systemDb.selectAll<{ tenant_id: string; created_at: string }>('invoices', { status: 'eq.open', select: 'id,tenant_id,created_at' }),
  ]);
  const late = new Set(open.filter((i) => isOverdue(i.created_at, now)).map((i) => i.tenant_id));
  let changed = 0;
  for (const t of tenants) {
    const next = late.has(t.id) ? 'past_due' : 'active';
    if (next === t.plan_status) continue;
    await systemDb.update('tenants', { id: `eq.${t.id}` }, { plan_status: next });
    await audit(t.id, 'system', `plan.${next}`);
    changed += 1;
  }
  return changed;
}

export async function retention(now = Date.now()): Promise<void> {
  const before = (days: number) => `lt.${new Date(now - days * DAY).toISOString()}`;
  await systemDb.remove('audit_log', { at: before(730) });
  await systemDb.remove('error_log', { at: before(90) });
  await systemDb.remove('jobs', { status: 'in.(done,failed)', run_at: before(30) });
  await systemDb.remove('concepts', { expires_at: before(90) });
  await systemDb.remove('invites', { expires_at: before(30) });
  await systemDb.remove('sessions', { expires_at: before(0) });
  await systemDb.remove('rate_limits', { reset_at: before(1) });
}
