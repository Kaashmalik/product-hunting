import ReviewQueue from '@/components/prospects/ReviewQueue';
import { PageHeader } from '@/components/ui';
import { can } from '@/lib/roles';
import { requirePageSession } from '@/lib/server/session';

export default async function ReviewPage() {
  const s = await requirePageSession('prospects.read');
  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <PageHeader title="Review queue" description="Look at the evidence, then accept or reject. Your answers also show whether the scores can be trusted." />
      <ReviewQueue canEdit={can(s.role, 'prospects.write')} />
    </div>
  );
}
