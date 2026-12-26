/**
 * Prospect CSV: column matching and row → prospect. Pure and client-safe, so the screen
 * and the API read a file the same way. The database decides what is a duplicate
 * (import_prospects in 0004_workspace.sql), using the keys worked out here.
 * Header names and the shared-host rule are adapted from MTK Codex lead-import.ts and dedupe.ts.
 */

import { parseCsv } from '@/lib/csv';
import { countryCode, normalisePhone, type Country } from '@/lib/places';
import { tradeOf } from '@/lib/markets';
import { email as cleanEmail } from '@/lib/validate';

export const FIELDS = ['name', 'website', 'phone', 'email', 'industry', 'address', 'city', 'region', 'country'] as const;
export type Field = (typeof FIELDS)[number];
/** Field → position of its column in the file. */
export type Mapping = Partial<Record<Field, number>>;

export const FIELD_LABELS: Record<Field, string> = {
  name: 'Business name',
  website: 'Website',
  phone: 'Phone',
  email: 'Email',
  industry: 'Industry',
  address: 'Address',
  city: 'City',
  region: 'State or region',
  country: 'Country',
};

const HEADERS: Record<Field, string[]> = {
  name: ['name', 'business_name', 'business', 'company', 'company_name', 'account_name', 'organization'],
  website: ['website', 'url', 'site', 'web', 'company_website', 'domain'],
  phone: ['phone_e164', 'phone', 'phone_number', 'telephone', 'tel', 'mobile', 'company_phone', 'corporate_phone'],
  email: ['email', 'email_address', 'e-mail', 'company_email'],
  industry: ['industry', 'business_type', 'category', 'type', 'niche', 'trade'],
  address: ['address', 'street_address', 'street', 'full_address'],
  city: ['city', 'town', 'company_city', 'locality'],
  region: ['state', 'region', 'province', 'company_state', 'county'],
  country: ['country', 'country_code', 'company_country'],
};

export const MAX_ROWS = 5_000;
export const MAX_FILE_BYTES = 900_000;

const headerKey = (h: string) => h.trim().toLowerCase().replace(/[\s.]+/g, '_');

export function autoMap(headers: string[]): Mapping {
  const keys = headers.map(headerKey);
  const mapping: Mapping = {};
  for (const field of FIELDS) {
    const alias = HEADERS[field].find((h) => keys.includes(h));
    if (alias) mapping[field] = keys.indexOf(alias);
  }
  return mapping;
}

/** A mapping sent by the browser, or null if it is not one for this file. */
export function cleanMapping(input: unknown, columns: number): Mapping | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out: Mapping = {};
  for (const [key, value] of Object.entries(input)) {
    if (!(FIELDS as readonly string[]).includes(key)) return null;
    if (value === null) continue;
    if (!Number.isInteger(value) || (value as number) < 0 || (value as number) >= columns) return null;
    out[key as Field] = value as number;
  }
  return out;
}

/** Sites many businesses share. A page there does not identify a business and is not its own website. */
const SHARED_HOSTS = /(^|\.)(facebook|instagram|linkedin|twitter|x|tiktok|youtube|google|yelp|nextdoor|angi|thumbtack|homeadvisor|linktr|wixsite|squarespace|wordpress|blogspot|weebly|godaddysites|business|gmail|yahoo|outlook|hotmail)\.(com|ee|site|net)$/;

export function websiteOf(raw: string): { website: string | null; domain: string | null } {
  const value = raw.trim();
  if (!value || value.length > 300 || /\s/.test(value)) return { website: null, domain: null };
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || !/\.[a-z][a-z0-9-]+$/.test(host)) return { website: null, domain: null };
    url.hash = '';
    return { website: url.href, domain: SHARED_HOSTS.test(host) ? null : host };
  } catch {
    return { website: null, domain: null };
  }
}

/** Lower-case letters and digits only, without accents: "Joe's Handyman, LLC" → "joes handyman". */
export function matchKey(value: string): string {
  return value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\p{M}'’]/gu, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/ (llc|inc|ltd|co|corp|limited|pvt ltd)$/, '');
}

export type ParsedRow = {
  line: number;
  name: string;
  website: string | null;
  phone_e164: string | null;
  email: string | null;
  industry: string | null;
  trade: string | null;
  address: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  name_key: string;
  city_key: string;
  domain: string | null;
  /** What the website column said when it was not a web address. */
  website_note: string | null;
};
export type RowNote = { line: number; message: string };
export type ParsedFile = { headers: string[]; mapping: Mapping; rows: ParsedRow[]; skipped: RowNote[]; warnings: RowNote[]; error?: string };

export function parseProspects(csv: string, country: Country, chosen?: unknown): ParsedFile {
  const [headers = [], ...records] = parseCsv(csv);
  const empty = { headers, mapping: autoMap(headers), rows: [], skipped: [], warnings: [] };
  const mapping = chosen === undefined ? empty.mapping : cleanMapping(chosen, headers.length);
  if (!mapping) return { ...empty, error: 'The column choices do not fit this file. Choose the file again.' };
  if (!records.length) return { ...empty, mapping, error: 'The file has no rows below the header line.' };
  if (mapping.name === undefined) return { ...empty, mapping, error: 'Choose which column holds the business name.' };
  if (records.length > MAX_ROWS) return { ...empty, mapping, error: `The file has ${records.length} rows. Split it into files of up to ${MAX_ROWS}.` };

  const keys = headers.map(headerKey);
  const mapsColumns = keys.flatMap((k, i) => (['google_maps_url', 'maps_url', 'google_maps', 'maps_link', 'place_id', 'google_place_id'].includes(k) ? [i] : []));
  const rows: ParsedRow[] = [];
  const skipped: RowNote[] = [];
  const warnings: RowNote[] = [];

  records.forEach((record, i) => {
    const line = i + 2;
    const get = (field: Field, max: number) => (mapping[field] === undefined ? '' : (record[mapping[field]] ?? '').trim().slice(0, max));
    // A product we sell must not store listings taken from Google Maps.
    if (mapsColumns.some((c) => /google\.|goo\.gl|^ChIJ|^0x[0-9a-f]+:0x/i.test((record[c] ?? '').trim()))) {
      return skipped.push({ line, message: 'came from Google Maps, which does not allow storing its listings' });
    }
    const name = get('name', 200);
    const name_key = matchKey(name);
    if (!name_key) return skipped.push({ line, message: 'no business name' });

    const rawCountry = get('country', 80);
    const rowCountry = rawCountry ? countryCode(rawCountry) : country;
    const rawPhone = get('phone', 60);
    const phone = rawPhone ? normalisePhone(rawPhone, rowCountry ?? country) : null;
    const rawSite = get('website', 400);
    const site = websiteOf(rawSite);
    const saysNone = /^([-–—.?]+|n\/?a|n\.a\.|none|no|nil|null|no (web ?)?site)$/i.test(rawSite);
    const rawEmail = get('email', 254);
    const email = rawEmail ? cleanEmail(rawEmail) : null;
    const city = get('city', 120);
    if (!phone && !site.website && !email && !city) return skipped.push({ line, message: 'needs a website, phone, email or city as well as a name' });

    if (rawPhone && !phone) warnings.push({ line, message: `phone "${rawPhone}" was left out: not a full number` });
    if (rawSite && !site.website && !saysNone) warnings.push({ line, message: `website "${rawSite.slice(0, 60)}" was left out: not a web address` });
    if (rawEmail && !email) warnings.push({ line, message: `email "${rawEmail.slice(0, 60)}" was left out: not an email address` });

    rows.push({
      line,
      name,
      ...site,
      phone_e164: phone,
      email,
      industry: get('industry', 120) || null,
      trade: tradeOf(get('industry', 120) || name),
      address: get('address', 300) || null,
      city: city || null,
      region: get('region', 120) || null,
      country: rowCountry ?? rawCountry,
      name_key,
      city_key: matchKey(city),
      website_note: rawSite && !site.website && !saysNone ? rawSite.slice(0, 120) : null,
    });
  });
  return { headers, mapping, rows, skipped, warnings, ...(rows.length ? {} : { error: 'No row in this file can be added.' }) };
}
