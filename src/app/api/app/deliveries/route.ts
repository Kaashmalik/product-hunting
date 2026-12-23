import { randomUUID } from 'node:crypto';
import { after } from 'next/server';
import type { Finding } from '@/lib/audit';
import { fail, json, planBlock, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { buildPayload } from '@/lib/server/deliver';
import { runDueJobs } from '@/lib/server/jobs';
import { audit } from '@/lib/server/ops';
import type { Connection, Prospect } from '@/lib/types';
import { uuid } from '@/lib/validate';

export const maxDuration = 60;

/** Sends an accepted prospect to a CRM. `dryRun: true` returns exactly what would be sent. */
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
    if (existing && existing.status !== 'failed') return fail(existing.status === 'sent' ? `Already sent to ${connection.name}.` : `Already on its way to ${connection.name}.`, 409);
    const checked = p.audit_id ? await db.one<{ findings: Finding[] }>('audits', { id: `eq.${p.audit_id}`, select: 'findings' }) : null;
    // A retry keeps its id, so the CRM can tell it is the same lead.
    const id = existing?.id ?? randomUUID();
    const payload = buildPayload(connection.kind, id, p, checked?.findings ?? [], s.tenant.name);
    if (body.dryRun === true) return json({ payload });

    // Only one of two simultaneous clicks gets a row back.
    const rows = existing
      ? await db.update('deliveries', { id: `eq.${id}`, status: 'eq.failed' }, { status: 'pending', payload, message: null, sent_by: s.memberId })
      : await db.insert('deliveries', { id, connection_id: connectionId, prospect_id: prospectId, payload, sent_by: s.memberId }, { onConflict: 'tenant_id,connection_id,prospect_id', ignoreDuplicates: true });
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
