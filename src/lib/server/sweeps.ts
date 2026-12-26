import { buildInvoice, isOverdue, planWorks, previousMonth, type Currency, type PlanPeriod } from '@/lib/plans';
import type { SavedSearch } from '@/lib/runs';
import type { Tenant } from '@/lib/types';
import { systemDb, tenantDb } from '@/lib/server/db';
import { audit, logError } from '@/lib/server/ops';
import { idleSince } from '@/lib/server/session';

/** Daily work across companies (cron has no session); writes go through tenantDb. Adapted from MTK Tijarat. */
const DAY = 86_400_000;

/** Pakistani sales tax in basis points; 0 until an accountant says otherwise. */
export const salesTax = () => Number.parseInt(process.env.SALES_TAX_BPS ?? '0', 10) || 0;

/** For companies that pay after the month: last month's invoice for each that had a paid plan in it, whatever its plan is now. Once per company and month. */
export async function monthlyInvoices(now = Date.now()): Promise<number> {
  const period = previousMonth(now);
  let created = 0;
  const byCompany = new Map<string, (PlanPeriod & { currency: Currency })[]>();
  for (const p of await systemDb.selectAll<PlanPeriod & { tenant_id: string; currency: Currency }>('subscription_periods', { started_on: `lt.${period.end}`, or: `(ended_on.is.null,ended_on.gt.${period.start})` })) byCompany.set(p.tenant_id, [...(byCompany.get(p.tenant_id) ?? []), p]);
  for (const [id, periods] of byCompany) {
    try {
      // A company keeps its first currency (see the staff route), so one month never mixes two.
      const { currency } = periods[0];
      const invoice = buildInvoice(periods, period, currency === 'PKR' ? salesTax() : 0);
      if (!invoice) continue;
      const rows = await tenantDb(id).insert(
        'invoices',
        { number: `MP-${period.start.slice(0, 7)}-${id.slice(0, 8).toUpperCase()}`, period_start: period.start, period_end: period.end, currency, ...invoice },
        { onConflict: 'tenant_id,arrears_month', ignoreDuplicates: true },
      );
      if (!rows.length) continue;
      created += 1;
      await audit(id, 'system', 'invoice.created', undefined, { period: period.start, total: invoice.total });
    } catch (error) {
      await logError('invoice', error, id);
    }
  }
  return created;
}

/** For companies that pay before the term: next invoices, ended terms and expired offers. Each in one locked step, so running twice changes nothing. */
export async function subscriptions(): Promise<number> {
  let created = 0;
  for (const { tenant_id: id } of await systemDb.selectAll<{ tenant_id: string }>('subscriptions', { moved: 'eq.true', select: 'tenant_id', order: 'tenant_id.asc' })) {
    try {
      if (!(await tenantDb(id).rpc<boolean>('renew_subscription', { p_tax: salesTax() }))) continue;
      created += 1;
      await audit(id, 'system', 'invoice.created');
    } catch (error) {
      await logError('subscription', error, id);
    }
  }
  return created;
}

/** For companies that pay after the month: an unpaid invoice past its due date makes a company past due; paying everything makes it active again. A suspension is not touched. */
export async function planStatuses(now = Date.now()): Promise<number> {
  const [tenants, open] = await Promise.all([
    systemDb.selectAll<Tenant>('tenants', { plan_status: 'in.(active,past_due)' }),
    systemDb.selectAll<{ tenant_id: string; created_at: string }>('invoices', { status: 'eq.open', kind: 'eq.arrears', select: 'id,tenant_id,created_at' }),
  ]);
  const late = new Set(open.filter((i) => isOverdue(i.created_at, now)).map((i) => i.tenant_id));
  let changed = 0;
  for (const t of tenants) {
    const next = late.has(t.id) ? 'past_due' : 'active';
    if (next === t.plan_status) continue;
    // Only if nobody changed it since it was read, for example a member of staff.
    if (!(await tenantDb(t.id).rpc<boolean>('set_overdue', { p_late: next === 'past_due' }))) continue;
    await audit(t.id, 'system', `plan.${next}`);
    changed += 1;
  }
  return changed;
}

/** Queues every repeating search that is due, half a minute apart: the free map server is shared with the whole world. */
export async function dueSearches(now = Date.now()): Promise<number> {
  const due = await systemDb.selectAll<SavedSearch & { tenant_id: string; created_by: string | null }>('searches', { paused: 'eq.false', next_run_at: `lte.${new Date(now).toISOString()}`, order: 'next_run_at.asc,id.asc' });
  const tenants = new Map((await systemDb.selectAll<Tenant>('tenants')).map((t) => [t.id, t]));
  let queued = 0;
  for (const s of due) {
    const t = tenants.get(s.tenant_id);
    if (!t || !planWorks(t.plan_status)) continue;
    const db = tenantDb(s.tenant_id);
    try {
      // The date moves first, and only once, so two cron calls cannot both queue it.
      const moved = await db.update('searches', { id: `eq.${s.id}`, next_run_at: `eq.${s.next_run_at}` }, { next_run_at: new Date(now + s.every_days * DAY - 3_600_000).toISOString() });
      if (!moved.length) continue;
      const [run] = await db.insert<{ id: string }>('runs', { kind: 'search', label: s.label, params: s.params, search_id: s.id, created_by: s.created_by });
      await db.insert('jobs', { kind: 'search', target_id: run.id, run_at: new Date(now + queued * 30_000).toISOString() });
      queued += 1;
    } catch (error) {
      await logError('repeat search', error, s.tenant_id);
    }
  }
  return queued;
}

/** Deletes prospects from lists whose last day has passed, with everything made from them. */
export async function expiredLists(now = Date.now()): Promise<number> {
  const lists = await systemDb.selectAll<{ id: string; tenant_id: string; source_name: string }>('imports', { rights_until: `lt.${new Date(now).toISOString().slice(0, 10)}`, select: 'id,tenant_id,source_name' });
  let deleted = 0;
  for (const l of lists) {
    const db = tenantDb(l.tenant_id);
    const count = await db.count('prospects', { import_id: `eq.${l.id}` });
    if (!count) continue;
    await db.remove('prospects', { import_id: `eq.${l.id}` });
    await audit(l.tenant_id, 'system', 'list.expired', l.id, { source: l.source_name, deleted: count });
    deleted += count;
  }
  return deleted;
}

export async function retention(now = Date.now()): Promise<void> {
  const before = (days: number) => `lt.${new Date(now - days * DAY).toISOString()}`;
  await systemDb.remove('audit_log', { at: before(730) });
  await systemDb.rpc('staff_log_expire');
  await systemDb.remove('staff_sessions', { expires_at: before(0) });
  await systemDb.remove('error_log', { at: before(90) });
  await systemDb.remove('jobs', { status: 'in.(done,failed)', run_at: before(30) });
  await systemDb.remove('runs', { created_at: before(365) });
  await systemDb.remove('concepts', { expires_at: before(90) });
  await systemDb.remove('invites', { expires_at: before(30) });
  await systemDb.remove('emails', { created_at: before(90) });
  await systemDb.remove('sessions', { expires_at: before(0) });
  await systemDb.remove('sessions', { last_seen_at: `lt.${idleSince(now)}` });
  await systemDb.remove('rate_limits', { reset_at: before(1) });
}
