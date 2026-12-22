import { isRefused } from '../config/permissionCatalog.js';
import * as projectModel from '../models/projectModel.js';
import { HttpError } from '../utils/httpError.js';

// Interim project permissions (module-level permission management is a later phase):
//   admin, project_manager  - manage everything
//   site_engineer           - only projects they are assigned to: read, post/edit own progress, upload documents
//   accountant, procurement - read-only on every project
//   client, vendor          - no access (the routes refuse them before any of this runs)
const MANAGERS = ['admin', 'project_manager'];

// Financial permissions (conservative interim defaults until the permission matrix is specified):
//   view money            - admin, project_manager, accountant
//   record payments/receipts - admin, accountant
//   approve change orders / execute contracts / post costs - admin
const FINANCE_VIEWERS = ['admin', 'project_manager', 'accountant'];
const PAYERS = ['admin', 'accountant'];
// `user.refused` holds the administrator's restrictions for this request (see permissionService); roles alone decide otherwise.
const may = (user, key) => !isRefused(user.refused, key);
export const canViewFinance = (user) => FINANCE_VIEWERS.includes(user.role) && may(user, 'finance.view');
export const canPay = (user) => PAYERS.includes(user.role);
export const canProcure = (user) => ['admin', 'project_manager', 'procurement_officer'].includes(user.role);
export const canApprove = (user) => user.role === 'admin';

export const canManage = (user) => MANAGERS.includes(user.role);
export const isAssignedEngineer = (user, project) => user.role === 'site_engineer' && project.site_engineer_id === user.id;
export const canTrack = (user, project) => canManage(user) || isAssignedEngineer(user, project);

/** Engineers are limited to their own projects in lists and statistics. */
export const scopeEngineerId = (user) => (user.role === 'site_engineer' ? user.id : undefined);

/**
 * Loads a live project the caller may see. A project outside an engineer's assignment is reported as 404 so its
 * existence is not revealed. `need` is 'read', 'track' (post progress / documents) or 'manage'.
 */
export async function loadProject(db, user, projectId, need = 'read') {
    const project = await projectModel.getProject(db, projectId);
    if (!project || (user.role === 'site_engineer' && !isAssignedEngineer(user, project))) throw new HttpError(404, 'Project not found');
    if (need === 'manage' && !canManage(user)) throw new HttpError(403, 'Only an admin or project manager can do this');
    if (need === 'track' && !canTrack(user, project)) throw new HttpError(403, 'You do not have permission to change this project');
    if (need === 'finance' && !canViewFinance(user)) throw new HttpError(403, 'You do not have permission to view project finances');
    if (need === 'pay' && !canPay(user)) throw new HttpError(403, 'Only an admin or accountant can record payments');
    if (need === 'procure' && !canProcure(user)) throw new HttpError(403, 'You do not have permission to record procurement commitments');
    if (need === 'approve' && !canApprove(user)) throw new HttpError(403, 'Only an admin can do this');
    return project;
}

export const capabilities = (user, project) => ({
    can_manage: canManage(user) && may(user, 'projects.edit'),
    can_track: canTrack(user, project) && may(user, 'projects.progress'),
    can_view_finance: canViewFinance(user),
    can_pay: canPay(user) && (may(user, 'finance.record_income') || may(user, 'finance.record_expense') || may(user, 'finance.invoice')),
    can_approve: canApprove(user),
});
