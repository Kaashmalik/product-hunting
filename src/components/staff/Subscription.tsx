'use client';

import type { Company } from '@/components/staff/Companies';
import { day, type Ask } from '@/components/staff/parts';
import { api, Button, Card, Field, Input, Select } from '@/components/ui';
import { currencyFor, CYCLES, formatMoney, GRACE_DAYS, NOTICE_DAYS, PAID_PLANS, PLANS, toMinor, type Term } from '@/lib/plans';

const major = (minor: number) => (minor % 100 ? (minor / 100).toFixed(2) : String(minor / 100));
/** Reads a typed amount, or stops with what to do. */
export const amountOf = (typed: string): number => {
  const v = toMinor(typed);
  if (!v) throw new Error('Enter an amount such as 79 or 79.50.');
  return v;
};
export const MoneyField = ({ label, hint, name = 'price', value }: { label: string; hint?: string; name?: string; value?: number }) => (
  <Field label={label} hint={hint}>
    <Input name={name} inputMode="decimal" required maxLength={11} autoComplete="off" defaultValue={value === undefined ? undefined : major(value)} />
  </Field>
);
const PlanField = ({ value, options = PAID_PLANS }: { value: string; options?: readonly (typeof PAID_PLANS)[number][] }) => (
  <Field label="Plan">
    <Select name="plan" defaultValue={value}>
      {options.map((p) => (
        <option key={p} value={p}>
          {PLANS[p].name}, list price {formatMoney(PLANS[p].price.USD, 'USD')} or {formatMoney(PLANS[p].price.PKR, 'PKR')} a month
        </option>
      ))}
    </Select>
  </Field>
);
const CycleField = ({ value }: { value: string }) => (
  <Field label="Paid for">
    <Select name="cycle" defaultValue={value}>
      {CYCLES.map((c) => (
        <option key={c} value={c}>
          One {c}
        </option>
      ))}
    </Select>
  </Field>
);

/** Paid before each term. Staff agree the terms here; only a confirmed payment, or a trial, opens the account. */
export function SubscriptionCard({ company: c, terms, canManage, setAsk }: { company: Company; terms: Term[]; canManage: boolean; setAsk: (a: Ask) => void }) {
  const s = c.subscription;
  const status = c.plan_status;
  // What the dates say, also while the company is suspended.
  const running = Boolean(s?.moved && (status === 'trial' || status === 'active' || status === 'grace'));
  const today = new Date().toISOString().slice(0, 10);
  const now = terms.find((t) => t.starts_on <= today && t.ends_on > today);
  const larger = now ? PAID_PLANS.slice(PAID_PLANS.indexOf(now.plan as (typeof PAID_PLANS)[number]) + 1) : [];
  const act = (action: string, json: Record<string, unknown>) => api('/api/platform/subscription', { method: 'POST', json: { id: c.id, action, ...json } }).then(() => undefined);
  const start = () =>
    setAsk({
      title: `Start a subscription for ${c.name}`,
      effect: `This makes the first invoice. ${status === 'active' || status === 'past_due' ? 'They keep working and pay after the month until it is paid; that last invoice covers the days before.' : 'New work starts on the day you confirm the payment, or at once with a trial.'}`,
      submit: 'Make the first invoice',
      fields: (
        <>
          <PlanField value={c.plan === 'pilot' ? 'starter' : c.plan} />
          <CycleField value="month" />
          <Field label="Currency">
            <Select name="currency" defaultValue={s?.currency ?? currencyFor(c.country)}>
              <option value="USD">US dollars</option>
              <option value="PKR">Pakistani rupees</option>
            </Select>
          </Field>
          <MoneyField label="Agreed price" hint="For the whole month or year. It stays until you change it." />
          {!s?.trial_used && (
            <Field label="Free trial, days" hint="Leave empty for none. 1 to 90, once for each company.">
              <Input name="trialDays" type="number" min={1} max={90} />
            </Field>
          )}
        </>
      ),
      run: async (f) => act('start', { ...f, was: status, price: amountOf(f.price) }),
    });
  const upgrade = () =>
    now &&
    setAsk({
      title: `Upgrade ${c.name} now`,
      effect: `Makes an invoice for the days left until ${day(now.ends_on)}: the new price less what is already paid for them. The larger plan starts when it is paid. An unpaid renewal invoice is cancelled and made again at the new price.`,
      submit: 'Make the invoice',
      fields: (
        <>
          <PlanField value={larger[0]} options={larger} />
          <MoneyField label={`Agreed price for a ${now.cycle}`} hint={`Now ${formatMoney(Number(now.price), now.currency)}, in ${now.currency}`} />
        </>
      ),
      run: async (f) => act('upgrade', { ...f, price: amountOf(f.price) }),
    });
  const next = () =>
    s &&
    setAsk({
      title: `Next term of ${c.name}`,
      effect: `For a smaller plan, another price, or a year instead of a month. ${s.paid_until ? `It begins on ${day(s.paid_until)}, and nothing changes before.` : 'It begins after the trial.'} An open invoice for the next term is cancelled and made again. A smaller plan removes nobody.`,
      submit: 'Change the next term',
      fields: (
        <>
          <PlanField value={s.plan} />
          <CycleField value={s.cycle} />
          <MoneyField label="Agreed price" hint={`For the whole month or year, in ${s.currency}`} value={Number(s.price)} />
        </>
      ),
      run: async (f) => act('renew_as', { ...f, price: amountOf(f.price) }),
    });
  const end = () =>
    s &&
    setAsk({
      title: s.ending ? `Keep the subscription of ${c.name}` : `End the subscription of ${c.name}`,
      effect: s.ending ? 'It renews again as agreed.' : `${s.paid_until && s.paid_until > today ? `They can work until ${day(s.paid_until)}` : 'They can work until the trial or the grace days end; those end now'}, and an unpaid invoice for the next term is cancelled. Reading and export stay open. Nothing is paid back.`,
      submit: s.ending ? 'Keep it' : 'End it',
      danger: !s.ending,
      run: async (f) => act(s.ending ? 'keep' : 'end', f),
    });
  const back = () =>
    setAsk({
      title: `Return ${c.name} to the pilot`,
      effect: 'The unpaid first invoice is cancelled and the free pilot goes on.',
      submit: 'Return to the pilot',
      run: async (f) => void (await api('/api/platform/companies', { method: 'PATCH', json: { id: c.id, plan: 'pilot', status: 'pilot', was: { plan: c.plan, status }, reason: f.reason } })),
    });

  return (
    <Card
      title="Subscription"
      actions={
        canManage && (
          <span className="flex flex-wrap justify-end gap-2">
            {!running && status !== 'suspended' && (
              <Button size="sm" onClick={start}>
                {status === 'pending' ? 'Change the offer' : 'Start a subscription'}
              </Button>
            )}
            {status === 'pending' && c.plan === 'pilot' && !s?.trial_used && terms.length === 0 && (
              <Button size="sm" onClick={back}>
                Return to the pilot
              </Button>
            )}
            {status === 'active' && running && larger.length > 0 && (
              <Button size="sm" onClick={upgrade}>
                Upgrade now
              </Button>
            )}
            {running && (
              <>
                <Button size="sm" onClick={next}>
                  Change the next term
                </Button>
                <Button size="sm" tone={s?.ending ? 'secondary' : 'danger'} onClick={end}>
                  {s?.ending ? 'Keep it' : 'End it'}
                </Button>
              </>
            )}
          </span>
        )
      }
    >
      {!s ? (
        <p className="text-sm text-fg-muted">{status === 'pilot' ? 'Free pilot. A subscription is paid before each month or year.' : 'This company pays after each month. Start a subscription to move it to paying before.'}</p>
      ) : (
        <div className="space-y-3 text-sm">
          <p>
            {s.ending || status === 'expired' ? 'Last agreed' : s.paid_until ? 'Next term' : 'First term'}: {PLANS[s.plan].name}, {formatMoney(Number(s.price), s.currency)} for one {s.cycle}
            {!s.moved && ', once the first invoice is paid'}. {s.trial_ends && s.trial_ends > today && `Trial until ${day(s.trial_ends)}. `}
            {s.paid_until && `Paid until ${day(s.paid_until)}. `}
            {s.ending ? 'It will not renew.' : s.paid_until && s.paid_until > today && `The next invoice is made ${NOTICE_DAYS} days before.`}
            {status === 'grace' && s.paid_until && `Without payment new work stops on ${day(new Date(Date.parse(s.paid_until) + GRACE_DAYS * 86_400_000).toISOString())}.`}
          </p>
          {terms.length > 0 && (
            <ul className="divide-y divide-line border-t border-line">
              {terms.map((t) => (
                <li key={t.id} className="flex flex-wrap justify-between gap-x-3 py-2">
                  <span>
                    {PLANS[t.plan].name}, {formatMoney(Number(t.price), t.currency)} a {t.cycle}
                  </span>
                  <span className="text-fg-muted">
                    {day(t.starts_on)} to {day(t.ends_on)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
