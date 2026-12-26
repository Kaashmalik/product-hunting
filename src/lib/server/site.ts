/** The public URL from APP_URL, without a trailing slash, or '' when unset. */
export function siteUrl(): string {
  return (process.env.APP_URL || '').trim().replace(/\/+$/, '');
}

/** For links we hand out. Never the address of the request: whoever sends one can choose that. */
export function linkTo(path: string): string {
  const site = siteUrl();
  if (site) return `${site}${path}`;
  if (process.env.NODE_ENV === 'production') throw new Error('APP_URL is not set, so no link can be made.');
  return `http://localhost:3000${path}`;
}
