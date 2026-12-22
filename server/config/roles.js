// Role identifiers stored in users.role (the database default is 'site_engineer').
// Which role may call which endpoint is a pending business decision.
export const ROLES = Object.freeze([
    'admin',
    'project_manager',
    'site_engineer',
    'accountant',
    'procurement_officer',
    'client',
    'vendor',
]);

// Display names for the stored role identifiers. The one place that maps a stored value to its label.
export const ROLE_LABELS = Object.freeze({
    admin: 'Admin',
    project_manager: 'Project Manager',
    site_engineer: 'Site Engineer',
    accountant: 'Accountant',
    procurement_officer: 'Procurement Officer',
    client: 'Client',
    vendor: 'Vendor',
});

// The platform administrator. Deliberately NOT part of ROLES: ROLES is the set of business roles that the permission
// matrix, workflow explorer, statistics and the ordinary user API work with, and none of them may see or assign this one.
export const SUPER_ADMIN_ROLE = 'super_admin';
export const SUPER_ADMIN_LABEL = 'Super Admin';
/** Every role that may hold a session. */
export const ACCOUNT_ROLES = Object.freeze([...ROLES, SUPER_ADMIN_ROLE]);

export const isRole = (value) => typeof value === 'string' && ROLES.includes(value);

export const DEFAULT_ROLE = 'site_engineer';

// Internal staff roles. Lead Management data (customer phone numbers, emails, budgets) is internal CRM
// data, so the lead API is closed to the external 'client' and 'vendor' roles.
// Finer per-role permissions inside this group are a pending business decision.
export const INTERNAL_ROLES = Object.freeze(['admin', 'project_manager', 'site_engineer', 'accountant', 'procurement_officer']);
