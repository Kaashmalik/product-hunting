// Makes the first platform owner, or a new one when no owner can sign in. Prints a link that works
// once, for 24 hours. The database refuses while there is an owner who can sign in.
//   node --env-file=.env.local scripts/staff-owner.mjs name@example.com "Full Name"
import { createHash, randomBytes } from 'node:crypto';

const [email, name] = process.argv.slice(2).map((v) => v?.trim());
const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, APP_URL: site } = process.env;
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email ?? '') || !(name?.length >= 2)) throw new Error('Use: scripts/staff-owner.mjs name@example.com "Full Name"');
if (!url || !key || !site) throw new Error('SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and APP_URL are needed.');
const token = randomBytes(32).toString('base64url');
const res = await fetch(`${url.replace(/\/+$/, '')}/rest/v1/rpc/staff_from_server`, {
  method: 'POST',
  headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ p_email: email, p_name: name, p_link_hash: createHash('sha256').update(token).digest('hex'), p_expires: new Date(Date.now() + 86_400_000).toISOString() }),
});
if (!res.ok) throw new Error(`The database answered ${res.status}. Are all migrations applied?`);
if ((await res.json()) !== 'made') throw new Error('Refused: there already is a platform owner who can sign in. Ask them to add people.');
console.log(`Open this once, within 24 hours. Do not send it to anyone else.\n${site.replace(/\/+$/, '')}/staff/join/${token}`);
