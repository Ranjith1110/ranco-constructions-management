import { worksOnBusinessData } from '../utils/companyScope.js';
import pool from '../config/db.js';
import * as authModel from '../models/authModel.js';
import { INTERNAL_ROLES } from '../config/roles.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import * as access from './inventoryAccess.js';
import { page as pageOf, qtyOrZero } from './inventoryValidation.js';
import * as v from './projectValidation.js';

// Material master, categories, units and locations (warehouses and project site stores). No stock is created here.
const bad = (status, message, code) => new HttpError(status, message, code);
const CODE = /^[A-Z0-9][A-Z0-9._/-]{1,39}$/;
const code = (value, label) => {
    const c = v.text(value, label, { max: 40, required: true }).toUpperCase().replace(/\s+/g, '-');
    if (!CODE.test(c)) throw bad(400, `${label} may contain letters, digits and . _ / - only (2 to 40 characters)`);
    return c;
};
const dup = (e, message) => { if (e.code === '23505') throw bad(409, message, 'DUPLICATE'); throw e; };
const audit = (db, event, actor, detail, ip) => authModel.recordAudit(db, { event, actorId: actor.id, detail, ip });

// ---------- units and categories ----------
export async function units() { return { units: (await pool.query('SELECT code, name FROM units_of_measure ORDER BY sort_order')).rows }; }

export async function categories() {
    return { categories: (await pool.query(`SELECT c.id, c.name, c.status, (SELECT COUNT(*)::int FROM materials m WHERE m.category_id = c.id) AS materials FROM material_categories c ORDER BY c.name`)).rows };
}
export async function saveCategory(user, id, body, ip) {
    access.requireProcure(user, 'manage material categories');
    v.requireBody(body);
    const name = body.name !== undefined || id === null ? v.text(body.name, 'Category name', { max: 100, required: true }) : undefined;
    const status = body.status !== undefined ? v.oneOf(body.status, 'Status', ['active', 'inactive']) : undefined;
    return withTransaction(async (db) => {
        let row;
        try {
            if (id === null) row = (await db.query('INSERT INTO material_categories (name, name_key) VALUES ($1, $2) RETURNING id, name, status', [name, name.toLowerCase()])).rows[0];
            else {
                const cur = (await db.query('SELECT id FROM material_categories WHERE id = $1 FOR UPDATE', [id])).rows[0];
                if (!cur) throw bad(404, 'Category not found');
                row = (await db.query('UPDATE material_categories SET name = COALESCE($2, name), name_key = COALESCE($3, name_key), status = COALESCE($4, status) WHERE id = $1 RETURNING id, name, status', [id, name ?? null, name?.toLowerCase() ?? null, status ?? null])).rows[0];
            }
        } catch (e) { dup(e, 'A category with this name already exists'); }
        await audit(db, 'inventory_category_saved', user, { category_id: row.id, change: id === null ? 'created' : 'updated' }, ip);
        return { category: row };
    });
}

// ---------- materials ----------
const MAT_SQL = `SELECT m.id, m.code, m.name, m.category_id, c.name AS category, m.unit, m.description, m.product_id, p.name AS product_name, m.reorder_level::float8 AS reorder_level,
                        m.status, m.version, m.created_at, m.updated_at,
                        (EXISTS (SELECT 1 FROM stock_levels s WHERE s.material_id = m.id) OR EXISTS (SELECT 1 FROM stock_movements x WHERE x.material_id = m.id)
                         OR EXISTS (SELECT 1 FROM goods_receipt_items g WHERE g.material_id = m.id) OR EXISTS (SELECT 1 FROM inventory_issue_items i WHERE i.material_id = m.id)
                         OR EXISTS (SELECT 1 FROM inventory_transfer_items t WHERE t.material_id = m.id)) AS has_history
                   FROM materials m LEFT JOIN material_categories c ON c.id = m.category_id LEFT JOIN products p ON p.id = m.product_id`;

export async function listMaterials(user, q) {
    const { page, limit, offset } = pageOf(q);
    const where = []; const params = [];
    const add = (sql, val) => { params.push(val); where.push(sql.replace(/\?/g, `$${params.length}`)); };
    if (q.search) add("(m.code ILIKE ? OR m.name ILIKE ?)", `%${q.search.replace(/[%_]/g, '')}%`);
    if (q.category_id) add('m.category_id = ?', v.id(q.category_id, 'Category'));
    if (q.status) add('m.status = ?', v.oneOf(q.status, 'Status', ['active', 'inactive']));
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (await pool.query(`SELECT COUNT(*)::int AS n FROM materials m ${w}`, params)).rows[0].n;
    const rows = (await pool.query(`${MAT_SQL} ${w} ORDER BY m.name, m.id LIMIT ${limit} OFFSET ${offset}`, params)).rows;
    return { materials: rows, total, page, limit, can_manage: access.canManageMasters(user) };
}
export async function getMaterial(user, id) {
    const row = (await pool.query(`${MAT_SQL} WHERE m.id = $1`, [id])).rows[0];
    if (!row) throw bad(404, 'Material not found');
    const stock = (await pool.query(`SELECT l.id AS location_id, CASE WHEN l.kind = 'site_store' THEN p.name || ' — Site Store' ELSE l.name END AS location, l.kind, s.on_hand::float8 AS on_hand, s.reserved::float8 AS reserved
                                       FROM stock_levels s JOIN inventory_locations l ON l.id = s.location_id LEFT JOIN projects p ON p.id = l.project_id
                                      WHERE s.material_id = $1 AND (s.on_hand > 0 OR s.reserved > 0) AND ${access.locationScope(user, 'l', [])} ORDER BY l.kind, l.name`, [id])).rows;
    return { material: row, stock };
}

async function checkRefs(db, { category_id, unit, product_id }) {
    if (category_id !== null && category_id !== undefined && !(await db.query("SELECT 1 FROM material_categories WHERE id = $1 AND status = 'active'", [category_id])).rows[0]) throw bad(400, 'Choose an active material category');
    if (unit !== null && unit !== undefined && !(await db.query('SELECT 1 FROM units_of_measure WHERE code = $1', [unit])).rows[0]) throw bad(400, 'This unit of measurement is not supported');
    if (product_id !== null && product_id !== undefined && !(await db.query('SELECT 1 FROM products WHERE id = $1', [product_id])).rows[0]) throw bad(400, 'The linked procurement product does not exist');
}

export async function createMaterial(user, body, ip) {
    access.requireProcure(user, 'register materials');
    v.requireBody(body);
    const m = {
        code: code(body.code, 'Material code'), name: v.text(body.name, 'Material name', { max: 200, required: true }),
        category_id: body.category_id ? v.id(body.category_id, 'Category') : null, unit: v.text(body.unit, 'Unit', { max: 20, required: true }),
        description: v.text(body.description, 'Description', { max: 1000 }), product_id: body.product_id ? v.id(body.product_id, 'Product') : null,
        reorder_level: body.reorder_level === undefined || body.reorder_level === null || body.reorder_level === '' ? null : qtyOrZero(body.reorder_level, 'Reorder level'),
    };
    return withTransaction(async (db) => {
        await checkRefs(db, m);
        let id;
        try {
            id = (await db.query(`INSERT INTO materials (code, name, category_id, unit, description, product_id, reorder_level, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
                [m.code, m.name, m.category_id, m.unit, m.description, m.product_id, m.reorder_level, user.id])).rows[0].id;
        } catch (e) { dup(e, `Material code ${m.code} is already used`); }
        await audit(db, 'inventory_material_created', user, { material_id: id, category_id: m.category_id, unit: m.unit }, ip);
        return { material: (await db.query(`${MAT_SQL} WHERE m.id = $1`, [id])).rows[0] };
    });
}

export async function updateMaterial(user, id, body, ip) {
    access.requireProcure(user, 'edit materials');
    v.requireBody(body);
    const ver = v.version(body);
    return withTransaction(async (db) => {
        const cur = (await db.query('SELECT * FROM materials WHERE id = $1 FOR UPDATE', [id])).rows[0];
        if (!cur) throw bad(404, 'Material not found');
        if (ver !== undefined && ver !== cur.version) throw v.stale();
        const next = {};
        if (body.code !== undefined) next.code = code(body.code, 'Material code');
        if (body.name !== undefined) next.name = v.text(body.name, 'Material name', { max: 200, required: true });
        if (body.category_id !== undefined) next.category_id = body.category_id ? v.id(body.category_id, 'Category') : null;
        if (body.unit !== undefined) next.unit = v.text(body.unit, 'Unit', { max: 20, required: true });
        if (body.description !== undefined) next.description = v.text(body.description, 'Description', { max: 1000 });
        if (body.product_id !== undefined) next.product_id = body.product_id ? v.id(body.product_id, 'Product') : null;
        if (body.reorder_level !== undefined) next.reorder_level = body.reorder_level === null || body.reorder_level === '' ? null : qtyOrZero(body.reorder_level, 'Reorder level');
        if (body.status !== undefined) next.status = v.oneOf(body.status, 'Status', ['active', 'inactive']);
        const changed = Object.keys(next).filter((k) => String(next[k] ?? '') !== String(cur[k] ?? ''));
        if (!changed.length) return { material: (await db.query(`${MAT_SQL} WHERE m.id = $1`, [id])).rows[0] };
        if (changed.includes('unit') || changed.includes('code')) {
            const used = (await db.query('SELECT EXISTS (SELECT 1 FROM stock_movements WHERE material_id = $1) OR EXISTS (SELECT 1 FROM stock_levels WHERE material_id = $1) AS used', [id])).rows[0].used;
            if (used) throw bad(409, `The ${changed.includes('unit') ? 'unit' : 'code'} cannot change once the material has stock or transaction history (unit conversions are not supported)`, 'HAS_HISTORY');
        }
        await checkRefs(db, { category_id: changed.includes('category_id') ? next.category_id : null, unit: changed.includes('unit') ? next.unit : null, product_id: changed.includes('product_id') ? next.product_id : null });
        const keys = Object.keys(next);
        try {
            await db.query(`UPDATE materials SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, version = version + 1, updated_at = clock_timestamp() WHERE id = $1`, [id, ...keys.map((k) => next[k])]);
        } catch (e) { dup(e, 'Material code is already used'); }
        await audit(db, 'inventory_material_updated', user, { material_id: id, fields: changed }, ip);
        return { material: (await db.query(`${MAT_SQL} WHERE m.id = $1`, [id])).rows[0] };
    });
}

export async function deleteMaterial(user, id, ip) {
    access.requireProcure(user, 'delete materials');
    return withTransaction(async (db) => {
        const cur = (await db.query(`${MAT_SQL} WHERE m.id = $1`, [id])).rows[0];
        if (!cur) throw bad(404, 'Material not found');
        await db.query('SELECT id FROM materials WHERE id = $1 FOR UPDATE', [id]);
        if (cur.has_history) throw bad(409, 'This material has stock or transaction history and cannot be deleted. Deactivate it instead; its history is kept.', 'HAS_HISTORY');
        await db.query('DELETE FROM materials WHERE id = $1', [id]);
        await audit(db, 'inventory_material_deleted', user, { material_id: id, name: cur.name, code: cur.code }, ip);
        return { deleted: true };
    });
}

// ---------- locations ----------
const LOC_SQL = `SELECT l.id, l.kind, l.code, CASE WHEN l.kind = 'site_store' THEN p.name || ' — Site Store' ELSE l.name END AS name, l.address, l.project_id, p.name AS project_name,
                        l.responsible_user_id, ru.name AS responsible_name, l.status, l.notes, l.version, l.created_at,
                        COALESCE((SELECT SUM(on_hand) FROM stock_levels s WHERE s.location_id = l.id), 0)::float8 AS on_hand_qty,
                        (EXISTS (SELECT 1 FROM stock_levels s WHERE s.location_id = l.id) OR EXISTS (SELECT 1 FROM stock_movements x WHERE x.from_location_id = l.id OR x.to_location_id = l.id)
                         OR EXISTS (SELECT 1 FROM goods_receipts g WHERE g.location_id = l.id) OR EXISTS (SELECT 1 FROM inventory_issues i WHERE i.location_id = l.id)
                         OR EXISTS (SELECT 1 FROM inventory_transfers t WHERE t.from_location_id = l.id OR t.to_location_id = l.id)
                         OR EXISTS (SELECT 1 FROM inventory_adjustments a WHERE a.location_id = l.id)) AS has_history
                   FROM inventory_locations l LEFT JOIN projects p ON p.id = l.project_id LEFT JOIN users ru ON ru.id = l.responsible_user_id`;

export async function listLocations(user, q) {
    const params = [];
    const where = [access.locationScope(user, 'l', params)];
    if (q.kind) where.push(`l.kind = $${params.push(v.oneOf(q.kind, 'Kind', ['warehouse', 'site_store']))}`);
    if (q.status) where.push(`l.status = $${params.push(v.oneOf(q.status, 'Status', ['active', 'inactive']))}`);
    const rows = (await pool.query(`${LOC_SQL} WHERE ${where.join(' AND ')} ORDER BY l.kind DESC, name`, params)).rows;
    // Projects that have no site store yet: a store is created automatically the first time stock is transferred to the project.
    const pp = [];
    const projects = (await pool.query(`SELECT p.id, p.name FROM projects p WHERE p.deleted_at IS NULL AND ${access.projectScope(user, 'p.id', pp)} AND NOT EXISTS (SELECT 1 FROM inventory_locations l WHERE l.kind = 'site_store' AND l.project_id = p.id) ORDER BY p.name`, pp)).rows;
    return { locations: rows, projects_without_store: projects, can_manage: access.canManageMasters(user) };
}

async function validResponsible(db, id) {
    if (id === null || id === undefined) return null;
    const ok = (await db.query(`SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NULL AND status = 'active' AND role = ANY($2) AND ${worksOnBusinessData()}`, [id, INTERNAL_ROLES])).rows[0];
    if (!ok) throw bad(400, 'The responsible person must be an active staff member');
    return id;
}

export async function createWarehouse(user, body, ip) {
    access.requireProcure(user, 'create warehouses');
    v.requireBody(body);
    const w = { code: code(body.code, 'Warehouse code'), name: v.text(body.name, 'Warehouse name', { max: 200, required: true }), address: v.text(body.address, 'Address', { max: 500 }), notes: v.text(body.notes, 'Notes', { max: 1000 }), responsible: body.responsible_user_id ? v.id(body.responsible_user_id, 'Responsible person') : null };
    return withTransaction(async (db) => {
        await validResponsible(db, w.responsible);
        let id;
        try { id = (await db.query("INSERT INTO inventory_locations (kind, code, name, address, responsible_user_id, notes, created_by) VALUES ('warehouse', $1, $2, $3, $4, $5, $6) RETURNING id", [w.code, w.name, w.address, w.responsible, w.notes, user.id])).rows[0].id; } catch (e) { dup(e, `Warehouse code ${w.code} is already used`); }
        await audit(db, 'inventory_location_created', user, { location_id: id, kind: 'warehouse' }, ip);
        return { location: (await db.query(`${LOC_SQL} WHERE l.id = $1`, [id])).rows[0] };
    });
}

export async function updateLocation(user, id, body, ip) {
    access.requireProcure(user, 'edit locations');
    v.requireBody(body);
    const ver = v.version(body);
    return withTransaction(async (db) => {
        const cur = (await db.query('SELECT * FROM inventory_locations WHERE id = $1 FOR UPDATE', [id])).rows[0];
        if (!cur) throw bad(404, 'Location not found');
        if (ver !== undefined && ver !== cur.version) throw v.stale();
        const next = {};
        if (body.name !== undefined && cur.kind === 'warehouse') next.name = v.text(body.name, 'Warehouse name', { max: 200, required: true });
        if (body.address !== undefined) next.address = v.text(body.address, 'Address', { max: 500 });
        if (body.notes !== undefined) next.notes = v.text(body.notes, 'Notes', { max: 1000 });
        if (body.responsible_user_id !== undefined) next.responsible_user_id = await validResponsible(db, body.responsible_user_id ? v.id(body.responsible_user_id, 'Responsible person') : null);
        if (body.status !== undefined) next.status = v.oneOf(body.status, 'Status', ['active', 'inactive']);
        if (next.status === 'inactive' && cur.status === 'active') {
            const held = (await db.query('SELECT COALESCE(SUM(on_hand), 0) AS q, COALESCE(SUM(reserved), 0) AS r FROM stock_levels WHERE location_id = $1', [id])).rows[0];
            const open = (await db.query("SELECT COUNT(*)::int AS n FROM inventory_transfers WHERE (from_location_id = $1 OR to_location_id = $1) AND status IN ('awaiting_approval', 'approved', 'in_transit', 'declined')", [id])).rows[0].n;
            if (Number(held.q) > 0 || Number(held.r) > 0 || open) throw bad(409, 'This location still holds stock or has open transfers. Move or receive them before deactivating, so no stock becomes inaccessible.', 'LOCATION_IN_USE');
        }
        const keys = Object.keys(next);
        if (keys.length) await db.query(`UPDATE inventory_locations SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, version = version + 1, updated_at = clock_timestamp() WHERE id = $1`, [id, ...keys.map((k) => next[k])]);
        if (keys.length) await audit(db, 'inventory_location_updated', user, { location_id: id, fields: keys }, ip);
        return { location: (await db.query(`${LOC_SQL} WHERE l.id = $1`, [id])).rows[0] };
    });
}

export async function deleteWarehouse(user, id, ip) {
    access.requireProcure(user, 'delete warehouses');
    return withTransaction(async (db) => {
        await db.query('SELECT id FROM inventory_locations WHERE id = $1 FOR UPDATE', [id]);
        const cur = (await db.query(`${LOC_SQL} WHERE l.id = $1`, [id])).rows[0];
        if (!cur) throw bad(404, 'Location not found');
        if (cur.kind !== 'warehouse') throw bad(409, 'A project site store is kept with its project and cannot be deleted', 'SITE_STORE');
        if (cur.has_history) throw bad(409, 'This warehouse has stock or transaction history and cannot be deleted. Deactivate it once it is empty.', 'HAS_HISTORY');
        await db.query('DELETE FROM inventory_locations WHERE id = $1', [id]);
        await audit(db, 'inventory_location_deleted', user, { location_id: id, name: cur.name, code: cur.code }, ip);
        return { deleted: true };
    });
}

/** Active staff who can be named as a warehouse's responsible person. */
export async function staffOptions() {
    return { staff: (await pool.query(`SELECT id, name FROM users WHERE deleted_at IS NULL AND status = 'active' AND role = ANY($1) AND ${worksOnBusinessData()} ORDER BY name`, [INTERNAL_ROLES])).rows };
}
export async function productOptions() {
    return { products: (await pool.query("SELECT id, name, unit FROM products WHERE status = 'active' ORDER BY name LIMIT 500")).rows };
}

/** Projects the caller may charge or transfer to, with their phases and BOQ scopes (engineers: assigned projects only). */
export async function projectOptions(user) {
    const params = [];
    const projects = (await pool.query(`SELECT p.id, p.name, p.status FROM projects p WHERE p.deleted_at IS NULL AND ${access.projectScope(user, 'p.id', params)} ORDER BY p.name LIMIT 500`, params)).rows;
    if (!projects.length) return { projects: [] };
    const ids = projects.map((p) => p.id);
    const phases = (await pool.query('SELECT id, project_id, name FROM project_phases WHERE project_id = ANY($1) AND deleted_at IS NULL ORDER BY project_id, sequence_order', [ids])).rows;
    const scopes = (await pool.query(`SELECT sc.id, e.project_id, sc.title FROM boq_scopes sc JOIN estimates e ON e.id = sc.estimate_id WHERE e.project_id = ANY($1) ORDER BY e.project_id, sc.position, sc.id`, [ids])).rows;
    return { projects: projects.map((p) => ({ ...p, phases: phases.filter((x) => x.project_id === p.id), scopes: scopes.filter((x) => x.project_id === p.id) })) };
}
