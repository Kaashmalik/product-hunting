import Runs from '@/components/Runs';
import { PageHeader } from '@/components/ui';
import { COUNTRY_CODES } from '@/lib/places';
import { can } from '@/lib/roles';
import { requirePageSession } from '@/lib/server/session';
import { oneOf } from '@/lib/validate';

export default async function RunsPage() {
  const s = await requirePageSession('prospects.read');
  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
      <PageHeader title="Searches and checks" description="What is running, what finished, and what to try again." />
      <Runs canEdit={can(s.role, 'prospects.write')} country={oneOf(s.tenant.country, COUNTRY_CODES) ?? 'US'} />
    </div>
  );
}
