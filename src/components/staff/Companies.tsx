'use client';

import Link from 'next/link';
import { useState } from 'react';
import { day, num, usd, useStaff, Waiting } from '@/components/staff/parts';
import { Card, Chip, Empty, Field, Input, Select } from '@/components/ui';
import { limitsFor, PLANS, shownStatus, type Limits, type PlanId, type PlanStatus, type Subscription } from '@/lib/plans';
import type { Feature } from '@/lib/staff';

export type Company = {
  id: string; name: string; country: string; plan: PlanId; plan_status: PlanStatus; active_since: string | null; created_at: string; limits: Partial<Limits>; require_two_step: boolean;
  owner: { name: string; email: string; two_step: boolean } | null; off: Feature[]; seats: number; prospects: number; checksMonth: number; draftsMonth: number; aiMonthUsd: number; searchesMonth: number; sendsMonth: number; openInvoices: number; subscription: Subscription | null;
};
type Shown = ReturnType<typeof shownStatus>;
export const statusOf = (c: Company): Shown => shownStatus(c.plan_status, c.subscription, new Date().toISOString().slice(0, 10));
export const STATUS: Record<Shown, [string, 'neutral' | 'brand' | 'attention']> = { pilot: ['Pilot', 'neutral'], pending: ['Waiting for payment', 'attention'], trial: ['Trial', 'neutral'], active: ['Active', 'brand'], expiring: ['Expiring', 'attention'], ending: ['Will not renew', 'attention'], grace: ['Renewal due', 'attention'], expired: ['Ended', 'neutral'], past_due: ['Payment overdue', 'attention'], suspended: ['Suspended', 'attention'], cancelled: ['Closed', 'neutral'] };

export default function Companies() {
  const { data, error, load } = useStaff<{ companies: Company[] }>('/api/platform/companies');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  if (!data) return <Waiting error={error} load={load} rows={6} />;
  const find = q.trim().toLowerCase();
  const list = data.companies.filter((c) => (!status || statusOf(c) === status) && (!find || `${c.name} ${c.owner?.email ?? ''}`.toLowerCase().includes(find)));
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_14rem]">
        <Field label="Find a company">
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or owner’s email" />
        </Field>
        <Field label="Status">
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            {Object.entries(STATUS).map(([k, [label]]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Card>
        <p className="sr-only" role="status">
          {list.length} companies
        </p>
        {list.length === 0 ? (
          <Empty title={data.companies.length ? 'No company matches' : 'No companies yet'}>{data.companies.length ? 'Change the search or the status.' : 'They appear here when someone signs up with the sign-up code.'}</Empty>
        ) : (
          <ul className="-my-2 divide-y divide-line">
            {list.map((c) => {
              const [label, tone] = STATUS[statusOf(c)];
              const limits = limitsFor(c);
              return (
                <li key={c.id} className="py-3 text-sm">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <Link href={`/staff/companies/${c.id}`} className="min-w-0 flex-1 break-words font-semibold text-brand underline-offset-2 hover:underline">
                      {c.name}
                    </Link>
                    <span className="text-fg-muted">{PLANS[c.plan].name}</span>
                    <Chip tone={tone}>{label}</Chip>
                    {c.openInvoices > 0 && <Chip tone="attention">{c.openInvoices} to pay</Chip>}
                  </div>
                  <p className="mt-1 text-xs text-fg-subtle">
                    {[`since ${day(c.created_at)}`, c.country, `${c.seats} of ${limits.seats} seats`, `${num(c.prospects)} prospects`, `${num(c.checksMonth)} of ${num(limits.audits)} checks`, `${c.draftsMonth} of ${limits.drafts} drafts`, `AI ${usd(c.aiMonthUsd)}`].join(' · ')}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
