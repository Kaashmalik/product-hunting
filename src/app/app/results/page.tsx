import { AUDIT_LABELS } from '@/components/prospects/labels';
import { Card, Chip, PageHeader } from '@/components/ui';
import type { AuditOutcome } from '@/lib/audit';
import { funnel, REVIEW_GATE, reviewQuality } from '@/lib/pilot';
import { COUNTRIES, type Country } from '@/lib/places';
import { HIGH_SCORE } from '@/lib/score';
import { tenantDb } from '@/lib/server/db';
import { requirePageSession } from '@/lib/server/session';
import type { Outcome, Review } from '@/lib/types';

const countryName = (c: string | null) => (c && c in COUNTRIES ? COUNTRIES[c as Country].name : (c ?? 'Unknown'));

/** Is it working? Website checks, agreement with the score, and what came of it, per market. */
export default async function ResultsPage() {
  const s = await requirePageSession('prospects.read');
  const db = tenantDb(s.tenantId);
  const [reviews, audits, accepted] = await Promise.all([
    db.selectAll<Review>('reviews', { select: 'id,prospect_id,decision,opportunity,country,created_at', order: 'created_at.desc,id.desc' }),
    db.selectAll<{ prospect_id: string; outcome: AuditOutcome | null; status: string; prospects: { country: string | null } | null }>('audits', { status: 'in.(done,failed)', select: 'id,prospect_id,outcome,status,prospects(country)', order: 'created_at.desc,id.desc' }),
    db.selectAll<{ outcome: Outcome }>('prospects', { status: 'eq.qualified', select: 'id,outcome' }),
  ]);
  const quality = reviewQuality(reviews);
  const f = funnel(accepted.map((p) => p.outcome));
  const latest = new Map<string, (typeof audits)[number]>();
  for (const a of audits) if (!latest.has(a.prospect_id)) latest.set(a.prospect_id, a);
  const markets = new Map<string, Record<string, number>>();
  for (const a of latest.values()) {
    const row = markets.get(countryName(a.prospects?.country ?? null)) ?? {};
    const key = a.outcome ? AUDIT_LABELS[a.outcome] : 'Did not finish';
    row[key] = (row[key] ?? 0) + 1;
    markets.set(countryName(a.prospects?.country ?? null), row);
  }
  const th = 'py-2 pe-4 text-start font-semibold';
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
      <PageHeader title="Results" description="Whether the scores can be trusted, and whether they win work." />
      <Card title="From accepted to won">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-5">
          {([['Accepted', accepted.length], ['Contacted', f.contacted], ['Replied', f.replied], ['Meetings', f.meeting], ['Won', f.won]] as const).map(([label, n]) => (
            <div key={label}>
              <dt className="text-xs text-fg-subtle">{label}</dt>
              <dd className="font-display text-3xl font-bold">{n}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Card title="Do people agree with high scores?">
        <p className="mb-3 text-sm text-fg-muted">
          A market is ready when at least {REVIEW_GATE.reviews} prospects are reviewed and people accept {REVIEW_GATE.agreement}% or more of those scored {HIGH_SCORE} and up.
        </p>
        {quality.length === 0 ? (
          <p className="text-sm text-fg-muted">No reviews yet.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-fg-subtle">
                <tr>
                  {['Market', 'Reviewed', 'High scores', 'Accepted', 'Agreement', ''].map((h) => (
                    <th key={h || 'state'} className={th}>
                      {h || <span className="sr-only">Ready</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {quality.map((m) => (
                  <tr key={m.country}>
                    <td className="py-2 pe-4 font-medium">{countryName(m.country)}</td>
                    <td className="py-2 pe-4">{m.reviews}</td>
                    <td className="py-2 pe-4">{m.high}</td>
                    <td className="py-2 pe-4">{m.agreed}</td>
                    <td className="py-2 pe-4">{m.agreement === null ? '—' : `${m.agreement}%`}</td>
                    <td className="py-2">
                      <Chip tone={m.passed ? 'brand' : 'neutral'}>{m.passed ? 'Ready' : 'Not yet'}</Chip>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title="Website checks">
        {markets.size === 0 ? (
          <p className="text-sm text-fg-muted">No websites checked yet.</p>
        ) : (
          <ul className="space-y-3 text-sm">
            {[...markets].map(([market, counts]) => (
              <li key={market}>
                <span className="font-medium">
                  {market}: {Object.values(counts).reduce((a, b) => a + b, 0)}
                </span>
                <span className="mt-1 flex flex-wrap gap-1.5">
                  {Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, n]) => (
                    <Chip key={k}>
                      {k}: {n}
                    </Chip>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
