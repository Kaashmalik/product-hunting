import { fail, json, readJson } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { staffDo, withStaff } from '@/lib/server/staff';
import { planStatuses } from '@/lib/server/sweeps';
import { oneOf, text, uuid } from '@/lib/validate';

/** Open invoices first, then the newest. */
export function GET(req: Request) {
  return withStaff(req, 'invoices.read', async () => {
    const select = 'id,tenant_id,number,period_start,period_end,currency,total,status,reference,paid_at,created_at,tenants(name)';
    const [open, settled] = await Promise.all([systemDb.select('invoices', { status: 'eq.open', select, order: 'created_at.asc', limit: 500 }), systemDb.select('invoices', { status: 'neq.open', select, order: 'created_at.desc', limit: 200 })]);
    return json({ open, settled });
  });
}

/** Records a bank or wallet payment, or voids an invoice. An invoice is settled once and never changed after. */
export function PATCH(req: Request) {
  return withStaff(req, 'payments.confirm', async (s) => {
    const body = await readJson(req);
    const id = uuid(body.id);
    const action = oneOf(body.action, ['mark_paid', 'void'] as const);
    if (!id || !action) return fail('Send id and action: mark_paid or void.');
    const reference = action === 'void' ? null : text(body.reference, 120, 2);
    if (action === 'mark_paid' && !reference) return fail('Enter the payment reference from the bank or wallet.');
    await staffDo(req, s, 'staff_settle_invoice', { p_invoice: id, p_paid: action === 'mark_paid', p_reference: reference }, body.reason);
    await planStatuses();
    return json({ ok: true });
  });
}
