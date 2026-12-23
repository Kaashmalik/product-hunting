'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import ConceptCard from '@/components/prospects/ConceptCard';
import DraftCard from '@/components/prospects/DraftCard';
import { AUDIT_LABELS, OUTCOME_LABELS, STATUS_LABELS, when } from '@/components/prospects/labels';
import { api, Button, Card, Chip, ErrorText, Field, Input, PageHeader, Select, Skeleton } from '@/components/ui';
import type { Finding } from '@/lib/audit';
import { MARKETS } from '@/lib/markets';
import { COUNTRIES, COUNTRY_CODES } from '@/lib/places';
import { HIGH_SCORE } from '@/lib/score';
import { OUTCOMES, REVIEW_REASONS, type Prospect, type ProspectDetails } from '@/lib/types';
import { oneOf } from '@/lib/validate';

/** One prospect from evidence to outcome: score, website check, decision, CRM, draft, concept page. */
export default function ProspectView({ id, canEdit, canSetUp, address }: { id: string; canEdit: boolean; canSetUp: boolean; address: string | null }) {
  const [d, setD] = useState<ProspectDetails | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api<ProspectDetails>(`/api/app/prospects/details?id=${id}`)
        .then(setD)
        .catch((e: Error) => setError(e.message)),
    [id],
  );
  useEffect(() => {
    load();
  }, [load]);
  const moving = Boolean(d && (d.checking || d.deliveries.some((x) => x.status === 'pending')));
  useEffect(() => {
    if (!moving) return;
    const t = setTimeout(load, 3000);
    return () => clearTimeout(t);
  }, [moving, d, load]);

  /** Runs one action, then shows the new state. Returns false when it failed. */
  async function act(path: string, method: 'POST' | 'PATCH' | 'DELETE', json: unknown): Promise<boolean> {
    setError(null);
    try {
      await api(path, { method, json });
      await load();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }

  if (!d) return error ? <ErrorText message={error} /> : <Skeleton rows={8} />;
  const p = d.prospect;
  const country = oneOf(p.country, COUNTRY_CODES);
  return (
    <>
      <Link href="/app/prospects" className="text-sm text-fg-muted hover:text-fg">
        ← All prospects
      </Link>
      <PageHeader
        title={p.name}
        description={[p.industry, [p.address, p.city, p.region].filter(Boolean).join(', '), country ? COUNTRIES[country].name : p.country].filter(Boolean).join(' · ')}
        actions={<Chip tone={p.status === 'qualified' ? 'brand' : p.status === 'rejected' ? 'attention' : 'neutral'}>{STATUS_LABELS[p.status]}</Chip>}
      />
      <ErrorText message={error} />
      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <div className="min-w-0 space-y-6">
          <ScoreCard p={p} />
          <WebsiteCard d={d} canEdit={canEdit} onCheck={() => act('/api/app/audits', 'POST', { ids: [p.id] })} />
          {p.status !== 'rejected' && <DraftCard d={d} canEdit={canEdit} address={address} reload={load} />}
          {p.status === 'qualified' && <ConceptCard d={d} canEdit={canEdit} act={act} />}
        </div>
        <div className="min-w-0 space-y-6">
          <Card title="Contact">
            <dl className="space-y-2 text-sm">
              <Line label="Phone">{p.phone_e164 && <a href={`tel:${p.phone_e164}`}>{p.phone_e164}</a>}</Line>
              <Line label="Email">{p.email && <a href={`mailto:${p.email}`}>{p.email}</a>}</Line>
              <Line label="Website">
                {p.website && (
                  <a href={p.website} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-brand hover:underline">
                    {p.website}
                  </a>
                )}
              </Line>
              <Line label="Source">
                {p.imports?.source_name}
                {p.imports?.source_kind === 'openstreetmap' && ' (© OpenStreetMap contributors)'}
              </Line>
            </dl>
            {country && (
              <p className="mt-4 rounded-xl bg-muted/50 p-3 text-xs text-fg-muted">
                <strong>Before you write to a business in {COUNTRIES[country].name}:</strong> {MARKETS[country].contactNote} This is a reminder, not legal advice.
              </p>
            )}
          </Card>
          <ReviewCard d={d} canEdit={canEdit} act={act} />
          {p.status === 'qualified' && <CrmCard d={d} canEdit={canEdit} canSetUp={canSetUp} act={act} />}
        </div>
      </div>
    </>
  );
}

type Act = (path: string, method: 'POST' | 'PATCH' | 'DELETE', json: unknown) => Promise<boolean>;

const Line = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex gap-3">
    <dt className="w-20 shrink-0 text-fg-subtle">{label}</dt>
    <dd className="min-w-0 break-words">{children || '—'}</dd>
  </div>
);

function ScoreCard({ p }: { p: Prospect }) {
  const s = p.score_detail;
  if (!s) {
    return (
      <Card title="Score">
        <p className="text-sm text-fg-muted">No score yet. Check the website first.</p>
      </Card>
    );
  }
  return (
    <Card title="Score">
      <div className="flex items-end gap-4">
        <p className={`font-display text-5xl font-bold ${p.opportunity !== null && p.opportunity >= HIGH_SCORE ? 'text-brand' : ''}`}>{p.opportunity ?? '?'}</p>
        <p className="pb-1 text-sm text-fg-muted">
          {p.opportunity === null ? 'Not enough evidence for a score.' : `out of 100. We are ${p.confidence}% sure of it.`}
          <span className="block text-xs text-fg-subtle">
            Need {s.need ?? 'unknown'} · Fit {s.fit} · Reachable {s.reach}
          </span>
        </p>
      </div>
      {s.reasons.length > 0 && (
        <ul className="mt-4 list-disc space-y-1 ps-5 text-sm">
          {s.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      {s.unknowns.length > 0 && <p className="mt-3 text-sm text-fg-muted">Not known: {s.unknowns.join('; ')}.</p>}
    </Card>
  );
}

const TONE = { problem: 'attention', unknown: 'neutral', good: 'brand' } as const;
const WORD = { problem: 'Problem', unknown: 'Unknown', good: 'Fine' } as const;

function WebsiteCard({ d, canEdit, onCheck }: { d: ProspectDetails; canEdit: boolean; onCheck: () => void }) {
  const a = d.audit;
  const order = { problem: 0, unknown: 1, good: 2 };
  const findings: Finding[] = [...(a?.findings ?? [])].sort((x, y) => order[x.status] - order[y.status] || y.weight - x.weight);
  return (
    <Card
      title="Website check"
      actions={
        canEdit && (
          <Button size="sm" disabled={d.checking} onClick={onCheck}>
            {d.checking ? 'Checking…' : a ? 'Check again' : 'Check now'}
          </Button>
        )
      }
    >
      {!a ? (
        <p className="text-sm text-fg-muted">{d.checking ? 'This takes up to a minute.' : 'Not checked yet.'}</p>
      ) : (
        <>
          <p className="text-sm">
            <strong>{a.outcome ? AUDIT_LABELS[a.outcome] : 'The check did not finish'}</strong> on {when(a.finished_at ?? a.created_at)}. {a.note}
          </p>
          {findings.length > 0 && (
            <ul className="mt-3 divide-y divide-line">
              {findings.map((f) => (
                <li key={f.id} className="flex gap-3 py-2 text-sm">
                  <span className="w-20 shrink-0">
                    <Chip tone={TONE[f.status]}>{WORD[f.status]}</Chip>
                  </span>
                  <span className="min-w-0 break-words">
                    <span className="font-medium">{f.label}.</span> <span className="text-fg-muted">{f.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {findings.length > 0 && <p className="mt-3 text-xs text-fg-subtle">From one look at the home page. Check with your own eyes before you mention any of it.</p>}
        </>
      )}
    </Card>
  );
}

function ReviewCard({ d, canEdit, act }: { d: ProspectDetails; canEdit: boolean; act: Act }) {
  const [decision, setDecision] = useState<'accept' | 'reject'>('accept');
  const [busy, setBusy] = useState(false);
  const p = d.prospect;
  const reasons = REVIEW_REASONS as Record<string, Record<string, string>>;
  return (
    <Card title="Your decision">
      <div className="space-y-4">
        {canEdit && (
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              setBusy(true);
              if (await act('/api/app/reviews', 'POST', { prospectId: p.id, decision, ...Object.fromEntries(new FormData(form)) })) form.reset();
              setBusy(false);
            }}
          >
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Decision">
              <Button tone={decision === 'accept' ? 'primary' : 'secondary'} aria-pressed={decision === 'accept'} onClick={() => setDecision('accept')}>
                Accept
              </Button>
              <Button tone={decision === 'reject' ? 'danger' : 'secondary'} aria-pressed={decision === 'reject'} onClick={() => setDecision('reject')}>
                Reject
              </Button>
            </div>
            <Field label="Why?">
              <Select name="reason" key={decision} required defaultValue="">
                <option value="" disabled>
                  Choose a reason
                </option>
                {Object.entries(REVIEW_REASONS[decision]).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Note (optional)">
              <Input name="note" maxLength={500} />
            </Field>
            <Button type="submit" disabled={busy} className="w-full">
              {busy ? 'Saving…' : 'Save decision'}
            </Button>
          </form>
        )}
        {p.status === 'qualified' && (
          <Field label="What happened next?" hint="Results use this to show what wins work.">
            <Select value={p.outcome} disabled={!canEdit} onChange={(e) => act('/api/app/prospects', 'PATCH', { id: p.id, outcome: e.target.value })}>
              {OUTCOMES.map((o) => (
                <option key={o} value={o}>
                  {OUTCOME_LABELS[o]}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {d.reviews.length > 0 && (
          <ul className="space-y-2 border-t border-line pt-3 text-xs text-fg-muted">
            {d.reviews.map((r) => (
              <li key={r.id}>
                <strong>{r.decision === 'accept' ? 'Accepted' : 'Rejected'}</strong> by {r.members?.name ?? 'a former member'} on {when(r.created_at)}: {reasons[r.decision][r.reason] ?? r.reason}
                {r.note && `. “${r.note}”`}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

function CrmCard({ d, canEdit, canSetUp, act }: { d: ProspectDetails; canEdit: boolean; canSetUp: boolean; act: Act }) {
  const [preview, setPreview] = useState<{ id: string; payload: unknown } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function show(connectionId: string) {
    setError(null);
    try {
      const { payload } = await api<{ payload: unknown }>('/api/app/deliveries', { method: 'POST', json: { prospectId: d.prospect.id, connectionId, dryRun: true } });
      setPreview({ id: connectionId, payload });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <Card title="Send to CRM">
      {d.connections.length === 0 ? (
        <p className="text-sm text-fg-muted">
          No CRM is connected.{' '}
          {canSetUp ? (
            <Link href="/app/settings" className="font-semibold text-brand">
              Connect one in Settings
            </Link>
          ) : (
            'Ask an admin to connect one.'
          )}
        </p>
      ) : (
        <ul className="space-y-4">
          {d.connections.map((c) => {
            const sent = d.deliveries.find((x) => x.connection_id === c.id);
            return (
              <li key={c.id} className="space-y-2 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 font-semibold">{c.name}</span>
                  {sent && <Chip tone={sent.status === 'sent' ? 'brand' : sent.status === 'failed' ? 'attention' : 'neutral'}>{sent.status === 'sent' ? 'Sent' : sent.status === 'failed' ? 'Failed' : 'Sending'}</Chip>}
                  {canEdit && (!sent || sent.status === 'failed') && preview?.id !== c.id && (
                    <Button size="sm" onClick={() => show(c.id)}>
                      {sent ? 'Try again' : 'Preview'}
                    </Button>
                  )}
                </div>
                {sent?.message && <p className="text-xs text-fg-muted">{sent.message}</p>}
                {preview?.id === c.id && (
                  <>
                    <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-line bg-bg p-3 text-xs">{JSON.stringify(preview.payload, null, 2)}</pre>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        tone="primary"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          if (await act('/api/app/deliveries', 'POST', { prospectId: d.prospect.id, connectionId: c.id })) setPreview(null);
                          setBusy(false);
                        }}
                      >
                        {busy ? 'Sending…' : 'Send this'}
                      </Button>
                      <Button size="sm" tone="ghost" onClick={() => setPreview(null)}>
                        Cancel
                      </Button>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <ErrorText message={error} />
    </Card>
  );
}
