import type { AuditOutcome, Finding } from '@/lib/audit';
import { scoreProspect } from '@/lib/score';
import type { Offer } from '@/lib/types';
import { tenantDb } from '@/lib/server/db';

type Row = { id: string; country: string | null; trade: string | null; phone_e164: string | null; email: string | null; audit_id: string | null };

/** Scores every checked prospect again, after offers changed. */
export async function rescoreAll(tenantId: string): Promise<number> {
  const db = tenantDb(tenantId);
  const [offers, prospects, audits] = await Promise.all([
    db.select<Offer>('offers'),
    db.selectAll<Row>('prospects', { audit_id: 'not.is.null', select: 'id,country,trade,phone_e164,email,audit_id' }),
    db.selectAll<{ id: string; outcome: AuditOutcome; findings: Finding[] }>('audits', { status: 'eq.done', select: 'id,outcome,findings' }),
  ]);
  const byId = new Map(audits.map((a) => [a.id, a]));
  for (let i = 0; i < prospects.length; i += 20) {
    await Promise.all(
      prospects.slice(i, i + 20).map((p) => {
        const a = byId.get(p.audit_id!);
        if (!a) return null;
        const s = scoreProspect(p, a.outcome, a.findings, offers);
        return db.update('prospects', { id: `eq.${p.id}` }, { opportunity: s.opportunity, confidence: s.confidence, score_detail: s.detail });
      }),
    );
  }
  return prospects.length;
}

/** Scores one prospect again after its details changed. Nothing happens until its website was checked. */
export async function scoreAgain(tenantId: string, prospectId: string): Promise<void> {
  const db = tenantDb(tenantId);
  const p = await db.one<Row>('prospects', { id: `eq.${prospectId}`, select: 'id,country,trade,phone_e164,email,audit_id' });
  if (!p?.audit_id) return;
  const [offers, a] = await Promise.all([db.select<Offer>('offers'), db.one<{ outcome: AuditOutcome; findings: Finding[] }>('audits', { id: `eq.${p.audit_id}`, select: 'outcome,findings' })]);
  if (!a) return;
  const s = scoreProspect(p, a.outcome, a.findings, offers);
  await db.update('prospects', { id: `eq.${p.id}` }, { opportunity: s.opportunity, confidence: s.confidence, score_detail: s.detail });
}
