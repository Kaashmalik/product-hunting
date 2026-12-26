'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ProspectCards, ProspectTable } from '@/components/prospects/ProspectRows';
import { OsmCredit } from '@/components/SearchFields';
import { STATUS_LABELS } from '@/components/prospects/labels';
import { api, Button, ButtonLink, Card, Empty, ErrorText, Input, Select, Skeleton, Toast } from '@/components/ui';
import { COUNTRIES, COUNTRY_CODES } from '@/lib/places';
import { PROSPECT_STATUSES, type Person, type Prospect, type SavedView } from '@/lib/types';

type Checks = { waiting: number; used: number; limit: number; left: number };
type Page = { prospects: Prospect[]; total: number; page: number; pageSize: number };
type Lists = { views: SavedView[]; tags: string[]; people: Person[] };
const NONE = { q: '', status: '', country: '', tag: '', owner: '', sort: 'score' };
type Filters = typeof NONE;
const KEYS = Object.keys(NONE) as (keyof Filters)[];
const same = (a: Partial<Filters>, b: Partial<Filters>) => KEYS.every((k) => (a[k] ?? NONE[k]) === (b[k] ?? NONE[k]));

export default function Prospects({ start, canEdit, canDelete }: { start: Partial<Filters>; canEdit: boolean; canDelete: boolean }) {
  const [filters, setFilters] = useState<Filters>({ ...NONE, ...start });
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [lists, setLists] = useState<Lists>({ views: [], tags: [], people: [] });
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [checks, setChecks] = useState<Checks | null>(null);
  const [naming, setNaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const latest = useRef(0);

  const load = useCallback(() => {
    const mine = ++latest.current;
    api<Page>(`/api/app/prospects?${new URLSearchParams({ ...filters, page: String(page) })}`)
      .then((d) => {
        // A slow answer to an older search must not replace a newer one.
        if (mine !== latest.current) return;
        setData(d);
        setError(null);
      })
      .catch((e: Error) => mine === latest.current && setError(e.message));
  }, [filters, page]);
  useEffect(() => {
    const t = setTimeout(load, 250);
    // The address holds the filters, so a filtered list can be shared and survives a reload.
    const q = new URLSearchParams(Object.entries(filters).filter(([k, v]) => v && v !== NONE[k as keyof Filters]));
    window.history.replaceState(null, '', q.size ? `?${q}` : window.location.pathname);
    return () => clearTimeout(t);
  }, [load, filters]);

  const loadLists = useCallback(() => {
    api<Lists>('/api/app/views')
      .then(setLists)
      .catch(() => {});
  }, []);
  useEffect(loadLists, [loadLists]);

  // While checks are running, look again every few seconds.
  const waiting = checks?.waiting ?? 0;
  useEffect(() => {
    const look = () =>
      api<Checks>('/api/app/audits')
        .then((c) => setChecks(c))
        .catch(() => {});
    if (!checks) {
      look();
      return;
    }
    if (!waiting) return;
    const t = setTimeout(() => {
      look();
      load();
    }, 4000);
    return () => clearTimeout(t);
  }, [checks, waiting, load]);

  const filter = (patch: Partial<Filters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
    setChosen(new Set());
  };
  async function run(path: string, method: 'POST' | 'PATCH' | 'DELETE', json: unknown, done?: string) {
    setError(null);
    try {
      const { skipped } = await api<{ skipped?: number }>(path, { method, json });
      load();
      loadLists();
      if (done) setToast(skipped ? `${done} Except ${skipped} who asked not to be contacted.` : done);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }
  async function check(json: unknown) {
    if (await run('/api/app/audits', 'POST', json)) {
      setChosen(new Set());
      api<Checks>('/api/app/audits').then(setChecks, () => {});
    }
  }
  const toggle = (id: string) =>
    setChosen((c) => {
      const next = new Set(c);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const filtered = !same({ ...filters, sort: NONE.sort }, NONE);
  const view = lists.views.find((v) => same(v.filters, filters));
  const shown = data?.prospects ?? [];
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const names = new Map(lists.people.map((m) => [m.id, m.name]));
  const rows = { prospects: shown, names, canEdit, canDelete, chosen, toggle, change: (method: 'PATCH' | 'DELETE', json: unknown) => run('/api/app/prospects', method, json) };

  return (
    <Card className="!p-0">
      <div className="space-y-3 border-b border-line p-4">
        <div className="grid grid-cols-2 items-center gap-2 sm:flex sm:flex-wrap">
          <Input value={filters.q} onChange={(e) => filter({ q: e.target.value })} type="search" placeholder="Name, city, trade or phone" aria-label="Search prospects" className="col-span-2 min-w-52 flex-1 sm:max-w-xs" />
          {[
            { key: 'status' as const, label: 'Status', any: 'Any status', options: PROSPECT_STATUSES.map((v) => [v, STATUS_LABELS[v]]) },
            { key: 'country' as const, label: 'Country', any: 'Any country', options: COUNTRY_CODES.map((v) => [v, COUNTRIES[v].name]) },
            { key: 'owner' as const, label: 'Who has it', any: 'Anyone', options: [['me', 'Mine'], ['none', 'Nobody yet'], ...lists.people.map((m) => [m.id, m.name])] },
            { key: 'tag' as const, label: 'Tag', any: 'Any tag', options: [...new Set([...lists.tags, ...(filters.tag ? [filters.tag] : [])])].map((t) => [t, t]) },
          ].map(({ key, label, any, options }) => (
            <Select key={key} value={filters[key]} onChange={(e) => filter({ [key]: e.target.value })} aria-label={label} className="sm:!w-auto sm:max-w-44">
              <option value="">{any}</option>
              {options.map(([v, text]) => (
                <option key={v} value={v}>
                  {text}
                </option>
              ))}
            </Select>
          ))}
          <Select value={filters.sort} onChange={(e) => filter({ sort: e.target.value })} aria-label="Order" className="col-span-2 sm:!w-auto">
            <option value="score">Best score first</option>
            <option value="newest">Newest first</option>
          </Select>
        </div>
        <div className="flex min-h-8 flex-wrap items-center gap-2 text-sm">
          {lists.views.length > 0 && (
            <Select value={view?.id ?? ''} onChange={(e) => filter({ ...NONE, ...lists.views.find((v) => v.id === e.target.value)?.filters })} aria-label="Saved view" className="!h-8 !w-auto max-w-52 !py-0 text-xs">
              <option value="">Saved views</option>
              {lists.views.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </Select>
          )}
          {canEdit && view && (
            <Button size="sm" tone="ghost" onClick={() => run('/api/app/views', 'DELETE', { id: view.id }, `View “${view.name}” deleted.`)}>
              Delete this view
            </Button>
          )}
          {canEdit && filtered && !view && !naming && (
            <Button size="sm" onClick={() => setNaming(true)}>
              Save this view
            </Button>
          )}
          {naming && (
            <form
              className="flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                const name = new FormData(e.currentTarget).get('name');
                if (await run('/api/app/views', 'POST', { name, filters }, `View “${name}” saved for your team.`)) setNaming(false);
              }}
            >
              <Input name="name" required minLength={2} maxLength={60} autoFocus placeholder="Name of the view" aria-label="Name of the view" className="!h-8 text-xs" />
              <Button size="sm" type="submit">
                Save
              </Button>
              <Button size="sm" tone="ghost" onClick={() => setNaming(false)}>
                Cancel
              </Button>
            </form>
          )}
          {filtered && (
            <Button size="sm" tone="ghost" onClick={() => filter(NONE)}>
              Clear filters
            </Button>
          )}
          <span className="flex-1" />
          <span className="text-xs text-fg-subtle" role="status">
            {waiting ? `Checking websites, ${waiting.toLocaleString('en')} to go` : data ? `${data.total.toLocaleString('en')} found` : ''}
          </span>
          {canEdit && checks && !waiting && Boolean(data?.total) && (
            <Button size="sm" onClick={() => check({ unchecked: true })} title={`${checks.left.toLocaleString('en')} of ${checks.limit.toLocaleString('en')} checks left this month`}>
              Check unchecked websites
            </Button>
          )}
          {waiting > 0 && (
            <ButtonLink size="sm" href="/app/runs">
              See progress
            </ButtonLink>
          )}
        </div>
      </div>

      {chosen.size > 0 && <BulkBar count={chosen.size} ids={[...chosen]} lists={lists} run={run} check={check} clear={() => setChosen(new Set())} />}
      {error && (
        <div className="p-4">
          <ErrorText message={error} />
        </div>
      )}
      {!data ? (
        !error && (
          <div className="p-4">
            <Skeleton rows={6} />
          </div>
        )
      ) : shown.length === 0 ? (
        filtered ? (
          <Empty title="No prospects match" action={<Button onClick={() => filter(NONE)}>Clear filters</Button>}>
            Change the search, or clear the filters to see everyone.
          </Empty>
        ) : (
          <Empty
            title="No prospects yet"
            action={
              canEdit && (
                <Link href="/app/prospects/import" className="font-medium text-brand underline">
                  Find businesses or import a list
                </Link>
              )
            }
          >
            Search a city for a trade, or bring your own list. You see everything before it is saved.
          </Empty>
        )
      ) : (
        <>
          <ProspectTable {...rows} toggleAll={() => setChosen(shown.every((p) => chosen.has(p.id)) ? new Set() : new Set(shown.map((p) => p.id)))} />
          <ProspectCards {...rows} />
          {shown.some((p) => p.imports?.source_kind === 'openstreetmap') && (
            <p className="border-t border-line px-4 py-3 text-xs text-fg-subtle">
              Includes data from <OsmCredit />, ODbL.
            </p>
          )}
        </>
      )}
      {data && pages > 1 && (
        <nav className="flex items-center justify-end gap-3 border-t border-line p-4 text-sm" aria-label="Pages">
          <Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span className="text-fg-muted">
            Page {page} of {pages}
          </span>
          <Button size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </nav>
      )}
      <Toast message={toast} onDone={() => setToast(null)} />
    </Card>
  );
}

type Run = (path: string, method: 'POST', json: unknown, done?: string) => Promise<boolean>;

/** What can be done to every ticked prospect at once. */
function BulkBar({ count, ids, lists, run, check, clear }: { count: number; ids: string[]; lists: Lists; run: Run; check: (json: unknown) => void; clear: () => void }) {
  const people = `${count} ${count === 1 ? 'prospect' : 'prospects'}`;
  return (
    <div className="sticky top-14 z-10 flex flex-wrap items-center gap-2 border-b border-line bg-muted px-4 py-2.5 text-sm lg:top-16" role="region" aria-label="Change the chosen prospects">
      <span className="font-medium" role="status">
        {people} chosen
      </span>
      <Button size="sm" onClick={() => check({ ids })}>
        Check websites
      </Button>
      <Select
        value=""
        onChange={(e) => run('/api/app/prospects/bulk', 'POST', { ids, assignTo: e.target.value === 'none' ? null : e.target.value }, `${people} assigned.`)}
        aria-label="Give the chosen prospects to"
        className="!h-8 !w-auto !py-0 text-xs"
      >
        <option value="" disabled>
          Give to
        </option>
        <option value="none">Nobody</option>
        {lists.people.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </Select>
      <form
        className="flex gap-1.5"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const tag = new FormData(form).get('tag');
          if (await run('/api/app/prospects/bulk', 'POST', { ids, addTag: tag }, `Tag “${tag}” added to ${people}.`)) form.reset();
        }}
      >
        <Input name="tag" list="bulk-tags" required maxLength={30} placeholder="Tag" aria-label="Tag to add" className="!h-8 !w-32 text-xs" />
        <datalist id="bulk-tags">
          {lists.tags.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
        <Button size="sm" type="submit">
          Add tag
        </Button>
      </form>
      <span className="flex-1" />
      <Button size="sm" tone="ghost" onClick={clear}>
        Clear choice
      </Button>
    </div>
  );
}
