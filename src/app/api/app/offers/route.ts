import { after } from 'next/server';
import { TRADE_IDS } from '@/lib/markets';
import { COUNTRY_CODES } from '@/lib/places';
import { fail, json, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit, logError } from '@/lib/server/ops';
import { rescoreAll } from '@/lib/server/scoring';
import type { Offer } from '@/lib/types';
import { oneOf, text, uuid } from '@/lib/validate';

export const maxDuration = 60;
const MAX_OFFERS = 30;

export function GET(req: Request) {
  return withMember(req, 'prospects.read', async (s) => json({ offers: await tenantDb(s.tenantId).select<Offer>('offers', { select: 'id,name,description,url,trades,countries', order: 'created_at.asc' }) }));
}

const subset = <T extends string>(value: unknown, allowed: readonly T[]): T[] => (Array.isArray(value) ? [...new Set(value.flatMap((v) => oneOf(v, allowed) ?? []))] : []);

function clean(body: Record<string, unknown>): Omit<Offer, 'id'> | string {
  const name = text(body.name, 120, 2);
  const description = text(body.description, 800, 5);
  const url = body.url ? text(body.url, 300) : null;
  if (!name) return 'Enter a name of 2 to 120 characters.';
  if (!description) return 'Describe the offer in 5 to 800 characters.';
  if (body.url && (!url || !/^https:\/\/[^\s/]+\.[^\s]+$/.test(url))) return 'Enter a full web address that starts with https://';
  return { name, description, url, trades: subset(body.trades, TRADE_IDS), countries: subset(body.countries, COUNTRY_CODES) };
}

/** Offers change how well prospects fit, so scores are worked out again after the answer is sent. */
const rescore = (tenantId: string) => after(() => rescoreAll(tenantId).catch((e) => logError('rescore', e, tenantId)));

export function POST(req: Request) {
  return withMember(req, 'settings.manage', async (s) => {
    const body = await readJson(req);
    const offer = clean(body);
    if (typeof offer === 'string') return fail(offer);
    const db = tenantDb(s.tenantId);
    if ((await db.count('offers')) >= MAX_OFFERS) return fail(`You can keep up to ${MAX_OFFERS} offers. Delete one first.`);
    const [row] = await db.insert<{ id: string }>('offers', offer);
    await audit(s.tenantId, s.memberId, 'offer.added', row.id, { name: offer.name });
    rescore(s.tenantId);
    return json({ id: row.id });
  });
}

export function PATCH(req: Request) {
  return withMember(req, 'settings.manage', async (s) => {
    const body = await readJson(req);
    const id = uuid(body.id);
    const offer = clean(body);
    if (!id) return fail('Choose an offer.');
    if (typeof offer === 'string') return fail(offer);
    if (!(await tenantDb(s.tenantId).update('offers', { id: `eq.${id}` }, offer)).length) return fail('That offer was not found.', 404);
    await audit(s.tenantId, s.memberId, 'offer.updated', id, { name: offer.name });
    rescore(s.tenantId);
    return json({ ok: true });
  });
}

export function DELETE(req: Request) {
  return withMember(req, 'settings.manage', async (s) => {
    const id = uuid((await readJson(req)).id);
    if (!id) return fail('Choose an offer.');
    await tenantDb(s.tenantId).remove('offers', { id: `eq.${id}` });
    await audit(s.tenantId, s.memberId, 'offer.deleted', id);
    rescore(s.tenantId);
    return json({ ok: true });
  });
}
