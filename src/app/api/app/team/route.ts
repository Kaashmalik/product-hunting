import { fail, json, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import { passwordResetLink } from '@/lib/server/reset';
import { hashToken, newToken, type Session } from '@/lib/server/session';
import { PLANS } from '@/lib/plans';
import { canGrantRole, isRole } from '@/lib/roles';
import { bool, email as cleanEmail, uuid } from '@/lib/validate';

const INVITE_DAYS = 7;

export function GET(req: Request) {
  return withMember(req, 'team.manage', async (s) => {
    const db = tenantDb(s.tenantId);
    const [members, invites] = await Promise.all([
      db.select('members', { select: 'id,email,name,role,active,created_at,last_seen_at', order: 'created_at.asc' }),
      db.select('invites', { select: 'id,email,role,expires_at,created_at', accepted_at: 'is.null', member_id: 'is.null', expires_at: `gt.${new Date().toISOString()}`, order: 'created_at.desc' }),
    ]);
    return json({ members, invites });
  });
}

/** Active members and open invites both use a seat. */
async function seatsFull(s: Session): Promise<string | null> {
  const db = tenantDb(s.tenantId);
  const [members, invites] = await Promise.all([db.count('members', { active: 'eq.true' }), db.count('invites', { accepted_at: 'is.null', member_id: 'is.null', expires_at: `gt.${new Date().toISOString()}` })]);
  const { seats, name } = PLANS[s.tenant.plan];
  return members + invites >= seats ? `The ${name} plan has ${seats} seats, and all are in use.` : null;
}

const mayManage = (s: Session, target: { role: string }) => target.role !== 'owner' && (s.role === 'owner' || target.role !== 'admin');

/** Creates an invite link, or with `resetMemberId` a new-password link. We show the link to copy; nothing is emailed. */
export function POST(req: Request) {
  return withMember(req, 'team.manage', async (s) => {
    const body = await readJson(req);
    if (body.resetMemberId !== undefined) {
      const id = uuid(body.resetMemberId);
      const target = id ? await tenantDb(s.tenantId).one<{ id: string; email: string; role: string }>('members', { id: `eq.${id}`, select: 'id,email,role' }) : null;
      if (!target) return fail('That team member was not found.', 404);
      if (!mayManage(s, target)) return fail('You cannot change this person’s access.', 403);
      const link = await passwordResetLink(s.tenantId, target, s.memberId, new URL(req.url).origin);
      await audit(s.tenantId, s.memberId, 'member.password_link_created', target.id);
      return json({ link, reset: true });
    }
    const email = cleanEmail(body.email);
    if (!email) return fail('Enter a valid email address.');
    if (!isRole(body.role) || !canGrantRole(s.role, body.role)) return fail('You cannot give that role.');
    const full = await seatsFull(s);
    if (full) return fail(full, 402);
    const db = tenantDb(s.tenantId);
    const token = newToken();
    await db.insert('invites', {
      email,
      role: body.role,
      token_hash: hashToken(token),
      invited_by: s.memberId,
      expires_at: new Date(Date.now() + INVITE_DAYS * 86_400_000).toISOString(),
    });
    await audit(s.tenantId, s.memberId, 'member.invited', email, { role: body.role });
    const origin = new URL(req.url).origin;
    return json({ link: `${origin}/invite/${token}`, expiresInDays: INVITE_DAYS });
  });
}

/** Changes a member's role or turns their access off or on. The owner cannot be changed here. */
export function PATCH(req: Request) {
  return withMember(req, 'team.manage', async (s) => {
    const body = await readJson(req);
    const id = uuid(body.memberId);
    if (!id) return fail('Choose a team member.');
    if (id === s.memberId) return fail('You cannot change your own access.');
    const db = tenantDb(s.tenantId);
    const target = await db.one<{ role: string; active: boolean }>('members', { id: `eq.${id}`, select: 'role,active' });
    if (!target) return fail('That team member was not found.', 404);
    if (!mayManage(s, target)) return fail('You cannot change this person’s access.', 403);

    const patch: Record<string, unknown> = {};
    const active = bool(body.active);
    if (active !== null) patch.active = active;
    if (active && !target.active) {
      const full = await seatsFull(s);
      if (full) return fail(full, 402);
    }
    if (body.role !== undefined) {
      if (!isRole(body.role) || !canGrantRole(s.role, body.role)) return fail('You cannot give that role.');
      patch.role = body.role;
    }
    if (!Object.keys(patch).length) return fail('Nothing to change.');
    await db.update('members', { id: `eq.${id}` }, patch);
    if (patch.active === false) await db.remove('sessions', { member_id: `eq.${id}` });
    if (patch.active === false || (patch.role !== undefined && patch.role !== target.role)) {
      // Links made for them, or by them, were based on the old access.
      await Promise.all([db.remove('invites', { member_id: `eq.${id}` }), db.remove('invites', { invited_by: `eq.${id}`, accepted_at: 'is.null' })]);
    }
    await audit(s.tenantId, s.memberId, 'member.updated', id, patch);
    return json({ ok: true });
  });
}
