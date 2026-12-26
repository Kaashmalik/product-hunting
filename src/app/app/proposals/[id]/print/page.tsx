import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import PrintButton from '@/components/proposals/PrintButton';
import { ProposalDocument } from '@/components/proposals/ProposalDocument';
import { isExpired } from '@/lib/proposal';
import { isSuppressed } from '@/lib/server/api';
import { tenantDb } from '@/lib/server/db';
import { requirePageSession } from '@/lib/server/session';
import type { ProposalRow } from '@/lib/types';
import { uuid } from '@/lib/validate';

export const metadata: Metadata = { title: 'Proposal' };

/** The proposal as paper. Nothing is sent from here: people print it or save it as a PDF. */
export default async function PrintPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePageSession('prospects.read');
  const id = uuid((await params).id);
  const row = id ? await tenantDb(s.tenantId).one<ProposalRow>('proposals', { id: `eq.${id}`, select: '*,prospects(name)' }) : null;
  if (!row) notFound();
  if (await isSuppressed(s, row.prospect_id))
    return (
      <div className="mx-auto max-w-3xl space-y-3 px-4 py-6 sm:px-6">
        <p className="rounded-lg bg-attention-soft px-3 py-2 text-sm text-attention">They asked not to be contacted, so this proposal cannot be printed or sent.</p>
        <Link href={`/app/proposals/${row.id}`} className="text-sm text-fg-muted hover:text-fg">
          Back to the proposal
        </Link>
      </div>
    );
  const approved = row.state === 'approved';
  const localDay = new Intl.DateTimeFormat('en-CA', { timeZone: s.tenant.timezone });
  const today = localDay.format(new Date());
  return (
    <div className="mx-auto max-w-3xl px-4 py-6 print:max-w-none print:p-0 sm:px-6">
      <div className="no-print mb-6 flex flex-wrap items-center justify-between gap-3">
        <Link href={`/app/proposals/${row.id}`} className="text-sm text-fg-muted hover:text-fg">
          Back to the proposal
        </Link>
        <PrintButton approved={approved} />
      </div>
      {isExpired(row.content.valid_until, today) && <p className="no-print mb-4 rounded-lg bg-ai-soft px-3 py-2 text-sm text-ai">The end date has passed. Change it before you use this.</p>}
      <div className="rounded-xl border border-line bg-elevated p-6 print:border-0 print:p-0 sm:p-12">
        <ProposalDocument p={row.content} from={s.tenant.name} to={row.prospects?.name ?? ''} about={s.tenant.sender_about} address={s.tenant.sender_address} date={localDay.format(new Date(row.approved_at ?? row.updated_at))} approved={approved} />
      </div>
    </div>
  );
}
