import { CYCLES, PAID_PLANS } from '@/lib/plans';
import { fail, json, readJson } from '@/lib/server/api';
import { staffDo, withStaff } from '@/lib/server/staff';
import { salesTax } from '@/lib/server/sweeps';
import { int, oneOf, text, uuid } from '@/lib/validate';

/**
 * A company's prepaid subscription. `start` makes the first invoice, with a trial if `trialDays` is
 * given and the company still has the status `was`; `upgrade` makes an invoice for the difference; `renew_as` sets what the next term will be;
 * `end` lets it run out and `keep` takes that back. Access follows from payments, never from here.
 */
export function POST(req: Request) {
  return withStaff(req, 'plans.manage', async (s) => {
    const body = await readJson(req);
    const id = uuid(body.id);
    const action = oneOf(body.action, ['start', 'upgrade', 'renew_as', 'end', 'keep'] as const);
    if (!id || !action) return fail('Send id and action.');
    const p_tax = salesTax();
    if (action === 'end' || action === 'keep') {
      await staffDo(req, s, 'staff_end_subscription', { p_tenant: id, p_ending: action === 'end', p_tax }, body.reason);
      return json({ ok: true });
    }
    const plan = oneOf(body.plan, PAID_PLANS);
    const price = int(body.price, 1, 10_000_000_000);
    if (!plan || price === null) return fail('Choose a plan and enter the agreed price.');
    const terms = { p_tenant: id, p_plan: plan, p_price: price, p_tax };
    if (action === 'upgrade') await staffDo(req, s, 'staff_upgrade_subscription', terms, body.reason);
    else {
      const cycle = oneOf(body.cycle, CYCLES);
      if (!cycle) return fail('Choose a month or a year.');
      if (action === 'renew_as') await staffDo(req, s, 'staff_renew_as', { ...terms, p_cycle: cycle }, body.reason);
      else {
        const currency = oneOf(body.currency, ['PKR', 'USD'] as const);
        const days = body.trialDays ? int(body.trialDays, 1, 90) : null;
        const was = text(body.was, 20);
        if (!currency || !was) return fail('Choose dollars or rupees, and send the status the company had.');
        if (body.trialDays && days === null) return fail('A trial lasts 1 to 90 days.');
        await staffDo(req, s, 'staff_start_subscription', { ...terms, p_was_status: was, p_cycle: cycle, p_currency: currency, p_trial_days: days }, body.reason);
      }
    }
    return json({ ok: true });
  });
}
