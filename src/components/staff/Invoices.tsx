'use client';

import Link from 'next/link';
import { useState } from 'react';
import { INVOICE_CHIP, type StaffInvoice } from '@/components/staff/CompanyDetail';
import { day, useAsk, useStaff, Waiting } from '@/components/staff/parts';
import { api, Button, Card, Chip, Field, Input } from '@/components/ui';
import { formatMoney, isOverdue } from '@/lib/plans';

type Row = StaffInvoice & { tenant_id: string; tenants: { name: string } | null };

export default function Invoices({ canSettle }: { canSettle: boolean }) {
  const { data, error, load } = useStaff<{ open: Row[]; settled: Row[] }>('/api/platform/invoices');
  const [now] = useState(() => Date.now());
  const { setAsk, dialog } = useAsk(load);
  if (!data) return <Waiting error={error} load={load} />;
  const settle = (i: Row, paid: boolean) => {
    const amount = formatMoney(Number(i.total), i.currency);
    setAsk({
      title: paid ? `Confirm ${amount} for ${i.number}` : `Cancel invoice ${i.number}`,
      effect: paid ? `Only after you saw ${amount} from ${i.tenants?.name} arrive in the bank or wallet. This cannot be undone.` : `${i.tenants?.name} no longer has to pay ${amount}. The invoice stays in the list as cancelled. This cannot be undone.`,
      submit: paid ? 'Mark as paid' : 'Cancel the invoice',
      danger: !paid,
      fields: paid && (
        <Field label="Payment reference" hint="From the bank or wallet. The customer sees it.">
          <Input name="reference" required minLength={2} maxLength={120} autoComplete="off" />
        </Field>
      ),
      run: async (f) => void (await api('/api/platform/invoices', { method: 'PATCH', json: { id: i.id, action: paid ? 'mark_paid' : 'void', reference: f.reference, reason: f.reason } })),
    });
  };
  const line = (i: Row) => {
    const late = i.status === 'open' && isOverdue(i.created_at, now);
    return (
      <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 text-sm">
        <span className="min-w-0 flex-1 basis-56">
          <Link href={`/staff/companies/${i.tenant_id}`} className="break-words font-semibold text-brand underline-offset-2 hover:underline">
            {i.tenants?.name}
          </Link>
          <span className="block break-words text-xs text-fg-subtle">
            {i.number}, for {day(i.period_start)} to {day(i.period_end)}, made {day(i.created_at)}
            {i.paid_at && `, paid ${day(i.paid_at)}`}
            {i.reference && `, reference ${i.reference}`}
          </span>
        </span>
        <span className="font-semibold tabular-nums">{formatMoney(Number(i.total), i.currency)}</span>
        <Chip tone={INVOICE_CHIP[i.status][1]}>{late ? 'Overdue' : INVOICE_CHIP[i.status][0]}</Chip>
        {canSettle && i.status === 'open' && (
          <span className="flex gap-2">
            <Button size="sm" onClick={() => settle(i, true)} aria-label={`Confirm payment of ${i.number}`}>
              Confirm payment
            </Button>
            <Button size="sm" tone="ghost" onClick={() => settle(i, false)} aria-label={`Cancel ${i.number}`}>
              Cancel
            </Button>
          </span>
        )}
      </li>
    );
  };
  return (
    <div className="space-y-6">
      <Card title="To pay">{data.open.length ? <ul className="-my-2 divide-y divide-line">{data.open.map(line)}</ul> : <p className="text-sm text-fg-muted">Every invoice is settled.</p>}</Card>
      <Card title="Settled">{data.settled.length ? <ul className="-my-2 divide-y divide-line">{data.settled.map(line)}</ul> : <p className="text-sm text-fg-muted">None yet.</p>}</Card>
      {dialog}
    </div>
  );
}
