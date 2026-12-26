import { Worker } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import { analysePage, otherPages, stripTags, tags, withoutCode, withoutComments } from '../audit';
import { checkWebsite } from '../server/audit-run';
import { PageTooHardError, READ_LIMIT_MS, readPage, runLimited, WORKER_LIMITS } from '../server/page-reader';
import { SafeFetchError, type SafeFetch, type SafePage } from '../server/safe-fetch';

/** The largest page safe-fetch accepts. */
const MAX = 1_500_000;
const fill = (piece: string, end = '') => piece.repeat(Math.floor(MAX / piece.length)) + end;
const HOSTILE: Record<string, string> = {
  'open scripts': fill('<script '),
  'open script blocks': fill('<script>'),
  'mixed open blocks': fill('<script><style><template><noscript>'),
  'open comments': fill('<!--'),
  'open links': fill('<a '),
  'open meta tags': fill('<meta '),
  'open titles': fill('<title>'),
  'open heads': fill('<head>'),
  'lone brackets': fill('<'),
  'spaces in an attribute': `<a href${' '.repeat(MAX)}>`,
  'open quotes': `<a ${fill('href="')}>`,
  'entity digits': fill('&#1'),
  'one long entity': `&#${'1'.repeat(MAX)}`,
  'copyright marks': fill('© '),
  'many real links': fill('<a href="/contact-us">x</a>'),
  'closing tags only': fill('</script>'),
};
const input = (html: string) => ({ url: 'https://acme.com/', html, headers: {}, ms: 300, whatsappMarket: true, now: new Date('2026-12-24') });

// The patterns used before. They define what the scanners must still find.
const old = {
  withoutComments: (h: string) => h.replace(/<!--[\s\S]*?-->/g, ''),
  withoutCode: (h: string) => h.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|template|noscript)\b[\s\S]*?<\/\1>/gi, ' '),
  stripTags: (h: string) => h.replace(/<[^>]*>/g, ' '),
  tags: (h: string, n: string) => h.match(new RegExp(`<${n}\\b[^>]*>`, 'gi')) ?? [],
};

describe('reading hostile pages', () => {
  it('finds exactly what the old patterns found', () => {
    const pieces = ['<!--', '-->', '--', '>', '<', '<script', '<SCRIPT>', '</script>', '</Script>', '<style>', '</style>', '<template>', '</template>', '<noscript>', '</noscript>', '<scripts>', '<a', '<A href="x">', '<abbr>', '<title>', '</title>', ' ', 'İ', 'text', '"', '\n'];
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 20_000; i += 1) {
      const html = Array.from({ length: 1 + next(14) }, () => pieces[next(pieces.length)]).join('');
      expect([html, withoutComments(html)]).toEqual([html, old.withoutComments(html)]);
      expect([html, withoutCode(html)]).toEqual([html, old.withoutCode(html)]);
      expect([html, stripTags(html)]).toEqual([html, old.stripTags(html)]);
      expect([html, tags(html, 'a')]).toEqual([html, old.tags(html, 'a')]);
    }
  }, 30_000);

  for (const [name, html] of Object.entries(HOSTILE)) {
    it(`reads a 1.5 MB page of ${name} quickly`, () => {
      const started = process.cpuUsage();
      analysePage(input(html));
      otherPages(html, 'https://acme.com/');
      // About ten times what this takes, so a slow computer passes and quadratic work never does.
      // Processor time, so that other programs on the computer do not count.
      const { user, system } = process.cpuUsage(started);
      expect((user + system) / 1000).toBeLessThan(2_000);
    });
  }
});

describe('the reading limit', () => {
  // Work no scanner fix could make quick: it proves the limit, not the page rules.
  const stuck = (code: string) => new Worker(`require('node:worker_threads').parentPort.on('message', () => { ${code} })`, { eval: true, resourceLimits: WORKER_LIMITS });

  it('gives the same answer as reading in place', async () => {
    const html = '<title>Acme Handyman</title><a href="/contact">Contact</a><h1>Hi</h1>';
    expect(await readPage({ kind: 'findings', input: input(html) })).toEqual(analysePage(input(html)));
    expect(await readPage({ kind: 'links', html, home: 'https://acme.com/' })).toEqual(['https://acme.com/contact']);
  });

  it('waits for a thread that a busy server holds up', async () => {
    const late = new Worker("const { parentPort: p } = require('node:worker_threads'); p.on('message', () => setTimeout(() => p.postMessage('read'), 4000))", { eval: true });
    await expect(runLimited(late, {}, READ_LIMIT_MS)).resolves.toBe('read');
  }, 20_000);

  it('really stops work that never ends, and the app stays responsive meanwhile', async () => {
    const worker = stuck(`/^(a+)+$/.test('a'.repeat(60) + '!')`);
    const ended = new Promise((resolve) => worker.once('exit', resolve));
    let ticks = 0;
    const timer = setInterval(() => (ticks += 1), 20);
    const started = Date.now();
    await expect(runLimited(worker, {}, 400)).rejects.toBeInstanceOf(PageTooHardError);
    clearInterval(timer);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(ticks).toBeGreaterThan(5);
    await ended; // the thread is gone, not merely ignored
  });

  it('stops work that takes too much memory without stopping the app', async () => {
    await expect(runLimited(stuck('const a = []; for (;;) a.push(new Array(1000).fill(Math.random()))'), {}, 20_000)).rejects.toBeInstanceOf(PageTooHardError);
  });

  it('calls a page it could not read unknown, never faulty', async () => {
    const page: SafePage = { url: 'https://acme.com/', status: 200, body: '<title>x</title>', headers: { 'content-type': 'text/html' }, redirects: 0 };
    const get: SafeFetch = async (url) => (url.endsWith('robots.txt') ? { ...page, status: 404 } : page);
    const result = await checkWebsite('https://acme.com/', false, get, async () => Promise.reject(new PageTooHardError()));
    expect([result.outcome, result.findings]).toEqual(['unknown', []]);
    expect(result.note).toMatch(/could not be read/);
  });
});

describe('time for one website', () => {
  it('gives every request only what is left of the total', async () => {
    const asked: number[] = [];
    let clock = 0;
    const get: SafeFetch = async (url, options) => {
      asked.push(options!.timeoutMs!);
      clock += options!.timeoutMs!; // each one uses all it was given
      if (url.endsWith('robots.txt')) throw new SafeFetchError('timeout', 'slow');
      throw new SafeFetchError('network', 'refused');
    };
    await checkWebsite('https://acme.com/', false, get, undefined, () => clock);
    expect(asked.length).toBeGreaterThan(2);
    expect(asked.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(25_000);
  });
});
