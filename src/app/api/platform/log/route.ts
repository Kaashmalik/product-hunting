import { json } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { withStaff } from '@/lib/server/staff';
import { int } from '@/lib/validate';

const PAGE = 100;

/** What staff did (`kind=admin`), or sign-ins and refusals (`kind=security`). Newest first; `before` continues. */
export function GET(req: Request) {
  return withStaff(req, 'log.read', async () => {
    const q = new URL(req.url).searchParams;
    const before = int(q.get('before'), 1, Number.MAX_SAFE_INTEGER);
    const rows = await systemDb.select<{ id: number }>('staff_log', { kind: q.get('kind') === 'security' ? 'eq.security' : 'eq.admin', ...(before ? { id: `lt.${before}` } : {}), order: 'id.desc', limit: PAGE + 1 });
    return json({ rows: rows.slice(0, PAGE), more: rows.length > PAGE });
  });
}
