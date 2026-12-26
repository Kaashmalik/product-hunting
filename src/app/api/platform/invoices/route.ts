import { bearerProblem, fail, json, readJson } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { auditStaff } from '@/lib/server/ops';
import { planStatuses } from '@/lib/server/sweeps';
import { oneOf, text, uuid } from '@/lib/validate';

/** MTK staff only: records a bank or wallet payment, or voids an invoice. */
export async function PATCH(req: Request) {
  const denied = await bearerProblem(req, 'PLATFORM_ADMIN_SECRET');
  if (denied) return denied;
  const body = await readJson(req);
  const id = uuid(body.id);
  const action = oneOf(body.action, ['mark_paid', 'void'] as const);
  const reference = text(body.reference, 120, 2);
  const by = text(body.by, 80, 2);
  if (!id || !action) return fail('Send id and action: mark_paid or void.');
  if (!reference) return fail('Send a reference: the payment id, or why it is void.');
  if (!by) return fail('Send by: your name. It is kept in the staff log.');
  const paid = action === 'mark_paid';
  const [invoice] = await systemDb.update<{ tenant_id: string; number: string }>('invoices', { id: `eq.${id}`, status: 'eq.open' }, { status: paid ? 'paid' : 'void', reference, ...(paid ? { paid_at: new Date().toISOString() } : {}) });
  if (!invoice) return fail('No open invoice with that id.', 404);
  await auditStaff(req, by, invoice.tenant_id, paid ? 'invoice.paid' : 'invoice.void', invoice.number, { reference });
  await planStatuses();
  return json({ ok: true });
}
