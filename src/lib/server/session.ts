import { createHash, randomBytes } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { deviceName } from '@/lib/device-name';
import { systemDb } from '@/lib/server/db';
import { can, isRole, type Permission, type Role } from '@/lib/roles';
import type { Tenant } from '@/lib/types';

/**
 * Member sessions. The cookie holds a random token; the database stores only
 * its sha256, so a database leak cannot be replayed as a login. Every request
 * re-reads the member, so deactivating someone signs them out at once.
 * A session ends after a day without use, and after fourteen days in any case.
 */

export const SESSION_COOKIE = 'pr_session';
const SESSION_DAYS = 14;
const IDLE_MS = 24 * 3_600_000;
/** How long someone has to enter the second step. */
const HALF_MS = 10 * 60_000;
/** Use is noted at most this often, so reading a page is not a write each time. */
const NOTE_EVERY_MS = 5 * 60_000;
/** Sessions last used before this are over. */
export const idleSince = (now = Date.now()) => new Date(now - IDLE_MS).toISOString();
export const fullExpiry = (from: number) => new Date(from + SESSION_DAYS * 86_400_000);

export type Session = {
  sessionId: string;
  tenantId: string;
  memberId: string;
  role: Role;
  name: string;
  email: string;
  tenant: Tenant;
  totpEnabled: boolean;
  emailVerified: boolean;
  /** Set by an owner or admin; ask canExport() in roles.ts. */
  canExport: boolean;
};

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');

export async function createSession(member: { id: string; tenant_id: string; totp_secret_enc: string | null }): Promise<{ token: string; expires: Date }> {
  const token = newToken();
  const now = Date.now();
  const expires = fullExpiry(now);
  const totpRequired = Boolean(member.totp_secret_enc);
  await systemDb.insert('sessions', {
    token_hash: hashToken(token),
    tenant_id: member.tenant_id,
    member_id: member.id,
    totp_required: totpRequired,
    totp_ok: !totpRequired,
    expires_at: (totpRequired ? new Date(now + HALF_MS) : expires).toISOString(),
    device: deviceName((await headers()).get('user-agent')),
  });
  return { token, expires };
}

export async function setSessionCookie(token: string, expires: Date): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires,
  });
}

export async function clearSessionCookie(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}

type SessionRow = {
  id: string;
  tenant_id: string;
  member_id: string;
  totp_required: boolean;
  totp_ok: boolean;
  expires_at: string;
  created_at: string;
  last_seen_at: string;
  members: { id: string; tenant_id: string; email: string; name: string; role: string; active: boolean; totp_secret_enc: string | null; email_verified_at: string | null; can_export: boolean } | null;
  tenants: Tenant | null;
};

/** The raw session row, including half-finished logins waiting for a TOTP code. */
export async function sessionRow(): Promise<SessionRow | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token || token.length > 100) return null;
  const row = await systemDb.one<SessionRow>('sessions', {
    token_hash: `eq.${hashToken(token)}`,
    select: '*,members(id,tenant_id,email,name,role,active,totp_secret_enc,email_verified_at,can_export),tenants(*)',
  });
  if (!row || new Date(row.expires_at).getTime() < Date.now() || Date.parse(row.last_seen_at) < Date.parse(idleSince())) return null;
  const m = row.members;
  if (!m || !m.active || m.tenant_id !== row.tenant_id || !row.tenants || !isRole(m.role)) return null;
  return row;
}

/** A fully signed-in member (password and, if enabled, TOTP), or null. */
export async function readSession(): Promise<Session | null> {
  const row = await sessionRow().catch(() => null);
  if (!row || (row.totp_required && !row.totp_ok)) return null;
  if (Date.now() - Date.parse(row.last_seen_at) > NOTE_EVERY_MS) await systemDb.update('sessions', { id: `eq.${row.id}` }, { last_seen_at: new Date().toISOString() }).catch(() => {});
  const m = row.members!;
  return {
    sessionId: row.id,
    tenantId: row.tenant_id,
    memberId: m.id,
    role: m.role as Role,
    name: m.name,
    email: m.email,
    tenant: row.tenants!,
    totpEnabled: Boolean(m.totp_secret_enc),
    emailVerified: Boolean(m.email_verified_at),
    canExport: m.can_export,
  };
}

/** The company requires two-step sign-in and this person has not set it up. */
export const needsTwoStep = (s: Session) => s.tenant.require_two_step && !s.totpEnabled;

/** For pages: sends visitors to sign in, and members without the permission back to the overview. */
export async function requirePageSession(permission?: Permission): Promise<Session> {
  const session = await readSession();
  if (!session) redirect('/login');
  // The shell and My account ask for no permission, so they stay open for setting it up.
  if (permission && needsTwoStep(session)) redirect('/app/account?setup=1');
  if (permission && !can(session.role, permission)) redirect('/app?denied=1');
  return session;
}

export async function endSession(): Promise<void> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (token) await systemDb.remove('sessions', { token_hash: `eq.${hashToken(token)}` }).catch(() => {});
  await clearSessionCookie();
}
