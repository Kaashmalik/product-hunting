/**
 * Server-only PostgREST client (ported from MTK Codex `supabase.ts`).
 *
 * The service key bypasses RLS, so tenancy is enforced here instead:
 * `tenantDb(tenantId)` adds `tenant_id=eq.<id>` to every read, update and
 * delete, and stamps `tenant_id` on every insert. The id must come from the
 * signed-in member's session or an accepted invite, never a request body.
 *
 * `systemDb` has no tenant filter. Use it only to resolve a tenant (sessions,
 * invites, sign-up) and for tables without one.
 */

const env = (k: string) => (process.env[k] || '').trim();
const baseUrl = () => env('SUPABASE_URL').replace(/\/+$/, '');

export function dbConfigured(): boolean {
  return Boolean(env('SUPABASE_URL') && env('SUPABASE_SERVICE_ROLE_KEY'));
}

export type Params = Record<string, string | number | boolean | undefined>;

function qs(params: Params): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export class DbError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function rest<T>(path: string, init: RequestInit = {}): Promise<{ data: T; headers: Headers }> {
  if (!dbConfigured()) throw new DbError(503, 'Database is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const res = await fetch(`${baseUrl()}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.text().catch(() => '');
  // PostgREST errors never contain our key, but keep them short in logs.
  if (!res.ok) throw new DbError(res.status, `Database ${res.status}: ${body.slice(0, 300)}`);
  return { data: (body ? JSON.parse(body) : undefined) as T, headers: res.headers };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Row = Record<string, unknown>;

function makeDb(scope: { tenantId?: string }) {
  const filter = (params: Params): Params => (scope.tenantId ? { ...params, tenant_id: `eq.${scope.tenantId}` } : params);
  const stamp = (row: Row): Row => (scope.tenantId ? { ...row, tenant_id: scope.tenantId } : row);
  const unstamp = (patch: Row): Row => {
    const copy = { ...patch };
    delete copy.tenant_id;
    delete copy.id;
    return copy;
  };

  return {
    async select<T = Row>(table: string, params: Params = {}): Promise<T[]> {
      return (await rest<T[]>(`${table}${qs(filter(params))}`)).data;
    },
    /**
     * Every matching row, read in pages. PostgREST caps one response at the
     * project's max rows (1,000 on Supabase by default) without an error, so a
     * big `limit` alone silently truncates. Pages advance by the rows actually
     * returned, which keeps this correct whatever the cap is. Orders by id
     * unless `order` is given, so pages never overlap.
     */
    async selectAll<T = Row>(table: string, params: Params = {}, max = 500_000): Promise<T[]> {
      const out: T[] = [];
      const base: Params = { order: 'id.asc', ...params };
      delete base.limit;
      while (out.length < max) {
        const page = (await rest<T[]>(`${table}${qs(filter({ ...base, limit: Math.min(1000, max - out.length), offset: out.length }))}`)).data;
        if (!page.length) break;
        out.push(...page);
      }
      return out;
    },
    async one<T = Row>(table: string, params: Params = {}): Promise<T | null> {
      const rows = (await rest<T[]>(`${table}${qs(filter({ ...params, limit: 1 }))}`)).data;
      return rows[0] ?? null;
    },
    async count(table: string, params: Params = {}): Promise<number> {
      const { headers } = await rest<unknown>(`${table}${qs(filter({ ...params, select: 'id', limit: 1 }))}`, {
        headers: { Prefer: 'count=exact' },
      });
      const total = headers.get('content-range')?.split('/')[1];
      return total && total !== '*' ? Number(total) : 0;
    },
    async insert<T = Row>(table: string, rows: Row | Row[], opts: { onConflict?: string; ignoreDuplicates?: boolean } = {}): Promise<T[]> {
      const list = (Array.isArray(rows) ? rows : [rows]).map(stamp);
      if (!list.length) return [];
      const prefer = ['return=representation'];
      if (opts.onConflict) prefer.push(opts.ignoreDuplicates ? 'resolution=ignore-duplicates' : 'resolution=merge-duplicates');
      return (
        await rest<T[]>(`${table}${qs({ on_conflict: opts.onConflict })}`, {
          method: 'POST',
          headers: { Prefer: prefer.join(',') },
          body: JSON.stringify(list),
        })
      ).data;
    },
    async update<T = Row>(table: string, params: Params, patch: Row): Promise<T[]> {
      if (!Object.keys(params).length) throw new Error('Refusing an update without a filter.');
      return (
        await rest<T[]>(`${table}${qs(filter(params))}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(unstamp(patch)),
        })
      ).data;
    },
    async remove(table: string, params: Params): Promise<void> {
      if (!Object.keys(params).length) throw new Error('Refusing a delete without a filter.');
      await rest(`${table}${qs(filter(params))}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    },
    /** Tenant-scoped functions take `p_tenant`, filled in here. */
    async rpc<T>(fn: string, args: Row = {}): Promise<T> {
      const body = scope.tenantId ? { ...args, p_tenant: scope.tenantId } : args;
      return (await rest<T>(`rpc/${fn}`, { method: 'POST', body: JSON.stringify(body) })).data;
    },
  };
}

export type Db = ReturnType<typeof makeDb>;

export function tenantDb(tenantId: string): Db {
  if (!UUID.test(tenantId)) throw new Error('tenantDb needs the tenant id from the session.');
  return makeDb({ tenantId });
}

export const systemDb: Db = makeDb({});
