import { after } from 'next/server';
import { fail, guarded, json, originOk, readJson } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { emailReady } from '@/lib/server/mail';
import { clientIp, logError, rateLimited } from '@/lib/server/ops';
import { hashToken, newToken } from '@/lib/server/session';
import { linkTo } from '@/lib/server/site';
import { mailStaff, staffEvent } from '@/lib/server/staff';
import { email as cleanEmail } from '@/lib/validate';

/** Same answer, equally fast, whether or not the address is on the staff list. The second step stays on. */
export const POST = guarded(async (req) => {
  if (!originOk(req)) return fail('Reload the page and try again.', 403);
  if (!emailReady()) return fail('Email is not set up here. Ask a platform owner for a new link.', 503);
  if (await rateLimited(`staff-forgot:${clientIp(req)}`, 15 * 60_000, 5)) return fail('Too many requests. Wait 15 minutes.', 429);
  const email = cleanEmail((await readJson(req)).email);
  if (!email) return fail('Enter a valid email address.');
  after(async () => {
    try {
      if (await rateLimited(`staff-forgot:${email}`, 60 * 60_000, 3)) return;
      const token = newToken();
      const [staff] = await systemDb.update<{ id: string }>('staff', { email: `eq.${email}`, active: 'eq.true' }, { link_hash: hashToken(token), link_expires_at: new Date(Date.now() + 3_600_000).toISOString() });
      if (!staff) return;
      await staffEvent(req, staff.id, 'password.link_requested');
      mailStaff(email, { kind: 'staff_reset', link: linkTo(`/staff/join/${token}`), hours: 1 });
    } catch (error) {
      await logError('staff forgot', error);
    }
  });
  return json({ ok: true });
});
