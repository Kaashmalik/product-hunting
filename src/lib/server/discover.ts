import type { City, Trade } from '@/lib/markets';
import type { Country } from '@/lib/places';

/**
 * "Find businesses": named places of one trade around a city from OpenStreetMap, through an
 * Overpass server (OVERPASS_URL). The public servers are for light use; use your own or a paid one
 * once customers rely on it. Query shape adapted from mtk-leads lib/osm.mjs. Data © OpenStreetMap contributors, ODbL.
 */
const RADIUS_M = 12_000;
export const MAX_RESULTS = 200;

/** `keyword` holds only letters, digits and spaces (see search.ts), so it cannot change the query. */
export function overpassQuery(trade: Trade, city: City, keyword: string | null = null, limit = MAX_RESULTS): string {
  const name = keyword ? `["name"~"${keyword}",i]` : '["name"]';
  const parts = trade.osm.map(({ key, values }) => `nwr${name}["${key}"~"^(${values.join('|')})$"](around:${RADIUS_M},${city.lat},${city.lon});`);
  return `[out:json][timeout:25];(${parts.join('')});out center ${limit};`;
}

type Element = { tags?: Record<string, string> };
const cell = (v: string | undefined) => `"${(v ?? '').replace(/"/g, '""').replace(/[\r\n]+/g, ' ')}"`;

export function toCsv(elements: Element[], trade: Trade, city: City, country: Country): { csv: string; count: number } {
  const rows = elements.flatMap(({ tags: t }) => {
    if (!t?.name) return [];
    const street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
    return [[t['name:en'] || t.name, t.website || t['contact:website'] || t.url, (t.phone || t['contact:phone'] || t['contact:mobile'])?.split(/[;,]/)[0], (t.email || t['contact:email'])?.split(';')[0], trade.label, street, t['addr:city'] || city.name, city.region, country].map(cell).join(',')];
  });
  return { csv: ['name,website,phone,email,industry,address,city,region,country', ...rows].join('\n'), count: rows.length };
}

export async function findBusinesses(trade: Trade, city: City, country: Country, agent: string, keyword: string | null = null, limit = MAX_RESULTS): Promise<{ csv: string; count: number }> {
  const res = await fetch((process.env.OVERPASS_URL || '').trim() || 'https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': agent },
    body: new URLSearchParams({ data: overpassQuery(trade, city, keyword, limit) }),
    signal: AbortSignal.timeout(40_000),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`Overpass answered ${res.status}`);
  const data = (await res.json()) as { elements?: Element[]; remark?: string };
  if (!Array.isArray(data.elements) || (/error|timed out/i.test(data.remark ?? '') && !data.elements.length)) throw new Error('Overpass did not finish the search');
  return toCsv(data.elements, trade, city, country);
}
