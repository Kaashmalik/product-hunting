import { systemDb } from '@/lib/server/db';
import { crmBusiness, sign, type DeliveryResult } from '@/lib/server/deliver';
import { safeFetch, SafeFetchError, type SafeFetch } from '@/lib/server/safe-fetch';
import { decryptText } from '@/lib/server/secretbox';
import { pausedMessage } from '@/lib/server/switches';

/**
 * The MTK CRM connection. Its endpoint checks the CRM's own do-not-contact list and saves the lead in
 * one step, and answers with an outcome we know. Contract: docs/PROSPECT_AI.md in the mtk-codex
 * repository, src/lib/prospect-ai.ts there. Change both together.
 */

/** Off unless the owner turns it on. */
export const mtkCrmOn = () => (process.env.MTK_CRM_SENDING ?? '').trim() === 'on';

/** The key made in the CRM under Settings: which connection there, and its secret. */
export function parseKey(key: string | null): { id: string; secret: string } | null {
  const [, id, secret] = /^mtkpa_([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/.exec(key ?? '') ?? [];
  return id ? { id, secret } : null;
}

type Answer = { status: number; outcome: string | null };
async function post(url: string, key: { id: string; secret: string }, message: Record<string, unknown>, reference: string, send: SafeFetch): Promise<Answer> {
  const body = JSON.stringify(message);
  const res = await send(`${new URL(url).origin}/api/integrations/prospect-ai`, {
    method: 'POST',
    timeoutMs: 15_000,
    maxBytes: 20_000,
    body,
    headers: { 'Content-Type': 'application/json', 'X-MTK-Integration': key.id, 'X-MTK-Signature': sign(key.secret, body) },
  });
  let answer: Record<string, unknown> = {};
  try {
    answer = JSON.parse(res.body) ?? {};
  } catch {}
  // Only an answer to this very message counts.
  return { status: res.status, outcome: res.status === 200 && answer.version === 2 && answer.reference === reference && typeof answer.outcome === 'string' ? answer.outcome : null };
}

const SENT: Record<string, string> = { saved: 'Saved to Raw leads.', repeat: 'Already in the CRM.', known: 'Already in the CRM as another lead.' };

export type LeadResult = DeliveryResult & { doNotContact?: true };

/** Sends one lead. Only an outcome we know counts as sent; every doubt is "not sent". */
export async function sendLead(url: string, key: { id: string; secret: string }, deliveryId: string, payload: Record<string, unknown>, send: SafeFetch = safeFetch): Promise<LeadResult> {
  const { status, outcome } = await post(url, key, payload, deliveryId, send);
  if (outcome && Object.hasOwn(SENT, outcome)) return { ok: true, retry: false, message: SENT[outcome] };
  if (outcome === 'do_not_contact') return { ok: false, retry: false, doNotContact: true, message: 'Not sent: the CRM has them on its do-not-contact list.' };
  if (status === 401) return { ok: false, retry: false, message: 'Not sent: the CRM refused the key. Paste a new one in Settings.' };
  if (status === 429 || status >= 500) return { ok: false, retry: true, message: 'Not sent: the CRM could not check its do-not-contact list just now.' };
  return { ok: false, retry: false, message: status === 200 ? 'Not sent: the CRM gave an answer we do not know. It may need an update.' : `Not sent: the CRM refused it (${status}).` };
}

type Notice = { id: string; tenant_id: string; connection_id: string; prospect_id: string; business: Parameters<typeof crmBusiness>[0]; attempts: number; version: number; connections: { url: string; secret_enc: string } };

/** True when the CRM has this mark now. */
async function sendNotice(n: Notice, callback: string, send: SafeFetch): Promise<boolean> {
  let problem = 'The saved key cannot be used.';
  const key = parseKey(decryptText(n.connections.secret_enc));
  if (key) {
    try {
      const { status, outcome } = await post(n.connections.url, key, { version: 2, type: 'do_not_contact', noticeId: n.id, prospectId: n.prospect_id, callback, business: crmBusiness(n.business) }, n.id, send);
      problem = outcome === 'marked' ? '' : `The CRM answered ${status}.`;
    } catch (error) {
      if (!(error instanceof SafeFetchError)) throw error;
      problem = error.message;
    }
  }
  const attempts = n.attempts + 1;
  // Only the version that was sent: a newer one for the same business still has to go.
  await systemDb.update(
    'crm_notices',
    { id: `eq.${n.id}`, tenant_id: `eq.${n.tenant_id}`, version: `eq.${n.version}` },
    problem ? { attempts, last_error: problem, next_try_at: new Date(Date.now() + Math.min(2 ** attempts, 60) * 60_000).toISOString() } : { attempts, last_error: null, sent_at: new Date().toISOString(), business: null },
  );
  return !problem;
}

export const eventsPath = (connectionId: string) => `/api/crm/events/${connectionId}`;

/**
 * Tells CRMs who asked not to be contacted: what is due, or everything waiting for one connection
 * before a lead goes to it. Returns whether nothing is left waiting there.
 */
export async function sendNotices(link: (path: string) => string, connection?: { tenantId: string; id: string }, send: SafeFetch = safeFetch, budgetMs = 20_000): Promise<{ sent: number; done: boolean }> {
  if (!mtkCrmOn()) return { sent: 0, done: false };
  const stopAt = Date.now() + budgetMs;
  const rows = await systemDb.select<Notice>('crm_notices', {
    sent_at: 'is.null',
    ...(connection ? { tenant_id: `eq.${connection.tenantId}`, connection_id: `eq.${connection.id}` } : { next_try_at: `lte.${new Date().toISOString()}` }),
    select: 'id,tenant_id,connection_id,prospect_id,business,attempts,version,connections(url,secret_enc)',
    order: 'next_try_at.asc',
    limit: 40,
  });
  const stopped = new Set<string>();
  const paused = new Map<string, boolean>();
  let sent = 0;
  for (const n of rows) {
    if (Date.now() > stopAt) break;
    if (stopped.has(n.connection_id)) continue;
    if (!paused.has(n.tenant_id)) paused.set(n.tenant_id, Boolean(await pausedMessage('crm', n.tenant_id)));
    if (paused.get(n.tenant_id)) continue;
    if (await sendNotice(n, link(eventsPath(n.connection_id)), send)) sent += 1;
    else stopped.add(n.connection_id); // The others for it would wait for the same answer.
  }
  return { sent, done: sent === rows.length && rows.length < 40 };
}
