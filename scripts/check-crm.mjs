// Sending to the MTK CRM and telling each other who asked not to be contacted, over HTTP with two
// companies. A local server stands in for the CRM; nothing leaves this computer.
import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { expectStatus, IMPORT, importBody, list, signup, withApp } from './harness.mjs';

const makeKey = () => ({ id: randomUUID(), secret: randomBytes(32).toString('base64url') });
const text = (k) => `mtkpa_${k.id}.${k.secret}`;
const signed = (secret, body, t = Math.floor(Date.now() / 1000)) => {
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
};
const got = [];
/** What the stand-in answers: an outcome, or { status, body }. */
let answer = (m) => (m.type === 'lead' ? 'saved' : 'marked');
let hold = null;
const crm = createServer(async (req, res) => {
  if (req.url === '/__dns') return res.end();
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks).toString();
  const m = JSON.parse(body);
  got.push({ ...m, host: req.headers.host, url: req.url, key: req.headers['x-mtk-integration'], signature: req.headers['x-mtk-signature'], raw: body });
  if (hold) await hold;
  const a = answer(m);
  res.writeHead(a.status ?? 200, { 'Content-Type': 'application/json' });
  res.end(typeof a === 'string' ? JSON.stringify({ version: 2, outcome: a, reference: m.deliveryId ?? m.noticeId }) : a.body ?? '{}');
});
await new Promise((r) => crm.listen(0, '127.0.0.1', r));
const web = { FAKE_WEB_PORT: String(crm.address().port), FAKE_HTTPS: '1', NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import ${pathToFileURL(new URL('./fake-web.mjs', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')).href}` };
const CRON = { authorization: 'Bearer cron-secret-for-checks' };
const until = async (what, fn) => {
  for (let i = 0; i < 150; i += 1) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out: ${what}`);
};
const leads = () => got.filter((m) => m.type === 'lead');
const marks = () => got.filter((m) => m.type === 'do_not_contact');

/** Two companies with the same businesses, each with its own CRM. */
async function setUp({ db, client }) {
  const [a, b] = [client(), client()];
  const csv = `name,phone,email,city,industry\n${['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Early'].map((n, i) => `${n} Repairs,713-555-02${10 + i},hi@${n.toLowerCase()}.example.com,Houston,Handyman`).join('\n')}`;
  const ids = {};
  for (const [name, call] of [['Alpha', a], ['Beta', b]]) {
    expectStatus(await signup(call, name, `${name.toLowerCase()}@example.com`), 200);
    expectStatus(await call('POST', IMPORT, importBody(csv, false)), 200);
    ids[name] = Object.fromEntries((await list(call)).prospects.map((r) => [r.name.split(' ')[0], r.id]));
  }
  const details = async (id, call = a) => (await call('GET', `/api/app/prospects/details?id=${id}`)).body;
  const accept = async (id, call = a) => expectStatus(await call('POST', '/api/app/reviews', { prospectId: id, decision: 'accept', reason: 'good_fit' }), 200);
  const no = async (id, call = a) => expectStatus(await call('POST', '/api/app/reviews', { prospectId: id, decision: 'reject', reason: 'no_contact' }), 200);
  const send = async (id, connectionId, call = a) => {
    const to = { prospectId: id, connectionId };
    const preview = await call('POST', '/api/app/deliveries', { ...to, dryRun: true });
    return preview.status === 200 ? call('POST', '/api/app/deliveries', { ...to, hash: preview.body.hash, sendId: preview.body.sendId }) : preview;
  };
  const delivery = async (id) => (await db.query('select id, status, message from deliveries where prospect_id = $1', [id])).rows[0];
  const settled = async (id, status) => {
    await until(`${status} ${id}`, async () => (await delivery(id))?.status === status);
    return delivery(id);
  };
  const minute = async () => expectStatus(await client()('GET', '/api/cron/minute', undefined, CRON), 200);
  return { a, b, ids, details, accept, no, send, delivery, settled, minute };
}

await withApp('crm off', { ...web, CRON_SECRET: 'cron-secret-for-checks' }, async (app) => {
  const { a, ids, accept, no, send, minute, details } = await setUp(app);
  await app.check('nothing goes to the MTK CRM until it is turned on, not even queued work', async () => {
    const made = await a('POST', '/api/app/connections', { kind: 'mtk_crm', name: 'MTK CRM', url: 'https://crm.example.com', token: text(makeKey()) });
    expectStatus(made, 200);
    await accept(ids.Alpha.One);
    const refused = await send(ids.Alpha.One, made.body.id);
    expectStatus(refused, 503);
    assert.match(refused.body.error, /turned off/);
    assert.equal((await details(ids.Alpha.One)).mtkCrmOn, false);
    const id = randomUUID();
    const tenant = (await app.db.query("select id from tenants where name = 'Alpha'")).rows[0].id;
    await app.db.query("insert into deliveries (id, tenant_id, connection_id, prospect_id, payload) values ($1, $2, $3, $4, '{}')", [id, tenant, made.body.id, ids.Alpha.One]);
    await app.db.query("insert into jobs (tenant_id, kind, target_id) values ($1, 'delivery', $2)", [tenant, id]);
    await no(ids.Alpha.Two);
    await minute();
    assert.equal((await app.db.query('select status from deliveries')).rows[0].status, 'failed');
    assert.equal(got.length, 0);
  });
});

await withApp('crm', { ...web, CRON_SECRET: 'cron-secret-for-checks', MTK_CRM_SENDING: 'on' }, async (app) => {
  const { db, check, client } = app;
  const { a, b, ids, details, accept, no, send, delivery, settled, minute } = await setUp(app);
  const [key, betaKey] = [makeKey(), makeKey()];
  const A = ids.Alpha;
  let connection;
  let beta;
  const waiting = async () => (await db.query('select count(*)::int n from crm_notices where sent_at is null')).rows[0].n;
  /** The delivery says "try again" a moment before its job is back in the queue. */
  const tryAgain = async () => {
    await until('back in the queue', async () => (await db.query("update jobs set run_at = now() where kind = 'delivery' and status = 'pending' and attempts > 0 returning id")).rows.length > 0);
    await minute();
  };
  const event = (prospectId, { id = connection, secret = key.secret, over = {} } = {}) => {
    const body = { event: 'do_not_contact', eventId: randomUUID(), prospectId, occurredAt: new Date().toISOString(), ...over };
    return client()('POST', `/api/crm/events/${id}`, body, { 'x-mtk-signature': signed(secret, JSON.stringify(body)) });
  };

  await check('a connection takes only a key from the CRM, and never shows it', async () => {
    await no(A.Early);
    for (const token of ['a-token-that-is-long-enough', `mtkpa_${key.id}`]) expectStatus(await a('POST', '/api/app/connections', { kind: 'mtk_crm', name: 'MTK CRM', url: 'https://crm.example.com', token }), 400);
    connection = (await a('POST', '/api/app/connections', { kind: 'mtk_crm', name: 'MTK CRM', url: 'https://crm.example.com', token: text(key) })).body.id;
    beta = (await b('POST', '/api/app/connections', { kind: 'mtk_crm', name: 'Beta CRM', url: 'https://beta.example.com', token: text(betaKey) })).body.id;
    const seen = await a('GET', '/api/app/connections');
    assert.equal(seen.body.connections[0].waiting, 1, 'who said no before the CRM was connected');
    assert.ok(!JSON.stringify(seen.body).includes(key.secret) && !JSON.stringify((await db.query('select * from connections')).rows).includes(key.secret));
  });
  await check('an approved lead is signed and sent, after every earlier no', async () => {
    await accept(A.One);
    expectStatus(await send(A.One, connection), 200);
    assert.match((await settled(A.One, 'sent')).message, /Raw leads/);
    assert.deepEqual(got.map((m) => m.type), ['do_not_contact', 'lead']);
    for (const m of got) {
      assert.equal(m.signature, signed(key.secret, m.raw, /^t=(\d+)/.exec(m.signature)[1]));
      assert.deepEqual([m.key, m.host, m.url], [key.id, 'crm.example.com', '/api/integrations/prospect-ai']);
    }
    assert.equal(got[0].business.phone, '+17135550218');
    assert.equal(got[1].prospectId, A.One);
    assert.ok(got[1].callback.endsWith(`/api/crm/events/${connection}`));
    assert.equal((await db.query('select business from crm_notices')).rows[0].business, null, 'forgotten once the CRM has it');
    expectStatus(await send(A.One, connection), 409);
  });
  await check('two clicks send one lead', async () => {
    await accept(A.Two);
    const before = leads().length;
    const both = await Promise.all([send(A.Two, connection), send(A.Two, connection)]);
    assert.equal(both.filter((r) => r.status === 200).length, 1);
    await settled(A.Two, 'sent');
    assert.equal(leads().length, before + 1);
  });
  await check('someone on the CRM’s list is refused, and stays out here for good', async () => {
    answer = (m) => (m.type === 'lead' ? 'do_not_contact' : 'marked');
    await accept(A.Three);
    expectStatus(await send(A.Three, connection), 200);
    assert.match((await settled(A.Three, 'failed')).message, /do-not-contact/);
    await until('marked here', async () => (await details(A.Three)).suppressed);
    const p = (await details(A.Three)).prospect;
    assert.deepEqual([p.status, p.phone_e164, p.email], ['rejected', null, null]);
    expectStatus(await a('POST', '/api/app/reviews', { prospectId: A.Three, decision: 'accept', reason: 'good_fit' }), 409);
    assert.equal((await details(A.Three)).reviews[0].note, 'Reported by the CRM.'); // CRM_SAID_NO, which the page names the CRM by
    assert.equal(await waiting(), 0, 'not told back to the CRM that said so');
    assert.equal((await details(ids.Beta.Three, b)).suppressed, false, 'another company decides for itself');
  });
  await check('no answer, or one we do not know, is never a success', async () => {
    await accept(A.Four);
    answer = () => ({ body: '{"ok":true}' });
    expectStatus(await send(A.Four, connection), 200);
    assert.match((await settled(A.Four, 'failed')).message, /do not know/);
    answer = () => ({ status: 503 });
    expectStatus(await send(A.Four, connection), 200);
    await until('a second try is planned', async () => /try again/.test((await delivery(A.Four)).message ?? ''));
    assert.equal((await delivery(A.Four)).status, 'pending');
  });
  await check('a try again asks both lists again and keeps its id', async () => {
    const first = leads().at(-1).deliveryId;
    answer = (m) => (m.type === 'lead' ? 'saved' : 'marked');
    await tryAgain();
    await settled(A.Four, 'sent');
    assert.equal(leads().at(-1).deliveryId, first);

    await accept(A.Five);
    answer = () => ({ status: 500 });
    expectStatus(await send(A.Five, connection), 200);
    await until('planned', async () => /try again/.test((await delivery(A.Five)).message ?? ''));
    const before = leads().length;
    answer = (m) => (m.type === 'lead' ? 'saved' : 'marked');
    await no(A.Five);
    await tryAgain();
    assert.match((await settled(A.Five, 'failed')).message, /asked not to be contacted/);
    assert.equal(leads().length, before);
  });
  await check('a no recorded here reaches the CRM, and leads wait until it has', async () => {
    await minute();
    assert.equal(await waiting(), 0);
    answer = (m) => (m.type === 'lead' ? 'saved' : { status: 500 });
    await no(A.Six);
    await minute();
    assert.equal(await waiting(), 1);
    await accept(A.Seven);
    const before = leads().length;
    expectStatus(await send(A.Seven, connection), 200);
    await until('waits', async () => /marks yet/.test((await delivery(A.Seven)).message ?? ''));
    assert.equal(leads().length, before);
    answer = (m) => (m.type === 'lead' ? 'saved' : 'marked');
    await tryAgain();
    await settled(A.Seven, 'sent');
    assert.equal(await waiting(), 0);
    assert.equal(marks().at(-1).prospectId, A.Six);
  });
  await check('a no recorded while a lead is on its way still reaches the CRM', async () => {
    await accept(A.Eight);
    let go;
    hold = new Promise((r) => (go = r));
    const before = leads().length;
    expectStatus(await send(A.Eight, connection), 200);
    await until('on its way', () => leads().length > before);
    await no(A.Eight);
    hold = null;
    go();
    await settled(A.Eight, 'sent');
    await minute();
    assert.equal(marks().at(-1).prospectId, A.Eight);
  });
  await check('the CRM can report a no, only for what it was sent and only signed', async () => {
    expectStatus(await event(A.One, { secret: betaKey.secret }), 401);
    expectStatus(await event(A.One, { secret: text(key) }), 401);
    const wrong = await event(A.One, { id: beta, secret: betaKey.secret }); // Beta's CRM about Alpha's prospect
    assert.equal(wrong.body.known, false);
    assert.equal((await details(A.One)).suppressed, false);
    assert.equal((await event(A.One)).body.repeat, false);
    assert.equal((await event(A.One)).body.repeat, true);
    assert.equal((await details(A.One)).suppressed, true);
    assert.equal((await details(ids.Beta.One, b)).suppressed, false);
    assert.equal(await waiting(), 0);
  });
  await check('a new key replaces the old one; other companies cannot touch it', async () => {
    const next = makeKey();
    expectStatus(await b('PATCH', '/api/app/connections', { id: connection, token: text(next) }), 404);
    expectStatus(await a('PATCH', '/api/app/connections', { id: connection, token: 'nonsense-nonsense' }), 400);
    expectStatus(await a('PATCH', '/api/app/connections', { id: connection, token: text(next) }), 200);
    expectStatus(await event(A.Two), 401);
    expectStatus(await event(A.Two, { secret: next.secret }), 200);
    expectStatus(await b('POST', '/api/app/deliveries', { prospectId: ids.Beta.One, connectionId: connection, dryRun: true }), 404);
    assert.ok(got.every((m) => m.host !== 'beta.example.com'));
    assert.equal((await db.query("select count(*)::int n from crm_notices n join tenants t on t.id = n.tenant_id where t.name = 'Beta'")).rows[0].n, 0);
  });
  await check('staff can stop it, and the marks wait too', async () => {
    await db.query("update platform_switches set paused = true where name = 'crm'");
    const before = got.length;
    await no(ids.Beta.Two, b);
    await minute();
    assert.equal(got.length, before);
    await db.query("update platform_switches set paused = false where name = 'crm'");
    await minute();
    assert.equal(got.at(-1).host, 'beta.example.com');
  });
});
crm.close();
