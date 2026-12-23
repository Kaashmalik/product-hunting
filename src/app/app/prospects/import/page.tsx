import ImportProspects from '@/components/prospects/ImportProspects';
import { PageHeader } from '@/components/ui';
import { COUNTRY_CODES } from '@/lib/places';
import { requirePageSession } from '@/lib/server/session';
import { oneOf } from '@/lib/validate';

export default async function ImportPage() {
  const s = await requirePageSession('prospects.write');
  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6">
      <PageHeader title="Add prospects" description="You see what will be added before anything is saved. Businesses already in your list are skipped." />
      <ImportProspects defaultCountry={oneOf(s.tenant.country, COUNTRY_CODES) ?? 'US'} />
    </div>
  );
}
