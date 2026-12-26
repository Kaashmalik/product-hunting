'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, Button, ErrorText } from '@/components/ui';

/** Asks once more before it ends. `until` is null when the paid time is already over. */
export function EndSubscription({ ending, until }: { ending: boolean; until: string | null }) {
  const router = useRouter();
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send(next: boolean) {
    setBusy(true);
    setError(null);
    try {
      await api('/api/app/billing', { method: 'PATCH', json: { ending: next } });
      setSure(false);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-3 space-y-2 text-sm">
      {ending ? (
        <Button size="sm" disabled={busy} onClick={() => send(false)}>
          Keep my subscription
        </Button>
      ) : sure ? (
        <div role="group" aria-label="End the subscription" className="space-y-2 rounded-xl bg-muted/50 p-3">
          <p>{until ? `You can work until ${until}. After that you can still read and export everything. You can change your mind until then.` : 'Your paid time is over, so new work stops now. You can still read and export everything.'}</p>
          <span className="flex flex-wrap gap-2">
            <Button size="sm" tone="danger" disabled={busy} onClick={() => send(true)} autoFocus>
              End the subscription
            </Button>
            <Button size="sm" disabled={busy} onClick={() => setSure(false)}>
              Go back
            </Button>
          </span>
        </div>
      ) : (
        <Button size="sm" onClick={() => setSure(true)}>
          End the subscription
        </Button>
      )}
      <ErrorText message={error} />
    </div>
  );
}
