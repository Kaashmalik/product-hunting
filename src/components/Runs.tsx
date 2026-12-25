'use client';

import { useCallback, useEffect, useState } from 'react';
import { OsmCredit, SearchFields } from '@/components/SearchFields';
import { api, Button, Card, Chip, Empty, ErrorText, Field, Select, Skeleton } from '@/components/ui';
import { COUNTRIES, COUNTRY_CODES, type Country } from '@/lib/places';
import { isOpen, RUN_LABELS, runState, type Run, type SavedSearch } from '@/lib/runs';

const TONE = { queued: 'neutral', running: 'human', succeeded: 'brand', partial: 'ai', failed: 'attention', cancelled: 'neutral' } as const;
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Searches that repeat, and everything that ran, with progress, a stop button and another try. */
export default function Runs({ canEdit, country: home }: { canEdit: boolean; country: Country }) {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [searches, setSearches] = useState<SavedSearch[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [r, s] = await Promise.all([api<{ runs: Run[] }>('/api/app/runs'), api<{ searches: SavedSearch[] }>('/api/app/searches')]);
      setRuns(r.runs);
      setSearches(s.searches);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    queueMicrotask(load);
  }, [load]);
  const moving = Boolean(runs?.some((r) => isOpen(runState(r))));
  useEffect(() => {
    if (!moving) return;
    const t = setTimeout(load, 3000);
    return () => clearTimeout(t);
  }, [moving, runs, load]);

  async function act(path: string, method: 'POST' | 'PATCH' | 'DELETE', json: unknown) {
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

  return (
    <div className="space-y-6">
      <ErrorText message={error} />
      <RepeatingSearches searches={searches} canEdit={canEdit} home={home} act={act} />
      <Card title="What ran">
        {!runs ? (
          !error && <Skeleton rows={4} />
        ) : runs.length === 0 ? (
          <Empty title="Nothing has run yet">Website checks and searches show up here with their progress.</Empty>
        ) : (
          <ul className="-my-2 divide-y divide-line">
            {runs.map((r) => (
              <RunLine key={r.id} r={r} canEdit={canEdit} act={act} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

type Act = (path: string, method: 'POST' | 'PATCH' | 'DELETE', json: unknown) => Promise<boolean>;

function RunLine({ r, canEdit, act }: { r: Run; canEdit: boolean; act: Act }) {
  const state = runState(r);
  const [busy, setBusy] = useState(false);
  const go = async (method: 'POST' | 'DELETE', json: unknown) => {
    setBusy(true);
    await act('/api/app/runs', method, json);
    setBusy(false);
  };
  const ended = r.done + r.failed + r.cancelled;
  const facts =
    r.kind === 'check'
      ? [`${r.done} of ${r.total} checked`, r.unclear > 0 && `${r.unclear} could not be read`, r.failed > 0 && `${r.failed} failed`, r.cancelled > 0 && `${r.cancelled} stopped`]
      : state === 'succeeded'
        ? [`${r.found} found`, r.ended_at && !r.message && `${r.added} added`, r.duplicates > 0 && `${r.duplicates} already in your list`]
        : [];
  return (
    <li className="py-3.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="break-words font-medium">
            {r.kind === 'check' ? 'Website checks: ' : 'Search: '}
            {r.label}
          </p>
          <p className="text-xs text-fg-subtle">
            {when(r.created_at)}, {r.by_name ?? 'a former member'}
          </p>
        </div>
        <Chip tone={TONE[state]}>{RUN_LABELS[state]}</Chip>
        {canEdit && isOpen(state) && (
          <Button size="sm" disabled={busy} onClick={() => go('DELETE', { id: r.id })}>
            Stop
          </Button>
        )}
        {canEdit && r.kind === 'check' && r.failed > 0 && !r.waiting && (
          <Button size="sm" disabled={busy} onClick={() => go('POST', { retry: r.id })}>
            Try the failed ones again
          </Button>
        )}
      </div>
      {r.kind === 'check' && isOpen(state) && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`Progress of ${r.label}`} aria-valuemin={0} aria-valuemax={r.total} aria-valuenow={ended}>
          <div className="h-full rounded-full bg-chart-1 transition-[width] duration-500" style={{ width: `${r.total ? (ended / r.total) * 100 : 0}%` }} />
        </div>
      )}
      <p className="mt-1 text-xs text-fg-muted">{[...facts.filter(Boolean), r.message].filter(Boolean).join(', ')}</p>
    </li>
  );
}

function RepeatingSearches({ searches, canEdit, home, act }: { searches: SavedSearch[]; canEdit: boolean; home: Country; act: Act }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [country, setCountry] = useState(home);
  return (
    <Card
      title="Repeating searches"
      actions={
        canEdit && (
          <Button size="sm" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? 'Close' : 'Repeat a search'}
          </Button>
        )
      }
    >
      {searches.length === 0 && !open && <p className="text-sm text-fg-muted">None yet. A repeating search adds businesses that are new on OpenStreetMap, and skips those you have or that asked not to be contacted.</p>}
      {searches.length > 0 && (
        <ul className="-my-2 divide-y divide-line">
          {searches.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium">{s.label}</p>
                <p className="text-xs text-fg-subtle">
                  {s.every_days === 7 ? 'Every week' : 'Every month'}. {s.paused ? 'Paused.' : `Next around ${new Date(s.next_run_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, overnight.`}
                </p>
              </div>
              {canEdit && (
                <>
                  <Button size="sm" onClick={() => act('/api/app/searches', 'PATCH', { id: s.id, paused: !s.paused })}>
                    {s.paused ? 'Start again' : 'Pause'}
                  </Button>
                  <Button size="sm" tone="ghost" onClick={() => act('/api/app/searches', 'DELETE', { id: s.id })} aria-label={`Delete ${s.label}`}>
                    Delete
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && (
        <form
          className="mt-5 space-y-4 border-t border-line pt-5"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = Object.fromEntries(new FormData(e.currentTarget));
            setBusy(true);
            if (await act('/api/app/searches', 'POST', { ...f, limit: Number(f.limit), every_days: Number(f.every_days), rightsConfirmed: f.agreed === 'on' })) setOpen(false);
            setBusy(false);
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Country">
              <Select name="country" value={country} onChange={(e) => setCountry(e.target.value as Country)}>
                {COUNTRY_CODES.map((c) => (
                  <option key={c} value={c}>
                    {COUNTRIES[c].name}
                  </option>
                ))}
              </Select>
            </Field>
            <SearchFields country={country} />
            <Field label="How often">
              <Select name="every_days" defaultValue="30">
                <option value="7">Every week</option>
                <option value="30">Every month</option>
              </Select>
            </Field>
          </div>
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" name="agreed" required className="mt-0.5 size-4 accent-[var(--brand)]" />
            Add new businesses without showing me a preview first.
          </label>
          <Button type="submit" tone="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Start repeating'}
          </Button>
          <p className="text-xs text-fg-subtle">
            Data from <OsmCredit />, ODbL.
          </p>
        </form>
      )}
    </Card>
  );
}
