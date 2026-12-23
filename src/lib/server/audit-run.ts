import { analysePage, robotsBlocks, socialPage, type AuditOutcome, type Finding } from '@/lib/audit';
import { SafeFetchError, safeFetch, type SafeFetch, type SafePage } from '@/lib/server/safe-fetch';

/** Sent to every website we look at. APP_URL gives owners somewhere to read about it. */
export function userAgent(): string {
  const site = (process.env.APP_URL || '').trim();
  return (process.env.CHECK_USER_AGENT || '').trim() || `MTKProspect/1.0${site.startsWith('https://') ? ` (+${site.replace(/\/+$/, '')}/bot)` : ''}`;
}

export type AuditResult = { outcome: AuditOutcome; finalUrl: string | null; note: string | null; findings: Finding[] };

/**
 * Looks at one home page: robots.txt first, then the page, over HTTPS and only then plain HTTP.
 * Never throws for a website's own failure: a dead address or bad certificate is a finding, and
 * anything we cannot be sure about (blocked, slow, server error) is reported as unknown.
 */
export async function checkWebsite(website: string | null, whatsappMarket: boolean, get: SafeFetch = safeFetch): Promise<AuditResult> {
  const result = (outcome: AuditOutcome, note: string | null, finalUrl: string | null = null, findings: Finding[] = []): AuditResult => ({ outcome, note, finalUrl, findings });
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

  if (robotsBlocks(await robots(secure.origin), 'MTKProspect')) return result('not_allowed', 'Its robots.txt asks automated tools to stay out.');
  let opened = await open(secure.href);
  let outcome: AuditOutcome = 'checked';
  if (opened instanceof SafeFetchError) {
    if (opened.problem === 'dns_missing') return result('dead', `${secure.hostname} does not exist any more.`);
    if (opened.problem !== 'certificate' && opened.problem !== 'network') return result('unknown', opened.message);
    const first = opened;
    if (robotsBlocks(await robots(plain.origin), 'MTKProspect')) return result('not_allowed', 'Its robots.txt asks automated tools to stay out.');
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
  return result(outcome, null, page.url, analysePage({ url: page.url, html: page.body, headers: page.headers, ms, whatsappMarket }));
}
