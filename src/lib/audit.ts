/**
 * Website check rules: one fetched page in, plain findings out. Pure and client-safe; fetching is
 * in server/audit-run.ts. Adapted from MTK Codex site-check.ts, cut down to what a prospect's
 * owner would understand and what our score uses. Every finding carries what we actually saw.
 */
export type FindingStatus = 'good' | 'problem' | 'unknown';
export type Finding = {
  id: string;
  label: string;
  status: FindingStatus;
  /** 3 = costs them customers, 2 = clearly worth fixing, 1 = small. */
  weight: 1 | 2 | 3;
  detail: string;
};
export type AuditOutcome = 'checked' | 'no_website' | 'dead' | 'insecure' | 'bad_certificate' | 'not_allowed' | 'unknown';

export type PageInput = { url: string; html: string; headers: Record<string, string>; ms: number; whatsappMarket: boolean; now?: Date; others?: { url: string; html: string }[] };
/** Bump when a rule changes what a finding means. */
export const AUDIT_VERSION = 2;
/** After this long a website may well have changed: say so, and do not write from it. */
export const STALE_DAYS = 90;
export const isStale = (checkedAt: string, now = Date.now()) => now - Date.parse(checkedAt) > STALE_DAYS * 86_400_000;

const decode = (s: string) =>
  s
    .replace(/&#(\d+);/g, (_, n) => (Number(n) < 0x110000 ? String.fromCodePoint(Number(n)) : ''))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => (parseInt(n, 16) < 0x110000 ? String.fromCodePoint(parseInt(n, 16)) : ''))
    .replace(/&nbsp;/gi, ' ').replace(/&copy;/gi, '©').replace(/&quot;/gi, '"').replace(/&(apos|rsquo|lsquo);/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&');
const clean = (s: string) => decode(s.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))?.slice(2).find((v) => v !== undefined) ?? '';
const tags = (html: string, name: string) => html.match(new RegExp(`<${name}\\b[^>]*>`, 'gi')) ?? [];
const withoutCode = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|template|noscript)\b[\s\S]*?<\/\1>/gi, ' ');
const linksOf = (html: string) => tags(html, 'a').map((t) => decode(attr(t, 'href')).toLowerCase());
const metaTag = (html: string, key: string, value: string) => tags(html, 'meta').find((t) => attr(t, key).toLowerCase() === value) ?? '';

const PARKED = /domain (is |may be )?for sale|buy this domain|this domain is parked|parked free|account (has been )?suspended|website coming soon|site is under construction|default web page|index of \//i;

export function analysePage(input: PageInput): Finding[] {
  const { headers, ms, whatsappMarket } = input;
  const html = input.html.replace(/<!--[\s\S]*?-->/g, '');
  const noCode = withoutCode(html);
  const text = clean(noCode.replace(/<head\b[\s\S]*?<\/head>/i, ' '));
  const title = clean(html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
  const description = decode(attr(metaTag(html, 'name', 'description'), 'content')).trim();
  const viewport = attr(metaTag(html, 'name', 'viewport'), 'content').toLowerCase();
  const noindex = /noindex/i.test(attr(metaTag(html, 'name', 'robots'), 'content')) || /noindex/i.test(headers['x-robots-tag'] ?? '');
  const links = linksOf(noCode);
  const others = (input.others ?? []).map((o) => {
    const body = withoutCode(o.html);
    return { path: new URL(o.url).pathname, links: linksOf(body), body, text: clean(body.replace(/<head\b[\s\S]*?<\/head>/i, ' ')) };
  });
  type Seen = { links: string[]; body: string; text: string };
  const imgs = tags(noCode, 'img');
  const noAlt = imgs.filter((t) => !/\balt\s*=/i.test(t)).length;
  const h1 = tags(noCode, 'h1').length;
  // A page drawn by JavaScript is nearly empty in its HTML: what we cannot see is not a fault.
  const drawnByScript = text.length < 250 && tags(html, 'script').length > 0;
  const parked = text.length < 3000 && PARKED.test(`${title} ${text}`);
  const year = [...text.matchAll(/(?:©|\(c\)|copyright)\s*(?:\d{4}\s*[-–]\s*)?((?:19|20)\d{2})\b/gi)].map((m) => Number(m[1])).sort((a, b) => b - a)[0];
  const thisYear = (input.now ?? new Date()).getUTCFullYear();

  const out: Finding[] = [];
  const add = (id: string, label: string, weight: Finding['weight'], ok: boolean, good: string, bad: string, visibleOnly = false) =>
    out.push({ id, label, weight, ...(ok ? { status: 'good' as const, detail: good } : visibleOnly && drawnByScript ? { status: 'unknown' as const, detail: 'The page is drawn by JavaScript, so a quick check cannot see this.' } : { status: 'problem' as const, detail: bad }) });

  if (parked) add('placeholder', 'A real website', 3, false, '', `The address shows a placeholder page${title ? ` titled "${title.slice(0, 80)}"` : ''}.`);
  add('https', 'Secure connection (HTTPS)', 3, input.url.startsWith('https:'), 'The site loads over a secure connection.', 'The site does not load over HTTPS, so browsers mark it "Not secure".');
  add('mobile', 'Made for phones', 3, /width\s*=\s*device-width/.test(viewport), 'The page is set up for phone screens.', 'The page has no phone layout setting, so phones show a shrunken desktop page.');
  add('indexable', 'Allowed in search results', 3, !noindex, 'Search engines may list this page.', 'The page tells search engines not to list it.');
  // Things a visitor may reach from another page: only missing when no page we opened has them.
  const looked = others.length ? `None of the ${others.length + 1} pages we opened` : 'The home page does not';
  const reachable = (id: string, label: string, found: (p: Seen) => boolean, good: string, bad: string) => {
    const home = found({ links, body: noCode, text });
    const other = home ? undefined : others.find(found);
    add(id, label, 2, home || Boolean(other), other ? `Found on ${other.path}, not on the home page.` : good, `${looked} ${bad}`, true);
  };
  const link = (p: Seen, re: RegExp) => p.links.some((l) => re.test(l));
  reachable('call', 'Tap to call', (p) => link(p, /^tel:/), 'The phone number can be tapped to call.', 'have a phone number that can be tapped to call.');
  reachable('contact', 'A way to write', (p) => link(p, /^mailto:|contact|wa\.me|whatsapp/) || /<form\b/i.test(p.body), 'The home page has a form, an email link or a contact page.', 'have a form, email link or contact page link.');
  reachable('booking', 'Quote or booking', (p) => link(p, /book|quote|estimate|appointment|schedule|order|calendly/) || /\b(book (now|online|an?)|get an? (free )?(quote|estimate)|request (an? )?(quote|estimate|service)|schedule (service|an?|now)|order (now|online))\b/i.test(p.text), 'Visitors can ask for a quote or book from the home page.', 'offer a quote, booking or online order.');
  if (whatsappMarket) reachable('whatsapp', 'WhatsApp link', (p) => link(p, /wa\.me|whatsapp/), 'The page links to WhatsApp.', 'have a WhatsApp link.');
  add('title', 'Page title', 1, title.length >= 10 && title.length <= 70, `The title is "${title.slice(0, 80)}".`, title ? `The title is "${title.slice(0, 80)}" (${title.length} characters; 10 to 70 works well in search results).` : 'The page has no title for search results.');
  add('description', 'Search description', 1, description.length >= 50, 'The page describes itself for search results.', description ? `The search description has only ${description.length} characters.` : 'The page has no description for search results.');
  add('heading', 'One main heading', 1, h1 === 1, 'The page has one main heading.', h1 ? `The page has ${h1} main headings.` : 'The page has no main heading.', h1 === 0);
  add('business-data', 'Business details for search engines', 1, /application\/ld\+json/i.test(html), 'Structured business data was found.', 'No structured data tells search engines what the business is.');
  add('images', 'Images have descriptions', 1, noAlt <= 2, imgs.length ? `${imgs.length - noAlt} of ${imgs.length} images have a description.` : 'No images without a description.', `${noAlt} of ${imgs.length} images have no description.`);
  // Generous on purpose: part of this time is the distance between their server and ours.
  add('speed', 'Quick to respond', 1, ms < 5000, `The page arrived in ${(ms / 1000).toFixed(1)} seconds.`, `The page took ${(ms / 1000).toFixed(1)} seconds to arrive at our server.`);
  if (year) add('current', 'Kept up to date', 1, year >= thisYear - 2, `The footer says ${year}.`, `The copyright year in the footer is ${year}.`);
  return out;
}

type Rule = { allow: boolean; path: string };

/** The rules robots.txt gives `bot`: its own group, else the * group. From MTK Codex. */
function robotsRules(robotsTxt: string, bot: string): Rule[] {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let lastWasAgent = false;
  for (const raw of robotsTxt.split(/\r?\n/)) {
    const [, key = '', value = ''] = raw.replace(/#.*/, '').trim().match(/^([a-z-]+)\s*:\s*(.*)$/i) ?? [];
    if (!key) continue;
    if (key.toLowerCase() === 'user-agent') {
      if (!lastWasAgent) groups.push({ agents: [], rules: [] });
      groups[groups.length - 1].agents.push(value.trim().toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (/^(dis)?allow$/i.test(key) && groups.length) groups[groups.length - 1].rules.push({ allow: key.toLowerCase() === 'allow', path: value.trim() });
  }
  const named = groups.filter((g) => g.agents.includes(bot.toLowerCase()));
  return (named.length ? named : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
}

/** True when robots.txt closes the whole site to `bot`. */
export function robotsBlocks(robotsTxt: string, bot: string): boolean {
  const rules = robotsRules(robotsTxt, bot);
  const root = (p: string) => p === '/' || p === '/*';
  return rules.some((r) => !r.allow && root(r.path)) && !rules.some((r) => r.allow && root(r.path));
}

/** robots.txt pattern: * is anything, a final $ is the end. Searched piece by piece, so no pattern can make it slow. */
function pathMatches(pattern: string, path: string): boolean {
  const ends = pattern.endsWith('$');
  const [first, ...rest] = (ends ? pattern.slice(0, -1) : pattern).split('*');
  if (!path.startsWith(first)) return false;
  let at = first.length;
  if (!rest.length) return !ends || at === path.length;
  const last = ends ? rest.pop()! : null;
  for (const piece of rest) {
    const i = path.indexOf(piece, at);
    if (i < 0) return false;
    at = i + piece.length;
  }
  return last === null || (path.length - last.length >= at && path.endsWith(last));
}

/** Whether `bot` may open one path: the longest matching rule decides, and allow wins a tie (RFC 9309). */
export function robotsAllows(robotsTxt: string, bot: string, path: string): boolean {
  let best: Rule | null = null;
  for (const r of robotsRules(robotsTxt, bot)) {
    const hit = r.path && pathMatches(r.path, path);
    if (hit && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  }
  return best?.allow ?? true;
}

/** Up to two more pages worth opening, linked from the home page and on the same site: contact and quote first, then services. */
export function otherPages(html: string, home: string): string[] {
  const base = new URL(home);
  const found = new Map<string, number>();
  for (const href of tags(withoutCode(html), 'a').map((t) => decode(attr(t, 'href')))) {
    let url: URL;
    try {
      url = new URL(href, base);
    } catch {
      continue;
    }
    url.hash = '';
    url.search = '';
    if (url.origin !== base.origin || url.pathname === base.pathname || url.pathname === '/' || /\.(pdf|jpe?g|png|gif|webp|svg|zip|docx?|mp4)$/i.test(url.pathname)) continue;
    // Never a page that does something or belongs to someone's account.
    if (/log-?(in|out)|sign-?(in|up|out)|account|cart|checkout|admin|delete|unsubscribe/i.test(url.pathname)) continue;
    const rank = /contact/i.test(url.pathname) ? 0 : /quote|estimate|book|appointment|schedule/i.test(url.pathname) ? 1 : /service|about/i.test(url.pathname) ? 2 : null;
    if (rank !== null && !found.has(url.href)) found.set(url.href, rank);
  }
  return [...found].sort((a, b) => a[1] - b[1]).slice(0, 2).map(([url]) => url);
}

/** Social profiles and directories are not a business's own website. */
export const socialPage = (url: string): boolean => /(^|\.)(facebook|fb|instagram|linkedin|tiktok|twitter|x|youtube|yelp|linktr)\.(com|me|ee)$/i.test(new URL(url).hostname);
