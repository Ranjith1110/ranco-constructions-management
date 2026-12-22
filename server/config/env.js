import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

// Tests load .env.test (never .env) so they can not touch the development database.
const envFile = process.env.NODE_ENV === 'test' ? '.env.test' : '.env';
dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', envFile), quiet: true });

const source = process.env;
const problems = [];
const warnings = [];

const text = (key, fallback = '') => (source[key] === undefined || source[key].trim() === '' ? fallback : source[key].trim());

const integer = (key, fallback, min = 0, max = Number.MAX_SAFE_INTEGER) => {
    const raw = text(key);
    if (raw === '') return fallback;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < min || value > max) {
        problems.push(`${key} must be an integer between ${min} and ${max}`);
        return fallback;
    }
    return value;
};

const boolean = (key, fallback) => {
    const raw = text(key).toLowerCase();
    if (raw === '') return fallback;
    if (['true', '1'].includes(raw)) return true;
    if (['false', '0'].includes(raw)) return false;
    problems.push(`${key} must be true or false`);
    return fallback;
};

const nodeEnv = text('NODE_ENV', 'development');
const isProduction = nodeEnv === 'production';
const isTest = nodeEnv === 'test';

let frontendOrigin = 'http://localhost:5173';
if (text('FRONTEND_URL')) {
    try {
        // Normalised to a bare origin so a trailing slash can not silently break the CORS match.
        frontendOrigin = new URL(text('FRONTEND_URL')).origin;
    } catch {
        problems.push('FRONTEND_URL must be a valid URL such as http://localhost:5173');
    }
}

// HS256 needs at least 256 bits of key material. A shorter secret is refused in every environment so that no session
// is ever signed with a weak key. Generate one with `npm run gen:secret`.
const jwtSecret = text('JWT_SECRET');
if (!jwtSecret) problems.push('JWT_SECRET is required');
else if (jwtSecret.length < 32) problems.push('JWT_SECRET must be at least 32 characters (run "npm run gen:secret" for a strong value)');

// Session lifetime, written like 30m, 12h or 1d. The signed token and the server-side session row share it.
const parseDuration = (raw) => {
    const match = /^(\d+)\s*([smhd])$/i.exec(raw);
    if (!match) return null;
    const unit = { s: 1000, m: 60000, h: 3600000, d: 86400000 }[match[2].toLowerCase()];
    return Number(match[1]) * unit;
};
const jwtExpiresIn = text('JWT_EXPIRES_IN', '1d');
const sessionTtlMs = parseDuration(jwtExpiresIn);
if (!sessionTtlMs || sessionTtlMs < 60000 || sessionTtlMs > 30 * 86400000) problems.push('JWT_EXPIRES_IN must look like 30m, 12h or 1d and be between 1 minute and 30 days');

const sameSite = text('SESSION_COOKIE_SAMESITE', 'lax').toLowerCase();
if (!['lax', 'strict', 'none'].includes(sameSite)) problems.push('SESSION_COOKIE_SAMESITE must be lax, strict or none');
if (sameSite === 'none' && !isProduction) problems.push('SESSION_COOKIE_SAMESITE=none needs HTTPS and is only allowed in production');

const dbName = text('DB_NAME');
if (isTest && !dbName.endsWith('_test')) problems.push('DB_NAME must end with "_test" when NODE_ENV=test');
if (isProduction) {
    for (const key of ['DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME']) if (!text(key)) problems.push(`${key} is required in production`);
}

// Business timezone used for "due today", "overdue" and "new this month" calendar boundaries.
let businessTimeZone = text('BUSINESS_TIME_ZONE', 'Asia/Kolkata');
try {
    new Intl.DateTimeFormat('en-US', { timeZone: businessTimeZone });
    if (!/^[A-Za-z0-9_+\-/]+$/.test(businessTimeZone)) throw new Error('invalid characters');
} catch {
    problems.push('BUSINESS_TIME_ZONE must be a valid IANA time zone such as Asia/Kolkata');
    businessTimeZone = 'Asia/Kolkata';
}

// The temporary DEV_LEAD_ACCESS bypass no longer exists. Setting it has no effect; the warning tells you to remove it.
if (text('DEV_LEAD_ACCESS') || text('DEV_ACCESS_EMAIL')) {
    warnings.push('DEV_LEAD_ACCESS / DEV_ACCESS_EMAIL are obsolete and ignored: every request now needs a real sign-in. Remove them from .env.');
}

const trustProxyRaw = text('TRUST_PROXY', 'false');
let trustProxy = trustProxyRaw;
if (trustProxyRaw.toLowerCase() === 'false') trustProxy = false;
else if (trustProxyRaw.toLowerCase() === 'true') trustProxy = true;
else if (/^\d+$/.test(trustProxyRaw)) trustProxy = Number(trustProxyRaw);

// Project Management: where uploaded files live (keep it outside any publicly served folder and back it up together
// with the database) and the size limits. A relative UPLOAD_DIR is resolved against the server folder.
const serverRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const uploadDir = path.resolve(serverRoot, text('UPLOAD_DIR', 'assets/uploads'));

// Email notifications. SMTP credentials stay server-side; EMAIL_USER is the sender account, EMAIL_TO the internal recipient.
const emailEnabled = boolean('EMAIL_ENABLED', false);
const emailUser = text('EMAIL_USER');
const emailPass = source.EMAIL_PASS ? source.EMAIL_PASS.replace(/\s+/g, '') : '';
const emailTo = text('EMAIL_TO', emailUser);
let publicFrontendUrl = frontendOrigin;
if (text('PUBLIC_FRONTEND_URL')) {
    try {
        publicFrontendUrl = new URL(text('PUBLIC_FRONTEND_URL')).origin;
    } catch {
        problems.push('PUBLIC_FRONTEND_URL must be a valid URL such as http://localhost:5173');
    }
}
if (emailEnabled && (!emailUser || !emailPass || !emailTo)) {
    warnings.push('EMAIL_ENABLED is true but EMAIL_USER, EMAIL_PASS or EMAIL_TO is missing: enquiry notifications will be recorded as skipped.');
}

export const env = Object.freeze({
    nodeEnv,
    isProduction,
    isTest,
    port: integer('PORT', 5000, 0, 65535),
    host: text('HOST') || undefined,
    frontendOrigin,
    jwtSecret,
    jwtExpiresIn,
    session: Object.freeze({
        ttlMs: sessionTtlMs,
        cookieName: 'cms_session',
        cookieSecure: isProduction,
        cookieSameSite: sameSite,
        issuer: 'ranco-cms',
        audience: 'ranco-cms-web',
        // Sessions signed before the Ranco rebrand carry the legacy claims. Accept them until they expire (max 30 days), then drop.
        acceptedIssuers: ['ranco-cms', 'vasantha-cms'],
        acceptedAudiences: ['ranco-cms-web', 'vasantha-cms-web'],
    }),
    trustProxy,
    businessTimeZone,
    uploads: Object.freeze({
        dir: uploadDir,
        maxPhotoBytes: integer('UPLOAD_MAX_PHOTO_BYTES', 5 * 1024 * 1024, 1024, 100 * 1024 * 1024),
        maxDocumentBytes: integer('UPLOAD_MAX_DOCUMENT_BYTES', 20 * 1024 * 1024, 1024, 200 * 1024 * 1024),
        maxPhotosPerUpdate: integer('UPLOAD_MAX_PHOTOS_PER_UPDATE', 6, 1, 20),
    }),
        publicFrontendUrl,
    email: Object.freeze({
        enabled: emailEnabled && Boolean(emailUser && emailPass && emailTo),
        host: text('EMAIL_HOST', 'smtp.gmail.com'),
        port: integer('EMAIL_PORT', 465, 1, 65535),
        secure: boolean('EMAIL_SECURE', true),
        user: emailUser,
        pass: emailPass,
        fromName: text('EMAIL_FROM_NAME', 'Ranco Construction Management').replace(/[\r\n]+/g, ' '),
        to: emailTo,
        connectionTimeoutMs: integer('EMAIL_CONNECTION_TIMEOUT_MS', 10000, 1000, 120000),
        sendTimeoutMs: integer('EMAIL_SEND_TIMEOUT_MS', 20000, 1000, 120000),
        maxAttempts: integer('EMAIL_MAX_ATTEMPTS', 3, 1, 10),
        retryDelayMs: integer('EMAIL_RETRY_DELAY_MS', 5000, 0, 600000),
    }),
    enquiryRateLimit: Object.freeze({
        windowMs: integer('ENQUIRY_RATE_LIMIT_WINDOW_MS', 60 * 60 * 1000, 1000),
        max: integer('ENQUIRY_RATE_LIMIT_MAX', 5, 1),
    }),
    shutdownTimeoutMs: integer('SHUTDOWN_TIMEOUT_MS', 10000, 100),
    authRateLimit: Object.freeze({
        windowMs: integer('AUTH_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000, 1000),
        max: integer('AUTH_RATE_LIMIT_MAX', 20, 1),
    }),
    db: Object.freeze({
        host: text('DB_HOST') || undefined,
        port: integer('DB_PORT', 5432, 1, 65535),
        name: dbName || undefined,
        user: text('DB_USER') || undefined,
        password: source.DB_PASSWORD || undefined,
        ssl: boolean('DB_SSL', false),
        sslCaFile: text('DB_SSL_CA_FILE') || undefined,
        poolMax: integer('DB_POOL_MAX', 10, 1, 500),
        idleTimeoutMs: integer('DB_IDLE_TIMEOUT_MS', 30000, 0),
        connectionTimeoutMs: integer('DB_CONNECTION_TIMEOUT_MS', 5000, 1),
        queryTimeoutMs: integer('DB_QUERY_TIMEOUT_MS', 30000, 1),
    }),
});

if (problems.length > 0) {
    throw new Error(`Invalid environment configuration:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
}
for (const warning of warnings) console.warn(`[config] ${warning}`);
