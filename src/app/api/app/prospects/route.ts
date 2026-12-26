import { COUNTRY_CODES, normalisePhone } from '@/lib/places';
import { fail, hideContacts, isSuppressed, json, readJson, withMember } from '@/lib/server/api';
import { matchKey, websiteOf } from '@/lib/prospect-import';
import { tradeOf } from '@/lib/markets';
import { scoreAgain } from '@/lib/server/scoring';
import { cleanTag } from '@/lib/tags';
import { tenantDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import { OPEN_STATUSES, OUTCOMES, PROSPECT_STATUSES, type Prospect } from '@/lib/types';
import { email as cleanEmail, int, oneOf, text, uuid } from '@/lib/validate';

const PAGE_SIZE = 50;
const DETAIL_FIELDS = ['name', 'website', 'phone', 'email', 'industry', 'address', 'city', 'region'] as const;

/** ?q= name, city, industry, website or phone; ?status=; ?country=; ?tag=; ?owner= me, none or a member; ?queue=1 waiting for a decision; ?page= from 1. */
export function GET(req: Request) {
  return withMember(req, 'prospects.read', async (s) => {
    const p = new URL(req.url).searchParams;
    const filter: Record<string, string> = {};
    // Only letters, digits, spaces, dots and hyphens reach the filter, so it cannot be rewritten.
    const q = (p.get('q') ?? '').replace(/[^\p{L}\p{N} .-]/gu, '').trim().slice(0, 60);
    if (q) {
      const digits = q.replace(/\D/g, '');
      const any = ['name', 'city', 'industry', 'domain'].map((c) => `${c}.ilike.*${q}*`);
      if (digits.length >= 4) any.push(`phone_e164.ilike.*${digits.replace(/^0+/, '')}*`);
      filter.or = `(${any.join(',')})`;
    }
    const status = oneOf(p.get('status'), PROSPECT_STATUSES);
    if (status) filter.status = `eq.${status}`;
    const country = oneOf(p.get('country'), COUNTRY_CODES);
    if (country) filter.country = `eq.${country}`;
    const tag = cleanTag(p.get('tag'));
    if (tag) filter.tags = `cs.${JSON.stringify([tag])}`;
    const owner = p.get('owner');
    if (owner === 'me') filter.assigned_to = `eq.${s.memberId}`;
    else if (owner === 'none') filter.assigned_to = 'is.null';
    else if (uuid(owner)) filter.assigned_to = `eq.${uuid(owner)}`;
    if (p.get('queue') === '1') {
      // Waiting for a decision: checked, and neither accepted nor rejected.
      filter.audited_at = 'not.is.null';
      filter.status = `in.(${OPEN_STATUSES.join(',')})`;
    }
    const page = int(p.get('page') ?? 1, 1, 10_000) ?? 1;

    const db = tenantDb(s.tenantId);
    const [prospects, total] = await Promise.all([
      db.select<Prospect>('prospects', {
        ...filter,
        select: 'id,name,website,domain,phone_e164,email,industry,city,region,country,status,opportunity,confidence,score_detail,audited_at,outcome,tags,assigned_to,crm_stage,created_at,imports(source_name,source_kind)',
        // Best first once checked; `order` nulls last keeps unchecked ones at the end.
        order: p.get('sort') === 'newest' ? 'created_at.desc,id.asc' : 'opportunity.desc.nullslast,created_at.desc,id.asc',
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE,
      }),
      db.count('prospects', filter),
    ]);
    return json({ prospects: await hideContacts(s, prospects), total, page, pageSize: PAGE_SIZE });
  });
}

/** Moves a prospect along by hand: `status` before a decision, `outcome` after contact. Accepting and rejecting go through /reviews. */
export function PATCH(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const body = await readJson(req);
    const id = uuid(body.id);
    if (!id) return fail('Choose a prospect.');
    const db = tenantDb(s.tenantId);
    const now = new Date().toISOString();
    if (body.outcome !== undefined) {
      const outcome = oneOf(body.outcome, OUTCOMES);
      if (!outcome) return fail('Choose an outcome from the list.');
      const current = await db.one<{ crm_stage: string | null }>('prospects', { id: `eq.${id}`, select: 'crm_stage' });
      if (current?.crm_stage) return fail('Your CRM reports what happened with this one. Change it there.', 409);
      const rows = await db.update('prospects', { id: `eq.${id}`, status: 'eq.qualified' }, { outcome, outcome_at: now, updated_at: now });
      if (!rows.length) return fail('Accept the prospect before recording an outcome.', 404);
      await audit(s.tenantId, s.memberId, 'prospect.outcome_changed', id, { outcome });
      return json({ ok: true });
    }
    const status = oneOf(body.status, OPEN_STATUSES);
    if (!status) return fail('Choose New, Researching or In review. To accept or reject, open the prospect.');
    const before = await db.one<{ status: string }>('prospects', { id: `eq.${id}`, select: 'status' });
    if (!before) return fail('That prospect was not found.', 404);
    // Opening a decision again needs a reason, kept where everyone working on it will see it.
    const decided = before.status === 'qualified' || before.status === 'rejected';
    const reason = decided ? text(body.reason, 500, 3) : null;
    if (decided && (await isSuppressed(s, id))) return fail('They asked not to be contacted, so this prospect stays rejected.', 409);
    if (decided && !reason) return fail('Say why you are opening this decision again.');
    const rows = await db.update('prospects', { id: `eq.${id}`, status: `eq.${before.status}` }, { status, updated_at: now });
    if (!rows.length) return fail('Someone else just changed this prospect. Reload and try again.', 409);
    if (reason) await db.insert('notes', { prospect_id: id, member_id: s.memberId, body: `Decision opened again: ${reason}` });
    await audit(s.tenantId, s.memberId, reason ? 'prospect.reopened' : 'prospect.status_changed', id, { status, ...(reason ? { reason } : {}) });
    return json({ ok: true });
  });
}

/** Corrects business details. A new website throws the old check and score away: they were about another address. */
export function PUT(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const body = await readJson(req);
    const id = uuid(body.id);
    const country = oneOf(body.country, COUNTRY_CODES);
    if (!id) return fail('Choose a prospect.');
    if (!country) return fail('Choose a country.');
    const given = Object.fromEntries(DETAIL_FIELDS.map((k) => [k, typeof body[k] === 'string' ? (body[k] as string).trim() : ''])) as Record<(typeof DETAIL_FIELDS)[number], string>;
    const limits = { industry: 120, address: 300, city: 120, region: 120 } as const;
    for (const [k, max] of Object.entries(limits)) if (given[k as keyof typeof limits].length > max) return fail(`Keep the ${k} under ${max} characters.`);
    const name = text(given.name, 200);
    if (!name || !matchKey(name)) return fail('Enter the business name.');
    const phone_e164 = given.phone ? normalisePhone(given.phone, country) : null;
    if (given.phone && !phone_e164) return fail('Enter a full phone number, or leave it empty.');
    const email = given.email ? cleanEmail(given.email) : null;
    if (given.email && !email) return fail('Enter a valid email address, or leave it empty.');
    const site = websiteOf(given.website);
    if (given.website && !site.website) return fail('Enter a web address such as example.com, or leave it empty.');

    const db = tenantDb(s.tenantId);
    const old = await db.one<Prospect>('prospects', { id: `eq.${id}` });
    if (!old) return fail('That prospect was not found.', 404);
    // Their details are not shown, so what comes back would replace what the do-not-contact list matches on.
    if (await isSuppressed(s, id)) return fail('They asked not to be contacted, so these details can no longer be changed.', 409);
    const industry = given.industry || null;
    const next = { name, ...site, phone_e164, email, industry, trade: tradeOf(industry ?? name), address: given.address || null, city: given.city || null, region: given.region || null, country, name_key: matchKey(name), city_key: matchKey(given.city) };
    const newSite = old.website !== next.website;
    // Once there is a readable address, what the list said instead no longer matters.
    const website_note = next.website ? null : old.website_note;
    await db.update('prospects', { id: `eq.${id}` }, { ...next, website_note, ...(newSite ? { audit_id: null, audited_at: null, opportunity: null, confidence: null, score_detail: null } : {}), updated_at: new Date().toISOString() });
    const checkAgain = newSite || (await scoreAgain(s.tenantId, id));
    const changed = Object.keys(next).filter((k) => !k.endsWith('_key') && k !== 'trade' && k !== 'domain' && (old as Record<string, unknown>)[k] !== (next as Record<string, unknown>)[k]);
    await audit(s.tenantId, s.memberId, 'prospect.edited', id, { changed: changed.join(', ') });
    return json({ ok: true, checkAgain });
  });
}

export function DELETE(req: Request) {
  return withMember(req, 'prospects.delete', async (s) => {
    const id = uuid((await readJson(req)).id);
    if (!id) return fail('Choose a prospect.');
    const db = tenantDb(s.tenantId);
    const found = await db.one<{ id: string }>('prospects', { id: `eq.${id}`, select: 'id' });
    if (!found) return fail('That prospect was not found.', 404);
    await db.remove('prospects', { id: `eq.${id}` });
    await audit(s.tenantId, s.memberId, 'prospect.deleted', id);
    return json({ ok: true });
  });
}
