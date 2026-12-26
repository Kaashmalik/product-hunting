'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BusinessCard, SimilarCard } from '@/components/prospects/BusinessCard';
import ConceptCard from '@/components/prospects/ConceptCard';
import { DecisionCard, type Act } from '@/components/prospects/Decision';
import DraftCard from '@/components/prospects/DraftCard';
import { ScoreCard, WebsiteCard } from '@/components/prospects/Evidence';
import { STATUS_LABELS, when } from '@/components/prospects/labels';
import NotesAndTasks from '@/components/prospects/NotesAndTasks';
import { useDetails } from '@/components/prospects/useDetails';
import { useRouter } from 'next/navigation';
import { api, Button, ButtonLink, Card, Chip, ErrorText, PageHeader, Skeleton } from '@/components/ui';
import { MTK_CRM_OFF } from '@/lib/crm-events';
import { COUNTRIES, COUNTRY_CODES } from '@/lib/places';
import { price, PROPOSAL_LABELS, total } from '@/lib/proposal';
import type { ProspectDetails } from '@/lib/types';
import { oneOf } from '@/lib/validate';

const TABS = [
  ['evidence', 'Evidence'],
  ['offer', 'Message and offer'],
  ['notes', 'Notes and tasks'],
] as const;
type Tab = (typeof TABS)[number][0];

/** One prospect from evidence to outcome. Evidence, offer and notes on the left; what you do with it on the right. */
export default function ProspectView({ id, canEdit, canDelete, canSetUp, address }: { id: string; canEdit: boolean; canDelete: boolean; canSetUp: boolean; address: string | null }) {
  const { d, error, load, act } = useDetails(id);
  const [tab, setTab] = useState<Tab>('evidence');
  if (!d) return error ? <ErrorText message={error} /> : <Skeleton rows={8} />;
  const p = d.prospect;
  const country = oneOf(p.country, COUNTRY_CODES);
  const open = d.tasks.filter((t) => !t.done_at).length + d.notes.length;
  return (
    <>
      <Link href="/app/prospects" className="text-sm text-fg-muted hover:text-fg">
        All prospects
      </Link>
      <PageHeader
        title={p.name}
        description={[p.industry, p.city, country ? COUNTRIES[country].name : p.country].filter(Boolean).join(', ')}
        actions={<Chip tone={p.status === 'qualified' ? 'brand' : p.status === 'rejected' ? 'attention' : 'neutral'}>{STATUS_LABELS[p.status]}</Chip>}
      />
      <ErrorText message={error} />
      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <div className="min-w-0">
          <Tabs value={tab} onChange={setTab} extra={{ notes: open }} />
          <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} className="mt-4 space-y-6">
            {tab === 'evidence' && (
              <>
                <ScoreCard p={p} />
                <WebsiteCard d={d} canEdit={canEdit && !d.suppressed} act={act} />
              </>
            )}
            {tab === 'offer' &&
              (p.status === 'rejected' || d.suppressed ? (
                <Card>
                  <p className="text-sm text-fg-muted">{d.suppressed ? 'They asked not to be contacted, so nothing new can be made for them.' : 'This prospect was rejected, so there is nothing to offer.'}</p>
                </Card>
              ) : (
                <>
                  <DraftCard d={d} canEdit={canEdit} address={address} reload={load} />
                  <ProposalsCard d={d} canEdit={canEdit} />
                  {p.status === 'qualified' && <ConceptCard d={d} canEdit={canEdit} act={act} />}
                </>
              ))}
            {tab === 'notes' && <NotesAndTasks d={d} canEdit={canEdit} act={act} />}
          </div>
        </div>
        <div className="min-w-0 space-y-6">
          <DecisionCard key={p.status} d={d} canEdit={canEdit} act={act} />
          <BusinessCard d={d} canEdit={canEdit} act={act} />
          <SimilarCard id={p.id} canDelete={canDelete} act={act} />
          {p.status === 'qualified' && !d.suppressed && <CrmCard d={d} canEdit={canEdit} canSetUp={canSetUp} act={act} />}
        </div>
      </div>
    </>
  );
}

/** Arrow keys move between tabs, as the ARIA tab pattern asks. */
function Tabs({ value, onChange, extra }: { value: Tab; onChange: (t: Tab) => void; extra: Partial<Record<Tab, number>> }) {
  const box = useRef<HTMLDivElement>(null);
  const move = useCallback(
    (step: number) => {
      const i = TABS.findIndex(([t]) => t === value);
      const next = (i + step + TABS.length) % TABS.length;
      onChange(TABS[next][0]);
      box.current?.querySelectorAll('button')[next]?.focus();
    },
    [value, onChange],
  );
  useEffect(() => {
    // A link such as /app/prospects/ID#notes opens that tab.
    const wanted = TABS.find(([t]) => t === window.location.hash.slice(1));
    if (wanted) queueMicrotask(() => onChange(wanted[0]));
  }, [onChange]);
  return (
    <div ref={box} role="tablist" aria-label="About this prospect" className="flex gap-1 overflow-x-auto border-b border-line" onKeyDown={(e) => (e.key === 'ArrowRight' ? move(1) : e.key === 'ArrowLeft' && move(-1))}>
      {TABS.map(([t, label]) => (
        <button
          key={t}
          id={`tab-${t}`}
          type="button"
          role="tab"
          aria-selected={t === value}
          aria-controls={`panel-${t}`}
          tabIndex={t === value ? 0 : -1}
          onClick={() => onChange(t)}
          className={`-mb-px h-10 whitespace-nowrap border-b-2 px-3 text-sm font-medium ${t === value ? 'border-brand text-fg' : 'border-transparent text-fg-muted hover:text-fg'}`}
        >
          {label}
          {Boolean(extra[t]) && <span className="ms-1.5 rounded-full bg-muted px-1.5 py-0.5 text-xs">{extra[t]}</span>}
        </button>
      ))}
    </div>
  );
}

function ProposalsCard({ d, canEdit }: { d: ProspectDetails; canEdit: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = d.prospect.status === 'qualified';
  async function start() {
    setBusy(true);
    setError(null);
    try {
      const { id } = await api<{ id: string }>('/api/app/proposals', { method: 'POST', json: { prospectId: d.prospect.id } });
      router.push(`/app/proposals/${id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Card
      title="Proposals"
      actions={
        canEdit &&
        ready && (
          <Button size="sm" disabled={busy} onClick={start}>
            {busy ? 'Starting…' : d.drafts.length ? 'Start from the draft' : 'Start a proposal'}
          </Button>
        )
      }
    >
      <ErrorText message={error} />
      {d.proposals.length === 0 ? (
        <p className="text-sm text-fg-muted">{ready ? 'Lines of work with prices from your offers, approved before anyone prints or sends it.' : 'Accept the prospect to write a proposal.'}</p>
      ) : (
        <ul className="divide-y divide-line">
          {d.proposals.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{x.content.title}</span>
                <span className="text-xs text-fg-subtle">
                  {total(x.content) > 0 && `${price(total(x.content), x.content.currency)}, `}changed {when(x.updated_at)}
                </span>
              </span>
              <Chip tone={x.state === 'approved' ? 'brand' : x.state === 'review' ? 'ai' : 'neutral'}>{PROPOSAL_LABELS[x.state]}</Chip>
              <ButtonLink size="sm" href={`/app/proposals/${x.id}`}>
                Open
              </ButtonLink>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function CrmCard({ d, canEdit, canSetUp, act }: { d: ProspectDetails; canEdit: boolean; canSetUp: boolean; act: Act }) {
  const [preview, setPreview] = useState<{ id: string; payload: unknown; hash: string; sendId: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function show(connectionId: string) {
    setError(null);
    try {
      const shown = await api<{ payload: unknown; hash: string; sendId: string }>('/api/app/deliveries', { method: 'POST', json: { prospectId: d.prospect.id, connectionId, dryRun: true } });
      setPreview({ id: connectionId, ...shown });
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
            const off = c.kind === 'mtk_crm' && !d.mtkCrmOn;
            return (
              <li key={c.id} className="space-y-2 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 font-semibold">{c.name}</span>
                  {sent && <Chip tone={sent.status === 'sent' ? 'brand' : sent.status === 'failed' ? 'attention' : 'neutral'}>{sent.status === 'sent' ? 'Sent' : sent.status === 'failed' ? 'Failed' : 'Sending'}</Chip>}
                  {canEdit && !off && (!sent || sent.status === 'failed') && preview?.id !== c.id && (
                    <Button size="sm" onClick={() => show(c.id)}>
                      {sent ? 'Try again' : 'Preview'}
                    </Button>
                  )}
                </div>
                {(sent?.message || off) && <p className="text-xs text-fg-muted">{sent?.message ?? MTK_CRM_OFF}</p>}
                {preview?.id === c.id && (
                  <>
                    <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-bg p-3 text-xs">{JSON.stringify(preview.payload, null, 2)}</pre>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        tone="primary"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          if (await act('/api/app/deliveries', 'POST', { prospectId: d.prospect.id, connectionId: c.id, hash: preview.hash, sendId: preview.sendId })) setPreview(null);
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
