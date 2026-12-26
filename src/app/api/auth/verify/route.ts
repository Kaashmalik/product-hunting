import { fail, guarded, json, originOk, readJson } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { audit, clientIp, rateLimited } from '@/lib/server/ops';
import { hashToken } from '@/lib/server/session';
import { text } from '@/lib/validate';

/** Confirms an email address with the link we sent there. A button does this, so mail scanners that open links do not. */
export const POST = guarded(async (req) => {
  if (!originOk(req)) return fail('Reload the page and try again.', 403);
  if (await rateLimited(`verify:${clientIp(req)}`, 15 * 60_000, 20)) return fail('Too many attempts. Wait 15 minutes.', 429);
  const token = text((await readJson(req)).token, 100, 20);
  const now = new Date().toISOString();
  const [member] = token
    ? await systemDb.update<{ id: string; tenant_id: string }>('members', { verify_token_hash: `eq.${hashToken(token)}`, verify_expires_at: `gt.${now}` }, { email_verified_at: now, verify_token_hash: null, verify_expires_at: null })
    : [];
  if (!member) return fail('This link has expired or was already used. Sign in and send a new one from My account.', 410);
  await audit(member.tenant_id, member.id, 'member.email_confirmed', member.id);
  return json({ ok: true });
});
