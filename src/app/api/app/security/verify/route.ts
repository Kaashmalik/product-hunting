import { fail, json, withMember } from '@/lib/server/api';
import { rateLimited } from '@/lib/server/ops';
import { sendVerification } from '@/lib/server/verify';

/** Sends the signed-in member a new link to confirm their address. */
export function POST(req: Request) {
  return withMember(
    req,
    'prospects.read',
    async (s) => {
      if (s.emailVerified) return fail('Your email address is already confirmed.', 409);
      if (await rateLimited(`verify-send:${s.memberId}`, 60 * 60_000, 5)) return fail('We sent several links already. Look in your spam folder, or try again in an hour.', 429);
      if (!(await sendVerification(s.tenantId, { id: s.memberId, email: s.email }))) return fail('Email is not set up here.', 503);
      return json({ ok: true });
    },
    { settingUp: true },
  );
}
