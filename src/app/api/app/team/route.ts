import { canGrantRole, isRole, type Role } from '@/lib/roles';
import { fail, json, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { emailReady, queueEmail } from '@/lib/server/mail';
import { audit, rateLimited } from '@/lib/server/ops';
import { passwordResetLink } from '@/lib/server/reset';
import { hashToken, newToken, type Session } from '@/lib/server/session';
import { linkTo } from '@/lib/server/site';
import { PLANS, SEATS } from '@/lib/plans';
import { bool, email as cleanEmail, uuid } from '@/lib/validate';

const INVITE_DAYS = 7;
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

type InviteRow = { id: string; email: string; role: Role; expires_at: string; created_at: string };

export function GET(req: Request) {
  return withMember(req, 'team.manage', async (s) => {
    const db = tenantDb(s.tenantId);
    const [members, invites, used] = await Promise.all([
      db.select('members', { select: 'id,email,name,role,active,can_export,created_at,last_seen_at', order: 'created_at.asc' }),
      // Those that ran out too, so they can be sent again. The daily job removes them after 30 days.
      db.select<InviteRow>('invites', { select: 'id,email,role,expires_at,created_at', accepted_at: 'is.null', member_id: 'is.null', order: 'created_at.desc' }),
      db.rpc<number>('seats_used'),
    ]);
    const mails = invites.length ? await db.select<{ invite_id: string; status: string }>('emails', { invite_id: `in.(${invites.map((i) => i.id).join(',')})`, select: 'invite_id,status', order: 'created_at.asc' }) : [];
    const newest = new Map(mails.map((m) => [m.invite_id, m.status]));
    return json({
      members,
      invites: invites.map((i) => ({ ...i, expired: new Date(i.expires_at).getTime() <= Date.now(), email_status: newest.get(i.id) ?? null })),
      seats: { used, limit: PLANS[s.tenant.plan].seats },
      emailReady: emailReady(),
    });
  });
}

const mayManage = (s: Session, target: { role: string }) => target.role !== 'owner' && (s.role === 'owner' || target.role !== 'admin');

/** What the database said no to (migration 0008), in words. */
function refused(s: Session, problem: string): Response {
  const { name, seats } = PLANS[s.tenant.plan];
  if (problem === 'full') return fail(`The ${name} plan has ${seats} seats, and all are in use. Open invitations hold a seat too. Take one back, turn someone’s access off, or choose a larger plan.`, 402);
  if (problem === 'closed') return fail('This account is paused or closed, so nobody new can join. Contact MTK support.', 409);
  if (problem === 'member') return fail('That person is already on your team.', 409);
  if (problem === 'pending') return fail('That person already has an open invitation. Send it again from the list.', 409);
  if (problem === 'changed') return fail('Someone else just changed this person. Reload and try again.', 409);
  return fail('That was not found.', 404);
}

/** Emails the link; with `share`, or when email is off, returns it to pass on by hand. */
async function handOver(s: Session, invite: { id: string; email: string; role: Role }, token: string, emailed: boolean): Promise<Response> {
  const link = linkTo(`/invite/${token}`);
  if (!emailed) return json({ link, expiresInDays: INVITE_DAYS });
  await queueEmail(s.tenantId, invite.email, { kind: 'invite', company: s.tenant.name, inviter: s.name, role: invite.role, link, days: INVITE_DAYS }, hashToken(token), { inviteId: invite.id });
  return json({ emailed: true, expiresInDays: INVITE_DAYS });
}

/** Three things: {email, role} invites someone, {resendInviteId} makes a new link for an open invitation, {resetMemberId} a new-password link. */
export function POST(req: Request) {
  return withMember(req, 'team.manage', async (s) => {
    const body = await readJson(req);
    const db = tenantDb(s.tenantId);
    if (body.resetMemberId !== undefined) {
      const id = uuid(body.resetMemberId);
      const target = id ? await db.one<{ id: string; email: string; role: string; active: boolean }>('members', { id: `eq.${id}`, select: 'id,email,role,active' }) : null;
      if (!target) return fail('That team member was not found.', 404);
      if (!mayManage(s, target)) return fail('You cannot change this person’s access.', 403);
      // With email on, the link goes to the person alone, so nobody can open a colleague's account with it.
      const byEmail = emailReady();
      if (byEmail && (await rateLimited(`reset-mail:${target.id}`, 60 * 60_000, 5))) return fail('Several links were sent already. Ask them to look in their spam folder, or try again in an hour.', 429);
      const { link, inviteId, tokenHash } = await passwordResetLink(s.tenantId, target, s.memberId, { emailed: byEmail });
      await audit(s.tenantId, s.memberId, 'member.password_link_created', target.id);
      if (!byEmail) return json({ link, reset: true });
      await queueEmail(s.tenantId, target.email, { kind: 'reset', link, validFor: '24 hours' }, tokenHash, { inviteId, memberId: target.id });
      return json({ emailed: true, reset: true });
    }

    const emailed = emailReady() && body.share !== true;
    // An unconfirmed address could be anyone's, so it cannot make us write to strangers.
    if (emailReady() && !s.emailVerified) return fail('Confirm your own email address first. Open My account to get the link again.', 403);
    if (await rateLimited(`invites:${s.tenantId}`, 60 * 60_000, 60)) return fail('Many invitations were sent this hour. Try again later.', 429);
    // Per mailbox, whoever asks, so invitations cannot be used to bother someone.
    const flooded = (to: string) => emailed && rateLimited(`invite-mail:${to}`, 60 * 60_000, 5);
    const FLOODED = 'Several emails went to that address already. Ask them to look in their spam folder, or try again in an hour.';
    const token = newToken();
    const link = { p_by: s.memberId, p_token_hash: hashToken(token), p_expires: inDays(INVITE_DAYS), p_emailed: emailed, p_limits: SEATS };

    if (body.resendInviteId !== undefined) {
      const id = uuid(body.resendInviteId);
      const open = id ? await db.one<InviteRow>('invites', { id: `eq.${id}`, accepted_at: 'is.null', member_id: 'is.null', select: 'id,email,role' }) : null;
      if (!open) return fail('That invitation was not found.', 404);
      if (!canGrantRole(s.role, open.role)) return fail('You cannot give that role.', 403);
      if (await flooded(open.email)) return fail(FLOODED, 429);
      const { problem } = await db.rpc<{ problem?: string }>('renew_invite', { p_invite: open.id, ...link });
      if (problem) return refused(s, problem);
      // One that is still waiting to go out holds the old link.
      await db.remove('emails', { invite_id: `eq.${open.id}`, status: 'eq.queued' });
      await audit(s.tenantId, s.memberId, 'member.invited_again', open.email, { role: open.role });
      return handOver(s, open, token, emailed);
    }

    const email = cleanEmail(body.email);
    if (!email) return fail('Enter a valid email address.');
    if (!isRole(body.role) || !canGrantRole(s.role, body.role)) return fail('You cannot give that role.');
    if (await flooded(email)) return fail(FLOODED, 429);
    const made = await db.rpc<{ id: string; problem?: string }>('invite_member', { p_email: email, p_role: body.role, ...link });
    if (made.problem) return refused(s, made.problem);
    await audit(s.tenantId, s.memberId, 'member.invited', email, { role: body.role });
    return handOver(s, { id: made.id, email, role: body.role }, token, emailed);
  });
}

/** Changes a member's role, access or right to export. The owner cannot be changed here. */
export function PATCH(req: Request) {
  return withMember(req, 'team.manage', async (s) => {
    const body = await readJson(req);
    const id = uuid(body.memberId);
    if (!id) return fail('Choose a team member.');
    if (id === s.memberId) return fail('You cannot change your own access.');
    const db = tenantDb(s.tenantId);
    const target = await db.one<{ role: string }>('members', { id: `eq.${id}`, select: 'role' });
    if (!target) return fail('That team member was not found.', 404);
    if (!mayManage(s, target)) return fail('You cannot change this person’s access.', 403);

    const patch: { active?: boolean; role?: Role; can_export?: boolean } = {};
    const [active, canExport] = [bool(body.active), bool(body.canExport)];
    if (active !== null) patch.active = active;
    if (body.role !== undefined) {
      if (!isRole(body.role) || !canGrantRole(s.role, body.role)) return fail('You cannot give that role.');
      patch.role = body.role;
    }
    if (canExport !== null) {
      if ((patch.role ?? target.role) !== 'member') return fail('Only members need this. Owners and admins can always export, and viewers never.');
      patch.can_export = canExport;
    }
    if (!Object.keys(patch).length) return fail('Nothing to change.');
    const done = await db.rpc<string>('change_member', { p_member: id, p_seen_role: target.role, p_role: patch.role ?? null, p_active: patch.active ?? null, p_can_export: patch.can_export ?? null, p_limits: SEATS });
    if (done !== 'ok') return refused(s, done);
    await audit(s.tenantId, s.memberId, 'member.updated', id, patch);
    return json({ ok: true });
  });
}

/** Takes an invitation back. Its link stops working and its seat is free. */
export function DELETE(req: Request) {
  return withMember(req, 'team.manage', async (s) => {
    const id = uuid((await readJson(req)).inviteId);
    const db = tenantDb(s.tenantId);
    const mine = { id: `eq.${id}`, accepted_at: 'is.null', member_id: 'is.null' };
    const open = id ? await db.one<{ email: string; role: Role }>('invites', { ...mine, select: 'email,role' }) : null;
    if (!open) return fail('That invitation was not found. It may have been accepted already.', 404);
    if (!canGrantRole(s.role, open.role)) return fail('You cannot take this invitation back.', 403);
    await db.remove('invites', mine);
    await audit(s.tenantId, s.memberId, 'member.invite_taken_back', open.email);
    return json({ ok: true });
  });
}
