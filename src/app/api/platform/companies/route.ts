import { PLAN_IDS } from '@/lib/plans';
import { bearerOk, fail, json, readJson } from '@/lib/server/api';
import { systemDb, tenantDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import { passwordResetLink } from '@/lib/server/reset';
import type { Tenant } from '@/lib/types';
import { oneOf, uuid } from '@/lib/validate';

/** MTK staff only, with PLATFORM_ADMIN_SECRET. See docs/OPERATIONS.md. */
const denied = () => fail('Not allowed.', 401);

export async function GET(req: Request) {
  if (!bearerOk(req, 'PLATFORM_ADMIN_SECRET')) return denied();
  const [companies, invoices] = await Promise.all([
    systemDb.selectAll<Tenant>('tenants', { select: 'id,name,country,plan,plan_status,active_since,created_at' }),
    systemDb.selectAll('invoices', { status: 'eq.open', select: 'id,tenant_id,number,currency,total,created_at' }),
  ]);
  return json({ companies, openInvoices: invoices });
}

/** Sets a company's plan and status. Billing starts the day a paid plan first becomes active. */
export async function PATCH(req: Request) {
  if (!bearerOk(req, 'PLATFORM_ADMIN_SECRET')) return denied();
  const body = await readJson(req);
  const id = uuid(body.tenantId);
  const plan = oneOf(body.plan, PLAN_IDS);
  const status = oneOf(body.status, ['pilot', 'active', 'past_due', 'cancelled'] as const);
  if (!id || !plan || !status) return fail('Send tenantId, plan and status.');
  if ((plan === 'pilot') !== (status === 'pilot') && status !== 'cancelled') return fail('Use status "pilot" with the pilot plan only.');
  const tenant = await systemDb.one<Tenant>('tenants', { id: `eq.${id}` });
  if (!tenant) return fail('Company not found.', 404);
  const active_since = plan === 'pilot' ? null : status === 'active' && (!tenant.active_since || tenant.plan_status === 'cancelled') ? new Date().toISOString().slice(0, 10) : tenant.active_since;
  await systemDb.update('tenants', { id: `eq.${id}` }, { plan, plan_status: status, active_since });
  await audit(id, 'system', 'plan.changed', undefined, { plan, status });
  return json({ ok: true, active_since });
}

/** A new password link for a company's owner. `clearTwoStep: true` also removes a lost authenticator. Check who is asking first. */
export async function POST(req: Request) {
  if (!bearerOk(req, 'PLATFORM_ADMIN_SECRET')) return denied();
  const body = await readJson(req);
  const id = uuid(body.tenantId);
  if (!id) return fail('Send tenantId.');
  const db = tenantDb(id);
  const owner = await db.one<{ id: string; email: string; role: string }>('members', { role: 'eq.owner', select: 'id,email,role' });
  if (!owner) return fail('Company not found.', 404);
  if (body.clearTwoStep === true) await db.update('members', { id: `eq.${owner.id}` }, { totp_secret_enc: null });
  const link = await passwordResetLink(id, owner, null, new URL(req.url).origin);
  await audit(id, 'system', 'member.password_link_created', owner.id, { clearedTwoStep: body.clearTwoStep === true });
  return json({ link });
}
