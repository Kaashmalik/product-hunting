import CompanySection from '@/components/settings/CompanySection';
import ConnectionsSection from '@/components/settings/ConnectionsSection';
import TeamSection from '@/components/settings/TeamSection';
import { PageHeader } from '@/components/ui';
import { can } from '@/lib/roles';
import { requirePageSession } from '@/lib/server/session';

export default async function SettingsPage() {
  const s = await requirePageSession('settings.manage');
  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6">
      <PageHeader title="Settings" description="Your company, your CRM and your team." />
      <CompanySection tenant={s.tenant} isOwner={s.role === 'owner'} hasTwoStep={s.totpEnabled} />
      <ConnectionsSection address={process.env.APP_URL?.replace(/\/+$/, '') ?? ''} />
      {can(s.role, 'team.manage') && <TeamSection me={s.memberId} myRole={s.role} />}
    </div>
  );
}
