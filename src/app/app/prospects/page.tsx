import Prospects from '@/components/prospects/Prospects';
import { ButtonLink, PageHeader } from '@/components/ui';
import { can, canExport } from '@/lib/roles';
import { requirePageSession } from '@/lib/server/session';

const FILTERS = ['q', 'status', 'country', 'tag', 'owner', 'sort'] as const;

export default async function ProspectsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePageSession('prospects.read');
  const asked = await searchParams;
  const start = Object.fromEntries(FILTERS.flatMap((k) => (typeof asked[k] === 'string' ? [[k, asked[k]]] : [])));
  const canEdit = can(s.role, 'prospects.write');
  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <PageHeader
        title="Prospects"
        description="Every business your team has added."
        actions={
          <>
            {canExport(s) && (
              <a href="/api/app/export" download className="inline-flex h-10 items-center rounded-lg border border-line-strong bg-elevated px-4 text-sm font-medium hover:bg-muted">
                Export CSV
              </a>
            )}
            {canEdit && (
              <ButtonLink href="/app/prospects/import" tone="primary">
                Add prospects
              </ButtonLink>
            )}
          </>
        }
      />
      <Prospects start={start} canEdit={canEdit} canDelete={can(s.role, 'prospects.delete')} />
    </div>
  );
}
