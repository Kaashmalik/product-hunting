import { fail, json, originOk, readJson } from '@/lib/server/api';
import { systemDb, tenantDb } from '@/lib/server/db';
import { rememberDevice } from '@/lib/server/device';
import { audit, clientIp, rateLimited } from '@/lib/server/ops';
import { hashPassword, passwordProblem } from '@/lib/server/passwords';
import { createSession, hashToken, setSessionCookie } from '@/lib/server/session';
import { canGrantRole, type Role } from '@/lib/roles';
import { text } from '@/lib/validate';

type InviteRow = { id: string; tenant_id: string; email: string; role: Role; invited_by: string | null; expires_at: string; accepted_at: string | null; member_id: string | null };

/** The person who made the link must still be allowed to, and a password link must match the member's role today. Staff links have no maker. */
async function stillAllowed(invite: InviteRow): Promise<boolean> {
  const db = tenantDb(invite.tenant_id);
  const find = (id: string) => db.one<{ role: Role; active: boolean }>('members', { id: `eq.${id}`, select: 'role,active' });
  if (invite.member_id && (await find(invite.member_id))?.role !== invite.role) return false;
  if (!invite.invited_by) return invite.member_id !== null;
  const maker = await find(invite.invited_by);
  return Boolean(maker?.active && canGrantRole(maker.role, invite.role));
}

/** Accepts an invite link (name and password), or a password link for an existing member (password only). */
export async function POST(req: Request) {
  if (!originOk(req)) return fail('Reload the page and try again.', 403);
  if (await rateLimited(`invite:${clientIp(req)}`, 15 * 60_000, 10)) return fail('Too many attempts. Wait 15 minutes.', 429);
  const body = await readJson(req);
  const token = text(body.token, 100, 20);
  const name = text(body.name, 80, 2);
  const password = typeof body.password === 'string' ? body.password : '';
  if (!token) return fail('This invite link is incomplete. Ask for a new one.');
  const problem = passwordProblem(password);
  if (problem) return fail(problem);

  const invite = await systemDb.one<InviteRow>('invites', { token_hash: `eq.${hashToken(token)}` });
  if (!invite || invite.accepted_at || new Date(invite.expires_at).getTime() < Date.now() || !(await stillAllowed(invite))) {
    return fail('This invite link has expired or was already used. Ask the owner for a new one.', 410);
  }
  if (invite.member_id) {
    // A password link: claim it first so it works once, then sign every device out.
    const db = tenantDb(invite.tenant_id);
    if (!(await db.update('invites', { id: `eq.${invite.id}`, accepted_at: 'is.null' }, { accepted_at: new Date().toISOString() })).length) return fail('This link was already used. Ask for a new one.', 410);
    const password_hash = await hashPassword(password);
    await db.update('members', { id: `eq.${invite.member_id}` }, { password_hash });
    await db.remove('sessions', { member_id: `eq.${invite.member_id}` });
    await audit(invite.tenant_id, invite.member_id, 'member.password_changed', invite.member_id);
    await rememberDevice({ id: invite.member_id, password_hash });
    return json({ ok: true, next: '/login' });
  }
  if (!name) return fail('Enter your name.');
  if (await systemDb.one('members', { email: `eq.${invite.email}`, select: 'id' })) {
    return fail('That email already has an account. Sign in instead.', 409);
  }

  const db = tenantDb(invite.tenant_id);
  const [member] = await db.insert<{ id: string; tenant_id: string; password_hash: string; totp_secret_enc: string | null }>('members', {
    email: invite.email,
    name,
    role: invite.role,
    password_hash: await hashPassword(password),
  });
  await db.update('invites', { id: `eq.${invite.id}` }, { accepted_at: new Date().toISOString() });
  const { token: sessionToken, expires } = await createSession(member);
  await setSessionCookie(sessionToken, expires);
  await rememberDevice(member);
  await audit(invite.tenant_id, member.id, 'member.joined', member.id, { role: invite.role });
  return json({ ok: true, next: '/app/prospects' });
}
