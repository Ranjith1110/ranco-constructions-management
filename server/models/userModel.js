import { companyOf } from '../utils/companyScope.js';
import { ROLES } from '../config/roles.js';

// User queries for authentication and the Admin user-management API. password_hash only ever leaves this file
// through findForLogin / findPasswordHash, which are used by the password services and never serialised.

const COLUMNS = `u.id, u.name, u.email, u.phone, u.role, u.status, u.designation, u.department, u.employee_id,
    to_char(u.joining_date, 'YYYY-MM-DD') AS joining_date, u.must_change_password, u.last_login_at, u.password_changed_at,
    u.created_by, u.updated_by, u.created_at, u.updated_at, u.version,
    ${companyOf('u')} AS company_id, (SELECT name FROM companies WHERE id = ${companyOf('u')}) AS company_name`;

export const SORT_COLUMNS = Object.freeze({
    name: 'lower(u.name)',
    email: 'lower(u.email)',
    role: 'u.role',
    status: 'u.status',
    created_at: 'u.created_at',
    last_login_at: 'u.last_login_at',
});

export const escapeLike = (text) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function findForLogin(db, email) {
    const { rows } = await db.query(
        'SELECT id, name, email, phone, role, status, must_change_password, password_hash FROM users WHERE lower(email) = $1 AND deleted_at IS NULL',
        [email]
    );
    return rows[0] ?? null;
}

export async function findPasswordHash(db, id) {
    const { rows } = await db.query('SELECT password_hash, email, name FROM users WHERE id = $1 AND deleted_at IS NULL', [id]);
    return rows[0] ?? null;
}

export async function getUser(db, id, { lock = false } = {}) {
    const { rows } = await db.query(`SELECT ${COLUMNS} FROM users u WHERE u.id = $1 AND u.deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`, [id]);
    return rows[0] ?? null;
}

export async function getUserByEmail(db, email) {
    const { rows } = await db.query(`SELECT ${COLUMNS} FROM users u WHERE lower(u.email) = $1`, [email]);
    return rows[0] ?? null;
}

export async function listUsers(db, { search, role, status, companyId, sort, order, page, limit }) {
    const where = ['u.deleted_at IS NULL', "u.role <> 'super_admin'"];
    const params = [];
    if (search) {
        params.push(`%${escapeLike(search)}%`);
        where.push(`(u.name ILIKE $${params.length} OR u.email ILIKE $${params.length} OR u.phone ILIKE $${params.length}
            OR u.employee_id ILIKE $${params.length} OR u.designation ILIKE $${params.length} OR u.department ILIKE $${params.length})`);
    }
    if (role) { params.push(role); where.push(`u.role = $${params.length}`); }
    if (companyId) { params.push(companyId); where.push(`${companyOf('u')} = $${params.length}`); }
    if (status) { params.push(status); where.push(`u.status = $${params.length}`); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const direction = order === 'asc' ? 'ASC' : 'DESC';

    const total = Number((await db.query(`SELECT count(*) FROM users u ${clause}`, params)).rows[0].count);
    const { rows } = await db.query(
        `SELECT ${COLUMNS} FROM users u ${clause}
          ORDER BY ${SORT_COLUMNS[sort]} ${direction} NULLS LAST, u.id ASC
          LIMIT ${Number(limit)} OFFSET ${(Number(page) - 1) * Number(limit)}`,
        params
    );
    return { rows, total };
}

export async function statistics(db, companyId) {
    const { rows } = await db.query(`SELECT role, status, count(*)::int AS n FROM users WHERE deleted_at IS NULL AND role <> 'super_admin' AND ${companyOf()} = $1 GROUP BY role, status`, [companyId]);
    const result = { total: 0, active: 0, inactive: 0, by_role: Object.fromEntries(ROLES.map((role) => [role, 0])) };
    for (const { role, status, n } of rows) {
        result.total += n;
        if (status === 'active') result.active += n;
        else result.inactive += n;
        if (role in result.by_role) result.by_role[role] += n;
    }
    return result;
}

export async function insertUser(db, v) {
    const { rows } = await db.query(
        `INSERT INTO users (name, email, password_hash, role, phone, status, designation, department, employee_id, joining_date,
                            must_change_password, password_changed_at, created_by, updated_by, company_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, clock_timestamp(), $12, $12, $13)
         RETURNING id`,
        [v.name, v.email, v.passwordHash, v.role, v.phone, v.status, v.designation, v.department, v.employeeId, v.joiningDate, v.mustChangePassword, v.createdBy, v.companyId]
    );
    return getUser(db, rows[0].id);
}

/** Active administrators, row-locked so concurrent role/status changes are serialised (last-admin protection). */
export async function lockActiveAdmins(db) {
    const { rows } = await db.query("SELECT id FROM users WHERE role = 'admin' AND status = 'active' AND deleted_at IS NULL ORDER BY id FOR UPDATE");
    return rows.map((row) => row.id);
}

export async function countActiveAdmins(db, companyId) {
    const { rows } = await db.query(`SELECT count(*)::int AS n FROM users WHERE role = 'admin' AND status = 'active' AND deleted_at IS NULL AND ${companyOf()} = $1`, [companyId]);
    return rows[0].n;
}

export async function markLogin(db, id) {
    await db.query('UPDATE users SET last_login_at = clock_timestamp() WHERE id = $1', [id]);
}
