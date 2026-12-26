'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, Button, ErrorText, Field, Input, Skeleton, Textarea } from '@/components/ui';
import { useTrap } from '@/components/useTrap';

export const time = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never');
export const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const num = (n: number) => Number(n).toLocaleString('en');
export const usd = (n: number) => `$${Number(n).toFixed(2)}`;

/** Loads one staff route, and again on demand. */
export function useStaff<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<T>(path).then(
        (d) => {
          setData(d);
          setError(null);
        },
        (e: Error) => setError(e.message),
      ),
    [path],
  );
  useEffect(() => {
    void load();
  }, [load]);
  return { data, error, load };
}

/** While loading: placeholders. When it failed: why, and another try. */
export function Waiting({ error, load, rows = 4 }: { error: string | null; load: () => unknown; rows?: number }) {
  if (!error) return <Skeleton rows={rows} />;
  return (
    <div className="space-y-3">
      <ErrorText message={error} />
      <Button onClick={load}>Try again</Button>
    </div>
  );
}

export type Ask = {
  title: string;
  /** What will happen, before it does. */
  effect: string;
  submit: string;
  danger?: boolean;
  fields?: React.ReactNode;
  /** Makes the change. What it returns is shown before the dialog closes. */
  run: (form: Record<string, string>) => Promise<React.ReactNode | void>;
};

/** Every change staff make goes through this: what will happen, a reason, and a fresh code when the last one is over ten minutes old. */
export function ActionDialog({ ask, onClose, onDone }: { ask: Ask; onClose: () => void; onDone: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [needsCode, setNeedsCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<React.ReactNode>(null);
  useTrap(box, true);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    setBusy(true);
    setError(null);
    try {
      if (needsCode) {
        await api('/api/staff/confirm', { method: 'POST', json: { code: form.code } });
        setNeedsCode(false);
      }
      const shown = await ask.run(form);
      onDone();
      if (shown) setResult(shown);
      else onClose();
    } catch (x) {
      if (x instanceof ApiError && x.data.confirm) setNeedsCode(true);
      else setError((x as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] grid place-items-center overflow-y-auto bg-black/50 px-4 py-6">
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby="ask-title" className="w-full max-w-md rounded-2xl border border-line bg-elevated p-5 shadow-xl sm:p-6">
        <h2 id="ask-title" className="text-lg font-bold">
          {ask.title}
        </h2>
        {result ? (
          <div className="mt-3 space-y-4 text-sm">
            <div role="status">{result}</div>
            <Button tone="primary" onClick={onClose} autoFocus>
              Close
            </Button>
          </div>
        ) : (
          <form className="mt-2 space-y-4" onSubmit={submit}>
            <p className="text-sm text-fg-muted">{ask.effect}</p>
            {ask.fields}
            <Field label="Reason" hint="Kept in the staff log with your name.">
              <Textarea name="reason" rows={2} required minLength={3} maxLength={300} />
            </Field>
            {needsCode && (
              <Field label="Code from your authenticator app" hint="Asked again when the last code is over 10 minutes old.">
                <Input name="code" autoComplete="one-time-code" required autoFocus />
              </Field>
            )}
            <ErrorText message={error} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button onClick={onClose} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" tone={ask.danger ? 'danger' : 'primary'} disabled={busy}>
                {busy ? 'Working…' : ask.submit}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

/** Opens one dialog at a time; `done` runs after a change. */
export function useAsk(done: () => void) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const close = useCallback(() => setAsk(null), []);
  return { setAsk, dialog: ask && <ActionDialog ask={ask} onClose={close} onDone={done} /> };
}

/** A one-time link, to pass on by hand. */
export function LinkResult({ link, children }: { link: string; children: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-3">
      <p className="text-fg-muted">{children}</p>
      <code className="block break-all rounded-xl bg-muted p-3 text-xs">{link}</code>
      <Button size="sm" onClick={() => navigator.clipboard?.writeText(link).then(() => setCopied(true))}>
        {copied ? 'Copied' : 'Copy the link'}
      </Button>
    </div>
  );
}

export type LogRow = { id: number; at: string; name: string | null; role: string | null; action: string; company: string | null; company_name: string | null; target: string | null; detail: Record<string, unknown>; reason: string | null; network: string | null };
const words = (v: unknown): string => (v === null || v === '' ? 'none' : typeof v === 'object' ? Object.entries(v as object).map(([k, x]) => `${k} ${words(x)}`).join(', ') || 'none' : String(v));

export function LogList({ rows }: { rows: LogRow[] }) {
  return (
    <ul className="divide-y divide-line text-sm">
      {rows.map((r) => {
        const detail = Object.entries(r.detail).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${words(v)}`);
        return (
          <li key={r.id} className="py-3">
            <p className="flex flex-wrap gap-x-2">
              <span className="font-semibold">{r.name ?? (r.action.startsWith('signin') ? 'Unknown person' : 'Server command')}</span>
              <span>{r.action.replace(/[._]/g, ' ')}</span>
              {r.company_name && <span className="text-fg-muted">for {r.company_name}</span>}
              {r.target && <span className="break-all text-fg-muted">{r.target}</span>}
            </p>
            {r.reason && <p className="mt-0.5 break-words">Reason: {r.reason}</p>}
            <p className="mt-0.5 break-words text-xs text-fg-subtle">{[time(r.at), ...detail, r.network && `network ${r.network}`].filter(Boolean).join(' · ')}</p>
          </li>
        );
      })}
    </ul>
  );
}

export function Stat({ label, value, note, bad = false }: { label: string; value: React.ReactNode; note?: string; bad?: boolean }) {
  return (
    <div className="rounded-xl border border-line bg-elevated p-4">
      <p className="text-sm text-fg-muted">{label}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${bad ? 'text-attention' : ''}`}>{value}</p>
      {note && <p className="mt-0.5 text-xs text-fg-subtle">{note}</p>}
    </div>
  );
}
