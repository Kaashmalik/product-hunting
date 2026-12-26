import { fail, guarded, json, originOk, readJson } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { clientIp, rateLimited } from '@/lib/server/ops';
import { hashPassword, passwordProblem } from '@/lib/server/passwords';
import { hashToken } from '@/lib/server/session';
import { mailStaff, staffEvent } from '@/lib/server/staff';
import { text } from '@/lib/validate';

/** Uses a one-time link to set the first or a new password. It signs nobody in and leaves the second step as it is. */
export const POST = guarded(async (req) => {
  if (!originOk(req)) return fail('Reload the page and try again.', 403);
  if (await rateLimited(`staff-join:${clientIp(req)}`, 15 * 60_000, 10)) return fail('Too many attempts. Wait 15 minutes.', 429);
  const body = await readJson(req);
  const token = text(body.token, 100, 20);
  const password = typeof body.password === 'string' ? body.password : '';
  const problem = passwordProblem(password);
  if (problem) return fail(problem);
  const [staff] = token
    ? await systemDb.update<{ id: string; email: string }>('staff', { link_hash: `eq.${hashToken(token)}`, link_expires_at: `gt.${new Date().toISOString()}`, active: 'eq.true' }, { link_hash: null, link_expires_at: null, password_hash: await hashPassword(password) })
    : [];
  if (!staff) return fail('This link has expired or was already used. Ask a platform owner for a new one.', 410);
  await systemDb.remove('staff_sessions', { staff_id: `eq.${staff.id}` });
  await staffEvent(req, staff.id, 'password.changed', { by_link: true });
  mailStaff(staff.email, { kind: 'staff_changed', what: 'A new password was set with a link.' });
  return json({ ok: true, next: '/staff/login?changed=1' });
});
