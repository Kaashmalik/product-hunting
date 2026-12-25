import Link from 'next/link';
import { when } from '@/components/prospects/labels';
import { Card, Chip, Empty, PageHeader } from '@/components/ui';
import { price, PROPOSAL_LABELS, total } from '@/lib/proposal';
import { tenantDb } from '@/lib/server/db';
import { requirePageSession } from '@/lib/server/session';
import type { ProposalRow } from '@/lib/types';

/** Every proposal, those waiting for approval first. */
export default async function ProposalsPage() {
  const s = await requirePageSession('prospects.read');
  const rows = await tenantDb(s.tenantId).select<ProposalRow>('proposals', { select: 'id,prospect_id,content,state,version,updated_at,prospects(name)', order: 'updated_at.desc', limit: 200 });
  rows.sort((a, b) => Number(b.state === 'review') - Number(a.state === 'review'));
  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
      <PageHeader title="Proposals" description="Work and prices for accepted prospects, approved before they go out." />
      <Card>
        {rows.length === 0 ? (
          <Empty title="No proposals yet">Accept a prospect, then start one under Message and offer.</Empty>
        ) : (
          <ul className="-my-2 divide-y divide-line text-sm">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-3">
                <span className="min-w-0 flex-1">
                  <Link href={`/app/proposals/${r.id}`} className="block break-words font-medium hover:underline">
                    {r.content.title}
                  </Link>
                  <span className="text-xs text-fg-subtle">
                    For {r.prospects?.name}, changed {when(r.updated_at)}
                  </span>
                </span>
                {total(r.content) > 0 && <span className="font-medium">{price(total(r.content), r.content.currency)}</span>}
                <Chip tone={r.state === 'approved' ? 'brand' : r.state === 'review' ? 'ai' : 'neutral'}>{PROPOSAL_LABELS[r.state]}</Chip>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
