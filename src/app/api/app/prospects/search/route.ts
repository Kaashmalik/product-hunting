import { cleanSearch, settleWithoutWebsite, type WebsiteSearch } from '@/lib/audit';
import { scoreProspect } from '@/lib/score';
import { fail, isSuppressed, json, planBlock, readJson, SUPPRESSED, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { withoutOwnWebsite } from '@/lib/server/no-website';
import { audit } from '@/lib/server/ops';
import type { Audit, Offer, Prospect } from '@/lib/types';
import { uuid } from '@/lib/validate';

/** Writes down that a person searched for a business's website and did not find one. A website they did find goes into the business details instead. */
export function POST(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const blocked = planBlock(s);
    if (blocked) return fail(blocked, 402);
    const body = await readJson(req);
    const id = uuid(body.prospectId);
    if (!id) return fail('Choose a prospect.');
    const given = cleanSearch(body);
    if (typeof given === 'string') return fail(given);
    const db = tenantDb(s.tenantId);
    const p = await db.one<Prospect & { name_key: string }>('prospects', { id: `eq.${id}`, select: 'id,website,website_note,name_key,country,trade,phone_e164,email,audit_id' });
    if (!p) return fail('That prospect was not found.', 404);
    if (await isSuppressed(s, id)) return fail(SUPPRESSED, 409);
    const [checked, offers] = await Promise.all([p.audit_id ? db.one<Pick<Audit, 'id' | 'outcome' | 'searches'>>('audits', { id: `eq.${p.audit_id}`, select: 'id,outcome,searches' }) : null, db.select<Offer>('offers')]);
    if (!checked) return fail('Check their website first, then write down your search.', 409);
    if (checked.outcome !== 'unlisted' && checked.outcome !== 'no_website' && !(checked.outcome === 'unknown' && !p.website)) return fail('We have a web address for them. If it is wrong, correct it under Business.', 409);
    const search: WebsiteSearch = { at: new Date().toISOString(), by: s.memberId, ...given };
    const now = settleWithoutWebsite(await withoutOwnWebsite(db, p), [search]);
    const done = await db.rpc<boolean>('record_website_search', { p_prospect: id, p_audit: checked.id, p_seen: checked.searches.length, p_search: search, p_outcome: now.outcome, p_note: now.note, p_score: scoreProspect(p, now.outcome, [], offers, search) });
    if (!done) return fail('This prospect changed meanwhile. Reload and try again.', 409);
    await audit(s.tenantId, s.memberId, 'website.searched', id, { result: search.result, places: search.places.join(', ') });
    return json({ outcome: now.outcome, note: now.note });
  });
}
