'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import { useTrap } from '@/components/useTrap';

/** Ctrl/⌘ K opens a jump list (port of MTK Codex `CommandPalette`). Arrows + Enter, Esc closes. */

export type PaletteItem = { href: string; label: string; section?: string; keywords?: string };

export const PALETTE_EVENT = 'pr:palette';

export default function CommandPalette({ items }: { items: PaletteItem[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useTrap(box, open);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? items.filter((i) => `${i.label} ${i.keywords ?? ''}`.toLowerCase().includes(q)) : items;
  }, [items, query]);

  useEffect(() => {
    const toggle = () => {
      setOpen((v) => !v);
      setQuery('');
      setActive(0);
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        toggle();
      } else if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener(PALETTE_EVENT, toggle);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(PALETTE_EVENT, toggle);
    };
  }, []);

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  function go(item: PaletteItem | undefined) {
    if (!item) return;
    setOpen(false);
    router.push(item.href);
  }

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] grid place-items-start bg-black/40 px-4 pt-[15vh]" onClick={() => setOpen(false)} role="presentation">
      <div
        ref={box}
        className="palette mx-auto w-full max-w-md overflow-hidden rounded-2xl border border-line bg-elevated shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-label="Search and jump"
        onClick={(e) => e.stopPropagation()}
      >
        <label className="flex items-center gap-2 border-b border-line px-4">
          <Icon name="search" className="size-4 text-fg-subtle" />
          <input
            ref={input}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((i) => Math.min(i + 1, results.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((i) => Math.max(i - 1, 0));
              } else if (e.key === 'Enter') go(results[active]);
            }}
            placeholder="Type a page or an action…"
            className="h-12 w-full bg-transparent text-sm outline-none"
            aria-label="Search pages and actions"
          />
        </label>
        <ul className="max-h-80 overflow-y-auto p-1.5" role="listbox" aria-label="Results">
          {results.length === 0 && <li className="px-3 py-3 text-sm text-fg-muted">No match</li>}
          {results.map((item, i) => (
            <li key={`${item.section}-${item.href}-${item.label}`} role="option" aria-selected={i === active}>
              {(i === 0 || results[i - 1].section !== item.section) && item.section && (
                <p className="px-3 pb-1 pt-2 text-xs font-medium text-fg-subtle">{item.section}</p>
              )}
              <button
                onClick={() => go(item)}
                onMouseEnter={() => setActive(i)}
                className={`w-full rounded-lg px-3 py-2 text-left text-sm ${i === active ? 'bg-muted font-semibold' : ''}`}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
