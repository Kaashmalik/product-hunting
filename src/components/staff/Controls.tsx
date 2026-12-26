'use client';

import type { SwitchRow } from '@/components/staff/Overview';
import { time, useAsk, useStaff, Waiting } from '@/components/staff/parts';
import { api, Button, Card, Chip } from '@/components/ui';
import { FEATURE_NAMES, type Feature } from '@/lib/staff';

const STOPS: Record<Feature, string> = {
  search: 'No company can search for businesses, and repeating searches wait.',
  checks: 'No company can start website checks, and waiting checks hold.',
  ai: 'No company can make AI drafts, so AI spending stops.',
  crm: 'Nothing is sent to any CRM, and waiting sends hold.',
  concepts: 'No concept pages can be made, and links already shared stop opening.',
};

/** The emergency switches: one kind of work, for every company at once. */
export default function Controls() {
  const { data, error, load } = useStaff<{ switches: SwitchRow[] }>('/api/platform/overview');
  const { setAsk, dialog } = useAsk(load);
  if (!data) return <Waiting error={error} load={load} />;
  return (
    <Card>
      <ul className="-my-2 divide-y divide-line text-sm">
        {data.switches.map((s) => (
          <li key={s.name} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3.5">
            <span className="min-w-0 flex-1 basis-56">
              <span className="font-semibold">{FEATURE_NAMES[s.name]}</span>
              <span className="block text-fg-muted">{STOPS[s.name]}</span>
              {s.reason && (
                <span className="block break-words text-xs text-fg-subtle">
                  {s.paused ? 'Paused' : 'Started'} {time(s.updated_at)}: {s.reason}
                </span>
              )}
            </span>
            <Chip tone={s.paused ? 'attention' : 'brand'}>{s.paused ? 'Paused' : 'Running'}</Chip>
            <Button
              size="sm"
              tone={s.paused ? 'primary' : 'danger'}
              aria-label={`${s.paused ? 'Start' : 'Pause'} ${FEATURE_NAMES[s.name]} for every company`}
              onClick={() =>
                setAsk({
                  title: `${s.paused ? 'Start' : 'Pause'} ${FEATURE_NAMES[s.name]} for every company`,
                  effect: s.paused ? 'It works again for everyone, and waiting work continues.' : `${STOPS[s.name]} People see that MTK paused it.`,
                  submit: s.paused ? 'Start for everyone' : 'Pause for everyone',
                  danger: !s.paused,
                  run: async (f) => void (await api('/api/platform/switches', { method: 'PATCH', json: { name: s.name, paused: !s.paused, reason: f.reason } })),
                })
              }
            >
              {s.paused ? 'Start' : 'Pause'}
            </Button>
          </li>
        ))}
      </ul>
      {dialog}
    </Card>
  );
}
