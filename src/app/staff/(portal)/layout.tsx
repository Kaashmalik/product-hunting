import type { Metadata } from 'next';
import AppShell, { type NavItem } from '@/components/AppShell';
import { requireStaffPage } from '@/lib/server/staff';
import { STAFF_ROLE_NAMES, staffCan, type StaffPermission } from '@/lib/staff';

export const metadata: Metadata = { title: 'MTK staff', robots: { index: false, follow: false } };

const PLACE = { home: '/staff', login: '/staff/login', logout: '/api/staff/logout', groups: { Work: 'Customers', Win: 'Platform', Admin: 'Staff' } };
const NAV: [NavItem, StaffPermission | null][] = [
  [{ href: '/staff', label: 'Overview', icon: 'home', group: 'Work' }, 'companies.read'],
  [{ href: '/staff/companies', label: 'Companies', icon: 'users', group: 'Work' }, 'companies.read'],
  [{ href: '/staff/invoices', label: 'Invoices', icon: 'receipt', group: 'Work' }, 'invoices.read'],
  [{ href: '/staff/work', label: 'Background work', icon: 'clock', group: 'Win' }, 'work.read'],
  [{ href: '/staff/usage', label: 'Usage and costs', icon: 'chart', group: 'Win' }, 'usage.read'],
  [{ href: '/staff/controls', label: 'Platform switches', icon: 'settings', group: 'Win' }, 'switches.manage'],
  [{ href: '/staff/team', label: 'People and roles', icon: 'shield', group: 'Admin' }, 'staff.read'],
  [{ href: '/staff/log', label: 'Staff log', icon: 'book', group: 'Admin' }, 'log.read'],
  [{ href: '/staff/account', label: 'My staff account', icon: 'user', group: 'Admin' }, null],
];

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const s = await requireStaffPage();
  return (
    <AppShell place={PLACE} nav={NAV.filter(([, p]) => !p || staffCan(s.role, p)).map(([item]) => item)} actions={[]} user={{ name: s.name, email: s.email, role: s.role, business: STAFF_ROLE_NAMES[s.role] }}>
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">{children}</div>
    </AppShell>
  );
}
