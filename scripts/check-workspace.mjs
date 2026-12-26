// Working the list, over HTTP with two companies: notes, tasks, tags, owners, views, runs, repeating
// searches, merging, proposals, the do-not-contact list, CRM events and staff switches.
// Touches nothing outside this computer: a local server stands in for OpenStreetMap.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { totp } from '../src/lib/server/totp.ts';
import { expectStatus, IMPORT, importBody, list, PASSWORD, signup, withApp } from './harness.mjs';

const CRON = { authorization: 'Bearer cron-secret-for-checks' };
const STAFF = { authorization: 'Bearer staff-secret-for-checks-0123456789' };
const until = async (what, fn) => {
  for (let i = 0; i < 100; i += 1) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out: ${what}`);
};
const osm = createServer((req, res) => {
  req.resume();
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(
    JSON.stringify({
      elements: [
        { type: 'node', id: 1, lat: 29.7, lon: -95.3, tags: { name: 'Fresh Pipes', craft: 'plumber', phone: '+1 713-555-0190' } },
        { type: 'node', id: 2, lat: 29.7, lon: -95.3, tags: { name: 'Zed Repairs', craft: 'plumber', phone: '+1 713-555-0143' } },
      ],
    }),
  );
});
await new Promise((r) => osm.listen(0, '127.0.0.1', r));

await withApp('workspace', { CRON_SECRET: 'cron-secret-for-checks', PLATFORM_ADMIN_SECRET: 'staff-secret-for-checks-0123456789', OVERPASS_URL: `http://127.0.0.1:${osm.address().port}/` }, async ({ db, client, check }) => {
  const [a, b, member, viewer, staff] = Array.from({ length: 5 }, client);
  expectStatus(await signup(a, 'Alpha', 'alpha@example.com'), 200);
  expectStatus(await signup(b, 'Beta', 'beta@example.com'), 200);
  for (const [call, role] of [[member, 'member'], [viewer, 'viewer']]) {
    const token = (await a('POST', '/api/app/team', { email: `${role}@example.com`, role })).body.link.split('/').pop();
    expectStatus(await call('POST', '/api/auth/invite', { token, name: `The ${role}`, password: PASSWORD }), 200);
  }
  const csv = ['name,phone,email,website,industry,city,country', 'Acme Handyman,713-555-0142,hi@acme.example.com,,Handyman,Houston,US', 'Acme Handyman Services,713-555-0142,,,Handyman,Dallas,US', 'Zed Repairs,713-555-0143,,,Handyman,Houston,US', 'Quiet Shop,713-555-0144,q@quiet.example.com,,Handyman,Houston,US'].join('\n');
  const imported = await a('POST', IMPORT, importBody(csv, false));
  assert.equal(imported.body.created, 4);
  const get = async (q, call = a) => (await list(call, `?q=${encodeURIComponent(q)}`)).prospects[0];
  const [acme, twin, zed, quiet] = [await get('acme handyman services').then(() => list(a, '?q=acme')).then((r) => r.prospects.find((p) => p.name === 'Acme Handyman')), await get('acme handyman services'), await get('zed'), await get('quiet')];
  const details = async (id, call = a) => (await call('GET', `/api/app/prospects/details?id=${id}`)).body;
  const idOf = async (email) => (await db.query('select id from members where email = $1', [email])).rows[0].id;
  const [aMember, bOwner] = [await idOf('member@example.com'), await idOf('beta@example.com')];
  const count = async (sql, args = []) => (await db.query(`select count(*)::int n from ${sql}`, args)).rows[0].n;

  await check('visitors and viewers cannot use the new routes', async () => {
    const writes = [['POST', '/api/app/notes'], ['DELETE', '/api/app/notes'], ['POST', '/api/app/tasks'], ['PATCH', '/api/app/tasks'], ['DELETE', '/api/app/tasks'], ['POST', '/api/app/views'], ['DELETE', '/api/app/views'], ['POST', '/api/app/runs'], ['DELETE', '/api/app/runs'], ['POST', '/api/app/searches'], ['PATCH', '/api/app/searches'], ['DELETE', '/api/app/searches'], ['PUT', '/api/app/prospects'], ['POST', '/api/app/prospects/bulk'], ['POST', '/api/app/prospects/merge'], ['POST', '/api/app/proposals'], ['PATCH', '/api/app/proposals'], ['DELETE', '/api/app/proposals']];
    const reads = ['/api/app/tasks', '/api/app/views', '/api/app/runs', '/api/app/searches', '/api/app/prospects/merge'];
    const visitor = client();
    for (const [m, p] of writes) {
      expectStatus(await visitor(m, p, {}), 401);
      expectStatus(await viewer(m, p, {}), 403);
      expectStatus(await a(m, p, {}, { origin: 'https://evil.example' }), 403);
    }
    for (const p of reads) expectStatus(await visitor('GET', p), 401);
    expectStatus(await visitor('GET', '/api/platform/health'), 401);
    expectStatus(await visitor('PATCH', '/api/platform/switches', {}), 401);
  });

  await check('notes and tasks stay inside the company', async () => {
    expectStatus(await a('POST', '/api/app/notes', { prospectId: acme.id, body: 'Owner is friendly' }), 200);
    const note = (await details(acme.id)).notes[0];
    expectStatus(await b('POST', '/api/app/notes', { prospectId: acme.id, body: 'Planted' }), 404);
    expectStatus(await b('DELETE', '/api/app/notes', { id: note.id }), 404);
    expectStatus(await member('DELETE', '/api/app/notes', { id: note.id }), 403);
    expectStatus(await a('POST', '/api/app/tasks', { prospectId: acme.id, title: 'Call them', due_on: '2026-02-30x' }), 400);
    expectStatus(await a('POST', '/api/app/tasks', { prospectId: acme.id, title: 'Call them', assigned_to: bOwner }), 400);
    expectStatus(await b('POST', '/api/app/tasks', { prospectId: acme.id, title: 'Planted' }), 404);
    const task = await a('POST', '/api/app/tasks', { prospectId: acme.id, title: 'Call them', due_on: '2026-01-05', assigned_to: aMember });
    expectStatus(task, 200);
    expectStatus(await a('POST', '/api/app/tasks', { prospectId: acme.id, title: 'No date' }), 200);
    assert.deepEqual((await a('GET', '/api/app/tasks')).body.tasks.map((t) => t.title), ['Call them', 'No date']);
    assert.equal((await member('GET', '/api/app/tasks?mine=1')).body.tasks.length, 1);
    assert.deepEqual((await b('GET', '/api/app/tasks')).body.tasks, []);
    expectStatus(await b('PATCH', '/api/app/tasks', { id: task.body.id, done: true }), 404);
    expectStatus(await b('DELETE', '/api/app/tasks', { id: task.body.id }), 404);
    expectStatus(await member('PATCH', '/api/app/tasks', { id: task.body.id, done: true }), 200);
    assert.equal((await a('GET', '/api/app/tasks')).body.tasks.length, 1);
  });

  await check('tags, owners and saved views filter only own prospects', async () => {
    const bulk = (call, over) => call('POST', '/api/app/prospects/bulk', { ids: [acme.id, zed.id], ...over });
    expectStatus(await bulk(a, { addTag: 'Hot Lead' }), 200);
    expectStatus(await bulk(a, { addTag: 'Hot Lead' }), 200);
    assert.deepEqual((await details(acme.id)).prospect.tags, ['hot lead']);
    expectStatus(await bulk(a, { addTag: '"]},' }), 400);
    expectStatus(await bulk(b, { addTag: 'mine' }), 404);
    expectStatus(await bulk(a, { assignTo: bOwner }), 400);
    expectStatus(await bulk(b, { assignTo: bOwner }), 404);
    expectStatus(await a('POST', '/api/app/prospects/bulk', { ids: [acme.id], assignTo: aMember }), 200);
    assert.equal((await list(a, '?tag=hot%20lead')).total, 2);
    assert.equal((await list(a, '?tag=hot')).total, 0);
    assert.equal((await list(member, '?owner=me')).total, 1);
    assert.equal((await list(a, '?owner=none')).total, 3);
    assert.equal((await list(b, '?tag=hot%20lead')).total, 0);
    expectStatus(await bulk(a, { removeTag: 'hot lead' }), 200);
    assert.equal((await list(a, '?tag=hot%20lead')).total, 0);
    const view = await a('POST', '/api/app/views', { name: 'Houston', filters: { q: 'houston', evil: 'x' } });
    expectStatus(view, 200);
    assert.deepEqual((await a('GET', '/api/app/views')).body.views[0].filters, { q: 'houston' });
    assert.equal((await a('POST', '/api/app/views', { name: 'Houston', filters: { status: 'new' } })).body.id, view.body.id);
    assert.deepEqual((await b('GET', '/api/app/views')).body, { views: [], tags: [], people: [{ id: bOwner, name: 'Beta owner' }] });
    await b('DELETE', '/api/app/views', { id: view.body.id });
    assert.equal((await a('GET', '/api/app/views')).body.views.length, 1);
  });

  await check('a run can be stopped, frees its checks, and the switch holds work back', async () => {
    expectStatus(await staff('PATCH', '/api/platform/switches', { name: 'checks', paused: true, reason: 'Testing the switch', by: 'Test Person' }, STAFF), 200);
    const refused = await a('POST', '/api/app/audits', { ids: [acme.id] });
    expectStatus(refused, 503);
    assert.match(refused.body.error, /paused by MTK/);
    // Queued behind the switch, so nothing can start it before it is stopped.
    const { rows } = await db.query("select start_check_run((select id from tenants where name = 'Alpha'), null, $1, 500, 'Stopped run') r", [JSON.stringify([acme.id, zed.id])]);
    assert.equal(rows[0].r.queued, 2);
    await staff('GET', '/api/cron/minute', undefined, CRON);
    const run = (await a('GET', '/api/app/runs')).body.runs[0];
    assert.deepEqual([run.total, run.waiting, run.done], [2, 2, 0]);
    assert.deepEqual((await b('GET', '/api/app/runs')).body.runs, []);
    expectStatus(await b('DELETE', '/api/app/runs', { id: run.id }), 404);
    expectStatus(await a('DELETE', '/api/app/runs', { id: run.id }), 200);
    expectStatus(await a('DELETE', '/api/app/runs', { id: run.id }), 404);
    assert.equal(await count("jobs where kind = 'audit' and status = 'pending'"), 0);
    assert.equal((await a('GET', '/api/app/audits')).body.used, 0);
    expectStatus(await staff('PATCH', '/api/platform/switches', { name: 'checks', paused: false, reason: 'Done testing', by: 'Test Person' }, STAFF), 200);
    const again = await a('POST', '/api/app/audits', { unchecked: true });
    assert.equal(again.body.queued, 4);
    await until('checks', async () => (await a('GET', '/api/app/audits')).body.waiting === 0);
    assert.equal((await a('GET', '/api/app/runs')).body.runs[0].done, 4);
    await db.query("update audits set status = 'failed' where prospect_id = $1 and run_id = $2", [acme.id, again.body.runId]);
    expectStatus(await b('POST', '/api/app/runs', { retry: again.body.runId }), 404);
    assert.equal((await a('POST', '/api/app/runs', { retry: again.body.runId })).body.queued, 1);
    await until('second try', async () => (await a('GET', '/api/app/audits')).body.waiting === 0);
    assert.equal((await list(a, '?queue=1')).total, 4);
  });

  await check('editing details updates the score, and a new website clears the check', async () => {
    const p = (await details(quiet.id)).prospect;
    const body = { id: quiet.id, name: 'Quiet Shop', phone: '', email: 'q@quiet.example.com', website: '', industry: 'Handyman', address: '', city: 'Houston', region: '', country: 'US' };
    expectStatus(await b('PUT', '/api/app/prospects', body), 404);
    expectStatus(await a('PUT', '/api/app/prospects', { ...body, name: ' ' }), 400);
    expectStatus(await a('PUT', '/api/app/prospects', { ...body, phone: '12' }), 400);
    expectStatus(await a('PUT', '/api/app/prospects', body), 200);
    const less = (await details(quiet.id)).prospect;
    assert.equal(less.phone_e164, null);
    assert.ok(less.score_detail.reach < p.score_detail.reach);
    const moved = await a('PUT', '/api/app/prospects', { ...body, website: 'quiet.example.com', phone: '713-555-0144' });
    assert.equal(moved.body.checkAgain, true);
    const after = (await details(quiet.id)).prospect;
    assert.deepEqual([after.opportunity, after.audited_at, after.website], [null, null, 'https://quiet.example.com/']);
    expectStatus(await a('PUT', '/api/app/prospects', { ...body, phone: '713-555-0144' }), 200);
  });

  await check('merging moves history, fills gaps and needs the right to delete', async () => {
    expectStatus(await a('POST', '/api/app/notes', { prospectId: twin.id, body: 'From the twin' }), 200);
    const similar = (await a('GET', `/api/app/prospects/merge?id=${acme.id}`)).body.similar;
    assert.deepEqual(similar.map((x) => x.id), [twin.id]);
    expectStatus(await b('GET', `/api/app/prospects/merge?id=${acme.id}`), 404);
    expectStatus(await member('POST', '/api/app/prospects/merge', { keep: acme.id, drop: twin.id }), 403);
    expectStatus(await b('POST', '/api/app/prospects/merge', { keep: acme.id, drop: twin.id }), 404);
    const other = (await b('POST', IMPORT, importBody('name,city\nBeta Only,Reno', false))) && (await get('beta only', b));
    expectStatus(await a('POST', '/api/app/prospects/merge', { keep: acme.id, drop: other.id }), 404);
    expectStatus(await a('POST', '/api/app/prospects/merge', { keep: acme.id, drop: acme.id }), 400);
    expectStatus(await a('POST', '/api/app/prospects/merge', { keep: acme.id, drop: twin.id }), 200);
    const d = await details(acme.id);
    assert.ok(d.notes.some((n) => n.body === 'From the twin'));
    assert.equal((await list(a, '?q=acme')).total, 1);
  });

  let proposal;
  await check('proposals keep to agreed prices and need an approval of the version that was read', async () => {
    expectStatus(await a('POST', '/api/app/offers', { name: 'Bad', description: 'Prices upside down.', trades: [], countries: [], price_min: 900, price_max: 100, currency: 'USD' }), 400);
    expectStatus(await a('POST', '/api/app/offers', { name: 'Websites', description: 'A five page website.', trades: [], countries: [], price_min: 50000, price_max: 90000, currency: 'USD' }), 200);
    const offer = (await a('GET', '/api/app/offers')).body.offers[0];
    expectStatus(await a('POST', '/api/app/proposals', { prospectId: acme.id }), 409);
    expectStatus(await a('POST', '/api/app/reviews', { prospectId: acme.id, decision: 'accept', reason: 'good_fit' }), 200);
    expectStatus(await b('POST', '/api/app/proposals', { prospectId: acme.id }), 404);
    proposal = (await member('POST', '/api/app/proposals', { prospectId: acme.id })).body.id;
    const content = (amount) => ({ title: 'A website for Acme', intro: 'You have no website that we know of.', next_step: 'Reply to agree a date.', currency: 'USD', valid_until: null, items: [{ text: 'Build five pages', offer_id: offer.id, price: amount }] });
    const act = (call, version, action, extra = {}) => call('PATCH', '/api/app/proposals', { id: proposal, version, action, ...extra });
    expectStatus(await act(member, 1, 'ask'), 400); // still empty
    expectStatus(await act(member, 1, 'save', { content: content(10) }), 400);
    expectStatus(await act(b, 1, 'save', { content: content(60000) }), 404);
    expectStatus(await act(member, 1, 'save', { content: content(60000) }), 200);
    expectStatus(await act(member, 1, 'save', { content: content(70000) }), 409); // someone else's newer version
    expectStatus(await act(member, 2, 'approve'), 403);
    expectStatus(await act(member, 2, 'ask'), 200);
    expectStatus(await act(a, 1, 'approve'), 409);
    assert.match((await a('GET', `/app/proposals/${proposal}/print`)).body, /Draft, not approved/);
    expectStatus(await act(a, 2, 'approve'), 200);
    assert.ok(!(await a('GET', `/app/proposals/${proposal}/print`)).body.includes('Draft, not approved'));
    expectStatus(await member('DELETE', '/api/app/proposals', { id: proposal }), 403);
    expectStatus(await act(member, 2, 'save', { content: content(65000) }), 200);
    assert.equal((await db.query('select state, approved_by from proposals')).rows[0].state, 'draft'); // an edit ends the approval
    expectStatus(await b('GET', `/app/proposals/${proposal}`), 404);
    expectStatus(await b('GET', `/app/proposals/${proposal}/print`), 404);
    expectStatus(await b('DELETE', '/api/app/proposals', { id: proposal }), 404);
  });

  await check('opening a decision again needs a reason, which is kept', async () => {
    expectStatus(await a('PATCH', '/api/app/prospects', { id: acme.id, status: 'review' }), 400);
    expectStatus(await a('PATCH', '/api/app/prospects', { id: acme.id, status: 'review', reason: 'Wrong person clicked' }), 200);
    assert.ok((await details(acme.id)).notes.some((n) => /Wrong person clicked/.test(n.body)));
    expectStatus(await a('POST', '/api/app/reviews', { prospectId: acme.id, decision: 'accept', reason: 'good_fit' }), 200);
  });

  await check('a CRM can report stages, once each, only for what it was sent', async () => {
    const made = await a('POST', '/api/app/connections', { kind: 'webhook', name: 'Our CRM', url: 'https://crm.example.com/hook' });
    const other = await b('POST', '/api/app/connections', { kind: 'webhook', name: 'Beta CRM', url: 'https://crm.example.com/hook' });
    const event = (over = {}) => ({ eventId: 'e1', prospectId: acme.id, stage: 'negotiation', occurredAt: '2026-12-20T10:00:00Z', ...over });
    const report = (body, { id = made.body.id, secret = made.body.signingSecret, age = 0 } = {}) => {
      const text = JSON.stringify(body);
      const t = Math.floor(Date.now() / 1000) - age;
      return client()('POST', `/api/crm/events/${id}`, body, { 'x-mtk-signature': `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${text}`).digest('hex')}`, origin: 'https://crm.example.com' });
    };
    expectStatus(await report(event()), 404); // never sent
    await db.query("insert into deliveries (tenant_id, connection_id, prospect_id, status, payload) values ((select id from tenants where name = 'Alpha'), $1, $2, 'sent', '{}')", [made.body.id, acme.id]);
    expectStatus(await report(event(), { secret: 'wrong-secret-wrong-secret' }), 401);
    expectStatus(await report(event(), { age: 900 }), 401);
    expectStatus(await report(event(), { id: '00000000-0000-4000-8000-000000000000' }), 401);
    expectStatus(await report(event(), { id: 'nonsense' }), 401);
    expectStatus(await report(event(), { id: other.body.id, secret: other.body.signingSecret }), 404); // B cannot touch A's prospect
    expectStatus(await report(event({ stage: 'invented' })), 400);
    expectStatus(await report(event({ occurredAt: '2099-01-01T00:00:00Z' })), 400);
    assert.equal((await report(event())).body.repeat, false);
    assert.equal((await report(event())).body.repeat, true);
    expectStatus(await report(event({ eventId: 'e0', stage: 'contacted', occurredAt: '2026-12-01T10:00:00Z' })), 200); // late news changes nothing
    const p = (await details(acme.id)).prospect;
    assert.deepEqual([p.crm_stage, p.outcome], ['negotiation', 'meeting']);
    expectStatus(await a('PATCH', '/api/app/prospects', { id: acme.id, outcome: 'won' }), 409);
    expectStatus(await report(event({ eventId: 'e2', stage: 'won', occurredAt: '2026-12-21T10:00:00Z' })), 200);
    assert.equal((await details(acme.id)).prospect.outcome, 'won');
  });

  await check('a send needs the preview it was read from', async () => {
    expectStatus(await a('POST', '/api/app/reviews', { prospectId: quiet.id, decision: 'accept', reason: 'good_fit' }), 200);
    const connectionId = (await a('GET', '/api/app/connections')).body.connections[0].id;
    await db.query("update connections set url = 'https://127.0.0.1/hook'");
    const send = (extra) => a('POST', '/api/app/deliveries', { prospectId: quiet.id, connectionId, ...extra });
    const preview = (await send({ dryRun: true })).body;
    expectStatus(await send({}), 409);
    expectStatus(await a('PUT', '/api/app/prospects', { id: quiet.id, name: 'Quiet Shop Two', phone: '713-555-0144', email: 'q@quiet.example.com', website: '', industry: 'Handyman', address: '', city: 'Houston', region: '', country: 'US' }), 200);
    expectStatus(await send({ hash: preview.hash, sendId: preview.sendId }), 409); // changed since
    const fresh = (await send({ dryRun: true })).body;
    expectStatus(await send({ hash: fresh.hash, sendId: fresh.sendId }), 200);
    await until('send', async () => (await details(quiet.id)).deliveries[0]?.status === 'failed');
  });

  await check('asked not to be contacted outlives the record, in one company only', async () => {
    expectStatus(await a('POST', '/api/app/reviews', { prospectId: quiet.id, decision: 'reject', reason: 'no_contact' }), 200);
    const stored = JSON.stringify((await db.query('select * from suppressions')).rows);
    assert.ok(!/5550144|quiet/i.test(stored), 'only hashes are kept');
    expectStatus(await a('DELETE', '/api/app/prospects', { id: quiet.id }), 200);
    const sameEmail = 'name,phone,email,city\nAnother Name,713-555-0199,Q@quiet.example.com,Reno';
    const back = await a('POST', IMPORT, importBody(sameEmail, true));
    assert.deepEqual([back.body.created, back.body.suppressed], [0, 1]);
    assert.equal((await b('POST', IMPORT, importBody(sameEmail, true))).body.created, 1);
    // A record that slipped in under another name cannot be accepted, drafted or merged free.
    expectStatus(await a('POST', IMPORT, importBody('name,phone,city\nSneaky,713-555-0177,Reno', false)), 200);
    const sneaky = await get('sneaky');
    expectStatus(await a('PUT', '/api/app/prospects', { id: sneaky.id, name: 'Sneaky', phone: '713-555-0144', city: 'Reno', country: 'US' }), 200);
    expectStatus(await a('POST', '/api/app/reviews', { prospectId: sneaky.id, decision: 'accept', reason: 'good_fit' }), 409);
    assert.equal((await details(sneaky.id)).suppressed, true);
    expectStatus(await a('POST', '/api/app/prospects/merge', { keep: zed.id, drop: sneaky.id }), 200);
    const merged = await details(zed.id);
    assert.deepEqual([merged.suppressed, merged.prospect.status], [true, 'rejected']);
  });

  await check('repeating searches run daily, add only what is new, and stay inside the company', async () => {
    const search = { country: 'US', city: 'houston', trade: 'plumbing', every_days: 7 };
    expectStatus(await a('POST', '/api/app/searches', search), 400); // not confirmed
    const made = await a('POST', '/api/app/searches', { ...search, rightsConfirmed: true });
    expectStatus(made, 200);
    assert.deepEqual((await b('GET', '/api/app/searches')).body.searches, []);
    expectStatus(await b('PATCH', '/api/app/searches', { id: made.body.id, paused: true }), 404);
    await b('DELETE', '/api/app/searches', { id: made.body.id });
    const daily = () => staff('GET', '/api/cron/daily', undefined, CRON);
    assert.equal((await daily()).body.searches, 1);
    assert.equal((await daily()).body.searches, 0);
    expectStatus(await staff('GET', '/api/cron/minute', undefined, CRON), 200);
    await until('search', async () => (await a('GET', '/api/app/runs')).body.runs[0].state === 'succeeded');
    const run = (await a('GET', '/api/app/runs')).body.runs[0];
    assert.deepEqual([run.found, run.added], [2, 1]);
    assert.equal((await list(a, '?q=fresh')).total, 1);
    assert.equal((await list(b, '?q=fresh')).total, 0);
    const once = await a('POST', '/api/app/discover', { country: 'US', city: 'houston', trade: 'plumbing' });
    assert.equal(once.body.count, 2);
    expectStatus(await a('PATCH', '/api/app/searches', { id: made.body.id, paused: true }), 200);
    await db.query('update searches set next_run_at = now()');
    assert.equal((await daily()).body.searches, 0);
  });

  await check('a licensed list is deleted after its last day, and merging does not keep its details', async () => {
    const licensed = (csv, rightsUntil) => a('POST', IMPORT, importBody(csv, false, { sourceKind: 'licensed', rightsUntil }));
    expectStatus(await licensed('name,city\nLate List,Reno', '2020-01-01'), 400);
    expectStatus(await licensed('name,phone,city\nBought One,713-555-0155,Reno\nBought Two,713-555-0156,Reno', '2099-01-01'), 200);
    expectStatus(await a('POST', IMPORT, importBody('name,city\nOwn Record,Reno', false)), 200);
    const [own, bought] = [await get('own record'), await get('bought one')];
    assert.equal((await details(bought.id)).prospect.imports.rights_until, '2099-01-01');
    assert.equal((await details(own.id)).prospect.imports.rights_until, null);
    expectStatus(await a('POST', '/api/app/prospects/merge', { keep: own.id, drop: bought.id }), 200);
    assert.equal((await details(own.id)).prospect.phone_e164, null);
    await db.query("update imports set rights_until = '2020-01-01' where rights_until is not null");
    assert.equal((await staff('GET', '/api/cron/daily', undefined, CRON)).body.expired, 1);
    assert.equal((await list(a, '?q=bought')).total, 0);
    assert.equal((await list(a, '?q=own%20record')).total, 1);
  });

  await check('every new page opens and shows no other company', async () => {
    for (const path of ['/app', '/app?days=7', '/app/review', '/app/tasks', '/app/runs', '/app/proposals', '/app/concepts', '/app/sends', '/app/prospects', `/app/prospects/${acme.id}`, `/app/proposals/${proposal}`]) expectStatus(await a('GET', path), 200);
    for (const path of ['/app', '/app/proposals', '/app/sends', '/app/concepts']) {
      const res = await b('GET', path);
      expectStatus(res, 200);
      assert.ok(!/Acme|Alpha/.test(res.body), `${path} shows company A`);
    }
    expectStatus(await viewer('GET', '/app'), 200);
    assert.match((await viewer('GET', '/app/settings')).location, /denied=1/);
    for (const path of ['/pricing', '/security', '/help']) expectStatus(await client()('GET', path), 200);
  });

  await check('staff see health in totals, never prospects', async () => {
    const res = await staff('GET', '/api/platform/health', undefined, STAFF);
    expectStatus(res, 200);
    assert.equal(res.body.companies.length, 2);
    assert.equal(res.body.queue.stuck, 0);
    assert.ok(!JSON.stringify(res.body).includes('Acme'));
    expectStatus(await staff('PATCH', '/api/platform/switches', { name: 'everything', paused: true, reason: 'No such switch', by: 'Test Person' }, STAFF), 400);
  });

  await check('required two-step sign-in closes everything but setting it up', async () => {
    const settings = { name: 'Alpha', country: 'US', require_two_step: true };
    expectStatus(await a('PATCH', '/api/app/settings', settings), 409); // the owner first
    const { secret } = (await a('POST', '/api/app/security/totp', { action: 'start' })).body;
    expectStatus(await a('POST', '/api/app/security/totp', { action: 'enable', secret, code: totp(secret), password: PASSWORD }), 200);
    expectStatus(await member('PATCH', '/api/app/settings', settings), 403);
    expectStatus(await a('PATCH', '/api/app/settings', settings), 200);
    expectStatus(await member('GET', '/api/app/prospects'), 403);
    assert.match((await member('GET', '/app/prospects')).location, /account\?setup=1/);
    expectStatus(await member('GET', '/app/account'), 200);
    assert.ok(!(await member('GET', '/app')).body.includes('Needs your attention'));
    const own = (await member('POST', '/api/app/security/totp', { action: 'start' })).body.secret;
    expectStatus(await member('POST', '/api/app/security/totp', { action: 'enable', secret: own, code: totp(own), password: PASSWORD }), 200);
    expectStatus(await member('GET', '/api/app/prospects'), 200);
    expectStatus(await member('POST', '/api/app/security/totp', { action: 'disable', code: totp(own, Date.now() + 30_000), password: PASSWORD }), 409);
  });
});
osm.close();
