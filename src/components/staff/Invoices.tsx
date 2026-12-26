'use client';

import Link from 'next/link';
import { useState } from 'react';
import { INVOICE_CHIP, INVOICE_KIND, type StaffInvoice } from '@/components/staff/CompanyDetail';
import { day, useAsk, useStaff, Waiting } from '@/components/staff/parts';
import { amountOf, MoneyField } from '@/components/staff/Subscription';
import { api, Button, Card, Chip, Field, Input, Select } from '@/components/ui';
import { dueOn, formatMoney, PAY_METHOD_NAMES, PAY_METHODS } from '@/lib/plans';

type Row = StaffInvoice & { tenant_id: string; tenants: { name: string } | null };

export default function Invoices({ canSettle }: { canSettle: boolean }) {
  const { data, error, load } = useStaff<{ open: Row[]; settled: Row[]; paid: Record<string, number> }>('/api/platform/invoices');
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const { setAsk, dialog } = useAsk(load);
  if (!data) return <Waiting error={error} load={load} />;
  const settle = (i: Row, paid: boolean) => {
    const left = Number(i.total) - (data.paid[i.id] ?? 0);
    const amount = formatMoney(left, i.currency);
    setAsk({
      title: paid ? `Confirm a payment for ${i.number}` : `Cancel invoice ${i.number}`,
      effect: paid ? `${amount} is open. Enter only what you saw arrive from ${i.tenants?.name}. ${i.kind === 'arrears' ? '' : 'Once all of it is paid, the plan starts or goes on. '}A mistake is corrected with a refund, not by deleting.` : `${i.tenants?.name} no longer has to pay ${amount}. The invoice stays in the list as cancelled. This cannot be undone.${i.kind === 'renewal' ? ' A new one is made tomorrow unless you end the subscription.' : ''}`,
      submit: paid ? 'Confirm the payment' : 'Cancel the invoice',
      danger: !paid,
      fields: paid && (
        <>
          <MoneyField name="amount" label={`Amount in ${i.currency}`} value={left} />
          <Field label="How it was paid">
            <Select name="method" defaultValue="bank">
              {PAY_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m === 'credit' ? 'Credit this company has' : PAY_METHOD_NAMES[m]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Payment reference" hint="From the bank or wallet; each counts once. Not needed for credit. The customer sees it.">
            <Input name="reference" minLength={2} maxLength={120} autoComplete="off" />
          </Field>
          <Field label="Day it arrived">
            <Input name="paidOn" type="date" max={today} defaultValue={today} />
          </Field>
        </>
      ),
      run: async (f) => void (await (paid ? api('/api/platform/invoices', { method: 'POST', json: { ...f, id: i.id, amount: amountOf(f.amount) } }) : api('/api/platform/invoices', { method: 'PATCH', json: { id: i.id, action: 'void', reason: f.reason } }))),
    });
  };
  const line = (i: Row) => {
    const late = i.status === 'open' && dueOn(i) < today;
    const part = i.status === 'open' ? (data.paid[i.id] ?? 0) : 0;
    return (
      <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 text-sm">
        <span className="min-w-0 flex-1 basis-56">
          <Link href={`/staff/companies/${i.tenant_id}`} className="break-words font-semibold text-brand underline-offset-2 hover:underline">
            {i.tenants?.name}
          </Link>
          <span className="block break-words text-xs text-fg-subtle">
            {i.number}, {INVOICE_KIND[i.kind]}
            {i.period_start && i.period_end && `, ${day(i.period_start)} to ${day(i.period_end)}`}, made {day(i.created_at)}
            {i.status === 'open' && `, due ${day(dueOn(i))}`}
            {part > 0 && `, ${formatMoney(part, i.currency)} already paid`}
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
