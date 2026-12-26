import Companies from '@/components/staff/Companies';
import { PageHeader } from '@/components/ui';
import { requireStaffPage } from '@/lib/server/staff';

export default async function Page() {
  await requireStaffPage('companies.read');
  return (
    <>
      <PageHeader title="Companies" description="Every customer, with plan and this month’s use." />
      <Companies />
    </>
  );
}
