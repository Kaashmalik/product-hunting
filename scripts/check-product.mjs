// Checks, scores, reviews, CRM sends, AI drafts, concept pages and billing, over HTTP with two
// companies. Touches nothing outside this computer: prospects have no website, the CRM address
// is one the app refuses to open, and a local server stands in for the AI service.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { expectStatus, IMPORT, importBody, list, signup, withApp, staffOwner } from './harness.mjs';

let aiCalls = 0;
let lastPrompt = '';
let aiReply = () => ({ stop_reason: 'end_turn', draft: null });
const ai = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  aiCalls += 1;
  lastPrompt = JSON.parse(Buffer.concat(chunks).toString()).messages[0].content;
  const { status = 200, stop_reason, draft } = aiReply();
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(
    JSON.stringify(
      status === 200
        ? { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason, stop_sequence: null, content: draft ? [{ type: 'text', text: JSON.stringify(draft) }] : [], usage: { input_tokens: 1000, output_tokens: 500 } }
        : { type: 'error', error: { type: 'overloaded_error', message: 'busy' } },
    ),
  );
});
await new Promise((r) => ai.listen(0, '127.0.0.1', r));

const until = async (what, fn) => {
  for (let i = 0; i < 100; i += 1) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out: ${what}`);
};
const CRON = { authorization: 'Bearer cron-secret-for-checks' };

await withApp(
  'product',
  { ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: `http://127.0.0.1:${ai.address().port}`, CRON_SECRET: 'cron-secret-for-checks' },
  async ({ db, client, check }) => {
    const [a, b, staff] = [client(), client(), client()];
    expectStatus(await signup(a, 'Alpha', 'alpha@example.com'), 200);
    expectStatus(await signup(b, 'Beta', 'beta@example.com'), 200);
    const csv = ['name,phone,email,industry,city,country', 'Acme Handyman,713-555-0142,acme.checks@gmail.com,Handyman,Houston,US', 'Zed Repairs,713-555-0143,,Handyman,Houston,US', 'Lahore Pharmacy,0300 1234567,,Pharmacy,Lahore,PK', '=HYPERLINK(1),713-555-0144,,Handyman,Houston,US'].join('\n');
    expectStatus(await a('POST', IMPORT, importBody(csv, false)), 200);
    const find = async (q) => (await list(a, `?q=${q}`)).prospects[0];
    const acme = await find('acme');
    const zed = await find('zed');
    const details = async (id, call = a) => call('GET', `/api/app/prospects/details?id=${id}`);
    const tenantId = async (name) => (await db.query('select id from tenants where name = $1', [name])).rows[0].id;
    const [alpha, beta] = [await tenantId('Alpha'), await tenantId('Beta')];

    await check('website checks run in the background and give a score with reasons', async () => {
      const res = await a('POST', '/api/app/audits', { unchecked: true });
      expectStatus(res, 200);
      assert.equal(res.body.queued, 4);
      await until('checks', async () => (await a('GET', '/api/app/audits')).body.waiting === 0);
      const d = (await details(acme.id)).body;
      assert.equal(d.audit.outcome, 'unlisted');
      assert.deepEqual([d.prospect.opportunity, d.prospect.confidence], [null, 0], 'an empty website field is not an opportunity');
      // A draft has nothing true to say yet, and must not cost anything.
      expectStatus(await a('POST', '/api/app/offers', { name: 'Later', description: 'Not for them.', trades: ['food'], countries: ['US'] }), 200);
      expectStatus(await a('POST', '/api/app/drafts', { prospectId: acme.id }), 409);
      assert.equal((await db.query('select count(*)::int n from ai_runs')).rows[0].n, 0);
      await a('DELETE', '/api/app/offers', { id: (await a('GET', '/api/app/offers')).body.offers[0].id });
      const pk = await find('lahore');
      for (const p of [acme, pk]) expectStatus(await a('POST', '/api/app/prospects/search', { prospectId: p.id, places: ['web', 'directory'], result: 'none' }), 200);
      const after = (await details(acme.id)).body;
      assert.equal(after.audit.outcome, 'no_website');
      assert.ok(after.prospect.opportunity > 70);
      assert.ok(after.prospect.score_detail.unknowns.length > 0);
      assert.ok((await find('lahore')).opportunity < after.prospect.opportunity, 'no website counts for less in Pakistan');
      expectStatus(await a('POST', '/api/app/audits', { unchecked: true }), 400);
    });
    await check('the monthly check limit holds, also for requests at the same moment', async () => {
      const ids = JSON.stringify([acme.id, zed.id]);
      const run = () => db.query('select enqueue_audits($1, null, $2, 5) r', [alpha, ids]).then((r) => r.rows[0].r);
      const both = await Promise.all([run(), run()]);
      assert.equal(both[0].queued + both[1].queued, 1);
      expectStatus(await staff('GET', '/api/cron/minute', undefined, CRON), 200);
      await until('cron check', async () => (await a('GET', '/api/app/audits')).body.waiting === 0);
    });
    await check('offers change the fit of every score', async () => {
      const before = (await details(acme.id)).body.prospect.opportunity;
      expectStatus(await a('POST', '/api/app/offers', { name: 'Websites', description: 'A five page website for $900.', trades: ['handyman'], countries: ['US'] }), 200);
      await until('rescore', async () => (await details(acme.id)).body.prospect.opportunity > before);
      assert.deepEqual((await b('GET', '/api/app/offers')).body.offers, []);
      const offer = (await a('GET', '/api/app/offers')).body.offers[0];
      expectStatus(await b('PATCH', '/api/app/offers', { ...offer, name: 'Taken' }), 404);
      expectStatus(await b('DELETE', '/api/app/offers', { id: offer.id }), 200);
      assert.equal((await a('GET', '/api/app/offers')).body.offers.length, 1);
    });

    const good = (over = {}) => ({
      summary: 'They have no website in our list.',
      offer_id: null,
      subject: 'A website for Acme Handyman',
      message: [
        { kind: 'fact', text: 'We could not find a website for you.', evidence: ['no-website'] },
        { kind: 'offer', text: 'We build five page websites for $900.', evidence: [] },
        { kind: 'ask', text: 'Would that help?', evidence: [] },
      ],
      proposal: { title: 'A first website', items: [{ text: 'Build a website.', evidence: ['no-website'] }], next_step: 'Reply to this message.' },
      unsure: ['Whether they have a website already.'],
      ...over,
    });
    const spend = async () => Number((await db.query('select coalesce(sum(cost_micros), 0)::text n from ai_runs')).rows[0].n);
    const write = () => a('POST', '/api/app/drafts', { prospectId: acme.id });
    await check('an AI draft backed by evidence is kept and its real cost recorded', async () => {
      aiReply = () => ({ stop_reason: 'end_turn', draft: good() });
      expectStatus(await write(), 200);
      assert.equal((await details(acme.id)).body.drafts.length, 1);
      assert.equal(await spend(), 1000 * 4 + 500 * 20);
      assert.match(lastPrompt, /no-website/);
      expectStatus(await b('POST', '/api/app/drafts', { prospectId: acme.id }), 404);
    });
    await check('invented facts, refusals and outages never become a draft', async () => {
      // Digits inside a random id are not evidence for "40%".
      await db.query("update offers set id = '40a40a40-a40a-4a40-8a40-a40a40a40a40' where tenant_id = $1", [alpha]);
      for (const reply of [
        { stop_reason: 'end_turn', draft: good({ summary: 'They lose 40% of customers.' }) },
        { stop_reason: 'end_turn', draft: good({ message: [{ kind: 'fact', text: 'Your site is slow.', evidence: [] }] }) },
        { stop_reason: 'end_turn', draft: good({ message: [{ kind: 'fact', text: 'Your site is slow.', evidence: ['made-up'] }] }) },
        { stop_reason: 'end_turn', draft: good({ offer_id: beta }) },
        { stop_reason: 'refusal', draft: null },
        { stop_reason: 'max_tokens', draft: good() },
      ]) {
        aiReply = () => reply;
        expectStatus(await write(), 422);
      }
      const before = await spend();
      aiReply = () => ({ status: 529 });
      expectStatus(await write(), 422);
      assert.equal(await spend(), before, 'a refused call costs nothing');
      assert.equal((await details(acme.id)).body.drafts.length, 1);
    });
    await check('spending limits stop the call before it is made', async () => {
      await db.query("delete from rate_limits");
      expectStatus(await a('PATCH', '/api/app/settings', { name: 'Alpha', country: 'US', ai_daily_cents: 1, ai_monthly_cents: 2500 }), 200);
      const calls = aiCalls;
      const res = await write();
      expectStatus(res, 422);
      assert.match(res.body.error, /Today/);
      assert.equal(aiCalls, calls);
      const reserve = () => db.query("select reserve_ai($1, null, null, 'm', 900000, 100, 1000000) r", [beta]).then((r) => r.rows[0].r);
      const both = await Promise.all([reserve(), reserve()]);
      assert.equal(both.filter((x) => x.id).length, 1, 'two calls at once cannot pass the platform limit together');
    });

    const connection = await a('POST', '/api/app/connections', { kind: 'webhook', name: 'Our CRM', url: 'https://crm.example.com/hook' });
    await check('connections keep their secret and refuse private addresses', async () => {
      expectStatus(connection, 200);
      assert.ok(connection.body.signingSecret.length > 30);
      for (const url of ['http://crm.example.com', 'https://127.0.0.1/x', 'https://localhost/x', 'https://crm.example.com:8443/', 'nonsense']) expectStatus(await a('POST', '/api/app/connections', { kind: 'webhook', name: 'Bad', url }), 400);
      const seen = JSON.stringify([(await a('GET', '/api/app/connections')).body, (await details(acme.id)).body]);
      assert.ok(!seen.includes(connection.body.signingSecret) && !seen.includes('secret_enc'));
      assert.deepEqual(Object.keys((await details(acme.id)).body.connections[0]).sort(), ['id', 'kind', 'name']); // the address stays in Settings
      const stored = (await db.query('select secret_enc from connections')).rows[0].secret_enc;
      assert.ok(!stored.includes(connection.body.signingSecret));
      assert.deepEqual((await b('GET', '/api/app/connections')).body.connections, []);
    });
    await check('nothing is sent to the MTK CRM while that is turned off', async () => {
      const crm = await a('POST', '/api/app/connections', { kind: 'mtk_crm', name: 'MTK CRM', url: 'https://crm.example.com', token: `mtkpa_00000000-0000-4000-8000-000000000001.${'k'.repeat(43)}` });
      expectStatus(crm, 200);
      await db.query("update prospects set status = 'qualified' where id = $1", [acme.id]);
      const to = (over) => a('POST', '/api/app/deliveries', { prospectId: acme.id, connectionId: crm.body.id, ...over });
      const { hash, sendId } = (await to({ dryRun: true })).body;
      const refused = await to({ hash, sendId });
      expectStatus(refused, 503);
      assert.match(refused.body.error, /turned off/);
      assert.equal((await db.query('select count(*)::int n from deliveries')).rows[0].n, 0);
      // One that was already waiting does not leave either.
      await db.query("insert into deliveries (id, tenant_id, connection_id, prospect_id, payload) values ($1, $2, $3, $4, '{}')", [sendId, alpha, crm.body.id, acme.id]);
      await db.query("insert into jobs (tenant_id, kind, target_id) values ($1, 'delivery', $2)", [alpha, sendId]);
      expectStatus(await staff('GET', '/api/cron/minute', undefined, CRON), 200);
      const [row] = (await db.query('select status, message from deliveries')).rows;
      assert.equal(row.status, 'failed');
      assert.match(row.message, /turned off/);
      expectStatus(await a('DELETE', '/api/app/connections', { id: crm.body.id }), 200);
      await db.query("delete from jobs where kind = 'delivery'");
      await db.query("update prospects set status = 'new' where id = $1", [acme.id]);
    });
    const send = (call, over = {}) => call('POST', '/api/app/deliveries', { prospectId: acme.id, connectionId: connection.body.id, ...over });
    await check('only accepted prospects can be sent, once, with a preview', async () => {
      expectStatus(await send(a), 409);
      expectStatus(await a('POST', '/api/app/reviews', { prospectId: acme.id, decision: 'accept' }), 400);
      expectStatus(await b('POST', '/api/app/reviews', { prospectId: acme.id, decision: 'accept', reason: 'good_fit' }), 404);
      expectStatus(await a('POST', '/api/app/reviews', { prospectId: acme.id, decision: 'accept', reason: 'good_fit' }), 200);
      const preview = await send(a, { dryRun: true });
      assert.equal(preview.body.payload.prospect.name, 'Acme Handyman');
      assert.equal((await db.query('select count(*)::int n from deliveries')).rows[0].n, 0);
      expectStatus(await send(b), 404);
      // Point the saved address at this computer: the app must refuse to open it.
      await db.query("update connections set url = 'https://127.0.0.1/hook'");
      const seen = { hash: preview.body.hash, sendId: preview.body.sendId };
      const both = await Promise.all([send(a, seen), send(a, seen)]);
      assert.deepEqual(both.map((x) => x.status).sort(), [200, 409]);
      await until('delivery', async () => (await details(acme.id)).body.deliveries[0].status === 'failed');
      assert.equal((await db.query("select count(*)::int n from jobs where kind = 'delivery'")).rows[0].n, 1);
      await db.query("update deliveries set status = 'sent'");
      expectStatus(await send(a), 409);
    });
    await check('someone who asked not to be contacted stays rejected', async () => {
      expectStatus(await a('POST', '/api/app/reviews', { prospectId: zed.id, decision: 'reject', reason: 'no_contact' }), 200);
      expectStatus(await a('PATCH', '/api/app/prospects', { id: zed.id, status: 'review' }), 409);
      expectStatus(await a('POST', '/api/app/reviews', { prospectId: zed.id, decision: 'accept', reason: 'good_fit' }), 409);
      expectStatus(await a('PATCH', '/api/app/prospects', { id: zed.id, outcome: 'contacted' }), 404);
      expectStatus(await a('PATCH', '/api/app/prospects', { id: acme.id, outcome: 'won' }), 200);
      expectStatus(await a('GET', '/app/results'), 200);
    });

    await check('concept pages are private, labelled and can be turned off', async () => {
      const page = { prospectId: acme.id, headline: 'Repairs <script>alert(1)</script>', intro: 'Small repairs done well.', button: 'Get a quote', look: 'brick', services: [{ title: 'Doors', text: 'Doors fixed and hung.' }] };
      expectStatus(await a('POST', '/api/app/concepts', { ...page, prospectId: zed.id }), 409);
      expectStatus(await b('POST', '/api/app/concepts', page), 404);
      const made = await a('POST', '/api/app/concepts', page);
      expectStatus(made, 200);
      const shown = await client()('GET', made.body.path);
      expectStatus(shown, 200);
      assert.match(shown.body, /not the official website/);
      assert.match(shown.body, /noindex/);
      assert.ok(!shown.body.includes('<script>alert(1)') && !shown.body.includes('<form'));
      expectStatus(await client()('GET', `/c/${'x'.repeat(43)}`), 404);
      expectStatus(await b('DELETE', '/api/app/concepts', { id: made.body.id }), 404);
      expectStatus(await a('DELETE', '/api/app/concepts', { id: made.body.id }), 200);
      expectStatus(await client()('GET', made.body.path), 404);
      const second = await a('POST', '/api/app/concepts', page);
      await db.query("update concepts set expires_at = now() - interval '1 minute' where id = $1", [second.body.id]);
      expectStatus(await client()('GET', second.body.path), 404);
    });
    await check('export holds only own rows and no live formulas', async () => {
      const mine = await a('GET', '/api/app/export');
      assert.match(mine.body, /Acme Handyman/);
      assert.match(mine.body, /'=HYPERLINK/);
      assert.ok(!(await b('GET', '/api/app/export')).body.includes('Acme'));
      expectStatus(await details(acme.id, b), 404);
    });

    const mtk = await staffOwner(db, client);
    await check('staff set plans; invoices are made once; late payment pauses new work only', async () => {
      expectStatus(await staff('PATCH', '/api/platform/companies', { id: alpha, plan: 'starter', status: 'active', was: { plan: 'pilot', status: 'pilot' }, reason: 'Testing' }), 401);
      expectStatus(await staff('PATCH', '/api/platform/companies', { id: alpha, plan: 'starter', status: 'active', was: { plan: 'pilot', status: 'pilot' }, reason: 'Testing' }, { authorization: CRON.authorization }), 401);
      expectStatus(await mtk.setPlan(alpha, 'starter', 'active'), 200);
      await db.query("update subscription_periods set started_on = '2020-01-01' where tenant_id = $1", [alpha]);
      for (const invoices of [1, 0]) {
        const res = await staff('GET', '/api/cron/daily', undefined, CRON);
        expectStatus(res, 200);
        assert.equal(res.body.invoices, invoices);
      }
      const invoice = (await db.query('select * from invoices')).rows[0];
      assert.equal(Number(invoice.total), 2900);
      assert.match((await a('GET', '/app/billing')).body, new RegExp(invoice.number));
      assert.ok(!(await b('GET', '/app/billing')).body.includes(invoice.number));
      await db.query("update invoices set created_at = now() - interval '15 days'");
      expectStatus(await staff('GET', '/api/cron/daily', undefined, CRON), 200);
      expectStatus(await a('POST', '/api/app/audits', { ids: [acme.id] }), 402);
      expectStatus(await write(), 402);
      expectStatus(await a('GET', '/api/app/export'), 200);
      expectStatus(await mtk('PATCH', '/api/platform/invoices', { id: invoice.id, action: 'mark_paid', reference: 'Bank 123', reason: 'Seen in the bank' }), 200);
      expectStatus(await a('POST', '/api/app/audits', { ids: [acme.id] }), 200);
      await until('last check', async () => (await a('GET', '/api/app/audits')).body.waiting === 0);
    });
    await check('public pages open without signing in', async () => {
      for (const path of ['/', '/privacy', '/terms', '/bot', '/robots.txt']) expectStatus(await client()('GET', path), 200);
    });
  },
  ['ai draft'],
);
ai.close();
