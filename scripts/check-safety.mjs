// What must hold when things go wrong, over HTTP with two companies: hostile websites, work that
// kills its worker, people who asked not to be contacted, changed plans and guessed staff secrets.
// Touches nothing outside this computer: fake-web.mjs stands in for the internet.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { expectStatus, IMPORT, importBody, list, signup, withApp } from './harness.mjs';

const until = async (what, fn) => {
  for (let i = 0; i < 300; i += 1) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out: ${what}`);
};
const page = (body) => `<title>A handyman in Houston</title><h1>Repairs</h1>${body}<p>${'We fix homes. '.repeat(30)}</p>`;
const sites = {
  'good.example.com': () => page('<a href="tel:+17135550142">Call</a><a href="/contact">Contact</a>'),
  'scripts.example.com': () => page('<script '.repeat(180_000)),
  'comments.example.com': () => page('<!--'.repeat(360_000)),
  'links.example.com': () => page('<a '.repeat(480_000)),
  'huge.example.com': () => page('x'.repeat(3_000_000)),
};
const web = createServer((req, res) => {
  const host = req.headers.host;
  if (req.url === '/robots.txt') return res.writeHead(404).end();
  if (host === 'loop.example.com') return res.writeHead(302, { location: `/${Number(req.url.slice(1)) + 1}` }).end();
  if (host === 'inside.example.com') return res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }).end();
  res.writeHead(200, { 'Content-Type': 'text/html' }).end(sites[host]?.() ?? 'nothing');
});
await new Promise((r) => web.listen(0, '127.0.0.1', r));

const CRON = { authorization: 'Bearer cron-secret-for-checks' };
const SECRET = 'staff-secret-for-checks-0123456789';
const STAFF = { authorization: `Bearer ${SECRET}` };
const day = (offset, from = new Date()) => new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + offset)).toISOString().slice(0, 10);

await withApp(
  'safety',
  { CRON_SECRET: 'cron-secret-for-checks', PLATFORM_ADMIN_SECRET: SECRET, FAKE_WEB_PORT: String(web.address().port), NODE_OPTIONS: `--import=${new URL('./fake-web.mjs', import.meta.url).href}` },
  async ({ db, client, check }) => {
    const [a, b, staff] = [client(), client(), client()];
    expectStatus(await signup(a, 'Alpha', 'alpha@example.com'), 200);
    expectStatus(await signup(b, 'Beta', 'beta@example.com'), 200);
    const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
    const alpha = (await one("select id from tenants where name = 'Alpha'")).id;
    const details = async (id, call = a) => (await call('GET', `/api/app/prospects/details?id=${id}`)).body;
    const find = async (q, call = a) => (await list(call, `?q=${encodeURIComponent(q)}`)).prospects[0];

    await check('hostile websites are read or given up on, and never hold up the app', async () => {
      const names = [...Object.keys(sites), 'loop.example.com', 'inside.example.com'];
      expectStatus(await a('POST', IMPORT, importBody(['name,website', ...names.map((h) => `${h.split('.')[0]} site,http://${h}`)].join('\n'), false)), 200);
      const started = Date.now();
      expectStatus(await a('POST', '/api/app/audits', { unchecked: true }), 200);
      let slowest = 0;
      await until('website checks', async () => {
        const asked = Date.now();
        const { waiting } = (await a('GET', '/api/app/audits')).body;
        slowest = Math.max(slowest, Date.now() - asked);
        return waiting === 0;
      });
      const took = Date.now() - started;
      const seen = {};
      for (const h of names) seen[h.split('.')[0]] = (await details((await find(`${h.split('.')[0]} site`)).id)).audit;
      console.log(`    checks took ${took} ms, slowest answer meanwhile ${slowest} ms`);
      for (const h of ['good', 'scripts', 'comments', 'links']) assert.equal(seen[h].outcome, 'insecure', `${h}: ${seen[h].note}`);
      assert.equal(seen.good.findings.find((f) => f.id === 'call').status, 'good');
      assert.equal(seen.good.pages.length, 2);
      for (const h of ['huge', 'loop', 'inside']) assert.deepEqual([h, seen[h].outcome, seen[h].findings], [h, 'unknown', []]);
      assert.ok(slowest < 3_000, `an answer took ${slowest} ms`);
    });

    const minute = () => staff('GET', '/api/cron/minute', undefined, CRON);
    const daily = () => staff('GET', '/api/cron/daily', undefined, CRON);

    await check('work that keeps killing its worker ends as failed and can be tried again by hand', async () => {
      const p = await find('good site');
      const { runId } = (await one("select start_check_run($1, null, $2, 500, 'Poison') r", [alpha, JSON.stringify([p.id])])).r;
      const stale = "update jobs set status = 'running', attempts = $1, locked_at = now() - interval '6 minutes' where status = 'pending'";
      await db.query(stale, [5]);
      expectStatus(await minute(), 200);
      const job = await one('select status, attempts, last_error from jobs order by id desc limit 1');
      assert.deepEqual([job.status, job.attempts], ['failed', 5]);
      assert.match(job.last_error, /every try/);
      const failed = await one('select status, note, finished_at from audits where run_id = $1', [runId]);
      assert.equal(failed.status, 'failed');
      assert.ok(failed.note && failed.finished_at);
      expectStatus(await b('POST', '/api/app/runs', { retry: runId }), 404);
      assert.equal((await a('POST', '/api/app/runs', { retry: runId })).body.queued, 1);
      await until('second try', async () => (await a('GET', '/api/app/audits')).body.waiting === 0);
      assert.equal((await details(p.id)).audit.outcome, 'insecure');
      // One lost worker is not the end: the same work is picked up again.
      await db.query("select start_check_run($1, null, $2, 500, 'Lost once')", [alpha, JSON.stringify([p.id])]);
      await db.query(stale, [1]);
      expectStatus(await minute(), 200);
      assert.deepEqual(await one('select status, attempts from jobs order by id desc limit 1'), { status: 'done', attempts: 2 });
    });

    await check('searches and sends that kill their worker also end as failed', async () => {
      const run = (await one("insert into runs (tenant_id, kind, label) values ($1, 'search', 'Lost search') returning id", [alpha])).id;
      const p = await find('good site');
      const c = (await one("insert into connections (tenant_id, kind, name, url, secret_enc) values ($1, 'webhook', 'CRM', 'https://crm.example.com/', 'x') returning id", [alpha])).id;
      const d = (await one("insert into deliveries (tenant_id, connection_id, prospect_id, payload) values ($1, $2, $3, '{}') returning id", [alpha, c, p.id])).id;
      await db.query("insert into jobs (tenant_id, kind, target_id, status, attempts, locked_at) values ($1, 'search', $2, 'running', 5, now() - interval '6 minutes'), ($1, 'delivery', $3, 'running', 7, now() - interval '6 minutes')", [alpha, run, d]);
      expectStatus(await minute(), 200);
      assert.equal((await one('select state from runs where id = $1', [run])).state, 'failed');
      assert.equal((await one('select status from deliveries where id = $1', [d])).status, 'failed');
      assert.equal((await one("select count(*)::int n from jobs where status = 'running'")).n, 0);
    });

    await check('asked not to be contacted reaches every record, export and action', async () => {
      const csv = 'name,phone,email,website,address,city\nQuiet Shop,713-555-0144,q@quiet.example.com,,1 Quiet St,Houston\nQuiet Shop Annex,713-555-0144,,,,Dallas\nLoud Shop,713-555-0145,,,,Houston';
      const twin = csv.replace(/\nLoud.*/, '');
      expectStatus(await a('POST', IMPORT, importBody(csv, false)), 200);
      expectStatus(await b('POST', IMPORT, importBody(twin, false)), 200);
      const [quiet, annex, loud, theirs] = [(await list(a, '?q=quiet')).prospects.find((p) => p.name === 'Quiet Shop'), await find('annex'), await find('loud'), (await list(b, '?q=quiet')).prospects.find((p) => p.name === 'Quiet Shop')];
      for (const p of [quiet, annex, loud]) expectStatus(await a('POST', '/api/app/reviews', { prospectId: p.id, decision: 'accept', reason: 'good_fit' }), 200);
      expectStatus(await a('POST', '/api/app/proposals', { prospectId: annex.id }), 200);
      const proposal = (await one('select id from proposals where prospect_id = $1', [annex.id])).id;
      expectStatus(await a('POST', '/api/app/reviews', { prospectId: quiet.id, decision: 'reject', reason: 'no_contact' }), 200);

      // The other record with the same phone is closed too, and the log says so.
      assert.equal((await details(annex.id)).prospect.status, 'rejected');
      assert.equal((await one("select count(*)::int n from audit_log where target = $1 and action = 'prospect.rejected' and actor = 'system'", [annex.id])).n, 1);
      assert.equal((await details(loud.id)).prospect.status, 'qualified');
      // The database itself keeps it closed, whatever code asks.
      await db.query("update prospects set status = 'qualified' where id = $1", [annex.id]);
      assert.equal((await details(annex.id)).prospect.status, 'rejected');
      assert.equal((await details(theirs.id, b)).prospect.status, 'new'); // another company decides for itself

      const rows = (await a('GET', '/api/app/export')).body.split('\r\n');
      assert.ok(rows[0].endsWith(',do_not_contact'));
      const row = (name) => rows.find((r) => r.startsWith(`${name},`));
      for (const name of ['Quiet Shop', 'Quiet Shop Annex']) {
        assert.ok(row(name).endsWith(',yes'), row(name));
        assert.ok(!/5550144|quiet\.example|Quiet St/.test(row(name)), 'no way to reach them');
      }
      assert.match(row('Loud Shop'), /\+17135550145.*,$/);
      assert.match((await b('GET', '/api/app/export')).body, /Quiet Shop,,\+17135550144/);

      expectStatus(await a('POST', '/api/app/audits', { ids: [annex.id] }), 409);
      assert.equal((await a('POST', '/api/app/audits', { ids: [annex.id, loud.id] })).body.queued, 1);
      await until('checks', async () => (await a('GET', '/api/app/audits')).body.waiting === 0);
      const me = (await one("select id from members where email = 'alpha@example.com'")).id;
      expectStatus(await a('POST', '/api/app/prospects/bulk', { ids: [annex.id], assignTo: me }), 409);
      assert.deepEqual((await a('POST', '/api/app/prospects/bulk', { ids: [annex.id, loud.id], assignTo: me })).body, { changed: 1, skipped: 1 });
      expectStatus(await a('POST', '/api/app/prospects/bulk', { ids: [annex.id], addTag: 'internal' }), 200); // own notes about them are fine
      for (const path of ['drafts', 'concepts', 'proposals', 'deliveries']) assert.ok((await a('POST', `/api/app/${path}`, { prospectId: annex.id, connectionId: annex.id })).status >= 400, path);
      const print = (await a('GET', `/app/proposals/${proposal}/print`)).body;
      assert.match(print, /asked not to be contacted/i);
      assert.ok(!print.includes('Reply to this message'));
      // New details that belong to someone on the list close the record as well.
      expectStatus(await a('PUT', '/api/app/prospects', { id: loud.id, name: 'Loud Shop', phone: '713-555-0144', city: 'Houston', country: 'US' }), 200);
      assert.equal((await details(loud.id)).prospect.status, 'rejected');
    });

    const beta = (await one("select id from tenants where name = 'Beta'")).id;
    const setPlan = (plan, status, extra = {}) => staff('PATCH', '/api/platform/companies', { tenantId: alpha, plan, status, by: 'Test Person', reason: 'Testing', ...extra }, STAFF);
    const now = new Date();
    const month = { start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)), end: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)) };
    const days = Math.round((month.end - month.start) / 86_400_000);
    const invoices = async () => (await db.query('select * from invoices where tenant_id = $1 order by period_start', [alpha])).rows;
    // Moves what the routes just wrote back in time, as if it had happened then.
    const backdate = (plan, from, to) => db.query('update subscription_periods set started_on = $2, ended_on = $3 where tenant_id = $1 and plan = $4', [alpha, from, to, plan]);

    await check('a changed and then cancelled plan is billed as it was used', async () => {
      expectStatus(await setPlan('growth', 'active'), 200);
      expectStatus(await setPlan('starter', 'active'), 200);
      expectStatus(await setPlan('starter', 'active'), 200); // the same again changes nothing
      assert.equal((await one('select count(*)::int n from subscription_periods')).n, 2);
      await backdate('growth', day(0, month.start), day(15, month.start));
      await backdate('starter', day(15, month.start), null);
      expectStatus(await setPlan('starter', 'cancelled'), 200);
      assert.equal((await daily()).body.invoices, 1);
      assert.equal((await daily()).body.invoices, 0);
      const [invoice] = await invoices();
      const [growth, starter] = [Math.round((7900 * 15) / days), Math.round((2900 * (days - 15)) / days)];
      assert.deepEqual(invoice.lines.map((l) => l.amount), [growth, starter]);
      assert.equal(Number(invoice.total), growth + starter);
      assert.equal((await one('select plan_status from tenants where id = $1', [alpha])).plan_status, 'cancelled');
      assert.match((await a('GET', '/app/billing')).body, new RegExp(invoice.number));
      expectStatus(await staff('PATCH', '/api/platform/companies', { tenantId: beta, plan: 'pilot', status: 'pilot', by: 'Test Person' }, STAFF), 200);
      assert.ok(!(await b('GET', '/app/billing')).body.includes(invoice.number));
    });

    await check('the app cannot rewrite an invoice or a past plan', async () => {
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
      for (const sql of ['update invoices set total = 1', "update invoices set lines = '[]'", 'delete from invoices', 'update subscription_periods set price = 1', 'delete from subscription_periods']) assert.match(await as(sql), /permission denied/, sql);
    });

    await check('a suspension by staff stays until staff end it', async () => {
      expectStatus(await setPlan('growth', 'active'), 200);
      expectStatus(await setPlan('growth', 'past_due'), 400); // only an unpaid invoice does that
      expectStatus(await setPlan('growth', 'suspended', { reason: '' }), 400);
      expectStatus(await setPlan('growth', 'suspended'), 200);
      const status = async () => (await one('select plan_status from tenants where id = $1', [alpha])).plan_status;
      expectStatus(await daily(), 200);
      assert.equal(await status(), 'suspended');
      const [invoice] = await invoices();
      expectStatus(await staff('PATCH', '/api/platform/invoices', { id: invoice.id, action: 'mark_paid', reference: 'Bank 1', by: 'Test Person' }, STAFF), 200);
      assert.equal(await status(), 'suspended');
      const refused = await a('POST', '/api/app/audits', { unchecked: true });
      expectStatus(refused, 402);
      assert.match(refused.body.error, /paused by MTK/i);
      expectStatus(await a('GET', '/api/app/export'), 200);
      assert.match((await a('GET', '/app/billing')).body, /Paused by MTK/);
      // Work queued before the suspension waits.
      await db.query("insert into jobs (tenant_id, kind, target_id) values ($1, 'audit', $1)", [alpha]);
      expectStatus(await minute(), 200);
      assert.equal((await one("select count(*)::int n from jobs where status = 'pending'")).n, 1);
      expectStatus(await setPlan('growth', 'active'), 200);
      expectStatus(await minute(), 200);
      assert.equal((await one("select count(*)::int n from jobs where status = 'pending'")).n, 0);
      expectStatus(await daily(), 200);
      assert.equal(await status(), 'active');
      expectStatus(await staff('PATCH', '/api/platform/invoices', { id: invoice.id, action: 'void', reference: 'Too late', by: 'Test Person' }, STAFF), 404); // paid stays paid
    });

    await check('staff actions say who and why, and customers see only that MTK did it', async () => {
      const url = '/api/platform/companies';
      expectStatus(await staff('PATCH', url, { tenantId: alpha, plan: 'growth', status: 'active' }, STAFF), 400);
      expectStatus(await staff('POST', url, { tenantId: beta, by: 'Test Person' }, STAFF), 400); // no reason
      expectStatus(await staff('POST', url, { tenantId: beta, by: 'Test Person', reason: 'Owner rang' }, STAFF), 200);
      const log = await one("select detail from audit_log where tenant_id is null and action = 'member.password_link_created'");
      assert.deepEqual([log.detail.by, log.detail.reason, log.detail.company], ['Test Person', 'Owner rang', beta]);
      const seen = (await b('GET', '/app/audit')).body;
      assert.match(seen, /MTK support/);
      assert.ok(!/Test Person|Owner rang/.test(seen));
    });

    await check('guessing the staff or cron secret is stopped, for that network only', async () => {
      for (const [path, right] of [['/api/platform/health', STAFF], ['/api/cron/minute', CRON]]) {
        const guesser = client();
        const seen = [];
        for (let i = 0; i < 14; i += 1) seen.push((await guesser('GET', path, undefined, { authorization: `Bearer wrong-${i}` })).status);
        assert.deepEqual([seen[0], seen[9], seen.at(-1)], [401, 401, 429]);
        expectStatus(await guesser('GET', path, undefined, right), 429); // a lucky guess is not told apart
        expectStatus(await staff('GET', path, undefined, right), 200);
      }
      assert.ok(!JSON.stringify((await db.query('select * from error_log')).rows).includes('wrong-'), 'guesses are not stored');
    });
  },
  ['job audit', 'job search', 'job delivery', 'secret'],
);
web.close();
