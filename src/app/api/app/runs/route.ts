import { after } from 'next/server';
import { limitsFor } from '@/lib/plans';
import type { Run } from '@/lib/runs';
import { fail, json, planBlock, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { runDueJobs } from '@/lib/server/jobs';
import { audit } from '@/lib/server/ops';
import { pausedMessage } from '@/lib/server/switches';
import { uuid } from '@/lib/validate';

export const maxDuration = 60;

export function GET(req: Request) {
  return withMember(req, 'prospects.read', async (s) => json({ runs: await tenantDb(s.tenantId).rpc<Run[]>('list_runs', { p_limit: 50 }) }));
}

/** Tries the failed checks of a run again, as a new run. */
export function POST(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const blocked = planBlock(s);
    if (blocked) return fail(blocked, 402);
    const paused = await pausedMessage('checks', s.tenantId);
    if (paused) return fail(paused, 503);
    const id = uuid((await readJson(req)).retry);
    if (!id) return fail('Choose a run.');
    const db = tenantDb(s.tenantId);
    const run = await db.one<{ label: string }>('runs', { id: `eq.${id}`, select: 'label' });
    if (!run) return fail('That run was not found.', 404);
    const failed = await db.selectAll<{ prospect_id: string }>('audits', { run_id: `eq.${id}`, status: 'eq.failed', select: 'prospect_id,id' });
    if (!failed.length) return fail('Nothing in that run failed.');
    const result = await db.rpc<{ queued: number; overLimit: number }>('start_check_run', { p_member: s.memberId, p_ids: failed.map((a) => a.prospect_id), p_limit: limitsFor(s.tenant).audits, p_label: `Again: ${run.label.replace(/^Again: /, '')}` });
    if (!result.queued) return fail(result.overLimit ? 'You have used all the website checks in your plan this month.' : 'Those are already being checked again.', result.overLimit ? 402 : 409);
    await audit(s.tenantId, s.memberId, 'run.tried_again', id, { count: result.queued });
    after(() => runDueJobs());
    return json(result);
  });
}

/** Stops what has not started. Finished checks stay. */
export function DELETE(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const id = uuid((await readJson(req)).id);
    if (!id) return fail('Choose a run.');
    if (!(await tenantDb(s.tenantId).rpc<boolean>('cancel_run', { p_run: id }))) return fail('That run was not found or has already ended.', 404);
    await audit(s.tenantId, s.memberId, 'run.cancelled', id);
    return json({ ok: true });
  });
}
