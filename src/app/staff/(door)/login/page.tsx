import { redirect } from 'next/navigation';
import { StaffLogin } from '@/components/staff/Door';
import { readStaff } from '@/lib/server/staff';

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (await readStaff()) redirect('/staff');
  const { changed } = await searchParams;
  return (
    <>
      <h1 className="mb-2 text-2xl font-bold">MTK staff</h1>
      <p className="mb-6 text-sm text-fg-muted">For people who run the platform. Customers sign in on their own page.</p>
      {changed && (
        <p role="status" className="mb-4 rounded-lg bg-accent-soft px-3 py-2 text-sm text-accent">
          Your password is saved. Sign in with it.
        </p>
      )}
      <StaffLogin />
    </>
  );
}
