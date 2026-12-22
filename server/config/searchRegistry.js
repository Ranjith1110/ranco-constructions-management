import { canViewFinance } from '../services/projectAccess.js';
import { canReadEstimates } from '../services/estimateAccess.js';
import { INTERNAL_ROLES } from './roles.js';

// What universal search can find. Each entry says who may see it (`roles`: the workspaces that have a screen to open it in,
// narrowed to what the module's API allows), which permission it needs, how rows are limited to what the person may see, and
// where a result opens. Money, tax numbers, coordinates, passwords and tokens are never searched or returned.
//
//   from    FROM clause; `id` the row id; `title`, `subtitle`, `status` SQL text expressions
//   fields  columns matched against the query (the first is the title)
//   where   fixed condition; `scope(user, p)` adds the record-level limit (p(value) binds a parameter)
//   path    route under the workspace base; {id} and {ref} come from the row, {q} is the title
const ALL = INTERNAL_ROLES;
const engineerProject = (user, expr, p) => (user.role === 'site_engineer'
  ? `${expr} IN (SELECT id FROM projects WHERE site_engineer_id = ${p(user.id)} AND deleted_at IS NULL)` : 'TRUE');
const VENDOR_SCREENS = ['admin', 'project_manager', 'site_engineer', 'procurement_officer'];
const CLIENT_SCREENS = ['admin', 'project_manager', 'site_engineer', 'accountant'];
const liveProject = (alias) => `${alias}.deleted_at IS NULL`;

export const SEARCH_ENTITIES = Object.freeze([
  { type: 'project', label: 'Projects', permission: 'projects.view', roles: ALL, path: '/projects/{id}',
    from: 'projects t', id: 't.id', title: 't.name', subtitle: "concat_ws(' · ', t.client_name, t.location)", status: 't.status',
    fields: ['t.name', 't.client_name', 't.location', "('#' || t.id)"], where: liveProject('t'), scope: (u, p) => engineerProject(u, 't.id', p) },
  { type: 'lead', label: 'Leads', permission: 'leads.view', roles: ALL, path: '/leads/{id}',
    from: 'leads t', id: 't.id', title: 't.name', subtitle: "concat_ws(' · ', t.company, t.location, t.phone)", status: 't.stage',
    fields: ['t.name', 't.company', 't.phone', 't.email', 't.location'], where: 't.deleted_at IS NULL' },
  { type: 'client', label: 'Clients', permission: 'clients.view', roles: CLIENT_SCREENS, path: '/clients/{id}',
    from: 'clients t', id: 't.id', title: 't.name', subtitle: "concat_ws(' · ', t.company, t.city, t.phone)", status: 't.status',
    fields: ['t.name', 't.company', 't.phone', 't.email'], where: 't.deleted_at IS NULL' },
  { type: 'estimate', label: 'Estimates', permission: 'estimates.view', roles: ALL, allow: canReadEstimates, path: '/estimates/{id}/boq',
    from: 'estimates t LEFT JOIN clients c ON c.id = t.client_id', id: 't.id', title: 't.project_name', subtitle: "concat_ws(' · ', t.estimate_no, c.name)", status: 't.status',
    fields: ['t.project_name', 't.estimate_no', 'c.name'], where: 't.archived_at IS NULL' },
  { type: 'vendor', label: 'Vendors', permission: 'vendors.view', roles: VENDOR_SCREENS, path: '/vendors?q={q}',
    from: 'vendors t', id: 't.id', title: 't.name', subtitle: "concat_ws(' · ', t.trade, t.contact_person, t.phone)", status: 't.status',
    fields: ['t.name', 't.trade', 't.contact_person', 't.phone', 't.email'], where: 'TRUE' },
  { type: 'quotation', label: 'Quotations', permission: 'procurement.view', roles: ALL, path: '/projects/{ref}/procurement',
    from: 'quotations t JOIN vendors v ON v.id = t.vendor_id JOIN projects pr ON pr.id = t.project_id', id: 't.id', ref: 't.project_id', title: 't.quote_no', subtitle: "concat_ws(' · ', v.name, pr.name)", status: 't.status',
    fields: ['t.quote_no', 't.reference_no', 'v.name', 'pr.name'], where: liveProject('pr'), scope: (u, p) => engineerProject(u, 't.project_id', p) },
  { type: 'purchase_order', label: 'Purchase orders', permission: 'procurement.view', roles: ALL, path: '/projects/{ref}/procurement',
    from: 'purchase_orders t JOIN vendors v ON v.id = t.vendor_id JOIN projects pr ON pr.id = t.project_id', id: 't.id', ref: 't.project_id', title: "COALESCE(t.po_no, 'Draft PO #' || t.id)", subtitle: "concat_ws(' · ', v.name, pr.name)", status: 't.status',
    fields: ['t.po_no', 'v.name', 'pr.name'], where: liveProject('pr'), scope: (u, p) => engineerProject(u, 't.project_id', p) },
  { type: 'material', label: 'Inventory', permission: 'inventory.view', roles: ALL, path: '/inventory?q={q}',
    from: 'materials t', id: 't.id', title: 't.name', subtitle: "concat_ws(' · ', t.code, t.unit)", status: 't.status',
    fields: ['t.name', 't.code'], where: 'TRUE' },
  { type: 'asset', label: 'Assets', permission: 'assets.view', roles: ALL, path: '/assets?q={q}',
    from: 'assets t', id: 't.id', title: 't.name', subtitle: "concat_ws(' · ', t.asset_code, t.category, t.registration_no)", status: 't.status',
    fields: ['t.name', 't.asset_code', 't.registration_no', 't.category'], where: 'TRUE' },
  { type: 'invoice', label: 'Invoices', permission: 'finance.view', roles: ALL, allow: canViewFinance, path: '/projects/{ref}/finance',
    from: 'invoices t JOIN projects pr ON pr.id = t.project_id', id: 't.id', ref: 't.project_id', title: "COALESCE(t.invoice_no, 'Draft invoice #' || t.id)", subtitle: 'pr.name', status: 't.status',
    fields: ['t.invoice_no', 'pr.name'], where: liveProject('pr') },
  { type: 'receipt', label: 'Receipts', permission: 'finance.view', roles: ALL, allow: canViewFinance, path: '/projects/{ref}/finance',
    from: 'client_receipts t JOIN projects pr ON pr.id = t.project_id', id: 't.id', ref: 't.project_id', title: 't.receipt_no', subtitle: 'pr.name', status: 'NULL::text',
    fields: ['t.receipt_no', 't.reference'], where: liveProject('pr') },
  { type: 'worker', label: 'Field operations', permission: 'labour.view', roles: ALL, path: '/field-operations?q={q}',
    from: 'labour_workers t LEFT JOIN labour_categories c ON c.id = t.category_id', id: 't.id', title: 't.name', subtitle: "concat_ws(' · ', c.name, t.phone)", status: 't.status',
    fields: ['t.name', 't.phone'], where: 'TRUE',
    scope: (u, p) => (u.role === 'site_engineer' ? `t.id IN (SELECT a.worker_id FROM project_labour_assignments a JOIN projects pr ON pr.id = a.project_id WHERE pr.site_engineer_id = ${p(u.id)} AND pr.deleted_at IS NULL)` : 'TRUE') },
  { type: 'project_document', label: 'Project documents', permission: 'projects.view', roles: ALL, path: '/projects/{ref}',
    from: 'project_documents t JOIN projects pr ON pr.id = t.project_id', id: 't.id', ref: 't.project_id', title: 't.original_filename', subtitle: 'pr.name', status: 't.category',
    fields: ['t.original_filename'], where: 't.deleted_at IS NULL AND pr.deleted_at IS NULL', scope: (u, p) => engineerProject(u, 't.project_id', p) },
  { type: 'client_document', label: 'Client documents', permission: 'clients.view', roles: CLIENT_SCREENS, path: '/clients/{ref}',
    from: 'client_documents t JOIN clients c ON c.id = t.client_id', id: 't.id', ref: 't.client_id', title: 't.original_filename', subtitle: 'c.name', status: 't.category',
    fields: ['t.original_filename'], where: 't.deleted_at IS NULL AND c.deleted_at IS NULL' },
  { type: 'user', label: 'Users', permission: null, roles: ['admin'], path: '/users/{id}/edit',
    from: 'users t', id: 't.id', title: 't.name', subtitle: "concat_ws(' · ', t.email, t.employee_id)", status: 't.status',
    fields: ['t.name', 't.email', 't.employee_id', 't.phone'], where: 't.deleted_at IS NULL' },
]);
