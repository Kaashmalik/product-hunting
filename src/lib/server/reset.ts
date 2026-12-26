import { tenantDb } from '@/lib/server/db';
import { hashToken, newToken } from '@/lib/server/session';
import { linkTo } from '@/lib/server/site';

type Member = { id: string; email: string; role: string };

/** A one-time link that sets a new password for an existing member. Older links for them stop working. `emailed`: it goes to their address only, so using it proves the address. */
export async function passwordResetLink(tenantId: string, member: Member, by: string | null, { hours = 24, emailed = false } = {}): Promise<{ link: string; inviteId: string; tokenHash: string }> {
  const db = tenantDb(tenantId);
  const token = newToken();
  const tokenHash = hashToken(token);
  await db.remove('invites', { member_id: `eq.${member.id}` });
  const [row] = await db.insert<{ id: string }>('invites', { email: member.email, role: member.role, member_id: member.id, token_hash: tokenHash, invited_by: by, emailed, expires_at: new Date(Date.now() + hours * 3_600_000).toISOString() });
  return { link: linkTo(`/invite/${token}`), inviteId: row.id, tokenHash };
}
