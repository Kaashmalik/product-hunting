'use client';

import { useState } from 'react';
import { when } from '@/components/prospects/labels';
import type { Act } from '@/components/prospects/Decision';
import { Button, Card, Chip, Field, Input, Select, Textarea } from '@/components/ui';
import type { ProspectDetails, Task } from '@/lib/types';

const today = () => new Date().toLocaleDateString('en-CA');
/** A date without a time, read as a calendar day wherever you are. */
export const dayLabel = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
export const isLate = (t: Pick<Task, 'due_on' | 'done_at'>) => !t.done_at && t.due_on !== null && t.due_on < today();

export default function NotesAndTasks({ d, canEdit, act }: { d: ProspectDetails; canEdit: boolean; act: Act }) {
  const [busy, setBusy] = useState(false);
  const name = (id: string | null) => d.people.find((m) => m.id === id)?.name ?? null;
  const tasks = [...d.tasks].sort((a, b) => Number(Boolean(a.done_at)) - Number(Boolean(b.done_at)) || (a.due_on ?? '9').localeCompare(b.due_on ?? '9'));

  async function add(form: HTMLFormElement, path: string) {
    setBusy(true);
    if (await act(path, 'POST', { prospectId: d.prospect.id, ...Object.fromEntries(new FormData(form)) })) form.reset();
    setBusy(false);
  }

  return (
    <>
      <Card title="Tasks">
        {tasks.length === 0 && <p className="text-sm text-fg-muted">Nothing to do here{canEdit ? '. Add the next step so it is not forgotten.' : '.'}</p>}
        <ul className="divide-y divide-line">
          {tasks.map((t) => (
            <li key={t.id} className="flex items-center gap-3 py-2.5 text-sm">
              <input type="checkbox" checked={Boolean(t.done_at)} disabled={!canEdit} onChange={(e) => act('/api/app/tasks', 'PATCH', { id: t.id, done: e.target.checked })} className="size-5 shrink-0 accent-[var(--brand)]" aria-label={`Done: ${t.title}`} />
              <span className={`min-w-0 flex-1 break-words ${t.done_at ? 'text-fg-subtle line-through' : ''}`}>
                {t.title}
                {name(t.assigned_to) && <span className="block text-xs text-fg-subtle">{name(t.assigned_to)}</span>}
              </span>
              {t.due_on && <Chip tone={isLate(t) ? 'attention' : 'neutral'}>{isLate(t) ? `Late, ${dayLabel(t.due_on)}` : dayLabel(t.due_on)}</Chip>}
              {canEdit && (
                <Button size="sm" tone="ghost" onClick={() => act('/api/app/tasks', 'DELETE', { id: t.id })} aria-label={`Delete task ${t.title}`}>
                  Delete
                </Button>
              )}
            </li>
          ))}
        </ul>
        {canEdit && (
          <form
            className="mt-4 grid gap-3 border-t border-line pt-4 sm:grid-cols-[1fr_auto_auto] sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              add(e.currentTarget, '/api/app/tasks');
            }}
          >
            <Field label="New task">
              <Input name="title" required minLength={2} maxLength={200} placeholder="Call on Monday morning" />
            </Field>
            <Field label="Due (optional)">
              <Input name="due_on" type="date" />
            </Field>
            <Field label="For">
              <Select name="assigned_to" defaultValue={d.prospect.assigned_to ?? ''}>
                <option value="">Anyone</option>
                {d.people.filter((m) => m.active).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Button type="submit" disabled={busy} className="sm:col-span-3 sm:justify-self-start">
              Add task
            </Button>
          </form>
        )}
      </Card>
      <Card title="Notes">
        {canEdit && (
          <form
            className="mb-4 space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              add(e.currentTarget, '/api/app/notes');
            }}
          >
            <Textarea name="body" required maxLength={2000} rows={3} placeholder="What did you learn? Keep to business facts." aria-label="New note" />
            <Button type="submit" disabled={busy}>
              Add note
            </Button>
          </form>
        )}
        {d.notes.length === 0 ? (
          <p className="text-sm text-fg-muted">No notes yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {d.notes.map((n) => (
              <li key={n.id} className="py-3 text-sm">
                <p className="whitespace-pre-wrap break-words">{n.body}</p>
                <p className="mt-1 flex items-center gap-3 text-xs text-fg-subtle">
                  {name(n.member_id) ?? 'Former member'}, {when(n.created_at)}
                  {canEdit && (
                    <button type="button" onClick={() => act('/api/app/notes', 'DELETE', { id: n.id })} className="py-1 underline hover:text-fg">
                      Delete
                    </button>
                  )}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
