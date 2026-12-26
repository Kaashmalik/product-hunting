'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { STATUS_LABELS, when } from '@/components/prospects/labels';
import type { Act } from '@/components/prospects/Decision';
import { api, Button, Card, Chip, Field, Input, Select } from '@/components/ui';
import { MARKETS } from '@/lib/markets';
import { COUNTRIES, COUNTRY_CODES } from '@/lib/places';
import type { Prospect, ProspectDetails } from '@/lib/types';
import { oneOf } from '@/lib/validate';

const Line = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex gap-3">
    <dt className="w-20 shrink-0 text-fg-subtle">{label}</dt>
    <dd className="min-w-0 break-words">{children || <span className="text-fg-subtle">Not known</span>}</dd>
  </div>
);

const INPUTS = [
  ['name', 'Business name', 'name', 200],
  ['website', 'Website', 'website', 300],
  ['phone', 'Phone', 'phone_e164', 60],
  ['email', 'Email', 'email', 254],
  ['industry', 'Trade', 'industry', 120],
  ['address', 'Address', 'address', 300],
  ['city', 'City', 'city', 120],
  ['region', 'State or region', 'region', 120],
] as const;

/** Contact details, where they came from, who has it, tags, and other records that look the same. */
export function BusinessCard({ d, canEdit, act }: { d: ProspectDetails; canEdit: boolean; act: Act }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const p = d.prospect;
  const country = oneOf(p.country, COUNTRY_CODES);
  const change = (json: Record<string, unknown>) => act('/api/app/prospects/bulk', 'POST', { ids: [p.id], ...json });

  if (editing) {
    return (
      <Card title="Edit details">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            if (await act('/api/app/prospects', 'PUT', { id: p.id, ...Object.fromEntries(new FormData(e.currentTarget)) })) setEditing(false);
            setBusy(false);
          }}
        >
          {INPUTS.map(([name, label, key, max]) => (
            <Field key={name} label={label} hint={name === 'website' ? 'A new address clears the old check and score.' : undefined}>
              <Input name={name} defaultValue={p[key] ?? ''} maxLength={max} required={name === 'name'} />
            </Field>
          ))}
          <Field label="Country">
            <Select name="country" defaultValue={country ?? ''} required>
              {!country && <option value="" disabled>Choose a country</option>}
              {COUNTRY_CODES.map((c) => (
                <option key={c} value={c}>
                  {COUNTRIES[c].name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex gap-2">
            <Button type="submit" tone="primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save details'}
            </Button>
            <Button tone="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      </Card>
    );
  }
  return (
    <Card
      title="Business"
      actions={
        canEdit && !d.suppressed && (
          <Button size="sm" onClick={() => setEditing(true)}>
            Edit
          </Button>
        )
      }
    >
      {p.contact_hidden && <p className="mb-3 rounded-lg bg-attention-soft p-3 text-sm text-attention">They asked not to be contacted, so their phone, email, website and address are not shown.</p>}
      <dl className="space-y-2 text-sm">
        {!p.contact_hidden && (
          <>
            <Line label="Phone">{p.phone_e164 && <a href={`tel:${p.phone_e164}`}>{p.phone_e164}</a>}</Line>
            <Line label="Email">{p.email && <a href={`mailto:${p.email}`}>{p.email}</a>}</Line>
            <Line label="Website">
              {p.website && (
                <a href={p.website} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-brand hover:underline">
                  {p.website}
                </a>
              )}
            </Line>
          </>
        )}
        <Line label={p.contact_hidden ? 'Place' : 'Address'}>{[p.address, p.city, p.region].filter(Boolean).join(', ')}</Line>
        <Line label="Source">
          {p.imports?.source_name}
          {p.imports?.source_kind === 'openstreetmap' && ' (© OpenStreetMap contributors)'}
          <span className="block text-xs text-fg-subtle">Added {when(p.created_at)}</span>
          {p.imports?.rights_until && <span className="block text-xs text-ai">May be used until {when(p.imports.rights_until)}, then it is deleted</span>}
        </Line>
      </dl>
      <div className="mt-4 space-y-4 border-t border-line pt-4">
        <Field label="Who has it">
          <Select value={p.assigned_to ?? ''} disabled={!canEdit} onChange={(e) => change({ assignTo: e.target.value || null })}>
            <option value="">Nobody yet</option>
            {d.people.filter((m) => m.active || m.id === p.assigned_to).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>
        </Field>
        <div>
          <p className="mb-1.5 text-sm font-medium">Tags</p>
          <ul className="flex flex-wrap gap-1.5">
            {p.tags.map((t) => (
              <li key={t} className="inline-flex items-center gap-1 rounded-full bg-muted py-0.5 pe-1 ps-2.5 text-xs font-medium">
                {t}
                {canEdit && (
                  <button type="button" onClick={() => change({ removeTag: t })} className="grid size-6 place-items-center rounded-full hover:bg-line" aria-label={`Remove tag ${t}`}>
                    ×
                  </button>
                )}
              </li>
            ))}
            {!p.tags.length && !canEdit && <li className="text-sm text-fg-subtle">None</li>}
          </ul>
          {canEdit && (
            <form
              className="mt-2 flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                if (await change({ addTag: new FormData(form).get('tag') })) form.reset();
              }}
            >
              <Input name="tag" list="tag-names" maxLength={30} required placeholder="Add a tag" aria-label="Add a tag" className="!h-8 text-xs" />
              <datalist id="tag-names">
                {d.tagNames.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
              <Button type="submit" size="sm">
                Add
              </Button>
            </form>
          )}
        </div>
      </div>
      {country && (
        <p className="mt-4 rounded-lg bg-muted p-3 text-xs text-fg-muted">
          <strong>Before you write to a business in {COUNTRIES[country].name}:</strong> {MARKETS[country].contactNote} This is a reminder, not legal advice.
        </p>
      )}
    </Card>
  );
}

/** Other records that look like the same business. Shows nothing when there are none. */
export function SimilarCard({ id, canDelete, act }: { id: string; canDelete: boolean; act: Act }) {
  const router = useRouter();
  const [similar, setSimilar] = useState<Prospect[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    api<{ similar: Prospect[] }>(`/api/app/prospects/merge?id=${id}`)
      .then((r) => live && setSimilar(r.similar))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [id, round]);
  if (!similar.length) return null;
  return (
    <Card title="Might be the same business">
      <ul className="space-y-3 text-sm">
        {similar.map((x) => (
          <li key={x.id}>
            <button type="button" onClick={() => router.push(`/app/prospects/${x.id}`)} className="font-medium hover:underline">
              {x.name}
            </button>{' '}
            <Chip>{STATUS_LABELS[x.status]}</Chip>
            <p className="break-words text-xs text-fg-subtle">{[x.city, x.phone_e164, x.website].filter(Boolean).join(', ')}</p>
            {canDelete &&
              (chosen === x.id ? (
                <div className="mt-2 rounded-lg bg-muted p-3">
                  <p className="text-xs">Its history moves here and it leaves your list. Details here win; empty ones are filled from it. This cannot be undone.</p>
                  <div className="mt-2 flex gap-2">
                    <Button
                      size="sm"
                      tone="danger"
                      onClick={async () => {
                        if (await act('/api/app/prospects/merge', 'POST', { keep: id, drop: x.id })) setRound(round + 1);
                        setChosen(null);
                      }}
                    >
                      Merge into this one
                    </Button>
                    <Button size="sm" tone="ghost" onClick={() => setChosen(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <Button size="sm" className="mt-1.5" onClick={() => setChosen(x.id)}>
                  Merge…
                </Button>
              ))}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-fg-subtle">Branches in different cities are normal. Leave those apart.</p>
    </Card>
  );
}
