import { fail, json, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { rememberDevice } from '@/lib/server/device';
import { notify } from '@/lib/server/mail';
import { audit, rateLimited } from '@/lib/server/ops';
import { hashPassword, passwordProblem, verifyPassword } from '@/lib/server/passwords';
import { hashToken } from '@/lib/server/session';

/** A new password for the signed-in member, with the current one. Signs out their other devices and ends open password links. */
export function POST(req: Request) {
  return withMember(
    req,
    'prospects.read',
    async (s) => {
      const body = await readJson(req);
      const current = typeof body.current === 'string' ? body.current.slice(0, 200) : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const problem = passwordProblem(password);
      if (problem) return fail(problem);
      if (await rateLimited(`password-change:${s.memberId}`, 15 * 60_000, 6)) return fail('Too many attempts. Wait 15 minutes.', 429);
      const db = tenantDb(s.tenantId);
      const me = await db.one<{ password_hash: string | null }>('members', { id: `eq.${s.memberId}`, select: 'password_hash' });
      if (!me?.password_hash || !(await verifyPassword(current, me.password_hash))) return fail('Your current password is wrong.');
      const password_hash = await hashPassword(password);
      await db.update('members', { id: `eq.${s.memberId}` }, { password_hash });
      await Promise.all([db.remove('sessions', { member_id: `eq.${s.memberId}`, id: `neq.${s.sessionId}` }), db.remove('invites', { member_id: `eq.${s.memberId}` })]);
      await rememberDevice({ id: s.memberId, password_hash });
      await audit(s.tenantId, s.memberId, 'member.password_changed', s.memberId);
      await notify(s.tenantId, { id: s.memberId, email: s.email }, { kind: 'password_changed' }, hashToken(password_hash));
      return json({ ok: true });
    },
    { settingUp: true },
  );
}
