/**
 * Plans, limits, invoices. Pure and client-safe. Prices are proposals to confirm after the pilot,
 * in minor units so no rounding reaches an invoice. Invoice rules adapted from MTK Tijarat.
 */
export const PLAN_IDS = ['pilot', 'starter', 'growth', 'agency'] as const;
export type PlanId = (typeof PLAN_IDS)[number];
export type PlanStatus = 'pilot' | 'active' | 'past_due' | 'cancelled';
export type Currency = 'PKR' | 'USD';
export type Plan = { name: string; price: Record<Currency, number>; audits: number; drafts: number; seats: number };

export const PLANS: Record<PlanId, Plan> = {
  pilot: { name: 'Pilot', price: { PKR: 0, USD: 0 }, audits: 500, drafts: 40, seats: 3 },
  starter: { name: 'Starter', price: { PKR: 7_999_00, USD: 29_00 }, audits: 500, drafts: 50, seats: 3 },
  growth: { name: 'Growth', price: { PKR: 21_999_00, USD: 79_00 }, audits: 2_500, drafts: 200, seats: 10 },
  agency: { name: 'Agency', price: { PKR: 54_999_00, USD: 199_00 }, audits: 10_000, drafts: 600, seats: 25 },
};

/** A late or cancelled account keeps reading and exporting; new checks, drafts and sends wait. */
export const planWorks = (status: PlanStatus) => status === 'pilot' || status === 'active';
export const currencyFor = (country: string): Currency => (country === 'PK' ? 'PKR' : 'USD');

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

/** The bill for one month: the part of the month the plan was active, then sales tax (basis points) if set. null when nothing is owed. */
export function buildInvoice(plan: PlanId, currency: Currency, activeSince: string, period: Period, taxBps = 0): { lines: InvoiceLine[]; total: number } | null {
  const price = PLANS[plan].price[currency];
  if (!price || activeSince >= period.end) return null;
  const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);
  const all = days(period.start, period.end);
  const from = activeSince > period.start ? activeSince : period.start;
  const used = days(from, period.end);
  const amount = Math.round((price * used) / all);
  const lines = [{ label: `${PLANS[plan].name} plan${used < all ? `, ${used} of ${all} days` : ''}`, amount }];
  const tax = Math.round((amount * Math.max(0, taxBps)) / 10_000);
  if (tax) lines.push({ label: `Sales tax (${taxBps / 100}%)`, amount: tax });
  return { lines, total: amount + tax };
}

export const isOverdue = (createdAt: string, now: number) => Date.parse(createdAt) + INVOICE_DUE_DAYS * DAY_MS <= now;

export function formatMoney(minor: number, currency: Currency): string {
  return currency === 'PKR' ? `PKR ${Math.round(minor / 100).toLocaleString('en-US')}` : `$${(minor / 100).toFixed(2)}`;
}
