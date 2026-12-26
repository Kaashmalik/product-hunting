'use client';

import Link from 'next/link';
import { useState } from 'react';
import { STATUS_LABELS } from '@/components/prospects/labels';
import { ScoreBar } from '@/components/prospects/ScoreBar';
import { Button, Chip, Select } from '@/components/ui';
import { HIGH_SCORE } from '@/lib/score';
import { OPEN_STATUSES, type Prospect } from '@/lib/types';

type Rows = {
  prospects: Prospect[];
  names: Map<string, string>;
  canEdit: boolean;
  canDelete: boolean;
  chosen: ReadonlySet<string>;
  toggle: (id: string) => void;
  change: (method: 'PATCH' | 'DELETE', json: unknown) => Promise<boolean>;
};

const host = (p: Prospect) => (p.website ? new URL(p.website).hostname.replace(/^www\./, '') : null);
const place = (p: Prospect) => [p.city, p.region ?? p.country].filter(Boolean).join(', ');

export function Score({ p }: { p: Prospect }) {
  if (p.opportunity === null) return <span className="text-xs text-fg-subtle">{p.audited_at ? 'Unknown' : 'Not checked'}</span>;
  return (
    <span className="block w-24 shrink-0">
      <span className="flex items-baseline justify-between gap-2">
        <span className={`font-display text-lg font-bold leading-6 ${p.opportunity >= HIGH_SCORE ? 'text-brand' : ''}`}>{p.opportunity}</span>
        <span className="whitespace-nowrap text-[11px] text-fg-subtle">{p.confidence}% sure</span>
      </span>
      {p.score_detail && <ScoreBar detail={p.score_detail} />}
    </span>
  );
}

function Status({ p, canEdit, change }: { p: Prospect } & Pick<Rows, 'canEdit' | 'change'>) {
  if (!canEdit || !(OPEN_STATUSES as readonly string[]).includes(p.status)) return <Chip tone={p.status === 'qualified' ? 'brand' : p.status === 'rejected' ? 'attention' : 'neutral'}>{STATUS_LABELS[p.status]}</Chip>;
  return (
    <Select value={p.status} onChange={(e) => change('PATCH', { id: p.id, status: e.target.value })} aria-label={`Status of ${p.name}`} className="!h-8 !w-auto !py-0 text-xs">
      {OPEN_STATUSES.map((s) => (
        <option key={s} value={s}>
          {STATUS_LABELS[s]}
        </option>
      ))}
    </Select>
  );
}

const Tags = ({ tags }: { tags: string[] }) =>
  tags.length > 0 && (
    <span className="mt-1 flex flex-wrap gap-1">
      {tags.map((t) => (
        <Chip key={t}>{t}</Chip>
      ))}
    </span>
  );

const Tick = ({ p, chosen, toggle }: { p: Prospect } & Pick<Rows, 'chosen' | 'toggle'>) => (
  <input type="checkbox" checked={chosen.has(p.id)} onChange={() => toggle(p.id)} aria-label={`Choose ${p.name}`} className="size-4 accent-[var(--brand)]" />
);

export function ProspectTable({ prospects, names, canEdit, canDelete, chosen, toggle, toggleAll, change }: Rows & { toggleAll: () => void }) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const th = 'px-3 py-2.5 text-start font-medium';
  return (
    <div className="relative hidden overflow-x-auto md:block">
      <table className="w-full text-sm">
        <thead className="border-b border-line text-xs text-fg-subtle">
          <tr>
            {canEdit && (
              <th className="w-10 py-2.5 pe-1 ps-4 text-start">
                <input type="checkbox" checked={prospects.every((p) => chosen.has(p.id))} onChange={toggleAll} aria-label="Choose everyone on this page" className="size-4 accent-[var(--brand)]" />
              </th>
            )}
            {['Score', 'Business', 'Place', 'Contact', 'Who has it', 'Source', 'Status'].map((h) => (
              <th key={h} className={th}>
                {h}
              </th>
            ))}
            {canDelete && (
              <th className={th}>
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {prospects.map((p) => (
            <tr key={p.id} className={`align-top transition-colors ${chosen.has(p.id) ? 'bg-brand-soft/50' : 'hover:bg-muted/40'}`}>
              {canEdit && (
                <td className="py-3.5 pe-1 ps-4">
                  <Tick p={p} chosen={chosen} toggle={toggle} />
                </td>
              )}
              <td className="px-3 py-3">
                <Score p={p} />
              </td>
              <td className="max-w-64 px-3 py-3">
                <Link href={`/app/prospects/${p.id}`} className="block break-words font-semibold hover:text-brand hover:underline">
                  {p.name}
                </Link>
                {p.website ? (
                  <a href={p.website} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-xs text-brand hover:underline">
                    {host(p)}
                  </a>
                ) : (
                  <span className="text-xs text-fg-subtle">{p.contact_hidden ? 'Do not contact' : 'No website given'}</span>
                )}
                <Tags tags={p.tags} />
              </td>
              <td className="px-3 py-3">
                {place(p) || <span className="text-fg-subtle">{p.contact_hidden ? 'Do not contact' : 'Not known'}</span>}
                {p.industry && <span className="block text-xs text-fg-subtle">{p.industry}</span>}
              </td>
              <td className="px-3 py-3">
                <span className="whitespace-nowrap">{p.phone_e164}</span>
                {p.email && <span className="block max-w-44 truncate text-xs text-fg-subtle" title={p.email}>{p.email}</span>}
                {!p.phone_e164 && !p.email && <span className="text-fg-subtle">{p.contact_hidden ? 'Do not contact' : 'Not known'}</span>}
              </td>
              <td className="px-3 py-3">{(p.assigned_to && names.get(p.assigned_to)) || <span className="text-fg-subtle">Nobody</span>}</td>
              <td className="px-3 py-3 text-xs text-fg-muted">
                {p.imports?.source_name}
              </td>
              <td className="px-3 py-3">
                <Status p={p} canEdit={canEdit} change={change} />
              </td>
              {canDelete && (
                <td className="py-3 pe-4 ps-1 text-end">
                  {confirming === p.id ? (
                    <span className="flex justify-end gap-1">
                      <Button
                        size="sm"
                        tone="danger"
                        onClick={() => {
                          setConfirming(null);
                          change('DELETE', { id: p.id });
                        }}
                      >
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
  );
}

/** The same list on a phone. */
export function ProspectCards({ prospects, names, canEdit, chosen, toggle, change }: Rows) {
  return (
    <ul className="divide-y divide-line md:hidden">
      {prospects.map((p) => (
        <li key={p.id} className={`flex gap-3 p-4 ${chosen.has(p.id) ? 'bg-brand-soft/50' : ''}`}>
          {canEdit && (
            <span className="pt-0.5">
              <Tick p={p} chosen={chosen} toggle={toggle} />
            </span>
          )}
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link href={`/app/prospects/${p.id}`} className="block break-words font-semibold">
                  {p.name}
                </Link>
                <p className="break-words text-xs text-fg-muted">{[p.industry, place(p)].filter(Boolean).join(', ')}</p>
                <p className="break-all text-xs text-fg-subtle">{host(p) ?? (p.contact_hidden ? 'Do not contact' : 'No website given')}</p>
                <Tags tags={p.tags} />
              </div>
              <Score p={p} />
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-fg-subtle">
              <Status p={p} canEdit={canEdit} change={change} />
              {p.assigned_to && names.get(p.assigned_to)}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
