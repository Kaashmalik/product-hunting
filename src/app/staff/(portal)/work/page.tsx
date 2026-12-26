import Work from '@/components/staff/Work';
import { PageHeader } from '@/components/ui';
import { requireStaffPage } from '@/lib/server/staff';

export default async function Page() {
  await requireStaffPage('work.read');
  return (
    <>
      <PageHeader title="Background work" description="Checks, sends, searches and emails that run by themselves." />
      <Work />
    </>
  );
}
