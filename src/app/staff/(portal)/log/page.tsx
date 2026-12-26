import Log from '@/components/staff/Log';
import { PageHeader } from '@/components/ui';
import { requireStaffPage } from '@/lib/server/staff';

export default async function Page() {
  await requireStaffPage('log.read');
  return (
    <>
      <PageHeader title="Staff log" description="What staff did and why, and who signed in. The app cannot change these entries. They are kept for 2 years." />
      <Log />
    </>
  );
}
