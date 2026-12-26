import { fail, guarded, json, originOk, readJson } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { hashPassword, passwordProblem, verifyPassword } from '@/lib/server/passwords';
import { newRecoveryCodes, STAFF_CODES } from '@/lib/server/recovery';
import { encryptText } from '@/lib/server/secretbox';
import { claimStaffCode, mailStaff, readStaff, staffEvent, staffSessionRow, tooManyCodes } from '@/lib/server/staff';
import { generateTotpSecret, otpauthUrl, totpStep } from '@/lib/server/totp';
import { uuid } from '@/lib/validate';

const ENDED = () => fail('Your session ended. Sign in again.', 401);

/** Where I am signed in, and how many recovery codes are left. Everyone sees only their own. */
export const GET = guarded(async () => {
  const s = await readStaff();
  if (!s) return ENDED();
  const [sessions, codesLeft] = await Promise.all([
    systemDb.select<{ id: string }>('staff_sessions', { staff_id: `eq.${s.id}`, totp_ok: 'eq.true', expires_at: `gt.${new Date().toISOString()}`, last_seen_at: `gt.${new Date(Date.now() - 30 * 60_000).toISOString()}`, select: 'id,device,created_at,last_seen_at', order: 'last_seen_at.desc' }),
    systemDb.count('staff_codes', { staff_id: `eq.${s.id}`, used_at: 'is.null' }),
  ]);
  return json({ sessions: sessions.map((r) => ({ ...r, current: r.id === s.sessionId })), codesLeft });
});

export const DELETE = guarded(async (req) => {
  if (!originOk(req)) return fail('Reload the page and try again.', 403);
  const s = await readStaff();
  if (!s) return ENDED();
  const body = await readJson(req);
  const id = uuid(body.id);
  if (!id && body.others !== true) return fail('Choose a device.');
  await systemDb.remove('staff_sessions', { staff_id: `eq.${s.id}`, id: id ? `eq.${id}` : `neq.${s.sessionId}` });
  await staffEvent(req, s.id, 'session.ended', id ? {} : { all_others: true });
  return json({ ok: true });
});

/** My own password, recovery codes or authenticator app. Each needs the password and a code; a new password or app signs out every other device. */
export const POST = guarded(async (req) => {
  if (!originOk(req)) return fail('Reload the page and try again.', 403);
  const [s, row] = [await readStaff(), await staffSessionRow()];
  if (!s || !row) return ENDED();
  const body = await readJson(req);
  if (body.action === 'start') {
    const secret = generateTotpSecret();
    return json({ secret, url: otpauthUrl(secret, s.email, 'MTK staff') });
  }
  const next = typeof body.next === 'string' ? body.next : '';
  const secret = typeof body.secret === 'string' && /^[A-Z2-7]{32}$/.test(body.secret) ? body.secret : null;
  const step = secret && typeof body.newCode === 'string' ? totpStep(secret, body.newCode) : null;
  if (body.action === 'password') {
    const problem = passwordProblem(next);
    if (problem) return fail(problem);
  } else if (body.action === 'app') {
    if (step === null) return fail('The code from the new app does not match. Enter its newest code.');
  } else if (body.action !== 'codes') return fail('Unknown action.');
  if (await tooManyCodes(req, s.id)) return fail('Too many attempts. Wait 15 minutes.', 429);
  const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
  if (!row.staff.password_hash || !(await verifyPassword(password, row.staff.password_hash))) return fail('Your password is wrong.');
  if (!(await claimStaffCode(row.staff, body.code)).ok) return fail('That code is wrong or already used. Wait for the next code in your app.');

  if (body.action === 'codes') {
    await staffEvent(req, s.id, 'two_step.new_codes');
    return json({ ok: true, codes: await newRecoveryCodes(systemDb, s.id, STAFF_CODES) });
  }
  await systemDb.update('staff', { id: `eq.${s.id}` }, body.action === 'password' ? { password_hash: await hashPassword(next), link_hash: null } : { totp_secret_enc: encryptText(secret!), totp_last_step: step });
  await systemDb.remove('staff_sessions', { staff_id: `eq.${s.id}`, id: `neq.${s.sessionId}` });
  await staffEvent(req, s.id, body.action === 'password' ? 'password.changed' : 'two_step.new_app');
  mailStaff(s.email, { kind: 'staff_changed', what: body.action === 'password' ? 'Your password was changed.' : 'A new authenticator app was set up.' });
  return json({ ok: true });
});
