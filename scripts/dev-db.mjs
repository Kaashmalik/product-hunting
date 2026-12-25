// A local stand-in for Supabase: real Postgres (PGlite) with the real migrations, behind the
// small part of the PostgREST API that src/lib/server/db.ts uses. For development and
// scripts/check-app.mjs only; it accepts any key and listens on this computer alone.
//   npm run dev:db        data kept in .data/dev-db
import { createServer } from 'node:http';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const MIGRATIONS = new URL('../supabase/migrations/', import.meta.url);
const ident = (name) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unsupported name: ${name}`);
  return `"${name}"`;
};

export async function openDb(dataDir) {
  const db = new PGlite(dataDir);
  await db.exec(`
    do $$ begin
      if not exists (select 1 from pg_roles where rolname = 'service_role') then
        create role anon; create role authenticated; create role service_role bypassrls;
      end if;
    end $$;
    create schema if not exists dev;
    create table if not exists dev.migrations (file text primary key);
  `);
  for (const file of (await readdir(MIGRATIONS)).filter((f) => f.endsWith('.sql')).sort()) {
    if ((await db.query('select 1 from dev.migrations where file = $1', [file])).rows.length) continue;
    await db.exec(await readFile(new URL(file, MIGRATIONS), 'utf8'));
    await db.query('insert into dev.migrations values ($1)', [file]);
  }
  return db;
}

/** Splits on commas that are not inside brackets. */
const splitTop = (s) => {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const c of s) {
    if (c === '(') depth += 1;
    if (c === ')') depth -= 1;
    if (c === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  return [...out, cur];
};

function condition(column, raw, args) {
  if (raw === 'not.is.null') return `t.${ident(column)} is not null`;
  if (/^in\.\(.*\)$/.test(raw)) {
    const marks = raw.slice(4, -1).split(',').map((v) => `$${args.push(v.replace(/^"|"$/g, ''))}`);
    return `t.${ident(column)} in (${marks.join(', ')})`;
  }
  if (raw.startsWith('cs.')) return `t.${ident(column)} @> $${args.push(raw.slice(3))}::jsonb`;
  const [, op, value] = /^(eq|neq|gt|gte|lt|lte|is|ilike)\.([\s\S]*)$/.exec(raw) ?? [];
  if (!op) throw new Error(`Unsupported filter: ${raw}`);
  if (op === 'is') {
    if (value !== 'null') throw new Error('Only is.null is supported');
    return `t.${ident(column)} is null`;
  }
  const sql = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', ilike: 'ilike' }[op];
  args.push(op === 'ilike' ? value.replace(/\*/g, '%') : value);
  // Untyped parameters take the column's type, as in PostgREST.
  return `t.${ident(column)} ${sql} $${args.length}`;
}

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'or', 'on_conflict']);
function where(params, args) {
  const parts = [];
  for (const [key, value] of params) {
    if (key === 'or') {
      const any = splitTop(value.slice(1, -1)).map((item) => condition(item.slice(0, item.indexOf('.')), item.slice(item.indexOf('.') + 1), args));
      parts.push(`(${any.join(' or ')})`);
    } else if (!RESERVED.has(key)) parts.push(condition(key, value, args));
  }
  return parts.length ? ` where ${parts.join(' and ')}` : '';
}

/** Embedded parents: `members(name)` joins through this table's foreign key to members. */
const PARENT_KEY = { members: 'member_id', tenants: 'tenant_id', imports: 'import_id', prospects: 'prospect_id', connections: 'connection_id' };
function columns(select) {
  return splitTop(select || '*')
    .map((item) => {
      const embed = /^([a-z_]+)\((.*)\)$/.exec(item);
      if (!embed) return item === '*' ? 't.*' : `t.${ident(item)}`;
      const [, parent, fields] = embed;
      const list = fields === '*' ? 'p.*' : fields.split(',').map((f) => `p.${ident(f)}`).join(', ');
      return `(select row_to_json(e) from (select ${list} from ${ident(parent)} p where p.id = t.${ident(PARENT_KEY[parent])}) e) as ${ident(parent)}`;
    })
    .join(', ');
}

async function handle(db, method, url, prefer, body) {
  const path = url.pathname.replace('/rest/v1/', '');
  const params = [...url.searchParams];
  const get = (k) => url.searchParams.get(k);
  const args = [];
  const json = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v !== null && typeof v === 'object' ? JSON.stringify(v) : v]));

  if (path.startsWith('rpc/')) {
    const named = Object.entries(json(body)).map(([k, v]) => {
      args.push(v);
      return `${ident(k)} => $${args.length}`;
    });
    const isSet = (await db.query('select proretset from pg_proc where proname = $1', [path.slice(4)])).rows[0]?.proretset;
    if (isSet) return { data: (await db.query(`select * from ${ident(path.slice(4))}(${named.join(', ')})`, args)).rows };
    const { rows } = await db.query(`select ${ident(path.slice(4))}(${named.join(', ')}) as result`, args);
    return { data: rows[0].result };
  }
  const table = ident(path);
  if (method === 'GET') {
    const filter = where(params, args);
    const order = (get('order') || '').split(',').filter(Boolean).map((o) => {
      const [column, dir = 'asc', nulls] = o.split('.');
      return `t.${ident(column)} ${dir === 'desc' ? 'desc' : 'asc'}${nulls === 'nullslast' ? ' nulls last' : ''}`;
    });
    // Same 1,000-row ceiling as Supabase, so a missing page shows up here too.
    const limit = Math.min(1000, Number(get('limit') ?? 1000));
    const { rows } = await db.query(
      `select ${columns(get('select'))} from ${table} t${filter}${order.length ? ` order by ${order.join(', ')}` : ''} limit ${limit} offset ${Number(get('offset') ?? 0)}`,
      args,
    );
    const total = prefer.includes('count=exact') ? (await db.query(`select count(*)::int as n from ${table} t${filter}`, args)).rows[0].n : '*';
    return { data: rows, range: `0-${rows.length}/${total}` };
  }
  if (method === 'POST') {
    const out = [];
    for (const row of (Array.isArray(body) ? body : [body]).map(json)) {
      const keys = Object.keys(row);
      const conflict = get('on_conflict') ? ' on conflict do nothing' : '';
      out.push(...(await db.query(`insert into ${table} (${keys.map(ident)}) values (${keys.map((_, i) => `$${i + 1}`)})${conflict} returning *`, Object.values(row))).rows);
    }
    return { status: 201, data: out };
  }
  if (method === 'PATCH') {
    const sets = Object.entries(json(body)).map(([k, v]) => {
      args.push(v);
      return `${ident(k)} = $${args.length}`;
    });
    return { data: (await db.query(`update ${table} t set ${sets.join(', ')}${where(params, args)} returning t.*`, args)).rows };
  }
  if (method === 'DELETE') {
    await db.query(`delete from ${table} t${where(params, args)}`, args);
    return { status: 204 };
  }
  throw new Error(`Unsupported method ${method}`);
}

export async function serveDb(db, port) {
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    try {
      const text = Buffer.concat(chunks).toString('utf8');
      const url = new URL(req.url, 'http://localhost');
      const out = await db.transaction(async (tx) => {
        await tx.exec('set local role service_role');
        return handle(tx, req.method, url, String(req.headers.prefer ?? ''), text ? JSON.parse(text) : undefined);
      });
      res.writeHead(out.status ?? 200, { 'Content-Type': 'application/json', ...(out.range ? { 'Content-Range': out.range } : {}) });
      res.end(out.data === undefined ? '' : JSON.stringify(out.data));
    } catch (error) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: error.message, code: error.code }));
    }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = fileURLToPath(new URL('../.data/dev-db', import.meta.url));
  await mkdir(dir, { recursive: true });
  await serveDb(await openDb(dir), 54399);
  console.log('Local database on http://127.0.0.1:54399 (data in .data/dev-db). Ctrl C stops it.');
}
