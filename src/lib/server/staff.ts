import { after } from 'next/server';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { deviceName } from '@/lib/device-name';
import type { EmailContent } from '@/lib/email';
import { staffCan, STAFF_ROLES, type StaffPermission, type StaffRole } from '@/lib/staff';
import { fail, originOk, unavailable } from '@/lib/server/api';
import { DbError, systemDb } from '@/lib/server/db';
import { emailReady, sendEmail } from '@/lib/server/mail';
import { clientIp, LimitsUnavailable, logError, rateLimited } from '@/lib/server/ops';
import { decryptText } from '@/lib/server/secretbox';
import { claimRecoveryCode, looksLikeRecoveryCode, STAFF_CODES } from '@/lib/server/recovery';
import { hashToken, newToken } from '@/lib/server/session';
import { claimTotp } from '@/lib/server/totp-claim';

/**
 * MTK staff sessions, apart from customers in every way: own tables, own cookie, own routes. A
 * session ends after 30 minutes without use and after 8 hours. Changes also need a second step
 * entered in the last 10 minutes; the database checks all of this again (migration 0010).
 */
const COOKIE = 'pr_staff';
const MAX_MS = 8 * 3_600_000;
const IDLE_MS = 30 * 60_000;
const HALF_MS = 10 * 60_000;
const NOTE_EVERY_MS = 60_000;
export const STAFF_LINK_HOURS = 24;

export type StaffRow = { id: string; email: string; name: string; role: StaffRole; active: boolean; password_hash: string | null; totp_secret_enc: string | null };
type SessionRow = { id: string; staff_id: string; totp_ok: boolean; confirmed_at: string | null; created_at: string; last_seen_at: string; expires_at: string };
export type Staff = { sessionId: string; id: string; email: string; name: string; role: StaffRole };

export async function startStaffSession(staff: StaffRow): Promise<void> {
  const token = newToken();
  const now = Date.now();
  // Only the newest half-finished sign-in can take a code.
  await systemDb.remove('staff_sessions', { staff_id: `eq.${staff.id}`, totp_ok: 'eq.false' });
  await systemDb.insert('staff_sessions', { token_hash: hashToken(token), staff_id: staff.id, device: deviceName((await headers()).get('user-agent')), expires_at: new Date(now + HALF_MS).toISOString() });
  (await cookies()).set(COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', expires: new Date(now + MAX_MS) });
}

/** The second step was entered: the session is whole, and counts as just confirmed. */
export const finishStaffSession = (row: SessionRow) =>
  systemDb.update('staff_sessions', { id: `eq.${row.id}` }, { totp_ok: true, confirmed_at: new Date().toISOString(), last_seen_at: new Date().toISOString(), expires_at: new Date(Date.parse(row.created_at) + MAX_MS).toISOString() });

/** The session and the person, also when the second step is still missing. */
export async function staffSessionRow(): Promise<{ session: SessionRow; staff: StaffRow } | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token || token.length > 100) return null;
  const session = await systemDb.one<SessionRow>('staff_sessions', { token_hash: `eq.${hashToken(token)}` });
  const now = Date.now();
  if (!session || Date.parse(session.expires_at) < now || Date.parse(session.last_seen_at) < now - IDLE_MS) return null;
  const staff = await systemDb.one<StaffRow>('staff', { id: `eq.${session.staff_id}`, active: 'eq.true', select: 'id,email,name,role,active,password_hash,totp_secret_enc' });
  return staff && STAFF_ROLES.includes(staff.role) ? { session, staff } : null;
}

export async function readStaff(): Promise<Staff | null> {
  const row = await staffSessionRow().catch(() => null);
  if (!row?.session.totp_ok || !row.staff.totp_secret_enc) return null;
  const { session, staff } = row;
  if (Date.now() - Date.parse(session.last_seen_at) > NOTE_EVERY_MS) {
    const last_seen_at = new Date().toISOString();
    await Promise.all([systemDb.update('staff_sessions', { id: `eq.${session.id}` }, { last_seen_at }), systemDb.update('staff', { id: `eq.${staff.id}` }, { last_seen_at })]).catch(() => {});
  }
  return { sessionId: session.id, id: staff.id, email: staff.email, name: staff.name, role: staff.role };
}

export async function requireStaffPage(permission?: StaffPermission): Promise<Staff> {
  const staff = await readStaff();
  if (!staff) redirect('/staff/login');
  if (permission && !staffCan(staff.role, permission)) redirect('/staff?denied=1');
  return staff;
}

export async function endStaffSession(): Promise<void> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (token) await systemDb.remove('staff_sessions', { token_hash: `eq.${hashToken(token)}` }).catch(() => {});
  (await cookies()).delete(COOKIE);
}

/** A sign-in, a refusal, a changed password: for the security log. Its failure never blocks or allows anything. */
export async function staffEvent(req: Request, staffId: string | null, action: string, detail: Record<string, unknown> = {}): Promise<void> {
  await systemDb.rpc('staff_event', { p_staff: staffId, p_action: action, p_detail: detail, p_network: clientIp(req) }).catch((error) => logError('staff log', error));
}
/** The same, at most once in 15 minutes for one network, so guessing cannot fill the log. */
export async function staffEventOnce(req: Request, staffId: string | null, action: string): Promise<void> {
  if (!(await rateLimited(`staff-event:${action}:${staffId}:${clientIp(req)}`, 15 * 60_000, 1))) await staffEvent(req, staffId, action);
}

/** What the functions of migration 0010 said no to. */
const REFUSED: Record<string, [string, number]> = {
  session: ['Your session ended. Sign in again.', 401],
  denied: ['Your role cannot do this. Ask a platform owner.', 403],
  reason: ['Enter a reason of at least 3 characters. It is kept in the staff log.', 400],
  invalid: ['Those values do not fit together. Check them and try again.', 400],
  changed: ['Someone else changed this first. Reload to see how it is now.', 409],
  gone: ['That was not found, or it is already done.', 404],
  taken: ['That address already belongs to someone on the staff list.', 409],
  prepaid: ['This company pays before the term. Use the buttons under Subscription.', 409],
  running: ['A subscription is already running. Upgrade it, change the next term, or let it end.', 409],
  suspended: ['This company is suspended. Reactivate it first.', 409],
  trial_used: ['This company already had its trial.', 409],
  partpaid: ['Money already came in for the open invoice. Take the rest, or refund it, first.', 409],
  ahead: ['The next term is already paid. Upgrade after it has begun.', 409],
  smaller: ['An upgrade is a larger plan at a higher price. For anything else, change the next term.', 400],
  late: ['The term this upgrade was for has ended. Refund what was paid and cancel the invoice.', 409],
  amount: ['That is more than is left, or not an amount.', 400],
  used: ['That reference was already used for another payment.', 409],
  self: ['You cannot change your own access. Ask another platform owner.', 409],
};

/** Wrapper for every /api/platform route: a full staff session, one named permission, own origin, plain errors. */
export async function withStaff(req: Request, permission: StaffPermission, handler: (s: Staff) => Promise<Response>): Promise<Response> {
  if (!originOk(req)) return fail('This request came from another site. Reload the page and try again.', 403);
  const staff = await readStaff();
  if (!staff) return fail(...REFUSED.session);
  try {
    if (!staffCan(staff.role, permission)) {
      await staffEvent(req, staff.id, 'access.denied', { permission });
      return fail(...REFUSED.denied);
    }
    return await handler(staff);
  } catch (error) {
    if (error instanceof LimitsUnavailable) return unavailable();
    const said = error instanceof DbError ? /STAFF:([a-z_]+)/.exec(error.message)?.[1] : undefined;
    if (said === 'confirm') return Response.json({ error: 'Enter a code from your authenticator app to continue.', confirm: true }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
    if (said === 'denied') await staffEvent(req, staff.id, 'access.denied', { permission });
    if (said && REFUSED[said]) return fail(...REFUSED[said]);
    await logError(`staff ${new URL(req.url).pathname}`, error);
    return fail('Something went wrong. Try again.', 500);
  }
}

/** Runs one of the functions that check the session, write the log and make the change together. */
export const staffDo = <T>(req: Request, s: Staff, fn: string, args: Record<string, unknown>, reason: unknown) =>
  systemDb.rpc<T>(fn, { p_session: s.sessionId, ...args, p_reason: typeof reason === 'string' ? reason.slice(0, 300) : '', p_network: clientIp(req) });

/** A code from the app, or a recovery code. Uses it up. */
export async function claimStaffCode(staff: StaffRow, given: unknown): Promise<{ ok: boolean; codesLeft?: number }> {
  const code = typeof given === 'string' ? given.slice(0, 40) : '';
  if (looksLikeRecoveryCode(code)) {
    const left = await claimRecoveryCode(systemDb, staff.id, code, STAFF_CODES);
    return left === null ? { ok: false } : { ok: true, codesLeft: left };
  }
  const secret = staff.totp_secret_enc ? decryptText(staff.totp_secret_enc) : null;
  return { ok: Boolean(secret && (await claimTotp(systemDb, staff.id, secret, code, 'staff'))) };
}
/** Wrong or right, every code counts: 6 for one network and 10 in all per 15 minutes, 50 a day. */
export async function tooManyCodes(req: Request, staffId: string): Promise<boolean> {
  return (await rateLimited(`staff-code:${staffId}:${clientIp(req)}`, 15 * 60_000, 6)) || (await rateLimited(`staff-code:${staffId}`, 15 * 60_000, 10)) || (await rateLimited(`staff-code-day:${staffId}`, 86_400_000, 50));
}

/** Emails to staff go out once, after the answer, and are not queued: the queue belongs to customer companies. If one is lost, a new link can be made. */
export function mailStaff(to: string, content: EmailContent): boolean {
  if (!emailReady()) return false;
  after(async () => {
    const result = await sendEmail(crypto.randomUUID(), to, content).catch(() => ({ ok: false as const, message: 'The email could not be made.' }));
    if (!result.ok) await logError('staff email', result.message);
  });
  return true;
}
