import { fail, json, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import { salesTax } from '@/lib/server/sweeps';
import { bool } from '@/lib/validate';

/** The owner lets the subscription run out at the end of the paid time, or keeps it after all. */
export function PATCH(req: Request) {
  return withMember(req, 'billing.manage', async (s) => {
    const ending = bool((await readJson(req)).ending);
    if (ending === null) return fail('Send ending: true or false.');
    const problem = await tenantDb(s.tenantId).rpc<string | null>('end_subscription', { p_ending: ending, p_tax: salesTax() });
    if (problem === 'partpaid') return fail('Part of the open invoice is already paid. Contact MTK support to end the subscription.', 409);
    if (problem) return fail('This was already done, or the subscription has ended. Reload to see how it is now.', 409);
    await audit(s.tenantId, s.memberId, ending ? 'subscription.ending' : 'subscription.kept');
    return json({ ok: true });
  });
}
