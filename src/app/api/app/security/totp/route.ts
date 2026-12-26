import { randomUUID } from 'node:crypto';
import { fail, json, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { notify } from '@/lib/server/mail';
import { audit, rateLimited } from '@/lib/server/ops';
import { verifyPassword } from '@/lib/server/passwords';
import { dropRecoveryCodes, newRecoveryCodes } from '@/lib/server/recovery';
import { decryptText, encryptText } from '@/lib/server/secretbox';
import { generateTotpSecret, otpauthUrl, totpStep } from '@/lib/server/totp';
import { claimTotp } from '@/lib/server/totp-claim';

/**
 * Two-step sign-in for the signed-in member.
 *   start   → a new secret to add to the authenticator app (not saved yet)
 *   enable  → password + secret + a current code; saved encrypted only if both match. Returns recovery codes, once
 *   codes   → password + a current code; new recovery codes, and the old ones stop working
 *   disable → password + a current code
 * Changing it signs the member out everywhere else.
 */
export function POST(req: Request) {
  return withMember(req, 'prospects.read', async (s) => {
    const body = await readJson(req);
    const db = tenantDb(s.tenantId);
    if (body.action === 'start') {
      const secret = generateTotpSecret();
      return json({ secret, url: otpauthUrl(secret, s.email) });
    }
    const code = typeof body.code === 'string' ? body.code : '';
    if (await rateLimited(`totp-change:${s.memberId}`, 15 * 60_000, 6)) return fail('Too many attempts. Wait 15 minutes.', 429);
    const me = await db.one<{ password_hash: string | null; totp_secret_enc: string | null }>('members', {
      id: `eq.${s.memberId}`,
      select: 'password_hash,totp_secret_enc',
    });
    const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
    if (!me?.password_hash || !(await verifyPassword(password, me.password_hash))) return fail('Your password is wrong. Enter the password you sign in with.');
    const signOutOthers = () => db.remove('sessions', { member_id: `eq.${s.memberId}`, id: `neq.${s.sessionId}` });
    if (body.action === 'enable') {
      if (me.totp_secret_enc) return fail('Two-step sign-in is already on. Turn it off first to change the app.');
      const secret = typeof body.secret === 'string' && /^[A-Z2-7]{32}$/.test(body.secret) ? body.secret : null;
      const step = secret ? totpStep(secret, code) : null;
      if (!secret || step === null) return fail('That code does not match. Enter the newest code from your app.');
      await db.update('members', { id: `eq.${s.memberId}` }, { totp_secret_enc: encryptText(secret), totp_last_step: step });
      await signOutOthers();
      await audit(s.tenantId, s.memberId, 'member.totp_enabled');
      return json({ ok: true, codes: await newRecoveryCodes(db, s.memberId) });
    }
    if (body.action === 'codes') {
      const secret = me.totp_secret_enc ? decryptText(me.totp_secret_enc) : null;
      if (!secret || !(await claimTotp(db, s.memberId, secret, code))) return fail('That code is wrong or already used. Wait for the next code in your app.');
      await audit(s.tenantId, s.memberId, 'member.recovery_codes_made');
      return json({ ok: true, codes: await newRecoveryCodes(db, s.memberId) });
    }
    if (body.action === 'disable') {
      if (s.tenant.require_two_step) return fail('Your company requires two-step sign-in, so it cannot be turned off. The owner can change that in Settings.', 409);
      const secret = me.totp_secret_enc ? decryptText(me.totp_secret_enc) : null;
      if (!secret || !(await claimTotp(db, s.memberId, secret, code))) return fail('That code is wrong or already used. Wait for the next code in your app.');
      await db.update('members', { id: `eq.${s.memberId}` }, { totp_secret_enc: null });
      await dropRecoveryCodes(db, s.memberId);
      await signOutOthers();
      await notify(s.tenantId, { id: s.memberId, email: s.email }, { kind: 'two_step_off' }, randomUUID());
      await audit(s.tenantId, s.memberId, 'member.totp_disabled');
      return json({ ok: true });
    }
    return fail('Unknown action.');
  }, { settingUp: true });
}
