/**
 * Member roles and what each may do. Pure and client-safe.
 * Every API route asks `can(role, permission)` before touching data.
 */

export const ROLES = ['owner', 'admin', 'member', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export type Permission = 'prospects.read' | 'prospects.write' | 'prospects.delete' | 'proposals.approve' | 'team.manage' | 'settings.manage' | 'billing.read' | 'audit.read';

const VIEWER: Permission[] = ['prospects.read'];
const MEMBER: Permission[] = [...VIEWER, 'prospects.write'];
const ADMIN: Permission[] = [...MEMBER, 'prospects.delete', 'proposals.approve', 'team.manage', 'settings.manage', 'billing.read', 'audit.read'];

const MATRIX: Record<Role, ReadonlySet<Permission>> = {
  owner: new Set(ADMIN),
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

export const isRole = (value: unknown): value is Role => (ROLES as readonly string[]).includes(value as string);

export function can(role: Role, permission: Permission): boolean {
  return MATRIX[role]?.has(permission) ?? false;
}

/** Owners invite anyone but another owner; admins invite members and viewers. */
export function canGrantRole(actor: Role, target: Role): boolean {
  if (target === 'owner') return false;
  if (actor === 'owner') return true;
  return actor === 'admin' && (target === 'member' || target === 'viewer');
}
