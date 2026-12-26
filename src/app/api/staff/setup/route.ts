import { fail, guarded, json, originOk, readJson } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { newRecoveryCodes, STAFF_CODES } from '@/lib/server/recovery';
import { encryptText } from '@/lib/server/secretbox';
import { finishStaffSession, staffEvent, staffSessionRow, tooManyCodes } from '@/lib/server/staff';
import { generateTotpSecret, otpauthUrl, totpStep } from '@/lib/server/totp';

/** Sets up the second step, right after the password, for someone who has none. `start` gives a key, `enable` keeps it after one right code and opens the session. */
export const POST = guarded(async (req) => {
  if (!originOk(req)) return fail('Reload the page and try again.', 403);
  const row = await staffSessionRow();
  if (!row) return fail('Your sign-in expired. Enter your email and password again.', 401);
  const { session, staff } = row;
  if (staff.totp_secret_enc) return fail('Two-step sign-in is already set up. Enter a code from your app.', 409);
  const body = await readJson(req);
  if (body.action === 'start') {
    const secret = generateTotpSecret();
    return json({ secret, url: otpauthUrl(secret, staff.email, 'MTK staff') });
  }
  if (await tooManyCodes(req, staff.id)) return fail('Too many codes. Wait 15 minutes.', 429);
  const secret = typeof body.secret === 'string' && /^[A-Z2-7]{32}$/.test(body.secret) ? body.secret : null;
  const step = secret && typeof body.code === 'string' ? totpStep(secret, body.code) : null;
  if (!secret || step === null) return fail('That code does not match. Enter the newest code from your app.');
  // Only while there is none, so of two requests one wins.
  if (!(await systemDb.update('staff', { id: `eq.${staff.id}`, totp_secret_enc: 'is.null' }, { totp_secret_enc: encryptText(secret), totp_last_step: step })).length) return fail('Two-step sign-in is already set up. Enter a code from your app.', 409);
  const codes = await newRecoveryCodes(systemDb, staff.id, STAFF_CODES);
  await finishStaffSession(session);
  await staffEvent(req, staff.id, 'two_step.set_up');
  return json({ ok: true, codes });
});
