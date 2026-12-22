import { INTERNAL_ROLES } from './roles.js';
import { STAFF_ATTENDANCE_ROLES } from './attendanceConfig.js';

// The stable permission identifiers and the API requests each one covers. `roles` is what the server's own guards allow today;
// a restriction can only remove a role from it. Only the Super Admin sets restrictions, including on administrators. Some
// administrator-only areas (users, payroll, audit trail, company changes) are not listed, so they cannot be restricted.
const STAFF = INTERNAL_ROLES;
const MANAGERS = ['admin', 'project_manager'];
const PROCURE = ['admin', 'project_manager', 'procurement_officer'];
const PAY = ['admin', 'accountant'];
const FINANCE = ['admin', 'project_manager', 'accountant'];
const TRACK = ['admin', 'project_manager', 'site_engineer'];
const ESTIMATE = ['admin', 'project_manager', 'accountant', 'procurement_officer'];
const APPROVE = ['admin'];

export const MODULE_NAMES = Object.freeze({
    leads: 'Leads', clients: 'Clients', projects: 'Projects', change_orders: 'Change orders', labour: 'Labour and field operations',
    subcontractors: 'Subcontractors', assets: 'Assets', finance: 'Finance', vendors: 'Vendors', procurement: 'Procurement',
    estimates: 'Estimates', inventory: 'Inventory', company: 'Company settings', attendance: 'Attendance',
});

const P = (key, label, roles) => ({ key, module: key.split('.')[0], action: key.split('.')[1], label, roles });
export const PERMISSIONS = Object.freeze([
    P('leads.view', 'View leads', STAFF), P('leads.create', 'Create leads', STAFF), P('leads.edit', 'Edit and follow up leads', STAFF),
    P('leads.delete', 'Delete leads', STAFF), P('leads.convert', 'Convert leads to clients', STAFF), P('leads.import', 'Import leads', STAFF), P('leads.export', 'Export leads', STAFF),
    P('clients.view', 'View clients', STAFF), P('clients.create', 'Add clients', MANAGERS), P('clients.edit', 'Edit clients', MANAGERS), P('clients.upload', 'Add and remove client documents', MANAGERS),
    P('projects.view', 'View projects', STAFF), P('projects.create', 'Create projects', MANAGERS), P('projects.edit', 'Edit projects, phases and crew', MANAGERS),
    P('projects.delete', 'Delete and restore projects', MANAGERS), P('projects.progress', 'Post progress updates and photos', TRACK), P('projects.upload', 'Upload and delete project documents', TRACK),
    P('change_orders.view', 'View change orders', FINANCE), P('change_orders.manage', 'Create and edit change orders', MANAGERS), P('change_orders.record_payment', 'Record change order payments', PAY),
    P('labour.view', 'View labour and field operations', STAFF), P('labour.manage', 'Manage workers, crews and categories', MANAGERS), P('labour.mark_attendance', 'Mark labour attendance', TRACK), P('labour.record_payment', 'Record labour payments', PAY),
    P('subcontractors.view', 'View subcontracts', FINANCE), P('subcontractors.manage', 'Create and edit subcontracts', MANAGERS), P('subcontractors.record_payment', 'Record subcontract payments', PAY),
    P('assets.view', 'View assets', STAFF), P('assets.manage', 'Register and edit assets', PROCURE), P('assets.assign', 'Deploy and return assets', MANAGERS),
    P('assets.record_usage', 'Record equipment usage', TRACK), P('assets.approve', 'Approve equipment usage', MANAGERS),
    P('finance.view', 'View finance figures and reports', FINANCE), P('finance.export', 'Export finance reports', FINANCE), P('finance.record_income', 'Record receipts', PAY),
    P('finance.record_expense', 'Record expenses', PAY), P('finance.invoice', 'Create, issue and send invoices', PAY), P('finance.manage_categories', 'Manage expense categories', PAY),
    P('vendors.view', 'View vendors and products', STAFF), P('vendors.manage', 'Add, edit and remove vendors and products', PROCURE),
    P('procurement.view', 'View procurement, quotations and purchase orders', STAFF), P('procurement.manage', 'Create quotations, orders and bid packages', PROCURE),
    P('procurement.record_payment', 'Record vendor payments', PAY),
    P('estimates.view', 'View estimates and BOQ', ESTIMATE), P('estimates.manage', 'Create and edit estimates and templates', MANAGERS),
    P('inventory.view', 'View inventory', STAFF), P('inventory.manage', 'Manage materials, categories and locations', PROCURE), P('inventory.receive', 'Receive goods', PROCURE),
    P('inventory.issue', 'Request issues, transfers and returns', STAFF), P('inventory.export', 'Export inventory reports', STAFF),
    P('company.view', 'View the company profile', FINANCE),
    P('attendance.check_in', 'Check in and check out', STAFF_ATTENDANCE_ROLES), P('attendance.apply', 'Apply for leave and site visits', STAFF_ATTENDANCE_ROLES),
    P('attendance.monitor', 'Monitor staff attendance', MANAGERS),
]);
export const PERMISSION_KEYS = Object.freeze(new Set(PERMISSIONS.map((p) => p.key)));
export const APPROVAL_ONLY_ROLES = APPROVE;

// [permission, methods, path under /api]. The first match wins, so nested modules come before the module that contains them.
// Lookup lists ("/options") are left out on purpose: other modules' forms need them, and they return names only.
const READ = ['GET', 'HEAD'];
const WRITE = ['POST', 'PUT', 'PATCH', 'DELETE'];
const ANY = [...READ, ...WRITE];
const R = (key, methods, pattern) => [key, new Set(methods), new RegExp(`^${pattern}$`)];
const ID = '[^/]+';
const P_ = `/projects/${ID}`;

export const ROUTE_RULES = Object.freeze([
    R('change_orders.record_payment', WRITE, `${P_}/change-orders/${ID}/payments`),
    R('change_orders.view', READ, `${P_}/change-orders(/.*)?`),
    R('change_orders.manage', WRITE, `${P_}/change-orders(/.*)?`),
    R('labour.record_payment', WRITE, `${P_}/labour/(bulk-payments|${ID}/payments)`),
    R('labour.mark_attendance', WRITE, `${P_}/labour/attendance`),
    R('labour.view', READ, `${P_}/labour(/.*)?`),
    R('labour.manage', WRITE, `${P_}/labour(/.*)?`),
    R('labour.view', READ, `${P_}/phases/${ID}/crew`),
    R('labour.manage', WRITE, `${P_}/phases/${ID}/crew(/.*)?`),
    R('subcontractors.record_payment', WRITE, `${P_}/subcontractors/${ID}/payments`),
    R('subcontractors.view', READ, `${P_}/subcontractors(/.*)?`),
    R('subcontractors.manage', WRITE, `${P_}/subcontractors(/.*)?`),
    R('finance.export', READ, `${P_}/balance-sheet/export\\.(xlsx|pdf)`),
    R('finance.view', READ, `${P_}/(balance-sheet|finance)(/.*)?`),
    R('finance.record_income', ['POST'], `${P_}/finance/income`),
    R('finance.record_expense', ['POST'], `${P_}/finance/expenses(/.*)?`),
    R('finance.invoice', ['POST'], `${P_}/finance/invoices`),
    R('assets.view', READ, `${P_}/equipment`),
    R('assets.assign', WRITE, `${P_}/equipment/deploy`),
    R('projects.progress', WRITE, `${P_}/tracking(/.*)?`),
    R('projects.upload', WRITE, `${P_}/documents(/.*)?`),
    R('projects.create', ['POST'], '/projects'),
    R('projects.delete', ['DELETE'], P_),
    R('projects.delete', ['POST'], `${P_}/restore`),
    R('projects.edit', WRITE, `${P_}(/phases(/.*)?)?`),
    R('projects.view', READ, `/projects(/(?!options$)${ID}(/(phases|tracking|documents)(/.*)?)?)?`),
    R('projects.view', READ, '/projects/statistics'),

    R('leads.export', READ, '/leads/export'),
    R('leads.import', ANY, '/leads/import(/.*)?'),
    R('leads.edit', WRITE, '/leads/web-enquiry-settings(/.*)?'),
    R('leads.create', ['POST'], '/leads'),
    R('leads.convert', ['POST'], `/leads/${ID}/convert`),
    R('leads.delete', ['DELETE'], `/leads/${ID}`),
    R('leads.edit', WRITE, `/leads/${ID}(/.*)?`),
    R('leads.view', READ, '/leads(/(?!options$).*)?'),

    R('clients.upload', WRITE, `/clients/${ID}/documents(/.*)?`),
    R('clients.create', ['POST'], '/clients'),
    R('clients.edit', ['POST', 'PUT', 'PATCH'], `/clients/${ID}`),
    R('clients.view', READ, '/clients(/(?!options$).*)?'),

    R('assets.record_usage', WRITE, `/assets/usage(/${ID})?`),
    R('assets.approve', WRITE, `/assets/usage/${ID}/(approve|reject)`),
    R('assets.assign', WRITE, `/assets/${ID}/(deploy|return)`),
    R('assets.manage', WRITE, '/assets(/.*)?'),
    R('assets.view', READ, '/assets(/.*)?'),

    R('finance.manage_categories', WRITE, '/finance/expense-categories(/.*)?'),
    R('finance.export', READ, '/finance/(balance-sheet|gst-report)/export\\.(xlsx|pdf)'),
    R('finance.view', READ, '/finance/(overview|trends|overdue-invoices|balance-sheet|transactions|gst-report|reconciliation)'),
    R('finance.view', READ, `/finance/(?!projects$|expense-categories$)${ID}`),
    R('finance.record_expense', ['POST'], `/finance/${ID}`),
    R('finance.view', READ, `/invoices/${ID}(/pdf)?`),
    R('finance.invoice', ANY, `/invoices/${ID}(/.*)?`),

    R('procurement.record_payment', WRITE, `/procurement/${ID}/purchase-orders/${ID}/payments`),
    R('procurement.view', READ, `/procurement/${ID}(/.*)?`),
    R('procurement.manage', WRITE, `/procurement/${ID}(/.*)?`),
    R('vendors.view', READ, '/(vendors|products)(/.*)?'),
    R('vendors.manage', WRITE, '/(vendors|products)(/.*)?'),

    R('estimates.view', READ, '/estimates(/(?!options$).*)?'),
    R('estimates.manage', WRITE, '/estimates(/.*)?'),

    R('inventory.export', READ, '/inventory/export/.*'),
    R('inventory.view', READ, '/inventory/(?!(units|project-options|product-options|staff-options)$).*'),
    R('inventory.receive', WRITE, '/inventory/receipts(/.*)?'),
    R('inventory.issue', WRITE, '/inventory/(issues|transfers|approvals)(/.*)?'),
    R('inventory.manage', WRITE, '/inventory/(materials|categories|locations)(/.*)?'),

    R('labour.mark_attendance', WRITE, '/field-operations/attendance'),
    R('labour.view', READ, '/field-operations(/.*)?'),
    R('labour.manage', WRITE, '/field-operations/labour(/.*)?'),
    R('labour.manage', WRITE, '/labour/categories(/.*)?'),

    R('company.view', READ, '/company-settings'),

    R('attendance.check_in', ['POST'], '/attendance/check-(in|out)'),
    R('attendance.apply', ['POST'], '/(leave-requests|site-visit-requests)'),
    R('attendance.monitor', READ, '/staff-attendance/monitor(/.*)?'),
]);

/** The permission a request needs, or null when no restriction can apply to it. `path` starts after /api. */
export function permissionFor(method, path) {
    const clean = path.toLowerCase().replace(/\/+$/, '') || '/';
    return ROUTE_RULES.find(([, methods, re]) => methods.has(method) && re.test(clean))?.[0] ?? null;
}

/** Refusing a module's "view" permission refuses everything in that module. */
export const isRefused = (refused, key) => Boolean(key && refused?.size && (refused.has(key) || refused.has(`${key.split('.')[0]}.view`)));
