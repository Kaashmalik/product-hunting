import { PAY_METHODS } from '@/lib/plans';
import { fail, json, readJson } from '@/lib/server/api';
import { staffDo, withStaff } from '@/lib/server/staff';
import { int, oneOf, text, uuid } from '@/lib/validate';

/** `payment` and `amount`: money already given back, or kept as credit. `id` and `credit`: a credit without a payment. Neither changes an invoice. */
export function POST(req: Request) {
  return withStaff(req, 'refunds.manage', async (s) => {
    const body = await readJson(req);
    const [id, payment] = [uuid(body.id), uuid(body.payment)];
    if (payment) {
      const method = oneOf(body.method, PAY_METHODS);
      const amount = int(body.amount, 1, 10_000_000_000);
      const reference = text(body.reference, 120, 2);
      if (!method || amount === null) return fail('Enter how it was given back and an amount.');
      if (method !== 'credit' && !reference) return fail('Enter the reference of the transfer back.');
      await staffDo(req, s, 'staff_refund', { p_payment: payment, p_amount: amount, p_method: method, p_reference: reference }, body.reason);
      return json({ ok: true });
    }
    const amount = int(body.credit, -10_000_000_000, 10_000_000_000);
    const currency = oneOf(body.currency, ['PKR', 'USD'] as const);
    if (!id || !amount || !currency) return fail('Enter an amount and its currency.');
    await staffDo(req, s, 'staff_credit', { p_tenant: id, p_currency: currency, p_amount: amount }, body.reason);
    return json({ ok: true });
  });
}
