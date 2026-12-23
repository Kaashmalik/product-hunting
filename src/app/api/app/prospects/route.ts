import { COUNTRY_CODES } from '@/lib/places';
import { fail, json, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import { OPEN_STATUSES, OUTCOMES, PROSPECT_STATUSES, type Prospect } from '@/lib/types';
import { int, oneOf, uuid } from '@/lib/validate';

const PAGE_SIZE = 50;

/** ?q= name, city, industry, website or phone; ?status=; ?country=; ?page= from 1. */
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
    const page = int(p.get('page') ?? 1, 1, 10_000) ?? 1;

    const db = tenantDb(s.tenantId);
    const [prospects, total] = await Promise.all([
      db.select<Prospect>('prospects', {
        ...filter,
        select: 'id,name,website,domain,phone_e164,email,industry,city,region,country,status,opportunity,confidence,audited_at,outcome,created_at,imports(source_name,source_kind)',
        // Best first once checked; `order` nulls last keeps unchecked ones at the end.
        order: p.get('sort') === 'newest' ? 'created_at.desc,id.asc' : 'opportunity.desc.nullslast,created_at.desc,id.asc',
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE,
      }),
      db.count('prospects', filter),
    ]);
    return json({ prospects, total, page, pageSize: PAGE_SIZE });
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
      const rows = await db.update('prospects', { id: `eq.${id}`, status: 'eq.qualified' }, { outcome, outcome_at: now, updated_at: now });
      if (!rows.length) return fail('Accept the prospect before recording an outcome.', 404);
      await audit(s.tenantId, s.memberId, 'prospect.outcome_changed', id, { outcome });
      return json({ ok: true });
    }
    const status = oneOf(body.status, OPEN_STATUSES);
    if (!status) return fail('Choose New, Researching or In review. To accept or reject, open the prospect.');
    if (await db.one('reviews', { prospect_id: `eq.${id}`, reason: 'eq.no_contact', select: 'id' })) return fail('They asked not to be contacted, so this prospect stays rejected.', 409);
    const rows = await db.update('prospects', { id: `eq.${id}` }, { status, updated_at: now });
    if (!rows.length) return fail('That prospect was not found.', 404);
    await audit(s.tenantId, s.memberId, 'prospect.status_changed', id, { status });
    return json({ ok: true });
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
