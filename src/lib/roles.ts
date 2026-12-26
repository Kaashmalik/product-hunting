/**
 * Member roles and what each may do. Pure and client-safe.
 * Every API route asks `can(role, permission)` before touching data.
 */

export const ROLES = ['owner', 'admin', 'member', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export type Permission = 'prospects.read' | 'prospects.write' | 'prospects.delete' | 'proposals.approve' | 'team.manage' | 'settings.manage' | 'billing.read' | 'billing.manage' | 'audit.read';

const VIEWER: Permission[] = ['prospects.read'];
const MEMBER: Permission[] = [...VIEWER, 'prospects.write'];
const ADMIN: Permission[] = [...MEMBER, 'prospects.delete', 'proposals.approve', 'team.manage', 'settings.manage', 'billing.read', 'audit.read'];

const MATRIX: Record<Role, ReadonlySet<Permission>> = {
  owner: new Set([...ADMIN, 'billing.manage' as const]),
  admin: new Set(ADMIN),
  member: new Set(MEMBER),
  viewer: new Set(VIEWER),
};

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner: everything, including admins',
  admin: 'Admin: prospects, approvals, team and settings',
  member: 'Member: adds and works prospects',
  viewer: 'Viewer: read-only',
};

export const ROLE_NAMES: Record<Role, string> = { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'Viewer' };

export const isRole = (value: unknown): value is Role => (ROLES as readonly string[]).includes(value as string);

export function can(role: Role, permission: Permission): boolean {
  return MATRIX[role]?.has(permission) ?? false;
}

/** Taking the whole list away as a file. Members only when an owner or admin allowed them. */
export const canExport = (who: { role: Role; canExport: boolean }) => who.role === 'owner' || who.role === 'admin' || (who.role === 'member' && who.canExport);

/** Owners invite anyone but another owner; admins invite members and viewers. */
export function canGrantRole(actor: Role, target: Role): boolean {
  if (target === 'owner') return false;
  if (actor === 'owner') return true;
  return actor === 'admin' && (target === 'member' || target === 'viewer');
}
