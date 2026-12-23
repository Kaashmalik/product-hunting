import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM for small secrets at rest: members' TOTP seeds (ported from MTK Codex `secretbox.ts`).
 * TOKEN_ENCRYPTION_KEY is 32 random bytes in base64. A database leak alone
 * then exposes nothing usable. Decrypted values never leave the server.
 */

function key(explicit?: string): Buffer {
  const raw = (explicit ?? process.env.TOKEN_ENCRYPTION_KEY ?? '').trim();
  const buf = Buffer.from(raw, 'base64');
  if (buf.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY must be 32 bytes in base64.');
  return buf;
}

export function encryptText(plain: string, secret?: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(secret), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), body].map((b) => (typeof b === 'string' ? b : b.toString('base64url'))).join('.');
}

/** Returns null for tampered, malformed or wrongly keyed input. */
export function decryptText(payload: string, secret?: string): string | null {
  const [version, ...parts] = payload.split('.');
  if (version !== 'v1' || parts.length !== 3) return null;
  const [iv, tag, body] = parts.map((p) => Buffer.from(p, 'base64url'));
  if (iv.length !== 12 || tag.length !== 16) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(secret), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
