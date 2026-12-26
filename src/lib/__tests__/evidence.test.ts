import { afterEach, describe, expect, it, vi } from 'vitest';
import { withoutWebsite, type AuditOutcome } from '../audit';
import { draftProblem, type Draft } from '../draft';
import { parseProspects } from '../prospect-import';
import { scoreProspect } from '../score';
import { checkWebsite } from '../server/audit-run';
import { limitReached, LimitsUnavailable, rateLimited } from '../server/ops';
import { SafeFetchError, type FetchProblem, type SafeFetch, type SafePage } from '../server/safe-fetch';
import { deviceName } from '../device-name';

const page = (over: Partial<SafePage> = {}): SafePage => ({ url: 'https://acme.com/', status: 200, body: `<title>Acme Handyman in Houston</title><h1>Hi</h1><p>${'We fix homes. '.repeat(30)}</p>`, headers: { 'content-type': 'text/html' }, redirects: 0, ...over });
type Answer = SafePage | FetchProblem | { problem: FetchProblem; host: string };
const visit = (answer: (url: URL) => Answer, website = 'https://acme.com/') => {
  const get: SafeFetch = async (raw) => {
    const url = new URL(raw);
    const a = url.pathname === '/robots.txt' ? page({ status: 404 }) : answer(url);
    if (typeof a === 'string') throw new SafeFetchError(a, a, url.hostname);
    if ('problem' in a) throw new SafeFetchError(a.problem, a.problem, a.host);
    return a;
  };
  return checkWebsite(website, false, get);
};

describe('a website that cannot be found', () => {
  it('opens the www form, or the form without it, before it says anything', async () => {
    const www = await visit((u) => (u.hostname === 'acme.com' ? 'dns_missing' : page({ url: u.href })));
    expect(www.outcome).toBe('checked');
    expect(www.finalUrl).toBe('https://www.acme.com/');
    expect((await visit((u) => (u.hostname === 'www.acme.com' ? 'dns_missing' : page({ url: u.href })), 'https://www.acme.com/')).outcome).toBe('checked');
    // A domain used for email only: the name exists, but has no address of its own.
    expect((await visit((u) => (u.hostname === 'acme.com' ? 'no_address' : page({ url: u.href })))).outcome).toBe('checked');
  });
  it('waits for a second look when neither form is found', async () => {
    const r = await visit(() => 'dns_missing');
    expect(r.outcome).toBe('verifying');
    expect(r.looks.map((l) => [l.host, l.result])).toEqual([['acme.com', 'dns_missing'], ['www.acme.com', 'dns_missing']]);
    expect(r.looks.every((l) => !Number.isNaN(Date.parse(l.at)))).toBe(true);
  });
  it('keeps failures of the lookup apart from a missing website', async () => {
    expect((await visit(() => 'dns')).outcome).toBe('provider_unavailable');
    expect((await visit((u) => (u.hostname === 'acme.com' ? 'dns_missing' : 'dns'))).outcome).toBe('provider_unavailable');
    expect((await visit(() => 'no_address')).outcome).toBe('lookup_failed');
    expect((await visit(() => 'timeout')).outcome).toBe('lookup_failed');
    expect((await visit(() => 'network')).outcome).toBe('lookup_failed');
  });
  it('does not blame the business when its redirect leads to a missing address', async () => {
    const r = await visit(() => ({ problem: 'dns_missing', host: 'old-shop.com' }));
    expect(r.outcome).toBe('lookup_failed');
    expect(r.note).toContain('old-shop.com');
  });
});

describe('a record without a website', () => {
  const none = { email: null, website_note: null };
  it('says only that the record lists none', () => {
    const r = withoutWebsite(none, null);
    expect(r.outcome).toBe('unlisted');
    expect(r.note).toMatch(/list no website/);
  });
  it('is not enough evidence when something hints at a website', () => {
    expect(withoutWebsite({ ...none, email: 'info@acme.com' }, null)).toMatchObject({ outcome: 'unknown', note: expect.stringContaining('acme.com') });
    expect(withoutWebsite({ ...none, website_note: 'acme dot com' }, null)).toMatchObject({ outcome: 'unknown', note: expect.stringContaining('acme dot com') });
    expect(withoutWebsite(none, 'acme.com')).toMatchObject({ outcome: 'unknown', note: expect.stringContaining('same name') });
    for (const email of ['acme@gmail.com', 'acme@yahoo.co.uk', 'acme@hotmail.co.uk', 'acme@btinternet.com']) expect(withoutWebsite({ ...none, email }, null).outcome).toBe('unlisted');
  });
  it('remembers a website the import could not read, and knows a written "none"', () => {
    const { rows } = parseProspects('name,website,city\nA,acme dot com,Reno\nB,N/A,Reno\nC,none,Reno\nD,,Reno\nE,acme.com,Reno', 'US');
    expect(rows.map((r) => r.website_note)).toEqual(['acme dot com', null, null, null, null]);
  });
});

describe('what may be claimed', () => {
  const subject = { country: 'US', trade: 'handyman', phone_e164: '+17135550142', email: null };
  it('gives no score while nothing is confirmed', () => {
    for (const o of ['unlisted', 'unknown', 'not_allowed', 'lookup_failed', 'provider_unavailable', 'verifying'] as AuditOutcome[]) {
      const s = scoreProspect(subject, o, [], []);
      expect([o, s.opportunity, s.confidence]).toEqual([o, null, 0]);
      expect(s.detail.reasons.join(' ')).not.toMatch(/website|web address/i);
    }
  });
  it('is less sure about a search that found nothing than about an address that was looked up twice', () => {
    const none = scoreProspect(subject, 'no_website', [], [], { at: '2026-12-26T09:00:00Z', by: null, places: ['web', 'directory', 'social'], result: 'none', note: null });
    expect(none.opportunity).not.toBeNull();
    expect(none.confidence).toBeLessThan(scoreProspect(subject, 'dead', [], []).confidence);
  });
  const draft = (text: string, evidence: string[]): Draft => ({ summary: 'A short summary.', offer_id: null, subject: 'Hello', message: [{ kind: 'fact', text, evidence }], proposal: { title: 'Work', items: [{ text: 'Improve it.', evidence }], next_step: 'Reply.' }, unsure: [] });
  const missing = [{ id: 'no-website', text: 'Our records list no website.' }];
  const title = [{ id: 'title', text: 'Problem: the title is short.' }];
  it('refuses a draft that says more than the evidence', () => {
    for (const text of ['You do not have a website.', 'You don’t have a website yet.', 'Acme has no website.', 'Your business is without a website.', 'Your business lacks a website.']) {
      expect([text, draftProblem(draft(text, ['no-website']), missing, [], '')]).toEqual([text, expect.stringContaining('no website')]);
      expect(draftProblem(draft(text, ['title']), title, [], '')).not.toBeNull();
    }
    expect(draftProblem(draft('We could not find a website for you.', ['no-website']), missing, [], '')).toBeNull();
    expect(draftProblem(draft('We could not find a website for you.', ['title']), title, [], '')).not.toBeNull();
    for (const text of ['Your website is down.', 'Your website no longer exists.', 'Your site is offline.']) expect(draftProblem(draft(text, ['title']), title, [], '')).not.toBeNull();
    expect(draftProblem(draft('Your web address no longer exists.', ['site-down']), [{ id: 'site-down', text: 'Problem: gone.' }], [], '')).toBeNull();
  });
});

describe('limits when the database does not answer', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  it('refuses instead of counting in one process, and works again afterwards', async () => {
    vi.stubEnv('SUPABASE_URL', 'http://db.invalid');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'local');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', async () => { throw new TypeError('fetch failed'); });
    await expect(rateLimited('login:x', 1000, 5)).rejects.toBeInstanceOf(LimitsUnavailable);
    await expect(limitReached('login:x', 5)).rejects.toBeInstanceOf(LimitsUnavailable);
    vi.stubGlobal('fetch', async () => new Response('{"message":"timeout"}', { status: 500 }));
    await expect(rateLimited('login:x', 1000, 5)).rejects.toBeInstanceOf(LimitsUnavailable);
    vi.stubGlobal('fetch', async () => new Response('false'));
    await expect(rateLimited('login:x', 1000, 5)).resolves.toBe(false);
  });
});

describe('device names', () => {
  it('names the browser and system in plain words', () => {
    expect(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36')).toBe('Chrome on Windows');
    expect(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0')).toBe('Edge on Windows');
    expect(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1')).toBe('Safari on iPhone');
    expect(deviceName('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0')).toBe('Firefox on Linux');
    expect(deviceName('<script>alert(1)</script>')).toBe('Unknown device');
    expect(deviceName(null)).toBe('Unknown device');
  });
});
