import type { Db } from '@/lib/server/db';
import { totpStep } from '@/lib/server/totp';

/** Checks a member's or a staff person's code and uses it up, so the same code (or an older one) never works again. */
export async function claimTotp(db: Db, memberId: string, secret: string, code: string, table: 'members' | 'staff' = 'members'): Promise<boolean> {
  const step = totpStep(secret, code);
  if (step === null) return false;
  // One conditional update, so two requests with the same code cannot both win.
  return (await db.update(table, { id: `eq.${memberId}`, totp_last_step: `lt.${step}` }, { totp_last_step: step })).length > 0;
}
