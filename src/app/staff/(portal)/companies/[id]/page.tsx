import Link from 'next/link';
import CompanyDetail from '@/components/staff/CompanyDetail';
import { requireStaffPage } from '@/lib/server/staff';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireStaffPage('companies.read');
  return (
    <>
      <Link href="/staff/companies" className="text-sm font-semibold text-brand">
        All companies
      </Link>
      <CompanyDetail id={(await params).id} role={s.role} />
    </>
  );
}
