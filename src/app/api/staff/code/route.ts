import { fail, guarded, json, originOk, readJson } from '@/lib/server/api';
import { claimStaffCode, finishStaffSession, staffEvent, staffEventOnce, staffSessionRow, tooManyCodes } from '@/lib/server/staff';

/** Second step of a staff sign-in: a code from the app, or a recovery code. */
export const POST = guarded(async (req) => {
  if (!originOk(req)) return fail('Reload the page and try again.', 403);
  const row = await staffSessionRow();
  if (!row) return fail('Your sign-in expired. Enter your email and password again.', 401);
  const { session, staff } = row;
  if (!staff.totp_secret_enc) return fail('Set up two-step sign-in first.', 409);
  if (await tooManyCodes(req, staff.id)) {
    await staffEventOnce(req, staff.id, 'signin.blocked');
    return fail('Too many codes. Wait 15 minutes.', 429);
  }
  const { ok, codesLeft } = await claimStaffCode(staff, (await readJson(req)).code);
  if (!ok) {
    await staffEvent(req, staff.id, 'signin.failed', { step: 'code' });
    return fail('That code is wrong, expired or already used. Wait for the next code in your app.', 401);
  }
  await finishStaffSession(session);
  await staffEvent(req, staff.id, 'signin.ok', codesLeft === undefined ? {} : { recovery_code: true, left: codesLeft });
  return json({ ok: true, next: '/staff' });
});
