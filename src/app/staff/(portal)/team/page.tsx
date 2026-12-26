import Team from '@/components/staff/Team';
import { PageHeader } from '@/components/ui';
import { requireStaffPage } from '@/lib/server/staff';
import { staffCan } from '@/lib/staff';

export default async function Page() {
  const s = await requireStaffPage('staff.read');
  return (
    <>
      <PageHeader title="People and roles" description="Who can open this portal, and what they may do." />
      <Team canManage={staffCan(s.role, 'staff.manage')} />
    </>
  );
}
