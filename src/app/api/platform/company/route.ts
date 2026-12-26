import { FEATURES, staffCan } from '@/lib/staff';
import { fail, json, readJson } from '@/lib/server/api';
import { systemDb, tenantDb } from '@/lib/server/db';
import { emailReady, queueEmail } from '@/lib/server/mail';
import { dropRecoveryCodes } from '@/lib/server/recovery';
import { passwordResetLink } from '@/lib/server/reset';
import { staffDo, withStaff } from '@/lib/server/staff';
import { bool, int, oneOf, uuid } from '@/lib/validate';

/** One company: totals, plans it had, invoices, payments, and what staff did. */
export function GET(req: Request) {
  return withStaff(req, 'companies.read', async (s) => {
    const id = uuid(new URL(req.url).searchParams.get('id'));
    const [company] = id ? await systemDb.rpc<unknown[]>('staff_companies', { p_id: id }) : [];
    if (!id || !company) return fail('Company not found.', 404);
    const db = tenantDb(id);
    const [periods, invoices, terms, payments, credits, log] = await Promise.all([
      db.select('subscription_periods', { select: 'id,plan,currency,price,started_on,ended_on', order: 'started_on.desc', limit: 50 }),
      db.select('invoices', { select: 'id,number,kind,period_start,period_end,due_on,lines,currency,total,status,reference,paid_at,created_at', order: 'created_at.desc', limit: 50 }),
      db.select('terms', { select: 'id,plan,cycle,currency,price,starts_on,ends_on', order: 'starts_on.desc,created_at.desc', limit: 50 }),
      db.select('payments', { select: 'id,invoice_id,kind,refund_of,amount,currency,method,reference,paid_on', order: 'created_at.desc', limit: 200 }),
      db.selectAll('credits', { select: 'id,currency,amount,note,created_at' }),
      staffCan(s.role, 'log.read') ? systemDb.select('staff_log', { company: `eq.${id}`, order: 'id.desc', limit: 30 }) : null,
    ]);
    return json({ company, periods, invoices, terms, payments, credits, log, emailReady: emailReady() });
  });
}

/** `limits` (audits, drafts, seats; null means as in the plan), or `feature` with `enabled`. */
export function PATCH(req: Request) {
  return withStaff(req, 'limits.manage', async (s) => {
    const body = await readJson(req);
    const id = uuid(body.id);
    if (!id) return fail('Company not found.', 404);
    if (body.limits && typeof body.limits === 'object') {
      const given = body.limits as Record<string, unknown>;
      const limits: Record<string, number | null> = {};
      for (const [key, min, max] of [['audits', 0, 100_000], ['drafts', 0, 100_000], ['seats', 1, 1_000]] as const) {
        limits[key] = given[key] == null ? null : int(given[key], min, max);
        if (given[key] != null && limits[key] === null) return fail(`Enter whole numbers: up to ${max.toLocaleString('en')} for ${key}, or leave it empty to follow the plan.`);
      }
      await staffDo(req, s, 'staff_set_limits', { p_tenant: id, p_limits: limits }, body.reason);
      return json({ ok: true });
    }
    const feature = oneOf(body.feature, FEATURES);
    const enabled = bool(body.enabled);
    if (!feature || enabled === null) return fail('Send limits, or feature and enabled.');
    await staffDo(req, s, 'staff_set_feature', { p_tenant: id, p_name: feature, p_enabled: enabled }, body.reason);
    return json({ ok: true });
  });
}

/**
 * Helps a company's owner back in with a link for a new password. It goes to their own address and
 * is not shown, because whoever has it can open the company. Only without email, or to remove a lost
 * authenticator, is `owners.link` needed; then a person passes the link on.
 */
export function POST(req: Request) {
  return withStaff(req, 'owners.recover', async (s) => {
    const body = await readJson(req);
    const id = uuid(body.id);
    if (!id) return fail('Company not found.', 404);
    const db = tenantDb(id);
    const owner = await db.one<{ id: string; email: string; role: string }>('members', { role: 'eq.owner', select: 'id,email,role', order: 'created_at.asc' });
    if (!owner) return fail('Company not found.', 404);
    const clearedTwoStep = body.clearTwoStep === true;
    const emailed = emailReady();
    if ((clearedTwoStep || !emailed) && !staffCan(s.role, 'owners.link')) return fail(clearedTwoStep ? 'Ask a platform administrator to turn off two-step sign-in.' : 'Email is not set up, so a platform administrator has to pass the link on.', 403);
    await staffDo(req, s, 'staff_act', { p_permission: clearedTwoStep || !emailed ? 'owners.link' : 'owners.recover', p_action: 'member.password_link_created', p_company: id, p_target: owner.id, p_detail: { clearedTwoStep, emailed } }, body.reason);
    if (clearedTwoStep) {
      await db.update('members', { id: `eq.${owner.id}` }, { totp_secret_enc: null });
      await dropRecoveryCodes(db, owner.id);
    }
    const { link, inviteId, tokenHash } = await passwordResetLink(id, owner, null, { emailed });
    if (!emailed) return json({ link });
    await queueEmail(id, owner.email, { kind: 'support_link', clearedTwoStep, link }, tokenHash, { inviteId, memberId: owner.id });
    return json({ emailed: owner.email });
  });
}
