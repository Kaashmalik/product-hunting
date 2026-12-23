import type { Metadata } from 'next';
import AppShell, { type NavItem } from '@/components/AppShell';
import { can } from '@/lib/roles';
import { requirePageSession } from '@/lib/server/session';

export const metadata: Metadata = { title: 'MTK Prospect AI' };

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requirePageSession();
  const nav: NavItem[] = [
    { href: '/app/prospects', label: 'Prospects', icon: 'users', group: 'Work' },
    { href: '/app/results', label: 'Results', icon: 'chart', group: 'Work' },
    ...(can(s.role, 'settings.manage') ? [{ href: '/app/offers', label: 'Offers', icon: 'note', group: 'Work' } as NavItem] : []),
    ...(can(s.role, 'settings.manage') ? [{ href: '/app/settings', label: 'Settings', icon: 'settings', group: 'Admin' } as NavItem] : []),
    ...(can(s.role, 'billing.read') ? [{ href: '/app/billing', label: 'Billing', icon: 'card', group: 'Admin' } as NavItem] : []),
    ...(can(s.role, 'audit.read') ? [{ href: '/app/audit', label: 'Activity log', icon: 'clock', group: 'Admin' } as NavItem] : []),
    { href: '/app/account', label: 'My account', icon: 'shield', group: 'Admin' },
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
