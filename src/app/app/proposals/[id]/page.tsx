import Link from 'next/link';
import { notFound } from 'next/navigation';
import ProposalEditor from '@/components/proposals/ProposalEditor';
import { PageHeader } from '@/components/ui';
import type { OfferPrice } from '@/lib/proposal';
import { can } from '@/lib/roles';
import { tenantDb } from '@/lib/server/db';
import { requirePageSession } from '@/lib/server/session';
import type { ProposalRow } from '@/lib/types';
import { uuid } from '@/lib/validate';

export default async function ProposalPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePageSession('prospects.read');
  const id = uuid((await params).id);
  const db = tenantDb(s.tenantId);
  const [row, offers] = await Promise.all([id ? db.one<ProposalRow>('proposals', { id: `eq.${id}`, select: '*,prospects(name)' }) : null, db.select<OfferPrice>('offers', { select: 'id,name,price_min,price_max,currency', order: 'name.asc' })]);
  if (!row) notFound();
  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <Link href="/app/proposals" className="text-sm text-fg-muted hover:text-fg">
        All proposals
      </Link>
      <PageHeader title={`Proposal for ${row.prospects?.name}`} />
      <ProposalEditor
        id={row.id}
        prospectId={row.prospect_id}
        content={row.content}
        state={row.state}
        version={row.version}
        offers={offers}
        canEdit={can(s.role, 'prospects.write')}
        canApprove={can(s.role, 'proposals.approve')}
        canSetUp={can(s.role, 'settings.manage')}
      />
    </div>
  );
}
