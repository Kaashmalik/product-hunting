// Website evidence, limits during an outage, and signed-in devices, over HTTP with two companies.
// Touches nothing outside this computer: fake-web.mjs stands in for the internet and its name service.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { totp } from '../src/lib/server/totp.ts';
import { expectStatus, IMPORT, importBody, list, PASSWORD, signup, withApp } from './harness.mjs';

const until = async (what, fn) => {
  for (let i = 0; i < 300; i += 1) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out: ${what}`);
};
/** What the name service says about a host; anything else resolves. */
const names = { 'gone.example.com': 'ENOTFOUND', 'www.gone.example.com': 'ENOTFOUND', 'back.example.com': 'ENOTFOUND', 'www.back.example.com': 'ENOTFOUND', 'bare.example.com': 'ENOTFOUND', 'broken.example.com': 'ESERVFAIL', 'lost.example.com': 'ENOTFOUND' };
const web = createServer((req, res) => {
  const host = req.headers.host;
  if (req.url === '/__dns') return res.writeHead(200, names[host] ? { 'x-dns': names[host] } : {}).end();
  if (req.url === '/robots.txt') return res.writeHead(404).end();
  if (host === 'moved.example.com') return res.writeHead(302, { location: 'http://lost.example.com/' }).end();
  res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<title>A handyman in Houston</title><h1>Repairs</h1><p>${'We fix homes. '.repeat(30)}</p>`);
});
await new Promise((r) => web.listen(0, '127.0.0.1', r));
const CRON = { authorization: 'Bearer cron-secret-for-checks' };

await withApp(
  'access',
  { CRON_SECRET: 'cron-secret-for-checks', MAIL_TEST_URL: '', FAKE_WEB_PORT: String(web.address().port), NODE_OPTIONS: `--import=${new URL('./fake-web.mjs', import.meta.url).href}` },
  async ({ db, client, check }) => {
    const [a, b, cron] = [client(), client(), client()];
    expectStatus(await signup(a, 'Alpha', 'alpha@example.com'), 200);
    expectStatus(await signup(b, 'Beta', 'beta@example.com'), 200);
    const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
    const find = async (q) => (await list(a, `?q=${encodeURIComponent(q)}`)).prospects[0];
    const details = async (q) => (await a('GET', `/api/app/prospects/details?id=${(await find(q)).id}`)).body;
    const minute = async () => expectStatus(await cron('GET', '/api/cron/minute', undefined, CRON), 200);
    const login = (email, call = client(), headers = {}) => call('POST', '/api/auth/login', { email, password: PASSWORD }, headers).then((r) => (expectStatus(r, 200), call));

    await check('a failed lookup is never a sales opportunity', async () => {
      const rows = ['name,website,email,city', 'Gone Co,http://gone.example.com,,Reno', 'Back Co,http://back.example.com,,Reno', 'Bare Co,http://bare.example.com,,Reno', 'Broken Co,http://broken.example.com,,Reno', 'Moved Co,http://moved.example.com,,Reno', 'Hint Co,,info@hintco.example.com,Reno', 'Odd Co,odd dot com,,Reno', 'Twin Co,http://twin.example.com,,Reno', 'Twin Co,,,Austin', 'Plain Co,,,Reno'];
      expectStatus(await a('POST', IMPORT, importBody(rows.join('\n'), false)), 200);
      expectStatus(await a('POST', '/api/app/audits', { unchecked: true }), 200);
      await until('checks', async () => (await a('GET', '/api/app/audits')).body.waiting === 0);
      const seen = {};
      for (const r of (await db.query('select p.name, p.city, p.opportunity, u.outcome, u.note, u.looks from prospects p join audits u on u.id = p.audit_id')).rows) seen[`${r.name}${r.city === 'Austin' ? ' 2' : ''}`] = r;
      assert.deepEqual(Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.outcome])), {
        'Gone Co': 'verifying', 'Back Co': 'verifying', 'Bare Co': 'insecure', 'Broken Co': 'provider_unavailable', 'Moved Co': 'lookup_failed',
        'Hint Co': 'unknown', 'Odd Co': 'unknown', 'Twin Co': 'insecure', 'Twin Co 2': 'unknown', 'Plain Co': 'unlisted',
      });
      for (const n of ['Gone Co', 'Back Co', 'Broken Co', 'Moved Co', 'Hint Co', 'Odd Co', 'Twin Co 2', 'Plain Co']) assert.equal(seen[n].opportunity, null, n);
      assert.equal(seen['Gone Co'].looks.length, 2);
      assert.match(seen['Odd Co'].note, /odd dot com/);
    });
    await check('no website counts only after a person searched and wrote it down', async () => {
      const [plain, hint, bare] = [await find('Plain Co'), await find('Hint Co'), await find('Bare Co')];
      const write = (p, over = {}, call = a) => call('POST', '/api/app/prospects/search', { prospectId: p.id, places: ['web', 'directory'], result: 'none', ...over });
      const now = async (n) => { const { audit, prospect } = await details(n); return [audit.outcome, prospect.opportunity === null, prospect.confidence]; };
      const used = (await a('GET', '/api/app/audits')).body.used;
      // Not from one place, not without saying where, not for another company, not where a website was seen.
      for (const over of [{ places: ['web'] }, { places: ['directory', 'social'] }, { places: [] }, { places: ['maps'] }, { result: 'yes' }]) expectStatus(await write(plain, over), 400);
      expectStatus(await write(plain, {}, b), 404);
      expectStatus(await write(plain, {}, client()), 401);
      expectStatus(await write(bare), 409);
      assert.deepEqual(await now('Plain Co'), ['unlisted', true, 0]);
      expectStatus(await write(plain, { result: 'unsure', places: ['web'], note: 'Two with this name' }), 200);
      assert.deepEqual(await now('Plain Co'), ['unknown', true, 0]);
      expectStatus(await write(plain), 200);
      assert.deepEqual(await now('Plain Co'), ['no_website', false, 60]);
      const kept = (await details('Plain Co')).audit.searches;
      assert.deepEqual(kept.map((x) => [x.result, x.places.length, x.note]), [['unsure', 1, 'Two with this name'], ['none', 2, null]]);
      assert.ok(kept.every((x) => x.by && !Number.isNaN(Date.parse(x.at))));
      assert.equal((await one("select count(*)::int n from audit_log where action = 'website.searched'")).n, 2);
      assert.equal((await a('GET', '/api/app/audits')).body.used, used, 'writing a search down uses nothing of the plan');
      // Their own email domain hints at a website: a search that missed it changes nothing, their word does.
      expectStatus(await write(hint), 200);
      assert.deepEqual(await now('Hint Co'), ['unknown', true, 0]);
      expectStatus(await write(hint, { places: ['told'] }), 200);
      assert.deepEqual(await now('Hint Co'), ['no_website', false, 80]);
      // Two people at once: one is told to look again.
      assert.deepEqual((await Promise.all([write(plain), write(plain, { places: ['told'] })])).map((r) => r.status).sort(), [200, 409]);
      assert.equal((await details('Plain Co')).audit.searches.length, 3);
    });
    await check('a search is kept by a new check, ages, and ends when something contradicts it', async () => {
      const plain = await find('Plain Co');
      const again = async () => { expectStatus(await a('POST', '/api/app/audits', { ids: [plain.id] }), 200); await until('check', async () => (await a('GET', '/api/app/audits')).body.waiting === 0); return details('Plain Co'); };
      const age = (days) => db.query("update audits set searches = jsonb_set(searches, '{-1,at}', to_jsonb(now() - make_interval(days => $2))) where id = (select audit_id from prospects where id = $1)", [plain.id, days]);
      const first = await details('Plain Co');
      const second = await again();
      assert.notEqual(second.audit.id, first.audit.id);
      assert.deepEqual([second.audit.outcome, second.audit.searches], ['no_website', first.audit.searches]);
      // The database itself refuses the claim without a search.
      await assert.rejects(db.query("update audits set searches = '[]' where id = $1", [second.audit.id]), /audits_no_website_searched/);
      await assert.rejects(db.query("insert into audits (tenant_id, prospect_id, status, outcome) select tenant_id, id, 'done', 'no_website' from prospects where id = $1", [plain.id]), /audits_no_website_searched/);
      await age(91);
      const old = await again();
      assert.deepEqual([old.audit.outcome, old.prospect.opportunity], ['unlisted', null]);
      expectStatus(await a('POST', '/api/app/prospects/search', { prospectId: plain.id, places: ['web', 'social'], result: 'none' }), 200);
      assert.ok((await details('Plain Co')).prospect.opportunity !== null);
      const edit = (email) => a('PUT', '/api/app/prospects', { id: plain.id, name: 'Plain Co', website: '', phone: '', email, industry: '', address: '', city: 'Reno', region: '', country: 'US' });
      assert.equal((await edit('plainco@gmail.com')).body.checkAgain, false);
      assert.ok((await details('Plain Co')).prospect.opportunity !== null);
      assert.equal((await edit('info@plainco.example.com')).body.checkAgain, true);
      assert.equal((await details('Plain Co')).prospect.opportunity, null);
      expectStatus(await a('POST', '/api/app/prospects/search', { prospectId: plain.id, places: ['web', 'social'], result: 'none' }), 409);
      // Someone who said no is not worked on, by this road either.
      const hint = await find('Hint Co');
      expectStatus(await a('POST', '/api/app/reviews', { prospectId: hint.id, decision: 'reject', reason: 'no_contact' }), 200);
      expectStatus(await a('POST', '/api/app/prospects/search', { prospectId: hint.id, places: ['told'], result: 'none' }), 409);
      assert.deepEqual((await details('Hint Co')).audit.searches, []);
    });
    await check('only a second look hours later says a website is gone', async () => {
      // Not before its time, however often the clock job runs.
      await minute();
      assert.equal((await details('Gone Co')).audit.outcome, 'verifying');
      const waiting = (await db.query("select run_at from jobs where kind = 'audit' and status = 'pending'")).rows;
      assert.equal(waiting.length, 2);
      assert.ok(waiting.every((j) => new Date(j.run_at) - Date.now() > 5 * 3_600_000));
      delete names['back.example.com'];
      const used = (await a('GET', '/api/app/audits')).body.used;
      // The clock job alone cannot hurry it either.
      await db.query("update jobs set run_at = now() where kind = 'audit' and status = 'pending'");
      await minute();
      assert.equal((await details('Gone Co')).audit.outcome, 'verifying');
      await db.query("update audits set finished_at = finished_at - interval '7 hours' where outcome = 'verifying'");
      await db.query("update jobs set run_at = now() where kind = 'audit' and status = 'pending'");
      await minute();
      const gone = await details('Gone Co');
      assert.equal(gone.audit.outcome, 'dead');
      assert.equal(gone.audit.looks.length, 4);
      assert.ok(gone.prospect.opportunity > 60);
      const back = await details('Back Co');
      assert.equal(back.audit.outcome, 'insecure');
      assert.equal((await a('GET', '/api/app/audits')).body.used, used, 'a second look is not charged');
    });
    await check('details of people who asked not to be contacted stay hidden, also what was unreadable', async () => {
      const odd = await find('Odd Co');
      expectStatus(await a('POST', '/api/app/reviews', { prospectId: odd.id, decision: 'reject', reason: 'no_contact' }), 200);
      const d = await details('Odd Co');
      assert.ok(!JSON.stringify(d).includes('odd dot com'));
    });

    await check('nothing sensitive is unlimited while limits cannot be counted, and it works again after', async () => {
      const spare = await login('alpha@example.com');
      const calls = {
        login: () => client()('POST', '/api/auth/login', { email: 'alpha@example.com', password: PASSWORD }),
        signup: () => signup(client(), 'Gamma', 'gamma@example.com'),
        invite: () => client()('POST', '/api/auth/invite', { token: 'x'.repeat(43), name: 'Someone', password: PASSWORD }),
        verify: () => client()('POST', '/api/auth/verify', { token: 'x'.repeat(43) }),
        staff: () => client()('POST', '/api/staff/login', { email: 'owner@staff.example.com', password: PASSWORD }),
        cron: () => client()('GET', '/api/cron/minute', undefined, CRON),
        team: () => spare('POST', '/api/app/team', { email: 'new@example.com', role: 'member' }),
        password: () => spare('POST', '/api/app/security/password', { current: PASSWORD, password: 'another long password' }),
      };
      await db.query('alter table rate_limits rename to rate_limits_away');
      try {
        for (const [name, call] of Object.entries(calls)) {
          const res = await call();
          assert.equal(res.status, 503, `${name}: ${res.status} ${JSON.stringify(res.body)}`);
          assert.match(res.body.error, /Try again/);
          assert.ok(!res.headers.getSetCookie().length, name);
        }
        // Reading what is already open goes on.
        expectStatus(await spare('GET', '/api/app/prospects'), 200);
      } finally {
        await db.query('alter table rate_limits_away rename to rate_limits');
      }
      expectStatus(await calls.login(), 200);
      expectStatus(await calls.staff(), 401);
      assert.equal((await one("select count(*)::int n from tenants where name = 'Gamma'")).n, 0);
      assert.ok((await one("select count(*)::int n from error_log where source = 'limits'")).n > 0);
    });

    const UA = { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1' };
    const devices = async (call) => (await call('GET', '/api/app/security/sessions')).body.sessions;
    await check('people see where they are signed in and can end it, their own only', async () => {
      const phone = await login('beta@example.com', client(), UA);
      const other = await login('beta@example.com');
      const seen = await devices(b);
      assert.equal(seen.length, 3);
      assert.equal(seen.filter((s) => s.current).length, 1);
      assert.ok(seen.some((s) => s.device === 'Safari on iPhone'));
      assert.ok(!/token|hash/.test(JSON.stringify(seen)));
      const phoneId = seen.find((s) => s.device === 'Safari on iPhone').id;
      expectStatus(await a('DELETE', '/api/app/security/sessions', { id: phoneId }), 404);
      expectStatus(await phone('GET', '/api/app/prospects'), 200);
      expectStatus(await b('DELETE', '/api/app/security/sessions', { id: phoneId }), 200);
      expectStatus(await phone('GET', '/api/app/prospects'), 401);
      expectStatus(await b('DELETE', '/api/app/security/sessions', { others: true }), 200);
      expectStatus(await other('GET', '/api/app/prospects'), 401);
      expectStatus(await b('GET', '/api/app/prospects'), 200);
      expectStatus(await client()('GET', '/api/app/security/sessions'), 401);
    });
    await check('a session ends after a day unused, after fourteen days in any case, and after ten minutes half done', async () => {
      const idle = await login('beta@example.com');
      const mine = async (call) => (await devices(call)).find((s) => s.current).id;
      const id = await mine(idle);
      await db.query("update sessions set last_seen_at = now() - interval '23 hours' where id = $1", [id]);
      expectStatus(await idle('GET', '/api/app/prospects'), 200);
      assert.ok(Date.now() - new Date((await one('select last_seen_at from sessions where id = $1', [id])).last_seen_at) < 60_000, 'use moves the limit');
      await db.query("update sessions set last_seen_at = now() - interval '25 hours' where id = $1", [id]);
      expectStatus(await idle('GET', '/api/app/prospects'), 401);
      assert.ok(!(await devices(b)).some((s) => s.id === id), 'an ended session is not listed');
      const old = await login('beta@example.com');
      const oldId = await mine(old);
      const life = await one('select extract(epoch from expires_at - created_at)::int n from sessions where id = $1', [oldId]);
      assert.ok(Math.abs(life.n - 14 * 86_400) < 60);
      await db.query("update sessions set expires_at = now() - interval '1 second' where id = $1", [oldId]);
      expectStatus(await old('GET', '/api/app/prospects'), 401);

      const { secret } = (await b('POST', '/api/app/security/totp', { action: 'start' })).body;
      expectStatus(await b('POST', '/api/app/security/totp', { action: 'enable', secret, code: totp(secret, Date.now() - 30_000), password: PASSWORD }), 200);
      const half = await login('beta@example.com');
      const row = await one('select id, extract(epoch from expires_at - created_at)::int n from sessions where not totp_ok');
      assert.ok(Math.abs(row.n - 600) < 5, `${row.n} seconds`);
      assert.equal((await devices(b)).length, 1, 'a half-finished sign-in is not a device');
      expectStatus(await half('POST', '/api/auth/totp', { code: totp(secret) }), 200);
      const full = await one('select extract(epoch from expires_at - created_at)::int n from sessions where totp_ok and id <> $1', [await mine(b)]);
      assert.ok(full.n > 13 * 86_400);
      expectStatus(await half('GET', '/api/app/prospects'), 200);
    });
    await check('a new password ends every other device', async () => {
      const c = client();
      expectStatus(await signup(c, 'Delta', 'delta@example.com'), 200);
      const other = await login('delta@example.com');
      expectStatus(await c('POST', '/api/app/security/password', { current: PASSWORD, password: 'another long password' }), 200);
      expectStatus(await other('GET', '/api/app/prospects'), 401);
      assert.equal((await devices(c)).length, 1);
    });
  },
  ['limits'],
);
web.close();
