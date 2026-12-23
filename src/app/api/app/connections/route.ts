import { fail, json, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import { publicUrl, SafeFetchError } from '@/lib/server/safe-fetch';
import { encryptText } from '@/lib/server/secretbox';
import { newToken } from '@/lib/server/session';
import type { Connection } from '@/lib/types';
import { oneOf, text, uuid } from '@/lib/validate';

export function GET(req: Request) {
  return withMember(req, 'settings.manage', async (s) => json({ connections: await tenantDb(s.tenantId).select<Connection>('connections', { select: 'id,kind,name,url,created_at', order: 'created_at.asc' }) }));
}

/** Adds an MTK CRM (address and token) or a webhook. A webhook's signing secret is shown once, here. */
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
    if (kind === 'mtk_crm' && !given) return fail('Paste the capture token from your MTK CRM.');
    const secret = kind === 'mtk_crm' ? given! : newToken();
    const db = tenantDb(s.tenantId);
    if ((await db.count('connections')) >= 10) return fail('You can keep up to 10 connections. Delete one first.');
    const [row] = await db.insert<{ id: string }>('connections', { kind, name, url, secret_enc: encryptText(secret) });
    await audit(s.tenantId, s.memberId, 'connection.added', row.id, { kind, name });
    return json({ id: row.id, ...(kind === 'webhook' ? { signingSecret: secret } : {}) });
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
