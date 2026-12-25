import Tasks from '@/components/Tasks';
import { PageHeader } from '@/components/ui';
import { can } from '@/lib/roles';
import { requirePageSession } from '@/lib/server/session';

export default async function TasksPage() {
  const s = await requirePageSession('prospects.read');
  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
      <PageHeader title="Tasks" description="The next steps your team agreed on, soonest first." />
      <Tasks canEdit={can(s.role, 'prospects.write')} />
    </div>
  );
}
