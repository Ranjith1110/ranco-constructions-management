import pool from '../config/db.js';
import { PERMISSIONS, PERMISSION_KEYS, MODULE_NAMES, isRefused } from '../config/permissionCatalog.js';
import { INTERNAL_ROLES, ROLE_LABELS } from '../config/roles.js';
import * as authModel from '../models/authModel.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';

const RESTRICTABLE = INTERNAL_ROLES.filter((r) => r !== 'admin');

/** Everything restricted for this person, from their role and their own account. Read on each request, so a change applies at once. */
export async function refusedFor(user, db = pool) {
    if (!user || user.role === 'admin') return new Set();
    const { rows } = await db.query('SELECT permission_key FROM permission_restrictions WHERE role = $1 OR user_id = $2', [user.role, user.id]);
    return new Set(rows.map((r) => r.permission_key));
}

/** The signed-in person's effective permissions. */
export function effective(user) {
    const refused = user.refused ?? new Set();
    const mine = PERMISSIONS.filter((p) => p.roles.includes(user.role));
    return { role: user.role, allowed: mine.filter((p) => !isRefused(refused, p.key)).map((p) => p.key), refused: mine.filter((p) => isRefused(refused, p.key)).map((p) => p.key) };
}

const requireAdmin = (user) => { if (user.role !== 'admin') throw new HttpError(403, 'Only an administrator can manage role access'); };

async function subject(db, { role, user_id: userId }) {
    if (userId !== undefined && userId !== null && userId !== '') {
        const id = Number(userId);
        if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Choose a valid user');
        const target = (await db.query('SELECT id, name, role FROM users WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
        if (!target) throw new HttpError(404, 'User not found');
        if (target.role === 'admin') throw new HttpError(409, 'An administrator cannot be restricted');
        if (!RESTRICTABLE.includes(target.role)) throw new HttpError(409, 'Client and vendor accounts have no server access to restrict');
        return { userId: id, role: target.role, name: target.name };
    }
    if (!RESTRICTABLE.includes(role)) throw new HttpError(400, 'Choose Project Manager, Site Engineer, Accountant or Procurement Officer');
    return { userId: null, role, name: ROLE_LABELS[role] };
}

const keysFor = async (db, column, value) => (await db.query(`SELECT permission_key FROM permission_restrictions WHERE ${column} = $1 ORDER BY permission_key`, [value])).rows.map((r) => r.permission_key);

export async function catalogue(user) {
    requireAdmin(user);
    const users = (await pool.query('SELECT u.id, u.name, u.role, COUNT(r.id)::int AS restrictions FROM users u LEFT JOIN permission_restrictions r ON r.user_id = u.id WHERE u.deleted_at IS NULL AND u.role = ANY($1) GROUP BY u.id ORDER BY u.name, u.id', [RESTRICTABLE])).rows;
    return { roles: RESTRICTABLE.map((r) => ({ value: r, label: ROLE_LABELS[r] })), modules: MODULE_NAMES, permissions: PERMISSIONS, users };
}

export async function restrictions(user, query) {
    requireAdmin(user);
    const who = await subject(pool, query);
    const roleRefused = await keysFor(pool, 'role', who.role);
    const own = who.userId ? await keysFor(pool, 'user_id', who.userId) : [];
    return { subject: { role: who.role, user_id: who.userId, name: who.name }, refused: who.userId ? own : roleRefused, inherited: who.userId ? roleRefused : [] };
}

/** Replaces the restrictions of one role or one person, and records what changed in the audit trail. */
export async function saveRestrictions(actor, body, ip) {
    requireAdmin(actor);
    if (!body || typeof body !== 'object' || !Array.isArray(body.refused)) throw new HttpError(400, 'refused must be a list of permission keys');
    const wanted = [...new Set(body.refused)];
    if (!wanted.every((k) => typeof k === 'string' && PERMISSION_KEYS.has(k))) throw new HttpError(400, 'The list contains an unknown permission');
    const who = await withTransaction(async (db) => {
        const s = await subject(db, body);
        await db.query("SELECT pg_advisory_xact_lock(hashtext('permission_restrictions'))");
        const column = s.userId ? 'user_id' : 'role';
        const value = s.userId ?? s.role;
        const before = await keysFor(db, column, value);
        const added = wanted.filter((k) => !before.includes(k));
        const removed = before.filter((k) => !wanted.includes(k));
        if (added.length || removed.length) {
            await db.query(`DELETE FROM permission_restrictions WHERE ${column} = $1 AND permission_key = ANY($2)`, [value, removed]);
            for (const key of added) await db.query(`INSERT INTO permission_restrictions (${column}, permission_key, created_by) VALUES ($1, $2, $3)`, [value, key, actor.id]);
            await authModel.recordAudit(db, { event: s.userId ? 'user_access_changed' : 'role_access_changed', actorId: actor.id, targetId: s.userId, ip, detail: { role: s.role, refused: added, restored: removed } });
        }
        return s;
    });
    return restrictions(actor, { role: who.role, user_id: who.userId ?? undefined });
}
