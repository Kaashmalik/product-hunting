'use client';

import { useState } from 'react';
import { when } from '@/components/prospects/labels';
import { Button, Card, Chip, Field, Input, Select, Textarea } from '@/components/ui';
import { CONCEPT_DAYS, LOOK_IDS, LOOKS } from '@/lib/concept';
import { tradeById } from '@/lib/markets';
import type { ConceptRow, ProspectDetails } from '@/lib/types';

/** Private, expiring example page for one prospect. The team writes every word shown. */
export default function ConceptCard({ d, canEdit, act }: { d: ProspectDetails; canEdit: boolean; act: (path: string, method: 'POST' | 'DELETE', json: unknown) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const p = d.prospect;
  const trade = tradeById(p.trade)?.label ?? p.industry;
  const last = d.concepts[0]?.content;

  return (
    <Card
      title="Concept page"
      actions={
        canEdit && (
          <Button size="sm" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? 'Close' : 'Make a concept page'}
          </Button>
        )
      }
    >
      <p className="text-sm text-fg-muted">An example website for this business, on a private link that ends after {CONCEPT_DAYS} days. It is labelled as a concept, kept out of search, and has no working forms.</p>
      {d.concepts.length > 0 && (
        <ul className="mt-4 divide-y divide-line">
          {d.concepts.map((c) => (
            <ConceptLine key={c.id} c={c} canEdit={canEdit} onOff={() => act('/api/app/concepts', 'DELETE', { id: c.id })} />
          ))}
        </ul>
      )}
      {open && (
        <form
          className="mt-4 space-y-4 border-t border-line pt-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const titles = f.getAll('service');
            const texts = f.getAll('detail');
            const services = titles.map((title, i) => ({ title, text: texts[i] })).filter((s) => s.title || s.text);
            setBusy(true);
            if (await act('/api/app/concepts', 'POST', { prospectId: p.id, headline: f.get('headline'), intro: f.get('intro'), button: f.get('button'), look: f.get('look'), services })) setOpen(false);
            setBusy(false);
          }}
        >
          <Field label="Headline">
            <Input name="headline" required minLength={3} maxLength={90} defaultValue={last?.headline ?? [trade, p.city].filter(Boolean).join(' in ')} />
          </Field>
          <Field label="Introduction" hint="Only write what you know is true about them.">
            <Textarea name="intro" required minLength={10} maxLength={300} rows={2} defaultValue={last?.intro} />
          </Field>
          <div className="space-y-2">
            <p className="text-sm font-medium">Services (1 to 6)</p>
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[1fr_2fr]">
                <Input name="service" maxLength={60} required={i === 0} defaultValue={last?.services[i]?.title} placeholder="Name" aria-label={`Service ${i + 1} name`} />
                <Input name="detail" maxLength={200} required={i === 0} defaultValue={last?.services[i]?.text} placeholder="Short description" aria-label={`Service ${i + 1} description`} />
              </div>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Button text">
              <Input name="button" required minLength={2} maxLength={30} defaultValue={last?.button ?? 'Get a quote'} />
            </Field>
            <Field label="Look">
              <Select name="look" defaultValue={last?.look ?? LOOK_IDS[0]}>
                {LOOK_IDS.map((l) => (
                  <option key={l} value={l}>
                    {LOOKS[l].name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Button type="submit" tone="primary" disabled={busy}>
            {busy ? 'Making…' : 'Create private link'}
          </Button>
        </form>
      )}
    </Card>
  );
}

function ConceptLine({ c, canEdit, onOff }: { c: ConceptRow; canEdit: boolean; onOff: () => void }) {
  return (
    <li className="flex flex-wrap items-center gap-2 py-3 text-sm">
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{c.content.headline}</span>
        <span className="text-xs text-fg-subtle">
          Opened {c.views} {c.views === 1 ? 'time' : 'times'}, including by you. {c.url ? `Ends ${when(c.expires_at)}.` : ''}
        </span>
      </span>
      {c.url ? (
        <>
          <a href={c.url} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center rounded-lg border border-line-strong px-3 text-xs font-medium hover:bg-muted">
            Open
          </a>
          <Button size="sm" onClick={() => navigator.clipboard?.writeText(c.url!)}>
            Copy link
          </Button>
          {canEdit && (
            <Button size="sm" tone="danger" onClick={onOff}>
              Turn off
            </Button>
          )}
        </>
      ) : (
        <Chip>{c.revoked_at ? 'Turned off' : 'Ended'}</Chip>
      )}
    </li>
  );
}
