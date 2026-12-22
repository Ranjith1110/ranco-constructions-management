import pool from '../config/db.js';
import { PERMISSIONS, PERMISSION_KEYS, MODULE_NAMES, isRefused } from '../config/permissionCatalog.js';
import { INTERNAL_ROLES, ROLES, ROLE_LABELS, SUPER_ADMIN_ROLE } from '../config/roles.js';
import * as authModel from '../models/authModel.js';
import { companyOf, PRIMARY_COMPANY_SQL } from '../utils/companyScope.js';
import { HttpError } from '../utils/httpError.js';
import { findCompany } from './brandingService.js';
import { withTransaction } from '../utils/transaction.js';

// Business roles the server actually grants something to. Client and vendor have no server access, so nothing to restrict.
const RESTRICTABLE = INTERNAL_ROLES;

// Which role rows apply to a company: its own once it has a configuration, otherwise the default rows (company_id IS NULL).
// `company` is an SQL expression for the company id; only the trusted expressions below are ever passed in.
const roleRowsOf = (company) => `company_id IS NOT DISTINCT FROM (SELECT company_id FROM company_permission_configs WHERE company_id = ${company})`;

/** Every role restriction in force for one company (or the default, when no company is given), as { role, permission_key } rows. */
export async function roleRows(companyId, db = pool) {
    return (await db.query(`SELECT role, permission_key FROM permission_restrictions WHERE role IS NOT NULL AND ${roleRowsOf('$1::int')} ORDER BY permission_key`, [companyId])).rows;
}

/**
 * Everything restricted for this person, from their company's role settings and their own account. The company comes from
 * the account row read with the session, never from the request. Read on each request, so a change applies at once.
 */
export async function refusedFor(user, db = pool) {
    if (!user || user.role === SUPER_ADMIN_ROLE) return new Set();
    const { rows } = await db.query(
        `SELECT permission_key FROM permission_restrictions WHERE user_id = $2 OR (role = $1 AND ${roleRowsOf(`COALESCE($3::int, ${PRIMARY_COMPANY_SQL})`)})`,
        [user.role, user.id, user.companyId ?? null]
    );
    return new Set(rows.map((r) => r.permission_key));
}

/** The signed-in person's effective permissions. */
export function effective(user) {
    const refused = user.refused ?? new Set();
    const mine = PERMISSIONS.filter((p) => p.roles.includes(user.role));
    return { role: user.role, allowed: mine.filter((p) => !isRefused(refused, p.key)).map((p) => p.key), refused: mine.filter((p) => isRefused(refused, p.key)).map((p) => p.key) };
}

const requireSuperAdmin = (user) => { if (user.role !== SUPER_ADMIN_ROLE) throw new HttpError(403, 'Only the Super Admin can manage role access'); };

async function subject(db, company, { role, user_id: userId }) {
    if (userId !== undefined && userId !== null && userId !== '') {
        const id = Number(userId);
        if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Choose a valid user');
        const target = (await db.query(`SELECT id, name, role FROM users u WHERE id = $1 AND deleted_at IS NULL AND ${companyOf('u')} = $2`, [id, company.id])).rows[0];
        if (!target) throw new HttpError(404, 'User not found');
        if (!RESTRICTABLE.includes(target.role)) throw new HttpError(409, 'Client and vendor accounts have no server access to restrict');
        return { userId: id, role: target.role, name: target.name };
    }
    if (!RESTRICTABLE.includes(role)) throw new HttpError(400, 'Choose Admin, Project Manager, Site Engineer, Accountant or Procurement Officer');
    return { userId: null, role, name: ROLE_LABELS[role] };
}

const ownKeys = async (db, userId) => (await db.query('SELECT permission_key FROM permission_restrictions WHERE user_id = $1 ORDER BY permission_key', [userId])).rows.map((r) => r.permission_key);
const roleKeys = async (db, companyId, role) => (await roleRows(companyId, db)).filter((r) => r.role === role).map((r) => r.permission_key).sort();
const lock = (db, companyId) => db.query("SELECT pg_advisory_xact_lock(hashtext('permission_restrictions'), $1)", [companyId]);

/** Gives a company its own copy of the default, once, so that changing one role does not alter what the others inherit. */
async function ownConfiguration(db, companyId, actorId) {
    const created = await db.query('INSERT INTO company_permission_configs (company_id, updated_by) VALUES ($1, $2) ON CONFLICT (company_id) DO NOTHING', [companyId, actorId]);
    if (created.rowCount) {
        await db.query('INSERT INTO permission_restrictions (company_id, role, permission_key, created_by) SELECT $1, role, permission_key, created_by FROM permission_restrictions WHERE role IS NOT NULL AND company_id IS NULL', [companyId]);
    } else {
        await db.query('UPDATE company_permission_configs SET updated_by = $2, updated_at = clock_timestamp() WHERE company_id = $1', [companyId, actorId]);
    }
}

// Replaces one role's restrictions for one company and records it. Runs inside the caller's transaction and lock.
async function writeRole(db, actor, company, role, before, wanted, ip) {
    const added = wanted.filter((k) => !before.includes(k));
    const removed = before.filter((k) => !wanted.includes(k));
    if (!added.length && !removed.length) return;
    await ownConfiguration(db, company.id, actor.id);
    await db.query('DELETE FROM permission_restrictions WHERE company_id = $1 AND role = $2 AND permission_key = ANY($3)', [company.id, role, removed]);
    for (const key of added) await db.query('INSERT INTO permission_restrictions (company_id, role, permission_key, created_by) VALUES ($1, $2, $3, $4)', [company.id, role, key, actor.id]);
    await authModel.recordAudit(db, { event: 'role_access_changed', actorId: actor.id, ip, detail: { company_id: company.id, company: company.name, role, refused: added, restored: removed, previous_refused: before, updated_refused: wanted } });
}

export async function catalogue(user, query = {}) {
    requireSuperAdmin(user);
    const company = await findCompany(pool, query.company_id);
    const users = (await pool.query(`SELECT u.id, u.name, u.role, COUNT(r.id)::int AS restrictions FROM users u LEFT JOIN permission_restrictions r ON r.user_id = u.id WHERE u.deleted_at IS NULL AND u.role = ANY($1) AND ${companyOf('u')} = $2 GROUP BY u.id ORDER BY u.name, u.id`, [RESTRICTABLE, company.id])).rows;
    return { roles: RESTRICTABLE.map((r) => ({ value: r, label: ROLE_LABELS[r] })), modules: MODULE_NAMES, permissions: PERMISSIONS, users };
}

export async function restrictions(user, query) {
    requireSuperAdmin(user);
    const company = await findCompany(pool, query.company_id);
    const who = await subject(pool, company, query);
    const roleRefused = await roleKeys(pool, company.id, who.role);
    const own = who.userId ? await ownKeys(pool, who.userId) : [];
    return { subject: { role: who.role, user_id: who.userId, name: who.name }, refused: who.userId ? own : roleRefused, inherited: who.userId ? roleRefused : [] };
}

/** Replaces the restrictions of one role or one person in a company, and records what changed in the audit trail. */
export async function saveRestrictions(actor, body, ip) {
    requireSuperAdmin(actor);
    if (!body || typeof body !== 'object' || !Array.isArray(body.refused)) throw new HttpError(400, 'refused must be a list of permission keys');
    const wanted = [...new Set(body.refused)];
    if (!wanted.every((k) => typeof k === 'string' && PERMISSION_KEYS.has(k))) throw new HttpError(400, 'The list contains an unknown permission');
    const company = await findCompany(pool, body.company_id);
    const who = await withTransaction(async (db) => {
        await lock(db, company.id);
        const s = await subject(db, company, body);
        if (!s.userId) {
            await writeRole(db, actor, company, s.role, await roleKeys(db, company.id, s.role), wanted, ip);
            return s;
        }
        const before = await ownKeys(db, s.userId);
        const added = wanted.filter((k) => !before.includes(k));
        const removed = before.filter((k) => !wanted.includes(k));
        if (added.length || removed.length) {
            await db.query('DELETE FROM permission_restrictions WHERE user_id = $1 AND permission_key = ANY($2)', [s.userId, removed]);
            for (const key of added) await db.query('INSERT INTO permission_restrictions (user_id, permission_key, created_by) VALUES ($1, $2, $3)', [s.userId, key, actor.id]);
            await authModel.recordAudit(db, { event: 'user_access_changed', actorId: actor.id, targetId: s.userId, ip, detail: { company_id: company.id, company: company.name, role: s.role, refused: added, restored: removed, previous_refused: before, updated_refused: wanted } });
        }
        return s;
    });
    return restrictions(actor, { company_id: company.id, role: who.role, user_id: who.userId ?? undefined });
}

/** Every business role against every catalogue permission, for one company. */
export async function matrix(user, query = {}) {
    requireSuperAdmin(user);
    const company = await findCompany(pool, query.company_id);
    const refused = Object.fromEntries(RESTRICTABLE.map((r) => [r, []]));
    for (const row of await roleRows(company.id)) refused[row.role]?.push(row.permission_key);
    const customized = (await pool.query('SELECT 1 FROM company_permission_configs WHERE company_id = $1', [company.id])).rowCount > 0;
    return {
        company: { id: company.id, name: company.name, data_access: company.data_access }, customized,
        roles: ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r], editable: RESTRICTABLE.includes(r) })), modules: MODULE_NAMES, permissions: PERMISSIONS, refused,
    };
}

const keyList = (value) => {
    if (!Array.isArray(value) || value.length > PERMISSION_KEYS.size || !value.every((k) => typeof k === 'string' && PERMISSION_KEYS.has(k))) {
        throw new HttpError(400, 'The list contains an unknown permission');
    }
    return [...new Set(value)].sort();
};

/**
 * Saves several roles of one company at once, in one transaction. `changes` is { role: { refused, previous } }: `previous`
 * is what the editor was looking at, so a save made over somebody else's newer change is refused instead of undoing it.
 */
export async function saveMatrix(actor, body, ip) {
    requireSuperAdmin(actor);
    const company = await findCompany(pool, body?.company_id);
    const changes = body.changes;
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new HttpError(400, 'changes must be an object keyed by role');
    const parsed = Object.entries(changes).map(([role, change]) => {
        if (!RESTRICTABLE.includes(role)) throw new HttpError(400, 'This role has no permissions that can be changed');
        return { role, wanted: keyList(change?.refused), previous: keyList(change?.previous) };
    });
    if (!parsed.length) throw new HttpError(400, 'Nothing to save');
    await withTransaction(async (db) => {
        await lock(db, company.id);
        for (const { role, wanted, previous } of parsed) {
            const before = await roleKeys(db, company.id, role);
            if (before.join() !== previous.join()) throw new HttpError(409, 'These permissions were changed elsewhere. Reload and try again.', 'STALE_PERMISSIONS');
            await writeRole(db, actor, company, role, before, wanted, ip);
        }
    });
    return matrix(actor, { company_id: company.id });
}
