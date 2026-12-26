// MTK staff over HTTP: who they are, what each role may do, and what none of them may see.
// Touches nothing outside this computer.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { totp } from '../src/lib/server/totp.ts';
import { STAFF_MATRIX, STAFF_PERMISSIONS, STAFF_ROLES } from '../src/lib/staff.ts';
import { expectStatus, IMPORT, importBody, list, PASSWORD, signup, withApp } from './harness.mjs';

const sha = (v) => createHash('sha256').update(v).digest('hex');
const CRON = { authorization: 'Bearer cron-secret-for-checks' };
const mails = [];
const post = createServer(async (req, res) => {
  let body = '';
  for await (const d of req) body += d;
  mails.push(JSON.parse(body));
  res.end('{}');
});
await new Promise((r) => post.listen(0, '127.0.0.1', r));
const until = async (what, fn) => {
  for (let i = 0; i < 100; i += 1) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out: ${what}`);
};
const REASON = 'Agreed on the phone';

await withApp(
  'staff',
  { CRON_SECRET: 'cron-secret-for-checks', EMAIL_PROVIDER: 'mailpit', EMAIL_URL: `http://127.0.0.1:${post.address().port}`, EMAIL_FROM: 'MTK Prospect AI <no-reply@example.test>' },
  async ({ db, client, check }) => {
    const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
    const [a, b] = [client(), client()];
    expectStatus(await signup(a, 'Alpha', 'alpha@example.com'), 200);
    expectStatus(await signup(b, 'Beta', 'beta@example.com'), 200);
    const id = async (name) => (await one('select id from tenants where name = $1', [name])).id;
    const [alpha, beta] = [await id('Alpha'), await id('Beta')];
    expectStatus(await a('POST', IMPORT, importBody('name,phone,website,email,city\nHush Plumbing,713-555-0142,http://hush.example.com,hush@gmail.com,Hushville', false)), 200);

    const login = async (email, call = client(), password = PASSWORD) => ({ call, res: await call('POST', '/api/staff/login', { email, password }) });
    /** Opens a one-time link, sets a password, signs in and sets up the second step. */
    const settle = async (link, email) => {
      expectStatus(await client()('POST', '/api/staff/join', { token: link.split('/').pop(), password: PASSWORD }), 200);
      const { call, res } = await login(email);
      assert.equal(res.body.next, 'setup');
      const { secret } = (await call('POST', '/api/staff/setup', { action: 'start' })).body;
      const on = await call('POST', '/api/staff/setup', { action: 'enable', secret, code: totp(secret, Date.now() - 30_000) });
      expectStatus(on, 200);
      return { call, secret, codes: on.body.codes, email };
    };
    let owner;
    const add = async (role, name) => {
      const email = `${name}@staff.example.com`;
      const res = await owner.call('POST', '/api/platform/team', { email, name: `Staff ${name}`, role, reason: 'New colleague' });
      expectStatus(res, 200);
      return { ...(await settle(res.body.link, email)), id: res.body.id };
    };

    await check('the first owner comes from the server only, and once', async () => {
      const make = (email, token) => db.query('select staff_from_server($1, $2, $3, now() + interval \'1 hour\') r', [email, 'First Owner', sha(token)]).then((r) => r.rows[0].r);
      const token = randomBytes(32).toString('base64url');
      assert.equal(await make('owner@staff.example.com', token), 'made');
      owner = await settle(`/staff/join/${token}`, 'owner@staff.example.com');
      assert.equal(await make('intruder@staff.example.com', 'x'), 'refused');
      expectStatus(await owner.call('GET', '/api/platform/overview'), 200);
      assert.equal((await one('select count(*)::int n from staff')).n, 1);
    });
    const [admin, support] = [await add('admin', 'ada'), await add('support', 'sam')];
    const everyone = { owner, admin, support };

    await check('without the second step nothing opens, however it is asked', async () => {
      const { call, res } = await login('ada@staff.example.com');
      expectStatus(res, 200);
      assert.equal(res.body.next, 'code');
      expectStatus(await call('GET', '/api/platform/overview'), 401);
      // Someone with the password cannot replace the authenticator, or skip to a confirmed state.
      expectStatus(await call('POST', '/api/staff/setup', { action: 'enable', secret: 'A'.repeat(32), code: totp('A'.repeat(32)) }), 409);
      expectStatus(await call('POST', '/api/staff/confirm', { code: totp(admin.secret) }), 401);
      expectStatus(await call('POST', '/api/staff/account', { action: 'codes', password: PASSWORD, code: '000000' }), 401);
      const page = await call('GET', '/staff');
      assert.equal(page.status, 307);
      assert.match(page.location, /\/staff\/login/);
      expectStatus(await call('POST', '/api/staff/code', { code: '000000' }), 401);
      const code = totp(admin.secret);
      expectStatus(await call('POST', '/api/staff/code', { code }), 200);
      expectStatus(await call('GET', '/api/platform/overview'), 200);
      const again = await login('ada@staff.example.com');
      expectStatus(await again.call('POST', '/api/staff/code', { code }), 401); // a code works once
      expectStatus(await again.call('POST', '/api/staff/code', { code: admin.codes[0] }), 200);
      const third = await login('ada@staff.example.com');
      expectStatus(await third.call('POST', '/api/staff/code', { code: admin.codes[0] }), 401);
      // A new person who has not set it up yet can reach nothing but the setup.
      const res2 = await owner.call('POST', '/api/platform/team', { email: 'new@staff.example.com', name: 'Staff New', role: 'admin', reason: 'New colleague' });
      expectStatus(await client()('POST', '/api/staff/join', { token: res2.body.link.split('/').pop(), password: PASSWORD }), 200);
      const fresh = await login('new@staff.example.com');
      assert.equal(fresh.res.body.next, 'setup');
      expectStatus(await fresh.call('GET', '/api/platform/companies'), 401);
    });

    await check('customers, forged cookies and the old shared secret are nobody here', async () => {
      const paths = ['overview', 'companies', `company?id=${alpha}`, 'invoices', 'jobs', 'usage', 'team', 'log'];
      for (const p of paths) {
        expectStatus(await a('GET', `/api/platform/${p}`), 401);
        expectStatus(await client()('GET', `/api/platform/${p}`, undefined, { authorization: 'Bearer staff-secret-for-checks-0123456789' }), 401);
        expectStatus(await client()('GET', `/api/platform/${p}`, undefined, CRON), 401);
      }
      // A customer's session in the staff cookie, and the other way round.
      const token = randomBytes(32).toString('base64url');
      await db.query("insert into sessions (token_hash, tenant_id, member_id, totp_ok, expires_at) select $1, tenant_id, id, true, now() + interval '1 day' from members where email = 'alpha@example.com'", [sha(token)]);
      expectStatus(await client()('GET', '/api/app/prospects', undefined, { cookie: `pr_session=${token}` }), 200);
      expectStatus(await client()('GET', '/api/platform/overview', undefined, { cookie: `pr_staff=${token}` }), 401);
      const staffToken = randomBytes(32).toString('base64url');
      await db.query("insert into staff_sessions (token_hash, staff_id, totp_ok, expires_at) select $1, id, true, now() + interval '1 hour' from staff where role = 'owner'", [sha(staffToken)]);
      expectStatus(await client()('GET', '/api/platform/overview', undefined, { cookie: `pr_staff=${staffToken}` }), 200);
      expectStatus(await client()('GET', '/api/app/prospects', undefined, { cookie: `pr_session=${staffToken}` }), 401);
      // Staff rights open no customer route, and the staff address no customer login.
      for (const p of ['/api/app/prospects', '/api/app/export', '/api/app/team', '/api/app/drafts']) expectStatus(await owner.call('GET', p), p.endsWith('drafts') ? 405 : 401);
      expectStatus(await client()('POST', '/api/auth/login', { email: 'owner@staff.example.com', password: PASSWORD }), 401);
      assert.equal((await login('alpha@example.com')).res.status, 401);
      expectStatus(await owner.call('PATCH', '/api/platform/switches', { name: 'ai', paused: true, reason: REASON }, { origin: 'https://evil.example.com' }), 403);
    });

    const actions = {
      'plans.manage': (c, more) => c('POST', '/api/platform/subscription', { id: alpha, action: 'start', was: 'pilot', plan: 'starter', cycle: 'month', currency: 'USD', price: 2900, reason: REASON, ...more }),
      'companies.suspend': (c) => c('PATCH', '/api/platform/companies', { id: beta, plan: 'pilot', status: 'suspended', was: { plan: 'pilot', status: 'pilot' }, reason: REASON }),
      'limits.manage': (c) => c('PATCH', '/api/platform/company', { id: beta, limits: { audits: 700, drafts: null, seats: null }, reason: REASON }),
      'features.manage': (c) => c('PATCH', '/api/platform/company', { id: beta, feature: 'ai', enabled: true, reason: REASON }),
      'owners.recover': (c) => c('POST', '/api/platform/company', { id: beta, clearTwoStep: false, reason: REASON }),
      'payments.confirm': (c) => c('PATCH', '/api/platform/invoices', { id: randomUuid, action: 'mark_paid', reference: 'Bank 1', reason: REASON }),
      'refunds.manage': (c) => c('POST', '/api/platform/refunds', { id: beta, credit: 100, currency: 'USD', reason: REASON }),
      'jobs.retry': (c) => c('POST', '/api/platform/jobs', { id: 999999, reason: REASON }),
      'switches.manage': (c) => c('PATCH', '/api/platform/switches', { name: 'ai', paused: false, reason: REASON }),
      'staff.manage': (c) => c('PATCH', '/api/platform/team', { id: support.id, role: 'admin', was: 'support', reason: REASON }),
    };
    const randomUuid = '00000000-0000-4000-8000-000000000000';
    await check('each role can do what its list says and nothing else, in the app and in the database', async () => {
      for (const role of STAFF_ROLES) for (const p of STAFF_PERMISSIONS) assert.equal((await one('select staff_can($1, $2) ok', [role, p])).ok, STAFF_MATRIX[role].includes(p), `${role} ${p}`);
      for (const [role, who] of Object.entries(everyone))
        for (const [permission, act] of Object.entries(actions)) {
          if (STAFF_MATRIX[role].includes(permission)) continue;
          expectStatus(await act(who.call), 403);
          // Straight to the database function, as if the app forgot to ask.
          const session = (await one('select id from staff_sessions where staff_id = (select id from staff where email = $1) and totp_ok order by created_at desc limit 1', [who.email])).id;
          await assert.rejects(db.query("select staff_act($1, $2, 'test', null, null, null, 'A reason', null)", [session, permission]), /STAFF:denied/);
        }
      assert.deepEqual([(await one('select role from staff where id = $1', [support.id])).role, (await one('select plan from tenants where id = $1', [alpha])).plan], ['support', 'pilot']);
      const denied = (await db.query("select name, detail from staff_log where action = 'access.denied'")).rows;
      assert.ok(denied.some((r) => r.name === 'Staff sam' && r.detail.permission === 'staff.manage'));
      // Every staff route names a permission.
      const dir = new URL('../src/app/api/platform/', import.meta.url);
      for (const d of readdirSync(dir)) {
        const source = readFileSync(new URL(`${d}/route.ts`, dir), 'utf8');
        const handlers = source.match(/export (async )?(function|const) (GET|POST|PUT|PATCH|DELETE)\b/g) ?? [];
        assert.ok(handlers.length && (source.match(/\bwithStaff\(/g) ?? []).length === handlers.length, `${d} has a route without withStaff`);
      }
    });

    await check('sensitive actions need a recent code and a reason, and are logged with the person', async () => {
      await db.query("update staff_sessions set confirmed_at = now() - interval '11 minutes'");
      const old = await actions['plans.manage'](owner.call);
      expectStatus(old, 403);
      assert.equal(old.body.confirm, true);
      const session = (await one("select ss.id from staff_sessions ss join staff s on s.id = ss.staff_id where s.role = 'owner' limit 1")).id;
      await assert.rejects(db.query("select staff_act($1, 'plans.manage', 'test', null, null, null, 'A reason', null)", [session]), /STAFF:confirm/);
      expectStatus(await owner.call('POST', '/api/staff/confirm', { code: '000000' }), 400); // the session itself is still good
      expectStatus(await owner.call('POST', '/api/staff/confirm', { code: totp(owner.secret, Date.now() + 30_000) }), 200);
      expectStatus(await actions['plans.manage'](owner.call, { reason: '' }), 400);
      await assert.rejects(db.query("select staff_act($1, 'plans.manage', 'test', null, null, null, ' ', null)", [session]).then(async () => { throw new Error('went through'); }), /STAFF:(reason|confirm)/);
      expectStatus(await actions['plans.manage'](owner.call), 200);
      const row = await one("select * from staff_log where action = 'subscription.started'");
      assert.deepEqual([row.name, row.role, row.company, row.reason, row.detail.plan], ['First Owner', 'owner', alpha, REASON, 'starter']);
      const seen = (await a('GET', '/app/audit')).body;
      assert.match(seen, /MTK support/);
      assert.ok(!/First Owner|Agreed on the phone/.test(seen));
      await db.query('update staff_sessions set confirmed_at = now()');
    });

    await check('nobody can edit or empty the staff log, or make staff, plans or payments around it', async () => {
      const as = async (sql) => {
        await db.exec('set role service_role');
        try {
          await db.query(sql);
          return 'done';
        } catch (error) {
          return error.message;
        } finally {
          await db.exec('reset role');
        }
      };
      for (const sql of ["update staff_log set name = 'x'", 'delete from staff_log', 'truncate staff_log', "insert into staff_log (action) values ('x')", "insert into staff (email, name, role) values ('x@example.com', 'xx', 'owner')", "update staff set role = 'owner'", 'update staff set active = true', 'delete from staff', 'update platform_switches set paused = true',
        "update tenants set limits = '{}'", "update tenants set plan = 'agency'", "insert into company_features (tenant_id, name, enabled) select id, 'ai', true from tenants", "update invoices set status = 'paid'", `select set_plan('${beta}', 'agency', 'active', 'USD', 1)`])
        assert.match(await as(sql), /permission denied/, sql);
      assert.equal(await as('select count(*) from staff_log'), 'done');
    });

    await check('staff see totals and never a prospect, whatever they open', async () => {
      const secret = /hush|713-?555|7135550142/i;
      await db.query("insert into error_log (tenant_id, source, message) values ($1, 'api /x', 'Database 400: Failing row contains (Hush Plumbing)')", [alpha]);
      const p = (await list(a, '?q=hush')).prospects[0];
      await db.query("insert into audits (id, tenant_id, prospect_id, status, note) values ('00000000-0000-4000-8000-0000000000aa', $1, $2, 'failed', 'hush.example.com')", [alpha, p.id]);
      await db.query("insert into jobs (tenant_id, kind, target_id, status, attempts, last_error) values ($1, 'audit', '00000000-0000-4000-8000-0000000000aa', 'failed', 5, 'hush.example.com broke')", [alpha]);
      for (const [name, who] of Object.entries(everyone)) {
        for (const path of ['overview', 'companies', `company?id=${alpha}`, 'invoices', 'jobs', 'usage', 'team', 'log'].map((x) => `/api/platform/${x}`).concat(['/staff', '/staff/companies', `/staff/companies/${alpha}`, '/staff/invoices', '/staff/work', '/staff/controls', '/staff/usage', '/staff/log', '/staff/account'])) {
          const res = await who.call('GET', path);
          assert.ok([200, 403, 307].includes(res.status), `${name} ${path} ${res.status}`);
          assert.ok(!secret.test(JSON.stringify(res.body)), `${name} sees a prospect at ${path}`);
          if (path.startsWith('/api')) assert.ok(!/password_hash|totp_secret|token_hash|link_hash|scrypt\$/.test(JSON.stringify(res.body)), `${path} shows a secret`);
        }
      }
      const { companies } = (await support.call('GET', '/api/platform/companies')).body;
      assert.equal(companies.find((c) => c.id === alpha).prospects, 1);
      await db.query("delete from error_log where source = 'api /x'");
      // Someone allowed to can start failed work again, once, without reading it.
      const job = (await support.call('GET', '/api/platform/jobs')).body.jobs[0];
      expectStatus(await support.call('POST', '/api/platform/jobs', { id: job.id, reason: 'The server was down' }), 200);
      expectStatus(await support.call('POST', '/api/platform/jobs', { id: job.id, reason: 'The server was down' }), 409);
      assert.equal((await one('select status from audits where id = $1', ['00000000-0000-4000-8000-0000000000aa'])).status, 'queued');
      await db.query('delete from jobs'); // so nothing here is looked up on the internet
    });

    await check('of two people acting at once, one wins and the other is told', async () => {
      const plan = (who, to) => actions['plans.manage'](who.call, { id: beta, plan: to });
      const both = await Promise.all([plan(owner, 'growth'), plan(admin, 'agency')]);
      assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
      const invoice = (await one("insert into invoices (tenant_id, number, period_start, period_end, currency, lines, total) values ($1, 'MP-TEST-1', '2026-10-01', '2026-11-01', 'USD', '[]', 7900) returning id", [beta])).id;
      const pay = (who) => who.call('PATCH', '/api/platform/invoices', { id: invoice, action: 'mark_paid', reference: 'Bank 77', reason: 'Seen on the statement' });
      expectStatus(await admin.call('PATCH', '/api/platform/invoices', { id: invoice, action: 'mark_paid', reason: 'No reference given' }), 400);
      assert.deepEqual((await Promise.all([pay(owner), pay(admin), pay(owner)])).map((r) => r.status).sort(), [200, 404, 404]);
      assert.equal((await one("select count(*)::int n from staff_log where action = 'payment.confirmed'")).n, 1);
      const first = (await one("select id from invoices where tenant_id = $1 and kind = 'first'", [beta])).id;
      expectStatus(await admin.call('PATCH', '/api/platform/invoices', { id: first, action: 'mark_paid', reference: 'Bank 78', reason: 'Seen on the statement' }), 200);
      // Two owners who switch each other off at the same moment cannot leave nobody.
      expectStatus(await owner.call('PATCH', '/api/platform/team', { id: admin.id, role: 'owner', was: 'admin', reason: 'Second owner' }), 200);
      const ownerId = (await one("select id from staff where email = 'owner@staff.example.com'")).id;
      const off = (who, target) => who.call('PATCH', '/api/platform/team', { id: target, active: false, was: 'owner', reason: 'Testing' });
      const two = await Promise.all([off(owner, admin.id), off(admin, ownerId)]);
      assert.equal(two.filter((r) => r.status === 200).length, 1, JSON.stringify(two.map((r) => r.body)));
      assert.equal((await one("select count(*)::int n from staff where role = 'owner' and active")).n, 1);
      // Whoever won puts the other one back, so the checks below know who is who.
      if (two[0].status === 200) expectStatus(await owner.call('PATCH', '/api/platform/team', { id: admin.id, active: true, role: 'admin', was: 'owner', reason: 'Back' }), 200);
      else {
        expectStatus(await admin.call('PATCH', '/api/platform/team', { id: ownerId, active: true, was: 'owner', reason: 'Back' }), 200);
        const again = await login(owner.email, owner.call);
        expectStatus(await again.call('POST', '/api/staff/code', { code: owner.codes[1] }), 200);
        expectStatus(await owner.call('PATCH', '/api/platform/team', { id: admin.id, role: 'admin', was: 'owner', reason: 'Back' }), 200);
      }
      expectStatus(await off(owner, ownerId), 409); // the last owner stays
    });

    await check('limits, features and pauses reach the customer', async () => {
      const usage = async () => (await b('GET', '/api/app/audits')).body.limit;
      expectStatus(await owner.call('PATCH', '/api/platform/company', { id: beta, limits: { audits: 7, drafts: null, seats: 1 }, reason: REASON }), 200);
      assert.equal(await usage(), 7);
      const full = await b('POST', '/api/app/team', { email: 'more@example.com', role: 'member' });
      assert.notEqual(full.status, 200);
      expectStatus(await owner.call('PATCH', '/api/platform/company', { id: beta, limits: { audits: -1, drafts: null, seats: null }, reason: REASON }), 400);
      expectStatus(await owner.call('PATCH', '/api/platform/company', { id: beta, limits: { audits: null, drafts: null, seats: null }, reason: REASON }), 200);
      assert.ok((await usage()) > 7);
      expectStatus(await owner.call('PATCH', '/api/platform/company', { id: beta, feature: 'search', enabled: false, reason: REASON }), 200);
      const search = { country: 'US', city: 'houston', trade: 'handyman' };
      const [offB, onA] = [await b('POST', '/api/app/discover', search), await a('POST', '/api/app/discover', {})];
      expectStatus(offB, 503);
      assert.match(offB.body.error, /not part of your plan/i);
      assert.notEqual(onA.status, 503);
      expectStatus(await owner.call('PATCH', '/api/platform/company', { id: beta, feature: 'search', enabled: true, reason: REASON }), 200);
      const status = (await one('select plan, plan_status from tenants where id = $1', [beta]));
      const set = (to, was) => owner.call('PATCH', '/api/platform/companies', { id: beta, plan: status.plan, status: to, was: { plan: status.plan, status: was }, reason: REASON });
      expectStatus(await set('suspended', status.plan_status), 200);
      expectStatus(await b('POST', '/api/app/audits', { unchecked: true }), 402);
      expectStatus(await set('active', 'suspended'), 200);
    });

    await check('switched off, signed out, idle or too old: the session is over at once', async () => {
      const second = await login('sam@staff.example.com');
      expectStatus(await second.call('POST', '/api/staff/code', { code: support.codes[0] }), 200);
      const sessions = (await support.call('GET', '/api/staff/account')).body.sessions;
      assert.ok(sessions.length >= 2 && sessions.filter((s) => s.current).length === 1);
      expectStatus(await support.call('DELETE', '/api/staff/account', { others: true }), 200);
      expectStatus(await second.call('GET', '/api/platform/overview'), 401);
      const set = (sql) => db.query(`update staff_sessions set ${sql} where staff_id = $1`, [support.id]);
      const life = await one('select extract(epoch from expires_at - created_at)::int n from staff_sessions where staff_id = $1', [support.id]);
      assert.ok(life.n <= 8 * 3600 + 5, `${life.n} seconds`);
      await set("last_seen_at = now() - interval '31 minutes'");
      expectStatus(await support.call('GET', '/api/platform/overview'), 401);
      await set("last_seen_at = now(), expires_at = now() - interval '1 second'");
      expectStatus(await support.call('GET', '/api/platform/overview'), 401);
      await set("expires_at = now() + interval '1 hour'");
      expectStatus(await support.call('GET', '/api/platform/overview'), 200);
      expectStatus(await owner.call('PATCH', '/api/platform/team', { id: support.id, active: false, was: 'support', reason: 'Left the company' }), 200);
      expectStatus(await support.call('GET', '/api/platform/overview'), 401);
      expectStatus((await login('sam@staff.example.com')).res, 401);
      expectStatus(await owner.call('PATCH', '/api/platform/team', { id: support.id, active: true, was: 'support', reason: 'Came back' }), 200);
      assert.equal((await login('sam@staff.example.com')).res.body.next, 'code');
    });

    await check('a forgotten password: same answer for all, one use, the second step stays', async () => {
      const ask = (email) => client()('POST', '/api/staff/forgot', { email });
      const said = await Promise.all(['sam@staff.example.com', 'nobody@staff.example.com', 'alpha@example.com'].map(ask));
      assert.equal(new Set(said.map((r) => `${r.status}${JSON.stringify(r.body)}`)).size, 1);
      const mail = await until('mail', () => mails.find((m) => m.To[0].Email === 'sam@staff.example.com' && /password/i.test(m.Subject)));
      const token = /staff\/join\/([\w-]+)/.exec(mail.Text)[1];
      assert.ok(!JSON.stringify((await db.query('select * from staff')).rows).includes(token));
      const use = () => client()('POST', '/api/staff/join', { token, password: 'a brand new password' });
      assert.deepEqual((await Promise.all([use(), use()])).map((r) => r.status).sort(), [200, 410]);
      expectStatus((await login('sam@staff.example.com')).res, 401);
      const { res } = await login('sam@staff.example.com', client(), 'a brand new password');
      assert.equal(res.body.next, 'code', 'a new password does not switch the second step off');
      assert.ok(!mails.some((m) => ['nobody@staff.example.com', 'alpha@example.com'].includes(m.To[0].Email) && /staff\/join/.test(m.Text)));
      expectStatus(await client()('POST', '/api/auth/invite', { token, password: PASSWORD }), 410);
    });

    await check('guessing staff passwords, codes and the cron secret is stopped and logged', async () => {
      const guesser = client();
      const seen = [];
      for (let i = 0; i < 8; i += 1) seen.push((await login('owner@staff.example.com', guesser, `wrong password ${i}`)).res.status);
      assert.deepEqual([seen[0], seen.at(-1)], [401, 429]);
      assert.equal((await login('owner@staff.example.com', guesser)).res.status, 429);
      const { call } = await login('ada@staff.example.com');
      const codes = [];
      for (let i = 0; i < 8; i += 1) codes.push((await call('POST', '/api/staff/code', { code: `00000${i}` })).status);
      assert.equal(codes.at(-1), 429);
      const events = (await owner.call('GET', '/api/platform/log?kind=security')).body.rows;
      assert.ok(events.some((e) => e.action === 'signin.failed') && events.some((e) => e.action === 'signin.blocked'));
      assert.ok(!JSON.stringify(events).includes('wrong password'));
      const cron = client();
      const tries = [];
      for (let i = 0; i < 14; i += 1) tries.push((await cron('GET', '/api/cron/minute', undefined, { authorization: `Bearer wrong-${i}` })).status);
      assert.deepEqual([tries[0], tries.at(-1)], [401, 429]);
      expectStatus(await client()('GET', '/api/cron/minute', undefined, CRON), 200);
      await db.query('alter table rate_limits rename to rate_limits_away');
      const closed = await login('owner@staff.example.com');
      await db.query('alter table rate_limits_away rename to rate_limits');
      expectStatus(closed.res, 503);
    });
    await check('the shared secret is gone from the code', async () => {
      const files = readdirSync(new URL('../src/', import.meta.url), { recursive: true }).filter((f) => /\.tsx?$/.test(f));
      for (const f of files) assert.ok(!readFileSync(new URL(`../src/${f.replaceAll('\\', '/')}`, import.meta.url), 'utf8').includes('PLATFORM_ADMIN'), f);
    });
  },
  ['secret', 'limits'],
);
post.close();
