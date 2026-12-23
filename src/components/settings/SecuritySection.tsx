'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, Button, Card, ErrorText, Field, Input } from '@/components/ui';

/** Two-step sign-in with an authenticator app (TOTP). */
export default function SecuritySection({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [setup, setSetup] = useState<{ secret: string; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(body: Record<string, unknown>, after?: (data: { secret: string; url: string }) => void) {
    setBusy(true);
    setError(null);
    try {
      const data = await api<{ secret: string; url: string }>('/api/app/security/totp', { method: 'POST', json: body });
      if (after) after(data);
      else {
        setSetup(null);
        router.refresh();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Two-step sign-in">
      {enabled ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            run({ action: 'disable', code: f.get('code'), password: f.get('password') });
          }}
        >
          <p className="text-sm text-fg-muted">On. You enter a code from your authenticator app each time you sign in.</p>
          <Field label="Your password">
            <Input name="password" type="password" autoComplete="current-password" required />
          </Field>
          <Field label="Current code, to turn it off">
            <Input name="code" inputMode="numeric" autoComplete="one-time-code" required />
          </Field>
          <Button tone="danger" type="submit" disabled={busy}>
            Turn off two-step sign-in
          </Button>
        </form>
      ) : setup ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            run({ action: 'enable', secret: setup.secret, code: f.get('code'), password: f.get('password') });
          }}
        >
          <p className="text-sm text-fg-muted">
            In Google Authenticator, Authy or 1Password, add an account with this key, or open the link on your phone.
          </p>
          <code className="block break-all rounded-xl bg-muted p-3 text-sm tracking-widest">{setup.secret}</code>
          <a href={setup.url} className="text-sm font-semibold text-brand">
            Open in authenticator app
          </a>
          <Field label="Your password">
            <Input name="password" type="password" autoComplete="current-password" required />
          </Field>
          <Field label="Code from the app">
            <Input name="code" inputMode="numeric" autoComplete="one-time-code" required autoFocus />
          </Field>
          <Button tone="primary" type="submit" disabled={busy}>
            Turn on two-step sign-in
          </Button>
        </form>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-fg-muted">Off. Turn it on so a stolen password is not enough to open your prospects.</p>
          <p className="text-xs text-fg-subtle">Turning it on or off signs you out on your other devices.</p>
          <Button tone="primary" disabled={busy} onClick={() => run({ action: 'start' }, setSetup)}>
            Set up two-step sign-in
          </Button>
        </div>
      )}
      <div className="mt-3">
        <ErrorText message={error} />
      </div>
    </Card>
  );
}
