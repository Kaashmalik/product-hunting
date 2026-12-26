/**
 * Opportunity score, 0-100, from rules only (no AI). Pure and client-safe.
 *   need 60%   what the website check found
 *   fit 20%    whether the company sells something for this trade and country
 *   reach 20%  whether we have a phone or email
 * Without evidence about the website there is no score, rather than a guess.
 */
import { settleWithoutWebsite, type AuditOutcome, type Finding, type WebsiteSearch } from '@/lib/audit';
import { MARKETS } from '@/lib/markets';
import { COUNTRY_CODES, type Country } from '@/lib/places';

export const SCORE_VERSION = 3;
export const HIGH_SCORE = 70;
export const WEIGHTS = { need: 60, fit: 20, reach: 20 } as const;

export type ScoreDetail = { version: number; need: number | null; fit: number; reach: number; reasons: string[]; unknowns: string[] };
export type Score = { opportunity: number | null; confidence: number; detail: ScoreDetail };

type Subject = { country: string | null; trade: string | null; phone_e164: string | null; email: string | null };
type OfferScope = { trades: string[]; countries: string[] };

const UNSETTLED = {
  unlisted: 'The website: our records list none, and nobody has searched for one',
  not_allowed: 'The website: its robots.txt asks automated tools to stay out',
  verifying: 'The website: its address was not found once, and a second look is planned',
  lookup_failed: 'The website: it could not be reached',
  provider_unavailable: 'The website: the name service did not answer',
  unknown: 'The website: there is not enough evidence about it',
} as const;

/** How sure a search that found nothing makes us. A search can always miss one. */
const searchConfidence = (s: WebsiteSearch) => (s.places.includes('told') ? 80 : s.places.length > 2 ? 70 : 60);

const POINTS = { 1: 5, 2: 12, 3: 25 } as const;

export const offerFits = (o: OfferScope, s: Pick<Subject, 'trade' | 'country'>) =>
  (!o.countries.length || (s.country !== null && o.countries.includes(s.country))) && (!o.trades.length || (s.trade !== null && o.trades.includes(s.trade)));

export function scoreProspect(subject: Subject, outcome: AuditOutcome, findings: Finding[], offers: OfferScope[], search: WebsiteSearch | null = null): Score {
  const market = MARKETS[(COUNTRY_CODES as string[]).includes(subject.country ?? '') ? (subject.country as Country) : 'US'];
  const reasons: string[] = [];
  const unknowns = findings.filter((f) => f.status === 'unknown').map((f) => f.label);
  const problems = findings.filter((f) => f.status === 'problem').sort((a, b) => b.weight - a.weight);
  const fromFindings = Math.min(100, problems.reduce((n, f) => n + POINTS[f.weight], 0));

  let need: number | null = null;
  let confidence = 0;
  if (outcome === 'no_website') {
    // Never from the outcome alone: without a search that settles it, this is an empty field.
    const known = search && settleWithoutWebsite({ outcome: 'unlisted', note: '' }, [search], Date.parse(search.at));
    if (search && known?.outcome === 'no_website') {
      need = market.noWebsiteNeed;
      confidence = searchConfidence(search);
      reasons.push(known.note);
      unknowns.push('Whether they have a website the search missed');
    } else unknowns.push(UNSETTLED.unlisted);
  } else if (outcome === 'dead') {
    need = 95;
    confidence = 85;
    reasons.push('Their web address does not exist: we looked twice, hours apart.');
  } else if (outcome === 'bad_certificate') {
    need = 85;
    confidence = 85;
    reasons.push('Browsers warn visitors away: the security certificate is not valid.');
  } else if (outcome === 'checked' || outcome === 'insecure') {
    need = outcome === 'insecure' ? Math.max(70, fromFindings) : fromFindings;
    const total = findings.reduce((n, f) => n + f.weight, 0);
    const known = findings.filter((f) => f.status !== 'unknown').reduce((n, f) => n + f.weight, 0);
    confidence = total ? Math.round((known / total) * 95) : 0;
    reasons.push(...problems.slice(0, 4).map((f) => f.detail));
    if (!problems.length) reasons.push('The quick check found nothing wrong with their website.');
  } else {
    unknowns.push(UNSETTLED[outcome]);
  }

  const fits = offers.some((o) => offerFits(o, subject));
  const fit = fits ? 100 : offers.length === 0 || subject.trade === null ? 50 : 20;
  if (fits) reasons.push('You have an offer for this trade and country.');
  else if (offers.length === 0) unknowns.push('Fit: no offers are set up');
  else if (subject.trade === null) unknowns.push('What trade they are in');
  else reasons.push('None of your offers is for this trade and country.');

  const reach = subject.phone_e164 && subject.email ? 100 : subject.phone_e164 ? (market.whatsapp ? 90 : 75) : subject.email ? 75 : 10;
  if (reach === 10) reasons.push('There is no phone or email for them yet.');

  return {
    opportunity: need === null ? null : Math.round((need * WEIGHTS.need + fit * WEIGHTS.fit + reach * WEIGHTS.reach) / 100),
    confidence,
    detail: { version: SCORE_VERSION, need, fit, reach, reasons, unknowns },
  };
}
