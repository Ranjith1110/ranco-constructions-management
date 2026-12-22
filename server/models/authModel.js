import pool from '../config/db.js';
import { recordLegacy } from '../services/auditService.js';
import { notifyFromAudit } from '../services/notificationService.js';

// Sessions and audit events. All SQL is parameterised; nothing here ever receives or returns a password or token.

export async function createSession(db, { id, userId, expiresAt, userAgent }) {
    await db.query('INSERT INTO auth_sessions (id, user_id, expires_at, user_agent) VALUES ($1, $2, $3, $4)', [id, userId, expiresAt, userAgent?.slice(0, 255) ?? null]);
    // Housekeeping: rows that ended more than a week ago are of no further use.
    await db.query(
        `DELETE FROM auth_sessions WHERE user_id = $1
         AND (expires_at < now() - interval '7 days' OR revoked_at < now() - interval '7 days')`,
        [userId]
    );
}

/** The session joined to its CURRENT user row, so role and status changes apply immediately. */
export async function findActiveSession(sessionId) {
    const { rows } = await pool.query(
        `SELECT s.id AS session_id, s.expires_at, s.revoked_at,
                u.id, u.name, u.email, u.role, u.status, u.must_change_password, u.deleted_at,
                u.company_id AS branding_company_id, COALESCE(u.company_id, p.id) AS company_id,
                c.name AS company_name, COALESCE(c.data_access, true) AS business_access
           FROM auth_sessions s JOIN users u ON u.id = s.user_id
           LEFT JOIN companies c ON c.id = u.company_id
           LEFT JOIN companies p ON p.data_access
          WHERE s.id = $1`,
        [sessionId]
    );
    return rows[0] ?? null;
}

export async function revokeSession(db, sessionId, reason) {
    const { rowCount } = await db.query('UPDATE auth_sessions SET revoked_at = clock_timestamp(), revoked_reason = $2 WHERE id = $1 AND revoked_at IS NULL', [sessionId, reason]);
    return rowCount;
}

/** Revokes every live session of a user, optionally keeping one (the session that is making the change). */
export async function revokeUserSessions(db, userId, reason, exceptSessionId = null) {
    const { rowCount } = await db.query(
        `UPDATE auth_sessions SET revoked_at = clock_timestamp(), revoked_reason = $2
          WHERE user_id = $1 AND revoked_at IS NULL AND ($3::uuid IS NULL OR id <> $3::uuid)`,
        [userId, reason, exceptSessionId]
    );
    return rowCount;
}

/** Records an event. Failure to audit must never break the request, so errors are only logged. */
export async function recordAudit(db, { event, actorId = null, targetId = null, detail = {}, ip = null, before, after, changes, labels }) {
    try {
        await (db ?? pool).query('INSERT INTO auth_audit_log (event_type, actor_id, target_id, detail, ip) VALUES ($1, $2, $3, $4, $5)', [event, actorId, targetId, JSON.stringify(detail), ip?.slice(0, 64) ?? null]);
        // The same event also enters the central audit trail, on the same connection (so inside the same transaction).
        const legacy = await recordLegacy(db ?? pool, { event, actorId, targetId, detail, ip, before, after, changes, labels });
        // Notifications are separate from the audit record: the same committed event may also produce messages for recipients.
        await notifyFromAudit(db ?? pool, { event, actorId, targetId, detail, sourceEventId: Number(legacy?.id ?? legacy) || null });
    } catch (error) {
        console.error('[audit] could not record', event, error.code ?? error.message);
    }
}
