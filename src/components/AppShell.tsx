'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import CommandPalette, { PALETTE_EVENT, type PaletteItem } from '@/components/CommandPalette';
import { Icon, type IconName } from '@/components/Icon';
import { Logo } from '@/components/ui';

/** Port of MTK Codex `AdminShell`: labelled sections, active bar, user card, Ctrl K, theme and motion. */

export type NavItem = { href: string; label: string; icon: IconName; group: 'Work' | 'Admin' };
export type ShellUser = { name: string; email: string; role: string; business: string };

const GROUPS: NavItem['group'][] = ['Work', 'Admin'];

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('') || 'MP';

function NavList({ items, pathname, onNavigate }: { items: NavItem[]; pathname: string; onNavigate?: () => void }) {
  return (
    <nav aria-label="App sections" className="flex-1 space-y-4 overflow-y-auto px-3 py-3">
      {GROUPS.map((group) => {
        const list = items.filter((i) => i.group === group);
        if (!list.length) return null;
        return (
          <div key={group}>
            <p className="mb-1 px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-fg-subtle">{group}</p>
            <ul className="space-y-0.5">
              {list.map((item) => {
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? 'page' : undefined}
                      className={`relative flex h-10 items-center gap-3 rounded-xl px-3 text-sm font-medium transition ${
                        active ? 'bg-brand-soft text-brand' : 'text-fg-muted hover:bg-muted hover:text-fg'
                      }`}
                    >
                      {active && <span className="absolute inset-y-2 start-0 w-0.5 rounded-full bg-brand" aria-hidden />}
                      <Icon name={item.icon} />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

function Preferences() {
  const [dark, setDark] = useState(true);
  const [motion, setMotion] = useState(true);
  useEffect(() => {
    // Read the settings the boot script already applied, after hydration.
    const root = document.documentElement;
    queueMicrotask(() => {
      setDark(root.classList.contains('dark'));
      setMotion(root.dataset.motion !== 'off');
    });
  }, []);
  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle('dark', next);
    try {
      localStorage.setItem('theme', next ? 'dark' : 'light');
    } catch {}
  }
  function toggleMotion() {
    const next = !motion;
    setMotion(next);
    document.documentElement.dataset.motion = next ? 'on' : 'off';
    try {
      localStorage.setItem('motion', next ? 'on' : 'off');
    } catch {}
  }
  const btn = 'grid size-8 place-items-center rounded-lg text-fg-subtle hover:bg-muted hover:text-fg';
  return (
    <div className="flex gap-1">
      <button type="button" onClick={toggleTheme} className={btn} aria-label={dark ? 'Use light theme' : 'Use dark theme'} title={dark ? 'Light theme' : 'Dark theme'}>
        <Icon name={dark ? 'sun' : 'moon'} />
      </button>
      <button type="button" onClick={toggleMotion} className={btn} aria-pressed={!motion} aria-label={motion ? 'Turn animations off' : 'Turn animations on'} title={motion ? 'Animations on' : 'Animations off'}>
        <Icon name="motion" className={`size-4 ${motion ? '' : 'opacity-40'}`} />
      </button>
    </div>
  );
}

function UserCard({ user }: { user: ShellUser }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function logout() {
    setBusy(true);
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    router.replace('/login');
    router.refresh();
  }
  return (
    <div className="m-3 rounded-2xl border border-line bg-muted/40 p-2.5">
      <div className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#62d84e] via-[#14a89a] to-[#0b4f6c] text-[11px] font-bold text-white" aria-hidden>
          {initials(user.name)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold">{user.name}</p>
          <p className="truncate text-[10px] font-semibold uppercase tracking-wide text-fg-subtle">
            {user.role} · {user.business}
          </p>
        </div>
        <button type="button" onClick={logout} disabled={busy} className="grid size-8 place-items-center rounded-lg text-fg-subtle hover:bg-attention-soft hover:text-attention" aria-label="Sign out" title="Sign out">
          <Icon name="logout" />
        </button>
      </div>
      <div className="mt-2 flex justify-end border-t border-line pt-2">
        <Preferences />
      </div>
    </div>
  );
}

export default function AppShell({ nav, user, actions, children }: { nav: NavItem[]; user: ShellUser; actions: PaletteItem[]; children: React.ReactNode }) {
  const pathname = usePathname();
  const [drawer, setDrawer] = useState(false);

  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer]);

  const search = (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(PALETTE_EVENT))}
      className="flex h-9 w-full items-center gap-2 rounded-xl border border-line bg-bg px-3 text-sm text-fg-subtle transition hover:border-brand/50 hover:text-fg"
      aria-label="Search and jump (Ctrl K)"
    >
      <Icon name="search" />
      <span className="flex-1 text-start">Search…</span>
      <kbd className="rounded border border-line px-1.5 text-[10px]">Ctrl K</kbd>
    </button>
  );

  return (
    <div className="min-h-dvh bg-bg lg:flex">
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-e border-line bg-elevated lg:flex" aria-label="Navigation">
        <div className="flex h-16 items-center border-b border-line px-4">
          <Link href="/app/prospects" aria-label="Prospects">
            <Logo />
          </Link>
        </div>
        <div className="px-3 pt-3">{search}</div>
        <NavList items={nav} pathname={pathname} />
        <UserCard user={user} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b border-line bg-elevated/95 px-4 backdrop-blur lg:hidden">
          <button type="button" onClick={() => setDrawer(true)} className="grid size-10 place-items-center rounded-xl border border-line" aria-label="Open menu" aria-expanded={drawer}>
            <Icon name="menu" className="size-5" />
          </button>
          <Link href="/app/prospects" className="min-w-0 flex-1" aria-label="Prospects">
            <Logo compact />
          </Link>
          <button type="button" onClick={() => window.dispatchEvent(new Event(PALETTE_EVENT))} className="grid size-10 place-items-center rounded-xl border border-line" aria-label="Search and jump">
            <Icon name="search" />
          </button>
        </header>
        <main className="min-w-0 flex-1">{children}</main>
      </div>

      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" className="absolute inset-0 bg-black/50" onClick={() => setDrawer(false)} aria-label="Close menu" />
          <div className="panel-in absolute inset-y-0 start-0 flex w-72 max-w-[85vw] flex-col border-e border-line bg-elevated">
            <div className="flex h-14 items-center justify-between border-b border-line px-4">
              <Logo />
              <button type="button" onClick={() => setDrawer(false)} className="grid size-9 place-items-center rounded-lg border border-line" aria-label="Close menu">
                <Icon name="x" />
              </button>
            </div>
            <NavList items={nav} pathname={pathname} onNavigate={() => setDrawer(false)} />
            <UserCard user={user} />
          </div>
        </div>
      )}

      <CommandPalette items={[...actions, ...nav.map(({ href, label }) => ({ href, label, section: 'Go to' }))]} />
    </div>
  );
}
