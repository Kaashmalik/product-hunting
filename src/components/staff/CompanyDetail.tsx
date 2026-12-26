'use client';

import { STATUS, statusOf, type Company } from '@/components/staff/Companies';
import { amountOf, MoneyField, SubscriptionCard } from '@/components/staff/Subscription';
import { day, LinkResult, LogList, num, usd, useAsk, useStaff, Waiting, type LogRow } from '@/components/staff/parts';
import { api, Button, Card, Chip, Field, Input, PageHeader, Select, UsageBar } from '@/components/ui';
import { formatMoney, limitsFor, PAY_METHOD_NAMES, PAY_METHODS, PLAN_IDS, PLANS, type Currency, type InvoiceLine, type PayMethod, type PlanId, type Term } from '@/lib/plans';
import { FEATURE_NAMES, FEATURES, staffCan, type StaffRole } from '@/lib/staff';

type Period = { id: string; plan: PlanId; currency: Currency; price: number; started_on: string; ended_on: string | null };
export type StaffInvoice = { id: string; number: string; kind: 'arrears' | 'first' | 'renewal' | 'upgrade'; period_start: string | null; period_end: string | null; due_on: string | null; lines: InvoiceLine[]; currency: Currency; total: number; status: 'open' | 'paid' | 'void'; reference: string | null; paid_at: string | null; created_at: string };
type Payment = { id: string; invoice_id: string; kind: 'payment' | 'refund'; refund_of: string | null; amount: number; currency: Currency; method: PayMethod; reference: string | null; paid_on: string };
type Credit = { id: string; currency: Currency; amount: number; note: string; created_at: string };
type Detail = { company: Company; periods: Period[]; invoices: StaffInvoice[]; terms: Term[]; payments: Payment[]; credits: Credit[]; log: LogRow[] | null; emailReady: boolean };
export const INVOICE_KIND = { arrears: 'for the month', first: 'first term', renewal: 'next term', upgrade: 'upgrade' } as const;
export const INVOICE_CHIP = { open: ['To pay', 'attention'], paid: ['Paid', 'brand'], void: ['Cancelled', 'neutral'] } as const;

export default function CompanyDetail({ id, role }: { id: string; role: StaffRole }) {
  const { data, error, load } = useStaff<Detail>(`/api/platform/company?id=${id}`);
  const { setAsk, dialog } = useAsk(load);
  if (!data) return <Waiting error={error} load={load} rows={6} />;
  const { company: c, periods, invoices, terms, payments, credits, log } = data;
  const afterMonth = periods.length > 0 && !c.subscription?.moved;
  const balance = (currency: Currency) => credits.filter((x) => x.currency === currency).reduce((n, x) => n + Number(x.amount), 0);
  const limits = limitsFor(c);
  const plan = PLANS[c.plan];
  const [label, tone] = STATUS[statusOf(c)];
  const was = { plan: c.plan, status: c.plan_status };
  const change = (path: string, method: string, json: Record<string, unknown>) => api<{ link?: string; emailed?: string }>(path, { method, json: { id, ...json } });
  const stopped = c.plan_status === 'suspended';

  const askPlan = () =>
    setAsk({
      title: `Change the plan of ${c.name}`,
      effect: `Now ${plan.name}, ${label.toLowerCase()}. The new plan starts today. Invoices already made stay as they are. A smaller plan removes nobody.`,
      submit: 'Change the plan',
      fields: (
        <Field label="New plan">
          <Select name="plan" defaultValue={c.plan}>
            {PLAN_IDS.map((p) => (
              <option key={p} value={p}>
                {PLANS[p].name}
                {p !== 'pilot' && `, ${formatMoney(PLANS[p].price.USD, 'USD')} or ${formatMoney(PLANS[p].price.PKR, 'PKR')} a month`}
              </option>
            ))}
            <option value="close">Close the account</option>
          </Select>
        </Field>
      ),
      run: async (f) => void (await change('/api/platform/companies', 'PATCH', { plan: f.plan === 'close' ? c.plan : f.plan, status: f.plan === 'close' ? 'cancelled' : f.plan === 'pilot' ? 'pilot' : 'active', was, reason: f.reason })),
    });
  const askStop = () =>
    setAsk({
      title: stopped ? `Reactivate ${c.name}` : `Suspend ${c.name}`,
      effect: stopped ? 'New work starts again if the plan is still running, and waiting work continues.' : 'New checks, searches, drafts and sends stop at once, and waiting work holds. People can still sign in, read and export. Time already paid for runs on, and no new invoice is made meanwhile. Only staff can end this.',
      submit: stopped ? 'Reactivate' : 'Suspend',
      danger: !stopped,
      run: async (f) => void (await change('/api/platform/companies', 'PATCH', { plan: c.plan, status: stopped ? (c.plan === 'pilot' ? 'pilot' : 'active') : 'suspended', was, reason: f.reason })),
    });
  const canRefund = staffCan(role, 'refunds.manage');
  const askRefund = (p: Payment, left: number) =>
    setAsk({
      title: 'Refund a payment',
      effect: `Up to ${formatMoney(left, p.currency)}. Send the money first, then record it here; or keep it as credit for a later invoice. The invoice and the time paid for stay as they are. To stop the plan, end or suspend it.`,
      submit: 'Record the refund',
      danger: true,
      fields: (
        <>
          <MoneyField name="amount" label={`Amount in ${p.currency}`} value={left} />
          <Field label="How">
            <Select name="method" defaultValue={p.method}>
              {PAY_METHODS.filter((m) => p.method !== 'credit' || m === 'credit').map((m) => (
                <option key={m} value={m}>
                  {m === 'credit' ? 'Keep as credit' : PAY_METHOD_NAMES[m]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Reference of the transfer back" hint="Not needed for credit">
            <Input name="reference" minLength={2} maxLength={120} autoComplete="off" />
          </Field>
        </>
      ),
      run: async (f) => void (await api('/api/platform/refunds', { method: 'POST', json: { ...f, payment: p.id, amount: amountOf(f.amount) } })),
    });
  const askCredit = () =>
    setAsk({
      title: `Give ${c.name} credit`,
      effect: 'For example for days the app did not work. Staff can use it to pay an invoice. It is not money sent to them.',
      submit: 'Give the credit',
      fields: (
        <>
          <MoneyField name="amount" label="Amount" />
          <Field label="Currency">
            <Select name="currency" defaultValue={c.subscription?.currency ?? 'USD'}>
              <option value="USD">US dollars</option>
              <option value="PKR">Pakistani rupees</option>
            </Select>
          </Field>
        </>
      ),
      run: async (f) => void (await api('/api/platform/refunds', { method: 'POST', json: { id, credit: amountOf(f.amount), currency: f.currency, reason: f.reason } })),
    });
  const askLimits = () =>
    setAsk({
      title: `Limits of ${c.name}`,
      effect: 'These replace the limits of the plan. Leave a field empty to follow the plan. The price does not change.',
      submit: 'Save the limits',
      fields: (
        <>
          {(['audits', 'drafts', 'seats'] as const).map((k) => (
            <Field key={k} label={{ audits: 'Website checks a month', drafts: 'AI drafts a month', seats: 'Seats' }[k]} hint={`${plan.name} plan: ${num(plan[k])}`}>
              <Input name={k} type="number" min={k === 'seats' ? 1 : 0} max={k === 'seats' ? 1000 : 100000} defaultValue={c.limits[k] ?? ''} />
            </Field>
          ))}
        </>
      ),
      run: async (f) => void (await change('/api/platform/company', 'PATCH', { limits: Object.fromEntries(['audits', 'drafts', 'seats'].map((k) => [k, f[k] === '' ? null : Number(f[k])])), reason: f.reason })),
    });
  const askOwner = (clearTwoStep: boolean) =>
    setAsk({
      title: clearTwoStep ? 'Turn off the owner’s two-step sign-in' : 'Send the owner a new password link',
      effect: `Check first that the request really comes from ${c.owner?.name}, for example by calling a number you already have. ${data.emailReady ? `The link goes to ${c.owner?.email}. You do not see it.` : 'Email is not set up, so you get the link and pass it on. Do not open it.'}${clearTwoStep ? ' Their password alone will open the account until they set it up again.' : ''}`,
      submit: clearTwoStep ? 'Turn off and send a link' : 'Send the link',
      danger: clearTwoStep,
      run: async (f) => {
        const r = await change('/api/platform/company', 'POST', { clearTwoStep, reason: f.reason });
        return r.link ? <LinkResult link={r.link}>It works once, for 24 hours. Give it to {c.owner?.name} only.</LinkResult> : <p>Sent to {r.emailed}.</p>;
      },
    });

  return (
    <div className="space-y-6">
      <PageHeader
        title={c.name}
        description={`${c.country}, since ${day(c.created_at)}. Owner: ${c.owner ? `${c.owner.name}, ${c.owner.email}, two-step sign-in ${c.owner.two_step ? 'on' : 'off'}` : 'none'}.`}
        actions={
          staffCan(role, 'companies.suspend') && (
            <Button tone={stopped ? 'primary' : 'danger'} onClick={askStop}>
              {stopped ? 'Reactivate' : 'Suspend'}
            </Button>
          )
        }
      />
      <Card
        title={`${plan.name} plan`}
        actions={
          <span className="flex flex-wrap items-center justify-end gap-2">
            <Chip tone={tone}>{label}</Chip>
            {staffCan(role, 'plans.manage') && afterMonth && (
              <Button size="sm" onClick={askPlan}>
                Change the plan
              </Button>
            )}
            {staffCan(role, 'limits.manage') && (
              <Button size="sm" onClick={askLimits}>
                Change limits
              </Button>
            )}
          </span>
        }
      >
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          <UsageBar label="Seats" used={c.seats} limit={limits.seats} text={`${c.seats} of ${limits.seats}`} />
          <UsageBar label="Website checks this month" used={c.checksMonth} limit={limits.audits} text={`${num(c.checksMonth)} of ${num(limits.audits)}`} />
          <UsageBar label="AI drafts this month" used={c.draftsMonth} limit={limits.drafts} text={`${c.draftsMonth} of ${limits.drafts}, ${usd(c.aiMonthUsd)}`} />
          <p className="text-sm text-fg-muted">
            {num(c.prospects)} prospects in all. This month {c.searchesMonth} searches and {c.sendsMonth} CRM sends.
          </p>
        </div>
        {Object.keys(c.limits).length > 0 && <p className="mt-4 text-xs text-fg-subtle">Some limits were agreed with this company and differ from the plan.</p>}
      </Card>
      <SubscriptionCard company={c} terms={terms} canManage={staffCan(role, 'plans.manage')} setAsk={setAsk} />
      <Card title="Features">
        <ul className="divide-y divide-line text-sm">
          {FEATURES.map((name) => {
            const on = !c.off.includes(name);
            return (
              <li key={name} className="flex flex-wrap items-center gap-3 py-2.5">
                <span className="flex-1">{FEATURE_NAMES[name]}</span>
                <Chip tone={on ? 'brand' : 'neutral'}>{on ? 'On' : 'Off'}</Chip>
                {staffCan(role, 'features.manage') && (
                  <Button
                    size="sm"
                    aria-label={`Turn ${on ? 'off' : 'on'} ${FEATURE_NAMES[name]}`}
                    onClick={() =>
                      setAsk({
                        title: `Turn ${on ? 'off' : 'on'}: ${FEATURE_NAMES[name]}`,
                        effect: on ? `${c.name} is told this is not part of their plan. Work already waiting holds until it is on again.` : `${c.name} can use it from now on.`,
                        submit: on ? 'Turn off' : 'Turn on',
                        danger: on,
                        run: async (f) => void (await change('/api/platform/company', 'PATCH', { feature: name, enabled: !on, reason: f.reason })),
                      })
                    }
                  >
                    Turn {on ? 'off' : 'on'}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
      {c.owner && staffCan(role, 'owners.recover') && (
        <Card title="Owner cannot sign in">
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => askOwner(false)}>New password link</Button>
            {staffCan(role, 'owners.link') && (
              <Button tone="danger" onClick={() => askOwner(true)}>
                Lost authenticator
              </Button>
            )}
          </div>
        </Card>
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card
          title="Payments"
          actions={
            canRefund && (
              <Button size="sm" onClick={askCredit}>
                Give credit
              </Button>
            )
          }
        >
          {(['USD', 'PKR'] as const).filter((x) => balance(x)).map((x) => (
            <p key={x} className="mb-2 text-sm font-medium">
              Credit left: {formatMoney(balance(x), x)}
            </p>
          ))}
          {payments.length ? (
            <ul className="divide-y divide-line text-sm">
              {payments.map((p) => {
                const left = Number(p.amount) - payments.filter((x) => x.refund_of === p.id).reduce((n, x) => n + Number(x.amount), 0);
                return (
                  <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                    <span className="min-w-0 flex-1 basis-40 break-words">
                      {p.kind === 'refund' ? `Given back, ${PAY_METHOD_NAMES[p.method].toLowerCase()}` : PAY_METHOD_NAMES[p.method]}
                      <span className="block text-xs text-fg-subtle">{[day(p.paid_on), invoices.find((i) => i.id === p.invoice_id)?.number, p.reference].filter(Boolean).join(', ')}</span>
                    </span>
                    <span className="font-semibold tabular-nums">{formatMoney(p.kind === 'refund' ? -Number(p.amount) : Number(p.amount), p.currency)}</span>
                    {canRefund && p.kind === 'payment' && left > 0 && (
                      <Button size="sm" aria-label={`Refund ${formatMoney(left, p.currency)} of ${day(p.paid_on)}`} onClick={() => askRefund(p, left)}>
                        Refund
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-fg-muted">None recorded.</p>
          )}
        </Card>
        {periods.length > 0 && (
        <Card title="Plans paid after the month">
          {periods.length ? (
            <ul className="divide-y divide-line text-sm">
              {periods.map((p) => (
                <li key={p.id} className="flex flex-wrap justify-between gap-x-3 py-2">
                  <span>
                    {PLANS[p.plan].name}, {formatMoney(Number(p.price), p.currency)} a month
                  </span>
                  <span className="text-fg-muted">
                    {day(p.started_on)} to {p.ended_on ? day(p.ended_on) : 'now'}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-fg-muted">No paid plan so far.</p>
          )}
        </Card>
        )}
        <Card title="Invoices">
          {invoices.length ? (
            <ul className="divide-y divide-line text-sm">
              {invoices.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className="min-w-0 flex-1 break-words">
                    {i.number}, {INVOICE_KIND[i.kind]}
                    <span className="block text-xs text-fg-subtle">{i.lines.map((l) => `${l.label}: ${formatMoney(l.amount, i.currency)}`).join(', ')}</span>
                  </span>
                  <span className="font-semibold">{formatMoney(Number(i.total), i.currency)}</span>
                  <Chip tone={INVOICE_CHIP[i.status][1]}>{INVOICE_CHIP[i.status][0]}</Chip>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-fg-muted">None.</p>
          )}
        </Card>
      </div>
      {log && <Card title="What staff did here">{log.length ? <LogList rows={log} /> : <p className="text-sm text-fg-muted">Nothing yet.</p>}</Card>}
      {dialog}
    </div>
  );
}
