import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { ACCOUNT_ROLES, SUPER_ADMIN_ROLE } from '../config/roles.js';
import * as authModel from '../models/authModel.js';
import { isRefused, permissionFor } from '../config/permissionCatalog.js';
import { refusedFor } from '../services/permissionService.js';

// Central authentication. A request is authenticated by a signed session id (HttpOnly cookie, or an Authorization
// Bearer header for API clients). The id is looked up in auth_sessions together with the CURRENT user row, so
// logout, deactivation, role changes and password resets take effect on the very next request.

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
// The Super Admin administers the platform, not the business: the only API areas its session can reach. Anything else,
// including a route added later that merely requires sign-in, is refused.
export const SUPER_ADMIN_PATHS = /^\/api\/(auth|permissions|workflow|super-admin|theme|language)(\/|$)/i;
// Business data is not partitioned by company. A company without access to it gets sign-in, its branding and its own
// users, and nothing else (deny by default).
export const BRANDING_ONLY_PATHS = /^\/api\/(auth|theme|language|users|roles|permissions\/me)(\/|$)/i;

export const cookieOptions = () => ({
    httpOnly: true,
    secure: env.session.cookieSecure,
    sameSite: env.session.cookieSameSite,
    path: '/api',
    maxAge: env.session.ttlMs,
});

const parseCookies = (header = '') => {
    const cookies = {};
    for (const part of header.split(';')) {
        const index = part.indexOf('=');
        if (index < 1) continue;
        const key = part.slice(0, index).trim();
        if (!(key in cookies)) cookies[key] = decodeURIComponent(part.slice(index + 1).trim());
    }
    return cookies;
};

export const signSession = (sessionId, userId) =>
    jwt.sign({}, env.jwtSecret, {
        algorithm: 'HS256',
        expiresIn: Math.floor(env.session.ttlMs / 1000),
        subject: String(userId),
        jwtid: sessionId,
        issuer: env.session.issuer,
        audience: env.session.audience,
    });

/** Per-session anti-CSRF token: derived from the session id, so it needs no storage and can not be guessed. */
export const csrfTokenFor = (sessionId) => crypto.createHmac('sha256', env.jwtSecret).update(`csrf:${sessionId}`).digest('base64url');

const sameText = (a, b) => {
    const left = Buffer.from(String(a ?? ''));
    const right = Buffer.from(String(b ?? ''));
    return left.length === right.length && crypto.timingSafeEqual(left, right);
};

const deny = (res, status, message, code) => res.status(status).json({ message, code });

const readToken = (req) => {
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) return { token: header.slice(7), source: 'bearer' };
    const cookie = parseCookies(req.headers.cookie)[env.session.cookieName];
    return cookie ? { token: cookie, source: 'cookie' } : null;
};

// Resolves the session behind a request. Returns { user, session } or { failure: [status, message, code] }.
async function resolve(req) {
    const found = readToken(req);
    if (!found) return { failure: [401, 'Not authorized, token missing', 'AUTH_REQUIRED'] };

    let claims;
    try {
        claims = jwt.verify(found.token, env.jwtSecret, { algorithms: ['HS256'], issuer: env.session.acceptedIssuers, audience: env.session.acceptedAudiences });
    } catch {
        return { failure: [401, 'Not authorized, invalid or expired token', 'SESSION_INVALID'], clearCookie: found.source === 'cookie' };
    }
    if (typeof claims.jti !== 'string' || !/^[0-9a-f-]{36}$/.test(claims.jti)) return { failure: [401, 'Not authorized, invalid or expired token', 'SESSION_INVALID'] };

    const row = await authModel.findActiveSession(claims.jti);
    if (!row || String(row.id) !== claims.sub || row.revoked_at || new Date(row.expires_at) <= new Date()) {
        return { failure: [401, 'Your session has ended. Please sign in again.', 'SESSION_INVALID'], clearCookie: found.source === 'cookie' };
    }
    // A deleted account loses its sessions when it is deleted; this also refuses any that somehow survive.
    if (row.deleted_at) return { failure: [401, 'Your session has ended. Please sign in again.', 'SESSION_INVALID'], clearCookie: found.source === 'cookie' };
    if (row.status !== 'active') return { failure: [401, 'This account is inactive.', 'ACCOUNT_INACTIVE'] };
    if (!ACCOUNT_ROLES.includes(row.role)) return { failure: [403, 'This account has an unsupported role.', 'ROLE_UNSUPPORTED'] };

    return {
        source: found.source,
        session: { id: row.session_id },
        user: {
            id: row.id, name: row.name, email: row.email, role: row.role, status: row.status, mustChangePassword: row.must_change_password,
            companyId: row.company_id, brandingCompanyId: row.branding_company_id, companyName: row.company_name, businessAccess: row.business_access,
        },
    };
}

const authenticate = async (req, res, next, { required, allowPasswordChange }) => {
    try {
        const result = await resolve(req);
        if (result.failure) {
            if (result.clearCookie) res.clearCookie(env.session.cookieName, { ...cookieOptions(), maxAge: undefined });
            if (!required) return next();
            return deny(res, ...result.failure);
        }
        // Cookies are sent by the browser automatically, so state-changing cookie requests must prove they came from our UI.
        if (result.source === 'cookie' && !SAFE_METHODS.has(req.method) && !sameText(req.headers['x-csrf-token'], csrfTokenFor(result.session.id))) {
            return deny(res, 403, 'Security check failed. Reload the page and try again.', 'CSRF_INVALID');
        }
        if (required && result.user.mustChangePassword && !allowPasswordChange) {
            return deny(res, 403, 'You must change your password before continuing.', 'PASSWORD_CHANGE_REQUIRED');
        }
        if (result.user.role === SUPER_ADMIN_ROLE && !SUPER_ADMIN_PATHS.test(req.originalUrl.split('?')[0])) {
            if (!required) return next();
            return deny(res, 403, 'Access denied for this role', 'ROLE_FORBIDDEN');
        }
        if (result.user.role !== SUPER_ADMIN_ROLE && !result.user.businessAccess && !BRANDING_ONLY_PATHS.test(req.originalUrl.split('?')[0])) {
            if (!required) return next();
            return deny(res, 403, 'Business data is not yet available to your company.', 'COMPANY_DATA_UNAVAILABLE');
        }
        // Administrator-set restrictions are enforced here, once, for every protected route.
        result.user.refused = await refusedFor(result.user);
        if (result.user.refused.size && req.originalUrl) {
            const path = req.originalUrl.split('?')[0].replace(/^\/api/i, '');
            if (isRefused(result.user.refused, permissionFor(req.method, path))) {
                if (!required) return next();
                return deny(res, 403, 'Your administrator has turned off this action for your account.', 'PERMISSION_REFUSED');
            }
        }
        req.user = result.user;
        req.session = result.session;
        req.authSource = result.source;
        return next();
    } catch (error) {
        return next(error);
    }
};

export const protect = (req, res, next) => authenticate(req, res, next, { required: true, allowPasswordChange: false });

/** For the few endpoints a user with a temporary password may still call: profile, logout, change-password. */
export const protectAllowPasswordChange = (req, res, next) => authenticate(req, res, next, { required: true, allowPasswordChange: true });

/** Identifies the caller when a valid session is present; never rejects. */
export const optionalAuth = (req, res, next) => authenticate(req, res, next, { required: false, allowPasswordChange: true });

export const authorizeRoles = (...allowedRoles) => (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
        return res.status(403).json({ message: 'Access denied for this role' });
    }
    next();
};
