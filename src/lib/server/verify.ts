import { tenantDb } from '@/lib/server/db';
import { emailReady, queueEmail } from '@/lib/server/mail';
import { hashToken, newToken } from '@/lib/server/session';
import { linkTo } from '@/lib/server/site';

const HOURS = 24;

/** Emails a link that confirms the member's address. A newer link replaces the older one. False when email is off. */
export async function sendVerification(tenantId: string, member: { id: string; email: string }): Promise<boolean> {
  if (!emailReady()) return false;
  const token = newToken();
  await tenantDb(tenantId).update('members', { id: `eq.${member.id}` }, { verify_token_hash: hashToken(token), verify_expires_at: new Date(Date.now() + HOURS * 3_600_000).toISOString() });
  return queueEmail(tenantId, member.email, { kind: 'verify', link: linkTo(`/verify/${token}`), hours: HOURS }, hashToken(token), { memberId: member.id });
}
