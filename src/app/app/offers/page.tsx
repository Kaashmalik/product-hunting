import Offers from '@/components/Offers';
import { PageHeader } from '@/components/ui';
import { requirePageSession } from '@/lib/server/session';

export default async function OffersPage() {
  await requirePageSession('settings.manage');
  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6">
      <PageHeader title="Offers" description="Scores use these to judge fit, and AI drafts may only offer something from this list. Changing an offer updates every score." />
      <Offers />
    </div>
  );
}
