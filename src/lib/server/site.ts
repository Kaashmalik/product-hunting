/** The public URL from APP_URL, without a trailing slash, or '' when unset. */
export function siteUrl(): string {
  return (process.env.APP_URL || '').trim().replace(/\/+$/, '');
}
