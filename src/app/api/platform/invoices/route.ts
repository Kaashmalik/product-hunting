import { PAY_METHODS } from '@/lib/plans';
import { fail, json, readJson } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { staffDo, withStaff } from '@/lib/server/staff';
import { planStatuses } from '@/lib/server/sweeps';
import { date, int, oneOf, text, uuid } from '@/lib/validate';

/** Open invoices first, then the newest. */
export function GET(req: Request) {
  return withStaff(req, 'invoices.read', async () => {
    const select = 'id,tenant_id,number,kind,period_start,period_end,due_on,lines,currency,total,status,reference,paid_at,created_at,tenants(name)';
    const [open, settled, parts] = await Promise.all([
      systemDb.select('invoices', { status: 'eq.open', select, order: 'created_at.asc', limit: 500 }), systemDb.select('invoices', { status: 'neq.open', select, order: 'created_at.desc', limit: 200 }),
      systemDb.selectAll<{ invoice_id: string; kind: string; amount: number }>('payments', { select: 'id,invoice_id,kind,amount' }),
    ]);
    const paid: Record<string, number> = {};
    for (const p of parts) paid[p.invoice_id] = (paid[p.invoice_id] ?? 0) + (p.kind === 'payment' ? 1 : -1) * Number(p.amount);
    return json({ open, settled, paid });
  });
}

/** Records money that arrived, or credit used, for an open invoice: all of it or a part. Paid in full, a prepaid term begins. */
export function POST(req: Request) {
  return withStaff(req, 'payments.confirm', async (s) => {
    const body = await readJson(req);
    const id = uuid(body.id);
    const method = oneOf(body.method, PAY_METHODS);
    const amount = int(body.amount, 1, 10_000_000_000);
    const reference = text(body.reference, 120, 2);
    const paidOn = body.paidOn ? date(body.paidOn) : null;
    if (!id || !method || amount === null) return fail('Enter how it was paid and an amount.');
    if (method !== 'credit' && !reference) return fail('Enter the payment reference from the bank or wallet.');
    if (body.paidOn && !paidOn) return fail('Enter the day the money arrived.');
    await staffDo(req, s, 'staff_record_payment', { p_invoice: id, p_amount: amount, p_method: method, p_reference: reference, p_paid_on: paidOn }, body.reason);
    await planStatuses();
    return json({ ok: true });
  });
}

/** `mark_paid`: everything still open arrived by bank. `void`: nobody has to pay it. An invoice is settled once and never changed after. */
export function PATCH(req: Request) {
  return withStaff(req, 'payments.confirm', async (s) => {
    const body = await readJson(req);
    const id = uuid(body.id);
    const action = oneOf(body.action, ['mark_paid', 'void'] as const);
    if (!id || !action) return fail('Send id and action: mark_paid or void.');
    const reference = action === 'void' ? null : text(body.reference, 120, 2);
    if (action === 'mark_paid' && !reference) return fail('Enter the payment reference from the bank or wallet.');
    if (action === 'void') await staffDo(req, s, 'staff_void_invoice', { p_invoice: id }, body.reason);
    else await staffDo(req, s, 'staff_record_payment', { p_invoice: id, p_amount: null, p_method: 'bank', p_reference: reference, p_paid_on: null }, body.reason);
    await planStatuses();
    return json({ ok: true });
  });
}
