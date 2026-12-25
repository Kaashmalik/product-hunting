import { fail, json, readJson, withMember } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import type { Person, SavedView } from '@/lib/types';
import { text, uuid } from '@/lib/validate';

const KEYS = ['q', 'status', 'country', 'tag', 'owner', 'sort'] as const;
const MAX_VIEWS = 30;

/** Saved filters, plus what the filter lists need. Views are shared by the whole company. */
export function GET(req: Request) {
  return withMember(req, 'prospects.read', async (s) => {
    const db = tenantDb(s.tenantId);
    const [views, tags, people] = await Promise.all([db.select<SavedView>('saved_views', { select: 'id,name,filters', order: 'name.asc' }), db.rpc<string[]>('tag_names'), db.select<Person>('members', { select: 'id,name', order: 'name.asc' })]);
    return json({ views, tags, people });
  });
}

/** Saving under a name that exists replaces that view. */
export function POST(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const body = await readJson(req);
    const name = text(body.name, 60, 2);
    if (!name) return fail('Name the view in 2 to 60 characters.');
    const given = (body.filters ?? {}) as Record<string, unknown>;
    const filters = Object.fromEntries(KEYS.flatMap((k) => (typeof given[k] === 'string' && given[k] ? [[k, (given[k] as string).slice(0, 80)]] : [])));
    const db = tenantDb(s.tenantId);
    const [same] = await db.update<{ id: string }>('saved_views', { name: `eq.${name}` }, { filters });
    if (same) return json({ id: same.id });
    if ((await db.count('saved_views')) >= MAX_VIEWS) return fail(`You can keep up to ${MAX_VIEWS} views. Delete one first.`);
    const [row] = await db.insert<{ id: string }>('saved_views', { name, filters });
    return json({ id: row.id });
  });
}

export function DELETE(req: Request) {
  return withMember(req, 'prospects.write', async (s) => {
    const id = uuid((await readJson(req)).id);
    if (!id) return fail('Choose a view.');
    await tenantDb(s.tenantId).remove('saved_views', { id: `eq.${id}` });
    return json({ ok: true });
  });
}
