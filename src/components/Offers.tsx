'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, Button, Card, Chip, ErrorText, Field, Input, Select, Skeleton, Textarea } from '@/components/ui';
import { TRADES, tradeById } from '@/lib/markets';
import { COUNTRIES, COUNTRY_CODES } from '@/lib/places';
import { CURRENCIES, priceRange } from '@/lib/proposal';
import type { Offer } from '@/lib/types';

function Choices({ legend, name, options, chosen }: { legend: string; name: string; options: { id: string; label: string }[]; chosen: string[] }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
        {options.map((o) => (
          <label key={o.id} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name={name} value={o.id} defaultChecked={chosen.includes(o.id)} className="size-4 accent-[var(--brand)]" />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export default function Offers() {
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [editing, setEditing] = useState<Offer | 'new' | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<{ offers: Offer[] }>('/api/app/offers')
      .then((d) => setOffers(d.offers))
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  async function send(method: 'POST' | 'PATCH' | 'DELETE', json: unknown) {
    setBusy(true);
    setError(null);
    try {
      await api('/api/app/offers', { method, json });
      setEditing(null);
      setConfirming(null);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (editing) {
    const o = editing === 'new' ? null : editing;
    return (
      <Card title={o ? 'Change offer' : 'New offer'}>
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const minor = (k: string) => (f.get(k) ? Math.round(Number(f.get(k)) * 100) : null);
            send(o ? 'PATCH' : 'POST', { id: o?.id, name: f.get('name'), description: f.get('description'), url: f.get('url'), price_min: minor('price_min'), price_max: minor('price_max'), currency: f.get('currency'), trades: f.getAll('trades'), countries: f.getAll('countries') });
          }}
        >
          <Field label="Name">
            <Input name="name" required minLength={2} maxLength={120} defaultValue={o?.name} placeholder="Website for home service companies" autoFocus />
          </Field>
          <Field label="What the customer gets" hint="Plain facts only. AI drafts may use this text, including any price you write here.">
            <Textarea name="description" required minLength={5} maxLength={800} rows={4} defaultValue={o?.description} />
          </Field>
          <Field label="Link (optional)">
            <Input name="url" type="url" maxLength={300} defaultValue={o?.url ?? ''} placeholder="https://" />
          </Field>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">Agreed price (optional)</legend>
            <div className="grid grid-cols-[1fr_1fr_auto] gap-3 sm:max-w-md">
              <Input name="price_min" type="number" min={0} step="0.01" defaultValue={o?.price_min != null ? o.price_min / 100 : ''} placeholder="From" aria-label="Lowest price" />
              <Input name="price_max" type="number" min={0} step="0.01" defaultValue={o?.price_max != null ? o.price_max / 100 : ''} placeholder="To" aria-label="Highest price" />
              <Select name="currency" defaultValue={o?.currency ?? 'USD'} aria-label="Currency">
                {CURRENCIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </Select>
            </div>
            <p className="mt-1 text-xs text-fg-subtle">Proposals can only use prices in this range. Without one, they show no price.</p>
          </fieldset>
          <Choices legend="Trades (none ticked means any)" name="trades" options={TRADES} chosen={o?.trades ?? []} />
          <Choices legend="Countries (none ticked means any)" name="countries" options={COUNTRY_CODES.map((c) => ({ id: c, label: COUNTRIES[c].name }))} chosen={o?.countries ?? []} />
          <ErrorText message={error} />
          <div className="flex gap-3">
            <Button type="submit" tone="primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save offer'}
            </Button>
            <Button
              onClick={() => {
                setEditing(null);
                setError(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      </Card>
    );
  }

  return (
    <Card
      title="What you sell"
      actions={
        <Button tone="primary" onClick={() => setEditing('new')}>
          Add an offer
        </Button>
      }
    >
      <ErrorText message={error} />
      {!offers ? (
        !error && <Skeleton rows={3} />
      ) : offers.length === 0 ? (
        <p className="py-8 text-center text-sm text-fg-muted">No offers yet. Without them, fit is unknown and AI drafts stay off.</p>
      ) : (
        <ul className="divide-y divide-line">
          {offers.map((o) => (
            <li key={o.id} className="space-y-2 py-4">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{o.name}</p>
                  <p className="text-sm text-fg-muted">{o.description}</p>
                </div>
                <Button size="sm" onClick={() => setEditing(o)}>
                  Change
                </Button>
                {confirming === o.id ? (
                  <Button size="sm" tone="danger" disabled={busy} onClick={() => send('DELETE', { id: o.id })}>
                    Delete for good
                  </Button>
                ) : (
                  <Button size="sm" tone="ghost" onClick={() => setConfirming(o.id)} aria-label={`Delete ${o.name}`}>
                    Delete
                  </Button>
                )}
              </div>
              {priceRange(o) && <p className="text-sm font-medium">{priceRange(o)}</p>}
              <div className="flex flex-wrap gap-1.5">
                {o.trades.length ? o.trades.map((t) => <Chip key={t}>{tradeById(t)?.label ?? t}</Chip>) : <Chip>Any trade</Chip>}
                {o.countries.length ? (
                  o.countries.map((c) => (
                    <Chip key={c} tone="human">
                      {c}
                    </Chip>
                  ))
                ) : (
                  <Chip tone="human">Any country</Chip>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
