import type { Metadata } from 'next';
import AppShell, { type NavItem } from '@/components/AppShell';
import { can } from '@/lib/roles';
import { requirePageSession } from '@/lib/server/session';

export const metadata: Metadata = { title: 'MTK Prospect AI' };

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requirePageSession();
  const manage = can(s.role, 'settings.manage');
  const nav: NavItem[] = [
    { href: '/app', label: 'Overview', icon: 'home', group: 'Work' },
    { href: '/app/review', label: 'Review queue', icon: 'review', group: 'Work' },
    { href: '/app/prospects', label: 'Prospects', icon: 'users', group: 'Work' },
    { href: '/app/tasks', label: 'Tasks', icon: 'task', group: 'Work' },
    { href: '/app/runs', label: 'Searches and checks', icon: 'clock', group: 'Work' },
    { href: '/app/proposals', label: 'Proposals', icon: 'file', group: 'Win' },
    { href: '/app/concepts', label: 'Concept pages', icon: 'layout', group: 'Win' },
    { href: '/app/sends', label: 'CRM sends', icon: 'send', group: 'Win' },
    { href: '/app/results', label: 'Results', icon: 'chart', group: 'Win' },
    ...(manage ? [{ href: '/app/offers', label: 'Offers', icon: 'note', group: 'Admin' } as NavItem, { href: '/app/settings', label: 'Settings', icon: 'settings', group: 'Admin' } as NavItem] : []),
    ...(can(s.role, 'billing.read') ? [{ href: '/app/billing', label: 'Billing', icon: 'card', group: 'Admin' } as NavItem] : []),
    ...(can(s.role, 'audit.read') ? [{ href: '/app/audit', label: 'Activity log', icon: 'shield', group: 'Admin' } as NavItem] : []),
    { href: '/app/account', label: 'My account', icon: 'user', group: 'Admin' },
  ];
  const actions = [
    ...(can(s.role, 'prospects.write') ? [{ href: '/app/prospects/import', label: 'Find or import prospects', section: 'Actions', keywords: 'upload add' }] : []),
    ...(can(s.role, 'team.manage') ? [{ href: '/app/settings#team', label: 'Invite a team member', section: 'Actions', keywords: 'seat user' }] : []),
  ];
  return (
    <AppShell nav={nav} actions={actions} user={{ name: s.name, email: s.email, role: s.role, business: s.tenant.name }}>
      {children}
    </AppShell>
  );
}
