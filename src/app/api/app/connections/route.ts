import { fail, json, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { mtkCrmOn, parseKey } from '@/lib/server/mtk-crm';
import { audit } from '@/lib/server/ops';
import { publicUrl, SafeFetchError } from '@/lib/server/safe-fetch';
import { encryptText } from '@/lib/server/secretbox';
import { newToken } from '@/lib/server/session';
import type { Connection } from '@/lib/types';
import { oneOf, text, uuid } from '@/lib/validate';

const BAD_KEY = 'Paste the whole key from your MTK CRM. It starts with mtkpa_ and is made there under Settings, MTK Prospect AI.';

export function GET(req: Request) {
  return withMember(req, 'settings.manage', async (s) => {
    const db = tenantDb(s.tenantId);
    const [connections, waiting] = await Promise.all([
      db.select<Connection>('connections', { select: 'id,kind,name,url,created_at', order: 'created_at.asc' }),
      db.select<{ connection_id: string }>('crm_notices', { sent_at: 'is.null', select: 'connection_id', limit: 1000 }),
    ]);
    return json({ mtkCrmOn: mtkCrmOn(), connections: connections.map((c) => ({ ...c, waiting: waiting.filter((n) => n.connection_id === c.id).length })) });
  });
}

/** Adds an MTK CRM (address and key) or a webhook. A webhook's signing secret is shown once, here. */
export function POST(req: Request) {
  return withMember(req, 'settings.manage', async (s) => {
    const body = await readJson(req);
    const kind = oneOf(body.kind, ['mtk_crm', 'webhook'] as const);
    const name = text(body.name, 80, 2);
    if (!kind) return fail('Choose the kind of connection.');
    if (!name) return fail('Enter a name of 2 to 80 characters.');
    let url: string;
    try {
      const parsed = publicUrl(text(body.url, 500) ?? '');
      url = kind === 'mtk_crm' ? parsed.origin : parsed.href;
    } catch (error) {
      if (error instanceof SafeFetchError) return fail('Enter the full public address, starting with https://');
      throw error;
    }
    const given = text(body.token, 300, 16);
    if (kind === 'mtk_crm' && !parseKey(given)) return fail(BAD_KEY);
    const secret = kind === 'mtk_crm' ? given! : newToken();
    const db = tenantDb(s.tenantId);
    if ((await db.count('connections')) >= 10) return fail('You can keep up to 10 connections. Delete one first.');
    const [row] = await db.insert<{ id: string }>('connections', { kind, name, url, secret_enc: encryptText(secret) });
    await audit(s.tenantId, s.memberId, 'connection.added', row.id, { kind, name });
    return json({ id: row.id, ...(kind === 'webhook' ? { signingSecret: secret } : {}) });
  });
}

/** Replaces the key of an MTK CRM, after making a new one there. The old one works there for 24 more hours. */
export function PATCH(req: Request) {
  return withMember(req, 'settings.manage', async (s) => {
    const body = await readJson(req);
    const id = uuid(body.id);
    const given = text(body.token, 300, 16);
    if (!id) return fail('Choose a connection.');
    if (!parseKey(given)) return fail(BAD_KEY);
    const rows = await tenantDb(s.tenantId).update('connections', { id: `eq.${id}`, kind: 'eq.mtk_crm' }, { secret_enc: encryptText(given!) });
    if (!rows.length) return fail('That connection was not found.', 404);
    await audit(s.tenantId, s.memberId, 'connection.key_changed', id);
    return json({ ok: true });
  });
}

/** Also deletes its delivery records; leads already in the CRM stay there. */
export function DELETE(req: Request) {
  return withMember(req, 'settings.manage', async (s) => {
    const id = uuid((await readJson(req)).id);
    if (!id) return fail('Choose a connection.');
    await tenantDb(s.tenantId).remove('connections', { id: `eq.${id}` });
    await audit(s.tenantId, s.memberId, 'connection.deleted', id);
    return json({ ok: true });
  });
}
