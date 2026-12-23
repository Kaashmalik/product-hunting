import { fail, json, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import { REVIEW_REASONS } from '@/lib/types';
import { oneOf, text, uuid } from '@/lib/validate';

/** Accept or reject a prospect, with a reason. The score at that moment is kept with the decision. */
export function POST(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const body = await readJson(req);
    const id = uuid(body.prospectId);
    const decision = oneOf(body.decision, ['accept', 'reject'] as const);
    if (!id) return fail('Choose a prospect.');
    if (!decision) return fail('Accept or reject the prospect.');
    const reason = oneOf(body.reason, Object.keys(REVIEW_REASONS[decision]));
    if (!reason) return fail('Choose a reason.');
    const note = body.note ? text(body.note, 500) : null;
    if (body.note && !note) return fail('Keep the note under 500 characters.');

    const db = tenantDb(s.tenantId);
    const p = await db.one<{ id: string; opportunity: number | null; country: string | null }>('prospects', { id: `eq.${id}`, select: 'id,opportunity,country' });
    if (!p) return fail('That prospect was not found.', 404);
    if (decision === 'accept' && (await optedOut(s.tenantId, id))) return fail('They asked not to be contacted, so they cannot be accepted.', 409);
    await db.insert('reviews', { prospect_id: id, member_id: s.memberId, decision, reason, note, opportunity: p.opportunity, country: p.country });
    await db.update('prospects', { id: `eq.${id}` }, { status: decision === 'accept' ? 'qualified' : 'rejected', updated_at: new Date().toISOString() });
    await audit(s.tenantId, s.memberId, `prospect.${decision}ed`, id, { reason });
    return json({ ok: true });
  });
}

const optedOut = async (tenantId: string, id: string) => Boolean(await tenantDb(tenantId).one('reviews', { prospect_id: `eq.${id}`, reason: 'eq.no_contact', select: 'id' }));
