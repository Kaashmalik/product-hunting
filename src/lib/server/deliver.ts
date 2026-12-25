import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Finding } from '@/lib/audit';
import type { Prospect } from '@/lib/types';
import { safeFetch, type SafeFetch } from '@/lib/server/safe-fetch';

/**
 * CRM connectors. The MTK CRM gets a raw lead for review through the same token API as its
 * browser extension (mtk-codex /api/capture/lead); anything else gets a signed webhook.
 */
export type ConnectionKind = 'mtk_crm' | 'webhook';

export function buildPayload(kind: ConnectionKind, deliveryId: string, p: Prospect, findings: Finding[], company: string): Record<string, unknown> {
  const problems = findings.filter((f) => f.status === 'problem').sort((a, b) => b.weight - a.weight);
  if (kind === 'mtk_crm') {
    const need = [
      `Sent from MTK Prospect AI by ${company}.`,
      p.opportunity !== null ? `Opportunity score ${p.opportunity}/100, confidence ${p.confidence}%.` : '',
      p.score_detail?.reasons.length ? `Why: ${p.score_detail.reasons.join(' ')}` : '',
      problems.length ? `Website: ${problems.slice(0, 8).map((f) => f.label).join(', ')}.` : '',
      p.imports ? `Source: ${p.imports.source_name}.` : '',
    ];
    return {
      client_ref: deliveryId,
      save_to: 'raw',
      name: p.name.slice(0, 200),
      company: p.name.slice(0, 200),
      email: p.email ?? '',
      phone: p.phone_e164 ?? '',
      website: p.website ?? '',
      location: [p.city, p.region, p.country].filter(Boolean).join(', ').slice(0, 80),
      need: need.filter(Boolean).join('\n').slice(0, 2000),
    };
  }
  return {
    event: 'prospect.accepted',
    id: deliveryId,
    prospect: { id: p.id, name: p.name, website: p.website, phone: p.phone_e164, email: p.email, industry: p.industry, city: p.city, region: p.region, country: p.country, source: p.imports?.source_name ?? null },
    score: { opportunity: p.opportunity, confidence: p.confidence, reasons: p.score_detail?.reasons ?? [], unknowns: p.score_detail?.unknowns ?? [] },
    findings: problems.map(({ id, label, detail }) => ({ id, label, detail })),
  };
}

/** `t=<seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`. The receiver should refuse old timestamps. */
export function sign(secret: string, body: string, now = Date.now()): string {
  const t = Math.floor(now / 1000);
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
}

/** Checks a signature made by `sign`, no older or newer than five minutes. */
export function signatureOk(secret: string, body: string, header: string | null, now = Date.now()): boolean {
  const [, t, v1] = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header ?? '') ?? [];
  if (!t || Math.abs(now / 1000 - Number(t)) > 300) return false;
  return timingSafeEqual(Buffer.from(v1, 'hex'), createHmac('sha256', secret).update(`${t}.${body}`).digest());
}

/** Names exactly what a person saw in the preview, so nothing else can be sent on that approval. */
export const payloadHash = (payload: Record<string, unknown>) => createHash('sha256').update(JSON.stringify(payload)).digest('hex');

export type DeliveryResult = { ok: boolean; retry: boolean; message: string };

export async function deliver(kind: ConnectionKind, url: string, secret: string, deliveryId: string, payload: Record<string, unknown>, send: SafeFetch = safeFetch): Promise<DeliveryResult> {
  const body = JSON.stringify(payload);
  const target = kind === 'mtk_crm' ? `${new URL(url).origin}/api/capture/lead` : url;
  const res = await send(target, {
    method: 'POST',
    timeoutMs: 15_000,
    maxBytes: 100_000,
    body,
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': deliveryId, ...(kind === 'mtk_crm' ? { Authorization: `Bearer ${secret}` } : { 'X-MTK-Signature': sign(secret, body) }) },
  });
  if (res.status >= 200 && res.status < 300) {
    let repeat = false;
    try {
      repeat = JSON.parse(res.body).repeat === true;
    } catch {}
    return { ok: true, retry: false, message: kind === 'mtk_crm' ? (repeat ? 'Already in Raw leads.' : 'Saved to Raw leads.') : `Accepted (${res.status}).` };
  }
  if (res.status === 401 || res.status === 403) return { ok: false, retry: false, message: 'The CRM refused the token. Check the connection in Settings.' };
  if (res.status >= 300 && res.status < 400) return { ok: false, retry: false, message: 'The address redirects somewhere else. Enter the final address in Settings.' };
  return { ok: false, retry: res.status === 429 || res.status >= 500, message: `The CRM answered with an error (${res.status}).` };
}
