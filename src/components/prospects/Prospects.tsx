'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { STATUS_LABELS } from '@/components/prospects/labels';
import { api, Button, Card, Chip, ErrorText, Input, Select, Skeleton } from '@/components/ui';
import { COUNTRIES, COUNTRY_CODES } from '@/lib/places';
import { HIGH_SCORE } from '@/lib/score';
import { OPEN_STATUSES, PROSPECT_STATUSES, type Prospect } from '@/lib/types';

type Checks = { waiting: number; used: number; limit: number; left: number };
type Page = { prospects: Prospect[]; total: number; page: number; pageSize: number };

export default function Prospects({ canEdit, canDelete }: { canEdit: boolean; canDelete: boolean }) {
  const [filters, setFilters] = useState({ q: '', status: '', country: '', sort: 'score', page: 1 });
  const [data, setData] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [checks, setChecks] = useState<Checks | null>(null);
  const latest = useRef(0);

  const load = useCallback(() => {
    const mine = ++latest.current;
    const params = new URLSearchParams(Object.entries(filters).map(([k, v]) => [k, String(v)]));
    api<Page>(`/api/app/prospects?${params}`)
      .then((d) => {
        // A slow answer to an older search must not replace a newer one.
        if (mine !== latest.current) return;
        setData(d);
        setError(null);
      })
      .catch((e: Error) => mine === latest.current && setError(e.message));
  }, [filters]);
  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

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

  async function checkWebsites() {
    setError(null);
    try {
      await api('/api/app/audits', { method: 'POST', json: { unchecked: true } });
      setChecks(await api<Checks>('/api/app/audits'));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const filter = (patch: Partial<typeof filters>) => setFilters((f) => ({ ...f, page: 1, ...patch }));

  async function change(method: 'PATCH' | 'DELETE', json: Record<string, unknown>) {
    setConfirming(null);
    try {
      await api('/api/app/prospects', { method, json });
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const filtered = Boolean(filters.q || filters.status || filters.country);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Input value={filters.q} onChange={(e) => filter({ q: e.target.value })} placeholder="Search name, city, trade or phone" aria-label="Search prospects" className="max-w-xs" />
        <Select value={filters.status} onChange={(e) => filter({ status: e.target.value })} aria-label="Status" className="!w-auto">
          <option value="">Any status</option>
          {PROSPECT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </Select>
        <Select value={filters.country} onChange={(e) => filter({ country: e.target.value })} aria-label="Country" className="!w-auto">
          <option value="">Any country</option>
          {COUNTRY_CODES.map((c) => (
            <option key={c} value={c}>
              {COUNTRIES[c].name}
            </option>
          ))}
        </Select>
        <Select value={filters.sort} onChange={(e) => filter({ sort: e.target.value })} aria-label="Order" className="!w-auto">
          <option value="score">Best score first</option>
          <option value="newest">Newest first</option>
        </Select>
        <span className="flex-1" />
        {data && <span className="text-xs text-fg-subtle">{data.total.toLocaleString('en')} found</span>}
      </div>
      {checks && Boolean(data?.total) && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-muted/40 px-3 py-2 text-sm">
          <span className="flex-1 text-fg-muted" role="status">
            {waiting ? `Checking websites: ${waiting.toLocaleString('en')} to go.` : `${checks.left.toLocaleString('en')} of ${checks.limit.toLocaleString('en')} website checks left this month.`}
          </span>
          {canEdit && !waiting && (
            <Button size="sm" tone="primary" onClick={checkWebsites}>
              Check unchecked websites
            </Button>
          )}
        </div>
      )}
      <ErrorText message={error} />
      {!data ? (
        !error && <Skeleton rows={6} />
      ) : data.prospects.length === 0 ? (
        <p className="py-10 text-center text-sm text-fg-muted">{filtered ? 'No prospects match. Clear a filter or change the search.' : canEdit ? 'No prospects yet. Import a CSV file to add your first list.' : 'No prospects yet.'}</p>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-fg-subtle">
              <tr>
                {['Score', 'Business', 'Place', 'Contact', 'Source', 'Status', ...(canDelete ? [''] : [])].map((h) => (
                  <th key={h || 'actions'} className="py-2 pe-4 text-start font-semibold">
                    {h || <span className="sr-only">Actions</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.prospects.map((p) => (
                <tr key={p.id} className="align-top">
                  <td className="py-3 pe-4">
                    {p.opportunity === null ? (
                      <span className="text-xs text-fg-subtle">{p.audited_at ? 'Unknown' : 'Not checked'}</span>
                    ) : (
                      <>
                        <Chip tone={p.opportunity >= HIGH_SCORE ? 'brand' : 'neutral'}>{p.opportunity}</Chip>
                        <p className="mt-1 whitespace-nowrap text-[11px] text-fg-subtle">{p.confidence}% sure</p>
                      </>
                    )}
                  </td>
                  <td className="py-3 pe-4">
                    <Link href={`/app/prospects/${p.id}`} className="block font-semibold hover:text-brand hover:underline">
                      {p.name}
                    </Link>
                    {p.website ? (
                      <a href={p.website} target="_blank" rel="noopener noreferrer nofollow" className="text-xs text-brand hover:underline">
                        {new URL(p.website).hostname.replace(/^www\./, '')}
                      </a>
                    ) : (
                      <span className="text-xs text-fg-subtle">No website given</span>
                    )}
                  </td>
                  <td className="py-3 pe-4">
                    <p>{[p.city, p.region].filter(Boolean).join(', ') || '—'}</p>
                    <p className="text-xs text-fg-subtle">{[p.industry, p.country].filter(Boolean).join(' · ')}</p>
                  </td>
                  <td className="py-3 pe-4">
                    <p className="whitespace-nowrap">{p.phone_e164 ?? '—'}</p>
                    {p.email && <p className="text-xs text-fg-subtle">{p.email}</p>}
                  </td>
                  <td className="py-3 pe-4 text-xs text-fg-muted">
                    {p.imports?.source_name}
                    {p.imports?.source_kind === 'openstreetmap' && (
                      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="block hover:underline">
                        © OpenStreetMap contributors
                      </a>
                    )}
                  </td>
                  <td className="py-3 pe-4">
                    {canEdit && (OPEN_STATUSES as readonly string[]).includes(p.status) ? (
                      <Select value={p.status} onChange={(e) => change('PATCH', { id: p.id, status: e.target.value })} aria-label={`Status of ${p.name}`} className="!h-8 !w-auto !py-0 text-xs">
                        {OPEN_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {STATUS_LABELS[s]}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <Chip tone={p.status === 'qualified' ? 'brand' : p.status === 'rejected' ? 'attention' : 'neutral'}>{STATUS_LABELS[p.status]}</Chip>
                    )}
                  </td>
                  {canDelete && (
                    <td className="py-3 text-end">
                      {confirming === p.id ? (
                        <span className="flex justify-end gap-1">
                          <Button size="sm" tone="danger" onClick={() => change('DELETE', { id: p.id })}>
                            Delete for good
                          </Button>
                          <Button size="sm" tone="ghost" onClick={() => setConfirming(null)}>
                            Keep
                          </Button>
                        </span>
                      ) : (
                        <Button size="sm" tone="ghost" onClick={() => setConfirming(p.id)} aria-label={`Delete ${p.name}`}>
                          Delete
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && pages > 1 && (
        <nav className="mt-4 flex items-center justify-end gap-3 text-sm" aria-label="Pages">
          <Button size="sm" disabled={filters.page <= 1} onClick={() => filter({ page: filters.page - 1 })}>
            Previous
          </Button>
          <span className="text-fg-muted">
            Page {filters.page} of {pages}
          </span>
          <Button size="sm" disabled={filters.page >= pages} onClick={() => filter({ page: filters.page + 1 })}>
            Next
          </Button>
        </nav>
      )}
    </Card>
  );
}
