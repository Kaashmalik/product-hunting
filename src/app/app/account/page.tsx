import SecuritySection from '@/components/settings/SecuritySection';
import { Card, PageHeader } from '@/components/ui';
import { ROLE_LABELS } from '@/lib/roles';
import { requirePageSession } from '@/lib/server/session';

export default async function AccountPage() {
  const s = await requirePageSession();
  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6">
      <PageHeader title="My account" />
      <Card title="You">
        <dl className="grid gap-2 text-sm sm:grid-cols-[140px_1fr]">
          <dt className="text-fg-subtle">Name</dt>
          <dd>{s.name}</dd>
          <dt className="text-fg-subtle">Email</dt>
          <dd>{s.email}</dd>
          <dt className="text-fg-subtle">Role</dt>
          <dd>{ROLE_LABELS[s.role]}</dd>
        </dl>
      </Card>
      <SecuritySection enabled={s.totpEnabled} />
    </div>
  );
}
