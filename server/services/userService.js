import pool from '../config/db.js';
import { ROLES, SUPER_ADMIN_ROLE } from '../config/roles.js';
import * as authModel from '../models/authModel.js';
import * as userModel from '../models/userModel.js';
import { isDateString } from '../middleware/validateMiddleware.js';
import { HttpError } from '../utils/httpError.js';
import { findCompany } from './brandingService.js';
import { generateTemporaryPassword, hashPassword, passwordProblem } from '../utils/passwords.js';
import { withTransaction } from '../utils/transaction.js';

// Admin user management. Every write is one transaction; role/status changes also take a row lock on the active
// administrators so two simultaneous changes can never leave the system without an active admin.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[0-9\s\-().]{7,30}$/;
const STATUSES = ['active', 'inactive'];

const text = (value, label, { max, required = false } = {}) => {
    if (value === undefined || value === null || value === '') {
        if (required) throw new HttpError(400, `${label} is required`);
        return null;
    }
    if (typeof value !== 'string') throw new HttpError(400, `${label} must be text`);
    const trimmed = value.trim();
    if (!trimmed) {
        if (required) throw new HttpError(400, `${label} is required`);
        return null;
    }
    if (trimmed.length > max) throw new HttpError(400, `${label} must be at most ${max} characters`);
    return trimmed;
};

const parseEmail = (value) => {
    const email = text(value, 'Email', { max: 150, required: true }).toLowerCase();
    if (!EMAIL.test(email)) throw new HttpError(400, 'Enter a valid email address');
    return email;
};
const parsePhone = (value) => {
    const phone = text(value, 'Phone', { max: 30 });
    if (phone && (!PHONE.test(phone) || phone.replace(/\D/g, '').length < 7 || phone.replace(/\D/g, '').length > 15)) throw new HttpError(400, 'Phone must have 7 to 15 digits');
    return phone;
};
// Roles the ordinary user API may hand out. Administrator accounts come only from the Super Admin's admin management, and
// Super Admin accounts only from the terminal.
const STAFF_ASSIGNABLE = ROLES.filter((r) => r !== 'admin');
const adminManaged = () => new HttpError(403, 'Administrator accounts are managed by the Super Admin', 'ADMIN_MANAGED');
const parseRole = (value) => {
    if (value === 'admin' || value === SUPER_ADMIN_ROLE) throw adminManaged();
    if (!STAFF_ASSIGNABLE.includes(value)) throw new HttpError(400, `Role must be one of: ${STAFF_ASSIGNABLE.join(', ')}`);
    return value;
};
const parseStatus = (value) => {
    if (!STATUSES.includes(value)) throw new HttpError(400, 'Status must be active or inactive');
    return value;
};
const parseJoining = (value) => {
    if (value === undefined || value === null || value === '') return null;
    if (!isDateString(value)) throw new HttpError(400, 'Joining date must be a valid date (YYYY-MM-DD)');
    return value;
};
const parseBoolean = (value, fallback) => {
    if (value === undefined) return fallback;
    if (typeof value !== 'boolean') throw new HttpError(400, 'Value must be true or false');
    return value;
};

// Only fields listed here are ever read from a request body (mass-assignment protection). role, status and the
// password have their own endpoints, so editing a profile can never change privileges.
const PROFILE_PARSERS = {
    name: (v) => text(v, 'Name', { max: 120, required: true }),
    email: parseEmail,
    phone: parsePhone,
    designation: (v) => text(v, 'Designation', { max: 100 }),
    department: (v) => text(v, 'Department', { max: 100 }),
    employee_id: (v) => text(v, 'Employee ID', { max: 50 }),
    joining_date: parseJoining,
};

const conflict = (error) => {
    if (error.code !== '23505') return error;
    if (/employee_id/.test(error.constraint ?? '')) return new HttpError(409, 'Another user already has this employee ID', 'EMPLOYEE_ID_EXISTS');
    return new HttpError(409, 'A user with this email address already exists', 'EMAIL_EXISTS');
};

const notFound = () => new HttpError(404, 'User not found');
const meta = (ip) => ({ ip });

// `scope` says which accounts the calling API may touch: 'staff' is the administrator's /users API, 'admins' is the Super
// Admin's admin management. Neither can ever reach a Super Admin account.
function assertScope(target, actor, scope, { selfAllowed = false } = {}) {
    if (!target || target.role === SUPER_ADMIN_ROLE || (scope === 'admins' && target.role !== 'admin')) throw notFound();
    // An administrator sees and manages only their own company's accounts.
    if (scope === 'staff' && target.company_id !== actor.companyId) throw notFound();
    if (scope === 'staff' && target.role === 'admin' && !(selfAllowed && target.id === actor.id)) throw adminManaged();
}

export async function list(query) {
    const { rows, total } = await userModel.listUsers(pool, query);
    return { users: rows, pagination: { page: query.page, limit: query.limit, total, pages: Math.max(1, Math.ceil(total / query.limit)) } };
}

export const statistics = (actor) => userModel.statistics(pool, actor.companyId);

// The company a Super Admin assigns. It must exist and be active.
async function assignableCompany(value) {
    if (value === undefined || value === null || value === '') throw new HttpError(400, 'Choose a company');
    const company = await findCompany(pool, value);
    if (company.status !== 'active') throw new HttpError(409, 'This company is inactive');
    return company.id;
}

export async function get(id, actor, scope = 'staff') {
    const user = await userModel.getUser(pool, id);
    if (!user || user.role === SUPER_ADMIN_ROLE || (scope === 'admins' && user.role !== 'admin') || (scope === 'staff' && user.company_id !== actor.companyId)) throw notFound();
    return { user };
}

export async function create(body, actor, context, scope = 'staff') {
    const values = {};
    for (const [field, parse] of Object.entries(PROFILE_PARSERS)) values[field] = parse(body?.[field]);
    // Admin management never reads a role from the request: it always creates an admin who must change the password.
    const role = scope === 'admins' ? 'admin' : parseRole(body?.role);
    const status = body?.status === undefined ? 'active' : parseStatus(body.status);
    const mustChangePassword = scope === 'admins' ? true : parseBoolean(body?.must_change_password, true);
    const problem = passwordProblem(body?.password, { email: values.email, name: values.name });
    if (problem) throw new HttpError(400, problem);

    // Never taken from an ordinary user's request: new staff join the creating administrator's own company.
    const companyId = scope === 'admins' ? await assignableCompany(body?.company_id) : actor.companyId;
    const passwordHash = await hashPassword(body.password);
    try {
        return await withTransaction(async (client) => {
            const user = await userModel.insertUser(client, {
                name: values.name, email: values.email, passwordHash, role, phone: values.phone, status, designation: values.designation,
                department: values.department, employeeId: values.employee_id, joiningDate: values.joining_date, mustChangePassword, createdBy: actor.id, companyId,
            });
            await authModel.recordAudit(client, { event: 'user_created', actorId: actor.id, targetId: user.id, detail: { role, status, company_id: companyId }, ...meta(context.ip) });
            return { user };
        });
    } catch (error) {
        throw conflict(error);
    }
}

export async function update(id, body, actor, context, scope = 'staff') {
    const changes = {};
    for (const [field, parse] of Object.entries(PROFILE_PARSERS)) {
        if (body?.[field] !== undefined) changes[field] = parse(body[field]);
    }
    // Only the Super Admin can move an administrator to another company; the ordinary user API never reads this.
    const company = scope === 'admins' && body?.company_id !== undefined ? await assignableCompany(body.company_id) : null;
    if (!Object.keys(changes).length && !company) throw new HttpError(400, 'Nothing to update');
    const expected = body?.version;
    if (expected !== undefined && !Number.isInteger(expected)) throw new HttpError(400, 'Version must be a whole number');

    try {
        return await withTransaction(async (client) => {
            const current = await userModel.getUser(client, id, { lock: true });
            assertScope(current, actor, scope, { selfAllowed: true });
            if (expected !== undefined && expected !== current.version) {
                throw new HttpError(409, 'This user was changed by someone else. Reload and try again.', 'STALE_USER');
            }
            const diff = {};
            for (const [field, value] of Object.entries(changes)) if ((current[field] ?? null) !== value) diff[field] = [current[field] ?? null, value];
            if (company && company !== current.company_id) diff.company_id = [current.company_id, company];
            if (!Object.keys(diff).length) return { user: current, changed: false };

            const fields = Object.keys(diff);
            const sets = fields.map((field, i) => `${field} = $${i + 1}`);
            await client.query(
                `UPDATE users SET ${sets.join(', ')}, updated_by = $${fields.length + 1}, updated_at = clock_timestamp(), version = version + 1 WHERE id = $${fields.length + 2}`,
                [...fields.map((field) => diff[field][1]), actor.id, id]
            );
            await authModel.recordAudit(client, { event: 'user_updated', actorId: actor.id, targetId: id, detail: { fields }, before: Object.fromEntries(fields.map((f) => [f, diff[f][0]])), after: Object.fromEntries(fields.map((f) => [f, diff[f][1]])), ...meta(context.ip) });
            // A new company means different branding and data access, so the old sessions end.
            if (diff.company_id) await authModel.revokeUserSessions(client, id, 'company_changed');
            return { user: await userModel.getUser(client, id), changed: true };
        });
    } catch (error) {
        throw conflict(error);
    }
}

// Shared guard for anything that could remove an active administrator.
async function protectLastAdmin(client, actor, target, becomesNonAdminOrInactive, action = 'deactivated or demoted') {
    await userModel.lockActiveAdmins(client);
    // The acting admin may have been deactivated or demoted while this request waited for the lock.
    const me = await userModel.getUser(client, actor.id);
    if (!me || me.status !== 'active' || me.role !== 'admin') throw new HttpError(403, 'Access denied for this role');
    if (becomesNonAdminOrInactive && target.role === 'admin' && target.status === 'active' && (await userModel.countActiveAdmins(client, target.company_id)) <= 1) {
        throw new HttpError(409, `The last active administrator can not be ${action}`, 'LAST_ADMIN');
    }
}

export async function changeStatus(id, body, actor, context, scope = 'staff') {
    const status = parseStatus(body?.status);
    if (id === actor.id) throw new HttpError(409, 'You can not change your own account status', 'SELF_CHANGE');
    return withTransaction(async (client) => {
        await userModel.lockActiveAdmins(client);
        const target = await userModel.getUser(client, id, { lock: true });
        assertScope(target, actor, scope);
        if (scope === 'staff') await protectLastAdmin(client, actor, target, status === 'inactive');
        if (target.status === status) return { user: target, changed: false };

        await client.query('UPDATE users SET status = $1, updated_by = $2, updated_at = clock_timestamp(), version = version + 1 WHERE id = $3', [status, actor.id, id]);
        // A deactivated account loses every session at once; reactivation needs a fresh sign-in.
        const ended = await authModel.revokeUserSessions(client, id, status === 'inactive' ? 'account_deactivated' : 'account_reactivated');
        await authModel.recordAudit(client, { event: status === 'inactive' ? 'user_deactivated' : 'user_activated', actorId: actor.id, targetId: id, detail: { previous: target.status, next: status, sessions_ended: ended }, ...meta(context.ip) });
        return { user: await userModel.getUser(client, id), changed: true };
    });
}

export async function changeRole(id, body, actor, context) {
    const role = parseRole(body?.role);
    if (id === actor.id) throw new HttpError(409, 'You can not change your own role', 'SELF_CHANGE');
    return withTransaction(async (client) => {
        await userModel.lockActiveAdmins(client);
        const target = await userModel.getUser(client, id, { lock: true });
        assertScope(target, actor, 'staff');
        await protectLastAdmin(client, actor, target, role !== 'admin');
        if (target.role === role) return { user: target, changed: false };

        await client.query('UPDATE users SET role = $1, updated_by = $2, updated_at = clock_timestamp(), version = version + 1 WHERE id = $3', [role, actor.id, id]);
        // Old sessions would still be mid-way through the previous dashboard, so they all end; the user signs in again.
        const ended = await authModel.revokeUserSessions(client, id, 'role_changed');
        await authModel.recordAudit(client, { event: 'role_changed', actorId: actor.id, targetId: id, detail: { previous: target.role, next: role, sessions_ended: ended }, ...meta(context.ip) });
        return { user: await userModel.getUser(client, id), changed: true };
    });
}

export async function resetPassword(id, body, actor, context, scope = 'staff') {
    if (id === actor.id) throw new HttpError(409, 'Use Change Password for your own account', 'SELF_CHANGE');
    return withTransaction(async (client) => {
        const target = await userModel.getUser(client, id, { lock: true });
        assertScope(target, actor, scope);
        const supplied = body?.password;
        // Admin management never sends a password back, so the Super Admin has to choose it.
        if (scope === 'admins' && !supplied) throw new HttpError(400, 'Enter a temporary password');
        const password = supplied === undefined || supplied === null || supplied === '' ? generateTemporaryPassword() : supplied;
        const problem = passwordProblem(password, { email: target.email, name: target.name });
        if (problem) throw new HttpError(400, problem);

        await client.query(
            `UPDATE users SET password_hash = $1, must_change_password = TRUE, password_changed_at = clock_timestamp(),
                    updated_by = $2, updated_at = clock_timestamp(), version = version + 1 WHERE id = $3`,
            [await hashPassword(password), actor.id, id]
        );
        const ended = await authModel.revokeUserSessions(client, id, 'password_reset');
        await authModel.recordAudit(client, { event: 'password_reset', actorId: actor.id, targetId: id, detail: { sessions_ended: ended }, ...meta(context.ip) });
        // The temporary password is shown to the administrator once, in this response only. It is never stored in clear text or logged.
        return { user: await userModel.getUser(client, id), ...(scope === 'staff' ? { temporary_password: password } : {}) };
    });
}

// Soft delete. The row is kept so every lead owner, creator, timeline entry and audit record still points at a real,
// named person; the account just stops existing for sign-in, listings, counts and new assignments. Nothing cascades.
export async function remove(id, actor, context) {
    if (id === actor.id) throw new HttpError(409, 'You can not delete your own account', 'SELF_CHANGE');
    return withTransaction(async (client) => {
        await userModel.lockActiveAdmins(client);
        const target = await userModel.getUser(client, id, { lock: true });
        assertScope(target, actor, 'staff'); // a repeated delete of the same user gets "not found" here
        await protectLastAdmin(client, actor, target, true, 'deleted');

        await client.query(
            `UPDATE users SET deleted_at = clock_timestamp(), deleted_by = $1, status = 'inactive',
                    updated_by = $1, updated_at = clock_timestamp(), version = version + 1 WHERE id = $2`,
            [actor.id, id]
        );
        const ended = await authModel.revokeUserSessions(client, id, 'account_deleted');
        await authModel.recordAudit(client, { event: 'user_deleted', actorId: actor.id, targetId: id, detail: { role: target.role, sessions_ended: ended }, ...meta(context.ip) });
        return { message: 'User deleted successfully.', id };
    });
}
