import Account from '@/components/staff/Account';
import { PageHeader } from '@/components/ui';
import { requireStaffPage } from '@/lib/server/staff';

export default async function Page() {
  await requireStaffPage();
  return (
    <>
      <PageHeader title="My staff account" description="Your devices, password and second step." />
      <Account />
    </>
  );
}
