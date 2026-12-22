import pool from '../config/db.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import { canApprove, canProcure } from './projectAccess.js';
import * as audit from './auditService.js';
import * as projectModel from '../models/projectModel.js';
import * as v from './projectValidation.js';

// Global procurement product catalog. It is a price list for quotations, NOT inventory: no stock is ever created from it.
// A product's default price only PREFILLS new quotation lines; quotations and purchase orders store their own copy of the
// description, unit and price, so changing the catalog never changes history.
// Permissions: read = vendor readers; add/edit/activate = canProcure; delete = canApprove, and only if never quoted.

const bad = (status, message, code) => new HttpError(status, message, code);
const READERS = ['admin', 'project_manager', 'accountant', 'procurement_officer', 'site_engineer'];
const COLUMNS = 'id, name, unit, category, default_price, description, status, version, created_at, updated_at';
const LABELS = { name: 'Product name', unit: 'Unit', category: 'Category', default_price: 'Default unit price', description: 'Description', status: 'Status' };
const snap = (r) => ({ name: r.name, unit: r.unit, category: r.category, default_price: r.default_price, description: r.description, status: r.status });
const key = (name) => name.trim().replace(/\s+/g, ' ').toLowerCase();

export async function list(user, query) {
    if (!READERS.includes(user.role)) throw bad(403, 'You do not have access to the product catalog');
    const values = [];
    const clauses = [];
    if (query.status) { values.push(v.oneOf(query.status, 'Status', ['active', 'inactive'])); clauses.push(`status = $${values.length}`); }
    if (query.category) { values.push(query.category); clauses.push(`category = $${values.length}`); }
    if (query.search) { values.push(`%${projectModel.escapeLike(query.search)}%`); clauses.push(`(name ILIKE $${values.length} OR description ILIKE $${values.length})`); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(100, Math.max(1, Number(query.limit ?? 25) || 25));
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const total = (await pool.query(`SELECT COUNT(*)::int AS n FROM products ${where}`, values)).rows[0].n;
    const products = (await pool.query(`SELECT ${COLUMNS} FROM products ${where} ORDER BY lower(name), id LIMIT ${limit} OFFSET ${(page - 1) * limit}`, values)).rows;
    const categories = (await pool.query("SELECT DISTINCT category FROM products WHERE category IS NOT NULL ORDER BY 1")).rows.map((r) => r.category);
    return { products, categories, can_edit: canProcure(user), pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } };
}

export async function getOne(user, id) {
    if (!READERS.includes(user.role)) throw bad(403, 'You do not have access to the product catalog');
    const row = (await pool.query(`SELECT ${COLUMNS} FROM products WHERE id = $1`, [id])).rows[0];
    if (!row) throw bad(404, 'Product not found');
    const used = (await pool.query('SELECT COUNT(*)::int AS n FROM quotation_items WHERE product_id = $1', [id])).rows[0].n;
    return { product: row, quotation_lines: used, can_edit: canProcure(user), can_delete: canApprove(user) && used === 0 };
}

function fields(body, partial) {
    const out = {};
    if (!partial || body.name !== undefined) out.name = v.text(body.name, 'Product name', { max: 200, required: true }).replace(/\s+/g, ' ');
    if (!partial || body.unit !== undefined) out.unit = v.text(body.unit, 'Unit of measurement', { max: 30, required: true });
    if (!partial || body.category !== undefined) out.category = v.text(body.category, 'Category', { max: 100 });
    if (!partial || body.default_price !== undefined) out.default_price = body.default_price === undefined || body.default_price === '' ? 0 : v.money(body.default_price, 'Default unit price');
    if (!partial || body.description !== undefined) out.description = v.text(body.description, 'Description', { max: 2000 });
    if (body.status !== undefined) out.status = v.oneOf(body.status, 'Status', ['active', 'inactive']);
    return out;
}
const dup = (error) => { if (error.code === '23505') throw bad(409, 'A product with this name already exists', 'DUPLICATE_PRODUCT'); throw error; };

export async function create(actor, body, ip) {
    if (!canProcure(actor)) throw bad(403, 'Only an admin, project manager or procurement officer can add products');
    v.requireBody(body);
    const f = fields(body, false);
    return withTransaction(async (db) => {
        let row;
        try {
            row = (await db.query(`INSERT INTO products (name, name_key, unit, category, default_price, description, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${COLUMNS}`,
                [f.name, key(f.name), f.unit, f.category, f.default_price, f.description, f.status ?? 'active', actor.id])).rows[0];
        } catch (error) { dup(error); }
        await audit.record(db, { actor, module: 'procurement', action: 'created', entityType: 'product', entityId: row.id, entityLabel: row.name, summary: `Added product ${row.name} to the catalog`, after: snap(row), labels: LABELS, ip });
        return row;
    });
}

export async function update(actor, id, body, ip) {
    if (!canProcure(actor)) throw bad(403, 'Only an admin, project manager or procurement officer can edit products');
    v.requireBody(body);
    const f = fields(body, true);
    const entries = Object.entries(f);
    if (!entries.length) throw bad(400, 'Nothing to update');
    return withTransaction(async (db) => {
        const cur = (await db.query(`SELECT ${COLUMNS} FROM products WHERE id = $1 FOR UPDATE`, [id])).rows[0];
        if (!cur) throw bad(404, 'Product not found');
        const expected = v.version(body);
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        const sets = entries.map(([k], i) => `${k} = $${i + 2}`);
        const vals = entries.map(([, x]) => x);
        if (f.name) { sets.push(`name_key = $${vals.length + 2}`); vals.push(key(f.name)); }
        let row;
        try {
            row = (await db.query(`UPDATE products SET ${sets.join(', ')}, version = version + 1, updated_at = clock_timestamp() WHERE id = $1 RETURNING ${COLUMNS}`, [id, ...vals])).rows[0];
        } catch (error) { dup(error); }
        const statusOnly = f.status && f.status !== cur.status;
        await audit.record(db, { actor, module: 'procurement', action: statusOnly ? (f.status === 'active' ? 'activated' : 'deactivated') : 'updated', entityType: 'product', entityId: id, entityLabel: row.name, summary: `Updated product ${row.name}`, before: snap(cur), after: snap(row), labels: LABELS, ip });
        return row;
    });
}

export async function remove(actor, id, ip) {
    if (!canApprove(actor)) throw bad(403, 'Only an admin can delete a product');
    return withTransaction(async (db) => {
        const cur = (await db.query(`SELECT ${COLUMNS} FROM products WHERE id = $1 FOR UPDATE`, [id])).rows[0];
        if (!cur) throw bad(404, 'Product not found');
        const used = (await db.query('SELECT COUNT(*)::int AS n FROM quotation_items WHERE product_id = $1', [id])).rows[0].n;
        if (used > 0) throw bad(409, 'This product appears on quotations, so it is kept for history. Deactivate it instead.', 'PRODUCT_IN_USE');
        await db.query('DELETE FROM products WHERE id = $1', [id]);
        await audit.record(db, { actor, module: 'procurement', action: 'deleted', entityType: 'product', entityId: id, entityLabel: cur.name, summary: `Deleted product ${cur.name}`, before: snap(cur), labels: LABELS, ip });
        return { deleted: true };
    });
}
