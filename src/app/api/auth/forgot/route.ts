import { after } from 'next/server';
import { fail, guarded, json, originOk, readJson } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { emailReady, queueEmail } from '@/lib/server/mail';
import { audit, clientIp, logError, rateLimited } from '@/lib/server/ops';
import { passwordResetLink } from '@/lib/server/reset';
import { email as cleanEmail } from '@/lib/validate';

/**
 * Emails a new-password link. The answer is the same, and as fast, whether or not the address has an
 * account: everything that depends on it happens after the answer.
 */
export const POST = guarded(async (req) => {
  if (!originOk(req)) return fail('Reload the page and try again.', 403);
  if (!emailReady()) return fail('Email is not set up here. Ask your company’s owner for a new password link.', 503);
  if (await rateLimited(`forgot:${clientIp(req)}`, 15 * 60_000, 10)) return fail('Too many requests. Wait 15 minutes.', 429);
  const email = cleanEmail((await readJson(req)).email);
  if (!email) return fail('Enter a valid email address.');
  after(async () => {
    try {
      // Per address across networks, so nobody can fill a mailbox. Said nowhere, because that would show it exists.
      if (await rateLimited(`forgot-account:${email}`, 60 * 60_000, 3)) return;
      const member = await systemDb.one<{ id: string; tenant_id: string; email: string; role: string; active: boolean }>('members', { email: `eq.${email}`, select: 'id,tenant_id,email,role,active' });
      if (!member?.active) return;
      const { link, inviteId, tokenHash } = await passwordResetLink(member.tenant_id, member, null, { hours: 1, emailed: true });
      await queueEmail(member.tenant_id, member.email, { kind: 'reset', link, validFor: '1 hour' }, tokenHash, { inviteId, memberId: member.id });
      await audit(member.tenant_id, member.id, 'member.password_link_requested', member.id);
    } catch (error) {
      await logError('forgot', error);
    }
  });
  return json({ ok: true });
});
