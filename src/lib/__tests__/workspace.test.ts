import { describe, expect, it } from 'vitest';
import { niceTop } from '@/components/overview/WeeksChart';
import { analysePage, isStale, otherPages, robotsAllows } from '../audit';
import { CRM_STAGE_IDS, CRM_STAGES } from '../crm-events';
import { cleanProposal, isExpired, price, priceRange, total } from '../proposal';
import { runState } from '../runs';
import { cleanSearch, searchLabel } from '../server/search';
import { payloadHash, sign, signatureOk } from '../server/deliver';
import { cleanTag } from '../tags';
import { OUTCOMES } from '../types';

describe('runs', () => {
  const check = { kind: 'check' as const, state: 'queued' as const, cancelled_at: null, total: 3, done: 0, failed: 0, waiting: 3 };
  it.each([
    [{}, 'queued'],
    [{ done: 1, waiting: 2 }, 'running'],
    [{ done: 3, waiting: 0 }, 'succeeded'],
    [{ done: 2, failed: 1, waiting: 0 }, 'partial'],
    [{ failed: 3, waiting: 0 }, 'failed'],
    [{ cancelled_at: '2026-12-25', done: 1, waiting: 0 }, 'cancelled'],
    [{ total: 0, waiting: 0 }, 'succeeded'],
  ])('%o is %s', (over, state) => expect(runState({ ...check, ...over })).toBe(state));
  it('a search that found nothing still finished', () => expect(runState({ ...check, kind: 'search', state: 'succeeded', total: 0, waiting: 0 })).toBe('succeeded'));
});

describe('proposals', () => {
  const offers = [
    { id: 'a', name: 'Website', price_min: 50000, price_max: 90000, currency: 'USD' as const },
    { id: 'b', name: 'Hosting', price_min: null, price_max: null, currency: null },
  ];
  const good = { title: 'A new website', intro: 'What we saw on your website.', next_step: 'Reply to us.', currency: 'USD', valid_until: null, items: [{ text: 'Build it', offer_id: 'a', price: 60000 }] };
  const problem = (over: object) => cleanProposal({ ...good, ...over }, offers);
  it('keeps a good one', () => expect(problem({})).toMatchObject({ items: [{ price: 60000 }] }));
  it.each([
    ['below the range', { items: [{ text: 'Build it', offer_id: 'a', price: 49999 }] }, /agreed at USD 500 to 900/],
    ['above the range', { items: [{ text: 'Build it', offer_id: 'a', price: 90001 }] }, /agreed at/],
    ['without an offer', { items: [{ text: 'Build it', offer_id: null, price: 100 }] }, /Choose the offer/],
    ['for an offer without a price', { items: [{ text: 'Host it', offer_id: 'b', price: 100 }] }, /no agreed price range/],
    ['in another currency', { currency: 'GBP' }, /priced in USD/],
    ['for an offer that is gone', { items: [{ text: 'Build it', offer_id: 'zz', price: 100 }] }, /no longer exists/],
    ['that is not a number', { items: [{ text: 'Build it', offer_id: 'a', price: '600' }] }, /Enter a price/],
  ])('refuses a price %s', (_, over, message) => expect(problem(over)).toMatch(message));
  it('refuses empty work and bad dates', () => {
    expect(problem({ items: [] })).toMatch(/Add 1 to/);
    expect(problem({ valid_until: '2026-13-45' })).toMatch(/valid end date/);
  });
  it('writes money and dates', () => {
    expect(price(60050, 'USD')).toBe('USD 600.50');
    expect(priceRange(offers[1])).toBeNull();
    expect(total({ items: [{ text: 'x', offer_id: null, price: null }, { text: 'y', offer_id: 'a', price: 5 }] })).toBe(5);
    expect(isExpired('2026-12-24', '2026-12-25')).toBe(true);
    expect(isExpired('2026-12-25', '2026-12-25')).toBe(false);
  });
});

describe('looking at more than the home page', () => {
  it('follows only links on the same website, never files', () => {
    const html = '<a href="/contact">Contact</a><a href="https://other.com/contact">Other</a><a href="/services.pdf">Services</a><a href="mailto:a@b.co">Mail</a><a href="/services">Services</a><a href="/about">About</a>';
    const pages = otherPages(html, 'https://acme.com/');
    expect(pages.length).toBeLessThanOrEqual(2);
    for (const p of pages) expect(new URL(p).origin).toBe('https://acme.com');
    expect(pages.join()).not.toMatch(/pdf/);
    expect(pages).toContain('https://acme.com/contact');
  });
  it('a phone link on the contact page counts', () => {
    const home = `<title>Acme</title><p>${'We fix homes. '.repeat(30)}</p><a href="/contact">Contact</a>`;
    const input = { url: 'https://acme.com/', html: home, headers: {}, ms: 300, whatsappMarket: false };
    const call = (others?: { url: string; html: string }[]) => analysePage({ ...input, others }).find((f) => f.id === 'call')?.status;
    expect(call()).toBe('problem');
    expect(call([{ url: 'https://acme.com/contact', html: '<a href="tel:+17135550142">Call</a>' }])).toBe('good');
  });
  it('obeys path rules, the longest one winning, and is quick on hostile ones', () => {
    const txt = 'User-agent: *\nDisallow: /private\nAllow: /private/open\nDisallow: /*.php$';
    expect(robotsAllows(txt, 'MTKProspect', '/contact')).toBe(true);
    expect(robotsAllows(txt, 'MTKProspect', '/private/x')).toBe(false);
    expect(robotsAllows(txt, 'MTKProspect', '/private/open/x')).toBe(true);
    expect(robotsAllows(txt, 'MTKProspect', '/a.php')).toBe(false);
    const started = Date.now();
    robotsAllows(`User-agent: *\nDisallow: /${'*a'.repeat(400)}$`, 'MTKProspect', `/${'a'.repeat(2000)}b`);
    expect(Date.now() - started).toBeLessThan(500);
  });
  it('a check goes stale after 90 days', () => {
    const now = Date.parse('2026-12-25T00:00:00Z');
    expect(isStale('2026-09-27T00:00:00Z', now)).toBe(false);
    expect(isStale('2026-09-25T00:00:00Z', now)).toBe(true);
  });
});

describe('CRM events', () => {
  const now = Date.now();
  it('accepts our own signature only while it is fresh', () => {
    const secret = 'a-signing-secret';
    const header = sign(secret, '{"a":1}', now);
    expect(signatureOk(secret, '{"a":1}', header)).toBe(true);
    expect(signatureOk(secret, '{"a":2}', header)).toBe(false);
    expect(signatureOk('another-secret', '{"a":1}', header)).toBe(false);
    expect(signatureOk(secret, '{"a":1}', sign(secret, '{"a":1}', now - 900_000))).toBe(false);
    for (const bad of [null, '', 't=1', 'v1=abc', 't=x,v1=zz']) expect(signatureOk(secret, '{"a":1}', bad)).toBe(false);
  });
  it('every stage means a step we know', () => {
    for (const id of CRM_STAGE_IDS) expect(OUTCOMES).toContain(CRM_STAGES[id].outcome);
  });
});

describe('small rules', () => {
  it('cleans tags', () => {
    expect(cleanTag('  Hot   Lead ')).toBe('hot lead');
    expect(cleanTag('لاہور')).toBe('لاہور');
    for (const bad of ['', '"]', 'a,b', 'x'.repeat(31), 5]) expect(cleanTag(bad)).toBeNull();
  });
  it('checks a search before it runs', () => {
    const good = { country: 'US', city: 'houston', trade: 'plumbing' };
    const p = cleanSearch({ ...good, keyword: 'family' });
    expect(typeof p === 'string' ? p : searchLabel(p)).toMatch(/Houston, “family”$/);
    for (const bad of [{ country: 'FR' }, { city: 'lahore' }, { trade: 'x' }, { keyword: '"];out' }, { limit: 5000 }]) expect(typeof cleanSearch({ ...good, ...bad })).toBe('string');
  });
  it('a chart top is round and covers the highest bar', () => {
    for (const n of [0, 1, 4, 5, 11, 42, 99, 101, 5000]) {
      expect(niceTop(n)).toBeGreaterThanOrEqual(n);
      expect(niceTop(n) % 2).toBe(0);
    }
  });
  it('a changed payload has another hash', () => expect(payloadHash({ a: 1 } as never)).not.toBe(payloadHash({ a: 2 } as never)));
});
