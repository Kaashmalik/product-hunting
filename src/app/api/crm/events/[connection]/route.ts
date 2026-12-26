import { CRM_STAGE_IDS, CRM_STAGES } from '@/lib/crm-events';
import { fail, json, unavailable } from '@/lib/server/api';
import { systemDb, tenantDb } from '@/lib/server/db';
import { signatureOk } from '@/lib/server/deliver';
import { parseKey } from '@/lib/server/mtk-crm';
import { audit, clientIp, LimitsUnavailable, logError, rateLimited } from '@/lib/server/ops';
import { decryptText } from '@/lib/server/secretbox';
import { oneOf, text, uuid } from '@/lib/validate';

/**
 * A CRM reports what happened to a prospect it was sent (docs/WEBHOOK.md). The company comes from
 * the connection whose secret signed the message, never from the message. One answer for every
 * unproven sender, so nobody can learn which connections exist.
 */
export async function POST(req: Request, { params }: { params: Promise<{ connection: string }> }) {
  const id = uuid((await params).connection);
  try {
    if (await rateLimited(`crm-events:${clientIp(req)}`, 60_000, 120)) return fail('Too many events. Send them more slowly.', 429);
    const body = await req.text().catch(() => '');
    const connection = id && body.length <= 10_000 ? await systemDb.one<{ tenant_id: string; kind: string; name: string; secret_enc: string }>('connections', { id: `eq.${id}`, select: 'tenant_id,kind,name,secret_enc' }) : null;
    const saved = connection ? decryptText(connection.secret_enc) : null;
    // An MTK CRM key is an id and a secret; only the secret signs.
    const secret = connection?.kind === 'mtk_crm' ? parseKey(saved)?.secret : saved;
    if (!connection || !secret || !signatureOk(secret, body, req.headers.get('x-mtk-signature'))) return fail('The signature is missing, wrong or too old.', 401);

    let event: Record<string, unknown> = {};
    try {
      event = JSON.parse(body) ?? {};
    } catch {}
    const eventId = text(event.eventId, 120);
    const prospectId = uuid(event.prospectId);
    const stage = oneOf(event.stage, CRM_STAGE_IDS);
    const at = typeof event.occurredAt === 'string' ? Date.parse(event.occurredAt) : NaN;
    if (!eventId) return fail('Send eventId, up to 120 characters.');
    if (!prospectId) return fail('Send prospectId, as we sent it to you.');
    if (event.event === 'do_not_contact') {
      const result = await tenantDb(connection.tenant_id).rpc<'saved' | 'repeat' | 'unknown'>('suppress_from_crm', { p_connection: id, p_prospect: prospectId });
      // Unknown means deleted here since. Nothing is left to stop, so the CRM need not ask again.
      return json({ ok: true, repeat: result === 'repeat', known: result !== 'unknown' });
    }
    if (!stage) return fail(`Send stage: ${CRM_STAGE_IDS.join(', ')}.`);
    if (Number.isNaN(at) || at > Date.now() + 300_000) return fail('Send occurredAt as an ISO date that is not in the future.');
    const result = await tenantDb(connection.tenant_id).rpc<'saved' | 'repeat' | 'unknown'>('record_crm_event', { p_connection: id, p_prospect: prospectId, p_event: eventId, p_stage: stage, p_outcome: CRM_STAGES[stage].outcome, p_at: new Date(at).toISOString() });
    if (result === 'unknown') return fail('That prospect was not sent to this CRM.', 404);
    if (result === 'saved') await audit(connection.tenant_id, 'system', 'crm.stage_reported', prospectId, { from: connection.name, stage });
    return json({ ok: true, repeat: result === 'repeat' });
  } catch (error) {
    if (error instanceof LimitsUnavailable) return unavailable();
    await logError('crm event', error);
    return fail('Something went wrong. Send it again.', 500);
  }
}
