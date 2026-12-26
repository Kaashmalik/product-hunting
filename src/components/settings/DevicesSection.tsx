'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, Button, Card, Chip, ErrorText, Skeleton } from '@/components/ui';
import type { DeviceRow } from '@/lib/types';

const time = (iso: string) => new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

/** Where this person is signed in, with a way to end each one. */
export default function DevicesSection() {
  const [devices, setDevices] = useState<DeviceRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  // The button that was pressed goes away with its device, so the keyboard continues from the message.
  const message = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (done) message.current?.focus();
  }, [done, devices]);
  const load = useCallback(
    () =>
      api<{ sessions: DeviceRow[] }>('/api/app/security/sessions').then(
        (r) => setDevices(r.sessions),
        (e: Error) => setError(e.message),
      ),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  async function end(what: { id: string } | { others: true }, said: string) {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await api('/api/app/security/sessions', { method: 'DELETE', json: what });
      setDone(said);
    } catch (e) {
      setError((e as Error).message);
    }
    await load();
    setBusy(false);
  }
  const others = devices?.filter((d) => !d.current).length ?? 0;
  return (
    <Card title="Where you are signed in">
      <div className="space-y-3">
        <p className="text-sm text-fg-muted">You are signed out after a day without use, and after 14 days in any case. If you do not know a device, sign it out and change your password.</p>
        {!devices && !error && <Skeleton rows={2} />}
        {devices && (
          <ul className="divide-y divide-line">
            {devices.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{d.device}</span> {d.current && <Chip tone="brand">This device</Chip>}
                  <span className="block text-fg-muted">
                    Last used {time(d.last_seen_at)}, signed in {time(d.created_at)}
                  </span>
                </span>
                {!d.current && (
                  <Button size="sm" disabled={busy} onClick={() => end({ id: d.id }, `${d.device} is signed out.`)} aria-label={`Sign out ${d.device}, last used ${time(d.last_seen_at)}`}>
                    Sign out
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {others > 0 && (
          <Button disabled={busy} onClick={() => end({ others: true }, 'Every other device is signed out.')}>
            Sign out all other devices
          </Button>
        )}
        {done && (
          <p ref={message} tabIndex={-1} role="status" className="rounded-lg bg-accent-soft px-3 py-2 text-sm text-accent">
            {done}
          </p>
        )}
        <ErrorText message={error} />
      </div>
    </Card>
  );
}
