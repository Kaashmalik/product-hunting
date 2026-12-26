import { fail, json, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import { idleSince } from '@/lib/server/session';
import type { DeviceRow } from '@/lib/types';
import { uuid } from '@/lib/validate';

/** Where the signed-in member is signed in now. Their own sessions only, whatever their role. */
export function GET(req: Request) {
  return withMember(
    req,
    'prospects.read',
    async (s) => {
      const rows = await tenantDb(s.tenantId).select<Omit<DeviceRow, 'current'>>('sessions', {
        member_id: `eq.${s.memberId}`,
        totp_ok: 'eq.true',
        expires_at: `gt.${new Date().toISOString()}`,
        last_seen_at: `gte.${idleSince()}`,
        select: 'id,device,created_at,last_seen_at',
        order: 'last_seen_at.desc',
      });
      return json({ sessions: rows.map((r) => ({ ...r, current: r.id === s.sessionId })) });
    },
    { settingUp: true },
  );
}

/** Signs out one of their devices (`id`), or all but this one (`others`). */
export function DELETE(req: Request) {
  return withMember(
    req,
    'prospects.read',
    async (s) => {
      const body = await readJson(req);
      const id = uuid(body.id);
      if (!id && body.others !== true) return fail('Choose a device.');
      const db = tenantDb(s.tenantId);
      const which = { member_id: `eq.${s.memberId}`, id: id ? `eq.${id}` : `neq.${s.sessionId}` };
      if (id && !(await db.one('sessions', { ...which, select: 'id' }))) return fail('That device is already signed out.', 404);
      await db.remove('sessions', which);
      await audit(s.tenantId, s.memberId, 'member.device_signed_out', s.memberId, id ? undefined : { all_others: true });
      return json({ ok: true });
    },
    { settingUp: true },
  );
}
