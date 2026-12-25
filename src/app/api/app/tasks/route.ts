import { fail, json, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import type { Person, Task } from '@/lib/types';
import { bool, text, uuid } from '@/lib/validate';

/** Open tasks, soonest first. `?mine=1` for your own. */
export function GET(req: Request) {
  return withMember(req, 'prospects.read', async (s) => {
    const db = tenantDb(s.tenantId);
    const mine = new URL(req.url).searchParams.get('mine') === '1';
    const [tasks, people] = await Promise.all([
      db.select<Task>('tasks', { done_at: 'is.null', ...(mine ? { assigned_to: `eq.${s.memberId}` } : {}), select: 'id,prospect_id,title,due_on,assigned_to,done_at,created_at,prospects(name)', order: 'due_on.asc.nullslast,created_at.asc', limit: 300 }),
      db.select<Person>('members', { select: 'id,name' }),
    ]);
    return json({ tasks, people });
  });
}

export function POST(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const body = await readJson(req);
    const prospect_id = uuid(body.prospectId);
    const title = text(body.title, 200, 2);
    const due_on = body.due_on ? text(body.due_on, 10, 10) : null;
    const assigned_to = body.assigned_to ? uuid(body.assigned_to) : null;
    if (!prospect_id) return fail('Choose a prospect.');
    if (!title) return fail('Describe the task in 2 to 200 characters.');
    if (body.due_on && (!due_on || !/^\d{4}-\d{2}-\d{2}$/.test(due_on) || Number.isNaN(Date.parse(due_on)))) return fail('Choose a valid date.');
    const db = tenantDb(s.tenantId);
    if (!(await db.one('prospects', { id: `eq.${prospect_id}`, select: 'id' }))) return fail('That prospect was not found.', 404);
    if (body.assigned_to && (!assigned_to || !(await db.one('members', { id: `eq.${assigned_to}`, active: 'eq.true', select: 'id' })))) return fail('Choose someone on your team.');
    const [row] = await db.insert<{ id: string }>('tasks', { prospect_id, title, due_on, assigned_to });
    await audit(s.tenantId, s.memberId, 'task.added', prospect_id, { title });
    return json({ id: row.id });
  });
}

export function PATCH(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const body = await readJson(req);
    const id = uuid(body.id);
    const done = bool(body.done);
    if (!id || done === null) return fail('Choose a task.');
    const [task] = await tenantDb(s.tenantId).update<Task>('tasks', { id: `eq.${id}` }, { done_at: done ? new Date().toISOString() : null });
    if (!task) return fail('That task was not found.', 404);
    await audit(s.tenantId, s.memberId, done ? 'task.done' : 'task.opened_again', task.prospect_id, { title: task.title });
    return json({ ok: true });
  });
}

export function DELETE(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const id = uuid((await readJson(req)).id);
    const db = tenantDb(s.tenantId);
    const task = id ? await db.one<Task>('tasks', { id: `eq.${id}` }) : null;
    if (!task) return fail('That task was not found.', 404);
    await db.remove('tasks', { id: `eq.${id}` });
    await audit(s.tenantId, s.memberId, 'task.deleted', task.prospect_id, { title: task.title });
    return json({ ok: true });
  });
}
