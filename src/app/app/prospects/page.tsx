import Link from 'next/link';
import Prospects from '@/components/prospects/Prospects';
import { PageHeader } from '@/components/ui';
import { can } from '@/lib/roles';
import { requirePageSession } from '@/lib/server/session';

export default async function ProspectsPage({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const s = await requirePageSession('prospects.read');
  const { denied } = await searchParams;
  const canEdit = can(s.role, 'prospects.write');
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <PageHeader
        title="Prospects"
        description="Businesses your team is looking at."
        actions={
          <>
            <a href="/api/app/export" download className="inline-flex h-10 items-center rounded-[10px] border border-line-strong bg-elevated px-4 text-sm font-medium hover:bg-muted">
              Export CSV
            </a>
            {canEdit && (
              <Link href="/app/prospects/import" className="inline-flex h-10 items-center rounded-[10px] bg-cta px-4 text-sm font-semibold text-on-cta hover:bg-cta-hover">
                Add prospects
              </Link>
            )}
          </>
        }
      />
      {denied && (
        <p role="alert" className="rounded-[10px] bg-attention-soft px-3 py-2 text-sm text-attention">
          Your role cannot open that page. Ask the owner or an admin.
        </p>
      )}
      <Prospects canEdit={canEdit} canDelete={can(s.role, 'prospects.delete')} />
    </div>
  );
}
