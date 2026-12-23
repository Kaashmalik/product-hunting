import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

/**
 * Password hashing with scrypt, built into Node (ported from MTK Codex).
 * Stored as `scrypt$<log2 N>$<salt b64>$<hash b64>`. Server-only.
 */

const LOG_N = 15;
const KEY_LEN = 64;
export const MIN_PASSWORD_LENGTH = 12;

function derive(password: string, salt: Buffer, logN: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, KEY_LEN, { N: 2 ** logN, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }, (error, k) =>
      error ? reject(error) : resolve(k),
    ),
  );
}

export async function hashPassword(password: string, logN = LOG_N): Promise<string> {
  const salt = randomBytes(16);
  const k = await derive(password, salt, logN);
  return `scrypt$${logN}$${salt.toString('base64')}$${k.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, logN, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'scrypt' || !logN || !saltB64 || !hashB64) return false;
  const n = Number(logN);
  if (!Number.isInteger(n) || n < 10 || n > 17) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await derive(password, Buffer.from(saltB64, 'base64'), n);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

let dummy: Promise<string> | null = null;
/** Same time as a real check, so an unknown email can't be told apart by response time. */
export async function verifyAgainstDummy(password: string): Promise<false> {
  dummy ??= hashPassword('not-a-real-password');
  await verifyPassword(password, await dummy);
  return false;
}

/** An error message to show, or null if the password is acceptable. */
export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`;
  if (password.length > 200) return 'Use a password under 200 characters.';
  if (/^(.)\1+$/.test(password)) return 'Use a password that is not one repeated character.';
  return null;
}
