'use client';

import { useState } from 'react';
import RecoveryCodes from '@/components/settings/RecoveryCodes';
import { time, useStaff, Waiting } from '@/components/staff/parts';
import { api, Button, Card, Chip, ErrorText, Field, Input } from '@/components/ui';

type Me = { sessions: { id: string; device: string; created_at: string; last_seen_at: string; current: boolean }[]; codesLeft: number };

export default function Account() {
  const { data, error, load } = useStaff<Me>('/api/staff/account');
  const [said, setSaid] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [app, setApp] = useState<{ secret: string; url: string } | null>(null);
  if (!data) return <Waiting error={error} load={load} />;
  async function send(method: 'POST' | 'DELETE', json: Record<string, unknown>, message: string) {
    setSaid(null);
    setFailed(null);
    try {
      const r = await api<{ codes?: string[]; secret?: string; url?: string }>('/api/staff/account', { method, json });
      if (r.codes) setCodes(r.codes);
      setApp(r.secret && r.url ? { secret: r.secret, url: r.url } : null);
      setSaid(message || null);
      await load();
      return true;
    } catch (e) {
      setFailed((e as Error).message);
      return false;
    }
  }
  const form = (action: string, message: string) => async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    if (await send('POST', { ...Object.fromEntries(new FormData(el)), action, ...(app ? { secret: app.secret } : {}) }, message)) el.reset();
  };
  const proof = (
    <>
      <Field label="Your password">
        <Input name="password" type="password" autoComplete="current-password" required />
      </Field>
      <Field label="Code from your current app, or a recovery code">
        <Input name="code" autoComplete="one-time-code" required />
      </Field>
    </>
  );
  return (
    <div className="space-y-6">
      {said && (
        <p role="status" className="rounded-lg bg-accent-soft px-3 py-2 text-sm text-accent">
          {said}
        </p>
      )}
      <ErrorText message={failed} />
      <Card title="Where you are signed in">
        <p className="text-sm text-fg-muted">You are signed out after 30 minutes without use, and after 8 hours in any case.</p>
        <ul className="divide-y divide-line">
          {data.sessions.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
              <span className="min-w-0 flex-1">
                <span className="font-medium">{s.device}</span> {s.current && <Chip tone="brand">This device</Chip>}
                <span className="block text-fg-muted">Last used {time(s.last_seen_at)}</span>
              </span>
              {!s.current && (
                <Button size="sm" onClick={() => send('DELETE', { id: s.id }, `${s.device} is signed out.`)} aria-label={`Sign out ${s.device}, last used ${time(s.last_seen_at)}`}>
                  Sign out
                </Button>
              )}
            </li>
          ))}
        </ul>
        {data.sessions.length > 1 && <Button onClick={() => send('DELETE', { others: true }, 'Every other device is signed out.')}>Sign out all other devices</Button>}
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Password">
          <form className="space-y-3" onSubmit={form('password', 'Your password is changed. Other devices are signed out.')}>
            <Field label="New password" hint="At least 12 characters.">
              <Input name="next" type="password" minLength={12} autoComplete="new-password" required />
            </Field>
            {proof}
            <Button type="submit">Change the password</Button>
          </form>
        </Card>
        <Card title="Recovery codes">
          {codes ? (
            <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />
          ) : (
            <form className="space-y-3" onSubmit={form('codes', '')}>
              <p className={`text-sm ${data.codesLeft < 4 ? 'text-attention' : 'text-fg-muted'}`}>{data.codesLeft} left, for when you lose your phone. New ones replace them.</p>
              {proof}
              <Button type="submit">Make new recovery codes</Button>
            </form>
          )}
        </Card>
        <Card title="Authenticator app">
          {app ? (
            <form className="space-y-3" onSubmit={form('app', 'The new app is set up. The old one no longer works.')}>
              <p className="text-sm text-fg-muted">Add this key to the new app.</p>
              <code className="block break-all rounded-xl bg-muted p-3 text-sm tracking-widest">{app.secret}</code>
              <Field label="Code from the new app">
                <Input name="newCode" inputMode="numeric" autoComplete="off" required />
              </Field>
              {proof}
              <Button type="submit">Use the new app</Button>
            </form>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-fg-muted">On. Staff accounts cannot turn two-step sign-in off, but you can move it to a new phone.</p>
              <Button onClick={() => send('POST', { action: 'start' }, '')}>Move to a new phone</Button>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
