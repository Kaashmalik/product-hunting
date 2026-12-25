'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { dayLabel, isLate } from '@/components/prospects/NotesAndTasks';
import { api, Button, Card, Chip, Empty, ErrorText, Skeleton } from '@/components/ui';
import type { Person, Task } from '@/lib/types';

/** Every open task, soonest first. A ticked one stays, crossed out, until you leave: a wrong tick is easy to undo. */
export default function Tasks({ canEdit }: { canEdit: boolean }) {
  const [mine, setMine] = useState(true);
  const [data, setData] = useState<{ tasks: Task[]; people: Person[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ tasks: Task[]; people: Person[] }>(`/api/app/tasks${mine ? '?mine=1' : ''}`)
      .then(setData)
      .catch((e: Error) => setError(e.message));
  }, [mine]);
  useEffect(load, [load]);

  async function tick(t: Task, done: boolean) {
    setError(null);
    try {
      await api('/api/app/tasks', { method: 'PATCH', json: { id: t.id, done } });
      setData((d) => d && { ...d, tasks: d.tasks.map((x) => (x.id === t.id ? { ...x, done_at: done ? new Date().toISOString() : null } : x)) });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const names = new Map(data?.people.map((m) => [m.id, m.name]));
  return (
    <Card>
      <div className="mb-4 flex gap-2" role="group" aria-label="Whose tasks">
        {([[true, 'Mine'], [false, 'Everyone’s']] as const).map(([v, label]) => (
          <Button key={label} size="sm" tone={mine === v ? 'secondary' : 'ghost'} aria-pressed={mine === v} onClick={() => setMine(v)}>
            {label}
          </Button>
        ))}
      </div>
      <ErrorText message={error} />
      {!data ? (
        !error && <Skeleton rows={4} />
      ) : data.tasks.length === 0 ? (
        <Empty title={mine ? 'You have no open tasks' : 'No open tasks'}>Add tasks on a prospect, under Notes and tasks.</Empty>
      ) : (
        <ul className="-my-2 divide-y divide-line">
          {data.tasks.map((t) => (
            <li key={t.id} className="flex items-center gap-3 py-3 text-sm">
              <input type="checkbox" checked={Boolean(t.done_at)} disabled={!canEdit} onChange={(e) => tick(t, e.target.checked)} aria-label={`Done: ${t.title}`} className="size-5 shrink-0 accent-[var(--brand)]" />
              <span className="min-w-0 flex-1">
                <span className={`block break-words ${t.done_at ? 'text-fg-subtle line-through' : 'font-medium'}`}>{t.title}</span>
                <span className="text-xs text-fg-subtle">
                  <Link href={`/app/prospects/${t.prospect_id}#notes`} className="underline hover:text-fg">
                    {t.prospects?.name}
                  </Link>
                  {!mine && `, ${(t.assigned_to && names.get(t.assigned_to)) || 'for anyone'}`}
                </span>
              </span>
              {t.due_on && <Chip tone={isLate(t) ? 'attention' : 'neutral'}>{isLate(t) ? `Late, ${dayLabel(t.due_on)}` : dayLabel(t.due_on)}</Chip>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
