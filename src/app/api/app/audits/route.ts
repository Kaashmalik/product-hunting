import { after } from 'next/server';
import { limitsFor } from '@/lib/plans';
import { fail, json, planBlock, readJson, SUPPRESSED, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { runDueJobs } from '@/lib/server/jobs';
import { audit, rateLimited } from '@/lib/server/ops';
import { pausedMessage } from '@/lib/server/switches';
import { uuid } from '@/lib/validate';

export const maxDuration = 60;

/** How many checks are waiting, and how many the plan still allows this month. */
export function GET(req: Request) {
  return withMember(req, 'prospects.read', async (s) => {
    const db = tenantDb(s.tenantId);
    const now = new Date();
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
    const [waiting, used] = await Promise.all([db.count('audits', { status: 'eq.queued' }), db.count('audits', { created_at: `gte.${month}`, status: 'neq.cancelled' })]);
    const limit = limitsFor(s.tenant).audits;
    return json({ waiting, used, limit, left: Math.max(0, limit - used) });
  });
}

/** Queues website checks: `ids` for chosen prospects, or `unchecked: true` for the next ones never checked. */
export function POST(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const blocked = planBlock(s);
    if (blocked) return fail(blocked, 402);
    const paused = await pausedMessage('checks', s.tenantId);
    if (paused) return fail(paused, 503);
    if (await rateLimited(`audits:${s.tenantId}`, 60 * 60_000, 200)) return fail('Too many requests this hour. Wait a while and try again.', 429);
    const body = await readJson(req);
    const db = tenantDb(s.tenantId);
    let ids: string[];
    if (body.unchecked === true) {
      ids = (await db.select<{ id: string }>('prospects', { audited_at: 'is.null', status: 'neq.rejected', select: 'id', order: 'created_at.asc,id.asc', limit: 500 })).map((p) => p.id);
      if (!ids.length) return fail('Every prospect has been checked.');
    } else {
      ids = Array.isArray(body.ids) ? body.ids.slice(0, 500).flatMap((v) => uuid(v) ?? []) : [];
      if (!ids.length) return fail('Choose at least one prospect.');
    }
    const result = await db.rpc<{ queued: number; overLimit: number; suppressed: number; left: number; runId?: string }>('start_check_run', { p_member: s.memberId, p_ids: ids, p_limit: limitsFor(s.tenant).audits, p_label: body.unchecked === true ? 'All unchecked prospects' : ids.length === 1 ? 'One prospect' : `${ids.length} chosen prospects` });
    if (!result.queued && result.overLimit) return fail('You have used all the website checks in your plan this month.', 402);
    if (!result.queued && result.suppressed) return fail(SUPPRESSED, 409);
    if (result.queued) {
      await audit(s.tenantId, s.memberId, 'websites.check_requested', undefined, { count: result.queued });
      after(() => runDueJobs());
    }
    return json(result);
  });
}
