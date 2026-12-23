import { tenantDb } from '@/lib/server/db';
import { hashToken, newToken } from '@/lib/server/session';

/** A one-time link, good for 24 hours, that sets a new password for an existing member. Older links for them stop working. */
export async function passwordResetLink(tenantId: string, member: { id: string; email: string; role: string }, by: string | null, origin: string): Promise<string> {
  const db = tenantDb(tenantId);
  const token = newToken();
  await db.remove('invites', { member_id: `eq.${member.id}` });
  await db.insert('invites', { email: member.email, role: member.role, member_id: member.id, token_hash: hashToken(token), invited_by: by, expires_at: new Date(Date.now() + 86_400_000).toISOString() });
  return `${origin}/invite/${token}`;
}
