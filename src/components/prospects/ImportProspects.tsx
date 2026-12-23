'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { api, Button, Card, ErrorText, Field, Input, Select } from '@/components/ui';
import { COUNTRIES, COUNTRY_CODES, type Country } from '@/lib/places';
import { MARKETS, TRADE_IDS, tradeById } from '@/lib/markets';
import { FIELD_LABELS, FIELDS, MAX_FILE_BYTES, type Mapping, type RowNote } from '@/lib/prospect-import';
import { SOURCE_KINDS, SOURCE_LABELS, type ImportPreview, type ImportResult } from '@/lib/types';

type Done = ImportResult & { skippedCount: number };

function Notes({ title, total, notes }: { title: string; total: number; notes: RowNote[] }) {
  if (!total) return null;
  return (
    <details className="rounded-xl border border-line p-3 text-sm">
      <summary className="cursor-pointer font-medium">{title}</summary>
      <ul className="mt-2 space-y-1 text-fg-muted">
        {notes.map((n, i) => (
          <li key={i}>
            Row {n.line}: {n.message}
          </li>
        ))}
        {total > notes.length && <li>and {total - notes.length} more</li>}
      </ul>
    </details>
  );
}

const rows = (n: number) => `${n.toLocaleString('en')} ${n === 1 ? 'row' : 'rows'}`;

export default function ImportProspects({ defaultCountry }: { defaultCountry: Country }) {
  const [csv, setCsv] = useState('');
  const [country, setCountry] = useState<Country>(defaultCountry);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<{ count: number; sourceName: string } | null>(null);
  const latest = useRef(0);

  async function check(text: string, inCountry: Country, mapping?: Mapping) {
    const mine = ++latest.current;
    setBusy(true);
    setError(null);
    try {
      const result = await api<ImportPreview>('/api/app/prospects/import', { method: 'POST', json: { csv: text, country: inCountry, mapping, dryRun: true } });
      if (mine === latest.current) setPreview(result);
    } catch (e) {
      if (mine !== latest.current) return;
      setPreview(null);
      setError((e as Error).message);
    } finally {
      if (mine === latest.current) setBusy(false);
    }
  }

  async function find(form: HTMLFormElement) {
    const { city, trade } = Object.fromEntries(new FormData(form));
    const mine = ++latest.current;
    setPreview(null);
    setCsv('');
    setFound(null);
    setError(null);
    setBusy(true);
    try {
      const result = await api<{ csv: string; count: number; sourceName: string }>('/api/app/discover', { method: 'POST', json: { country, city, trade } });
      if (mine !== latest.current) return;
      setFound(result);
      if (!result.count) return setBusy(false);
      setCsv(result.csv);
      await check(result.csv, country);
    } catch (e) {
      if (mine !== latest.current) return;
      setError((e as Error).message);
      setBusy(false);
    }
  }

  async function choose(file: File | undefined) {
    latest.current += 1;
    setPreview(null);
    setCsv('');
    setFound(null);
    setError(null);
    setBusy(false);
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) return setError('The file is over 900 KB. Split it into smaller files.');
    const text = await file.text();
    setCsv(text);
    check(text, country);
  }

  async function save(form: HTMLFormElement) {
    const f = new FormData(form);
    setBusy(true);
    setError(null);
    try {
      setDone(
        await api<Done>('/api/app/prospects/import', {
          method: 'POST',
          json: { csv, country, mapping: preview?.mapping, dryRun: false, sourceKind: f.get('sourceKind'), sourceName: f.get('sourceName'), rightsConfirmed: f.get('rights') === 'on' },
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const market = MARKETS[country];

  if (done) {
    return (
      <Card title={done.created ? 'Import finished' : 'Nothing new to add'}>
        <p className="text-sm text-fg-muted" role="status">
          {rows(done.created)} added, {done.duplicates} already in your list, {done.skippedCount} skipped.
        </p>
        <div className="mt-4 flex gap-3">
          <Link href="/app/prospects" className="inline-flex h-10 items-center rounded-[10px] bg-cta px-4 text-sm font-semibold text-on-cta hover:bg-cta-hover">
            Open prospects
          </Link>
          <Button
            onClick={() => {
              setDone(null);
              setPreview(null);
              setCsv('');
              setFound(null);
            }}
          >
            Add more
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <>
      <Card title="1. Find businesses or choose a file">
        <div className="mb-5 sm:max-w-xs">
          <Field label="Country" hint="For searching, for rows without a country, and to read local phone numbers.">
            <Select
              value={country}
              onChange={(e) => {
                const next = e.target.value as Country;
                setCountry(next);
                if (csv) check(csv, next, preview?.mapping);
              }}
            >
              {COUNTRY_CODES.map((c) => (
                <option key={c} value={c}>
                  {COUNTRIES[c].name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="grid gap-6 md:grid-cols-2">
          <form
            className="space-y-3 rounded-xl border border-line p-4"
            onSubmit={(e) => {
              e.preventDefault();
              find(e.currentTarget);
            }}
          >
            <h3 className="text-sm font-semibold">Find on OpenStreetMap</h3>
            <Field label="Trade">
              <Select name="trade" key={`t${country}`}>
                {[...new Set([...market.trades, ...TRADE_IDS])].map((id) => (
                  <option key={id} value={id}>
                    {tradeById(id)?.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="City">
              <Select name="city" key={`c${country}`}>
                {market.cities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Button type="submit" tone="primary" disabled={busy}>
              {busy && !preview && !csv ? 'Searching…' : 'Find businesses'}
            </Button>
            <p className="text-xs text-fg-subtle">
              Up to 200 businesses within 12 km.{' '}
              <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline">
                © OpenStreetMap contributors
              </a>
              , ODbL.
            </p>
          </form>
          <div className="space-y-3 rounded-xl border border-line p-4">
            <h3 className="text-sm font-semibold">Or import a CSV file</h3>
            <Field label="CSV file" hint="Up to 5,000 rows and 900 KB. The first line must hold the column names.">
              <Input type="file" accept=".csv,text/csv" disabled={busy} onChange={(e) => choose(e.target.files?.[0])} />
            </Field>
          </div>
        </div>
        {found && (
          <p className="mt-4 text-sm" role="status">
            {found.count ? `Found ${found.count} businesses.` : 'Nothing found for that trade there. Try another trade or city, or import your own list.'}
          </p>
        )}
        <p className="mt-4 text-xs text-fg-subtle">Rows that came from Google Maps are skipped, because Google does not allow storing its listings.</p>
        <div className="mt-3">
          {busy && csv && !preview && <p className="text-sm text-fg-muted">Checking the list…</p>}
          {!preview && <ErrorText message={error} />}
        </div>
      </Card>

      {preview && (
        <>
          <Card title="2. Check the columns">
            <div className="grid gap-4 sm:grid-cols-3">
              {FIELDS.map((field) => (
                <Field key={field} label={FIELD_LABELS[field]}>
                  <Select
                    value={preview.mapping[field] ?? ''}
                    onChange={(e) => {
                      const mapping = { ...preview.mapping };
                      if (e.target.value === '') delete mapping[field];
                      else mapping[field] = Number(e.target.value);
                      setPreview({ ...preview, mapping });
                      check(csv, country, mapping);
                    }}
                  >
                    <option value="">Not in this file</option>
                    {preview.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h || `Column ${i + 1}`}
                      </option>
                    ))}
                  </Select>
                </Field>
              ))}
            </div>
          </Card>

          <Card title="3. Review and import">
            <div className={`space-y-4 ${busy ? 'opacity-60' : ''}`} aria-busy={busy}>
              {preview.problem ? (
                <ErrorText message={preview.problem} />
              ) : (
                <p className="text-sm" role="status">
                  <strong>{rows(preview.created)} will be added.</strong> {preview.duplicates} already in your list or repeated in the file, {preview.skippedCount} skipped.
                </p>
              )}
              {preview.sample.length > 0 && (
                <div className="relative overflow-x-auto">
                  <table className="w-full text-sm">
                    <caption className="mb-2 text-start text-xs text-fg-subtle">First rows, as they will be read</caption>
                    <thead className="text-xs text-fg-subtle">
                      <tr>
                        {['Business', 'Website', 'Phone', 'City', 'Country'].map((h) => (
                          <th key={h} className="py-1.5 pe-4 text-start font-semibold">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {preview.sample.map((r) => (
                        <tr key={r.line}>
                          <td className="py-1.5 pe-4">{r.name}</td>
                          <td className="py-1.5 pe-4">{r.website ?? '—'}</td>
                          <td className="whitespace-nowrap py-1.5 pe-4">{r.phone_e164 ?? '—'}</td>
                          <td className="py-1.5 pe-4">{r.city ?? '—'}</td>
                          <td className="py-1.5 pe-4">{r.country ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <Notes title={`${rows(preview.duplicates)} already in your list or repeated`} total={preview.duplicates} notes={preview.duplicateRows.map((d) => ({ line: d.line, message: `${d.name} matches ${d.matches}` }))} />
              <Notes title={`${rows(preview.skippedCount)} skipped`} total={preview.skippedCount} notes={preview.skipped} />
              <Notes title={`${preview.warningCount} ${preview.warningCount === 1 ? 'value' : 'values'} left out`} total={preview.warningCount} notes={preview.warnings} />

              {!preview.problem && preview.created > 0 && (
                <form
                  className="space-y-4 border-t border-line pt-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    save(e.currentTarget);
                  }}
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Where did this list come from?">
                      <Select name="sourceKind" key={found?.sourceName ?? 'file'} defaultValue={found ? 'openstreetmap' : ''} required>
                        <option value="" disabled>
                          Choose a source
                        </option>
                        {SOURCE_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {SOURCE_LABELS[k]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Name of the source">
                      <Input name="sourceName" key={found?.sourceName ?? 'file'} defaultValue={found?.sourceName} required minLength={2} maxLength={120} placeholder="Trade show list, March 2027" />
                    </Field>
                  </div>
                  <label className="flex items-start gap-3 text-sm">
                    <input type="checkbox" name="rights" required className="mt-1 size-4 accent-[var(--brand)]" />
                    We may store and use this list, and it was not copied from Google Maps.
                  </label>
                  <ErrorText message={error} />
                  <Button type="submit" tone="primary" disabled={busy}>
                    {busy ? 'Working…' : `Import ${rows(preview.created)}`}
                  </Button>
                </form>
              )}
              {(preview.problem || preview.created === 0) && <ErrorText message={error} />}
            </div>
          </Card>
        </>
      )}
    </>
  );
}
