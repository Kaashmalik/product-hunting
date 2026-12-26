import { createHash, timingSafeEqual } from 'node:crypto';
import { planWorks } from '@/lib/plans';
import { can, type Permission } from '@/lib/roles';
import { sameOrigin } from '@/lib/validate';
import { DbError, tenantDb } from '@/lib/server/db';
import { logError } from '@/lib/server/ops';
import { needsTwoStep, readSession, type Session } from '@/lib/server/session';

/**
 * Wrapper for every /api/app route: signed-in member, permission, CSRF check
 * on writes, and one plain error message instead of a stack trace.
 * The handler gets the session; its tenantId is the only tenant it may touch.
 */

export const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
export const fail = (message: string, status = 400) => json({ error: message }, status);

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function originOk(req: Request): boolean {
  if (!MUTATING.has(req.method)) return true;
  return sameOrigin(req.headers.get('origin'), req.headers.get('host'));
}

export async function withMember(req: Request, permission: Permission, handler: (s: Session) => Promise<Response>, { settingUp = false } = {}): Promise<Response> {
  if (!originOk(req)) return fail('This request came from another site. Reload the page and try again.', 403);
  const session = await readSession();
  if (!session) return fail('Your session ended. Sign in again.', 401);
  // `settingUp`: the route that turns two-step sign-in on must stay open to people who still need to.
  if (needsTwoStep(session) && !settingUp) return fail('Your company requires two-step sign-in. Turn it on under My account to continue.', 403);
  if (!can(session.role, permission)) return fail('Your role cannot do this. Ask the owner or an admin.', 403);
  try {
    return await handler(session);
  } catch (error) {
    await logError(`api ${new URL(req.url).pathname}`, error, session.tenantId);
    if (error instanceof DbError && error.status === 503) return fail('The database is not set up yet. Ask MTK support.', 503);
    return fail('Something went wrong. Try again; if it keeps failing, tell MTK support.', 500);
  }
}

/** For new work (checks, sends, drafts, concepts): the message to show when the plan is not running, or null. */
export const planBlock = (s: Session): string | null =>
  planWorks(s.tenant.plan_status) ? null : s.tenant.plan_status === 'past_due' ? 'An invoice is overdue, so new work is paused. Pay it under Billing to continue. You can still read and export everything.' : 'This account is closed. You can still read and export everything.';

/** They asked not to be contacted, themselves or through another record with the same phone, email or website. */
export const isSuppressed = (s: Session, prospectId: string) => tenantDb(s.tenantId).rpc<boolean>('is_suppressed', { p_prospect: prospectId });
/** The same question for many: those of `ids` on the do-not-contact list, or all of them without `ids`. */
export const suppressedIds = async (s: Session, ids?: string[]) => new Set(await tenantDb(s.tenantId).rpc<string[]>('suppressed_ids', ids ? { p_ids: ids } : {}));
export const SUPPRESSED = 'They asked not to be contacted, so nothing new can be made for them.';

/** Staff and cron routes: `Authorization: Bearer <secret>`, compared in constant time. */
export function bearerOk(req: Request, secretEnv: string): boolean {
  const secret = (process.env[secretEnv] || '').trim();
  const given = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
  const digest = (v: string) => createHash('sha256').update(v).digest();
  return secret.length >= 16 && timingSafeEqual(digest(given), digest(secret));
}

/** JSON body as a plain object; anything else becomes {}. Capped at 1 MB unless told otherwise. */
export async function readJson(req: Request, maxChars = 1_000_000): Promise<Record<string, unknown>> {
  const text = await req.text().catch(() => '');
  if (text.length > maxChars) return {};
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
