import type { SavedSearch } from '@/lib/runs';
import { fail, json, planBlock, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import { cleanSearch, searchLabel } from '@/lib/server/search';
import { bool, uuid } from '@/lib/validate';

const MAX_SEARCHES = 10;

export function GET(req: Request) {
  return withMember(req, 'prospects.read', async (s) => json({ searches: await tenantDb(s.tenantId).select<SavedSearch>('searches', { select: 'id,label,params,every_days,paused,next_run_at', order: 'created_at.asc' }) }));
}

/** Repeats a search every 7 or 30 days. New businesses are added without a preview, so this needs the same confirmation as an import. */
export function POST(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const blocked = planBlock(s);
    if (blocked) return fail(blocked, 402);
    const body = await readJson(req);
    const params = cleanSearch(body);
    if (typeof params === 'string') return fail(params);
    const every_days = body.every_days === 7 || body.every_days === 30 ? body.every_days : null;
    if (!every_days) return fail('Choose every week or every month.');
    if (body.rightsConfirmed !== true) return fail('Confirm that new businesses may be added without a preview.');
    const db = tenantDb(s.tenantId);
    if ((await db.count('searches')) >= MAX_SEARCHES) return fail(`You can keep up to ${MAX_SEARCHES} repeating searches. Delete one first.`);
    const [row] = await db.insert<{ id: string }>('searches', { params, label: searchLabel(params), every_days, next_run_at: new Date().toISOString(), created_by: s.memberId });
    await audit(s.tenantId, s.memberId, 'search.repeats', row.id, { search: searchLabel(params), every_days });
    return json({ id: row.id });
  });
}

export function PATCH(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const body = await readJson(req);
    const id = uuid(body.id);
    const paused = bool(body.paused);
    if (!id || paused === null) return fail('Choose a search to pause or start.');
    if (!(await tenantDb(s.tenantId).update('searches', { id: `eq.${id}` }, { paused })).length) return fail('That search was not found.', 404);
    await audit(s.tenantId, s.memberId, paused ? 'search.paused' : 'search.started', id);
    return json({ ok: true });
  });
}

export function DELETE(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const id = uuid((await readJson(req)).id);
    if (!id) return fail('Choose a search.');
    await tenantDb(s.tenantId).remove('searches', { id: `eq.${id}` });
    await audit(s.tenantId, s.memberId, 'search.deleted', id);
    return json({ ok: true });
  });
}
