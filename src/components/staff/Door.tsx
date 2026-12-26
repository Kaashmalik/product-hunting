'use client';

import Link from 'next/link';
import { useState } from 'react';
import RecoveryCodes from '@/components/settings/RecoveryCodes';
import { api, Button, ErrorText, Field, Input } from '@/components/ui';

/** Signing in to the staff portal: password, then a code; the first time, setting up the second step. */
type Step = 'password' | 'code' | 'recovery' | 'setup' | 'saved';

function useSend() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function send<T>(path: string, json: unknown, then: (data: T) => void) {
    setBusy(true);
    setError(null);
    try {
      then(await api<T>(path, { method: 'POST', json }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return { error, busy, send, setError };
}
const values = (e: React.FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget));
};
// A full load on purpose: nothing from the sign-in page stays in memory.
// eslint-disable-next-line @next/next/no-location-assign-relative-destination
const enter = () => window.location.assign('/staff');

export function StaffLogin() {
  const { error, busy, send, setError } = useSend();
  const [step, setStep] = useState<Step>('password');
  const [key, setKey] = useState<{ secret: string; url: string } | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const go = (next: Step) => {
    setError(null);
    setStep(next);
  };
  if (step === 'saved') return <RecoveryCodes codes={codes} onDone={enter} />;
  if (step === 'setup' && key) {
    return (
      <form className="space-y-4" onSubmit={(e) => send<{ codes: string[] }>('/api/staff/setup', { ...values(e), action: 'enable', secret: key.secret }, (d) => { setCodes(d.codes); go('saved'); })}>
        <p className="text-sm text-fg-muted">Staff accounts need two-step sign-in. In Google Authenticator, Authy or 1Password, add an account with this key, or open the link on your phone.</p>
        <code className="block break-all rounded-xl bg-muted p-3 text-sm tracking-widest">{key.secret}</code>
        <a href={key.url} className="text-sm font-semibold text-brand">
          Open in authenticator app
        </a>
        <Field label="Code from the app">
          <Input name="code" inputMode="numeric" autoComplete="one-time-code" required autoFocus />
        </Field>
        <ErrorText message={error} />
        <Button tone="primary" type="submit" disabled={busy} className="w-full">
          {busy ? 'Checking…' : 'Turn on and continue'}
        </Button>
      </form>
    );
  }
  if (step === 'code' || step === 'recovery') {
    const recovery = step === 'recovery';
    return (
      <form className="space-y-4" onSubmit={(e) => send('/api/staff/code', values(e), enter)}>
        <p className="text-sm text-fg-muted">{recovery ? 'Enter one of the recovery codes you saved. Each works once.' : 'Enter the 6-digit code from your authenticator app.'}</p>
        <Field key={step} label={recovery ? 'Recovery code' : 'Code'}>
          <Input name="code" inputMode={recovery ? 'text' : 'numeric'} autoComplete={recovery ? 'off' : 'one-time-code'} required autoFocus />
        </Field>
        <ErrorText message={error} />
        <Button tone="primary" type="submit" disabled={busy} className="w-full">
          {busy ? 'Checking…' : 'Sign in'}
        </Button>
        <Button tone="ghost" className="w-full" onClick={() => go(recovery ? 'code' : 'recovery')}>
          {recovery ? 'Use the app instead' : 'Lost your phone? Use a recovery code'}
        </Button>
      </form>
    );
  }
  return (
    <form
      className="space-y-4"
      onSubmit={(e) =>
        send<{ next: Step }>('/api/staff/login', values(e), async (d) => {
          if (d.next === 'setup') await send<{ secret: string; url: string }>('/api/staff/setup', { action: 'start' }, setKey);
          go(d.next);
        })
      }
    >
      <Field label="Email">
        <Input name="email" type="email" autoComplete="username" required autoFocus />
      </Field>
      <Field label="Password">
        <Input name="password" type="password" autoComplete="current-password" required />
      </Field>
      <p className="text-sm">
        <Link href="/staff/forgot" className="font-semibold text-brand">
          Forgot your password?
        </Link>
      </p>
      <ErrorText message={error} />
      <Button tone="primary" type="submit" disabled={busy} className="w-full">
        {busy ? 'Checking…' : 'Continue'}
      </Button>
    </form>
  );
}

export function StaffForgot() {
  const { error, busy, send } = useSend();
  const [sent, setSent] = useState(false);
  if (sent)
    return (
      <p role="status" className="text-sm text-fg-muted">
        If that address is on the staff list, a link is on its way. It works once, for 1 hour. Nothing there after a few minutes? Ask a platform owner.
      </p>
    );
  return (
    <form className="space-y-4" onSubmit={(e) => send('/api/staff/forgot', values(e), () => setSent(true))}>
      <p className="text-sm text-fg-muted">We send you a link to choose a new password. You still need your authenticator app.</p>
      <Field label="Email">
        <Input name="email" type="email" autoComplete="username" required autoFocus />
      </Field>
      <ErrorText message={error} />
      <Button tone="primary" type="submit" disabled={busy} className="w-full">
        {busy ? 'Sending…' : 'Send the link'}
      </Button>
    </form>
  );
}

export function StaffJoin({ token }: { token: string }) {
  const { error, busy, send, setError } = useSend();
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        const f = values(e);
        if (f.password !== f.again) return setError('The two passwords are not the same.');
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        send('/api/staff/join', { token, password: f.password }, () => window.location.assign('/staff/login?changed=1'));
      }}
    >
      <Field label="Choose a password" hint="At least 12 characters.">
        <Input name="password" type="password" required minLength={12} autoComplete="new-password" autoFocus />
      </Field>
      <Field label="The same password again">
        <Input name="again" type="password" required minLength={12} autoComplete="new-password" />
      </Field>
      <ErrorText message={error} />
      <Button tone="primary" type="submit" disabled={busy} className="w-full">
        {busy ? 'Saving…' : 'Save the password'}
      </Button>
    </form>
  );
}
