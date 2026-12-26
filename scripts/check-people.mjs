// People and their access, over HTTP with a stand-in mail server: invitations, seats, new passwords,
// recovery codes, who may export, and contact details of people who asked not to be contacted.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { totp } from '../src/lib/server/totp.ts';
import { expectStatus, IMPORT, importBody, list, PASSWORD, signup, withApp } from './harness.mjs';

const until = async (what, fn) => {
  for (let i = 0; i < 150; i += 1) {
    const got = await fn();
    if (got) return got;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out: ${what}`);
};

// Takes mail in the form Mailpit does. `answers` decides per address how it answers.
const mails = [];
const tried = [];
const answers = new Map();
const post = createServer(async (req, res) => {
  let text = '';
  for await (const chunk of req) text += chunk;
  const m = JSON.parse(text);
  const to = m.To[0].Email;
  tried.push(to);
  const status = answers.get(to) ?? 200;
  if (status === 200) mails.push({ to, subject: m.Subject, text: m.Text, html: m.HTML, from: m.From });
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(status === 200 ? { ID: 'x' } : { Error: `refused ${m.Text}` }));
});
await new Promise((r) => post.listen(0, '127.0.0.1', r));

const CRON = { authorization: 'Bearer cron-secret-for-checks' };
const SECRET = 'staff-secret-for-checks-0123456789';
const STAFF = { authorization: `Bearer ${SECRET}` };
const sha = (v) => createHash('sha256').update(v).digest('hex');
const linkIn = (mail) => /https?:\/\/\S+/.exec(mail.text)[0];
const tokenIn = (mail) => linkIn(mail).split('/').pop();

await withApp(
  'people',
  { CRON_SECRET: 'cron-secret-for-checks', PLATFORM_ADMIN_SECRET: SECRET, EMAIL_PROVIDER: 'mailpit', EMAIL_URL: `http://127.0.0.1:${post.address().port}`, EMAIL_FROM: 'MTK Prospect AI <no-reply@example.test>' },
  async ({ db, base, client, check }) => {
    const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
    const mail = (to, subject, after = 0) => until(`mail to ${to}: ${subject}`, () => mails.slice(after).findLast((m) => m.to === to && subject.test(m.subject)));
    const team = async (call) => (await call('GET', '/api/app/team')).body;
    const invite = (call, email, role = 'member') => call('POST', '/api/app/team', { email, role });
    const accept = (token, name = 'New Person', call = client()) => call('POST', '/api/auth/invite', { token, name, password: PASSWORD });
    const login = (email, password = PASSWORD, call = client()) => call('POST', '/api/auth/login', { email, password });
    const plan = (name, id, status = 'active') => db.query('update tenants set plan = $1, plan_status = $2 where id = $3', [name, status, id]);
    /** Invites and accepts; returns the signed-in browser and member id. */
    const join = async (owner, email, role) => {
      const from = mails.length;
      expectStatus(await invite(owner, email, role), 200);
      const call = client();
      expectStatus(await accept(tokenIn(await mail(email, /invited you/, from)), `${role} person`, call), 200);
      return { call, id: (await one('select id from members where email = $1', [email])).id };
    };
    const newCompany = async (name, planName = 'pilot') => {
      const call = client();
      const email = `${name.toLowerCase()}@example.com`;
      expectStatus(await signup(call, name, email), 200);
      expectStatus(await client()('POST', '/api/auth/verify', { token: tokenIn(await mail(email, /Confirm/)) }), 200);
      const { id } = await one('select id from tenants where name = $1', [name]);
      if (planName !== 'pilot') await plan(planName, id);
      return { call, id, email };
    };

    await check('a new account confirms its email address before it can invite', async () => {
      const call = client();
      expectStatus(await signup(call, 'Fresh', 'fresh@example.com'), 200);
      const first = await mail('fresh@example.com', /Confirm/);
      expectStatus(await invite(call, 'someone@example.com'), 403);
      expectStatus(await call('POST', '/api/app/security/verify', {}), 200);
      const second = await until('second mail', () => mails.filter((m) => m.to === 'fresh@example.com').length > 1 && mails.findLast((m) => m.to === 'fresh@example.com'));
      expectStatus(await client()('POST', '/api/auth/verify', { token: tokenIn(first) }), 410); // the newer one replaced it
      await db.query("update members set verify_expires_at = now() - interval '1 minute' where email = 'fresh@example.com'");
      expectStatus(await client()('POST', '/api/auth/verify', { token: tokenIn(second) }), 410);
      await db.query("update members set verify_expires_at = now() + interval '1 hour' where email = 'fresh@example.com'");
      expectStatus(await client()('GET', new URL(linkIn(second)).pathname), 200); // opening the page alone does not use it
      expectStatus(await client()('POST', '/api/auth/verify', { token: tokenIn(second) }), 200);
      expectStatus(await client()('POST', '/api/auth/verify', { token: tokenIn(second) }), 410);
      expectStatus(await invite(call, 'someone@example.com'), 200);
    });

    const alpha = await newCompany('Alpha', 'agency');
    const beta = await newCompany('Beta', 'growth');
    const a = alpha.call;
    const b = beta.call;

    await check('an invitation goes out by email and its secret is stored nowhere', async () => {
      const res = await invite(a, 'Sana@Example.com', 'viewer');
      expectStatus(res, 200);
      assert.deepEqual([res.body.emailed, res.body.link], [true, undefined]);
      const m = await mail('sana@example.com', /Alpha/);
      const token = tokenIn(m);
      assert.equal(linkIn(m), `${base}/invite/${token}`);
      assert.ok(m.html.includes(linkIn(m)) && m.text.includes('Alpha owner'));
      await until('sent', async () => (await team(a)).invites.find((i) => i.email === 'sana@example.com')?.email_status === 'sent');
      const row = await one('select token_hash from invites where email = $1', ['sana@example.com']);
      assert.equal(row.token_hash, sha(token));
      for (const table of ['invites', 'emails', 'jobs', 'audit_log', 'error_log']) assert.ok(!JSON.stringify((await db.query(`select * from ${table}`)).rows).includes(token), `${table} holds the secret`);
      assert.equal((await one("select count(*)::int n from emails where status = 'sent' and payload_enc is not null")).n, 0);
      expectStatus(await invite(a, 'sana@example.com', 'viewer'), 409); // still open
      expectStatus(await invite(a, 'alpha@example.com', 'viewer'), 409); // already here
      const call = client();
      expectStatus(await accept(token, 'Sana', call), 200);
      expectStatus(await accept(token), 410);
      const me = await one("select tenant_id, role, email_verified_at from members where email = 'sana@example.com'");
      assert.deepEqual([me.tenant_id, me.role, Boolean(me.email_verified_at)], [alpha.id, 'viewer', true]);
    });

    await check('sending again replaces the link, taking back ends it, and only its own company can', async () => {
      expectStatus(await invite(a, 'again@example.com'), 200);
      const old = tokenIn(await mail('again@example.com', /Alpha/));
      const { id } = (await team(a)).invites.find((i) => i.email === 'again@example.com');
      expectStatus(await b('POST', '/api/app/team', { resendInviteId: id }), 404);
      expectStatus(await b('DELETE', '/api/app/team', { inviteId: id }), 404);
      const from = mails.length;
      expectStatus(await a('POST', '/api/app/team', { resendInviteId: id }), 200);
      const fresh = tokenIn(await mail('again@example.com', /Alpha/, from));
      expectStatus(await accept(old), 410);
      expectStatus(await a('DELETE', '/api/app/team', { inviteId: id }), 200);
      expectStatus(await accept(fresh), 410);
      // One mailbox gets at most five invitation emails an hour, whoever asks.
      for (let i = 0; i < 3; i += 1) {
        expectStatus(await invite(a, 'again@example.com'), 200);
        expectStatus(await a('DELETE', '/api/app/team', { inviteId: (await team(a)).invites.find((x) => x.email === 'again@example.com').id }), 200);
      }
      expectStatus(await invite(a, 'again@example.com'), 429);
      const shared = await a('POST', '/api/app/team', { email: 'byhand@example.com', role: 'member', share: true });
      assert.match(shared.body.link, /\/invite\//);
      expectStatus(await accept(shared.body.link.split('/').pop(), 'By Hand'), 200);
      assert.equal((await one("select email_verified_at v from members where email = 'byhand@example.com'")).v, null); // a copied link proves no mailbox
    });

    await check('nobody can give or renew more access than they have', async () => {
      const admin = await join(a, 'admin@example.com', 'admin');
      expectStatus(await invite(admin.call, 'boss@example.com', 'admin'), 400);
      expectStatus(await invite(admin.call, 'boss@example.com', 'owner'), 400);
      expectStatus(await invite(a, 'second-admin@example.com', 'admin'), 200);
      const { id } = (await team(a)).invites.find((i) => i.email === 'second-admin@example.com');
      expectStatus(await admin.call('POST', '/api/app/team', { resendInviteId: id }), 403);
      expectStatus(await admin.call('DELETE', '/api/app/team', { inviteId: id }), 403);
      const member = await join(a, 'member@example.com', 'member');
      for (const [m, d] of [['GET'], ['POST', { email: 'x@example.com', role: 'viewer' }], ['DELETE', { inviteId: id }], ['PATCH', { memberId: member.id, canExport: true }]]) expectStatus(await member.call(m, '/api/app/team', d), 403);
      // The one who invited lost their own access: the link is worth nothing.
      expectStatus(await invite(admin.call, 'late@example.com', 'member'), 200);
      const late = tokenIn(await mail('late@example.com', /Alpha/));
      await db.query("update members set role = 'viewer' where id = $1", [admin.id]);
      expectStatus(await accept(late), 410);
    });

    await check('requests at the same moment cannot pass the seat limit', async () => {
      const c = await newCompany('Crowd'); // pilot: three seats
      const many = await Promise.all(Array.from({ length: 10 }, (_, i) => invite(c.call, `crowd${i}@example.com`)));
      assert.deepEqual(many.map((r) => r.status).sort(), [200, 200, ...Array(8).fill(402)]);
      const two = await newCompany('Twin');
      expectStatus(await invite(two.call, 'twin0@example.com'), 200);
      const last = await Promise.all([invite(two.call, 'twin1@example.com'), invite(two.call, 'twin2@example.com')]);
      assert.deepEqual(last.map((r) => r.status).sort(), [200, 402]);
      const same = await newCompany('Same', 'growth');
      const twice = await Promise.all([invite(same.call, 'colleague@example.com'), invite(same.call, 'colleague@example.com')]);
      assert.deepEqual(twice.map((r) => r.status).sort(), [200, 409]);
      const token = tokenIn(await mail('colleague@example.com', /Same/));
      const joined = await Promise.all([accept(token), accept(token), accept(token)]);
      assert.equal(joined.filter((r) => r.status === 200).length, 1);
      assert.equal((await one("select count(*)::int n from members where email = 'colleague@example.com'")).n, 1);
    });

    await check('open invitations hold a seat; expired, taken back and switched off ones free it', async () => {
      const c = await newCompany('Seats');
      const s = async () => (await team(c.call)).seats;
      const p = await join(c.call, 'seat1@example.com', 'member');
      expectStatus(await invite(c.call, 'seat2@example.com'), 200);
      assert.deepEqual(await s(), { used: 3, limit: 3 });
      expectStatus(await invite(c.call, 'seat3@example.com'), 402);
      await db.query("update invites set expires_at = now() - interval '1 minute' where email = 'seat2@example.com'");
      const waiting = (await team(c.call)).invites.find((i) => i.email === 'seat2@example.com');
      assert.equal(waiting.expired, true); // still shown, so it can be sent again
      expectStatus(await accept(tokenIn(await mail('seat2@example.com', /Seats/))), 410);
      expectStatus(await invite(c.call, 'seat3@example.com'), 200);
      expectStatus(await c.call('POST', '/api/app/team', { resendInviteId: waiting.id }), 402); // it needs a seat again
      expectStatus(await c.call('DELETE', '/api/app/team', { inviteId: (await team(c.call)).invites.find((i) => i.email === 'seat3@example.com').id }), 200);
      expectStatus(await c.call('POST', '/api/app/team', { resendInviteId: waiting.id }), 200);
      expectStatus(await c.call('PATCH', '/api/app/team', { memberId: p.id, active: false }), 200);
      expectStatus(await p.call('GET', '/api/app/prospects'), 401);
      expectStatus(await invite(c.call, 'seat4@example.com'), 200);
      expectStatus(await c.call('PATCH', '/api/app/team', { memberId: p.id, active: true }), 402);
    });

    await check('a smaller plan removes nobody and lets nobody new in; a larger one opens seats', async () => {
      const c = await newCompany('Plans', 'growth');
      for (const n of [1, 2]) await join(c.call, `plans${n}@example.com`, 'member');
      for (const n of [3, 4]) expectStatus(await invite(c.call, `plans${n}@example.com`), 200);
      const tokens = [tokenIn(await mail('plans3@example.com', /Plans/)), tokenIn(await mail('plans4@example.com', /Plans/))];
      await plan('starter', c.id); // three seats, three people, two open invitations
      assert.deepEqual((await team(c.call)).seats, { used: 5, limit: 3 });
      assert.equal((await team(c.call)).members.filter((m) => m.active).length, 3);
      expectStatus(await accept(tokens[0]), 409);
      expectStatus(await invite(c.call, 'plans5@example.com'), 402);
      const { id } = await one("select id from members where email = 'plans1@example.com'");
      expectStatus(await c.call('PATCH', '/api/app/team', { memberId: id, active: false }), 200);
      const both = await Promise.all(tokens.map((t) => accept(t))); // one seat, two people
      assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
      await plan('growth', c.id);
      expectStatus(await accept(tokens[both.findIndex((r) => r.status === 409)]), 200);
    });

    await check('a suspended company takes nobody new, and its people can still get a new password', async () => {
      const c = await newCompany('Halted', 'growth');
      expectStatus(await invite(c.call, 'halted1@example.com'), 200);
      const token = tokenIn(await mail('halted1@example.com', /Halted/));
      await plan('growth', c.id, 'suspended');
      expectStatus(await accept(token), 409);
      expectStatus(await invite(c.call, 'halted2@example.com'), 409);
      const { id } = (await team(c.call)).invites[0];
      expectStatus(await c.call('POST', '/api/app/team', { resendInviteId: id }), 409);
      expectStatus(await client()('POST', '/api/auth/forgot', { email: c.email }), 200);
      await mail(c.email, /password/);
      await plan('growth', c.id);
      expectStatus(await accept(token), 200);
    });

    await check('a forgotten password: same answer for everyone, one link, one use, old devices out', async () => {
      const p = await join(a, 'forgets@example.com', 'member');
      const off = await join(a, 'gone@example.com', 'member');
      expectStatus(await a('PATCH', '/api/app/team', { memberId: off.id, active: false }), 200);
      const from = mails.length;
      const ask = (email) => client()('POST', '/api/auth/forgot', { email });
      const said = await Promise.all(['forgets@example.com', 'gone@example.com', 'nobody@example.com'].map(ask));
      assert.equal(new Set(said.map((r) => `${r.status} ${JSON.stringify(r.body)}`)).size, 1);
      expectStatus(said[0], 200);
      const first = tokenIn(await mail('forgets@example.com', /password/, from));
      const from2 = mails.length;
      expectStatus(await ask('forgets@example.com'), 200);
      const second = tokenIn(await mail('forgets@example.com', /password/, from2));
      const use = (token, password = 'a brand new password') => client()('POST', '/api/auth/invite', { token, password });
      expectStatus(await use(first), 410);
      await db.query('update invites set expires_at = expires_at - interval \'61 minutes\' where token_hash = $1', [sha(second)]);
      expectStatus(await use(second), 410); // good for an hour
      const from3 = mails.length;
      expectStatus(await ask('forgets@example.com'), 200);
      const third = tokenIn(await mail('forgets@example.com', /password/, from3));
      const both = await Promise.all([use(third), use(third)]);
      assert.deepEqual(both.map((r) => r.status).sort(), [200, 410]);
      expectStatus(await p.call('GET', '/api/app/prospects'), 401);
      expectStatus(await login('forgets@example.com'), 401);
      expectStatus(await login('forgets@example.com', 'a brand new password'), 200);
      await mail('forgets@example.com', /was changed/, from3);
      assert.deepEqual(mails.slice(from).filter((m) => ['gone@example.com', 'nobody@example.com'].includes(m.to)), []);
      // A fourth request within the hour looks the same and sends nothing.
      const count = () => mails.filter((m) => m.to === 'forgets@example.com' && /Choose a new/.test(m.subject)).length;
      const had = count();
      expectStatus(await ask('forgets@example.com'), 200);
      await new Promise((r) => setTimeout(r, 700));
      assert.equal(count(), had);
      const flood = client();
      const all = await Promise.all(Array.from({ length: 12 }, (_, i) => flood('POST', '/api/auth/forgot', { email: `flood${i}@example.com` })));
      assert.equal(all.filter((r) => r.status === 429).length, 2);
    });

    await check('a link an admin asks for goes to the person, never to the admin', async () => {
      const { id } = await one("select id from members where email = 'member@example.com'");
      const from = mails.length;
      const res = await a('POST', '/api/app/team', { resetMemberId: id });
      assert.deepEqual([res.status, res.body.emailed, res.body.link], [200, true, undefined]);
      expectStatus(await b('POST', '/api/app/team', { resetMemberId: id }), 404);
      await mail('member@example.com', /password/, from);
    });

    await check('the signed-in person can change the password, with the old one', async () => {
      const p = await join(a, 'changer@example.com', 'member');
      const other = client();
      expectStatus(await login('changer@example.com', PASSWORD, other), 200);
      const change = (current, password) => p.call('POST', '/api/app/security/password', { current, password });
      expectStatus(await change('not the old password', 'a newer long password'), 400);
      expectStatus(await change(PASSWORD, 'short'), 400);
      expectStatus(await change(PASSWORD, 'a newer long password'), 200);
      expectStatus(await p.call('GET', '/api/app/prospects'), 200);
      expectStatus(await other('GET', '/api/app/prospects'), 401);
      expectStatus(await login('changer@example.com', 'a newer long password'), 200);
      await mail('changer@example.com', /was changed/);
    });

    await check('recovery codes open a lost phone’s account once each', async () => {
      const p = await join(a, 'phone@example.com', 'member');
      const { secret } = (await p.call('POST', '/api/app/security/totp', { action: 'start' })).body;
      const on = await p.call('POST', '/api/app/security/totp', { action: 'enable', secret, code: totp(secret, Date.now() - 30_000), password: PASSWORD });
      expectStatus(on, 200);
      assert.equal(new Set(on.body.codes).size, 10);
      assert.ok(!JSON.stringify((await db.query('select * from recovery_codes')).rows).includes(on.body.codes[0]));
      const half = async () => {
        const call = client();
        expectStatus(await login('phone@example.com', PASSWORD, call), 200);
        return call;
      };
      const second = (call, code) => call('POST', '/api/auth/totp', { code });
      const x = await half();
      expectStatus(await second(x, on.body.codes[0].toLowerCase()), 200);
      expectStatus(await x('GET', '/api/app/prospects'), 200);
      expectStatus(await second(await half(), on.body.codes[0]), 401);
      await mail('phone@example.com', /recovery code/i);
      const again = await x('POST', '/api/app/security/totp', { action: 'codes', code: totp(secret), password: PASSWORD });
      expectStatus(again, 200);
      expectStatus(await second(await half(), on.body.codes[1]), 401);
      expectStatus(await second(await half(), again.body.codes[1]), 200);
      expectStatus(await x('POST', '/api/app/security/totp', { action: 'disable', code: totp(secret, Date.now() + 30_000), password: PASSWORD }), 200);
      assert.equal((await one('select count(*)::int n from recovery_codes where member_id = $1', [p.id])).n, 0);
    });

    await check('mail that fails is tried again when that can help, and says so when it cannot', async () => {
      const from = tried.length;
      const attempts = (to) => tried.slice(from).filter((t) => t === to).length;
      const status = async (email) => (await team(a)).invites.find((i) => i.email === email);
      answers.set('refused@example.com', 422);
      expectStatus(await invite(a, 'refused@example.com'), 200);
      await until('refused', async () => (await status('refused@example.com')).email_status === 'failed');
      assert.equal(attempts('refused@example.com'), 1);
      answers.set('busy@example.com', 503);
      expectStatus(await invite(a, 'busy@example.com'), 200);
      await until('one try', async () => attempts('busy@example.com') === 1 && (await one("select status from jobs where kind = 'email' order by id desc limit 1")).status === 'pending');
      assert.equal((await status('busy@example.com')).email_status, 'queued');
      const minute = () => client()('GET', '/api/cron/minute', undefined, CRON);
      const now = () => db.query("update jobs set run_at = now() where kind = 'email' and status = 'pending'");
      for (let i = 0; i < 6; i += 1) {
        await now();
        await minute();
      }
      assert.equal(attempts('busy@example.com'), 5);
      assert.equal((await status('busy@example.com')).email_status, 'failed');
      const kept = JSON.stringify([(await db.query('select * from emails where status = $1', ['failed'])).rows, (await db.query('select * from error_log')).rows, (await db.query('select * from jobs')).rows]);
      assert.ok(!/invite\/|refused You|payload_enc":"/.test(kept)); // the provider's answer quoted the mail
      answers.delete('busy@example.com');
      expectStatus(await a('POST', '/api/app/team', { resendInviteId: (await status('busy@example.com')).id }), 200);
      await mail('busy@example.com', /Alpha/);
      await minute();
      assert.equal(mails.filter((m) => m.to === 'busy@example.com').length, 1);
    });

    await check('only the owner, admins and people they allow can export', async () => {
      expectStatus(await a('POST', IMPORT, importBody('name,phone,website,city\nLoud Shop,713-555-0100,loud.com,Houston\nQuiet Shop,713-555-0144,quiet.com,Houston\nQuiet Shop Too,713-555-0199,quiet.com,Austin', false)), 200);
      const viewer = await join(a, 'viewer2@example.com', 'viewer');
      const member = await join(a, 'member2@example.com', 'member');
      const get = (call) => call('GET', '/api/app/export');
      const allow = (id, canExport, call = a) => call('PATCH', '/api/app/team', { memberId: id, canExport });
      expectStatus(await get(viewer.call), 403);
      expectStatus(await get(member.call), 403);
      assert.ok(!(await member.call('GET', '/app/prospects')).body.includes('/api/app/export'));
      expectStatus(await allow(viewer.id, true), 400);
      expectStatus(await allow(member.id, true, b), 404);
      expectStatus(await allow(member.id, true), 200);
      const file = await get(member.call);
      expectStatus(file, 200);
      assert.match(file.body, /Loud Shop/);
      assert.ok((await member.call('GET', '/app/prospects')).body.includes('/api/app/export'));
      assert.ok(!(await get(b)).body.includes('Loud'));
      expectStatus(await get(a), 200);
      const log = (await db.query("select actor, action from audit_log where action like 'prospects.export%' and tenant_id = $1", [alpha.id])).rows;
      assert.equal(log.filter((l) => l.action === 'prospects.exported' && l.actor === member.id).length, 1);
      assert.equal(log.filter((l) => l.action === 'prospects.export_refused').length, 2);
      // A change of role starts without the right.
      expectStatus(await a('PATCH', '/api/app/team', { memberId: member.id, role: 'viewer' }), 200);
      expectStatus(await a('PATCH', '/api/app/team', { memberId: member.id, role: 'member' }), 200);
      expectStatus(await get(member.call), 403);
    });

    await check('contact details of people who asked not to be contacted are shown nowhere', async () => {
      const find = async (q) => (await list(a, `?q=${encodeURIComponent(q)}`)).prospects.find((p) => p.name === q);
      const quiet = await find('Quiet Shop');
      assert.equal(quiet.phone_e164, '+17135550144');
      expectStatus(await a('POST', '/api/app/reviews', { prospectId: quiet.id, decision: 'reject', reason: 'no_contact' }), 200);
      const loud = await find('Loud Shop');
      const seen = [await list(a), (await a('GET', `/api/app/prospects/details?id=${quiet.id}`)).body, (await a('GET', `/api/app/prospects/merge?id=${quiet.id}`)).body, (await a('GET', '/api/app/export')).body];
      for (const s of seen) assert.ok(!/5550144|5550199|quiet\.com/.test(JSON.stringify(s)), JSON.stringify(s).slice(0, 400));
      assert.equal((await find('Loud Shop')).phone_e164, '+17135550100');
      assert.equal((await find('Quiet Shop')).contact_hidden, true);
      expectStatus(await a('PUT', '/api/app/prospects', { id: quiet.id, name: 'Quiet Shop', country: 'US' }), 409); // empty fields must not replace what the list matches on
      expectStatus(await a('PUT', '/api/app/prospects', { id: loud.id, name: 'Loud Shop', country: 'US', phone: '713-555-0100' }), 200);
      assert.equal((await one('select phone_e164 p from prospects where id = $1', [quiet.id])).p, '+17135550144'); // kept inside, to recognise them
    });

    await check('links always use the app’s own address, and staff links tell the owner', async () => {
      const from = mails.length;
      expectStatus(await client()('POST', '/api/auth/forgot', { email: 'beta@example.com' }, { 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'https' }), 200);
      assert.ok(linkIn(await mail('beta@example.com', /password/, from)).startsWith(`${base}/invite/`));
      const from2 = mails.length;
      const res = await client()('POST', '/api/platform/companies', { tenantId: beta.id, by: 'Test Person', reason: 'Lost phone, rang back' }, STAFF);
      expectStatus(res, 200);
      assert.ok(res.body.link.startsWith(`${base}/invite/`));
      await mail('beta@example.com', /support/i, from2);
    });
  },
  ['job email'],
);
post.close();
