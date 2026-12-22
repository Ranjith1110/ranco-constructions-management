import { HttpError } from '../utils/httpError.js';
import { canApprove, canManage } from './projectAccess.js';

// Estimates and BOQ permissions. No role policy has been approved for this module, so the interim rules reuse existing helpers and stay restrictive:
//   read estimates (without cost rates or margins)  admin, project manager, accountant, procurement officer
//   see internal cost rates, cost budget, margins   admin, project manager only
//   create / edit / submit / send / cancel / archive / BOQ editing / templates / categories / payment schedule / propose revisions   admin, project manager
//   approve, request revision, reject, convert to project, decide revisions   admin only (canApprove)
const READERS = ['admin', 'project_manager', 'accountant', 'procurement_officer'];
export const canReadEstimates = (user) => READERS.includes(user.role);
export const canSeeCost = (user) => canManage(user);
export const canEditEstimates = (user) => canManage(user);
export { canApprove };

export function require(user, check, message) {
    if (!check(user)) throw new HttpError(403, message);
}
