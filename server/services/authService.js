import crypto from 'node:crypto';
import pool from '../config/db.js';
import { env } from '../config/env.js';
import { ACCOUNT_ROLES } from '../config/roles.js';
import { csrfTokenFor, signSession } from '../middleware/authMiddleware.js';
import * as authModel from '../models/authModel.js';
import * as userModel from '../models/userModel.js';
import { HttpError } from '../utils/httpError.js';
import { hashPassword, passwordProblem, verifyPassword } from '../utils/passwords.js';
import { withTransaction } from '../utils/transaction.js';

// Safe profile: the only user shape ever sent to the browser after sign-in. No hash, no secrets.
export const profileOf = (user) => ({
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone ?? null,
    role: user.role,
    status: user.status,
    must_change_password: Boolean(user.must_change_password ?? user.mustChangePassword),
    company_name: user.companyName ?? null,
    business_access: user.businessAccess ?? true,
});

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function login(body, context) {
    const { email, password } = body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
        throw new HttpError(400, 'Email and password are required');
    }
    if (email.length > 150 || password.length > 1024 || !EMAIL.test(email.trim())) throw new HttpError(400, 'Enter a valid email address and password');

    const normalized = email.trim().toLowerCase();
    const user = await userModel.findForLogin(pool, normalized);
    const passwordOk = await verifyPassword(password, user?.password_hash);

    if (!user || !passwordOk) {
        await authModel.recordAudit(pool, { event: 'login_failed', targetId: user?.id ?? null, detail: { email: normalized.slice(0, 150), reason: user ? 'bad_password' : 'unknown_user' }, ip: context.ip });
        throw new HttpError(401, 'Invalid email address or password.', 'INVALID_CREDENTIALS');
    }
    if (user.status !== 'active') {
        await authModel.recordAudit(pool, { event: 'login_failed', targetId: user.id, detail: { reason: 'inactive' }, ip: context.ip });
        throw new HttpError(403, 'This account is inactive. Please contact your administrator.', 'ACCOUNT_INACTIVE');
    }
    if (!ACCOUNT_ROLES.includes(user.role)) {
        await authModel.recordAudit(pool, { event: 'login_failed', targetId: user.id, detail: { reason: 'unsupported_role' }, ip: context.ip });
        throw new HttpError(403, 'This account has an unsupported role. Please contact your administrator.', 'ROLE_UNSUPPORTED');
    }

    const sessionId = crypto.randomUUID();
    await withTransaction(async (client) => {
        await authModel.createSession(client, { id: sessionId, userId: user.id, expiresAt: new Date(Date.now() + env.session.ttlMs), userAgent: context.userAgent });
        await userModel.markLogin(client, user.id);
    });
    await authModel.recordAudit(pool, { event: 'login_success', actorId: user.id, targetId: user.id, ip: context.ip });

    const company = (await pool.query('SELECT c.name, c.data_access FROM users u JOIN companies c ON c.id = u.company_id WHERE u.id = $1', [user.id])).rows[0];
    return { user: profileOf({ ...user, companyName: company?.name, businessAccess: company?.data_access }), token: signSession(sessionId, user.id), csrfToken: csrfTokenFor(sessionId) };
}

export async function logout(user, session, context) {
    if (!session) return;
    await authModel.revokeSession(pool, session.id, 'logout');
    await authModel.recordAudit(pool, { event: 'logout', actorId: user.id, targetId: user.id, ip: context.ip });
}

/** Fresh profile for /auth/me (reads the row again, so edits made by an admin show immediately). */
export async function currentProfile(user, session) {
    const row = await userModel.getUser(pool, user.id);
    return { user: { ...profileOf({ ...row, companyName: user.companyName, businessAccess: user.businessAccess }), designation: row.designation, department: row.department, employee_id: row.employee_id, last_login_at: row.last_login_at }, csrfToken: csrfTokenFor(session.id) };
}

export async function changePassword(user, session, body, context) {
    const { current_password: current, new_password: next } = body ?? {};
    if (typeof current !== 'string' || typeof next !== 'string' || !current || !next) throw new HttpError(400, 'Current password and new password are required');

    const row = await userModel.findPasswordHash(pool, user.id);
    if (!row || !(await verifyPassword(current, row.password_hash))) throw new HttpError(400, 'Your current password is not correct', 'CURRENT_PASSWORD_INVALID');
    if (current === next) throw new HttpError(400, 'Choose a password different from the current one');
    const problem = passwordProblem(next, { email: row.email, name: row.name });
    if (problem) throw new HttpError(400, problem);

    const hash = await hashPassword(next);
    await withTransaction(async (client) => {
        await client.query(
            `UPDATE users SET password_hash = $1, must_change_password = FALSE, password_changed_at = clock_timestamp(),
                    updated_at = clock_timestamp(), version = version + 1 WHERE id = $2`,
            [hash, user.id]
        );
        // Every other device is signed out; this one stays signed in.
        await authModel.revokeUserSessions(client, user.id, 'password_changed', session.id);
    });
    await authModel.recordAudit(pool, { event: 'password_changed', actorId: user.id, targetId: user.id, ip: context.ip });
}
