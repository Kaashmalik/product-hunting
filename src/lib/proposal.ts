/** Proposals: lines from the offers list, prices inside the agreed range. Pure and client-safe. Money is in minor units. */
import { text } from '@/lib/validate';

export const CURRENCIES = ['PKR', 'USD', 'GBP', 'AED', 'SAR', 'CAD'] as const;
export type PriceCurrency = (typeof CURRENCIES)[number];
export type ProposalItem = { text: string; offer_id: string | null; price: number | null };
export type Proposal = { title: string; intro: string; items: ProposalItem[]; currency: PriceCurrency; next_step: string; valid_until: string | null };
export type ProposalState = 'draft' | 'review' | 'approved';
export const PROPOSAL_LABELS: Record<ProposalState, string> = { draft: 'Draft', review: 'Waiting for approval', approved: 'Approved' };
export type OfferPrice = { id: string; name: string; price_min: number | null; price_max: number | null; currency: PriceCurrency | null };
export const MAX_ITEMS = 12;

export const price = (minor: number, currency: string) =>
  `${currency} ${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const priceRange = (o: Pick<OfferPrice, 'price_min' | 'price_max' | 'currency'>) =>
  o.price_min === null || o.price_max === null || !o.currency ? null : o.price_min === o.price_max ? price(o.price_min, o.currency) : `${price(o.price_min, o.currency)} to ${(o.price_max / 100).toLocaleString('en-US')}`;
export const total = (p: Pick<Proposal, 'items'>) => p.items.reduce((n, i) => n + (i.price ?? 0), 0);
export const isExpired = (validUntil: string | null, today: string) => validUntil !== null && validUntil < today;

/** Cleaned content, or the message to show. A price needs an offer, and must sit inside that offer's agreed range. */
export function cleanProposal(input: Record<string, unknown>, offers: OfferPrice[]): Proposal | string {
  const title = text(input.title, 120, 3);
  const intro = text(input.intro, 2000, 10);
  const next_step = text(input.next_step, 600, 3);
  const currency = CURRENCIES.find((c) => c === input.currency);
  if (!title) return 'Write a title of 3 to 120 characters.';
  if (!intro) return 'Write an introduction of 10 to 2,000 characters.';
  if (!currency) return 'Choose a currency.';
  if (!next_step) return 'Say what happens next, in 3 to 600 characters.';
  const valid_until = input.valid_until ? text(input.valid_until, 10, 10) : null;
  if (input.valid_until && (!valid_until || !/^\d{4}-\d{2}-\d{2}$/.test(valid_until) || Number.isNaN(Date.parse(valid_until)))) return 'Choose a valid end date.';
  const raw = Array.isArray(input.items) ? (input.items as Record<string, unknown>[]) : [];
  if (!raw.length || raw.length > MAX_ITEMS) return `Add 1 to ${MAX_ITEMS} lines of work.`;
  const items: ProposalItem[] = [];
  for (const [i, line] of raw.entries()) {
    const words = text(line?.text, 500, 3);
    if (!words) return `Describe line ${i + 1} in 3 to 500 characters.`;
    const offer = line.offer_id ? offers.find((o) => o.id === line.offer_id) : null;
    if (line.offer_id && !offer) return `Line ${i + 1} uses an offer that no longer exists. Choose another.`;
    const amount = line.price === null || line.price === undefined || line.price === '' ? null : line.price;
    if (amount !== null) {
      if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 0 || amount > 100_000_000_00) return `Enter a price of 0 or more on line ${i + 1}, or leave it empty.`;
      if (!offer) return `Choose the offer behind the price on line ${i + 1}.`;
      if (offer.price_min === null || offer.price_max === null) return `“${offer.name}” has no agreed price range. Add one under Offers, or leave the price on line ${i + 1} empty.`;
      if (offer.currency !== currency) return `“${offer.name}” is priced in ${offer.currency}. Change the currency or leave the price on line ${i + 1} empty.`;
      if (amount < offer.price_min || amount > offer.price_max) return `“${offer.name}” is agreed at ${priceRange(offer)}. Change the price on line ${i + 1}.`;
    }
    items.push({ text: words, offer_id: offer?.id ?? null, price: amount });
  }
  return { title, intro, next_step, currency, valid_until, items };
}
