// Accounts, companies and imports, over HTTP: two companies cannot see or change each other's
// data, and importing twice adds nothing. Run with scripts/check-product.mjs by `npm run test:app`.
import assert from 'node:assert/strict';
import { totp } from '../src/lib/server/totp.ts';
import { expectStatus, IMPORT, importBody, list, PASSWORD, signup, withApp } from './harness.mjs';

const FILE = [
  'name,phone,website,city,country',
  'Acme Handyman LLC,713-555-0142,acmehandyman.com,Houston,US',
  'Acme Handyman,(713) 555-0142,,Houston,US', // same phone and name: repeated
  'Bright Lights,,brightlights.com,Dallas,US',
  'Bright Lights,,brightlights.com,Austin,US', // branch in another city: kept
  'Lahore Pharmacy,0300 1234567,,Lahore,Pakistan',
  'No Contact City,,,Houston,US',
].join('\r\n');

await withApp('accounts', {}, async ({ db, client, check }) => {
  const [a, b, visitor] = [client(), client(), client()];

  await check('sign-up needs the code', async () => expectStatus(await signup(client(), 'Nope', 'nope@example.com', 'wrong-code'), 403));
  await check('two companies sign up', async () => {
    expectStatus(await signup(a, 'Alpha', 'alpha@example.com'), 200);
    expectStatus(await signup(b, 'Beta', 'beta@example.com'), 200);
    expectStatus(await signup(client(), 'Copy', 'ALPHA@example.com'), 409);
  });

  await check('preview counts match and save nothing', async () => {
    const res = await a('POST', IMPORT, importBody(FILE, true));
    expectStatus(res, 200);
    assert.equal(res.body.created, 5);
    assert.equal(res.body.duplicates, 1);
    assert.equal((await list(a)).total, 0);
    assert.equal((await db.query('select count(*)::int n from imports')).rows[0].n, 0);
  });
  await check('import needs a source and confirmed rights', async () => {
    expectStatus(await a('POST', IMPORT, importBody(FILE, false, { rightsConfirmed: false })), 400);
    expectStatus(await a('POST', IMPORT, importBody(FILE, false, { sourceName: '' })), 400);
    assert.equal((await list(a)).total, 0);
  });
  await check('importing the same file twice adds nothing the second time', async () => {
    const first = await a('POST', IMPORT, importBody(FILE, false));
    assert.equal(first.body.created, 5);
    const again = await a('POST', IMPORT, importBody(FILE, false));
    expectStatus(again, 200);
    assert.equal(again.body.created, 0);
    assert.equal(again.body.duplicates, 6);
    assert.equal((await list(a)).total, 5);
    assert.equal((await db.query('select count(*)::int n from imports')).rows[0].n, 1);
  });
  await check('two imports at the same moment add each business once', async () => {
    const csv = `name,city\n${Array.from({ length: 200 }, (_, i) => `Racer ${i},Tulsa`).join('\n')}`;
    const both = await Promise.all([a('POST', IMPORT, importBody(csv, false)), a('POST', IMPORT, importBody(csv, false))]);
    assert.equal(both[0].body.created + both[1].body.created, 200);
  });
  await check('search and filters work, and odd characters are harmless', async () => {
    assert.equal((await list(a, '?q=lahore')).total, 1);
    assert.equal((await list(a, '?q=0300 1234567')).total, 1);
    assert.equal((await list(a, '?country=PK')).total, 1);
    assert.equal((await list(a, '?q=racer')).prospects.length, 50);
    expectStatus(await a('GET', '/api/app/prospects?q=%2C)%2Ctenant_id.eq.1(*%25'), 200);
  });

  await check('company B sees none of company A', async () => {
    assert.equal((await list(b)).total, 0);
    assert.equal((await list(b, '?q=acme')).total, 0);
    // The same file is new to B: duplicates are matched inside one company only.
    assert.equal((await b('POST', IMPORT, importBody(FILE, true))).body.created, 5);
    for (const page of ['/app/prospects', '/app/settings', '/app/audit', '/app/results', '/app/offers', '/app/billing']) {
      const res = await b('GET', page);
      expectStatus(res, 200);
      assert.ok(!/Acme|Alpha/.test(res.body), `${page} shows company A`);
    }
  });
  await check('company B cannot change, delete or manage company A', async () => {
    const target = (await list(a, '?q=lahore')).prospects[0];
    expectStatus(await b('PATCH', '/api/app/prospects', { id: target.id, status: 'review' }), 404);
    expectStatus(await b('DELETE', '/api/app/prospects', { id: target.id }), 404);
    // Sending a tenant id does not help either.
    const tenantA = (await db.query("select id from tenants where name = 'Alpha'")).rows[0].id;
    expectStatus(await b('POST', IMPORT, importBody('name,city\nPlanted,Reno', false, { tenant_id: tenantA, p_tenant: tenantA })), 200);
    assert.equal((await list(a, '?q=planted')).total, 0);
    const memberA = (await db.query("select id from members where email = 'alpha@example.com'")).rows[0].id;
    expectStatus(await b('PATCH', '/api/app/team', { memberId: memberA, active: false }), 404);
    const team = (await b('GET', '/api/app/team')).body;
    assert.deepEqual(team.members.map((m) => m.email), ['beta@example.com']);
    expectStatus(await b('PATCH', '/api/app/settings', { name: 'Beta Two', country: 'PK' }), 200);
    assert.equal((await db.query('select name from tenants where id = $1', [tenantA])).rows[0].name, 'Alpha');
    assert.equal((await list(a, '?q=lahore')).prospects[0].status, 'new');
  });

  await check('invites and roles', async () => {
    const invite = await a('POST', '/api/app/team', { email: 'viewer@example.com', role: 'viewer' });
    expectStatus(invite, 200);
    const token = invite.body.link.split('/').pop();
    const viewer = client();
    expectStatus(await viewer('POST', '/api/auth/invite', { token, name: 'View Only', password: PASSWORD }), 200);
    assert.notEqual((await client()('POST', '/api/auth/invite', { token, name: 'Second', password: PASSWORD })).status, 200);
    const target = (await list(viewer, '?q=lahore')).prospects[0];
    assert.ok(target);
    expectStatus(await viewer('PATCH', '/api/app/prospects', { id: target.id, status: 'review' }), 403);
    expectStatus(await viewer('DELETE', '/api/app/prospects', { id: target.id }), 403);
    expectStatus(await viewer('POST', IMPORT, importBody(FILE, true)), 403);
    expectStatus(await viewer('GET', '/api/app/team'), 403);
    expectStatus(await viewer('PATCH', '/api/app/settings', { name: 'Taken', country: 'US' }), 403);
    const id = (await a('GET', '/api/app/team')).body.members.find((m) => m.email === 'viewer@example.com').id;
    expectStatus(await a('PATCH', '/api/app/team', { memberId: id, active: false }), 200);
    expectStatus(await viewer('GET', '/api/app/prospects'), 401);
  });
  await check('a new-password link works once and signs old devices out', async () => {
    const invite = await a('POST', '/api/app/team', { email: 'mem@example.com', role: 'member' });
    const mem = client();
    expectStatus(await mem('POST', '/api/auth/invite', { token: invite.body.link.split('/').pop(), name: 'Mem Ber', password: PASSWORD }), 200);
    const id = (await a('GET', '/api/app/team')).body.members.find((m) => m.email === 'mem@example.com').id;
    expectStatus(await b('POST', '/api/app/team', { resetMemberId: id }), 404);
    expectStatus(await mem('POST', '/api/app/team', { resetMemberId: id }), 403);
    const token = (await a('POST', '/api/app/team', { resetMemberId: id })).body.link.split('/').pop();
    expectStatus(await client()('POST', '/api/auth/invite', { token, password: 'another long password' }), 200);
    expectStatus(await mem('GET', '/api/app/prospects'), 401);
    expectStatus(await client()('POST', '/api/auth/invite', { token, password: 'a third long password' }), 410);
    expectStatus(await client()('POST', '/api/auth/login', { email: 'mem@example.com', password: PASSWORD }), 401);
    expectStatus(await client()('POST', '/api/auth/login', { email: 'mem@example.com', password: 'another long password' }), 200);
  });
  await check('links stop working when the access behind them changes', async () => {
    const tokenOf = (res) => {
      expectStatus(res, 200);
      return res.body.link.split('/').pop();
    };
    const use = (token) => client()('POST', '/api/auth/invite', { token, name: 'Late Comer', password: PASSWORD });
    const admin = client();
    expectStatus(await admin('POST', '/api/auth/invite', { token: tokenOf(await b('POST', '/api/app/team', { email: 'admin@example.com', role: 'admin' })), name: 'Ad Min', password: PASSWORD }), 200);
    const id = (await b('GET', '/api/app/team')).body.members.find((m) => m.email === 'admin@example.com').id;
    const made = tokenOf(await admin('POST', '/api/app/team', { email: 'late@example.com', role: 'viewer' }));
    const reset = tokenOf(await b('POST', '/api/app/team', { resetMemberId: id }));
    // Changed behind the API: using the link checks the access again.
    await db.query("update members set role = 'viewer' where id = $1", [id]);
    expectStatus(await use(made), 410);
    expectStatus(await use(reset), 410);
    await db.query("update members set role = 'admin', active = false where id = $1", [id]);
    expectStatus(await use(made), 410);
    await db.query('update members set active = true where id = $1', [id]);
    // Changed through the API: the links are gone.
    expectStatus(await b('PATCH', '/api/app/team', { memberId: id, role: 'viewer' }), 200);
    assert.equal((await db.query('select count(*)::int n from invites where accepted_at is null and (member_id = $1 or invited_by = $1)', [id])).rows[0].n, 0);
    expectStatus(await use(made), 410);
    expectStatus(await use(reset), 410);
  });
  await check('sign-in guesses are limited per network and per account', async () => {
    const guess = (call, email) => call('POST', '/api/auth/login', { email, password: 'wrong password here' });
    const one = client();
    const spray = await Promise.all(Array.from({ length: 62 }, (_, i) => guess(one, `spray${i}@example.com`)));
    assert.equal(spray.filter((r) => r.status === 429).length, 2);
    const oneLine = await Promise.all(Array.from({ length: 10 }, (_, i) => client()('POST', '/api/auth/login', { email: 'v6@example.com', password: 'wrong password here' }, { 'x-real-ip': `2001:db8:1:2::${i + 1}` })));
    assert.equal(oneLine.filter((r) => r.status === 429).length, 2);
    // Many networks guess one account: new browsers are stopped, one that signed in before is not.
    const login = (headers) => client()('POST', '/api/auth/login', { email: 'alpha@example.com', password: PASSWORD }, headers);
    const first = await login();
    expectStatus(first, 200);
    const device = first.headers.getSetCookie().find((c) => c.startsWith('pr_device=')).split(';')[0];
    const spread = await Promise.all(Array.from({ length: 62 }, () => guess(client(), 'alpha@example.com')));
    assert.equal(spread.filter((r) => r.status === 429).length, 3);
    expectStatus(await login(), 429);
    expectStatus(await login({ cookie: `${device}x` }), 429);
    expectStatus(await login({ cookie: device }), 200);
    // The remembered browser has its own cap, so a stolen cookie is no way around the limit.
    const withCookie = await Promise.all(Array.from({ length: 21 }, () => client()('POST', '/api/auth/login', { email: 'alpha@example.com', password: 'wrong password here' }, { cookie: device })));
    assert.equal(withCookie.filter((r) => r.status === 429).length, 2);
    const others = await client()('POST', '/api/auth/login', { email: 'mem@example.com', password: 'another long password' });
    expectStatus(await login({ cookie: others.headers.getSetCookie().find((c) => c.startsWith('pr_device=')).split(';')[0] }), 429);
    // A new password ends remembered browsers.
    const fresh = (await login({ cookie: device })).status;
    assert.equal(fresh, 429); // own cap used up above
    const memCookie = others.headers.getSetCookie().find((c) => c.startsWith('pr_device=')).split(';')[0];
    const asMem = (cookie) => client()('POST', '/api/auth/login', { email: 'mem@example.com', password: 'another long password' }, { cookie });
    await Promise.all(Array.from({ length: 62 }, () => guess(client(), 'mem@example.com')));
    expectStatus(await asMem(memCookie), 200);
    await db.query("update members set password_hash = (select password_hash from members where email = 'alpha@example.com') where email = 'mem@example.com'");
    expectStatus(await asMem(memCookie), 429); // back to the shared limit
  });
  await check('the plan limits seats', async () => {
    expectStatus(await a('POST', '/api/app/team', { email: 'third@example.com', role: 'viewer' }), 200);
    expectStatus(await a('POST', '/api/app/team', { email: 'fourth@example.com', role: 'viewer' }), 402);
  });
  await check('owner can change and delete own prospects', async () => {
    const target = (await list(a, '?q=lahore')).prospects[0];
    expectStatus(await a('PATCH', '/api/app/prospects', { id: target.id, status: 'qualified' }), 400); // needs a review
    expectStatus(await a('PATCH', '/api/app/prospects', { id: target.id, status: 'researching' }), 200);
    assert.equal((await list(a, '?status=researching')).total, 1);
    expectStatus(await a('DELETE', '/api/app/prospects', { id: target.id }), 200);
    assert.equal((await list(a, '?q=lahore')).total, 0);
  });

  await check('visitors and other sites are refused', async () => {
    for (const [method, path] of [['GET', '/api/app/prospects'], ['PATCH', '/api/app/prospects'], ['DELETE', '/api/app/prospects'], ['POST', IMPORT], ['GET', '/api/app/team'], ['POST', '/api/app/team'], ['PATCH', '/api/app/team'], ['PATCH', '/api/app/settings'], ['POST', '/api/app/security/totp'], ['GET', '/api/app/audits'], ['POST', '/api/app/audits'], ['POST', '/api/app/reviews'], ['GET', '/api/app/offers'], ['POST', '/api/app/offers'], ['DELETE', '/api/app/offers'], ['GET', '/api/app/connections'], ['POST', '/api/app/connections'], ['POST', '/api/app/deliveries'], ['POST', '/api/app/drafts'], ['POST', '/api/app/concepts'], ['DELETE', '/api/app/concepts'], ['POST', '/api/app/discover'], ['GET', '/api/app/export'], ['GET', '/api/app/prospects/details'], ['GET', '/api/cron/minute'], ['GET', '/api/cron/daily'], ['GET', '/api/platform/companies'], ['PATCH', '/api/platform/companies'], ['GET', '/api/platform/company'], ['PATCH', '/api/platform/company'], ['POST', '/api/platform/company'], ['GET', '/api/platform/overview'], ['GET', '/api/platform/invoices'], ['GET', '/api/platform/jobs'], ['POST', '/api/platform/jobs'], ['POST', '/api/platform/subscription'], ['POST', '/api/platform/invoices'], ['POST', '/api/platform/refunds'], ['PATCH', '/api/app/billing'], ['GET', '/api/platform/usage'], ['GET', '/api/platform/team'], ['POST', '/api/platform/team'], ['PATCH', '/api/platform/team'], ['GET', '/api/platform/log'], ['PATCH', '/api/platform/invoices']]) {
      expectStatus(await visitor(method, path, method === 'GET' ? undefined : {}), 401);
    }
    assert.match((await visitor('GET', '/app/prospects')).location, /\/login$/);
    expectStatus(await a('PATCH', '/api/app/settings', { name: 'Evil', country: 'US' }, { origin: 'https://evil.example' }), 403);
  });
  await check('two-step sign-in', async () => {
    const { secret } = (await b('POST', '/api/app/security/totp', { action: 'start' })).body;
    expectStatus(await b('POST', '/api/app/security/totp', { action: 'enable', secret, code: totp(secret, Date.now() - 30_000), password: PASSWORD }), 200);
    const again = client();
    const login = await again('POST', '/api/auth/login', { email: 'beta@example.com', password: PASSWORD });
    assert.equal(login.body.next, 'totp');
    expectStatus(await again('GET', '/api/app/prospects'), 401);
    const code = totp(secret);
    expectStatus(await again('POST', '/api/auth/totp', { code }), 200);
    const thief = client();
    const half = await thief('POST', '/api/auth/login', { email: 'beta@example.com', password: PASSWORD });
    expectStatus(half, 200);
    assert.ok(!half.headers.getSetCookie().some((c) => c.startsWith('pr_device='))); // not before the code
    expectStatus(await thief('POST', '/api/auth/totp', { code }), 401); // each code works once
    expectStatus(await again('POST', '/api/app/security/totp', { action: 'disable', code, password: PASSWORD }), 400);
    expectStatus(await thief('POST', '/api/auth/totp', { code: totp(secret, Date.now() + 30_000) }), 200);
    expectStatus(await again('GET', '/api/app/prospects'), 200);
    expectStatus(await again('POST', '/api/auth/logout'), 200);
    expectStatus(await again('GET', '/api/app/prospects'), 401);
  });

  await check('the public database roles can read nothing', async () => {
    const tables = (await db.query("select tablename t, rowsecurity r from pg_tables where schemaname = 'public'")).rows;
    assert.equal(tables.length, 41);
    for (const { t, r } of tables) {
      assert.equal(r, true, `${t} has no row security`);
      for (const role of ['anon', 'authenticated']) {
        assert.equal((await db.query("select has_table_privilege($1, $2, 'select,insert,update,delete') ok", [role, `public.${t}`])).rows[0].ok, false, `${role} can use ${t}`);
      }
    }
    const open = await db.query("select proname from pg_proc where pronamespace = 'public'::regnamespace and (has_function_privilege('anon', oid, 'execute') or has_function_privilege('authenticated', oid, 'execute'))");
    assert.deepEqual(open.rows, []);
  });
  await check('a full 5,000-row file imports in time', async () => {
    const csv = `name,phone,website,city\n${Array.from({ length: 5000 }, (_, i) => `Bulk ${i},713${String(2000000 + i)},bulk${i}.com,Waco`).join('\n')}`;
    const started = Date.now();
    const res = await a('POST', IMPORT, importBody(csv, false));
    expectStatus(res, 200);
    assert.equal(res.body.created, 5000);
    console.log(`    ${Date.now() - started} ms`);
  });
});
