import { evidenceDate, isStale, STALE_DAYS, type Finding } from '@/lib/audit';
import { offerFits } from '@/lib/score';
import { aiReady, writeDraft } from '@/lib/server/ai';
import { fail, isSuppressed, json, planBlock, readJson, SUPPRESSED, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit, rateLimited } from '@/lib/server/ops';
import { pausedMessage } from '@/lib/server/switches';
import type { Audit, Offer, Prospect } from '@/lib/types';
import { uuid } from '@/lib/validate';

export const maxDuration = 120;

/** Writes one AI draft from stored evidence. A person copies and sends it; nothing is sent here. */
export function POST(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const blocked = planBlock(s);
    if (blocked) return fail(blocked, 402);
    if (!aiReady()) return fail('AI drafts are not turned on yet. Ask MTK support.', 503);
    const paused = await pausedMessage('ai', s.tenantId);
    if (paused) return fail(paused, 503);
    if (await rateLimited(`drafts:${s.tenantId}`, 60_000, 10)) return fail('Too many drafts at once. Wait a minute.', 429);
    const id = uuid((await readJson(req)).prospectId);
    if (!id) return fail('Choose a prospect.');
    const db = tenantDb(s.tenantId);
    const [p, offers] = await Promise.all([db.one<Prospect>('prospects', { id: `eq.${id}` }), db.select<Offer>('offers')]);
    if (!p) return fail('That prospect was not found.', 404);
    if (p.status === 'rejected') return fail('This prospect was rejected.', 409);
    if (await isSuppressed(s, id)) return fail(SUPPRESSED, 409);
    if (!offers.length) return fail('Add what you sell under Offers first.', 409);
    const checked = p.audit_id ? await db.one<Pick<Audit, 'outcome' | 'note' | 'searches' | 'finished_at' | 'created_at'> & { findings: Finding[] }>('audits', { id: `eq.${p.audit_id}`, select: 'findings,outcome,note,searches,finished_at,created_at' }) : null;
    if (!checked?.outcome) return fail('Check their website first, so the draft has evidence to use.', 409);
    if (isStale(evidenceDate(checked))) return fail(`${checked.outcome === 'no_website' ? 'The search for their website' : 'The last website check'} is over ${STALE_DAYS} days old. Do it again, so the draft is true today.`, 409);
    if (checked.outcome === 'unlisted') return fail('Nobody has searched for their website yet. Search for it on the Evidence tab, so the draft has something true to say.', 409);
    const result = await writeDraft(s.tenant, s.memberId, s.name, p, checked.findings, checked.outcome, checked.note, offers.filter((o) => offerFits(o, p)));
    if ('error' in result) return fail(result.error, 422);
    await audit(s.tenantId, s.memberId, 'draft.written', id);
    return json(result);
  });
}
