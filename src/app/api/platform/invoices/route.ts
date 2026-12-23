import { bearerOk, fail, json, readJson } from '@/lib/server/api';
import { systemDb } from '@/lib/server/db';
import { audit } from '@/lib/server/ops';
import { planStatuses } from '@/lib/server/sweeps';
import { oneOf, text, uuid } from '@/lib/validate';

/** MTK staff only: records a bank or wallet payment, or voids an invoice. */
export async function PATCH(req: Request) {
  if (!bearerOk(req, 'PLATFORM_ADMIN_SECRET')) return fail('Not allowed.', 401);
  const body = await readJson(req);
  const id = uuid(body.id);
  const action = oneOf(body.action, ['mark_paid', 'void'] as const);
  const reference = text(body.reference, 120, 2);
  if (!id || !action) return fail('Send id and action: mark_paid or void.');
  if (!reference) return fail('Send a reference: the payment id, or why it is void.');
  const paid = action === 'mark_paid';
  const [invoice] = await systemDb.update<{ tenant_id: string; number: string }>('invoices', { id: `eq.${id}`, status: 'eq.open' }, { status: paid ? 'paid' : 'void', reference, ...(paid ? { paid_at: new Date().toISOString() } : {}) });
  if (!invoice) return fail('No open invoice with that id.', 404);
  await audit(invoice.tenant_id, 'system', paid ? 'invoice.paid' : 'invoice.void', invoice.number, { reference });
  await planStatuses();
  return json({ ok: true });
}
