// Prepaid subscriptions over HTTP: what is charged, when access starts and ends, and who may decide it.
// Days are moved by changing dates in the throwaway database. Touches nothing outside this computer.
import assert from 'node:assert/strict';
import { expectStatus, signup, staffOwner, withApp } from './harness.mjs';

const CRON = { authorization: 'Bearer cron-secret-for-checks' };
const REASON = 'Agreed on the phone';

await withApp('billing', { CRON_SECRET: 'cron-secret-for-checks' }, async ({ db, client, check }) => {
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  const one = async (sql, args) => (await rows(sql, args))[0];
  const mtk = await staffOwner(db, client);
  const daily = async () => (await client()('GET', '/api/cron/daily', undefined, CRON)).body;
  const act = (action, id, more = {}) => mtk('POST', '/api/platform/subscription', { id, action, reason: REASON, ...more });
  const pay = (invoice, amount, reference, more = {}) => mtk('POST', '/api/platform/invoices', { id: invoice.id, amount, reference, method: 'bank', reason: REASON, ...more });
  const tenant = (id) => one('select plan, plan_status as status from tenants where id = $1', [id]);
  const invoices = (id) => rows('select * from invoices where tenant_id = $1 order by created_at, number', [id]);
  const open = (id) => one("select * from invoices where tenant_id = $1 and status = 'open' and kind <> 'arrears'", [id]);
  const terms = (id) => rows('select plan, price::int, starts_on::text s, ends_on::text e from terms where tenant_id = $1 order by starts_on, created_at', [id]);
  const today = (n = 0, months = 0) => one("select ((now() at time zone 'utc')::date + make_interval(months => $2) + make_interval(days => $1))::date::text d", [n, months]).then((r) => r.d);
  /** Lets `days` pass for one company. */
  const pass = async (id, days) => {
    await db.query('update subscriptions set anchor = anchor - $2::int, paid_until = paid_until - $2::int, trial_ends = trial_ends - $2::int where tenant_id = $1', [id, days]);
    await db.query('update terms set starts_on = starts_on - $2::int, ends_on = ends_on - $2::int where tenant_id = $1', [id, days]);
    await db.query("update invoices set period_start = period_start - $2::int, period_end = period_end - $2::int, due_on = due_on - $2::int where tenant_id = $1 and kind <> 'arrears'", [id, days]);
  };
  let n = 0;
  const company = async () => {
    const call = client();
    const name = `Company ${(n += 1)}`;
    expectStatus(await signup(call, name, `c${n}@example.com`), 200);
    return { call, id: (await one('select id from tenants where name = $1', [name])).id };
  };
  const start = async (id, plan = 'growth', price = 7900, more = {}) => act('start', id, { plan, cycle: 'month', currency: 'USD', price, was: (await tenant(id)).status, ...more });
  const works = async (call, yes) => {
    const res = await call('POST', '/api/app/audits', { unchecked: true });
    assert.equal(res.status !== 402, yes, JSON.stringify(res.body));
  };
  /** A company that has paid its first month. */
  const paying = async (plan, price, more) => {
    const c = await company();
    expectStatus(await start(c.id, plan, price, more), 200);
    const first = await open(c.id);
    expectStatus(await pay(first, Number(first.total), `First ${c.id}`), 200);
    return c;
  };

  await check('nothing starts before the payment is confirmed, and it starts that day', async () => {
    const { call, id } = await company();
    expectStatus(await start(id), 200);
    assert.deepEqual(await tenant(id), { plan: 'pilot', status: 'pending' });
    await works(call, false);
    const invoice = await open(id);
    assert.deepEqual([invoice.kind, Number(invoice.total), invoice.period_start], ['first', 7900, null]);
    expectStatus(await pay(invoice, 7900, ''), 400); // no reference
    expectStatus(await pay(invoice, 7900, 'Bank 1', { reason: '' }), 400);
    expectStatus(await pay(invoice, 7900, 'Bank 1'), 200);
    assert.deepEqual(await tenant(id), { plan: 'growth', status: 'active' });
    assert.deepEqual(await terms(id), [{ plan: 'growth', price: 7900, s: await today(), e: await today(0, 1) }]);
    await works(call, true);
    assert.equal((await one("select name from staff_log where action = 'payment.confirmed' and company = $1", [id])).name, 'Test Person');
  });

  await check('part payments add up; too much and a used reference are refused, also twice at once', async () => {
    const { id } = await company();
    expectStatus(await start(id), 200);
    const invoice = await open(id);
    expectStatus(await pay(invoice, 5000, 'Part 1'), 200);
    assert.equal((await tenant(id)).status, 'pending');
    expectStatus(await pay(invoice, 2900, ' part 1 '), 409);
    expectStatus(await pay(invoice, 2901, 'Part 2'), 400);
    expectStatus(await pay(invoice, 0, 'Part 2'), 400);
    expectStatus(await mtk('PATCH', '/api/platform/invoices', { id: invoice.id, action: 'void', reason: REASON }), 409); // money came in
    const both = await Promise.all(['Part 2', 'Part 2'].map((r) => pay(invoice, 2900, r)));
    assert.equal(both.filter((r) => r.status === 200).length, 1);
    assert.equal((await tenant(id)).status, 'active');
    assert.equal((await terms(id)).length, 1);
    assert.equal((await rows('select 1 from payments where tenant_id = $1', [id])).length, 2);
  });

  await check('a trial needs staff, ends by itself, happens once, and payment follows on it', async () => {
    const { call, id } = await company();
    expectStatus(await start(id, 'growth', 7900, { trialDays: 14 }), 200);
    assert.deepEqual(await tenant(id), { plan: 'growth', status: 'trial' });
    await works(call, true);
    const invoice = await open(id);
    expectStatus(await pay(invoice, 7900, 'Trial paid'), 200);
    assert.equal((await tenant(id)).status, 'trial');
    assert.equal((await terms(id))[0].s, await today(14));
    const other = await company();
    expectStatus(await start(other.id, 'starter', 2900, { trialDays: 7 }), 200);
    await pass(other.id, 7);
    await daily();
    assert.equal((await tenant(other.id)).status, 'expired');
    await works(other.call, false);
    expectStatus(await other.call('GET', '/api/app/export'), 200);
    expectStatus(await start(other.id, 'starter', 2900, { trialDays: 7 }), 409);
    expectStatus(await start(other.id, 'starter', 2900), 200);
    assert.equal((await tenant(other.id)).status, 'pending');
  });

  await check('renewal: one invoice a week before, days of grace, and no gap or overlap when paid', async () => {
    const { call, id } = await paying('growth', 7900);
    await daily();
    assert.equal(await open(id), undefined);
    const [first] = await terms(id);
    const left = Math.round((Date.parse(first.e) - Date.parse(first.s)) / 86_400_000);
    await pass(id, left - 7);
    await Promise.all([daily(), daily(), daily()]);
    const renewals = (await invoices(id)).filter((i) => i.kind === 'renewal');
    assert.equal(renewals.length, 1);
    await pass(id, 10); // three days late
    await daily();
    assert.equal((await tenant(id)).status, 'grace');
    await works(call, true);
    assert.match((await call('GET', '/app/billing')).body, /To pay/);
    expectStatus(await pay(renewals[0], 7900, 'Renewal 1'), 200);
    const [a, b] = await terms(id);
    assert.equal(b.s, a.e);
    assert.equal((await tenant(id)).status, 'active');
  });

  await check('after the grace days access ends, and coming back starts on the day of payment', async () => {
    const { call, id } = await paying('growth', 7900);
    await pass(id, 31);
    await daily();
    await pass(id, 7);
    await daily();
    assert.equal((await tenant(id)).status, 'expired');
    await works(call, false);
    assert.equal(await open(id), undefined); // never owed for days not used
    expectStatus(await start(id, 'starter', 2900), 200);
    expectStatus(await pay(await open(id), 2900, 'Back again'), 200);
    assert.deepEqual(await tenant(id), { plan: 'starter', status: 'active' });
    assert.equal((await terms(id))[1].s, await today());
  });

  await check('cancelling lasts to the end of the paid time, by the owner or staff, and can be taken back', async () => {
    const { call, id } = await paying('growth', 7900);
    const other = await paying('growth', 7900);
    expectStatus(await call('PATCH', '/api/app/billing', { ending: true }), 200);
    assert.equal((await tenant(id)).status, 'active');
    expectStatus(await call('PATCH', '/api/app/billing', { ending: false }), 200);
    expectStatus(await act('end', id), 200);
    await pass(id, 26);
    await daily();
    assert.equal(await open(id), undefined);
    await works(call, true);
    await pass(id, 5);
    await daily();
    assert.equal((await tenant(id)).status, 'expired'); // no grace: it was meant to end
    assert.equal((await one('select ending from subscriptions where tenant_id = $1', [other.id])).ending, false);
    // Only the owner of the company decides.
    expectStatus(await other.call('POST', '/api/app/team', { email: 'admin@other.example.com', role: 'admin' }), 200);
    await db.query("update members set role = 'admin' where tenant_id = $1", [other.id]);
    expectStatus(await other.call('PATCH', '/api/app/billing', { ending: true }), 403);
  });

  await check('an upgrade costs the difference for the days left and starts when it is paid', async () => {
    const { id } = await paying('growth', 7900);
    await pass(id, 10);
    const [term] = await terms(id);
    const all = Math.round((Date.parse(term.e) - Date.parse(term.s)) / 86_400_000);
    expectStatus(await act('upgrade', id, { plan: 'starter', price: 2900 }), 400); // smaller waits for the renewal
    expectStatus(await act('upgrade', id, { plan: 'agency', price: 19900 }), 200);
    const invoice = await open(id);
    const [plus, minus] = [Math.round((19900 * (all - 10)) / all), Math.round((7900 * (all - 10)) / all)];
    assert.deepEqual(invoice.lines.map((l) => l.amount), [plus, -minus]);
    assert.equal(Number(invoice.total), plus - minus);
    assert.equal((await tenant(id)).plan, 'growth');
    expectStatus(await pay(invoice, plus - minus, 'Upgrade'), 200);
    assert.equal((await tenant(id)).plan, 'agency');
    const [a, b] = await terms(id);
    assert.deepEqual([a.e, b.s, b.e, b.price], [await today(), await today(), term.e, 19900]);
    await pass(id, all - 10 - 3);
    await daily();
    assert.equal(Number((await open(id)).total), 19900);
  });

  await check('a smaller plan, a new price or a yearly term comes with the renewal, at the price agreed', async () => {
    const { id } = await paying('growth', 7900);
    await pass(id, 26);
    await daily();
    expectStatus(await act('renew_as', id, { plan: 'starter', cycle: 'year', price: 30000 }), 200);
    assert.equal((await tenant(id)).plan, 'growth');
    assert.deepEqual((await invoices(id)).map((i) => [i.kind, i.status, Number(i.total)]).slice(1), [['renewal', 'void', 7900], ['renewal', 'open', 30000]]);
    expectStatus(await pay(await open(id), 30000, 'Year'), 200);
    assert.equal((await tenant(id)).plan, 'growth'); // paid early: the larger plan runs to its end
    await pass(id, 5);
    await daily();
    assert.deepEqual(await tenant(id), { plan: 'starter', status: 'active' });
    const [a, b] = await terms(id);
    assert.equal(b.s, a.e);
    assert.ok(Date.parse(b.e) - Date.parse(b.s) >= 364 * 86_400_000);
  });

  await check('a month that starts on the 31st does not drift', async () => {
    const ends = async (from, months) => (await one("select term_end('2027-01-31', $1::date, $2)::text e", [from, months])).e;
    assert.equal(await ends('2027-01-31', 1), '2027-02-28');
    assert.equal(await ends('2027-02-28', 1), '2027-03-31');
    assert.equal(await ends('2027-03-31', 1), '2027-04-30');
    assert.equal(await ends('2027-02-28', 12), '2028-02-29');
  });

  await check('a suspension holds through payment and the nightly job; ending it goes by the paid dates', async () => {
    const { call, id } = await paying('growth', 7900);
    const set = (status) => mtk.setPlan(id, 'growth', status);
    expectStatus(await set('suspended'), 200);
    await pass(id, 26);
    await daily();
    assert.equal((await tenant(id)).status, 'suspended');
    assert.equal(await open(id), undefined); // no new charge meanwhile
    await works(call, false);
    expectStatus(await set('active'), 200);
    assert.equal((await tenant(id)).status, 'active');
    expectStatus(await set('suspended'), 200);
    await pass(id, 60);
    expectStatus(await set('active'), 200);
    assert.equal((await tenant(id)).status, 'expired'); // nobody gets free time by a suspension
    expectStatus(await mtk.setPlan(id, 'pilot', 'pilot'), 409);
  });

  await check('refunds and credits: owner only, never more than was paid, and the invoice stays', async () => {
    const { id } = await paying('growth', 7900);
    const [payment] = await rows('select * from payments where tenant_id = $1', [id]);
    const [invoice] = await invoices(id);
    const refund = (amount, more = {}) => mtk('POST', '/api/platform/refunds', { payment: payment.id, amount, method: 'bank', reference: `Back ${amount}`, reason: REASON, ...more });
    expectStatus(await refund(7901), 400);
    expectStatus(await refund(5000), 200);
    expectStatus(await refund(2901), 400);
    expectStatus(await refund(2900, { method: 'credit', reference: undefined }), 200);
    assert.deepEqual((await invoices(id))[0], invoice);
    assert.equal((await tenant(id)).status, 'active');
    expectStatus(await mtk('POST', '/api/platform/refunds', { id, credit: 1000, currency: 'USD', reason: REASON }), 200);
    const balance = async () => Number((await one('select coalesce(sum(amount), 0) n from credits where tenant_id = $1', [id])).n);
    assert.equal(await balance(), 3900);
    await pass(id, 26);
    await daily();
    const renewal = await open(id);
    expectStatus(await pay(renewal, 3901, undefined, { method: 'credit' }), 400);
    expectStatus(await pay(renewal, 3900, undefined, { method: 'credit' }), 200);
    assert.equal(await balance(), 0);
    expectStatus(await pay(renewal, 4000, 'Rest'), 200);
    assert.equal((await terms(id)).length, 2);
    await db.query("update staff set role = 'admin'");
    expectStatus(await refund(1), 403);
    await db.query("update staff set role = 'owner'");
  });

  await check('a company that pays after the month moves over without one day billed twice', async () => {
    const { id } = await company();
    await db.query("select set_plan($1, 'growth', 'active', 'USD', 7900)", [id]);
    await db.query("update subscription_periods set started_on = date_trunc('month', now() at time zone 'utc')::date - 40 where tenant_id = $1", [id]);
    await daily();
    const before = await invoices(id);
    assert.ok(before.length >= 1 && before.every((i) => i.kind === 'arrears'));
    expectStatus(await start(id, 'growth', 7900), 200);
    assert.equal((await tenant(id)).status, 'active'); // keeps working until the first payment
    assert.equal((await one('select ended_on from subscription_periods where tenant_id = $1', [id])).ended_on, null);
    expectStatus(await pay(await open(id), 7900, 'Moved over'), 200);
    const { e } = await one('select ended_on::text e from subscription_periods where tenant_id = $1', [id]);
    assert.equal(e, (await terms(id))[0].s);
    const kept = (await invoices(id)).filter((i) => i.kind === 'arrears');
    assert.deepEqual(kept, before);
    // An old invoice that is late does not stop time that is already paid.
    await db.query("update invoices set created_at = now() - interval '30 days' where kind = 'arrears' and tenant_id = $1", [id]);
    await daily();
    assert.equal((await tenant(id)).status, 'active');
    // And nobody new starts the old way.
    const fresh = await company();
    expectStatus(await mtk('PATCH', '/api/platform/companies', { id: fresh.id, plan: 'growth', status: 'active', was: { plan: 'pilot', status: 'pilot' }, reason: REASON }), 409);
  });

  await check('each company sees its own billing, and the app itself cannot write any of it', async () => {
    const [a, b] = [await paying('growth', 7900), await paying('starter', 2900)];
    const [invoice] = await invoices(a.id);
    assert.match((await a.call('GET', '/app/billing')).body, new RegExp(invoice.number));
    assert.ok(!(await b.call('GET', '/app/billing')).body.includes(invoice.number));
    for (const path of ['subscription', 'invoices', 'refunds']) expectStatus(await a.call('POST', `/api/platform/${path}`, { id: a.id, action: 'start' }), 401);
    await db.exec('set role service_role');
    try {
      for (const sql of ["insert into payments (tenant_id, invoice_id, kind, amount, currency, method) select tenant_id, id, 'payment', 1, 'USD', 'bank' from invoices", 'update payments set amount = 1', 'delete from payments', "insert into credits (tenant_id, currency, amount, note) select id, 'USD', 1, 'x' from tenants", 'update subscriptions set price = 1', 'update terms set ends_on = ends_on + 1', "update invoices set status = 'paid'", "insert into invoices (tenant_id, number, currency, lines, total, kind) select id, 'X', 'USD', '[]', 1, 'first' from tenants"])
        await assert.rejects(db.query(sql), /permission denied/, sql);
    } finally {
      await db.exec('reset role');
    }
  });
});
