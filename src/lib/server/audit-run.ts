import { robotsAllows, robotsBlocks, socialPage, type AuditOutcome, type Finding } from '@/lib/audit';
import { PageTooHardError, readPage } from '@/lib/server/page-reader';
import { SafeFetchError, safeFetch, type SafeFetch, type SafePage } from '@/lib/server/safe-fetch';

/** Sent to every website we look at. APP_URL gives owners somewhere to read about it. */
export function userAgent(): string {
  const site = (process.env.APP_URL || '').trim();
  return (process.env.CHECK_USER_AGENT || '').trim() || `MTKProspect/1.0${site.startsWith('https://') ? ` (+${site.replace(/\/+$/, '')}/bot)` : ''}`;
}

export type AuditResult = { outcome: AuditOutcome; finalUrl: string | null; note: string | null; findings: Finding[]; pages: string[] };
/** All requests for one website together. Reading adds at most two limits of page-reader.ts, so a check ends within 30 seconds. */
const ALL_REQUESTS_MS = 25_000;
/** No more pages are opened once this much time has gone, so one slow website cannot hold up the queue. */
const MORE_PAGES_UNTIL_MS = 18_000;

/**
 * Looks at a home page and up to two pages it links to (contact, quote, services), one at a time:
 * robots.txt first, then over HTTPS and only then plain HTTP.
 * Never throws for a website's own failure: a dead address or bad certificate is a finding, and
 * anything we cannot be sure about (blocked, slow, server error) is reported as unknown.
 */
export async function checkWebsite(website: string | null, whatsappMarket: boolean, fetchPage: SafeFetch = safeFetch, read: typeof readPage = readPage, clock: () => number = Date.now): Promise<AuditResult> {
  const began = clock();
  const get: SafeFetch = (url, options = {}) => {
    const left = ALL_REQUESTS_MS - (clock() - began);
    return left > 0 ? fetchPage(url, { ...options, timeoutMs: Math.min(options.timeoutMs ?? left, left) }) : Promise.reject(new SafeFetchError('timeout', 'The website took too long.'));
  };
  const result = (outcome: AuditOutcome, note: string | null, finalUrl: string | null = null, findings: Finding[] = [], pages: string[] = []): AuditResult => ({ outcome, note, finalUrl, findings, pages });
  if (!website) return result('no_website', null);
  const social = 'Their only web address is a social media or directory page.';
  if (socialPage(website)) return result('no_website', social, website);
  const agent = userAgent();
  const secure = new URL(website);
  secure.protocol = 'https:';
  const plain = new URL(website);
  plain.protocol = 'http:';

  const robots = async (origin: string) => {
    const page = await get(`${origin}/robots.txt`, { allowHttp: true, maxBytes: 200_000, timeoutMs: 6_000, userAgent: agent }).catch(() => null);
    return page?.status === 200 && !/<html/i.test(page.body) ? page.body : '';
  };
  const open = async (url: string): Promise<{ page: SafePage; ms: number } | SafeFetchError> => {
    const started = Date.now();
    try {
      return { page: await get(url, { allowHttp: true, timeoutMs: 12_000, userAgent: agent }), ms: Date.now() - started };
    } catch (error) {
      if (error instanceof SafeFetchError) return error;
      throw error;
    }
  };

  let rules = await robots(secure.origin);
  if (robotsBlocks(rules, 'MTKProspect')) return result('not_allowed', 'Its robots.txt asks automated tools to stay out.');
  let opened = await open(secure.href);
  let outcome: AuditOutcome = 'checked';
  if (opened instanceof SafeFetchError) {
    if (opened.problem === 'dns_missing') return result('dead', `${secure.hostname} does not exist any more.`);
    if (opened.problem !== 'certificate' && opened.problem !== 'network') return result('unknown', opened.message);
    const first = opened;
    rules = await robots(plain.origin);
    if (robotsBlocks(rules, 'MTKProspect')) return result('not_allowed', 'Its robots.txt asks automated tools to stay out.');
    opened = await open(plain.href);
    const badCertificate = first.problem === 'certificate';
    if (opened instanceof SafeFetchError || opened.page.status !== 200) return badCertificate ? result('bad_certificate', 'The security certificate is not valid.') : result('unknown', first.message);
    outcome = badCertificate ? 'bad_certificate' : 'insecure';
  }
  const { page, ms } = opened;
  if (socialPage(page.url)) return result('no_website', social, page.url);
  if (page.status !== 200) return result('unknown', `The website answered with an error (${page.status}).`, page.url);
  if (!/html/i.test(page.headers['content-type'] ?? 'text/html')) return result('unknown', 'The address does not open a web page.', page.url);
  if (page.url.startsWith('http:') && outcome === 'checked') outcome = 'insecure';
  // A "just a moment" screen is not the business's website.
  if (/just a moment|attention required|verify you are human|access denied|enable javascript and cookies/i.test(page.body.slice(0, 6000))) return result('unknown', 'The website blocks automated visits.', page.url);
  // A redirect to another host has its own robots.txt.
  if (![secure.origin, plain.origin].includes(new URL(page.url).origin)) rules = await robots(new URL(page.url).origin);
  if (robotsBlocks(rules, 'MTKProspect')) return result('not_allowed', 'Its robots.txt asks automated tools to stay out.');
  const others: { url: string; html: string }[] = [];
  const tooHard = (error: unknown) => {
    if (error instanceof PageTooHardError) return result('unknown', error.message, page.url);
    throw error;
  };
  const links = await read({ kind: 'links', html: page.body, home: page.url }).catch(tooHard);
  if (!Array.isArray(links)) return links;
  for (const url of links) {
    if (clock() - began > MORE_PAGES_UNTIL_MS || !robotsAllows(rules, 'MTKProspect', new URL(url).pathname)) continue;
    // A page that does not open is simply not part of what we looked at.
    const more = await get(url, { allowHttp: true, timeoutMs: 6_000, userAgent: agent }).catch(() => null);
    if (more?.status === 200 && /html/i.test(more.headers['content-type'] ?? '') && new URL(more.url).origin === new URL(page.url).origin) others.push({ url: more.url, html: more.body });
  }
  const findings = await read({ kind: 'findings', input: { url: page.url, html: page.body, headers: page.headers, ms, whatsappMarket, others } }).catch(tooHard);
  if (!Array.isArray(findings)) return findings;
  return result(outcome, null, page.url, findings, [page.url, ...others.map((o) => o.url)]);
}
