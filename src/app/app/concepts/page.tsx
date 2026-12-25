import Link from 'next/link';
import { when } from '@/components/prospects/labels';
import { Card, Chip, Empty, PageHeader } from '@/components/ui';
import type { Concept } from '@/lib/concept';
import { tenantDb } from '@/lib/server/db';
import { requirePageSession } from '@/lib/server/session';

type Row = { id: string; prospect_id: string; content: Concept; views: number; expires_at: string; revoked_at: string | null; created_at: string; prospects: { name: string } | null };

/** Every example page the team made. Links are copied and turned off on the prospect. */
export default async function ConceptsPage() {
  const s = await requirePageSession('prospects.read');
  const rows = await tenantDb(s.tenantId).select<Row>('concepts', { select: 'id,prospect_id,content,views,expires_at,revoked_at,created_at,prospects(name)', order: 'created_at.desc', limit: 200 });
  const now = new Date().toISOString();
  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
      <PageHeader title="Concept pages" description="Example websites on private links. Open the prospect to copy a link or turn it off." />
      <Card>
        {rows.length === 0 ? (
          <Empty title="No concept pages yet">Accept a prospect, then make one under Message and offer.</Empty>
        ) : (
          <ul className="-my-2 divide-y divide-line text-sm">
            {rows.map((r) => {
              const live = !r.revoked_at && r.expires_at > now;
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-3 py-3">
                  <span className="min-w-0 flex-1">
                    <Link href={`/app/prospects/${r.prospect_id}#offer`} className="block break-words font-medium hover:underline">
                      {r.prospects?.name}
                    </Link>
                    <span className="break-words text-xs text-fg-subtle">{r.content.headline}</span>
                  </span>
                  <span className="text-xs text-fg-muted">
                    Opened {r.views} {r.views === 1 ? 'time' : 'times'}, including by you
                  </span>
                  <Chip tone={live ? 'brand' : 'neutral'}>{live ? `Ends ${when(r.expires_at)}` : r.revoked_at ? 'Turned off' : 'Ended'}</Chip>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
