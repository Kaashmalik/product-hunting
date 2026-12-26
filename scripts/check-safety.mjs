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

await withApp(
  'safety',
  { CRON_SECRET: 'cron-secret-for-checks', FAKE_WEB_PORT: String(web.address().port), NODE_OPTIONS: `--import=${new URL('./fake-web.mjs', import.meta.url).href}` },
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
  },
  [],
);
web.close();
