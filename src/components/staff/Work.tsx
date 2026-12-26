'use client';

import Link from 'next/link';
import { num, time, useAsk, useStaff, Waiting } from '@/components/staff/parts';
import { api, Button, Card } from '@/components/ui';

const KINDS: Record<string, string> = { audit: 'Website check', delivery: 'CRM send', search: 'Repeating search', email: 'Email' };
type Job = { id: number; kind: string; attempts: number; run_at: string; company: string; company_name: string; crashed: boolean | null; can_retry: boolean };

export default function Work() {
  const { data, error, load } = useStaff<{ waiting: Record<string, number>; jobs: Job[] }>('/api/platform/jobs');
  const { setAsk, dialog } = useAsk(load);
  if (!data) return <Waiting error={error} load={load} />;
  const waiting = Object.entries(data.waiting);
  return (
    <div className="space-y-6">
      <Card title="Waiting or running" actions={<Button size="sm" onClick={load}>Refresh</Button>}>
        <p className="text-sm text-fg-muted">{waiting.length ? waiting.map(([k, n]) => `${KINDS[k] ?? k}: ${num(n)}`).join(', ') : 'Nothing is waiting.'}</p>
      </Card>
      <Card title="Failed for good">
        <p className="mb-2 text-sm text-fg-muted">Each was tried 5 times. The last 30 days, newest first.</p>
        {data.jobs.length ? (
          <ul className="divide-y divide-line text-sm">
            {data.jobs.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                <span className="min-w-0 flex-1 basis-56">
                  <span className="font-medium">{KINDS[j.kind] ?? j.kind}</span> for{' '}
                  <Link href={`/staff/companies/${j.company}`} className="break-words text-brand underline underline-offset-2">
                    {j.company_name}
                  </Link>
                  <span className="block text-xs text-fg-subtle">
                    {time(j.run_at)}, {j.crashed ? 'its worker ended on every try' : 'every try gave an error'}
                    {!j.can_retry && '. Emails cannot be sent again from here: their text is deleted'}
                  </span>
                </span>
                {j.can_retry && (
                  <Button
                    size="sm"
                    aria-label={`Try again: ${KINDS[j.kind]} ${j.id}`}
                    onClick={() =>
                      setAsk({
                        title: `Try again: ${KINDS[j.kind].toLowerCase()} for ${j.company_name}`,
                        effect: `It starts within a minute and gets 5 more tries.${j.kind === 'delivery' ? ' The CRM gets the same id as before, so it can recognise a repeat. It is not sent if the prospect asked not to be contacted or is no longer accepted.' : ''}`,
                        submit: 'Try again',
                        run: async (f) => void (await api('/api/platform/jobs', { method: 'POST', json: { id: j.id, reason: f.reason } })),
                      })
                    }
                  >
                    Try again
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-muted">Nothing failed.</p>
        )}
      </Card>
      {dialog}
    </div>
  );
}
