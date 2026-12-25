/** Short labels a team puts on prospects. Pure and client-safe. Kept to letters, digits, spaces and hyphens, in lower case. */
export function cleanTag(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const t = value.trim().toLowerCase().replace(/\s+/g, ' ');
  return t.length <= 30 && /^[\p{L}\p{N}][\p{L}\p{N} -]*$/u.test(t) ? t : null;
}
