'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, Button, ButtonLink, Card, Chip, ErrorText, Field, Input, Select, Textarea, Toast } from '@/components/ui';
import { CURRENCIES, MAX_ITEMS, price, priceRange, PROPOSAL_LABELS, total, type OfferPrice, type PriceCurrency, type Proposal, type ProposalState } from '@/lib/proposal';

/** A line while it is typed: the price is still text. */
type Line = { key: number; text: string; offer_id: string; price: string };
const toLine = (i: Proposal['items'][number], key: number): Line => ({ key, text: i.text, offer_id: i.offer_id ?? '', price: i.price === null ? '' : String(i.price / 100) });
const minor = (v: string) => (v.trim() === '' ? null : Math.round(Number(v) * 100));

type Props = { id: string; content: Proposal; state: ProposalState; version: number; offers: OfferPrice[]; canEdit: boolean; canApprove: boolean; canSetUp: boolean; prospectId: string };

/** Every version starts from what is stored, so nobody edits on top of something they have not seen. The message outlives the switch. */
export default function ProposalEditor(props: Props) {
  const [toast, setToast] = useState<string | null>(null);
  return (
    <>
      <Editor key={props.version} {...props} say={setToast} />
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

/** Edit, ask for approval, approve or give back. Any edit makes it a draft again. */
function Editor({ id, content, state, version, offers, canEdit, canApprove, canSetUp, prospectId, say }: Props & { say: (message: string) => void }) {
  const router = useRouter();
  const [p, setP] = useState(content);
  const [lines, setLines] = useState<Line[]>(() => content.items.map(toLine));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const edit = (patch: Partial<Proposal>) => {
    setP({ ...p, ...patch });
    setDirty(true);
  };
  const editLine = (key: number, patch: Partial<Line>) => {
    setLines(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    setDirty(true);
  };
  const items = lines.map((l) => ({ text: l.text, offer_id: l.offer_id || null, price: minor(l.price) }));

  async function send(action: 'save' | 'ask' | 'approve' | 'return', done: string) {
    setBusy(true);
    setError(null);
    try {
      await api('/api/app/proposals', { method: 'PATCH', json: { id, version, action, ...(action === 'save' ? { content: { ...p, items } } : {}) } });
      setDirty(false);
      say(done);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    setBusy(true);
    try {
      await api('/api/app/proposals', { method: 'DELETE', json: { id } });
      router.push(`/app/prospects/${prospectId}#offer`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const sum = total({ items: items.map((i) => ({ ...i, price: Number.isFinite(i.price) ? i.price : null })) });
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <form
        className="space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          send('save', 'Proposal saved.');
        }}
      >
        <fieldset disabled={!canEdit || busy} className="space-y-6">
          <Card title="Opening">
            <div className="space-y-4">
              <Field label="Title">
                <Input value={p.title} onChange={(e) => edit({ title: e.target.value })} required minLength={3} maxLength={120} />
              </Field>
              <Field label="Introduction" hint="What you saw and why it matters to them. Only write what is true.">
                <Textarea value={p.intro} onChange={(e) => edit({ intro: e.target.value })} required minLength={10} maxLength={2000} rows={6} />
              </Field>
            </div>
          </Card>
          <Card title="Work and prices">
            <ul className="space-y-4">
              {lines.map((l, i) => {
                const offer = offers.find((o) => o.id === l.offer_id);
                const range = offer && priceRange(offer);
                return (
                  <li key={l.key} className="space-y-3 rounded-lg border border-line p-3">
                    <Textarea value={l.text} onChange={(e) => editLine(l.key, { text: e.target.value })} required minLength={3} maxLength={500} rows={2} aria-label={`Line ${i + 1}: the work`} placeholder="What they get" />
                    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem_auto] sm:items-start">
                      <Select value={l.offer_id} onChange={(e) => editLine(l.key, { offer_id: e.target.value, ...(e.target.value ? {} : { price: '' }) })} aria-label={`Line ${i + 1}: the offer`}>
                        <option value="">No offer, no price</option>
                        {offers.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.name}
                          </option>
                        ))}
                      </Select>
                      <div>
                        <Input type="number" min={0} step="0.01" value={l.price} disabled={!range} onChange={(e) => editLine(l.key, { price: e.target.value })} aria-label={`Line ${i + 1}: price in ${p.currency}`} placeholder={p.currency} />
                        {offer && <p className="mt-1 text-xs text-fg-subtle">{range ? `Agreed: ${range}` : 'No agreed price yet'}</p>}
                      </div>
                      <Button
                        tone="ghost"
                        disabled={lines.length === 1}
                        onClick={() => {
                          setLines(lines.filter((x) => x.key !== l.key));
                          setDirty(true);
                        }}
                        aria-label={`Remove line ${i + 1}`}
                      >
                        Remove
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                disabled={lines.length >= MAX_ITEMS}
                onClick={() => {
                  setLines([...lines, { key: Math.max(...lines.map((l) => l.key)) + 1, text: '', offer_id: '', price: '' }]);
                  setDirty(true);
                }}
              >
                Add a line
              </Button>
              <span className="flex-1" />
              <Select value={p.currency} onChange={(e) => edit({ currency: e.target.value as PriceCurrency })} aria-label="Currency" className="!w-auto">
                {CURRENCIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </Select>
              {sum > 0 && <strong className="font-display text-lg">{price(sum, p.currency)}</strong>}
            </div>
            {!offers.some((o) => o.price_min !== null) && <p className="mt-3 text-sm text-fg-muted">To use prices, {canSetUp ? 'add an agreed price range to an offer first.' : 'ask an owner or admin to add a price range to an offer.'}</p>}
          </Card>
          <Card title="Ending">
            <div className="space-y-4">
              <Field label="Next step">
                <Textarea value={p.next_step} onChange={(e) => edit({ next_step: e.target.value })} required minLength={3} maxLength={600} rows={2} />
              </Field>
              <Field label="Open until (optional)">
                <Input type="date" value={p.valid_until ?? ''} onChange={(e) => edit({ valid_until: e.target.value || null })} className="sm:max-w-48" />
              </Field>
            </div>
          </Card>
        </fieldset>
        {canEdit && (
          <Button type="submit" tone="primary" disabled={busy || !dirty}>
            {busy ? 'Working…' : 'Save proposal'}
          </Button>
        )}
      </form>
      <aside className="space-y-4 lg:sticky lg:top-20">
        <Card title="Approval" actions={<Chip tone={state === 'approved' ? 'brand' : state === 'review' ? 'ai' : 'neutral'}>{PROPOSAL_LABELS[state]}</Chip>}>
          <div className="space-y-3 text-sm">
            <p className="text-fg-muted">
              {dirty
                ? `Save your changes first.${state !== 'draft' ? ' Saving makes this a draft again.' : ''}`
                : state === 'approved'
                  ? 'Ready to print or save as a PDF. You send it yourself.'
                  : state === 'review'
                    ? canApprove
                      ? 'Read it, then approve it or give it back.'
                      : 'An owner or admin will read it.'
                    : 'An owner or admin approves it before it goes out.'}
            </p>
            {canEdit && !canApprove && state === 'draft' && (
              <Button className="w-full" tone="primary" disabled={busy || dirty} onClick={() => send('ask', 'Sent for approval.')}>
                Ask for approval
              </Button>
            )}
            {canApprove && state !== 'approved' && (
              <Button className="w-full" tone="primary" disabled={busy || dirty} onClick={() => send('approve', 'Proposal approved.')}>
                Approve version {version}
              </Button>
            )}
            {canApprove && state !== 'draft' && (
              <Button className="w-full" disabled={busy || dirty} onClick={() => send('return', 'Given back as a draft.')}>
                {state === 'approved' ? 'Take approval back' : 'Give back'}
              </Button>
            )}
            <ButtonLink href={`/app/proposals/${id}/print`} className="w-full">
              See it as the customer will
            </ButtonLink>
            <ErrorText message={error} />
          </div>
        </Card>
        {canEdit && (state !== 'approved' || canApprove) && (
          <div className="flex justify-end gap-2">
            {confirming ? (
              <>
                <Button size="sm" tone="danger" disabled={busy} onClick={remove}>
                  Delete for good
                </Button>
                <Button size="sm" tone="ghost" onClick={() => setConfirming(false)}>
                  Keep
                </Button>
              </>
            ) : (
              <Button size="sm" tone="ghost" onClick={() => setConfirming(true)}>
                Delete proposal
              </Button>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
