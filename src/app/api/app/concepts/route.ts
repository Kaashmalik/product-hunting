import { cleanConcept, CONCEPT_DAYS } from '@/lib/concept';
import { fail, isSuppressed, json, planBlock, readJson, SUPPRESSED, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import { encryptText } from '@/lib/server/secretbox';
import { pausedMessage } from '@/lib/server/switches';
import { hashToken, newToken } from '@/lib/server/session';
import { uuid } from '@/lib/validate';

/** Creates a private concept page: a hard-to-guess link that ends by itself. */
export function POST(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const blocked = planBlock(s);
    if (blocked) return fail(blocked, 402);
    const paused = await pausedMessage('concepts', s.tenantId);
    if (paused) return fail(paused, 503);
    const body = await readJson(req);
    const id = uuid(body.prospectId);
    const content = cleanConcept(body);
    if (!id) return fail('Choose a prospect.');
    if (typeof content === 'string') return fail(content);
    const db = tenantDb(s.tenantId);
    const p = await db.one<{ status: string }>('prospects', { id: `eq.${id}`, select: 'status' });
    if (!p) return fail('That prospect was not found.', 404);
    if (p.status !== 'qualified') return fail('Accept the prospect before making a concept page.', 409);
    if (await isSuppressed(s, id)) return fail(SUPPRESSED, 409);
    const token = newToken();
    const [row] = await db.insert<{ id: string }>('concepts', { prospect_id: id, content, token_hash: hashToken(token), token_enc: encryptText(token), created_by: s.memberId, expires_at: new Date(Date.now() + CONCEPT_DAYS * 86_400_000).toISOString() });
    await audit(s.tenantId, s.memberId, 'concept.created', id);
    return json({ id: row.id, path: `/c/${token}` });
  });
}

/** Turns a link off for good. */
export function DELETE(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const id = uuid((await readJson(req)).id);
    if (!id) return fail('Choose a concept page.');
    const rows = await tenantDb(s.tenantId).update('concepts', { id: `eq.${id}`, revoked_at: 'is.null' }, { revoked_at: new Date().toISOString() });
    if (!rows.length) return fail('That link was not found or is already off.', 404);
    await audit(s.tenantId, s.memberId, 'concept.turned_off', id);
    return json({ ok: true });
  });
}
