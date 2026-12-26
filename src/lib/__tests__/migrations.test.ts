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

  it('0012 takes the score from an empty website field, and from nothing else', async () => {
    const db = new PGlite();
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    for (const f of files.filter((f) => f < '0012')) await db.exec(readFileSync(`${DIR}/${f}`, 'utf8'));
    const id = async (sql: string, args: unknown[] = []) => (await db.query<{ id: string }>(`${sql} returning id`, args)).rows[0].id;
    const tenant = await id("insert into tenants (name, slug, country, timezone) values ('A', 'a', 'US', 'UTC')");
    const member = await id("insert into members (tenant_id, email, name, role) values ($1, 'a@example.com', 'A', 'owner')", [tenant]);
    const list = await id("insert into imports (tenant_id, source_kind, source_name, rights_confirmed_by) values ($1, 'own_list', 'Test list', $2)", [tenant, member]);
    const detail = { version: 2, need: 90, fit: 100, reach: 75, reasons: ['Our records list no website of their own.', 'You have an offer for this trade and country.'], unknowns: ['Whether they have a website we missed'] };
    for (const outcome of ['no_website', 'checked', 'dead']) {
      const p = await id("insert into prospects (tenant_id, import_id, name, name_key, city_key, opportunity, confidence, score_detail, status) values ($1, $2, $3, $3, '', 89, 50, $4, 'qualified')", [tenant, list, outcome, detail]);
      const a = await id("insert into audits (tenant_id, prospect_id, status, outcome, note, finished_at) values ($1, $2, 'done', $3, 'Kept', now())", [tenant, p, outcome]);
      await db.query('update prospects set audit_id = $1 where id = $2', [a, p]);
    }
    await db.exec(readFileSync(`${DIR}/${files.find((f) => f.startsWith('0012'))}`, 'utf8'));
    const after = Object.fromEntries((await db.query<{ name: string }>('select p.name, p.opportunity, p.confidence, p.status, p.score_detail as d, a.outcome, a.note, a.searches from prospects p join audits a on a.id = p.audit_id')).rows.map((r) => [r.name, r]));
    expect(after.no_website).toMatchObject({ opportunity: null, confidence: 0, status: 'qualified', outcome: 'unlisted', note: 'Kept', searches: [], d: { version: 3, need: null, fit: 100, reach: 75, reasons: ['You have an offer for this trade and country.'], unknowns: ['The website: our records list none, and nobody has searched for one'] } });
    for (const same of ['checked', 'dead']) expect(after[same]).toMatchObject({ opportunity: 89, confidence: 50, outcome: same, d: detail });
    await db.close();
  }, 60_000);

  it('0010 keeps companies, plans, invoices and switches as they were', async () => {
    const db = new PGlite();
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    for (const f of files.filter((f) => f < '0010')) await db.exec(readFileSync(`${DIR}/${f}`, 'utf8'));
    await db.exec(`
      insert into tenants (name, slug, country, timezone, plan, plan_status) values ('A', 'a', 'PK', 'UTC', 'growth', 'past_due'), ('B', 'b', 'US', 'UTC', 'starter', 'suspended');
      insert into subscription_periods (tenant_id, plan, currency, price, started_on) select id, 'growth', 'PKR', 1234500, '2026-01-01' from tenants where slug = 'a';
      insert into invoices (tenant_id, number, period_start, period_end, currency, lines, total) select id, 'X-1', '2026-01-01', '2026-02-01', 'PKR', '[]', 1234500 from tenants where slug = 'a';
      update platform_switches set paused = true, reason = 'Kept' where name = 'ai';`);
    const all = async () => JSON.stringify(await Promise.all(['select name, plan, plan_status, active_since from tenants order by name', 'select * from subscription_periods', 'select * from invoices', 'select * from platform_switches order by name'].map(async (q) => (await db.query(q)).rows)));
    const before = await all();
    for (const f of files.filter((f) => f.startsWith('0010'))) await db.exec(readFileSync(`${DIR}/${f}`, 'utf8'));
    expect(await all()).toBe(before);
    expect((await db.query("select limits from tenants where slug = 'a'")).rows).toEqual([{ limits: {} }]);
  }, 30_000);

  it('0011 leaves companies that pay after the month, their invoices and their payments alone', async () => {
    const db = new PGlite();
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    for (const f of files.filter((f) => f < '0011')) await db.exec(readFileSync(`${DIR}/${f}`, 'utf8'));
    await db.exec(`
      insert into tenants (name, slug, country, timezone, plan, plan_status) values ('A', 'a', 'PK', 'UTC', 'growth', 'past_due'), ('B', 'b', 'US', 'UTC', 'starter', 'active'), ('C', 'c', 'US', 'UTC', 'pilot', 'pilot');
      insert into subscription_periods (tenant_id, plan, currency, price, started_on) select id, plan, 'USD', 1234, '2026-01-01' from tenants where slug <> 'c';
      insert into invoices (tenant_id, number, period_start, period_end, currency, lines, total, status, reference, paid_at) select id, 'X-' || slug, '2026-01-01', '2026-02-01', 'USD', '[{"label":"x","amount":1234}]', 1234, case slug when 'a' then 'open' else 'paid' end, 'Bank ' || slug, '2026-02-03' from tenants where slug <> 'c';`);
    const all = async () => JSON.stringify(await Promise.all(['select id, name, plan, plan_status, active_since from tenants order by name', 'select * from subscription_periods order by id', 'select id, tenant_id, number, period_start, period_end, currency, lines, total, status, reference, paid_at, created_at from invoices order by number'].map(async (q) => (await db.query(q)).rows)));
    const before = await all();
    for (const f of files.filter((f) => f >= '0011')) await db.exec(readFileSync(`${DIR}/${f}`, 'utf8'));
    expect(await all()).toBe(before);
    expect((await db.query('select distinct kind, due_on, buys from invoices')).rows).toEqual([{ kind: 'arrears', due_on: null, buys: null }]);
    expect((await db.query('select (select count(*) from subscriptions)::int s, (select count(*) from terms)::int t, (select count(*) from payments)::int p')).rows).toEqual([{ s: 0, t: 0, p: 0 }]);
    // The nightly job has nothing to do for them, and the same month still cannot be billed twice.
    expect((await db.query("select renew_subscription(id, 0) r from tenants where slug = 'b'")).rows).toEqual([{ r: false }]);
    await expect(db.exec("insert into invoices (tenant_id, number, period_start, period_end, currency, lines, total) select tenant_id, 'Y', period_start, period_end, currency, lines, total from invoices")).rejects.toThrow(/invoices_arrears_once|invoices_number_key/);
    await db.close();
  }, 30_000);
});
