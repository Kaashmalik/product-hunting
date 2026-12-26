import { fail, guarded, json, originOk, readJson } from '@/lib/server/api';
import { systemDb, tenantDb } from '@/lib/server/db';
import { rememberDevice } from '@/lib/server/device';
import { notify } from '@/lib/server/mail';
import { audit, clientIp, rateLimited } from '@/lib/server/ops';
import { claimRecoveryCode, looksLikeRecoveryCode } from '@/lib/server/recovery';
import { decryptText } from '@/lib/server/secretbox';
import { fullExpiry, hashToken, sessionRow } from '@/lib/server/session';
import { claimTotp } from '@/lib/server/totp-claim';

/** Second step of sign-in: the 6-digit code from the member's authenticator app, or a recovery code. */
export const POST = guarded(async (req) => {
  if (!originOk(req)) return fail('Reload the page and try again.', 403);
  const row = await sessionRow();
  if (!row) return fail('Your sign-in expired. Enter your email and password again.', 401);
  if (!row.totp_required || row.totp_ok) return json({ ok: true, next: '/app/prospects' });
  // Limits per member (not per session, so new sign-ins cannot reset them): 6 per network and
  // 10 overall per 15 minutes, 50 a day. Using them up needs the password, so a lockout is the
  // safe failure; the owner can turn two-step sign-in off for the member if it happens.
  const ip = clientIp(req);
  const limited =
    (await rateLimited(`totp:${row.member_id}:${ip}`, 15 * 60_000, 6)) ||
    (await rateLimited(`totp:${row.member_id}`, 15 * 60_000, 10)) ||
    (await rateLimited(`totp-day:${row.member_id}`, 24 * 60 * 60_000, 50));
  if (limited) return fail('Too many wrong codes. Wait 15 minutes, then sign in again.', 429);

  const { code } = await readJson(req);
  const secret = row.members?.totp_secret_enc ? decryptText(row.members.totp_secret_enc) : null;
  const given = typeof code === 'string' ? code.slice(0, 40) : '';
  const byRecovery = Boolean(secret) && looksLikeRecoveryCode(given);
  const left = byRecovery ? await claimRecoveryCode(tenantDb(row.tenant_id), row.member_id, given) : null;
  if (byRecovery ? left === null : !secret || !(await claimTotp(tenantDb(row.tenant_id), row.member_id, secret, given))) {
    return fail(byRecovery ? 'That recovery code is wrong or already used.' : 'That code is wrong, expired or already used. Wait for the next code in your app.', 401);
  }

  await systemDb.update('sessions', { id: `eq.${row.id}` }, { totp_ok: true, expires_at: fullExpiry(Date.parse(row.created_at)).toISOString() });
  const member = await tenantDb(row.tenant_id).one<{ id: string; password_hash: string | null }>('members', { id: `eq.${row.member_id}`, select: 'id,password_hash' });
  if (member) await rememberDevice(member);
  await audit(row.tenant_id, row.member_id, 'member.signed_in', undefined, left === null ? { totp: true } : { recovery_code: true, left });
  if (left !== null) await notify(row.tenant_id, { id: row.member_id, email: row.members!.email }, { kind: 'recovery_code_used', left }, hashToken(row.id));
  return json({ ok: true, next: '/app/prospects' });
});
