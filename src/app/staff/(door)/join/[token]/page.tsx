import { StaffJoin } from '@/components/staff/Door';

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  return (
    <>
      <h1 className="mb-6 text-2xl font-bold">Choose your staff password</h1>
      <StaffJoin token={(await params).token} />
    </>
  );
}
