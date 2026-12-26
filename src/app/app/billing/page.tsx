import { Card, Chip, PageHeader, UsageBar } from '@/components/ui';
import { EndSubscription } from '@/components/settings/EndSubscription';
import { can } from '@/lib/roles';
import { currencyFor, dueOn, formatMoney, GRACE_DAYS, limitsFor, planWorks, PLANS, shownStatus, type Currency, type Subscription } from '@/lib/plans';
import { tenantDb } from '@/lib/server/db';
import { requirePageSession } from '@/lib/server/session';
import type { InvoiceRow } from '@/lib/types';

const STATUS = { pilot: 'Pilot', pending: 'Waiting for payment', trial: 'Trial', active: 'Active', expiring: 'Active, ends soon', ending: 'Active, will not renew', grace: 'Renewal due', expired: 'Ended', past_due: 'Payment overdue', suspended: 'Paused by MTK', cancelled: 'Closed' } as const;
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Plan, this month's use and invoices. Payment is by bank or wallet transfer; MTK confirms it. */
export default async function BillingPage() {
  const s = await requirePageSession('billing.read');
  const db = tenantDb(s.tenantId);
  const now = new Date();
  const month = `gte.${new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()}`;
  const [checks, runs, seats, invoices, agreed, sub, payments, credits] = await Promise.all([
    db.count('audits', { created_at: month, status: 'neq.cancelled' }),
    db.selectAll<{ status: string; cost_micros: number }>('ai_runs', { created_at: month, select: 'id,status,cost_micros' }),
    db.count('members', { active: 'eq.true' }),
    db.select<InvoiceRow>('invoices', { order: 'created_at.desc', limit: 24 }),
    db.one<{ price: number; currency: Currency }>('subscription_periods', { ended_on: 'is.null', select: 'price,currency' }),
    db.one<Subscription>('subscriptions'),
    db.selectAll<{ invoice_id: string; kind: string; amount: number }>('payments', { select: 'id,invoice_id,kind,amount' }),
    db.selectAll<{ currency: Currency; amount: number }>('credits', { select: 'id,currency,amount' }),
  ]);
  const plan = PLANS[s.tenant.plan];
  const limits = limitsFor(s.tenant);
  // What was agreed when the plan started, not today's price list.
  const currency = agreed?.currency ?? currencyFor(s.tenant.country);
  const price = Number(agreed?.price ?? plan.price[currency]);
  const today = now.toISOString().slice(0, 10);
  const paidOn = (id: string) => payments.filter((p) => p.invoice_id === id).reduce((n, p) => n + (p.kind === 'payment' ? 1 : -1) * Number(p.amount), 0);
  const credit = (['USD', 'PKR'] as const).map((c) => [c, credits.filter((x) => x.currency === c).reduce((n, x) => n + Number(x.amount), 0)] as const).filter(([, n]) => n > 0);
  const running = sub?.moved && ['trial', 'active', 'grace'].includes(s.tenant.plan_status);
  const until = sub?.paid_until ?? sub?.trial_ends;
  const about = !sub?.moved
    ? price
      ? `${formatMoney(price, currency)} a month, paid after the month. To change your plan, contact MTK.`
      : 'Free during the pilot. We will agree a plan with you before anything is charged.'
    : [
        s.tenant.plan_status === 'pending' && 'It starts on the day MTK confirms your payment.',
        sub.trial_ends && sub.trial_ends > today && `Your trial runs until ${day(sub.trial_ends)}.`,
        sub.paid_until && sub.paid_until > today && `Paid until ${day(sub.paid_until)}.`,
        s.tenant.plan_status === 'grace' && sub.paid_until && `Your last term ended on ${day(sub.paid_until)}. You can work for ${GRACE_DAYS} more days while you pay.`,
        !sub.ending && s.tenant.plan_status !== 'expired' && `${sub.paid_until ? 'Next term' : 'First term'}: ${PLANS[sub.plan].name}, ${formatMoney(Number(sub.price), sub.currency)} for one ${sub.cycle}, paid before it starts.`,
        running && sub.ending && 'It ends then and does not renew. You can still read and export after that.',
        s.tenant.plan_status === 'expired' && 'It has ended. You can still read and export everything. To start again, contact MTK.',
        running && !sub.ending && 'To change your plan, contact MTK.',
      ]
        .filter(Boolean)
        .join(' ');
  const spent = runs.reduce((n, r) => n + Number(r.cost_micros), 0) / 1_000_000;
  const howToPay = (process.env.PAYMENT_INSTRUCTIONS || '').trim();
  const drafts = runs.filter((r) => r.status !== 'failed').length;
  const use = [
    { label: 'Website checks', used: checks, limit: limits.audits, text: `${checks.toLocaleString('en')} of ${limits.audits.toLocaleString('en')}` },
    { label: 'AI drafts', used: drafts, limit: limits.drafts, text: `${drafts} of ${limits.drafts}` },
    { label: 'AI spending', used: spent * 100, limit: s.tenant.ai_monthly_cents, text: `$${spent.toFixed(2)} of $${(s.tenant.ai_monthly_cents / 100).toFixed(2)}` },
    { label: 'Seats', used: seats, limit: limits.seats, text: `${seats} of ${limits.seats}` },
  ];
  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6">
      <PageHeader title="Billing" description="Your plan, what you used this month, and your invoices." />
      <Card title={`${plan.name} plan`} actions={<Chip tone={planWorks(s.tenant.plan_status) ? 'brand' : 'attention'}>{STATUS[shownStatus(s.tenant.plan_status, sub, today)]}</Chip>}>
        <p className="text-sm text-fg-muted">{about}</p>
        {running && sub && until && can(s.role, 'billing.manage') && <EndSubscription ending={sub.ending} until={s.tenant.plan_status === 'grace' ? null : day(until)} />}
        <div className="mt-5 grid gap-x-8 gap-y-5 sm:grid-cols-2">
          {use.map((u) => (
            <UsageBar key={u.label} {...u} />
          ))}
        </div>
      </Card>
      <Card title="Invoices">
        {credit.map(([c, n]) => (
          <p key={c} className="mb-3 text-sm">
            You have {formatMoney(n, c)} of credit. MTK can use it for an invoice.
          </p>
        ))}
        {invoices.length === 0 ? (
          <p className="text-sm text-fg-muted">No invoices yet.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {invoices.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{i.number}</span>
                  <span className="text-xs text-fg-subtle">
                    {i.lines.map((l) => `${l.label}: ${formatMoney(l.amount, i.currency)}`).join(', ')}
                    {i.status === 'open' && `. Due ${day(dueOn(i))}`}
                    {i.status === 'open' && paidOn(i.id) > 0 && `. ${formatMoney(paidOn(i.id), i.currency)} received, ${formatMoney(Number(i.total) - paidOn(i.id), i.currency)} left`}
                  </span>
                </span>
                <span className="font-semibold">{formatMoney(i.total, i.currency)}</span>
                <Chip tone={i.status === 'paid' ? 'brand' : i.status === 'open' ? 'attention' : 'neutral'}>{i.status === 'paid' ? 'Paid' : i.status === 'open' ? 'To pay' : 'Cancelled'}</Chip>
              </li>
            ))}
          </ul>
        )}
        {howToPay && <p className="mt-4 whitespace-pre-line rounded-xl bg-muted/50 p-3 text-sm">{howToPay}</p>}
      </Card>
    </div>
  );
}
