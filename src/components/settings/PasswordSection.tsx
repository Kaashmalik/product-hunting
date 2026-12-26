'use client';

import { useState } from 'react';
import { api, Button, Card, ErrorText, Field, Input } from '@/components/ui';

export default function PasswordSection() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  return (
    <Card title="Password">
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          setBusy(true);
          setError(null);
          setDone(false);
          try {
            await api('/api/app/security/password', { method: 'POST', json: Object.fromEntries(new FormData(form)) });
            form.reset();
            setDone(true);
          } catch (x) {
            setError((x as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="Current password">
          <Input name="current" type="password" autoComplete="current-password" required />
        </Field>
        <Field label="New password" hint="At least 12 characters. Your other devices are signed out.">
          <Input name="password" type="password" autoComplete="new-password" minLength={12} required />
        </Field>
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Change password'}
        </Button>
        {done && (
          <p role="status" className="rounded-lg bg-accent-soft px-3 py-2 text-sm text-accent">
            Your password was changed.
          </p>
        )}
        <ErrorText message={error} />
      </form>
    </Card>
  );
}
