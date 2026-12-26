'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import CommandPalette, { PALETTE_EVENT, type PaletteItem } from '@/components/CommandPalette';
import { Icon, type IconName } from '@/components/Icon';
import { Logo } from '@/components/ui';
import { useTrap } from '@/components/useTrap';

/** Adapted from MTK Codex `AdminShell`: labelled sections, a menu that can be narrow, user card, Ctrl K, theme and motion. */

export type NavItem = { href: string; label: string; icon: IconName; group: 'Work' | 'Win' | 'Admin' };
export type ShellUser = { name: string; email: string; role: string; business: string };

const GROUPS: NavItem['group'][] = ['Work', 'Win', 'Admin'];
const GROUP_LABELS: Record<NavItem['group'], string> = { Work: 'Find and decide', Win: 'Offer and win', Admin: 'Company' };
/** Where this shell lives. The staff portal passes its own; everything else is the customer app. */
export type Place = { home: string; login: string; logout: string; groups: Record<NavItem['group'], string> };
const APP: Place = { home: '/app', login: '/login', logout: '/api/auth/logout', groups: GROUP_LABELS };

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('') || 'MP';

function NavList({ items, pathname, place, compact = false, onNavigate }: { items: NavItem[]; pathname: string; place: Place; compact?: boolean; onNavigate?: () => void }) {
  return (
    <nav aria-label="App sections" className="flex-1 space-y-4 overflow-y-auto px-3 py-3">
      {GROUPS.map((group) => {
        const list = items.filter((i) => i.group === group);
        if (!list.length) return null;
        return (
          <div key={group}>
            {compact ? <hr className="mx-2 mb-2 border-line first:hidden" /> : <p className="mb-1 px-3 text-xs font-medium text-fg-subtle">{place.groups[group]}</p>}
            <ul className="space-y-0.5">
              {list.map((item) => {
                const active = pathname === item.href || (item.href !== place.home && pathname.startsWith(`${item.href}/`));
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? 'page' : undefined}
                      title={compact ? item.label : undefined}
                      aria-label={compact ? item.label : undefined}
                      className={`relative flex h-9 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors ${compact ? 'justify-center' : ''} ${
                        active ? 'bg-brand-soft text-brand' : 'text-fg-muted hover:bg-muted hover:text-fg'
                      }`}
                    >
                      <Icon name={item.icon} />
                      {!compact && <span className="truncate">{item.label}</span>}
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

function UserCard({ user, place, compact = false }: { user: ShellUser; place: Place; compact?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function logout() {
    setBusy(true);
    await fetch(place.logout, { method: 'POST' }).catch(() => {});
    router.replace(place.login);
    router.refresh();
  }
  if (compact) {
    return (
      <button type="button" onClick={logout} disabled={busy} className="m-3 grid size-10 place-items-center rounded-lg text-fg-subtle hover:bg-attention-soft hover:text-attention" aria-label="Sign out" title="Sign out">
        <Icon name="logout" />
      </button>
    );
  }
  return (
    <div className="m-3 rounded-xl border border-line bg-muted/40 p-2.5">
      <div className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#62d84e] via-[#14a89a] to-[#0b4f6c] text-[11px] font-bold text-white" aria-hidden>
          {initials(user.name)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold">{user.name}</p>
          <p className="truncate text-xs text-fg-subtle">{user.business}</p>
        </div>
        <button type="button" onClick={logout} disabled={busy} className="grid size-8 place-items-center rounded-lg text-fg-subtle hover:bg-attention-soft hover:text-attention" aria-label="Sign out" title="Sign out">
          <Icon name="logout" />
        </button>
      </div>
      <div className="mt-2 flex justify-end border-t border-line pt-2 lg:hidden">
        <Preferences />
      </div>
    </div>
  );
}

export default function AppShell({ nav, user, actions, children, place = APP }: { place?: Place; nav: NavItem[]; user: ShellUser; actions: PaletteItem[]; children: React.ReactNode }) {
  const pathname = usePathname();
  const [drawer, setDrawer] = useState(false);
  const [compact, setCompact] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  useTrap(menu, drawer);
  useEffect(() => {
    queueMicrotask(() => {
      try {
        setCompact(localStorage.getItem('sidebar') === 'small');
      } catch {}
    });
  }, []);
  function toggleSidebar() {
    setCompact(!compact);
    try {
      localStorage.setItem('sidebar', compact ? 'full' : 'small');
    } catch {}
  }
  const here = [...nav].sort((a, b) => b.href.length - a.href.length).find((i) => pathname === i.href || (i.href !== place.home && pathname.startsWith(`${i.href}/`)));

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
    >
      <Icon name="search" />
      <span className="flex-1 text-start">Search or jump to</span>
      <kbd className="rounded border border-line px-1.5 text-[10px]">Ctrl K</kbd>
    </button>
  );

  return (
    <div className="min-h-dvh bg-bg lg:flex">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[80] focus:rounded-lg focus:bg-elevated focus:px-4 focus:py-2">
        Skip to the page
      </a>
      <aside className={`no-print sticky top-0 hidden h-dvh shrink-0 flex-col border-e border-line bg-elevated lg:flex ${compact ? 'w-16' : 'w-60'}`} aria-label="Navigation">
        <div className={`flex h-16 items-center ${compact ? 'justify-center' : 'px-4'}`}>
          <Link href={place.home}>
            <Logo compact={compact} />
          </Link>
        </div>
        <NavList items={nav} place={place} pathname={pathname} compact={compact} />
        <UserCard user={user} place={place} compact={compact} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-40 hidden h-16 items-center gap-3 border-b border-line bg-bg/95 px-6 backdrop-blur lg:flex">
          <button type="button" onClick={toggleSidebar} className="grid size-9 place-items-center rounded-lg text-fg-subtle hover:bg-muted hover:text-fg" aria-label={compact ? 'Widen the menu' : 'Make the menu narrow'} title={compact ? 'Widen the menu' : 'Make the menu narrow'} aria-pressed={compact}>
            <Icon name="panel" />
          </button>
          <span className="text-sm font-medium">{here?.label}</span>
          <span className="flex-1" />
          <span className="w-72">{search}</span>
          <Preferences />
        </header>
        <header className="no-print sticky top-0 z-40 flex h-14 items-center gap-2 border-b border-line bg-elevated/95 px-4 backdrop-blur lg:hidden">
          <button type="button" onClick={() => setDrawer(true)} className="grid size-10 place-items-center rounded-xl border border-line" aria-label="Open menu" aria-expanded={drawer}>
            <Icon name="menu" className="size-5" />
          </button>
          <Link href={place.home} className="min-w-0 flex-1">
            <Logo compact />
          </Link>
          <button type="button" onClick={() => window.dispatchEvent(new Event(PALETTE_EVENT))} className="grid size-10 place-items-center rounded-xl border border-line" aria-label="Search and jump">
            <Icon name="search" />
          </button>
        </header>
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 outline-none">{children}</main>
      </div>

      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" className="absolute inset-0 bg-black/50" onClick={() => setDrawer(false)} aria-label="Close menu" />
          <div ref={menu} className="panel-in absolute inset-y-0 start-0 flex w-72 max-w-[85vw] flex-col border-e border-line bg-elevated">
            <div className="flex h-14 items-center justify-between border-b border-line px-4">
              <Logo />
              <button type="button" onClick={() => setDrawer(false)} className="grid size-9 place-items-center rounded-lg border border-line" aria-label="Close menu">
                <Icon name="x" />
              </button>
            </div>
            <NavList items={nav} place={place} pathname={pathname} onNavigate={() => setDrawer(false)} />
            <UserCard user={user} place={place} />
          </div>
        </div>
      )}

      <CommandPalette items={[...actions, ...nav.map(({ href, label }) => ({ href, label, section: 'Go to' }))]} />
    </div>
  );
}
