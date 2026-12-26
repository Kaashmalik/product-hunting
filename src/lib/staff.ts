/**
 * MTK staff: roles and what each may do. Pure and client-safe. The database holds the same list
 * (`staff_can`, migrations 0010 and 0011) and asks it again for every change. No role can see a prospect.
 */
export const STAFF_ROLES = ['owner', 'admin', 'support'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

const SUPPORT = ['companies.read', 'invoices.read', 'work.read', 'jobs.retry', 'owners.recover'] as const;
const ADMIN = [...SUPPORT, 'owners.link', 'usage.read', 'staff.read', 'log.read', 'plans.manage', 'companies.suspend', 'limits.manage', 'features.manage', 'payments.confirm'] as const;
const OWNER = [...ADMIN, 'refunds.manage', 'switches.manage', 'staff.manage'] as const;

export const STAFF_PERMISSIONS = OWNER;
export type StaffPermission = (typeof OWNER)[number];
export const STAFF_MATRIX: Record<StaffRole, readonly StaffPermission[]> = { support: SUPPORT, admin: ADMIN, owner: OWNER };
export const staffCan = (role: StaffRole, permission: StaffPermission) => STAFF_MATRIX[role]?.includes(permission) ?? false;

export const STAFF_ROLE_NAMES: Record<StaffRole, string> = { owner: 'Platform owner', admin: 'Platform administrator', support: 'Support' };
export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  owner: 'Platform owner: everything, including refunds, staff and platform switches',
  admin: 'Platform administrator: companies, plans, payments and usage',
  support: 'Support: sees companies and work, helps owners back in',
};

/** Parts of the app staff can pause for everyone, or switch off for one company. */
export const FEATURES = ['search', 'checks', 'ai', 'crm', 'concepts'] as const;
export type Feature = (typeof FEATURES)[number];
export const FEATURE_NAMES: Record<Feature, string> = { search: 'Business search', checks: 'Website checks', ai: 'AI drafts', crm: 'CRM sends', concepts: 'Concept pages' };
