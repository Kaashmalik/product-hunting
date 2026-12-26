import { randomBytes } from 'node:crypto';
import type { Db } from '@/lib/server/db';
import { hashToken } from '@/lib/server/session';

/** Recovery codes stand in for a lost authenticator app, once each. 80 random bits, so a plain hash is enough. */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32, without I, O, 0 and 1
const COUNT = 10;

const plain = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
/** Whose codes: customers' members, or MTK staff. */
type Owner = { table: string; key: string };
const MEMBER_CODES: Owner = { table: 'recovery_codes', key: 'member_id' };
export const STAFF_CODES: Owner = { table: 'staff_codes', key: 'staff_id' };

export const looksLikeRecoveryCode = (code: string) => plain(code).length === 16;

/** New codes; the old ones stop working. They are shown once and never again. */
export async function newRecoveryCodes(db: Db, id: string, { table, key } = MEMBER_CODES): Promise<string[]> {
  const codes = Array.from({ length: COUNT }, () => [...randomBytes(16)].map((b) => LETTERS[b % 32]).join('').replace(/(.{4})(?=.)/g, '$1-'));
  await db.remove(table, { [key]: `eq.${id}` });
  await db.insert(table, codes.map((c) => ({ [key]: id, code_hash: hashToken(plain(c)) })));
  return codes;
}

/** Uses a code up. Returns how many are left, or null when it is wrong or used. */
export async function claimRecoveryCode(db: Db, id: string, code: string, { table, key } = MEMBER_CODES): Promise<number | null> {
  const used = await db.update(table, { [key]: `eq.${id}`, code_hash: `eq.${hashToken(plain(code))}`, used_at: 'is.null' }, { used_at: new Date().toISOString() });
  return used.length ? db.count(table, { [key]: `eq.${id}`, used_at: 'is.null' }) : null;
}

export const dropRecoveryCodes = (db: Db, memberId: string) => db.remove('recovery_codes', { member_id: `eq.${memberId}` });
