'use client';

import Link from 'next/link';
import { Stat, time, usd, useStaff, Waiting } from '@/components/staff/parts';
import { Card, Chip } from '@/components/ui';
import { FEATURE_NAMES, type Feature } from '@/lib/staff';

export type SwitchRow = { name: Feature; paused: boolean; reason: string | null; updated_at: string };
type Health = {
  companies: Record<string, number>;
  invoices: { open: number; late: number };
  queue: { waiting: number; running: number; stuck: number; oldestWaitingMinutes: number };
  last24h: { done: number; failed: number };
  errors24h: Record<string, number>;
  aiMonthUsd: number;
  aiMonthCapUsd: number;
  switches: SwitchRow[];
};

/** Is it working, and does anything need a person? */
export default function Overview() {
  const { data: h, error, load } = useStaff<Health>('/api/platform/overview');
  if (!h) return <Waiting error={error} load={load} />;
  const total = Object.values(h.companies).reduce((a, b) => a + b, 0);
  const errors = Object.entries(h.errors24h).sort((a, b) => b[1] - a[1]);
  const paused = h.switches.filter((s) => s.paused);
  // The queue is worked through every minute, so anything waiting longer means the minute job is not running.
  const slow = h.queue.oldestWaitingMinutes > 10 && !paused.length;
  const todo = [
    slow && { text: `Work has waited ${h.queue.oldestWaitingMinutes} minutes. Check that the minute job runs`, href: '/staff/work' },
    h.queue.stuck > 0 && { text: `${h.queue.stuck} running longer than 10 minutes`, href: '/staff/work' },
    h.last24h.failed > 0 && { text: `${h.last24h.failed} failed for good since yesterday`, href: '/staff/work' },
    h.invoices.late > 0 && { text: `${h.invoices.late} ${h.invoices.late === 1 ? 'invoice is' : 'invoices are'} overdue`, href: '/staff/invoices' },
    h.companies.suspended > 0 && { text: `${h.companies.suspended} suspended ${h.companies.suspended === 1 ? 'company' : 'companies'}`, href: '/staff/companies' },
    h.aiMonthUsd >= h.aiMonthCapUsd * 0.8 && { text: `AI spending is at ${usd(h.aiMonthUsd)} of ${usd(h.aiMonthCapUsd)}`, href: '/staff' },
    ...paused.map((s) => ({ text: `${FEATURE_NAMES[s.name]} paused for everyone since ${time(s.updated_at)}`, href: '/staff' })),
  ].filter(Boolean) as { text: string; href: string }[];
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Companies" value={total} note={Object.entries(h.companies).map(([k, n]) => `${n} ${k.replace('_', ' ')}`).join(', ')} />
        <Stat label="Open invoices" value={h.invoices.open} note={h.invoices.late ? `${h.invoices.late} overdue` : 'None overdue'} bad={h.invoices.late > 0} />
        <Stat label="Work waiting" value={h.queue.waiting} note={`${h.last24h.done} done and ${h.last24h.failed} failed in 24 hours`} bad={slow} />
        <Stat label="AI this month" value={usd(h.aiMonthUsd)} note={`of ${usd(h.aiMonthCapUsd)} for everyone together`} bad={h.aiMonthUsd >= h.aiMonthCapUsd * 0.8} />
      </div>
      <Card title="Needs attention">
        {todo.length ? (
          <ul className="space-y-2 text-sm">
            {todo.map((t) => (
              <li key={t.text}>
                <Link href={t.href} className="font-medium text-attention underline-offset-2 hover:underline">
                  {t.text}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-muted">Nothing right now.</p>
        )}
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Errors in the last 24 hours">
          {errors.length ? (
            <ul className="divide-y divide-line text-sm">
              {errors.map(([source, n]) => (
                <li key={source} className="flex justify-between gap-3 py-2">
                  <span className="min-w-0 break-all">{source}</span>
                  <span className="tabular-nums">{n}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-fg-muted">None.</p>
          )}
          <p className="mt-3 text-xs text-fg-subtle">Counts only. The text can quote customer data, so it stays in the database.</p>
        </Card>
        <Card title="Platform switches">
          <ul className="divide-y divide-line text-sm">
            {h.switches.map((s) => (
              <li key={s.name} className="flex justify-between gap-3 py-2">
                <span>{FEATURE_NAMES[s.name]}</span>
                <Chip tone={s.paused ? 'attention' : 'brand'}>{s.paused ? 'Paused' : 'Running'}</Chip>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
