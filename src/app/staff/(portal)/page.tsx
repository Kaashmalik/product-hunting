import Overview from '@/components/staff/Overview';
import { ErrorText, PageHeader } from '@/components/ui';
import { requireStaffPage } from '@/lib/server/staff';

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaffPage();
  const { denied } = await searchParams;
  return (
    <>
      <PageHeader title="Platform overview" description="Customers, money and work in totals. Prospects belong to the customers and are never shown here." />
      {denied && <ErrorText message="Your role cannot open that page. Ask a platform owner." />}
      <Overview />
    </>
  );
}
