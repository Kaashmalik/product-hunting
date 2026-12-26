'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, Button, ErrorText, Field, Input, Select } from '@/components/ui';
import { COUNTRIES, COUNTRY_CODES } from '@/lib/places';

function useSubmit() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(path: string, body: unknown, onNext?: (next: string) => boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ next: string }>(path, { method: 'POST', json: body });
      if (onNext?.(res.next)) return;
      router.replace(res.next);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }
  return { error, busy, submit };
}

const fd = (e: { currentTarget: HTMLFormElement }) => Object.fromEntries(new FormData(e.currentTarget));

export function LoginForm() {
  const { error, busy, submit } = useSubmit();
  const [recovery, setRecovery] = useState(false);
  const [step, setStep] = useState<'password' | 'totp'>('password');
  if (step === 'totp') {
    return (
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit('/api/auth/totp', fd(e));
        }}
      >
        <p className="text-sm text-fg-muted">{recovery ? 'Enter one of the recovery codes you saved. Each works once.' : 'Enter the 6-digit code from your authenticator app.'}</p>
        <Field key={recovery ? 'recovery' : 'app'} label={recovery ? 'Recovery code' : 'Code'}>
          {recovery ? <Input name="code" autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="ABCD-EFGH-JKLM-NPQR" minLength={16} maxLength={24} required autoFocus /> : <Input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required autoFocus />}
        </Field>
        <ErrorText message={error} />
        <Button tone="primary" type="submit" disabled={busy} className="w-full">
          {busy ? 'Checking…' : 'Sign in'}
        </Button>
        <Button tone="ghost" className="w-full" onClick={() => setRecovery(!recovery)}>
          {recovery ? 'Use the app instead' : 'Lost your phone? Use a recovery code'}
        </Button>
      </form>
    );
  }
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit('/api/auth/login', fd(e), (next) => {
          if (next !== 'totp') return false;
          setStep('totp');
          return true;
        });
      }}
    >
      <Field label="Email">
        <Input name="email" type="email" autoComplete="email" required autoFocus />
      </Field>
      <Field label="Password">
        <Input name="password" type="password" autoComplete="current-password" required />
      </Field>
      <p className="text-sm">
        <Link href="/forgot" className="font-semibold text-brand">
          Forgot your password?
        </Link>
      </p>
      <ErrorText message={error} />
      <Button tone="primary" type="submit" disabled={busy} className="w-full">
        {busy ? 'Signing in…' : 'Sign in'}
      </Button>
      <p className="text-center text-sm text-fg-muted">
        Have a sign-up code?{' '}
        <Link href="/signup" className="font-semibold text-brand">
          Create your company
        </Link>
      </p>
    </form>
  );
}

export function SignupForm() {
  const { error, busy, submit } = useSubmit();
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit('/api/auth/signup', fd(e));
      }}
    >
      <Field label="Sign-up code">
        <Input name="code" required maxLength={100} autoComplete="off" autoFocus />
      </Field>
      <Field label="Company name">
        <Input name="businessName" required maxLength={80} />
      </Field>
      <Field label="Your country" hint="Used to read local phone numbers. You can prospect in any country.">
        <Select name="country" defaultValue="" required>
          <option value="" disabled>
            Choose a country
          </option>
          {COUNTRY_CODES.map((c) => (
            <option key={c} value={c}>
              {COUNTRIES[c].name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Your name">
        <Input name="name" required maxLength={80} autoComplete="name" />
      </Field>
      <Field label="Email">
        <Input name="email" type="email" required autoComplete="email" />
      </Field>
      <Field label="Password" hint="At least 12 characters.">
        <Input name="password" type="password" required minLength={12} autoComplete="new-password" />
      </Field>
      <ErrorText message={error} />
      <Button tone="primary" type="submit" disabled={busy} className="w-full">
        {busy ? 'Creating your account…' : 'Create account'}
      </Button>
      <p className="text-center text-sm text-fg-muted">
        Have an account?{' '}
        <Link href="/login" className="font-semibold text-brand">
          Sign in
        </Link>
      </p>
    </form>
  );
}

export function InviteForm({ token, email, reset }: { token: string; email: string; reset: boolean }) {
  const { error, busy, submit } = useSubmit();
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit('/api/auth/invite', { ...fd(e), token });
      }}
    >
      <Field label="Email">
        <Input value={email} readOnly disabled />
      </Field>
      {!reset && (
        <Field label="Your name">
          <Input name="name" required maxLength={80} autoComplete="name" autoFocus />
        </Field>
      )}
      <Field label="Choose a password" hint="At least 12 characters.">
        <Input name="password" type="password" required minLength={12} autoComplete="new-password" />
      </Field>
      <ErrorText message={error} />
      <Button tone="primary" type="submit" disabled={busy} className="w-full">
        {busy ? 'Saving…' : reset ? 'Save the new password' : 'Join the team'}
      </Button>
    </form>
  );
}

/** The answer is the same whether or not the address has an account. */
export function ForgotForm() {
  const [state, setState] = useState<'ask' | 'busy' | 'sent'>('ask');
  const [error, setError] = useState<string | null>(null);
  if (state === 'sent') {
    return (
      <p role="status" className="text-sm text-fg-muted">
        If that address has an account, a link is on its way. It works once, for 1 hour. Look in your spam folder too. Nothing there after a few minutes? Ask your company’s owner.
      </p>
    );
  }
  return (
    <form
      className="mt-4 space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const json = fd(e);
        setState('busy');
        setError(null);
        try {
          await api('/api/auth/forgot', { method: 'POST', json });
          setState('sent');
        } catch (x) {
          setError((x as Error).message);
          setState('ask');
        }
      }}
    >
      <p className="text-sm text-fg-muted">Enter the email address you sign in with. We send you a link to choose a new password.</p>
      <Field label="Email">
        <Input name="email" type="email" autoComplete="email" required autoFocus />
      </Field>
      <ErrorText message={error} />
      <Button tone="primary" type="submit" disabled={state === 'busy'} className="w-full">
        {state === 'busy' ? 'Sending…' : 'Send the link'}
      </Button>
    </form>
  );
}

export function VerifyForm({ token }: { token: string }) {
  const [state, setState] = useState<'ask' | 'busy' | 'done'>('ask');
  const [error, setError] = useState<string | null>(null);
  if (state === 'done') {
    return (
      <>
        <p role="status" className="text-sm text-fg-muted">
          Done, your address is confirmed.
        </p>
        <Link href="/app" className="mt-6 inline-block text-sm font-semibold text-brand">
          Go to the app
        </Link>
      </>
    );
  }
  async function confirm() {
    setState('busy');
    setError(null);
    try {
      await api('/api/auth/verify', { method: 'POST', json: { token } });
      setState('done');
    } catch (e) {
      setError((e as Error).message);
      setState('ask');
    }
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-fg-muted">Press the button to confirm that this address is yours.</p>
      <ErrorText message={error} />
      <Button tone="primary" className="w-full" disabled={state === 'busy'} onClick={confirm}>
        {state === 'busy' ? 'Confirming…' : 'Confirm this address'}
      </Button>
      {error && (
        <Link href="/app/account" className="block text-center text-sm font-semibold text-brand">
          Go to My account
        </Link>
      )}
    </div>
  );
}
