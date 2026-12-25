import Link from 'next/link';
import { when } from '@/components/prospects/labels';
import { Card, Chip, Empty, PageHeader } from '@/components/ui';
import { CRM_STAGES, type CrmStage } from '@/lib/crm-events';
import { tenantDb } from '@/lib/server/db';
import { requirePageSession } from '@/lib/server/session';

type Row = { id: string; prospect_id: string; status: 'pending' | 'sent' | 'failed'; message: string | null; created_at: string; sent_at: string | null; prospects: { name: string; crm_stage: CrmStage | null } | null; connections: { name: string } | null };
const STATUS = { pending: ['Waiting', 'neutral'], sent: ['Sent', 'brand'], failed: ['Failed', 'attention'] } as const;

/** Everything sent to a CRM, failed ones first, with the stage the CRM reported back. */
export default async function SendsPage() {
  const s = await requirePageSession('prospects.read');
  const rows = await tenantDb(s.tenantId).select<Row>('deliveries', { select: 'id,prospect_id,status,message,created_at,sent_at,prospects(name,crm_stage),connections(name)', order: 'created_at.desc', limit: 200 });
  rows.sort((a, b) => Number(b.status === 'failed') - Number(a.status === 'failed'));
  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
      <PageHeader title="CRM sends" description="The last 200 prospects passed to your CRM. To try a failed one again, open the prospect." />
      <Card>
        {rows.length === 0 ? (
          <Empty title="Nothing sent yet">Accept a prospect, then send it to your CRM from its page. You see exactly what goes out first.</Empty>
        ) : (
          <ul className="-my-2 divide-y divide-line text-sm">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
                <span className="min-w-0 flex-1">
                  <Link href={`/app/prospects/${r.prospect_id}`} className="block break-words font-medium hover:underline">
                    {r.prospects?.name}
                  </Link>
                  <span className="text-xs text-fg-subtle">
                    To {r.connections?.name}, {when(r.sent_at ?? r.created_at)}
                  </span>
                  {r.status === 'failed' && r.message && <span className="block text-xs text-attention">{r.message}</span>}
                </span>
                {r.prospects?.crm_stage && <Chip tone="human">{CRM_STAGES[r.prospects.crm_stage].label} in the CRM</Chip>}
                <Chip tone={STATUS[r.status][1]}>{STATUS[r.status][0]}</Chip>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
