import Invoices from '@/components/staff/Invoices';
import { PageHeader } from '@/components/ui';
import { requireStaffPage } from '@/lib/server/staff';
import { staffCan } from '@/lib/staff';

export default async function Page() {
  const s = await requireStaffPage('invoices.read');
  return (
    <>
      <PageHeader title="Invoices" description="Payments arrive by bank or wallet. Confirm them here after you saw the money." />
      <Invoices canSettle={staffCan(s.role, 'payments.confirm')} />
    </>
  );
}
