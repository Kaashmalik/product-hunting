import { after } from 'next/server';
import { TRADE_IDS } from '@/lib/markets';
import { COUNTRY_CODES } from '@/lib/places';
import { fail, json, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit, logError } from '@/lib/server/ops';
import { rescoreAll } from '@/lib/server/scoring';
import type { Offer } from '@/lib/types';
import { CURRENCIES } from '@/lib/proposal';
import { int, oneOf, text, uuid } from '@/lib/validate';

export const maxDuration = 60;
const MAX_OFFERS = 30;

export function GET(req: Request) {
  return withMember(req, 'prospects.read', async (s) => json({ offers: await tenantDb(s.tenantId).select<Offer>('offers', { select: 'id,name,description,url,trades,countries,price_min,price_max,currency', order: 'created_at.asc' }) }));
}

const subset = <T extends string>(value: unknown, allowed: readonly T[]): T[] => (Array.isArray(value) ? [...new Set(value.flatMap((v) => oneOf(v, allowed) ?? []))] : []);

function clean(body: Record<string, unknown>): Omit<Offer, 'id'> | string {
  const name = text(body.name, 120, 2);
  const description = text(body.description, 800, 5);
  const url = body.url ? text(body.url, 300) : null;
  if (!name) return 'Enter a name of 2 to 120 characters.';
  if (!description) return 'Describe the offer in 5 to 800 characters.';
  if (body.url && (!url || !/^https:\/\/[^\s/]+\.[^\s]+$/.test(url))) return 'Enter a full web address that starts with https://';
  // A single price is a range with one value. Leaving both empty means no agreed price.
  const given = (v: unknown) => v !== undefined && v !== null && v !== '';
  let prices: Pick<Offer, 'price_min' | 'price_max' | 'currency'> = { price_min: null, price_max: null, currency: null };
  if (given(body.price_min) || given(body.price_max)) {
    const [low, high] = [int(given(body.price_min) ? body.price_min : body.price_max, 0, 100_000_000_00), int(given(body.price_max) ? body.price_max : body.price_min, 0, 100_000_000_00)];
    const currency = oneOf(body.currency, CURRENCIES);
    if (low === null || high === null || high < low) return 'Enter the lowest price first, then the highest.';
    if (!currency) return 'Choose the currency of the price.';
    prices = { price_min: low, price_max: high, currency };
  }
  return { name, description, url, ...prices, trades: subset(body.trades, TRADE_IDS), countries: subset(body.countries, COUNTRY_CODES) };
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
