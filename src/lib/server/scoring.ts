import { contradicted, type AuditOutcome, type Finding, type WebsiteSearch } from '@/lib/audit';
import { scoreProspect } from '@/lib/score';
import type { Offer } from '@/lib/types';
import { tenantDb } from '@/lib/server/db';

type Checked = { outcome: AuditOutcome; findings: Finding[]; searches: WebsiteSearch[] };
type Row = { id: string; country: string | null; trade: string | null; phone_e164: string | null; email: string | null; audit_id: string | null };

/** Scores every checked prospect again, after offers changed. */
export async function rescoreAll(tenantId: string): Promise<number> {
  const db = tenantDb(tenantId);
  const [offers, prospects, audits] = await Promise.all([
    db.select<Offer>('offers'),
    db.selectAll<Row>('prospects', { audit_id: 'not.is.null', select: 'id,country,trade,phone_e164,email,audit_id' }),
    db.selectAll<Checked & { id: string }>('audits', { status: 'eq.done', select: 'id,outcome,findings,searches' }),
  ]);
  const byId = new Map(audits.map((a) => [a.id, a]));
  for (let i = 0; i < prospects.length; i += 20) {
    await Promise.all(
      prospects.slice(i, i + 20).map((p) => {
        const a = byId.get(p.audit_id!);
        if (!a) return null;
        const s = scoreProspect(p, a.outcome, a.findings, offers, a.searches.at(-1));
        return db.update('prospects', { id: `eq.${p.id}` }, { opportunity: s.opportunity, confidence: s.confidence, score_detail: s.detail });
      }),
    );
  }
  return prospects.length;
}

/** Scores one prospect again after its details changed. Nothing happens until its website was checked. True when it has to be checked again. */
export async function scoreAgain(tenantId: string, prospectId: string): Promise<boolean> {
  const db = tenantDb(tenantId);
  const p = await db.one<Row>('prospects', { id: `eq.${prospectId}`, select: 'id,country,trade,phone_e164,email,audit_id' });
  if (!p?.audit_id) return false;
  const [offers, a] = await Promise.all([db.select<Offer>('offers'), db.one<Checked>('audits', { id: `eq.${p.audit_id}`, select: 'outcome,findings,searches' })]);
  if (!a) return false;
  // Their own email domain suggests a website, so the search no longer settles it: look again.
  if (contradicted(a.outcome, a.searches, p.email)) {
    await db.update('prospects', { id: `eq.${p.id}` }, { audit_id: null, audited_at: null, opportunity: null, confidence: null, score_detail: null });
    return true;
  }
  const s = scoreProspect(p, a.outcome, a.findings, offers, a.searches.at(-1));
  await db.update('prospects', { id: `eq.${p.id}` }, { opportunity: s.opportunity, confidence: s.confidence, score_detail: s.detail });
  return false;
}
