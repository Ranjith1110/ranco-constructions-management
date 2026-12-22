import { INTERNAL_ROLES, ROLES, ROLE_LABELS } from './roles.js';
import { STAFF_ATTENDANCE_ROLES } from './attendanceConfig.js';
import { canApprove, canManage, canPay, canProcure, canViewFinance } from '../services/projectAccess.js';

// READ-ONLY description of what each role can do TODAY. It is documentation of existing behaviour and enforces nothing:
// the real checks stay in the route guards and services. Where an access decision is made by one of the existing helpers in
// services/projectAccess.js (or by INTERNAL_ROLES), the class is computed by calling that same helper, so the registry cannot
// drift from it. Every entry that has a `probe` is also exercised against the live API for every role by tests/workflow.test.js.
//
// Adding a feature later: add its actions here (module, label, route, rule, status) and a probe if it can be called safely.

export const ACCESS = Object.freeze({
    ALLOWED: 'allowed',
    LIMITED: 'limited',
    EMPTY: 'empty',
    REFUSED: 'refused',
    NOT_IMPLEMENTED: 'not_implemented',
    UNVERIFIED: 'unverified',
});

export const ACCESS_LABELS = Object.freeze({
    allowed: 'Allowed', limited: 'Limited', empty: 'Empty result', refused: 'Refused', not_implemented: 'Not implemented', unverified: 'Unverified',
});

/** Role identifiers used by the API (snake_case) -> the workspace URL segment the web app uses. */
export const ROLE_WORKSPACE = Object.freeze({
    admin: 'admin', project_manager: 'project-manager', site_engineer: 'site-engineer', accountant: 'accountant',
    procurement_officer: 'procurement-officer', client: 'client', vendor: 'vendor',
});

export const ROLE_DESCRIPTIONS = Object.freeze({
    admin: 'Full administration: manages users, company settings, approvals and every business module.',
    project_manager: 'Plans and manages projects, leads, clients and contracts; may view finances but not record payments or approve.',
    site_engineer: 'Works on the projects assigned to them: progress, documents, equipment usage and attendance. No finance access.',
    accountant: 'Reads every project and records receipts, invoices, expenses and payments. Cannot change project plans.',
    procurement_officer: 'Reads projects and manages vendors, assets and procurement commitments. No finance or client write access.',
    client: 'External customer. A client workspace exists in the web app, but no server-side client features exist yet.',
    vendor: 'External vendor. A vendor workspace exists in the web app, but no server-side vendor features exist yet.',
});

/** Rules: role -> { access, scope } built from the existing helpers. `scope` is only given for limited access. */
const yes = (ok) => (ok ? ACCESS.ALLOWED : ACCESS.REFUSED);
const asUser = (role) => ({ role });
export const RULES = Object.freeze({
    // Route guard authorizeRoles(...INTERNAL_ROLES): every internal role, never client or vendor.
    staff: (role) => ({ access: yes(INTERNAL_ROLES.includes(role)) }),
    // My Attendance: the internal roles that have it in their workspace (the administrator manages attendance and does not check in).
    attendance_staff: (role) => ({ access: yes(STAFF_ATTENDANCE_ROLES.includes(role)) }),
    // authorizeRoles('admin') or an explicit admin check.
    admin: (role) => ({ access: yes(role === 'admin') }),
    // Super Admin only: no business role (the roles described here) has it.
    super_admin: () => ({ access: ACCESS.REFUSED }),
    // canManage(): admin and project manager.
    manager: (role) => ({ access: yes(canManage(asUser(role))) }),
    // canViewFinance(): admin, project manager, accountant.
    finance_view: (role) => ({ access: yes(canViewFinance(asUser(role))) }),
    // canPay(): admin, accountant.
    pay: (role) => ({ access: yes(canPay(asUser(role))) }),
    // canProcure(): admin, project manager, procurement officer.
    procure: (role) => ({ access: yes(canProcure(asUser(role))) }),
    // Estimates may be read by admin, project manager, accountant and procurement officer (estimateAccess.canReadEstimates).
    estimate_read: (role) => ({ access: yes(['admin', 'project_manager', 'accountant', 'procurement_officer'].includes(role)) }),
    // canApprove(): admin only.
    approve: (role) => ({ access: yes(canApprove(asUser(role))) }),
    // loadProject(..., 'read'): internal roles; a site engineer only sees projects assigned to them.
    project_read: (role) => (role === 'site_engineer'
        ? { access: ACCESS.LIMITED, scope: 'Only projects assigned to the site engineer' }
        : { access: yes(INTERNAL_ROLES.includes(role)) }),
    // canTrack(): managers on any project, a site engineer on assigned projects only.
    track: (role) => (role === 'site_engineer'
        ? { access: ACCESS.LIMITED, scope: 'Only projects assigned to the site engineer' }
        : { access: yes(canManage(asUser(role))) }),
    // Anything that touches a record the role may only see through a project (finance viewers; engineers excluded).
    own_records: (role) => (role === 'site_engineer'
        ? { access: ACCESS.LIMITED, scope: 'Only the engineer\'s own submissions on assigned projects' }
        : { access: yes(canManage(asUser(role)) || canProcure(asUser(role))) }),
    // Signed-in user of any role (route has protect only).
    any_signed_in: (role) => ({ access: yes(ROLES.includes(role)) }),
    // Client billing figures: admin, project manager, accountant.
    budget_roles: (role) => ({ access: yes(['admin', 'project_manager', 'accountant'].includes(role)) }),
});

export const MODULES = Object.freeze([
    { key: 'auth', name: 'Sign-in and account', screen: '/login', description: 'Signing in, signing out and changing your own password.' },
    { key: 'dashboard', name: 'Dashboard', screen: '', description: 'Command Center: project KPIs, portfolio progress, status and stage charts, timeline, schedule variance, recent projects and alerts.' },
    { key: 'leads', name: 'Leads', screen: '/leads', description: 'Sales pipeline, follow-ups, web enquiry form, CSV import and export.' },
    { key: 'clients', name: 'Clients', screen: '/clients', description: 'Client directory, profile tabs, documents and lead conversion.' },
    { key: 'projects', name: 'Projects', screen: '/projects', description: 'Projects, phases, crew, progress tracking and documents.' },
    { key: 'change_orders', name: 'Change orders', screen: '/projects', description: 'Variation requests, review and approval, inside a project.' },
    { key: 'labour', name: 'Labour', screen: '/projects', description: 'Workers, attendance, wages and labour payments, inside a project.' },
    { key: 'subcontractors', name: 'Subcontractors', screen: '/projects', description: 'Subcontract contracts and payments, inside a project.' },
    { key: 'assets', name: 'Assets and equipment', screen: '/assets', description: 'Asset register, deployment, usage and maintenance.' },
    { key: 'finance', name: 'Project finance', screen: '/finance', description: 'Income, expenses, invoices, ledger and the balance sheet.' },
    { key: 'vendors', name: 'Vendors and procurement', screen: '/vendors', description: 'Vendor master and project procurement entries.' },
    { key: 'users', name: 'Users', screen: '/users', description: 'User accounts, roles and passwords.' },
    { key: 'company', name: 'Company settings', screen: '/company-settings', description: 'Company identity, logo and invoice profile shared by every document, plus office and project-site check-in locations.' },
    { key: 'audit', name: 'Audit trail', screen: '/audit-trail', description: 'Read-only business activity history.' },
    { key: 'workflow', name: 'Workflow', screen: '/workflow', description: 'Read-only view of what each role can do.' },
    { key: 'estimates', name: 'Estimates', screen: '/estimates', description: 'Estimates and BOQ.' },
    { key: 'inventory', name: 'Inventory', screen: '/inventory', description: 'Materials, warehouses, site stores, goods receipts, issues, transfers and returns.' },
    { key: 'field_operations', name: 'Field operations', screen: '/field-operations', description: 'Daily labour attendance, attendance records, the labour register and labour categories.' },
    { key: 'payroll', name: 'Payroll', screen: '/finance/payroll', description: 'Company staff payroll and salary advances.' },
    { key: 'attendance', name: 'My Attendance and Staff Attendance', screen: '/my-attendance', description: 'Staff check-in and check-out with office and site location checks, attendance calendar and history, leave requests and site-visit exceptions; the administrator reviews requests and corrects attendance.' },
    { key: 'portals', name: 'Client and vendor portals', screen: '/bid-invitations', description: 'Self-service workspaces for external users.' },
]);

const A = (module, label, method, path, rule, extra = {}) => ({ module, label, method, path, rule, status: 'implemented', ...extra });
const NI = (module, label, why, screen) => ({ module, label, method: null, path: null, rule: null, status: 'not_implemented', note: why, screen });

// `probe` = a request the live-API test sends as every role; {pid} is a project the test created and assigned to a site engineer.
export const ACTIONS = Object.freeze([
    A('auth', 'Sign in', 'POST', '/api/auth/login', 'any_signed_in', { note: 'Open to everyone with valid credentials; the result is refused only for wrong credentials or inactive accounts.', noProbe: true }),
    A('auth', 'Change own password', 'POST', '/api/auth/change-password', 'any_signed_in', { noProbe: true }),
    A('auth', 'Sign out', 'POST', '/api/auth/logout', 'any_signed_in', { noProbe: true }),

    A('dashboard', 'Open the Command Center summary (scoped by role; client and vendor receive a restricted notice)', 'GET', '/api/dashboard', 'any_signed_in', { screen: '', note: 'Site engineers see only their assigned projects; client and vendor workspaces have no approved dashboard policy and receive no project data.', probe: { method: 'get', path: '/api/dashboard', expectForAll: 'not_refused' } }),
    A('dashboard', 'Client and vendor dashboard project information', 'GET', '/api/dashboard', 'any_signed_in', { screen: '', unverified: 'No policy has been approved for what clients and vendors may see on a dashboard, so the server returns no project data to them until one is.' }),
    A('dashboard', 'View and mark notifications as read', 'GET', '/api/notifications', 'staff', { screen: '', probe: { method: 'get', path: '/api/notifications' } }),

    A('leads', 'View the lead list and board', 'GET', '/api/leads', 'staff', { screen: '/leads', probe: { method: 'get', path: '/api/leads' } }),
    A('leads', 'Create a lead', 'POST', '/api/leads', 'staff', { screen: '/leads/add', probe: { method: 'post', path: '/api/leads', body: {} } }),
    A('leads', 'Edit, move or delete a lead', 'PATCH', '/api/leads/:id', 'staff', { screen: '/leads/:id', note: 'Any internal role. The server has no finer lead permission yet.', probe: { method: 'patch', path: '/api/leads/999999999', body: {} } }),
    A('leads', 'Convert a lead to a client', 'POST', '/api/leads/:id/convert', 'staff', { screen: '/leads/:id', probe: { method: 'post', path: '/api/leads/999999999/convert', body: {} } }),
    A('leads', 'Import leads from CSV', 'POST', '/api/leads/import', 'staff', { screen: '/leads', probe: { method: 'post', path: '/api/leads/import', body: {} } }),
    A('leads', 'Export leads to CSV', 'GET', '/api/leads/export', 'staff', { screen: '/leads', probe: { method: 'get', path: '/api/leads/export' } }),
    A('leads', 'View web enquiry form settings', 'GET', '/api/leads/web-enquiry-settings', 'staff', { screen: '/leads', probe: { method: 'get', path: '/api/leads/web-enquiry-settings' } }),
    A('leads', 'Change web enquiry form settings', 'PATCH', '/api/leads/web-enquiry-settings', 'manager', { screen: '/leads', probe: { method: 'patch', path: '/api/leads/web-enquiry-settings', body: {} } }),

    A('clients', 'View clients and their profile', 'GET', '/api/clients', 'staff', { screen: '/clients', probe: { method: 'get', path: '/api/clients' } }),
    A('clients', 'See client billing figures', 'GET', '/api/clients/:id', 'budget_roles', { screen: '/clients/:id', note: 'The client record is returned to every internal role; the billing summary is hidden from the others.' }),
    A('clients', 'Create or edit a client', 'POST', '/api/clients', 'manager', { screen: '/clients/add', probe: { method: 'post', path: '/api/clients', body: {} } }),
    A('clients', 'Upload or delete client documents', 'POST', '/api/clients/:id/documents', 'manager', { screen: '/clients/:id' }),
    A('clients', 'Delete a client', 'DELETE', '/api/clients/:id', 'admin', { screen: '/clients', probe: { method: 'delete', path: '/api/clients/999999999' } }),
    A('clients', 'Restore a deleted client', 'POST', '/api/clients/:id/restore', 'admin', { screen: '/clients', probe: { method: 'post', path: '/api/clients/999999999/restore' } }),

    A('projects', 'View projects', 'GET', '/api/projects', 'project_read', { screen: '/projects', probe: { method: 'get', path: '/api/projects' } }),
    A('projects', 'View one project', 'GET', '/api/projects/:id', 'project_read', { screen: '/projects/:id', probe: { method: 'get', path: '/api/projects/{pid}' } }),
    A('projects', 'Create a project', 'POST', '/api/projects', 'manager', { screen: '/projects/add', probe: { method: 'post', path: '/api/projects', body: {} } }),
    A('projects', 'Edit a project', 'PATCH', '/api/projects/:id', 'manager', { screen: '/projects/:id/edit', probe: { method: 'patch', path: '/api/projects/{pid}', body: {} } }),
    A('projects', 'Delete or restore a project', 'DELETE', '/api/projects/:id', 'manager', { screen: '/projects' }),
    A('projects', 'Manage phases and crew', 'POST', '/api/projects/:id/phases', 'manager', { screen: '/projects/:id', probe: { method: 'post', path: '/api/projects/{pid}/phases', body: {} } }),
    A('projects', 'Post progress updates and photos', 'POST', '/api/projects/:id/tracking', 'track', { screen: '/projects/:id', note: 'Site engineers may only edit or delete entries they created.' }),
    A('projects', 'Upload project documents', 'POST', '/api/projects/:id/documents', 'track', { screen: '/projects/:id' }),

    A('change_orders', 'View change orders', 'GET', '/api/projects/:id/change-orders', 'finance_view', { screen: '/projects/:id', probe: { method: 'get', path: '/api/projects/{pid}/change-orders' } }),
    A('change_orders', 'Create or submit a change order', 'POST', '/api/projects/:id/change-orders', 'manager', { screen: '/projects/:id', probe: { method: 'post', path: '/api/projects/{pid}/change-orders', body: {} } }),
    A('change_orders', 'Approve or reject a change order', 'POST', '/api/projects/:id/change-orders/:coId/approve', 'approve', { screen: '/projects/:id' }),
    A('change_orders', 'Record a payment on a change order', 'POST', '/api/projects/:id/change-orders/:coId/payments', 'pay', { screen: '/projects/:id' }),

    A('labour', 'View labour and attendance', 'GET', '/api/projects/:id/labour', 'project_read', { screen: '/projects/:id', probe: { method: 'get', path: '/api/projects/{pid}/labour' } }),
    A('labour', 'Assign workers to a project', 'POST', '/api/projects/:id/labour', 'manager', { screen: '/projects/:id', probe: { method: 'post', path: '/api/projects/{pid}/labour', body: {} } }),
    A('labour', 'Mark attendance', 'PUT', '/api/projects/:id/labour/attendance', 'track', { screen: '/projects/:id' }),
    A('labour', 'View the labour cost report', 'GET', '/api/projects/:id/labour/cost-report', 'finance_view', { screen: '/projects/:id', probe: { method: 'get', path: '/api/projects/{pid}/labour/cost-report' } }),
    A('labour', 'Record labour payments', 'POST', '/api/projects/:id/labour/:labourId/payments', 'pay', { screen: '/projects/:id' }),
    A('labour', 'Create a labour category', 'POST', '/api/labour/categories', 'manager', { screen: '/projects/:id', probe: { method: 'post', path: '/api/labour/categories', body: {} } }),

    A('subcontractors', 'View subcontracts', 'GET', '/api/projects/:id/subcontractors', 'finance_view', { screen: '/projects/:id', probe: { method: 'get', path: '/api/projects/{pid}/subcontractors' } }),
    A('subcontractors', 'Create, edit or execute a subcontract', 'POST', '/api/projects/:id/subcontractors', 'manager', { screen: '/projects/:id', probe: { method: 'post', path: '/api/projects/{pid}/subcontractors', body: {} } }),
    A('subcontractors', 'Record a subcontract payment', 'POST', '/api/projects/:id/subcontractors/:subId/payments', 'pay', { screen: '/projects/:id' }),

    A('field_operations', 'View projects and daily attendance in Field Operations', 'GET', '/api/field-operations/projects', 'staff', { screen: '/field-operations', probe: { method: 'get', path: '/api/field-operations/projects' } }),
    A('field_operations', 'Mark or correct daily labour attendance', 'PUT', '/api/field-operations/attendance', 'track', { screen: '/field-operations' }),
    A('field_operations', 'View attendance records (By Worker, By Day) and the labour register', 'GET', '/api/field-operations/attendance/records', 'staff', { screen: '/field-operations', probe: { method: 'get', path: '/api/field-operations/attendance/records' } }),
    A('field_operations', 'Add or edit labour in the register', 'POST', '/api/field-operations/labour', 'manager', { screen: '/field-operations', probe: { method: 'post', path: '/api/field-operations/labour', body: {} } }),
    A('field_operations', 'Rename, deactivate or delete a labour category', 'PATCH', '/api/labour/categories/:categoryId', 'manager', { screen: '/field-operations' }),

    A('assets', 'View the asset register', 'GET', '/api/assets', 'staff', { screen: '/assets', probe: { method: 'get', path: '/api/assets' } }),
    A('assets', 'Register or edit an asset', 'POST', '/api/assets', 'procure', { screen: '/assets', probe: { method: 'post', path: '/api/assets', body: {} } }),
    A('assets', 'Deploy an asset to a project', 'POST', '/api/assets/:id/deploy', 'manager', { screen: '/assets' }),
    A('assets', 'Submit equipment usage', 'POST', '/api/assets/usage', 'track', { screen: '/assets' }),
    A('assets', 'Approve or reject equipment usage', 'POST', '/api/assets/usage/:usageId/approve', 'manager', { screen: '/assets' }),
    A('assets', 'View equipment costs', 'GET', '/api/assets/costs', 'finance_view', { screen: '/assets', probe: { method: 'get', path: '/api/assets/costs' } }),

    A('finance', 'View project finance and the balance sheet', 'GET', '/api/projects/:id/finance', 'finance_view', { screen: '/projects/:id/finance', probe: { method: 'get', path: '/api/projects/{pid}/finance' } }),
    A('finance', 'View the company finance overview', 'GET', '/api/finance/overview', 'finance_view', { screen: '/finance', probe: { method: 'get', path: '/api/finance/overview' } }),
    A('finance', 'View the company balance sheet (cash ledger)', 'GET', '/api/finance/balance-sheet', 'finance_view', { screen: '/finance', probe: { method: 'get', path: '/api/finance/balance-sheet' } }),
    A('finance', 'View the GST report', 'GET', '/api/finance/gst-report', 'finance_view', { screen: '/finance', probe: { method: 'get', path: '/api/finance/gst-report' } }),
    A('finance', 'Export the balance sheet or GST report', 'GET', '/api/finance/balance-sheet/export.xlsx', 'finance_view', { screen: '/finance' }),
    A('finance', 'Run the finance reconciliation check', 'GET', '/api/finance/reconciliation', 'finance_view', { screen: '/finance', probe: { method: 'get', path: '/api/finance/reconciliation' } }),
    A('finance', 'Record income (client receipts)', 'POST', '/api/projects/:id/finance/income', 'pay', { screen: '/finance/income/add', probe: { method: 'post', path: '/api/projects/{pid}/finance/income', body: {} } }),
    A('finance', 'Record an expense', 'POST', '/api/projects/:id/finance/expenses', 'pay', { screen: '/finance/expense/add', probe: { method: 'post', path: '/api/projects/{pid}/finance/expenses', body: {} } }),
    A('finance', 'Reverse an expense', 'POST', '/api/projects/:id/finance/expenses/:ledgerId/reverse', 'approve', { screen: '/projects/:id/finance' }),
    A('finance', 'Create or issue an invoice', 'POST', '/api/projects/:id/finance/invoices', 'pay', { screen: '/projects/:id/finance', probe: { method: 'post', path: '/api/projects/{pid}/finance/invoices', body: {} } }),
    A('finance', 'Manage expense categories', 'POST', '/api/finance/expense-categories', 'pay', { screen: '/finance', probe: { method: 'post', path: '/api/finance/expense-categories', body: {} } }),

    A('vendors', 'View vendors', 'GET', '/api/vendors', 'staff', { screen: '/vendors', probe: { method: 'get', path: '/api/vendors' } }),
    A('vendors', 'Add or edit a vendor', 'POST', '/api/vendors', 'procure', { screen: '/vendors/add', probe: { method: 'post', path: '/api/vendors', body: {} } }),
    A('vendors', 'View project procurement', 'GET', '/api/procurement/:projectId', 'project_read', { screen: '/projects/:id/procurement', probe: { method: 'get', path: '/api/procurement/{pid}' } }),
    A('vendors', 'Record a procurement commitment', 'POST', '/api/procurement/:projectId', 'procure', { screen: '/projects/:id/procurement', probe: { method: 'post', path: '/api/procurement/{pid}', body: {} } }),

    A('vendors', 'Manage the product catalog', 'POST', '/api/products', 'procure', { screen: '/vendors', probe: { method: 'post', path: '/api/products', body: {} } }),
    A('vendors', 'Create quotations', 'POST', '/api/procurement/:projectId/quotations', 'procure', { screen: '/projects/:id/procurement', probe: { method: 'post', path: '/api/procurement/{pid}/quotations', body: {} } }),
    A('vendors', 'Approve or reject a quotation', 'POST', '/api/procurement/:projectId/quotations/:quotationId/approve', 'approve', { screen: '/projects/:id/procurement' }),
    A('vendors', 'Convert a quotation to a purchase order', 'POST', '/api/procurement/:projectId/quotations/:quotationId/convert', 'procure', { screen: '/projects/:id/procurement' }),
    A('vendors', 'Record a vendor payment against a purchase order', 'POST', '/api/procurement/:projectId/purchase-orders/:poId/payments', 'pay', { screen: '/projects/:id/procurement' }),
    A('vendors', 'Award a bid package', 'POST', '/api/procurement/:projectId/bid-packages/:bidId/award', 'approve', { screen: '/projects/:id/procurement' }),

    A('estimates', 'View estimates and BOQ', 'GET', '/api/estimates', 'estimate_read', { screen: '/estimates', probe: { method: 'get', path: '/api/estimates' } }),
    A('estimates', 'Create and edit estimates and BOQ', 'POST', '/api/estimates', 'manager', { screen: '/estimates/create', probe: { method: 'post', path: '/api/estimates', body: {} } }),
    A('estimates', 'Manage the BOQ template library', 'POST', '/api/estimates/templates', 'manager', { screen: '/estimates/library', probe: { method: 'post', path: '/api/estimates/templates', body: {} } }),
    A('estimates', 'Approve an estimate and convert it to a project', 'POST', '/api/estimates/:id/convert', 'approve', { screen: '/estimates/:id/boq' }),
    A('estimates', 'Decide a BOQ revision', 'POST', '/api/estimates/:id/revisions/:revisionId/approve', 'approve', { screen: '/estimates/:id/boq' }),

    A('users', 'List and view users', 'GET', '/api/users', 'admin', { screen: '/users', probe: { method: 'get', path: '/api/users' } }),
    A('users', 'Create, edit, deactivate or delete a user', 'POST', '/api/users', 'admin', { screen: '/users/add', probe: { method: 'post', path: '/api/users', body: {} } }),
    A('users', 'Change a role or reset a password', 'PATCH', '/api/users/:id/role', 'admin', { screen: '/users', probe: { method: 'patch', path: '/api/users/999999999/role', body: {} } }),

    A('company', 'View the company profile', 'GET', '/api/company-settings', 'finance_view', { screen: '/company-settings', probe: { method: 'get', path: '/api/company-settings' } }),
    A('company', 'Change the company profile', 'PUT', '/api/company-settings', 'approve', { screen: '/company-settings', probe: { method: 'put', path: '/api/company-settings', body: {} } }),
    A('company', 'Upload, replace or remove the company logo', 'POST', '/api/company-settings/logo', 'approve', { screen: '/company-settings', noProbe: true }),
    A('company', 'View the office check-in location', 'GET', '/api/company-settings/office-location', 'approve', { screen: '/company-settings', probe: { method: 'get', path: '/api/company-settings/office-location' } }),
    A('company', 'Save the office location and radius', 'PUT', '/api/company-settings/office-location', 'approve', { screen: '/company-settings', probe: { method: 'put', path: '/api/company-settings/office-location', body: {} } }),
    A('company', 'Turn office location restriction on or off', 'PATCH', '/api/company-settings/office-location/status', 'approve', { screen: '/company-settings', probe: { method: 'patch', path: '/api/company-settings/office-location/status', body: {} } }),
    A('company', 'List project sites for check-in', 'GET', '/api/company-settings/project-sites', 'approve', { screen: '/company-settings', probe: { method: 'get', path: '/api/company-settings/project-sites' } }),
    A('company', 'Configure a project site location', 'PUT', '/api/projects/{pid}/site-location', 'approve', { screen: '/company-settings', probe: { method: 'put', path: '/api/projects/{pid}/site-location', body: {} } }),

    A('audit', 'View the audit trail and record history', 'GET', '/api/audit-trail', 'admin', { screen: '/audit-trail', probe: { method: 'get', path: '/api/audit-trail' } }),
    A('audit', 'Export the audit trail for an auditor', 'POST', '/api/audit-trail/export', 'admin', { screen: '/audit-trail', probe: { method: 'post', path: '/api/audit-trail/export', body: {} } }),
    A('workflow', 'View the workflow and role matrix', 'GET', '/api/workflow/matrix', 'super_admin', { probe: { method: 'get', path: '/api/workflow/matrix' } }),

    A('inventory', 'View stock, issue log, transfers and approvals', 'GET', '/api/inventory/stock', 'staff', { screen: '/inventory', note: 'A site engineer sees only warehouses and the site stores of assigned projects, without costs.', probe: { method: 'get', path: '/api/inventory/stock' } }),
    A('inventory', 'Register materials, categories and warehouses', 'POST', '/api/inventory/materials', 'procure', { screen: '/inventory', probe: { method: 'post', path: '/api/inventory/materials', body: {} } }),
    A('inventory', 'Receive goods against a purchase order or directly', 'POST', '/api/inventory/receipts', 'procure', { screen: '/inventory', probe: { method: 'post', path: '/api/inventory/receipts', body: {} } }),
    A('inventory', 'Adjust stock after a count or loss', 'POST', '/api/inventory/adjustments', 'admin', { screen: '/inventory', probe: { method: 'post', path: '/api/inventory/adjustments', body: {} } }),
    A('inventory', 'Approve or reject a material issue or transfer', 'POST', '/api/inventory/approvals/:type/:id/approve', 'admin', { screen: '/inventory', note: 'The requester or an administrator may withdraw an open request.' }),
    A('inventory', 'Reconcile stock against movements', 'GET', '/api/inventory/reconciliation', 'procure', { screen: '/inventory', probe: { method: 'get', path: '/api/inventory/reconciliation' } }),
    A('attendance', 'View My Attendance (today, calendar, history)', 'GET', '/api/attendance/me/today', 'attendance_staff', { screen: '/my-attendance', probe: { method: 'get', path: '/api/attendance/me/today' } }),
    A('attendance', 'Check In (office or assigned site location verified on the server)', 'POST', '/api/attendance/check-in', 'attendance_staff', { screen: '/my-attendance', noProbe: true }),
    A('attendance', 'Check Out', 'POST', '/api/attendance/check-out', 'attendance_staff', { screen: '/my-attendance', noProbe: true }),
    A('attendance', 'Apply for leave', 'POST', '/api/leave-requests', 'attendance_staff', { screen: '/my-attendance', noProbe: true }),
    A('attendance', 'View my leave requests', 'GET', '/api/leave-requests/me', 'attendance_staff', { screen: '/my-attendance', probe: { method: 'get', path: '/api/leave-requests/me' } }),
    A('attendance', 'Cancel my leave request', 'POST', '/api/leave-requests/:id/cancel', 'attendance_staff', { screen: '/my-attendance', noProbe: true }),
    A('attendance', 'Request a site-visit exception', 'POST', '/api/site-visit-requests', 'attendance_staff', { screen: '/my-attendance', noProbe: true }),
    A('attendance', 'View my site-visit requests', 'GET', '/api/site-visit-requests/me', 'attendance_staff', { screen: '/my-attendance', probe: { method: 'get', path: '/api/site-visit-requests/me' } }),
    A('attendance', 'Review leave requests', 'GET', '/api/leave-requests', 'approve', { screen: '/staff-attendance', probe: { method: 'get', path: '/api/leave-requests' } }),
    A('attendance', 'Approve or reject a leave request', 'POST', '/api/leave-requests/:id/review', 'approve', { screen: '/staff-attendance', noProbe: true }),
    A('attendance', 'Review site-visit requests', 'GET', '/api/site-visit-requests', 'approve', { screen: '/staff-attendance', probe: { method: 'get', path: '/api/site-visit-requests' } }),
    A('attendance', 'Approve or reject a site-visit request', 'POST', '/api/site-visit-requests/:id/review', 'approve', { screen: '/staff-attendance', noProbe: true }),
    A('attendance', 'View the monthly staff attendance grid', 'GET', '/api/staff-attendance/overview', 'approve', { screen: '/staff-attendance', probe: { method: 'get', path: '/api/staff-attendance/overview' } }),
    A('attendance', 'Monitor staff check-in and check-out and where they happened (project managers: staff on live projects only)', 'GET', '/api/staff-attendance/monitor', 'manager', { screen: '/', probe: { method: 'get', path: '/api/staff-attendance/monitor' } }),
    A('attendance', 'Correct staff attendance, set weekly offs and holidays', 'POST', '/api/staff-attendance/corrections', 'approve', { screen: '/staff-attendance', probe: { method: 'post', path: '/api/staff-attendance/corrections', body: {} } }),
    A('payroll', 'View payroll prerequisites', 'GET', '/api/payroll/prerequisites', 'admin', { screen: '/finance/payroll', probe: { method: 'get', path: '/api/payroll/prerequisites' } }),
    A('payroll', 'View staff salaries and payroll runs', 'GET', '/api/payroll/runs', 'admin', { screen: '/finance/payroll', probe: { method: 'get', path: '/api/payroll/runs' } }),
    A('payroll', 'Set a staff salary', 'PUT', '/api/payroll/staff/:userId/salary', 'admin', { screen: '/finance/payroll' }),
    A('payroll', 'Create, calculate, review, process or cancel a payroll run', 'POST', '/api/payroll/runs', 'admin', { screen: '/finance/payroll' }),
    A('payroll', 'Pay a salary line', 'POST', '/api/payroll/lines/:id/pay', 'admin', { screen: '/finance/payroll' }),
    A('payroll', 'Record a staff advance', 'POST', '/api/payroll/advances', 'admin', { screen: '/finance/payroll' }),
    A('users', 'Restrict what a role or a person may do', 'PUT', '/api/permissions/restrictions', 'super_admin', { probe: { method: 'put', path: '/api/permissions/restrictions', body: {} } }),
    NI('portals', 'Client portal (own projects and field updates)', 'A client workspace exists in the web app but every server API refuses the client role.', '/projects'),
    NI('portals', 'Vendor portal (bid invitations)', 'A vendor workspace exists in the web app but every server API refuses the vendor role.', '/bid-invitations'),
]);

const actionId = (a, i) => `${a.module}.${String(i + 1).padStart(2, '0')}`;
export const REGISTRY = Object.freeze(ACTIONS.map((a, i) => Object.freeze({ id: actionId(a, i), ...a })));

/** Classification of one action for one role. Unimplemented and unverified actions are never reported as allowed or refused. */
export function classify(action, role) {
    if (action.status === 'not_implemented') return { access: ACCESS.NOT_IMPLEMENTED, scope: null };
    if (action.unverified) return { access: ACCESS.UNVERIFIED, scope: action.unverified };
    const result = RULES[action.rule](role);
    return { access: result.access, scope: result.scope ?? null };
}

export { ROLES, ROLE_LABELS };
