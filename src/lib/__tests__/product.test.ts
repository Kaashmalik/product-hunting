import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { analysePage, robotsBlocks, type Finding } from '../audit';
import { cleanConcept } from '../concept';
import { csvLine } from '../csv';
import { draftProblem, type Draft } from '../draft';
import { MARKETS, tradeById, tradeOf, TRADES } from '../markets';
import { funnel, reviewQuality } from '../pilot';
import { buildInvoice, isOverdue, previousMonth, type PlanId } from '../plans';
import { parseProspects } from '../prospect-import';
import { scoreProspect } from '../score';
import { checkWebsite } from '../server/audit-run';
import { buildPayload, crmBusiness, deliver, sign, signatureOk } from '../server/deliver';
import { parseKey, sendLead } from '../server/mtk-crm';
import { overpassQuery, toCsv } from '../server/discover';
import { publicIPv4, publicUrl, SafeFetchError, type FetchProblem, type SafeFetch, type SafePage } from '../server/safe-fetch';
import type { Prospect } from '../types';

const GOOD = `<html><head><title>Acme Handyman in Houston</title><meta name="viewport" content="width=device-width"><meta name="description" content="Repairs, doors, drywall and small jobs across Houston, done on time."><script type="application/ld+json">{}</script></head>
<body><h1>Repairs</h1><a href="tel:+17135550142">Call</a><a href="/contact">Contact</a><a href="/quote">Get a quote</a><p>${'We fix homes. '.repeat(30)}</p><footer>© 2026 Acme</footer></body></html>`;
const page = (over: Partial<SafePage> = {}): SafePage => ({ url: 'https://acme.com/', status: 200, body: GOOD, headers: { 'content-type': 'text/html' }, redirects: 0, ...over });
const analyse = (html: string, extra = {}) => analysePage({ url: 'https://acme.com/', html, headers: {}, ms: 300, whatsappMarket: false, now: new Date('2026-12-24'), ...extra });
const status = (f: Finding[], id: string) => f.find((x) => x.id === id)?.status;

describe('website findings', () => {
  it('finds nothing wrong with a good page', () => expect(analyse(GOOD).filter((f) => f.status !== 'good')).toEqual([]));
  it('says what it saw on a poor page', () => {
    const f = analyse(`<title>Hi</title><p>${'text '.repeat(100)}</p><p>Copyright 2015</p>`);
    for (const id of ['mobile', 'call', 'contact', 'booking', 'title', 'description', 'heading', 'current']) expect([id, status(f, id)]).toEqual([id, 'problem']);
    expect(f.find((x) => x.id === 'current')?.detail).toContain('2015');
  });
  it('calls script-drawn pages unknown, not faulty', () => {
    const f = analyse('<div id="root"></div><script src="/app.js"></script>');
    for (const id of ['call', 'contact', 'booking', 'heading']) expect(status(f, id)).toBe('unknown');
  });
  it('asks for WhatsApp only where people use it', () => {
    expect(status(analyse(GOOD), 'whatsapp')).toBeUndefined();
    expect(status(analyse(GOOD, { whatsappMarket: true }), 'whatsapp')).toBe('problem');
  });
  it('ignores text inside comments and spots placeholder pages', () => {
    expect(status(analyse('<!-- <a href="tel:1"> -->' + 'x'.repeat(300)), 'call')).toBe('problem');
    expect(status(analyse('<title>Example</title>This domain is parked'), 'placeholder')).toBe('problem');
  });
  it('reads robots.txt', () => {
    expect(robotsBlocks('User-agent: *\nDisallow: /', 'MTKProspect')).toBe(true);
    expect(robotsBlocks('User-agent: *\nDisallow: /admin', 'MTKProspect')).toBe(false);
    expect(robotsBlocks('User-agent: *\nDisallow: /\n\nUser-agent: mtkprospect\nAllow: /', 'MTKProspect')).toBe(false);
  });
});

describe('checking a website', () => {
  const visit = (answer: (url: string) => SafePage | FetchProblem, website: string | null = 'https://acme.com/') => {
    const seen: string[] = [];
    const get: SafeFetch = async (url) => {
      seen.push(url);
      const a = answer(url);
      if (typeof a === 'string') throw new SafeFetchError(a, a);
      return a;
    };
    return checkWebsite(website, false, get).then((r) => ({ ...r, seen }));
  };
  const noRobots = (then: (url: string) => SafePage | FetchProblem) => (url: string) => (url.endsWith('/robots.txt') ? page({ status: 404 }) : then(url));

  it('has a clear outcome for every case', async () => {
    expect((await visit(() => page(), null)).outcome).toBe('unlisted');
    expect((await visit(noRobots(() => page()))).outcome).toBe('checked');
    expect((await visit(noRobots(() => 'dns_missing'))).outcome).toBe('verifying');
    expect((await visit(noRobots(() => 'timeout'))).outcome).toBe('lookup_failed');
    expect((await visit(noRobots(() => 'certificate'))).outcome).toBe('bad_certificate');
    expect((await visit(noRobots(() => page({ status: 503 })))).outcome).toBe('unknown');
    expect((await visit(noRobots(() => page({ body: '<title>Just a moment...</title>' })))).outcome).toBe('unknown');
    const plain = await visit(noRobots((url) => (url.startsWith('https:') ? 'network' : page({ url }))));
    expect(plain.outcome).toBe('insecure');
    expect(status(plain.findings, 'https')).toBe('problem');
  });
  it('does not count a social page as their website', async () => {
    const direct = await visit(() => page(), 'https://www.facebook.com/acme');
    expect(direct).toMatchObject({ outcome: 'unlisted', seen: [] });
    expect((await visit(noRobots(() => page({ url: 'https://www.instagram.com/acme/' })))).outcome).toBe('unlisted');
    expect((await visit(noRobots(() => page({ url: 'https://notfacebook.com/' })), 'https://notfacebook.com/')).outcome).toBe('checked');
  });
  it('never opens the page when robots.txt says no', async () => {
    const r = await visit(() => page({ body: 'User-agent: *\nDisallow: /', headers: {} }));
    expect(r.outcome).toBe('not_allowed');
    expect(r.seen).toEqual(['https://acme.com/robots.txt']);
  });
});

describe('safe addresses', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1'])('refuses %s', (ip) => expect(publicIPv4(ip)).toBe(false));
  it('accepts public addresses', () => expect(publicIPv4('93.184.216.34')).toBe(true));
  it.each(['https://127.0.0.1/', 'https://[::1]/', 'https://localhost/', 'https://a.internal/', 'https://user:pw@a.com/', 'https://a.com:8080/', 'file:///etc/passwd', 'http://a.com/', 'https://2130706433/'])('refuses %s', (u) => expect(() => publicUrl(u)).toThrow(SafeFetchError));
});

const subject = { country: 'US', trade: 'handyman', phone_e164: '+17135550142', email: null };
const offer = { trades: ['handyman'], countries: ['US'] };

describe('score', () => {
  it('gives no score without evidence', () => {
    for (const o of ['unknown', 'not_allowed'] as const) {
      const s = scoreProspect(subject, o, [], [offer]);
      expect(s.opportunity).toBeNull();
      expect(s.detail.unknowns.length).toBeGreaterThan(0);
    }
  });
  it('counts no website for less in Pakistan', () => {
    const searched = { at: '2026-12-26T09:00:00Z', by: null, places: ['web' as const, 'directory' as const], result: 'none' as const, note: null };
    const at = (country: string) => scoreProspect({ ...subject, country }, 'no_website', [], [], searched).opportunity!;
    expect(at('PK')).toBeLessThan(at('US'));
  });
  it('rises with problems and fit, and stays within 0 to 100', () => {
    const good = scoreProspect(subject, 'checked', analyse(GOOD), [offer]);
    const poor = scoreProspect(subject, 'checked', analyse(`<p>${'text '.repeat(100)}</p>`), [offer]);
    const unfit = scoreProspect(subject, 'checked', analyse(`<p>${'text '.repeat(100)}</p>`), [{ trades: ['food'], countries: [] }]);
    expect(good.opportunity!).toBeLessThan(50);
    expect(poor.opportunity!).toBeGreaterThan(unfit.opportunity!);
    expect(poor.opportunity!).toBeGreaterThan(70);
    expect(poor.opportunity!).toBeLessThanOrEqual(100);
  });
  it('is less sure when parts of the page were not visible', () => {
    const hidden = analyse('<div></div><script src="a.js"></script>');
    expect(scoreProspect(subject, 'checked', hidden, []).confidence).toBeLessThan(scoreProspect(subject, 'checked', analyse(GOOD), []).confidence);
  });
});

describe('markets', () => {
  it('covers every trade it names, with cities', () => {
    for (const m of Object.values(MARKETS)) {
      expect(m.cities.length).toBeGreaterThan(2);
      for (const t of m.trades) expect(tradeById(t)).not.toBeNull();
    }
    expect(new Set(TRADES.map((t) => t.id)).size).toBe(TRADES.length);
  });
  it('reads trades from words', () => {
    expect(tradeOf('Handyman Services')).toBe('handyman');
    expect(tradeOf('Pharmacy')).toBe('health');
    expect(tradeOf('Astrology')).toBeNull();
  });
  it('turns map results into a file the importer reads', () => {
    const [trade, city] = [tradeById('health')!, MARKETS.PK.cities[0]];
    expect(overpassQuery(trade, city)).toContain('"amenity"~"^(pharmacy|clinic|doctors|dentist)$"');
    const { csv, count } = toCsv([{ tags: { name: 'Al "Shifa", Pharmacy', phone: '042 35761999; 0300 1234567' } }, { tags: {} }], trade, city, 'PK');
    expect(count).toBe(1);
    expect(parseProspects(csv, 'PK').rows[0]).toMatchObject({ name: 'Al "Shifa", Pharmacy', phone_e164: '+924235761999', trade: 'health', city: 'Lahore', country: 'PK' });
  });
});

describe('AI draft rules', () => {
  const evidence = [{ id: 'title', text: 'Problem: The title is "Home" (4 characters).' }];
  const draft = (over: Partial<Draft> = {}): Draft => ({ summary: 'Weak title.', offer_id: 'o1', subject: 'Your website', message: [{ kind: 'fact', text: 'Your title is only 4 characters.', evidence: ['title'] }], proposal: { title: 'Fix it', items: [{ text: 'Write a title.', evidence: ['title'] }], next_step: 'Reply.' }, unsure: [], ...over });
  const problem = (d: unknown) => draftProblem(d, evidence, ['o1'], 'Website for $900');
  it('accepts a backed draft', () => {
    expect(problem(draft())).toBeNull();
    expect(problem(draft({ subject: 'A website for $900' }))).toBeNull();
  });
  it.each([
    ['a number from nowhere', { summary: 'You lose 30 customers.' }],
    ['a fact without evidence', { message: [{ kind: 'fact', text: 'It is slow.', evidence: [] }] }],
    ['unknown evidence', { message: [{ kind: 'offer', text: 'Hi', evidence: ['nope'] }] }],
    ['an offer that does not exist', { offer_id: 'o2' }],
    ['a blank to fill in', { subject: 'Hello [Name]' }],
    ['no proposal', { proposal: undefined }],
  ] as [string, Partial<Draft>][])('refuses %s', (_, over) => expect(problem(draft(over))).not.toBeNull());
  it('survives nonsense', () => [null, 'x', {}, { message: [null] }].forEach((v) => expect(problem(v)).not.toBeNull()));
});

describe('sending to a CRM', () => {
  const p = { id: 'p1', name: 'Acme', email: null, phone_e164: '+17135550142', website: null, city: 'Houston', region: null, country: 'US', industry: 'Handyman', opportunity: 80, confidence: 50, score_detail: { reasons: ['No website.'], unknowns: [] }, imports: null } as unknown as Prospect;
  const id = '3f2b8c1e-0000-4000-8000-000000000001';
  it('fits the MTK CRM form', () => {
    const body = buildPayload('mtk_crm', id, p, [], 'Alpha', 'https://app.example.org/x');
    expect(body).toMatchObject({ version: 2, type: 'lead', deliveryId: id, prospectId: 'p1', callback: 'https://app.example.org/x', business: { name: 'Acme', phone: '+17135550142', email: '', website: '', city: 'Houston', country: 'US' } });
    expect(String(body.summary)).toContain('No website.');
    // What the CRM would refuse is left out, so one odd field does not stop the lead.
    expect(crmBusiness({ name: 'A', email: 'a@b.com?bcc=c@d.com', website: 'x'.repeat(600), country: 'Texas', phone: '123' })).toMatchObject({ email: '', website: '', country: '', phone: '' });
  });
  const answer = (s: number, body = '{}') => {
    const calls: Parameters<SafeFetch>[] = [];
    const send: SafeFetch = async (...args) => {
      calls.push(args);
      return page({ status: s, body });
    };
    return { calls, send };
  };
  const key = { id: '3f2b8c1e-0000-4000-8000-0000000000aa', secret: 's'.repeat(43) };
  const crmSays = (outcome: unknown, over = {}) => JSON.stringify({ version: 2, outcome, reference: id, ...over });
  it('reads a key from the CRM and nothing else', () => {
    expect(parseKey(`mtkpa_${key.id}.${key.secret}`)).toEqual(key);
    for (const bad of [null, '', 'a-token-that-is-long-enough', `mtkpa_${key.id}`, `mtkpa_${key.id}.short`, ` mtkpa_${key.id}.${key.secret}`]) expect(parseKey(bad)).toBeNull();
  });
  it('signs a lead for the MTK CRM and counts only a known answer as sent', async () => {
    const crm = answer(200, crmSays('saved'));
    expect(await sendLead('https://crm.example.org/x', key, id, { a: 1 }, crm.send)).toEqual({ ok: true, retry: false, message: 'Saved to Raw leads.' });
    expect(crm.calls[0][0]).toBe('https://crm.example.org/api/integrations/prospect-ai');
    expect(crm.calls[0][1]?.headers).toMatchObject({ 'X-MTK-Integration': key.id });
    expect(signatureOk(key.secret, '{"a":1}', crm.calls[0][1]?.headers?.['X-MTK-Signature'] ?? '')).toBe(true);
    const result = (s: number, body?: string) => sendLead('https://crm.example.org', key, id, {}, answer(s, body).send);
    expect(await result(200, crmSays('do_not_contact'))).toMatchObject({ ok: false, retry: false, doNotContact: true });
    for (const odd of ['', '<html>', 'null', '{}', '{"ok":true}', crmSays('toString'), crmSays('marked'), crmSays('new_one'), crmSays('saved', { reference: 'other' }), crmSays('saved', { version: 3 })]) expect(await result(200, odd)).toMatchObject({ ok: false, retry: false });
    expect(await Promise.all([201, 302, 401, 409, 422, 429, 500, 503].map(async (s) => { const r = await result(s, crmSays('saved')); return [r.ok, r.retry]; }))).toEqual([[false, false], [false, false], [false, false], [false, false], [false, false], [false, true], [false, true], [false, true]]);
  });
  it('signs webhooks', async () => {
    const hook = answer(204);
    await deliver('https://a.org/hook', 'key', id, { a: 1 }, hook.send);
    const signature = hook.calls[0][1]?.headers?.['X-MTK-Signature'] ?? '';
    const t = /t=(\d+)/.exec(signature)![1];
    expect(signature).toBe(`t=${t},v1=${createHmac('sha256', 'key').update(`${t}.{"a":1}`).digest('hex')}`);
    expect(sign('key', 'x', 1000)).toContain('t=1,');
  });
  it('retries only what may work later', async () => {
    const result = async (s: number) => (await deliver('https://a.org/', 'k', id, {}, answer(s).send)).retry;
    expect(await Promise.all([500, 429, 401, 400, 302].map(result))).toEqual([true, true, false, false, false]);
  });
});

describe('plans and results', () => {
  const nov = { start: '2026-11-01', end: '2026-12-01' };
  it('bills the past month, by the day when it started mid-month', () => {
    expect(previousMonth(Date.parse('2027-01-01T02:00:00Z'))).toEqual({ start: '2026-12-01', end: '2027-01-01' });
    const had = (started_on: string, ended_on: string | null = null, plan: PlanId = 'starter', price = 2900) => ({ plan, price, started_on, ended_on });
    const sum = (...periods: ReturnType<typeof had>[]) => buildInvoice(periods, nov)?.total;
    expect(sum(had('2026-01-01'))).toBe(2900);
    expect(sum(had('2026-11-16'))).toBe(1450);
    expect(buildInvoice([had('2026-01-01', null, 'starter', 799900)], nov, 1600)?.total).toBe(799900 + 127984);
    expect(buildInvoice([had('2026-12-01')], nov)).toBeNull();
    expect(buildInvoice([], nov)).toBeNull();
    // Stopped on the first, a middle and the last day; that day is not billed.
    expect(sum(had('2026-01-01', '2026-11-01'))).toBeUndefined();
    expect(sum(had('2026-01-01', '2026-11-16'))).toBe(1450);
    expect(sum(had('2026-01-01', '2026-11-30'))).toBe(Math.round((2900 * 29) / 30));
    expect(sum(had('2026-01-01', '2026-12-01'))).toBe(2900);
    // Growth for 15 days, then Starter, whatever order the rows come in and at the price agreed then.
    const both = [had('2026-11-16', null), had('2026-01-01', '2026-11-16', 'growth', 7900)];
    expect(buildInvoice(both, nov)?.lines.map((l) => [l.label, l.amount])).toEqual([['Growth plan, 15 of 30 days', 3950], ['Starter plan, 15 of 30 days', 1450]]);
    expect(sum(had('2026-01-01', null, 'starter', 2500))).toBe(2500);
    // Changed and changed back on one day, and a break in between.
    expect(sum(had('2026-01-01', '2026-11-11'), had('2026-11-11', '2026-11-11', 'agency', 19900), had('2026-11-21'))).toBe(967 + 967);
    expect(isOverdue('2026-12-01T00:00:00Z', Date.parse('2026-12-15T00:00:00Z'))).toBe(true);
  });
  it('measures agreement per market from the newest decision', () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ prospect_id: `p${i}`, decision: i < 80 ? ('accept' as const) : ('reject' as const), opportunity: 90, country: 'US' }));
    expect(reviewQuality(rows)[0]).toMatchObject({ reviews: 100, high: 100, agreed: 80, agreement: 80, passed: true });
    expect(reviewQuality(rows.slice(0, 99))[0].passed).toBe(false);
    expect(reviewQuality([{ ...rows[0], decision: 'reject' }, rows[0]])[0]).toMatchObject({ reviews: 1, agreed: 0 });
  });
  it('counts later steps in earlier ones', () => expect(funnel(['none', 'contacted', 'won', 'lost'])).toEqual({ contacted: 3, replied: 1, meeting: 1, won: 1 }));
  it('keeps formulas out of exports and phones intact', () => expect(csvLine(['=1+1', '+17135550142', 'a,"b"', null, 5, '-5'])).toBe(`'=1+1,+17135550142,"a,""b""",,5,-5`));
  it('checks concept text', () => {
    const c = { headline: 'Repairs', intro: 'Small repairs done well.', button: 'Call us', look: 'dusk', services: [{ title: 'Doors', text: 'Doors fixed.' }] };
    expect(typeof cleanConcept(c)).toBe('object');
    expect(typeof cleanConcept({ ...c, look: 'red; background:url(x)' })).toBe('string');
    expect(typeof cleanConcept({ ...c, services: [] })).toBe('string');
  });
});
