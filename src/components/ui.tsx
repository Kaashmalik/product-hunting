'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

/** Small shared building blocks in the MTK Codex style. */

/** `data` is the whole answer, for the few callers that need more than the message. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly data: Record<string, unknown>,
  ) {
    super(message);
  }
}

export async function api<T = Record<string, unknown>>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json: body, ...rest } = init;
  const res = await fetch(path, {
    ...rest,
    headers: body !== undefined ? { 'Content-Type': 'application/json', ...(rest.headers || {}) } : rest.headers,
    body: body !== undefined ? JSON.stringify(body) : rest.body,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  // A full reload on purpose: it drops every piece of client state from the ended session.
  const staff = path.startsWith('/api/platform') || path === '/api/staff/account';
  if (res.status === 401 && typeof window !== 'undefined' && (staff || !/^\/api\/(auth|staff)/.test(path))) window.location.assign(staff ? '/staff/login' : '/login');
  if (!res.ok) throw new ApiError(data.error || 'Something went wrong. Try again.', data);
  return data;
}

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' | 'md' };

const TONES = {
  primary: 'bg-cta text-on-cta hover:bg-cta-hover font-semibold',
  secondary: 'border border-line-strong bg-elevated hover:bg-muted font-medium',
  ghost: 'text-fg-muted hover:bg-muted hover:text-fg font-medium',
  danger: 'border border-attention/40 text-attention hover:bg-attention-soft font-medium',
};
const SIZES = { sm: 'h-8 px-3 text-xs', md: 'h-10 px-4 text-sm' };
const look = (tone: keyof typeof TONES, size: keyof typeof SIZES, className: string) => `inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg transition-[background-color,transform] duration-[120ms] active:scale-[0.98] ${TONES[tone]} ${SIZES[size]} ${className}`;

export function Button({ tone = 'secondary', size = 'md', className = '', ...props }: ButtonProps) {
  return (
    <button
      type="button"
      {...props}
      className={look(tone, size, `disabled:pointer-events-none disabled:opacity-50 ${className}`)}
    />
  );
}

/** A link that looks like a button, for going somewhere. */
export function ButtonLink({ tone = 'secondary', size = 'md', className = '', ...props }: React.ComponentProps<typeof Link> & { tone?: keyof typeof TONES; size?: keyof typeof SIZES; className?: string }) {
  return <Link {...props} className={look(tone, size, className)} />;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-fg-subtle">{hint}</span>}
    </label>
  );
}

export const inputClass =
  'w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none transition placeholder:text-fg-subtle focus:border-brand';

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputClass} h-10 ${props.className ?? ''}`} />;
}

export function Textarea(props: React.ComponentProps<'textarea'>) {
  return <textarea {...props} className={`${inputClass} ${props.className ?? ''}`} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${inputClass} h-10 ${props.className ?? ''}`} />;
}

export function Card({ title, actions, children, className = '' }: { title?: string; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-line bg-elevated p-4 sm:p-5 ${className}`}>
      {(title || actions) && (
        <header className="mb-4 flex items-center justify-between gap-3">
          {title && <h2 className="text-base font-semibold">{title}</h2>}
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-fg-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

export function Chip({ tone = 'neutral', children }: { tone?: 'neutral' | 'ai' | 'human' | 'attention' | 'brand'; children: React.ReactNode }) {
  const tones = {
    neutral: 'bg-muted text-fg-muted',
    ai: 'bg-ai-soft text-ai',
    human: 'bg-accent-soft text-accent',
    attention: 'bg-attention-soft text-attention',
    brand: 'bg-brand-soft text-brand',
  };
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${tones[tone]}`}>{children}</span>;
}

export function ErrorText({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-lg bg-attention-soft px-3 py-2 text-sm text-attention">
      {message}
    </p>
  );
}

/** Auto-hiding toast (4 s, pauses on hover), as in DESIGN.md. */
export function Toast({ message, onDone }: { message: string | null; onDone: () => void }) {
  const [hover, setHover] = useState(false);
  useEffect(() => {
    if (!message || hover) return;
    const t = setTimeout(onDone, 4000);
    return () => clearTimeout(t);
  }, [message, hover, onDone]);
  if (!message) return null;
  return (
    <div
      role="status"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className="toast fixed bottom-5 left-1/2 z-[70] -translate-x-1/2 rounded-xl border border-line bg-elevated px-4 py-2.5 text-sm shadow-card"
    >
      {message}
    </div>
  );
}

export function Skeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton h-12 rounded-xl" />
      ))}
    </div>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-gradient-to-br from-[#62d84e] via-[#14a89a] to-[#0b4f6c] font-display text-[15px] font-bold text-white" aria-hidden>
        P
      </span>
      {compact ? (
        <span className="sr-only">MTK Prospect AI</span>
      ) : (
        <span className="leading-tight">
          <span className="block font-display font-bold">MTK Prospect AI</span>
          <span className="block text-[11px] text-fg-subtle">by MTK Codex</span>
        </span>
      )}
    </span>
  );
}

/** Nothing here yet: says so, and offers the one next step. */
export function Empty({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="px-4 py-12 text-center">
      <p className="font-display font-semibold">{title}</p>
      {children && <p className="mx-auto mt-1 max-w-md text-sm text-fg-muted">{children}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

/** How much of a limit is used. Warns at 70%, and says so in words as well as colour. */
export function UsageBar({ label, used, limit, text }: { label: string; used: number; limit: number; text: string }) {
  const share = limit > 0 ? used / limit : 1;
  const note = share >= 1 ? 'Limit reached' : share >= 0.85 ? 'Nearly used up' : share >= 0.7 ? 'Over 70% used' : null;
  return (
    <div>
      <p className="flex flex-wrap justify-between gap-x-3 text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-fg-muted">{text}</span>
      </p>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(used, limit)} aria-valuetext={text}>
        <div className={`h-full rounded-full ${share >= 0.85 ? 'bg-attention' : share >= 0.7 ? 'bg-ai' : 'bg-accent'}`} style={{ width: `${Math.min(100, share * 100)}%` }} />
      </div>
      {note && <p className={`mt-1 text-xs font-medium ${share >= 0.85 ? 'text-attention' : 'text-ai'}`}>{note}</p>}
    </div>
  );
}
