import { currencyFor, PLAN_IDS, PLANS, type Currency } from '@/lib/plans';
import { fail, json, readJson } from '@/lib/server/api';
import { systemDb, tenantDb } from '@/lib/server/db';
import { staffDo, withStaff } from '@/lib/server/staff';
import type { Tenant } from '@/lib/types';
import { oneOf, text, uuid } from '@/lib/validate';

/** Every company with its plan, limits and this month's totals. Never its prospects. */
export function GET(req: Request) {
  return withStaff(req, 'companies.read', async () => json({ companies: await systemDb.rpc('staff_companies') }));
}

/** Sets plan and status; `was` is what the screen showed. Stopping and restarting a company needs a different permission from changing its plan; the database decides which it is. */
export function PATCH(req: Request) {
  return withStaff(req, 'companies.suspend', async (s) => {
    const body = await readJson(req);
    const id = uuid(body.id);
    const plan = oneOf(body.plan, PLAN_IDS);
    const status = oneOf(body.status, ['pilot', 'active', 'suspended', 'cancelled'] as const);
    const was = (body.was ?? {}) as Record<string, unknown>;
    const [wasPlan, wasStatus] = [text(was.plan, 20), text(was.status, 20)];
    if (!id || !plan || !status || !wasPlan || !wasStatus) return fail('Send id, plan, status and what they were.');
    if ((status === 'pilot' || status === 'active') && (plan === 'pilot') !== (status === 'pilot')) return fail('The pilot plan goes with the status Pilot, and paid plans with Active.');
    const tenant = await systemDb.one<Tenant>('tenants', { id: `eq.${id}`, select: 'country' });
    if (!tenant) return fail('Company not found.', 404);
    // A company that has been billed keeps its currency, so one month never mixes two.
    const last = await tenantDb(id).one<{ currency: Currency }>('subscription_periods', { select: 'currency', order: 'started_on.desc' });
    const currency = last?.currency ?? currencyFor(tenant.country);
    const active_since = await staffDo<string | null>(req, s, 'staff_set_plan', { p_tenant: id, p_plan: plan, p_status: status, p_was_plan: wasPlan, p_was_status: wasStatus, p_currency: currency, p_price: PLANS[plan].price[currency] }, body.reason);
    return json({ ok: true, active_since });
  });
}
