import { currencyFor, PLAN_IDS, PLANS, type Currency } from '@/lib/plans';
import { bearerProblem, fail, json, readJson } from '@/lib/server/api';
import { systemDb, tenantDb } from '@/lib/server/db';
import { notify } from '@/lib/server/mail';
import { auditStaff } from '@/lib/server/ops';
import { dropRecoveryCodes } from '@/lib/server/recovery';
import { passwordResetLink } from '@/lib/server/reset';
import type { Tenant } from '@/lib/types';
import { oneOf, text, uuid } from '@/lib/validate';

/** MTK staff only, with PLATFORM_ADMIN_SECRET. See docs/OPERATIONS.md. */
const NAME_NEEDED = 'Send by: your name. It is kept in the staff log.';

export async function GET(req: Request) {
  const denied = await bearerProblem(req, 'PLATFORM_ADMIN_SECRET');
  if (denied) return denied;
  const [companies, invoices] = await Promise.all([
    systemDb.selectAll<Tenant>('tenants', { select: 'id,name,country,plan,plan_status,active_since,created_at' }),
    systemDb.selectAll('invoices', { status: 'eq.open', select: 'id,tenant_id,number,currency,total,created_at' }),
  ]);
  return json({ companies, openInvoices: invoices });
}

/** Sets a company's plan and status from today. Days already used keep the plan and price they had. */
export async function PATCH(req: Request) {
  const denied = await bearerProblem(req, 'PLATFORM_ADMIN_SECRET');
  if (denied) return denied;
  const body = await readJson(req);
  const id = uuid(body.tenantId);
  const plan = oneOf(body.plan, PLAN_IDS);
  if (body.status === 'past_due') return fail('Past due is set by unpaid invoices. To stop a company, use status "suspended".');
  const status = oneOf(body.status, ['pilot', 'active', 'suspended', 'cancelled'] as const);
  const by = text(body.by, 80, 2);
  const reason = text(body.reason, 300, 3);
  if (!id || !plan || !status) return fail('Send tenantId, plan and status.');
  if ((plan === 'pilot') !== (status === 'pilot') && status !== 'cancelled' && status !== 'suspended') return fail('Use status "pilot" with the pilot plan only.');
  if (!by) return fail(NAME_NEEDED);
  if (status === 'suspended' && !reason) return fail('Send a reason for the suspension. It is kept in the staff log.');
  const tenant = await systemDb.one<Tenant>('tenants', { id: `eq.${id}` });
  if (!tenant) return fail('Company not found.', 404);
  // A company that has been billed keeps its currency, so one month never mixes two.
  const db = tenantDb(id);
  const last = await db.one<{ currency: Currency }>('subscription_periods', { select: 'currency', order: 'started_on.desc' });
  const currency = last?.currency ?? currencyFor(tenant.country);
  const active_since = await db.rpc<string | null>('set_plan', { p_plan: plan, p_status: status, p_currency: currency, p_price: PLANS[plan].price[currency] });
  await auditStaff(req, by, id, 'plan.changed', undefined, { plan, status }, reason);
  return json({ ok: true, active_since });
}

/** A new password link for a company's owner. `clearTwoStep: true` also removes a lost authenticator. Check who is asking first. */
export async function POST(req: Request) {
  const denied = await bearerProblem(req, 'PLATFORM_ADMIN_SECRET');
  if (denied) return denied;
  const body = await readJson(req);
  const id = uuid(body.tenantId);
  const [by, reason] = [text(body.by, 80, 2), text(body.reason, 300, 3)];
  if (!id) return fail('Send tenantId.');
  if (!by) return fail(NAME_NEEDED);
  if (!reason) return fail('Send a reason: who asked, and how you checked. It is kept in the staff log.');
  const db = tenantDb(id);
  const owner = await db.one<{ id: string; email: string; role: string }>('members', { role: 'eq.owner', select: 'id,email,role' });
  if (!owner) return fail('Company not found.', 404);
  const clearedTwoStep = body.clearTwoStep === true;
  if (clearedTwoStep) {
    await db.update('members', { id: `eq.${owner.id}` }, { totp_secret_enc: null });
    await dropRecoveryCodes(db, owner.id);
  }
  const { link, tokenHash } = await passwordResetLink(id, owner, null);
  await auditStaff(req, by, id, 'member.password_link_created', owner.id, { clearedTwoStep }, reason);
  await notify(id, owner, { kind: 'support_link', clearedTwoStep }, tokenHash);
  return json({ link });
}
