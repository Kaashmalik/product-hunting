// Starts the built app on a throwaway in-memory Postgres and gives the checks a few helpers.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { openDb, serveDb } from './dev-db.mjs';

const freePort = () =>
  new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

export const PASSWORD = 'a long test password';
export const IMPORT = '/api/app/prospects/import';
export const importBody = (csv, dryRun, extra = {}) => ({ csv, country: 'US', dryRun, sourceKind: 'own_list', sourceName: 'Test list', rightsConfirmed: true, ...extra });
export const expectStatus = (res, status) => assert.equal(res.status, status, JSON.stringify(res.body).slice(0, 300));
export const list = async (call, query = '') => (await call('GET', `/api/app/prospects${query}`)).body;
export const signup = (call, company, email, code = 'check-app-code') => call('POST', '/api/auth/signup', { code, businessName: company, country: 'US', name: `${company} owner`, email, password: PASSWORD });

/** A platform owner who is signed in and has just entered a code, made straight in the database. scripts/check-staff.mjs tests the way in. */
export async function staffOwner(db, client) {
  const token = randomBytes(32).toString('base64url');
  const { rows } = await db.query("insert into staff (email, name, role, totp_secret_enc) values ('owner@staff.example.com', 'Test Person', 'owner', 'x') returning id");
  await db.query("insert into staff_sessions (token_hash, staff_id, totp_ok, confirmed_at, expires_at) values ($1, $2, true, now(), now() + interval '1 hour')", [createHash('sha256').update(token).digest('hex'), rows[0].id]);
  const browser = client();
  const call = (method, path, data) => browser(method, path, data, { cookie: `pr_staff=${token}` });
  /** From whatever it is now. */
  call.setPlan = async (id, plan, status, reason = 'Testing') => {
    const now = (await db.query('select plan, plan_status as status from tenants where id = $1', [id])).rows[0];
    // Nobody new starts paying after the month (migration 0011), so such a company is made in the database.
    if (status === 'active' && plan !== 'pilot' && !(await db.query('select 1 from subscription_periods where tenant_id = $1 union all select 1 from subscriptions where tenant_id = $1', [id])).rows.length) {
      await db.query('select set_plan($1, $2, $3, $4, $5)', [id, plan, status, 'USD', { starter: 2900, growth: 7900, agency: 19900 }[plan]]);
      Object.assign(now, { plan, status });
    }
    return call('PATCH', '/api/platform/companies', { id, plan, status, was: now, reason });
  };
  return call;
}

/** Runs `body({ db, base, client, check })` and always cleans up. Any row in error_log not named in `expectedErrors` is a failure. */
export async function withApp(label, env, body, expectedErrors = []) {
  const [dbPort, port] = [await freePort(), await freePort()];
  const db = await openDb();
  const dbServer = await serveDb(db, dbPort);
  const base = `http://127.0.0.1:${port}`;
  const nextBin = createRequire(import.meta.url).resolve('next/dist/bin/next');
  const app = spawn(process.execPath, [nextBin, 'start', '-p', String(port), '-H', '127.0.0.1'], {
    env: { ...process.env, ANTHROPIC_API_KEY: '', SUPABASE_URL: `http://127.0.0.1:${dbPort}`, SUPABASE_SERVICE_ROLE_KEY: 'local', SIGNUP_CODE: 'check-app-code', TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'), APP_URL: base, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  app.stdout.on('data', (d) => (log += d));
  app.stderr.on('data', (d) => (log += d));

  let ip = 1;
  /** One browser: keeps its own cookies. */
  function client() {
    const jar = new Map();
    const address = `10.0.0.${ip++}`;
    return async (method, path, data, headers = {}) => {
      const res = await fetch(base + path, {
        method,
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json', origin: base, 'x-real-ip': address, cookie: [...jar].map((c) => c.join('=')).join('; '), ...headers },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      for (const c of res.headers.getSetCookie()) {
        const [, name, value] = /^(pr_session|pr_staff)=([^;]*)/.exec(c) ?? [];
        if (name) jar.set(name, value);
      }
      const text = await res.text();
      return { status: res.status, location: res.headers.get('location'), headers: res.headers, body: text.startsWith('{') ? JSON.parse(text) : text };
    };
  }
  let passed = 0;
  async function check(name, fn) {
    await fn();
    passed += 1;
    console.log(`ok  ${label}: ${name}`);
  }

  try {
    for (let i = 0; ; i += 1) {
      if (await fetch(`${base}/login`).then((r) => r.ok, () => false)) break;
      if (i > 100 || app.exitCode !== null) throw new Error('The app did not start. Run `npm run build` first.');
      await new Promise((r) => setTimeout(r, 200));
    }
    await body({ db, base, client, check });
    const errors = (await db.query('select source, message from error_log')).rows.filter((e) => !expectedErrors.includes(e.source));
    assert.deepEqual(errors, []);
    console.log(`${label}: ${passed} checks passed`);
  } catch (error) {
    console.error(`\n${label} FAILED`, error);
    console.error((await db.query('select source, message from error_log')).rows);
    console.error(log.slice(-2000));
    process.exitCode = 1;
  } finally {
    app.kill();
    dbServer.close();
    await db.close();
  }
}
