import pool from '../config/db.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import { canApprove, canProcure, canViewFinance } from './projectAccess.js';
import * as audit from './auditService.js';
import * as projectModel from '../models/projectModel.js';
import * as v from './projectValidation.js';

// The ONE vendor master (suppliers, subcontractors, consultants). Subcontracts, quotations, purchase orders and bid packages
// all point at this table. Vendors are never hard-deleted once they have business history; they are deactivated or blacklisted.
//
// Permission decisions (existing helpers only, nothing new invented):
//   read            admin, project manager, accountant, procurement officer, site engineer (as before)
//   add / edit      canProcure (admin, project manager, procurement officer) - unchanged
//   activate/deactivate  canProcure
//   blacklist / reinstate / delete  canApprove (admin only): no approved policy exists, so it stays restricted
//   commercial figures on the profile  canProcure or canViewFinance; payments and outstanding balances canViewFinance

const bad = (status, message, code) => new HttpError(status, message, code);
export const VENDOR_TYPES = Object.freeze(['supplier', 'subcontractor', 'consultant']);
export const VENDOR_STATUSES = Object.freeze(['active', 'inactive', 'blacklisted']);
/** Insurance is "expiring" when it ends within this many days (the existing subcontract rule). */
export const INSURANCE_WARNING_DAYS = 30;
const READERS = ['admin', 'project_manager', 'accountant', 'procurement_officer', 'site_engineer'];
const nameKey = (name) => name.trim().replace(/\s+/g, ' ').toLowerCase();

export function insuranceStatus(expiry) {
    if (!expiry) return 'missing';
    const today = v.today();
    if (expiry < today) return 'expired';
    return expiry <= v.today(INSURANCE_WARNING_DAYS) ? 'expiring' : 'valid';
}

const COLUMNS = `id, name, vendor_type, trade, contact_person, phone, email, address, tax_id, notes, insurance_provider, insurance_policy_no,
                 insurance_expiry::text AS insurance_expiry, status, status_reason, version, created_at, updated_at`;
const present = (r) => ({ ...r, insurance_status: insuranceStatus(r.insurance_expiry) });
const mayRead = (user) => { if (!READERS.includes(user.role)) throw bad(403, 'You do not have access to vendors'); };

export async function list(user, query) {
    mayRead(user);
    const clauses = [];
    const values = [];
    const add = (sql, value) => { values.push(value); clauses.push(sql.replace('?', `$${values.length}`)); };
    // Backwards compatible: the subcontract picker still asks for active vendors only unless active=false.
    const status = query.status ? v.oneOf(query.status, 'Status', VENDOR_STATUSES) : null;
    if (status) add('status = ?', status); else if (query.active !== 'false') add("status = ?", 'active');
    if (query.type) add('vendor_type = ?', v.oneOf(query.type, 'Vendor type', VENDOR_TYPES));
    if (query.search) { values.push(`%${projectModel.escapeLike(query.search)}%`); clauses.push(`(name ILIKE $${values.length} OR trade ILIKE $${values.length} OR contact_person ILIKE $${values.length} OR tax_id ILIKE $${values.length})`); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const paged = query.page !== undefined || query.limit !== undefined;
    const limit = paged ? Math.min(100, Math.max(1, Number(query.limit ?? 25) || 25)) : null;
    const page = paged ? Math.max(1, Number(query.page ?? 1) || 1) : 1;
    const total = (await pool.query(`SELECT COUNT(*)::int AS n FROM vendors ${where}`, values)).rows[0].n;
    const rows = (await pool.query(`SELECT ${COLUMNS} FROM vendors ${where} ORDER BY lower(name), id ${paged ? `LIMIT ${limit} OFFSET ${(page - 1) * limit}` : ''}`, values)).rows;
    return { vendors: rows.map(present), ...(paged ? { pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } } : {}) };
}

function fields(body, { partial }) {
    const out = {};
    const put = (key, value) => { if (!partial || body[key] !== undefined) out[key] = value; };
    if (!partial || body.name !== undefined) out.name = v.text(body.name, 'Vendor name', { max: 200, required: true }).replace(/\s+/g, ' ');
    if (!partial || body.vendor_type !== undefined) out.vendor_type = v.oneOf(body.vendor_type ?? 'supplier', 'Vendor type', VENDOR_TYPES);
    put('trade', v.text(body.trade, 'Trade or specialization', { max: 100 }));
    put('contact_person', v.text(body.contact_person, 'Contact person', { max: 150 }));
    put('phone', v.text(body.phone, 'Phone', { max: 30 }));
    put('email', v.text(body.email, 'Email', { max: 150 }));
    if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw bad(400, 'Enter a valid email address');
    if (out.phone && !/^[0-9+()\-\s]{6,30}$/.test(out.phone)) throw bad(400, 'Enter a valid phone number');
    put('address', v.text(body.address, 'Address', { max: 1000 }));
    put('tax_id', v.text(body.tax_id, 'GST / tax identifier', { max: 30 })?.toUpperCase() ?? null);
    if (out.tax_id && !/^[A-Z0-9-]{5,30}$/.test(out.tax_id)) throw bad(400, 'Tax identifier may contain letters, digits and hyphens only');
    put('notes', v.text(body.notes, 'Notes', { max: 2000 }));
    put('insurance_provider', v.text(body.insurance_provider, 'Insurance provider', { max: 150 }));
    put('insurance_policy_no', v.text(body.insurance_policy_no, 'Policy number', { max: 100 }));
    if (!partial || body.insurance_expiry !== undefined) out.insurance_expiry = body.insurance_expiry ? v.date(body.insurance_expiry, 'Insurance expiry') : null;
    return out;
}

const duplicate = (error) => { if (error.code === '23505') throw bad(409, 'A vendor with this name already exists', 'DUPLICATE_VENDOR'); throw error; };
const fetch = async (db, id) => (await db.query(`SELECT ${COLUMNS} FROM vendors WHERE id = $1`, [id])).rows[0];
const snapshot = (r) => ({ name: r.name, vendor_type: r.vendor_type, trade: r.trade, contact_person: r.contact_person, phone: r.phone, email: r.email, tax_id: r.tax_id, insurance_expiry: r.insurance_expiry, status: r.status });
const LABELS = { name: 'Vendor name', vendor_type: 'Vendor type', trade: 'Trade', contact_person: 'Contact person', phone: 'Phone', email: 'Email', address: 'Address', tax_id: 'Tax identifier', notes: 'Notes', insurance_provider: 'Insurance provider', insurance_policy_no: 'Policy number', insurance_expiry: 'Insurance expiry', status: 'Status' };

export async function create(actor, body, ip) {
    if (!canProcure(actor)) throw bad(403, 'Only an admin, project manager or procurement officer can add vendors');
    v.requireBody(body);
    const f = fields(body, { partial: false });
    return withTransaction(async (db) => {
        let id;
        try {
            id = (await db.query(
                `INSERT INTO vendors (name, name_key, vendor_type, trade, contact_person, phone, email, address, tax_id, notes, insurance_provider, insurance_policy_no, insurance_expiry, created_by)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
                [f.name, nameKey(f.name), f.vendor_type, f.trade, f.contact_person, f.phone, f.email, f.address, f.tax_id, f.notes, f.insurance_provider, f.insurance_policy_no, f.insurance_expiry, actor.id])).rows[0].id;
        } catch (error) { duplicate(error); }
        const row = await fetch(db, id);
        await audit.record(db, { actor, module: 'vendors', action: 'created', entityType: 'vendor', entityId: id, entityLabel: row.name, summary: `Created vendor ${row.name}`, after: snapshot(row), labels: LABELS, ip });
        return present(row);
    });
}

export async function update(actor, id, body, ip) {
    if (!canProcure(actor)) throw bad(403, 'Only an admin, project manager or procurement officer can edit vendors');
    v.requireBody(body);
    const f = fields(body, { partial: true });
    // Status changes go through setStatus (blacklisting is restricted); a plain edit may only toggle active/inactive.
    if (body.status !== undefined) {
        const to = v.oneOf(body.status, 'Status', VENDOR_STATUSES);
        if (to === 'blacklisted' || to === 'active' || to === 'inactive') f.status = to;
    }
    const entries = Object.entries(f);
    if (!entries.length) throw bad(400, 'Nothing to update');
    return withTransaction(async (db) => {
        const cur = (await db.query(`SELECT ${COLUMNS} FROM vendors WHERE id = $1 FOR UPDATE`, [id])).rows[0];
        if (!cur) throw bad(404, 'Vendor not found');
        const expected = v.version(body);
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        if (f.status && f.status !== cur.status) {
            if (f.status === 'blacklisted' || cur.status === 'blacklisted') { if (!canApprove(actor)) throw bad(403, 'Only an admin can blacklist or reinstate a vendor'); }
        }
        const sets = entries.map(([k], i) => `${k} = $${i + 2}`);
        const vals = entries.map(([, val]) => val);
        if (f.name) { sets.push(`name_key = $${vals.length + 2}`); vals.push(nameKey(f.name)); }
        if (f.status && f.status !== cur.status) { sets.push('status_changed_at = clock_timestamp()'); }
        try {
            await db.query(`UPDATE vendors SET ${sets.join(', ')}, version = version + 1, updated_at = clock_timestamp() WHERE id = $1`, [id, ...vals]);
        } catch (error) { duplicate(error); }
        const row = await fetch(db, id);
        const statusOnly = f.status && f.status !== cur.status;
        await audit.record(db, { actor, module: 'vendors', action: statusOnly && f.status === 'blacklisted' ? 'blacklisted' : statusOnly ? 'status_changed' : 'updated', entityType: 'vendor', entityId: id, entityLabel: row.name,
            summary: statusOnly ? `Changed vendor ${row.name} from ${cur.status} to ${row.status}` : `Updated vendor ${row.name}`, before: snapshot(cur), after: snapshot(row), labels: LABELS, ip });
        return present(row);
    });
}

/** Blacklist, reinstate (to active) or deactivate with a recorded reason. Blacklisting is admin-only. */
export async function setStatus(actor, id, body, ip) {
    v.requireBody(body);
    const to = v.oneOf(body.status, 'Status', VENDOR_STATUSES);
    const reason = v.text(body.reason, 'Reason', { max: 1000 });
    if (to === 'blacklisted' && !reason) throw bad(400, 'A reason is required to blacklist a vendor');
    return withTransaction(async (db) => {
        const cur = (await db.query(`SELECT ${COLUMNS} FROM vendors WHERE id = $1 FOR UPDATE`, [id])).rows[0];
        if (!cur) throw bad(404, 'Vendor not found');
        if (to === 'blacklisted' || cur.status === 'blacklisted') { if (!canApprove(actor)) throw bad(403, 'Only an admin can blacklist or reinstate a vendor'); } else if (!canProcure(actor)) throw bad(403, 'Only an admin, project manager or procurement officer can change a vendor status');
        if (cur.status === to) return present(cur);
        const expected = v.version(body);
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        await db.query('UPDATE vendors SET status = $2, status_reason = $3, status_changed_at = clock_timestamp(), version = version + 1, updated_at = clock_timestamp() WHERE id = $1', [id, to, reason]);
        const row = await fetch(db, id);
        await audit.record(db, { actor, module: 'vendors', action: to === 'blacklisted' ? 'blacklisted' : 'status_changed', entityType: 'vendor', entityId: id, entityLabel: row.name,
            summary: `Changed vendor ${row.name} from ${cur.status} to ${to}`, before: { status: cur.status }, after: { status: to, status_reason: reason }, labels: { ...LABELS, status_reason: 'Reason' }, ip });
        return present(row);
    });
}

async function dependencies(db, id) {
    const q = async (sql) => (await db.query(sql, [id])).rows[0].n;
    return {
        quotations: await q('SELECT COUNT(*)::int AS n FROM quotations WHERE vendor_id = $1'),
        purchase_orders: await q('SELECT COUNT(*)::int AS n FROM purchase_orders WHERE vendor_id = $1'),
        subcontracts: await q('SELECT COUNT(*)::int AS n FROM subcontracts WHERE vendor_id = $1'),
        bid_packages: await q('SELECT COUNT(*)::int AS n FROM bid_package_vendors WHERE vendor_id = $1'),
    };
}

/** Deletes a vendor only when nothing refers to it. Otherwise the answer says what to do instead (deactivate or blacklist). */
export async function remove(actor, id, ip) {
    if (!canApprove(actor)) throw bad(403, 'Only an admin can delete a vendor');
    return withTransaction(async (db) => {
        const cur = (await db.query(`SELECT ${COLUMNS} FROM vendors WHERE id = $1 FOR UPDATE`, [id])).rows[0];
        if (!cur) throw bad(404, 'Vendor not found');
        const deps = await dependencies(db, id);
        if (Object.values(deps).some((n) => n > 0)) throw bad(409, 'This vendor has quotations, purchase orders, subcontracts or bid packages, so its history must be kept. Deactivate it instead.', 'VENDOR_HAS_HISTORY');
        await db.query('DELETE FROM vendors WHERE id = $1', [id]);
        await audit.record(db, { actor, module: 'vendors', action: 'deleted', entityType: 'vendor', entityId: id, entityLabel: cur.name, summary: `Deleted vendor ${cur.name}`, before: snapshot(cur), labels: LABELS, ip });
        return { deleted: true };
    });
}

/** Vendor profile with linked business records. Commercial figures follow the viewer's existing permissions. */
export async function overview(user, id) {
    mayRead(user);
    const vendor = await fetch(pool, id);
    if (!vendor) throw bad(404, 'Vendor not found');
    const commercial = canProcure(user) || canViewFinance(user);
    const money = canViewFinance(user);
    const out = { vendor: present(vendor), can_edit: canProcure(user), can_blacklist: canApprove(user), can_delete: canApprove(user), insurance_warning_days: INSURANCE_WARNING_DAYS, dependencies: await dependencies(pool, id) };
    out.subcontracts = (await pool.query(`SELECT s.id, s.ref, s.project_id, p.name AS project_name, s.status ${commercial ? ', s.contract_value' : ''} FROM subcontracts s JOIN projects p ON p.id = s.project_id WHERE s.vendor_id = $1 ORDER BY s.id DESC LIMIT 50`, [id])).rows;
    if (!commercial) return out;
    out.quotations = (await pool.query(`SELECT q.id, q.quote_no, q.project_id, p.name AS project_name, q.status, q.quote_date::text AS quote_date, q.grand_total FROM quotations q JOIN projects p ON p.id = q.project_id WHERE q.vendor_id = $1 ORDER BY q.id DESC LIMIT 50`, [id])).rows;
    out.purchase_orders = (await pool.query(
        `SELECT o.id, o.po_no, o.project_id, p.name AS project_name, o.status, o.grand_total ${money ? ", COALESCE((SELECT SUM(amount) FROM purchase_order_payments WHERE purchase_order_id = o.id), 0) AS paid_total" : ''}
           FROM purchase_orders o JOIN projects p ON p.id = o.project_id WHERE o.vendor_id = $1 ORDER BY o.id DESC LIMIT 50`, [id])).rows;
    out.projects = [...new Map([...out.quotations, ...out.purchase_orders, ...out.subcontracts].map((r) => [r.project_id, { id: r.project_id, name: r.project_name }])).values()];
    if (money) {
        const issued = out.purchase_orders.filter((o) => o.status === 'issued');
        const sum = (rows, k) => rows.reduce((n, r) => n + Math.round(Number(r[k]) * 100), 0) / 100;
        out.totals = { issued_po_total: sum(issued, 'grand_total'), paid_total: sum(issued, 'paid_total'), outstanding: Math.round((sum(issued, 'grand_total') - sum(issued, 'paid_total')) * 100) / 100 };
    }
    return out;
}
