import { MARKETS, tradeById } from '@/lib/markets';
import { COUNTRY_CODES, type Country } from '@/lib/places';
import { parseProspects } from '@/lib/prospect-import';
import type { SearchParams } from '@/lib/runs';
import type { ImportResult } from '@/lib/types';
import { int, oneOf, text } from '@/lib/validate';
import { userAgent } from '@/lib/server/audit-run';
import { tenantDb } from '@/lib/server/db';
import { findBusinesses, MAX_RESULTS } from '@/lib/server/discover';

/** Search choices from a request, or the message to show. */
export function cleanSearch(body: Record<string, unknown>): SearchParams | string {
  const country = oneOf(body.country, COUNTRY_CODES);
  if (!country) return 'Choose a country.';
  const city = MARKETS[country].cities.find((c) => c.id === body.city);
  const trade = tradeById(typeof body.trade === 'string' ? body.trade : null);
  if (!city) return 'Choose a city.';
  if (!trade) return 'Choose a trade.';
  const keyword = body.keyword ? text(body.keyword, 40, 2) : null;
  if (body.keyword && (!keyword || !/^[\p{L}\p{N} ]+$/u.test(keyword))) return 'Use 2 to 40 letters, digits and spaces for the word in the name.';
  const limit = int(body.limit ?? MAX_RESULTS, 10, MAX_RESULTS);
  if (!limit) return `Choose a limit from 10 to ${MAX_RESULTS}.`;
  return { country, city: city.id, trade: trade.id, keyword, limit };
}

const resolve = (p: SearchParams) => ({ country: p.country as Country, city: MARKETS[p.country as Country].cities.find((c) => c.id === p.city)!, trade: tradeById(p.trade)! });

export function searchLabel(p: SearchParams): string {
  const { trade, city } = resolve(p);
  return `${trade.label}, ${city.name}${p.keyword ? `, “${p.keyword}”` : ''}`;
}

export function runSearch(p: SearchParams): Promise<{ csv: string; count: number }> {
  const { trade, city, country } = resolve(p);
  return findBusinesses(trade, city, country, userAgent(), p.keyword, p.limit);
}

/** A repeating search: the person who saved it agreed that new businesses are added without a preview. */
export async function searchAndImport(tenantId: string, memberId: string | null, p: SearchParams): Promise<{ found: number; added: number; duplicates: number }> {
  const { csv, count } = await runSearch(p);
  const { rows } = parseProspects(csv, p.country as Country);
  if (!rows.length) return { found: count, added: 0, duplicates: 0 };
  const r = await tenantDb(tenantId).rpc<ImportResult>('import_prospects', { p_member: memberId, p_kind: 'openstreetmap', p_source: `OpenStreetMap: ${searchLabel(p)}`.slice(0, 120), p_rows: rows, p_dry: false });
  return { found: count, added: r.created, duplicates: r.duplicates };
}
