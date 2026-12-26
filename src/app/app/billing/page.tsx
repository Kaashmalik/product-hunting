import { Card, Chip, PageHeader, UsageBar } from '@/components/ui';
import { currencyFor, formatMoney, INVOICE_DUE_DAYS, limitsFor, planWorks, PLANS, type Currency } from '@/lib/plans';
import { tenantDb } from '@/lib/server/db';
import { requirePageSession } from '@/lib/server/session';
import type { InvoiceRow } from '@/lib/types';

const STATUS = { pilot: 'Pilot', active: 'Active', past_due: 'Payment overdue', suspended: 'Paused by MTK', cancelled: 'Closed' } as const;
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Plan, this month's use and invoices. Payment is by bank or wallet transfer; MTK marks it paid. */
export default async function BillingPage() {
  const s = await requirePageSession('billing.read');
  const db = tenantDb(s.tenantId);
  const now = new Date();
  const month = `gte.${new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()}`;
  const [checks, runs, seats, invoices, agreed] = await Promise.all([
    db.count('audits', { created_at: month, status: 'neq.cancelled' }),
    db.selectAll<{ status: string; cost_micros: number }>('ai_runs', { created_at: month, select: 'id,status,cost_micros' }),
    db.count('members', { active: 'eq.true' }),
    db.select<InvoiceRow>('invoices', { order: 'period_start.desc', limit: 24 }),
    db.one<{ price: number; currency: Currency }>('subscription_periods', { ended_on: 'is.null', select: 'price,currency' }),
  ]);
  const plan = PLANS[s.tenant.plan];
  const limits = limitsFor(s.tenant);
  // What was agreed when the plan started, not today's price list.
  const currency = agreed?.currency ?? currencyFor(s.tenant.country);
  const price = Number(agreed?.price ?? plan.price[currency]);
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
      <Card title={`${plan.name} plan`} actions={<Chip tone={planWorks(s.tenant.plan_status) ? 'brand' : 'attention'}>{STATUS[s.tenant.plan_status]}</Chip>}>
        <p className="text-sm text-fg-muted">{price ? `${formatMoney(price, currency)} a month. To change your plan, contact MTK.` : 'Free during the pilot. We will agree a plan with you before anything is charged.'}</p>
        <div className="mt-5 grid gap-x-8 gap-y-5 sm:grid-cols-2">
          {use.map((u) => (
            <UsageBar key={u.label} {...u} />
          ))}
        </div>
      </Card>
      <Card title="Invoices">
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
                    {i.status === 'open' && `. Due ${day(new Date(Date.parse(i.created_at) + INVOICE_DUE_DAYS * 86_400_000).toISOString())}`}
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
