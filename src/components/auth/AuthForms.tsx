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
        <p className="text-sm text-fg-muted">Enter the 6-digit code from your authenticator app.</p>
        <Field label="Code">
          <Input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required autoFocus />
        </Field>
        <ErrorText message={error} />
        <Button tone="primary" type="submit" disabled={busy} className="w-full">
          {busy ? 'Checking…' : 'Sign in'}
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
