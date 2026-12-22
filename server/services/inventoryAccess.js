import { canApprove, canProcure } from './projectAccess.js';
import { HttpError } from '../utils/httpError.js';

// Inventory authorization is built ONLY from the existing project/finance helpers. No role definition changes and no new permission
// matrix: where a decision has not been approved by the owner it is kept at the most restrictive existing helper (admin).
//
//   view stock, issues, transfers   every internal role; a site engineer sees warehouses plus the site stores of projects assigned to them
//   see unit costs and values       every internal role except site_engineer
//   master data, goods receipts     canProcure (admin, project manager, procurement officer)
//   post an issue immediately       admin only (everyone else creates a request that an admin approves)
//   approve / reject                admin only (admin can withdraw their own; the requester can withdraw theirs)
//   adjust stock                    admin only
//   dispatch / receive / return     canProcure, or the assigned site engineer for the site store they are working with
export const isEngineer = (user) => user.role === 'site_engineer';
export const canSeeCost = (user) => !isEngineer(user);
export const canManageMasters = (user) => canProcure(user);
export const canReceiveGoods = (user) => canProcure(user);
export const canAdjust = (user) => canApprove(user);
export const canDecide = (user) => canApprove(user);

export function requireProcure(user, what = 'do this') {
    if (!canProcure(user)) throw new HttpError(403, `Only an admin, project manager or procurement officer can ${what}`);
}
export function requireAdminFor(user, what) {
    if (!canApprove(user)) throw new HttpError(403, `Only an admin can ${what}`);
}

/** Ids of live projects assigned to a site engineer (empty for every other role: they are not limited). */
export async function assignedProjectIds(db, user) {
    if (!isEngineer(user)) return null;
    const { rows } = await db.query('SELECT id FROM projects WHERE site_engineer_id = $1 AND deleted_at IS NULL', [user.id]);
    return rows.map((r) => r.id);
}

/** SQL condition limiting an `inventory_locations` alias for engineers; pushes its parameter onto `params`. */
export function locationScope(user, alias, params) {
    if (!isEngineer(user)) return 'TRUE';
    params.push(user.id);
    return `(${alias}.kind = 'warehouse' OR ${alias}.project_id IN (SELECT id FROM projects WHERE site_engineer_id = $${params.length} AND deleted_at IS NULL))`;
}

/** SQL condition limiting a project-id expression for engineers. */
export function projectScope(user, expr, params) {
    if (!isEngineer(user)) return 'TRUE';
    params.push(user.id);
    return `${expr} IN (SELECT id FROM projects WHERE site_engineer_id = $${params.length} AND deleted_at IS NULL)`;
}

/** Removes money fields for roles that may not see costs. */
export function stripCost(user, row, fields) {
    if (canSeeCost(user)) return row;
    const copy = { ...row };
    for (const f of fields) delete copy[f];
    return copy;
}
