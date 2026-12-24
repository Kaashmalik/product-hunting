import { cookies } from 'next/headers';
import { decryptText, encryptText } from '@/lib/server/secretbox';

/**
 * Remembers that this browser has proved it belongs to an account. It never signs anyone in; it
 * only lets the browser past the per-account limit on guesses, so a stranger guessing an
 * account's password cannot lock its real user out.
 */
const DEVICE_COOKIE = 'pr_device';
const DAYS = 180;

export async function rememberDevice(email: string): Promise<void> {
  const expires = new Date(Date.now() + DAYS * 86_400_000);
  (await cookies()).set(DEVICE_COOKIE, encryptText(JSON.stringify({ device: email, until: expires.getTime() })), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/auth',
    expires,
  });
}

export async function knownDevice(email: string): Promise<boolean> {
  const plain = decryptText((await cookies()).get(DEVICE_COOKIE)?.value ?? '');
  if (!plain) return false;
  try {
    const { device, until } = JSON.parse(plain);
    return device === email && until > Date.now();
  } catch {
    return false;
  }
}
