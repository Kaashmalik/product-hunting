'use client';

import { useState } from 'react';
import { api, Button, Card, ErrorText } from '@/components/ui';

/** Shown until the address is confirmed. */
export default function EmailSection({ email }: { email: string }) {
  const [state, setState] = useState<'ask' | 'busy' | 'sent'>('ask');
  const [error, setError] = useState<string | null>(null);
  async function send() {
    setState('busy');
    setError(null);
    try {
      await api('/api/app/security/verify', { method: 'POST', json: {} });
      setState('sent');
    } catch (e) {
      setError((e as Error).message);
      setState('ask');
    }
  }
  return (
    <Card title="Confirm your email address">
      <div className="space-y-3">
        <p className="text-sm text-fg-muted">
          Open the link we sent to <strong className="font-semibold text-fg">{email}</strong>. It shows that password links reach you, and you need it to invite people.
        </p>
        {state === 'sent' ? (
          <p role="status" className="rounded-lg bg-accent-soft px-3 py-2 text-sm text-accent">
            Sent. It can take a few minutes. Look in your spam folder too.
          </p>
        ) : (
          <Button onClick={send} disabled={state === 'busy'}>
            {state === 'busy' ? 'Sending…' : 'Send a new link'}
          </Button>
        )}
        <ErrorText message={error} />
      </div>
    </Card>
  );
}
