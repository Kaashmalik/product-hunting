'use client';

import { useState } from 'react';
import { LogList, useStaff, Waiting, type LogRow } from '@/components/staff/parts';
import { api, Button, Card, Empty, ErrorText } from '@/components/ui';

type Page = { rows: LogRow[]; more: boolean };
function Rows({ kind }: { kind: 'admin' | 'security' }) {
  const path = `/api/platform/log?kind=${kind}`;
  const { data, error, load } = useStaff<Page>(path);
  const [older, setOlder] = useState<Page | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  if (!data) return <Waiting error={error} load={load} />;
  const rows = [...data.rows, ...(older?.rows ?? [])];
  if (!rows.length) return <Empty title="Nothing yet">{kind === 'admin' ? 'Every change staff make is listed here.' : 'Sign-ins, wrong passwords and refused actions are listed here.'}</Empty>;
  const next = () =>
    api<Page>(`${path}&before=${rows.at(-1)!.id}`).then(
      (p) => {
        setOlder({ rows: [...(older?.rows ?? []), ...p.rows], more: p.more });
        setFailed(null);
      },
      (e: Error) => setFailed(e.message),
    );
  return (
    <>
      <LogList rows={rows} />
      <ErrorText message={failed} />
      {(older ?? data).more && (
        <Button className="mt-3" onClick={next}>
          Show older
        </Button>
      )}
    </>
  );
}

export default function Log() {
  const [kind, setKind] = useState<'admin' | 'security'>('admin');
  return (
    <Card>
      <div className="mb-3 flex gap-2" role="group" aria-label="Which log">
        {(['admin', 'security'] as const).map((k) => (
          <Button key={k} size="sm" aria-pressed={kind === k} tone={kind === k ? 'primary' : 'secondary'} onClick={() => setKind(k)}>
            {k === 'admin' ? 'Changes' : 'Security'}
          </Button>
        ))}
      </div>
      <Rows key={kind} kind={kind} />
    </Card>
  );
}
