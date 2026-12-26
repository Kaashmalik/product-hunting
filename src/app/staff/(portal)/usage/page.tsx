import Usage from '@/components/staff/Usage';
import { PageHeader } from '@/components/ui';
import { requireStaffPage } from '@/lib/server/staff';

export default async function Page() {
  await requireStaffPage('usage.read');
  return (
    <>
      <PageHeader title="Usage and costs" description="This month, for the platform and for each company." />
      <Usage />
    </>
  );
}
