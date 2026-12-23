/** Countries we support at sign-up and for local phone formats. Pure and client-safe. */

export const COUNTRIES = {
  US: { name: 'United States', timezone: 'America/New_York', dial: '1' },
  CA: { name: 'Canada', timezone: 'America/Toronto', dial: '1' },
  GB: { name: 'United Kingdom', timezone: 'Europe/London', dial: '44' },
  AE: { name: 'United Arab Emirates', timezone: 'Asia/Dubai', dial: '971' },
  SA: { name: 'Saudi Arabia', timezone: 'Asia/Riyadh', dial: '966' },
  PK: { name: 'Pakistan', timezone: 'Asia/Karachi', dial: '92' },
} as const;
export type Country = keyof typeof COUNTRIES;
export const COUNTRY_CODES = Object.keys(COUNTRIES) as Country[];

const ALIASES: Record<string, Country> = { usa: 'US', 'u.s.': 'US', 'u.s.a.': 'US', 'united states of america': 'US', uk: 'GB', england: 'GB', scotland: 'GB', wales: 'GB', uae: 'AE', ksa: 'SA' };

/** "United States", "usa" or "us" → "US". null when we do not know it. */
export function countryCode(raw: string): Country | null {
  const v = raw.trim().toLowerCase();
  if (!v) return null;
  return COUNTRY_CODES.find((c) => c.toLowerCase() === v || COUNTRIES[c].name.toLowerCase() === v) ?? ALIASES[v] ?? null;
}

/** E.164, or null when it is not a full phone number. `country` decides how a local number is read. */
export function normalisePhone(raw: string, country: Country): string | null {
  const main = raw.replace(/\s*(?:ext\.?|extension|x|#)\s*\d+\s*$/i, '').trim();
  if (/[a-z]/i.test(main)) return null;
  let digits = main.replace(/\D/g, '');
  const { dial } = COUNTRIES[country];
  if (!main.startsWith('+') && !digits.startsWith('00')) {
    if (dial === '1') digits = digits.length === 10 ? `1${digits}` : digits.length === 11 && digits.startsWith('1') ? digits : '';
    else if (digits.startsWith('0')) digits = dial + digits.slice(1);
    else if (!digits.startsWith(dial)) digits = dial + digits;
  } else if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('1')) return /^1[2-9]\d{2}[2-9]\d{6}$/.test(digits) ? `+${digits}` : null;
  return digits.length >= 10 && digits.length <= 15 ? `+${digits}` : null;
}
