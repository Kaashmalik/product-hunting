/**
 * Plans, limits, invoices. Pure and client-safe. Prices are proposals to confirm after the pilot,
 * in minor units so no rounding reaches an invoice. Invoice rules adapted from MTK Tijarat.
 */
export const PLAN_IDS = ['pilot', 'starter', 'growth', 'agency'] as const;
export type PlanId = (typeof PLAN_IDS)[number];
/** `past_due` and `cancelled` belong to companies that pay after the month. The states of a prepaid one follow from its dates (`settle_subscription`, migration 0011). */
export type PlanStatus = 'pilot' | 'pending' | 'trial' | 'active' | 'grace' | 'expired' | 'past_due' | 'suspended' | 'cancelled';
export type Currency = 'PKR' | 'USD';
export type Plan = { name: string; price: Record<Currency, number>; audits: number; drafts: number; seats: number };

export const PLANS: Record<PlanId, Plan> = {
  pilot: { name: 'Pilot', price: { PKR: 0, USD: 0 }, audits: 500, drafts: 40, seats: 3 },
  starter: { name: 'Starter', price: { PKR: 7_999_00, USD: 29_00 }, audits: 500, drafts: 50, seats: 3 },
  growth: { name: 'Growth', price: { PKR: 21_999_00, USD: 79_00 }, audits: 2_500, drafts: 200, seats: 10 },
  agency: { name: 'Agency', price: { PKR: 54_999_00, USD: 199_00 }, audits: 10_000, drafts: 600, seats: 25 },
};

/** What a company may use a month: its plan, unless staff agreed something else with it. */
export type Limits = Pick<Plan, 'audits' | 'drafts' | 'seats'>;
export const limitsFor = (t: { plan: PlanId; limits?: Partial<Limits> }): Limits => {
  const { audits, drafts, seats } = PLANS[t.plan];
  return { audits, drafts, seats, ...t.limits };
};

/** Seats per plan, for the database functions that decide who fits (migration 0008). */
export const SEATS = Object.fromEntries(PLAN_IDS.map((id) => [id, PLANS[id].seats]));

/** Any other account keeps reading and exporting; new checks, drafts and sends wait. */
export const planWorks = (status: PlanStatus) => status === 'pilot' || status === 'trial' || status === 'active' || status === 'grace';
export const currencyFor = (country: string): Currency => (country === 'PK' ? 'PKR' : 'USD');

/** How a prepaid subscription is renewed. The numbers of days are in migration 0011 too. */
export const CYCLES = ['month', 'year'] as const;
export type Cycle = (typeof CYCLES)[number];
export const PAID_PLANS = ['starter', 'growth', 'agency'] as const;
export const GRACE_DAYS = 7;
export const NOTICE_DAYS = 7;
export type Subscription = { plan: PlanId; cycle: Cycle; currency: Currency; price: number; moved: boolean; trial_ends: string | null; trial_used: boolean; paid_until: string | null; ending: boolean };
export type Term = { id: string; plan: PlanId; cycle: Cycle; currency: Currency; price: number; starts_on: string; ends_on: string };
/** Two states that are only read from the dates, so they cannot disagree with them: an active subscription that will not renew, or whose paid time ends within a week. */
export function shownStatus(status: PlanStatus, s: Pick<Subscription, 'moved' | 'ending' | 'paid_until'> | null, today: string): PlanStatus | 'ending' | 'expiring' {
  if (!s?.moved || (status !== 'active' && !(status === 'trial' && s.ending))) return status;
  if (s.ending) return 'ending';
  return s.paid_until && Date.parse(s.paid_until) - Date.parse(today) <= NOTICE_DAYS * 86_400_000 ? 'expiring' : status;
}
export const PAY_METHODS = ['bank', 'wallet', 'service', 'other', 'credit'] as const;
export type PayMethod = (typeof PAY_METHODS)[number];
export const PAY_METHOD_NAMES: Record<PayMethod, string> = { bank: 'Bank transfer', wallet: 'Mobile wallet', service: 'Payment service', other: 'Other', credit: 'Credit' };
/** What someone typed, such as 79 or 79.50, in minor units. null when it is not an amount. */
export const toMinor = (typed: string): number | null => (/^\d{1,8}([.]\d{1,2})?$/.test(typed.trim()) ? Math.round(Number(typed) * 100) : null);

export type InvoiceLine = { label: string; amount: number };
export type Period = { start: string; end: string }; // ISO dates, end exclusive
export const INVOICE_DUE_DAYS = 14;
const DAY_MS = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The calendar month before `now`, in UTC. */
export function previousMonth(now: number): Period {
  const d = new Date(now);
  return { start: iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)), end: iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)) };
}

/** One stretch on a paid plan at the price agreed then. `ended_on` is the first day without it. */
export type PlanPeriod = { plan: PlanId; price: number; started_on: string; ended_on: string | null };

/** The bill for one month: every plan the company had in it, by the day, then sales tax (basis points) if set. null when nothing is owed. */
export function buildInvoice(periods: PlanPeriod[], period: Period, taxBps = 0): { lines: InvoiceLine[]; total: number } | null {
  const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);
  const all = days(period.start, period.end);
  const lines = [...periods]
    .sort((a, b) => a.started_on.localeCompare(b.started_on))
    .flatMap((p) => {
      const from = p.started_on > period.start ? p.started_on : period.start;
      const to = p.ended_on && p.ended_on < period.end ? p.ended_on : period.end;
      if (from >= to) return [];
      const used = days(from, to);
      return [{ label: `${PLANS[p.plan].name} plan${used < all ? `, ${used} of ${all} days` : ''}`, amount: Math.round((p.price * used) / all) }];
    });
  const amount = lines.reduce((sum, l) => sum + l.amount, 0);
  if (!amount) return null;
  const tax = Math.round((amount * Math.max(0, taxBps)) / 10_000);
  if (tax) lines.push({ label: `Sales tax (${taxBps / 100}%)`, amount: tax });
  return { lines, total: amount + tax };
}

/** The day an invoice has to be paid: its own, or 14 days after it was made for a month that has passed. */
export const dueOn = (i: { due_on: string | null; created_at: string }) => i.due_on ?? iso(Date.parse(i.created_at) + INVOICE_DUE_DAYS * DAY_MS);
export const isOverdue = (createdAt: string, now: number) => Date.parse(createdAt) + INVOICE_DUE_DAYS * DAY_MS <= now;

export function formatMoney(minor: number, currency: Currency): string {
  const sign = minor < 0 ? '-' : '';
  const whole = Math.abs(minor);
  if (currency === 'USD') return `${sign}$${(whole / 100).toFixed(2)}`;
  return `${sign}PKR ${(whole / 100).toLocaleString('en-US', { minimumFractionDigits: whole % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
}
