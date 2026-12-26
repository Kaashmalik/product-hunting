import { randomUUID } from 'node:crypto';
import { after } from 'next/server';
import type { Finding } from '@/lib/audit';
import { MTK_CRM_OFF } from '@/lib/crm-events';
import { fail, isSuppressed, json, planBlock, readJson, SUPPRESSED, withMember } from '@/lib/server/api';
import { DbError, tenantDb } from '@/lib/server/db';
import { buildPayload, payloadHash } from '@/lib/server/deliver';
import { eventsPath, mtkCrmOn } from '@/lib/server/mtk-crm';
import { runDueJobs } from '@/lib/server/jobs';
import { audit } from '@/lib/server/ops';
import { linkTo } from '@/lib/server/site';
import { pausedMessage } from '@/lib/server/switches';
import type { Connection, Prospect } from '@/lib/types';
import { uuid } from '@/lib/validate';

export const maxDuration = 60;

/** Sends an accepted prospect to a CRM. `dryRun: true` returns exactly what would be sent, and the hash that must come back to send it. */
export function POST(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const blocked = planBlock(s);
    if (blocked) return fail(blocked, 402);
    const body = await readJson(req);
    const [prospectId, connectionId] = [uuid(body.prospectId), uuid(body.connectionId)];
    if (!prospectId) return fail('Choose a prospect.');
    if (!connectionId) return fail('Choose where to send it.');
    const db = tenantDb(s.tenantId);
    const [p, connection, existing] = await Promise.all([
      db.one<Prospect>('prospects', { id: `eq.${prospectId}`, select: '*,imports(source_name,source_kind)' }),
      db.one<Connection>('connections', { id: `eq.${connectionId}`, select: 'id,kind,name' }),
      db.one<{ id: string; status: string }>('deliveries', { prospect_id: `eq.${prospectId}`, connection_id: `eq.${connectionId}`, select: 'id,status' }),
    ]);
    if (!p) return fail('That prospect was not found.', 404);
    if (!connection) return fail('That connection was not found.', 404);
    if (p.status !== 'qualified') return fail('Accept the prospect before sending it.', 409);
    if (await isSuppressed(s, prospectId)) return fail(SUPPRESSED, 409);
    if (existing && existing.status !== 'failed') return fail(existing.status === 'sent' ? `Already sent to ${connection.name}.` : `Already on its way to ${connection.name}.`, 409);
    const checked = p.audit_id ? await db.one<{ findings: Finding[] }>('audits', { id: `eq.${p.audit_id}`, select: 'findings' }) : null;
    // A retry keeps its id, so the CRM can tell it is the same lead. The preview gives a new send its id, so both have the same content.
    const id = existing?.id ?? uuid(body.sendId) ?? randomUUID();
    const payload = buildPayload(connection.kind, id, p, checked?.findings ?? [], s.tenant.name, linkTo(eventsPath(connection.id)));
    const hash = payloadHash(payload);
    if (body.dryRun === true) return json({ payload, hash, sendId: id });
    if (body.hash !== hash) return fail('This prospect changed since the preview. Preview it again before sending.', 409);
    if (connection.kind === 'mtk_crm' && !mtkCrmOn()) return fail(MTK_CRM_OFF, 503);
    const paused = await pausedMessage('crm', s.tenantId);
    if (paused) return fail(paused, 503);

    // Only one of two simultaneous clicks gets a row back.
    const rows = existing
      ? await db.update('deliveries', { id: `eq.${id}`, status: 'eq.failed' }, { status: 'pending', payload, message: null, sent_by: s.memberId })
      : await db.insert('deliveries', { id, connection_id: connectionId, prospect_id: prospectId, payload, sent_by: s.memberId }, { onConflict: 'tenant_id,connection_id,prospect_id', ignoreDuplicates: true }).catch((error) => {
          // Both clicks carry the id from the same preview, and Postgres may notice that one first.
          if (error instanceof DbError && error.status === 409) return [];
          throw error;
        });
    if (!rows.length) return fail(`Already on its way to ${connection.name}.`, 409);
    try {
      await db.insert('jobs', { kind: 'delivery', target_id: id });
    } catch (error) {
      await db.update('deliveries', { id: `eq.${id}` }, { status: 'failed', message: 'This could not be queued. Send it again.' });
      throw error;
    }
    await audit(s.tenantId, s.memberId, 'prospect.sent', prospectId, { to: connection.name });
    after(() => runDueJobs());
    return json({ id });
  });
}
