import { describe, expect, it } from 'vitest';
import { cleanSearch, contradicted, evidenceDate, settleWithoutWebsite, STALE_DAYS, withoutWebsite, type WebsiteSearch } from '../audit';
import { scoreProspect } from '../score';

const NOW = Date.parse('2026-12-26T10:00:00Z');
const search = (over: Partial<WebsiteSearch> = {}): WebsiteSearch => ({ at: '2026-12-26T09:00:00Z', by: 'm1', places: ['web', 'directory'], result: 'none', note: null, ...over });
const empty = withoutWebsite({ email: null, website_note: null }, null);
const hinted = withoutWebsite({ email: 'info@acme.com', website_note: null }, null);
const subject = { country: 'US', trade: 'handyman', phone_e164: '+17135550142', email: null };
const offer = { trades: ['handyman'], countries: ['US'] };

describe('an empty website field', () => {
  it('means unknown until somebody has searched', () => {
    expect(empty.outcome).toBe('unlisted');
    expect(settleWithoutWebsite(empty, [], NOW).outcome).toBe('unlisted');
  });
  it('gives no score, and keeps what is known about fit and contact', () => {
    const s = scoreProspect(subject, 'unlisted', [], [offer]);
    expect([s.opportunity, s.confidence, s.detail.need]).toEqual([null, 0, null]);
    expect([s.detail.fit, s.detail.reach]).toEqual([100, 75]);
    expect(s.detail.unknowns.join(' ')).toMatch(/nobody has searched/i);
    expect(s.detail.reasons.join(' ')).not.toMatch(/website/i);
  });
  it('gives no score either when the outcome comes without the search behind it', () => {
    expect(scoreProspect(subject, 'no_website', [], [offer]).opportunity).toBeNull();
    expect(scoreProspect(subject, 'no_website', [], [offer], search({ result: 'unsure' })).opportunity).toBeNull();
  });
});

describe('a search that a person wrote down', () => {
  it('settles it after a web search and one more place, or when they told us', () => {
    for (const places of [['web', 'directory'], ['web', 'social'], ['web', 'directory', 'social'], ['told']] as WebsiteSearch['places'][]) {
      const r = settleWithoutWebsite(empty, [search({ places })], NOW);
      expect([places, r.outcome]).toEqual([places, 'no_website']);
      expect(r.note).toContain('26 Dec 2026');
    }
  });
  it('does not settle it from one place, without a web search, or when they were not sure', () => {
    for (const over of [{ places: ['web'] }, { places: ['directory', 'social'] }, { result: 'unsure' }] as Partial<WebsiteSearch>[]) expect([over, settleWithoutWebsite(empty, [search(over)], NOW).outcome]).toEqual([over, 'unknown']);
  });
  it('does not outweigh a hint that there is a website, unless they told us', () => {
    const r = settleWithoutWebsite(hinted, [search()], NOW);
    expect(r.outcome).toBe('unknown');
    expect(r.note).toContain('acme.com');
    expect(settleWithoutWebsite(hinted, [search({ places: ['told'] })], NOW).outcome).toBe('no_website');
  });
  it('counts the newest search only, and only for 90 days', () => {
    expect(settleWithoutWebsite(empty, [search(), search({ result: 'unsure' })], NOW).outcome).toBe('unknown');
    expect(settleWithoutWebsite(empty, [search()], NOW + (STALE_DAYS + 1) * 86_400_000).outcome).toBe('unlisted');
  });
  it('gives a score that is surer the better the search was, and never as sure as a look at a website', () => {
    const at = (places: WebsiteSearch['places']) => scoreProspect(subject, 'no_website', [], [offer], search({ places }));
    expect(at(['web', 'directory']).opportunity).toBeGreaterThan(70);
    expect([at(['web', 'directory']), at(['web', 'directory', 'social']), at(['told'])].map((s) => s.confidence)).toEqual([60, 70, 80]);
    expect(at(['web', 'directory']).detail.reasons[0]).toMatch(/searched and found no website of their own \(26 Dec 2026/);
    expect(at(['web', 'directory']).detail.unknowns.join(' ')).toMatch(/missed/);
  });
  it('is as old as the search, however new the check around it', () => {
    const audit = { outcome: 'no_website' as const, searches: [search({ at: '2026-10-01T00:00:00Z' })], finished_at: '2026-12-26T00:00:00Z', created_at: '2026-12-26T00:00:00Z' };
    expect(evidenceDate(audit)).toBe('2026-10-01T00:00:00Z');
    expect(evidenceDate({ ...audit, outcome: 'checked' })).toBe('2026-12-26T00:00:00Z');
  });
  it('stops counting when an email address of their own turns up', () => {
    expect(contradicted('no_website', [search()], 'info@acme.com')).toBe(true);
    expect(contradicted('no_website', [search({ places: ['told'] })], 'info@acme.com')).toBe(false);
    expect(contradicted('no_website', [search()], 'acme@gmail.com')).toBe(false);
    expect(contradicted('checked', [], 'info@acme.com')).toBe(false);
  });
});

describe('writing a search down', () => {
  it('takes known places and a result, once each', () => expect(cleanSearch({ places: ['web', 'web', 'social'], result: 'none', note: ' x ' })).toEqual({ places: ['web', 'social'], result: 'none', note: 'x' }));
  it.each([
    [{ places: ['web'], result: 'none' }, /one more place/],
    [{ places: ['directory', 'social'], result: 'none' }, /web search/],
    [{ places: [], result: 'unsure' }, /where/],
    [{ places: ['maps'], result: 'none' }, /where/],
    [{ places: 'web', result: 'none' }, /where/],
    [{ places: ['web', 'social'], result: 'yes' }, /what you found/],
    [{ places: ['web', 'social'], result: 'none', note: 'x'.repeat(501) }, /500/],
  ])('refuses %j', (input, why) => expect(cleanSearch(input as Record<string, unknown>)).toMatch(why));
});
