import { MARKETS, tradeById } from '@/lib/markets';
import { COUNTRY_CODES } from '@/lib/places';
import { fail, json, planBlock, readJson, withMember } from '@/lib/server/api';
import { userAgent } from '@/lib/server/audit-run';
import { findBusinesses } from '@/lib/server/discover';
import { logError, rateLimited } from '@/lib/server/ops';
import { oneOf } from '@/lib/validate';

export const maxDuration = 60;

/** Looks up one trade in one city on OpenStreetMap. Returns a CSV that goes through the normal import preview. */
export function POST(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const blocked = planBlock(s);
    if (blocked) return fail(blocked, 402);
    const body = await readJson(req);
    const country = oneOf(body.country, COUNTRY_CODES);
    if (!country) return fail('Choose a country.');
    const city = MARKETS[country].cities.find((c) => c.id === body.city);
    const trade = tradeById(typeof body.trade === 'string' ? body.trade : null);
    if (!city) return fail('Choose a city.');
    if (!trade) return fail('Choose a trade.');
    // The search server is shared with the whole world: be polite, per company and in total.
    if ((await rateLimited(`discover:${s.tenantId}`, 60 * 60_000, 20)) || (await rateLimited('discover', 60 * 60_000, 100))) return fail('Too many searches this hour. Try again later.', 429);
    try {
      const found = await findBusinesses(trade, city, country, userAgent());
      return json({ ...found, sourceName: `OpenStreetMap: ${trade.label}, ${city.name}`.slice(0, 120) });
    } catch (error) {
      await logError('discover', error, s.tenantId);
      return fail('OpenStreetMap is busy. Try again in a few minutes.', 502);
    }
  });
}
