'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { DecisionCard } from '@/components/prospects/Decision';
import { ScoreCard, WebsiteCard } from '@/components/prospects/Evidence';
import { useDetails } from '@/components/prospects/useDetails';
import { api, Button, ButtonLink, Empty, ErrorText, Skeleton } from '@/components/ui';
import { HIGH_SCORE } from '@/lib/score';
import type { Prospect } from '@/lib/types';

/** Checked prospects waiting for a decision, best first. J and K move through them; deciding opens the next. */
export default function ReviewQueue({ canEdit }: { canEdit: boolean }) {
  const [list, setList] = useState<{ prospects: Prospect[]; total: number } | null>(null);
  const [id, setId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const items = useRef<HTMLUListElement>(null);
  const details = useDetails(id);

  const load = useCallback(async () => {
    try {
      const next = await api<{ prospects: Prospect[]; total: number }>('/api/app/prospects?queue=1');
      setList(next);
      setId((now) => (now && next.prospects.some((p) => p.id === now) ? now : (next.prospects[0]?.id ?? null)));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    queueMicrotask(load);
  }, [load]);

  const at = list?.prospects.findIndex((p) => p.id === id) ?? -1;
  const move = useCallback(
    (step: number) => {
      const next = list?.prospects[at + step];
      if (!next) return;
      setId(next.id);
      items.current?.querySelector(`[data-id="${next.id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    },
    [list, at],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      if (e.key === 'j') move(1);
      if (e.key === 'k') move(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [move]);

  /** The next one opens at once; the list behind it is then read again. */
  function decided() {
    if (!list) return;
    const rest = list.prospects.filter((p) => p.id !== id);
    setList({ prospects: rest, total: list.total - 1 });
    setId((rest[at] ?? rest[at - 1])?.id ?? null);
    load();
  }

  if (!list) return error ? <ErrorText message={error} /> : <Skeleton rows={8} />;
  if (!list.prospects.length) {
    return (
      <div className="rounded-xl border border-line bg-elevated">
        <Empty title="Nothing is waiting for a decision" action={<ButtonLink href="/app/prospects">Open prospects</ButtonLink>}>
          Prospects appear here once their website has been checked. Check more websites from the list of prospects.
        </Empty>
      </div>
    );
  }
  const { d } = details;
  return (
    <div className="grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)] lg:gap-6">
      <nav aria-label="Waiting for a decision" className="min-w-0 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6.5rem)] lg:self-start lg:overflow-y-auto">
        <p className="mb-2 text-sm text-fg-muted" role="status">
          {list.total.toLocaleString('en')} waiting
          <span className="hidden lg:inline">
            . Press <kbd className="rounded border border-line-strong px-1.5 text-xs">J</kbd> and <kbd className="rounded border border-line-strong px-1.5 text-xs">K</kbd> to move.
          </span>
        </p>
        <ul ref={items} className="flex gap-2 overflow-x-auto pb-1 lg:block lg:divide-y lg:divide-line lg:overflow-hidden lg:rounded-xl lg:border lg:border-line lg:bg-elevated lg:pb-0">
          {list.prospects.map((p) => (
            <li key={p.id} data-id={p.id} className="shrink-0">
              <button
                type="button"
                onClick={() => setId(p.id)}
                aria-current={p.id === id ? 'true' : undefined}
                className={`flex w-52 items-center gap-3 rounded-lg border px-3 py-2.5 text-start text-sm transition-colors lg:w-full lg:rounded-none lg:border-0 ${p.id === id ? 'border-brand bg-brand-soft' : 'border-line bg-elevated hover:bg-muted'}`}
              >
                <span className={`w-8 shrink-0 font-display text-lg font-bold ${p.opportunity !== null && p.opportunity >= HIGH_SCORE ? 'text-brand' : ''}`}>{p.opportunity ?? '?'}</span>
                <span className="min-w-0">
                  <span className="block truncate font-medium">{p.name}</span>
                  <span className="block truncate text-xs text-fg-subtle">{[p.industry, p.city].filter(Boolean).join(', ')}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <section aria-label="Chosen prospect" className="min-w-0">
        <ErrorText message={details.error ?? error} />
        {!d ? (
          !details.error && <Skeleton rows={6} />
        ) : (
          <>
            <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="break-words text-xl font-bold">{d.prospect.name}</h2>
                <p className="text-sm text-fg-muted">
                  {[d.prospect.industry, d.prospect.city, d.prospect.region].filter(Boolean).join(', ')}
                  {d.prospect.website && (
                    <a href={d.prospect.website} target="_blank" rel="noopener noreferrer nofollow" className="ms-2 break-all text-brand underline">
                      Open their website
                    </a>
                  )}
                </p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" disabled={at <= 0} onClick={() => move(-1)}>
                  Previous
                </Button>
                <Button size="sm" disabled={at >= list.prospects.length - 1} onClick={() => move(1)}>
                  Next
                </Button>
                <Link href={`/app/prospects/${d.prospect.id}`} className="inline-flex h-8 items-center px-2 text-xs font-medium underline">
                  Full page
                </Link>
              </div>
            </header>
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_19rem]">
              <div className="min-w-0 space-y-4">
                <ScoreCard p={d.prospect} />
                <WebsiteCard d={d} canEdit={canEdit} onCheck={() => details.act('/api/app/audits', 'POST', { ids: [d.prospect.id] })} />
              </div>
              <div className="min-w-0 xl:sticky xl:top-20 xl:self-start">
                <DecisionCard key={d.prospect.id} d={d} canEdit={canEdit} act={details.act} onDecided={decided} />
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
