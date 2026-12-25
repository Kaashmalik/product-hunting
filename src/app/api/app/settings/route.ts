import { COUNTRIES, COUNTRY_CODES } from '@/lib/places';
import { fail, json, readJson, withMember } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import { bool, int, oneOf, text } from '@/lib/validate';

export function PATCH(req: Request) {
  return withMember(req, 'settings.manage', async (s) => {
    const body = await readJson(req);
    const name = text(body.name, 80, 2);
    const country = oneOf(body.country, COUNTRY_CODES);
    if (!name) return fail('Enter a company name of 2 to 80 characters.');
    if (!country) return fail('Choose your country.');
    const patch: Record<string, unknown> = { name, country, timezone: COUNTRIES[country].timezone };
    for (const [key, max] of [['sender_name', 80], ['sender_about', 600], ['sender_address', 300]] as const) {
      if (body[key] === undefined) continue;
      const value = text(body[key], max);
      if (body[key] && !value) return fail(`Keep that text under ${max} characters.`);
      patch[key] = value;
    }
    for (const [key, max] of [['ai_daily_cents', 100_000], ['ai_monthly_cents', 1_000_000]] as const) {
      if (body[key] === undefined) continue;
      if (s.role !== 'owner') return fail('Only the owner can change AI spending limits.', 403);
      const value = int(body[key], 0, max);
      if (value === null) return fail(`Enter an AI spending limit between $0 and $${max / 100}.`);
      patch[key] = value;
    }
    const twoStep = bool(body.require_two_step);
    if (twoStep !== null && twoStep !== s.tenant.require_two_step) {
      if (s.role !== 'owner') return fail('Only the owner can change whether two-step sign-in is required.', 403);
      if (twoStep && !s.totpEnabled) return fail('Turn on two-step sign-in for yourself first, under My account.', 409);
      patch.require_two_step = twoStep;
      await audit(s.tenantId, s.memberId, twoStep ? 'two_step.required' : 'two_step.optional');
    }
    // tenants has no tenant_id column: scope by the session's own tenant id.
    await systemDb.update('tenants', { id: `eq.${s.tenantId}` }, patch);
    await audit(s.tenantId, s.memberId, 'settings.updated', s.tenantId, { name, country });
    return json({ ok: true });
  });
}
