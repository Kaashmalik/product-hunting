import { fail, guarded, json, originOk, readJson } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { claimStaffCode, readStaff, staffEvent, staffSessionRow, tooManyCodes } from '@/lib/server/staff';

/** A fresh code opens changes for ten minutes in this session. */
export const POST = guarded(async (req) => {
  if (!originOk(req)) return fail('Reload the page and try again.', 403);
  const [s, row] = [await readStaff(), await staffSessionRow()];
  if (!s || !row) return fail('Your session ended. Sign in again.', 401);
  if (await tooManyCodes(req, s.id)) return fail('Too many codes. Wait 15 minutes.', 429);
  if (!(await claimStaffCode(row.staff, (await readJson(req)).code)).ok) {
    await staffEvent(req, s.id, 'signin.failed', { step: 'confirm' });
    // 400, not 401: the session is still good.
    return fail('That code is wrong, expired or already used. Wait for the next code in your app.');
  }
  await systemDb.update('staff_sessions', { id: `eq.${s.sessionId}` }, { confirmed_at: new Date().toISOString() });
  return json({ ok: true });
});
