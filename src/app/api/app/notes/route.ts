import { can } from '@/lib/roles';
import { fail, json, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import { text, uuid } from '@/lib/validate';

export function POST(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const body = await readJson(req);
    const id = uuid(body.prospectId);
    const words = text(body.body, 2000);
    if (!id) return fail('Choose a prospect.');
    if (!words) return fail('Write a note of up to 2,000 characters.');
    const db = tenantDb(s.tenantId);
    if (!(await db.one('prospects', { id: `eq.${id}`, select: 'id' }))) return fail('That prospect was not found.', 404);
    const [row] = await db.insert<{ id: string }>('notes', { prospect_id: id, member_id: s.memberId, body: words });
    await audit(s.tenantId, s.memberId, 'note.added', id);
    return json({ id: row.id });
  });
}

/** Your own notes; owners and admins may delete anyone's. */
export function DELETE(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const id = uuid((await readJson(req)).id);
    if (!id) return fail('Choose a note.');
    const db = tenantDb(s.tenantId);
    const note = await db.one<{ member_id: string | null; prospect_id: string }>('notes', { id: `eq.${id}`, select: 'member_id,prospect_id' });
    if (!note) return fail('That note was not found.', 404);
    if (note.member_id !== s.memberId && !can(s.role, 'prospects.delete')) return fail('You can delete only your own notes.', 403);
    await db.remove('notes', { id: `eq.${id}` });
    await audit(s.tenantId, s.memberId, 'note.deleted', note.prospect_id);
    return json({ ok: true });
  });
}
