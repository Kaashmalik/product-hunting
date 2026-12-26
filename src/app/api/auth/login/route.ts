import { fail, guarded, json, originOk, readJson } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { knownDevice, rememberDevice } from '@/lib/server/device';
import { audit, clientIp, LimitsUnavailable, logError, rateLimited } from '@/lib/server/ops';
import { verifyAgainstDummy, verifyPassword } from '@/lib/server/passwords';
import { createSession, setSessionCookie } from '@/lib/server/session';
import { email as cleanEmail } from '@/lib/validate';

type MemberRow = { id: string; tenant_id: string; password_hash: string | null; totp_secret_enc: string | null; active: boolean };

export const POST = guarded(async (req) => {
  if (!originOk(req)) return fail('Reload the page and try again.', 403);
  const body = await readJson(req);
  const email = cleanEmail(body.email);
  const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
  if (!email || !password) return fail('Enter your email and password.');

  // Per person on one network, then per network across accounts, then per account across networks.
  // A browser that signed in to this account before has its own limit in place of the last one, so
  // strangers guessing cannot lock its user out. A blocked network stops before it can use up the
  // account's allowance.
  const tooMany = () => fail('Too many attempts. Wait an hour, or ask your owner to reset your password.', 429);
  const ip = clientIp(req);
  if ((await rateLimited(`login:${ip}:${email}`, 15 * 60_000, 8)) || (await rateLimited(`login-ip:${ip}`, 15 * 60_000, 60))) return tooMany();

  try {
    const member = await systemDb.one<MemberRow>('members', { email: `eq.${email}`, select: 'id,tenant_id,password_hash,totp_secret_enc,active' });
    const device = member && (await knownDevice(member));
    if (device ? await rateLimited(`login-device:${device}`, 60 * 60_000, 20) : await rateLimited(`login-account:${email}`, 60 * 60_000, 60)) return tooMany();
    const ok = member?.password_hash ? await verifyPassword(password, member.password_hash) : await verifyAgainstDummy(password);
    if (!member || !ok) return fail('Email or password is wrong.', 401);
    if (!member.active) return fail('Your access was turned off. Ask your company’s owner to turn it back on.', 403);

    // Drop half-finished sign-ins so only the newest one can take a TOTP code.
    await systemDb.remove('sessions', { member_id: `eq.${member.id}`, totp_ok: 'eq.false' });
    const { token, expires } = await createSession(member);
    await setSessionCookie(token, expires);
    if (member.totp_secret_enc) return json({ ok: true, next: 'totp' });
    await rememberDevice(member);
    await systemDb.update('members', { id: `eq.${member.id}` }, { last_seen_at: new Date().toISOString() });
    await audit(member.tenant_id, member.id, 'member.signed_in');
    return json({ ok: true, next: '/app/prospects' });
  } catch (error) {
    if (error instanceof LimitsUnavailable) throw error;
    await logError('login', error);
    return fail('We could not sign you in. Try again in a minute.', 500);
  }
});
