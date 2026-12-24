import { createHash, randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { decryptText, encryptText } from '@/lib/server/secretbox';

/**
 * Remembers that this browser fully signed in to an account. It never signs anyone in; it only
 * gives the browser its own limit on guesses instead of the account's shared one, so a stranger
 * guessing an account's password cannot lock its real user out. Changing the password ends it.
 */
type Owner = { id: string; password_hash: string | null };
const stampOf = (m: Owner) => createHash('sha256').update(`device:${m.id}:${m.password_hash}`).digest('hex');

const DEVICE_COOKIE = 'pr_device';
const DAYS = 180;

export async function rememberDevice(member: Owner): Promise<void> {
  const expires = new Date(Date.now() + DAYS * 86_400_000);
  (await cookies()).set(DEVICE_COOKIE, encryptText(JSON.stringify({ id: (await knownDevice(member)) ?? randomUUID(), stamp: stampOf(member), until: expires.getTime() })), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/auth',
    expires,
  });
}

/** This browser's id if it signed in to the account since the last password change. */
export async function knownDevice(member: Owner): Promise<string | null> {
  const plain = decryptText((await cookies()).get(DEVICE_COOKIE)?.value ?? '');
  if (!plain) return null;
  try {
    const { id, stamp, until } = JSON.parse(plain);
    return stamp === stampOf(member) && until > Date.now() ? String(id) : null;
  } catch {
    return null;
  }
}
