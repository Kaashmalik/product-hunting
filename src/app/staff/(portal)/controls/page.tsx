import Controls from '@/components/staff/Controls';
import { PageHeader } from '@/components/ui';
import { requireStaffPage } from '@/lib/server/staff';

export default async function Page() {
  await requireStaffPage('switches.manage');
  return (
    <>
      <PageHeader title="Platform switches" description="For emergencies: stops one kind of work for every company." />
      <Controls />
    </>
  );
}
