'use client';

import { useEffect, useState } from 'react';

/** Small shared building blocks in the MTK Codex style. */

export async function api<T = Record<string, unknown>>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json: body, ...rest } = init;
  const res = await fetch(path, {
    ...rest,
    headers: body !== undefined ? { 'Content-Type': 'application/json', ...(rest.headers || {}) } : rest.headers,
    body: body !== undefined ? JSON.stringify(body) : rest.body,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  // A full reload on purpose: it drops every piece of client state from the ended session.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  if (res.status === 401 && typeof window !== 'undefined' && !path.startsWith('/api/auth')) window.location.assign('/login');
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
  return data;
}

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' | 'md' };

export function Button({ tone = 'secondary', size = 'md', className = '', ...props }: ButtonProps) {
  const tones = {
    primary: 'bg-cta text-on-cta hover:bg-cta-hover font-semibold',
    secondary: 'border border-line-strong bg-elevated hover:bg-muted font-medium',
    ghost: 'text-fg-muted hover:bg-muted hover:text-fg font-medium',
    danger: 'border border-attention/40 text-attention hover:bg-attention-soft font-medium',
  };
  const sizes = { sm: 'h-8 px-3 text-xs rounded-lg', md: 'h-10 px-4 text-sm rounded-[10px]' };
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex items-center justify-center gap-2 transition-[background-color,transform] duration-[120ms] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 ${tones[tone]} ${sizes[size]} ${className}`}
    />
  );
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
  'w-full rounded-[10px] border border-line bg-bg px-3 py-2 text-sm outline-none transition placeholder:text-fg-subtle focus:border-brand';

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
    <section className={`rounded-[20px] border border-line bg-elevated p-5 shadow-card ${className}`}>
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
    <p role="alert" className="rounded-[10px] bg-attention-soft px-3 py-2 text-sm text-attention">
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
      <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-gradient-to-br from-[#62d84e] via-[#14a89a] to-[#0b4f6c] font-display text-[15px] font-bold text-white">
        P
      </span>
      {!compact && (
        <span className="leading-tight">
          <span className="block font-display font-bold">MTK Prospect AI</span>
          <span className="block text-[11px] text-fg-subtle">by MTK Codex</span>
        </span>
      )}
    </span>
  );
}
