/** Pilot measures and the plan's go/no-go gates. Pure and client-safe. */
import type { Outcome, Review } from '@/lib/types';
import { HIGH_SCORE } from '@/lib/score';

export const REVIEW_GATE = { reviews: 100, agreement: 75 };

export type MarketQuality = { country: string; reviews: number; high: number; agreed: number; agreement: number | null; passed: boolean };

/** Per market: how often people accepted what we scored high. The newest decision on each prospect counts; `reviews` must be newest first. */
export function reviewQuality(reviews: Pick<Review, 'prospect_id' | 'decision' | 'opportunity' | 'country'>[]): MarketQuality[] {
  const seen = new Set<string>();
  const markets = new Map<string, { reviews: number; high: number; agreed: number }>();
  for (const r of reviews) {
    if (seen.has(r.prospect_id)) continue;
    seen.add(r.prospect_id);
    const country = r.country ?? 'Unknown';
    const m = markets.get(country) ?? { reviews: 0, high: 0, agreed: 0 };
    m.reviews += 1;
    if (r.opportunity !== null && r.opportunity >= HIGH_SCORE) {
      m.high += 1;
      if (r.decision === 'accept') m.agreed += 1;
    }
    markets.set(country, m);
  }
  return [...markets].map(([country, m]) => {
    const agreement = m.high ? Math.round((m.agreed / m.high) * 100) : null;
    return { country, ...m, agreement, passed: m.reviews >= REVIEW_GATE.reviews && m.high > 0 && m.agreed / m.high >= REVIEW_GATE.agreement / 100 };
  }).sort((a, b) => b.reviews - a.reviews);
}

/** Each outcome implies the ones before it: a won deal was also contacted and replied. A lost deal only counts as contacted. */
export function funnel(outcomes: Outcome[]): { contacted: number; replied: number; meeting: number; won: number } {
  const steps: Outcome[] = ['contacted', 'replied', 'meeting', 'won'];
  const reached = (step: Outcome) => outcomes.filter((o) => (o === 'lost' ? step === 'contacted' : steps.indexOf(o) >= steps.indexOf(step))).length;
  return { contacted: reached('contacted'), replied: reached('replied'), meeting: reached('meeting'), won: reached('won') };
}
