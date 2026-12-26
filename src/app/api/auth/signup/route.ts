import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { fail, guarded, json, originOk, readJson } from '@/lib/server/api';
import { systemDb, tenantDb } from '@/lib/server/db';
import { audit, clientIp, logError, rateLimited } from '@/lib/server/ops';
import { hashPassword, passwordProblem } from '@/lib/server/passwords';
import { sendVerification } from '@/lib/server/verify';
import { createSession, setSessionCookie } from '@/lib/server/session';
import { COUNTRIES, COUNTRY_CODES } from '@/lib/places';
import { email as cleanEmail, oneOf, text } from '@/lib/validate';

/** Sign-up stays closed until SIGNUP_CODE is set. Hashing first makes the compare constant-time. */
function codeOk(given: unknown): boolean {
  const expected = (process.env.SIGNUP_CODE || '').trim();
  if (expected.length < 8 || typeof given !== 'string') return false;
  const digest = (v: string) => createHash('sha256').update(v).digest();
  return timingSafeEqual(digest(given.trim()), digest(expected));
}

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30);
  return `${base || 'company'}-${randomBytes(2).toString('hex')}`;
}

export const POST = guarded(async (req) => {
  if (!originOk(req)) return fail('Reload the page and try again.', 403);
  if (await rateLimited(`signup:${clientIp(req)}`, 60 * 60_000, 5)) return fail('Too many sign-ups from this network. Try again in an hour.', 429);

  const body = await readJson(req);
  const businessName = text(body.businessName, 80, 2);
  const country = oneOf(body.country, COUNTRY_CODES);
  const name = text(body.name, 80, 2);
  const email = cleanEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';
  if (!codeOk(body.code)) return fail('That sign-up code is not valid. Ask MTK Codex for one.', 403);
  if (!businessName) return fail('Enter your company name.');
  if (!country) return fail('Choose your country.');
  if (!name) return fail('Enter your name.');
  if (!email) return fail('Enter a valid email address.');
  const problem = passwordProblem(password);
  if (problem) return fail(problem);

  try {
    const taken = await systemDb.one('members', { email: `eq.${email}`, select: 'id' });
    if (taken) return fail('That email already has an account. Sign in instead.', 409);

    const [tenant] = await systemDb.insert<{ id: string; slug: string }>('tenants', {
      name: businessName,
      slug: slugify(businessName),
      country,
      timezone: COUNTRIES[country].timezone,
    });
    const db = tenantDb(tenant.id);
    const [member] = await db.insert<{ id: string; tenant_id: string; totp_secret_enc: string | null }>('members', {
      email,
      name,
      role: 'owner',
      password_hash: await hashPassword(password),
    });
    const { token, expires } = await createSession(member);
    await setSessionCookie(token, expires);
    await audit(tenant.id, member.id, 'tenant.created', tenant.id, { country });
    await sendVerification(tenant.id, { id: member.id, email }).catch((error) => logError('verification', error, tenant.id));
    return json({ ok: true, next: '/app/prospects' });
  } catch (error) {
    await logError('signup', error);
    return fail('We could not create your account. Try again in a minute.', 500);
  }
});
