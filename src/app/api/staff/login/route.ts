import { fail, guarded, json, originOk, readJson } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { clientIp, rateLimited } from '@/lib/server/ops';
import { verifyAgainstDummy, verifyPassword } from '@/lib/server/passwords';
import { staffEvent, staffEventOnce, startStaffSession, type StaffRow } from '@/lib/server/staff';
import { email as cleanEmail } from '@/lib/validate';

/** First step for MTK staff. The password alone opens nothing: `next` is the code, or setting up the second step. */
export const POST = guarded(async (req) => {
  if (!originOk(req)) return fail('Reload the page and try again.', 403);
  const body = await readJson(req);
  const email = cleanEmail(body.email);
  const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
  if (!email || !password) return fail('Enter your email and password.');
  const ip = clientIp(req);
  // Per person on one network, per network, then per person from anywhere.
  const over = (await rateLimited(`staff-login:${ip}:${email}`, 15 * 60_000, 5)) || (await rateLimited(`staff-login-ip:${ip}`, 15 * 60_000, 30)) || (await rateLimited(`staff-login:${email}`, 60 * 60_000, 40));
  const staff = await systemDb.one<StaffRow>('staff', { email: `eq.${email}`, active: 'eq.true', select: 'id,email,name,role,active,password_hash,totp_secret_enc' });
  if (over) {
    await staffEventOnce(req, staff?.id ?? null, 'signin.blocked');
    return fail('Too many attempts. Wait 15 minutes, or ask a platform owner for a new link.', 429);
  }
  const right = staff?.password_hash ? await verifyPassword(password, staff.password_hash) : await verifyAgainstDummy(password);
  if (!staff || !right) {
    await staffEvent(req, staff?.id ?? null, 'signin.failed', { step: 'password' });
    return fail('That email and password do not match a staff account.', 401);
  }
  await startStaffSession(staff);
  return json({ ok: true, next: staff.totp_secret_enc ? 'code' : 'setup' });
});
