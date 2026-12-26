import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';

const DIR = 'supabase/migrations';
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();

describe('upgrading a database that is in use', () => {
  it('0009 keeps every record and looks again at websites one failed lookup had called gone', async () => {
    const db = new PGlite();
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    for (const f of files.filter((f) => f < '0009')) await db.exec(readFileSync(`${DIR}/${f}`, 'utf8'));
    const id = async (sql: string, args: unknown[] = []) => (await db.query<{ id: string }>(`${sql} returning id`, args)).rows[0].id;
    const tenant = await id("insert into tenants (name, slug, country, timezone) values ('A', 'a', 'US', 'UTC')");
    const member = await id("insert into members (tenant_id, email, name, role) values ($1, 'a@example.com', 'A', 'owner')", [tenant]);
    await db.query("insert into sessions (token_hash, tenant_id, member_id, totp_ok, expires_at) values ('x', $1, $2, true, now() + interval '3 days')", [tenant, member]);
    const list = await id("insert into imports (tenant_id, source_kind, source_name, rights_confirmed_by) values ($1, 'own_list', 'Test list', $2)", [tenant, member]);
    for (const outcome of ['dead', 'checked', 'no_website']) {
      const p = await id("insert into prospects (tenant_id, import_id, name, name_key, city_key, website, opportunity, confidence, score_detail) values ($1, $2, $3, $3, '', 'https://a.example.com/', 90, 85, '{}')", [tenant, list, outcome]);
      const a = await id("insert into audits (tenant_id, prospect_id, status, outcome, finished_at) values ($1, $2, 'done', $3, now() - interval '3 days')", [tenant, p, outcome]);
      await db.query('update prospects set audit_id = $1 where id = $2', [a, p]);
    }
    await db.exec(readFileSync(`${DIR}/${files.find((f) => f.startsWith('0009'))}`, 'utf8'));
    const after = (await db.query('select p.name, p.opportunity, a.outcome from prospects p join audits a on a.id = p.audit_id order by p.name')).rows;
    expect(after).toEqual([
      { name: 'checked', opportunity: 90, outcome: 'checked' },
      { name: 'dead', opportunity: null, outcome: 'verifying' },
      { name: 'no_website', opportunity: 90, outcome: 'no_website' },
    ]);
    expect((await db.query("select a.outcome, j.status from jobs j join audits a on a.id = j.target_id where j.kind = 'audit'")).rows).toEqual([{ outcome: 'verifying', status: 'pending' }]);
    expect((await db.query("select device, expires_at > now() as open from sessions")).rows).toEqual([{ device: 'Unknown device', open: true }]);
    await db.close();
  }, 60_000);
});
