import { fail, json, planBlock, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { logError, rateLimited } from '@/lib/server/ops';
import { cleanSearch, runSearch, searchLabel } from '@/lib/server/search';
import { pausedMessage } from '@/lib/server/switches';

export const maxDuration = 60;

/** Looks up one trade in one city on OpenStreetMap. Returns a CSV that goes through the normal import preview. */
export function POST(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const blocked = planBlock(s);
    if (blocked) return fail(blocked, 402);
    const params = cleanSearch(await readJson(req));
    if (typeof params === 'string') return fail(params);
    const paused = await pausedMessage('search', s.tenantId);
    if (paused) return fail(paused, 503);
    // The search server is shared with the whole world: be polite, per company and in total.
    if ((await rateLimited(`discover:${s.tenantId}`, 60 * 60_000, 20)) || (await rateLimited('discover', 60 * 60_000, 100))) return fail('Too many searches this hour. Try again later.', 429);
    const label = searchLabel(params);
    const record = (row: Record<string, unknown>) => tenantDb(s.tenantId).insert('runs', { kind: 'search', label, params, created_by: s.memberId, ended_at: new Date().toISOString(), ...row });
    try {
      const found = await runSearch(params);
      await record({ state: 'succeeded', found: found.count, message: 'Shown for review before importing.' });
      return json({ ...found, sourceName: `OpenStreetMap: ${label}`.slice(0, 120) });
    } catch (error) {
      await logError('discover', error, s.tenantId);
      await record({ state: 'failed', message: 'OpenStreetMap was busy.' });
      return fail('OpenStreetMap is busy. Try again in a few minutes.', 502);
    }
  });
}
