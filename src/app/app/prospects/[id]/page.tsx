import { notFound } from 'next/navigation';
import ProspectView from '@/components/prospects/ProspectView';
import { can } from '@/lib/roles';
import { requirePageSession } from '@/lib/server/session';
import { uuid } from '@/lib/validate';

export default async function ProspectPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePageSession('prospects.read');
  const id = uuid((await params).id);
  if (!id) notFound();
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <ProspectView id={id} canEdit={can(s.role, 'prospects.write')} canDelete={can(s.role, 'prospects.delete')} canSetUp={can(s.role, 'settings.manage')} address={s.tenant.sender_address} />
    </div>
  );
}
