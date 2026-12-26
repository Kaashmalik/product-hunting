import { fail, json, readJson, SUPPRESSED, suppressedIds, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import { cleanTag } from '@/lib/tags';
import { uuid } from '@/lib/validate';

const MAX = 500;

/** One change to the chosen prospects: `addTag`, `removeTag`, or `assignTo` (a member, or null for nobody). */
export function POST(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const body = await readJson(req);
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids.flatMap((v) => uuid(v) ?? []))] : [];
    if (!ids.length || ids.length > MAX) return fail(`Choose 1 to ${MAX} prospects.`);
    const [add, remove] = [cleanTag(body.addTag), cleanTag(body.removeTag)];
    if ((body.addTag !== undefined && !add) || (body.removeTag !== undefined && !remove)) return fail('Use up to 30 letters, digits, spaces and hyphens for a tag.');
    const assign = body.assignTo !== undefined;
    const to = assign && body.assignTo !== null ? uuid(body.assignTo) : null;
    if (!add && !remove && !assign) return fail('Choose what to change.');
    const db = tenantDb(s.tenantId);
    if (assign && body.assignTo !== null && (!to || !(await db.one('members', { id: `eq.${to}`, active: 'eq.true', select: 'id' })))) return fail('Choose someone on your team.');
    // Giving someone a prospect asks them to work on it. Tags are the company's own notes and stay possible.
    const closed = to ? await suppressedIds(s, ids) : new Set<string>();
    const open = ids.filter((id) => !closed.has(id));
    if (!open.length) return fail(SUPPRESSED, 409);
    const changed = await db.rpc<number>('bulk_prospects', { p_ids: open, p_add_tag: add, p_remove_tag: remove, p_assign: assign, p_assigned_to: to });
    if (!changed) return fail('Those prospects were not found.', 404);
    await audit(s.tenantId, s.memberId, 'prospects.changed', open.length === 1 ? open[0] : undefined, { count: changed, ...(add ? { tag_added: add } : {}), ...(remove ? { tag_removed: remove } : {}), ...(assign ? { assigned: Boolean(to) } : {}) });
    return json({ changed, skipped: closed.size });
  });
}
