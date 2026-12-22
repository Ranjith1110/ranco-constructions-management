import pool from '../config/db.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import { canApprove, canProcure, loadProject } from './projectAccess.js';
import * as audit from './auditService.js';
import { nextNumber } from './documentNumbers.js';
import { buildLines, lineColumns } from './procurementLines.js';
import * as projectModel from '../models/projectModel.js';
import { insuranceStatus } from './vendorService.js';
import * as v from './projectValidation.js';

// Vendor quotations (a quotation RECEIVED from a vendor, entered internally; no vendor login exists yet).
//
// Lifecycle:  draft -> submitted -> under_review -> approved | rejected ; approved -> converted (by creating the purchase order)
//             draft | submitted | under_review | approved -> cancelled.   converted, rejected and cancelled are final.
// Permissions (existing helpers; nothing new invented):
//   read                         any internal role that can read the project (as the existing procurement page)
//   create / edit draft / submit / send to review / cancel / convert   canProcure (admin, project manager, procurement officer)
//   approve or reject            canApprove (admin only): no approval authority has been defined for anyone else, so it stays restricted
// Totals are computed here, in whole paise, from the lines; the browser's totals are never trusted.

const bad = (status, message, code) => new HttpError(status, message, code);
export const QUOTATION_STATUSES = Object.freeze(['draft', 'submitted', 'under_review', 'approved', 'rejected', 'converted', 'cancelled']);
const EDITABLE = ['draft'];
const HEAD = `q.id, q.quote_no, q.project_id, q.vendor_id, v.name AS vendor_name, v.status AS vendor_status, v.insurance_expiry::text AS vendor_insurance_expiry, q.bid_package_id,
    q.reference_no, q.quote_date::text AS quote_date, q.valid_until::text AS valid_until, q.phase_id, q.cost_code, q.status, q.subtotal, q.discount_total, q.tax_total, q.grand_total,
    q.delivery_terms, q.payment_terms, q.notes, q.review_note, q.reviewed_at, q.version, q.created_at, q.updated_at,
    (SELECT o.id FROM purchase_orders o WHERE o.quotation_id = q.id) AS purchase_order_id`;
const FROM = 'FROM quotations q JOIN vendors v ON v.id = q.vendor_id';
const LABELS = { status: 'Status', reference_no: 'Reference number', quote_date: 'Quotation date', valid_until: 'Valid until', cost_code: 'Cost code', delivery_terms: 'Delivery terms', payment_terms: 'Payment terms', notes: 'Notes', grand_total: 'Total', vendor_id: 'Vendor' };
const snap = (r) => ({ status: r.status, reference_no: r.reference_no, quote_date: r.quote_date, valid_until: r.valid_until, cost_code: r.cost_code, delivery_terms: r.delivery_terms, payment_terms: r.payment_terms, notes: r.notes, grand_total: r.grand_total, vendor_id: r.vendor_id });
const present = (r) => ({ ...r, vendor_insurance_status: insuranceStatus(r.vendor_insurance_expiry) });

async function items(db, id) {
    return (await db.query('SELECT line_no, product_id, description, unit, quantity, unit_price, discount_pct, tax_rate, line_gross, line_discount, line_tax, line_total FROM quotation_items WHERE quotation_id = $1 ORDER BY line_no', [id])).rows;
}
async function fetch(db, projectId, id, lock = false) {
    return (await db.query(`SELECT ${HEAD} ${FROM} WHERE q.id = $1 AND q.project_id = $2 ${lock ? 'FOR UPDATE OF q' : ''}`, [id, projectId])).rows[0];
}

export async function list(user, projectId, query) {
    await loadProject(pool, user, projectId, 'read');
    const values = [projectId];
    let where = 'WHERE q.project_id = $1';
    if (query.status) { values.push(v.oneOf(query.status, 'Status', QUOTATION_STATUSES)); where += ` AND q.status = $${values.length}`; }
    if (query.vendor_id) { values.push(v.id(Number(query.vendor_id), 'Vendor')); where += ` AND q.vendor_id = $${values.length}`; }
    if (query.search) { values.push(`%${projectModel.escapeLike(query.search)}%`); where += ` AND (q.quote_no ILIKE $${values.length} OR v.name ILIKE $${values.length} OR q.reference_no ILIKE $${values.length})`; }
    const rows = (await pool.query(`SELECT ${HEAD} ${FROM} ${where} ORDER BY q.id DESC LIMIT 200`, values)).rows;
    return { quotations: rows.map(present), can_manage: canProcure(user), can_approve: canApprove(user) };
}

export async function getOne(user, projectId, id) {
    await loadProject(pool, user, projectId, 'read');
    const row = await fetch(pool, projectId, id);
    if (!row) throw bad(404, 'Quotation not found');
    return { quotation: present(row), items: await items(pool, id), can_manage: canProcure(user), can_approve: canApprove(user) };
}

async function validateHeader(db, projectId, body, { partial }) {
    const f = {};
    if (!partial || body.vendor_id !== undefined) {
        f.vendor_id = v.id(Number(body.vendor_id), 'Vendor');
        const vendor = (await db.query('SELECT id, status FROM vendors WHERE id = $1', [f.vendor_id])).rows[0];
        if (!vendor) throw bad(400, 'Vendor not found');
        if (vendor.status !== 'active') throw bad(422, 'Quotations can only be recorded for active vendors', 'VENDOR_NOT_ACTIVE');
    }
    if (!partial || body.quote_date !== undefined) f.quote_date = v.date(body.quote_date ?? v.today(), 'Quotation date');
    if (!partial || body.valid_until !== undefined) f.valid_until = v.date(body.valid_until, 'Valid-until date');
    if (body.valid_until !== undefined || body.quote_date !== undefined) v.dateRange(f.quote_date ?? body.quote_date, f.valid_until, 'Valid-until date');
    if (!partial || body.reference_no !== undefined) f.reference_no = v.text(body.reference_no, 'Reference number', { max: 80 });
    if (!partial || body.cost_code !== undefined) f.cost_code = v.text(body.cost_code, 'Cost code', { max: 80 });
    if (!partial || body.delivery_terms !== undefined) f.delivery_terms = v.text(body.delivery_terms, 'Delivery terms', { max: 2000 });
    if (!partial || body.payment_terms !== undefined) f.payment_terms = v.text(body.payment_terms, 'Payment terms', { max: 2000 });
    if (!partial || body.notes !== undefined) f.notes = v.text(body.notes, 'Notes and terms', { max: 4000 });
    if (!partial || body.phase_id !== undefined) {
        f.phase_id = body.phase_id ? v.id(Number(body.phase_id), 'Phase') : null;
        if (f.phase_id && !await projectModel.getPhase(db, projectId, f.phase_id)) throw bad(400, 'The phase does not belong to this project');
    }
    return f;
}

export async function create(actor, projectId, body, requestKey, ip) {
    await loadProject(pool, actor, projectId, 'procure');
    v.requireBody(body);
    const key = v.requestKey(requestKey);
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
        if (key) {
            const dup = (await db.query('SELECT id FROM quotations WHERE project_id = $1 AND client_request_id = $2', [projectId, key])).rows[0];
            if (dup) return { created: false, ...(await getOneDb(db, projectId, dup.id)) };
        }
        const f = await validateHeader(db, projectId, body, { partial: false });
        let bidId = null;
        if (body.bid_package_id) {
            bidId = v.id(Number(body.bid_package_id), 'Bid package');
            const bid = (await db.query('SELECT status, deadline::text AS deadline FROM bid_packages WHERE id = $1 AND project_id = $2 FOR SHARE', [bidId, projectId])).rows[0];
            if (!bid) throw bad(400, 'Bid package not found in this project');
            if (bid.status !== 'open') throw bad(422, 'This bid package is no longer open for quotations', 'BID_CLOSED');
            if (bid.deadline && bid.deadline < v.today()) throw bad(422, 'The submission deadline of this bid package has passed', 'BID_DEADLINE_PASSED');
            if (!(await db.query('SELECT 1 FROM bid_package_vendors WHERE bid_package_id = $1 AND vendor_id = $2', [bidId, f.vendor_id])).rows[0]) throw bad(422, 'This vendor was not invited to the bid package', 'VENDOR_NOT_INVITED');
        }
        const { lines, totals } = await buildLines(db, body.items);
        const quoteNo = await nextNumber(db, 'quotation', f.quote_date);
        const id = (await db.query(
            `INSERT INTO quotations (quote_no, project_id, vendor_id, bid_package_id, reference_no, quote_date, valid_until, phase_id, cost_code, subtotal, discount_total, tax_total, grand_total,
                                     delivery_terms, payment_terms, notes, created_by, client_request_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
            [quoteNo, projectId, f.vendor_id, bidId, f.reference_no, f.quote_date, f.valid_until, f.phase_id, f.cost_code, totals.subtotal, totals.discount_total, totals.tax_total, totals.grand_total,
                f.delivery_terms, f.payment_terms, f.notes, actor.id, key ?? null])).rows[0].id;
        for (const l of lines) await db.query('INSERT INTO quotation_items (quotation_id, line_no, product_id, description, unit, quantity, unit_price, discount_pct, tax_rate, line_gross, line_discount, line_tax, line_total) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)', [id, ...lineColumns(l)]);
        const row = await fetch(db, projectId, id);
        await audit.record(db, { actor, module: 'procurement', action: 'created', entityType: 'quotation', entityId: id, entityLabel: quoteNo, projectId, summary: `Recorded quotation ${quoteNo} from ${row.vendor_name}`, after: snap(row), labels: LABELS, metadata: { lines: lines.length }, ip });
        return { created: true, quotation: present(row), items: await items(db, id) };
    });
}
async function getOneDb(db, projectId, id) { const row = await fetch(db, projectId, id); return { quotation: present(row), items: await items(db, id) }; }

export async function update(actor, projectId, id, body, ip) {
    await loadProject(pool, actor, projectId, 'procure');
    v.requireBody(body);
    return withTransaction(async (db) => {
        const cur = await fetch(db, projectId, id, true);
        if (!cur) throw bad(404, 'Quotation not found');
        const expected = v.version(body);
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        if (!EDITABLE.includes(cur.status)) throw bad(422, 'Only a draft quotation can be edited. Cancel it and record a new one instead.', 'NOT_EDITABLE');
        const f = await validateHeader(db, projectId, body, { partial: true });
        const sets = [];
        const vals = [];
        const put = (k, x) => { vals.push(x); sets.push(`${k} = $${vals.length + 1}`); };
        for (const [k, x] of Object.entries(f)) put(k, x);
        if (body.items !== undefined) {
            const { lines, totals } = await buildLines(db, body.items);
            await db.query('DELETE FROM quotation_items WHERE quotation_id = $1', [id]);
            for (const l of lines) await db.query('INSERT INTO quotation_items (quotation_id, line_no, product_id, description, unit, quantity, unit_price, discount_pct, tax_rate, line_gross, line_discount, line_tax, line_total) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)', [id, ...lineColumns(l)]);
            for (const [k, x] of Object.entries(totals)) put(k, x);
        }
        if (!sets.length) throw bad(400, 'Nothing to update');
        await db.query(`UPDATE quotations SET ${sets.join(', ')}, version = version + 1, updated_at = clock_timestamp() WHERE id = $1`, [id, ...vals]);
        const row = await fetch(db, projectId, id);
        await audit.record(db, { actor, module: 'procurement', action: 'updated', entityType: 'quotation', entityId: id, entityLabel: row.quote_no, projectId, summary: `Edited draft quotation ${row.quote_no}`, before: snap(cur), after: snap(row), labels: LABELS, ip });
        return { quotation: present(row), items: await items(db, id) };
    });
}

const TRANSITIONS = {
    submit: { from: ['draft'], to: 'submitted', who: 'procure', action: 'submitted', text: 'Submitted quotation {n} for review' },
    review: { from: ['submitted'], to: 'under_review', who: 'procure', action: 'reviewed', text: 'Started review of quotation {n}' },
    approve: { from: ['under_review'], to: 'approved', who: 'approve', action: 'approved', text: 'Approved quotation {n}' },
    reject: { from: ['submitted', 'under_review'], to: 'rejected', who: 'approve', action: 'rejected', text: 'Rejected quotation {n}' },
    cancel: { from: ['draft', 'submitted', 'under_review', 'approved'], to: 'cancelled', who: 'procure', action: 'cancelled', text: 'Cancelled quotation {n}' },
};

export async function transition(actor, projectId, id, name, body, ip) {
    const t = TRANSITIONS[name];
    if (!t) throw bad(404, 'Unknown action');
    await loadProject(pool, actor, projectId, t.who === 'approve' ? 'approve' : 'procure');
    const note = v.text(body?.note, 'Note', { max: 2000 });
    if (name === 'reject' && !note) throw bad(400, 'A reason is required to reject a quotation');
    return withTransaction(async (db) => {
        const cur = await fetch(db, projectId, id, true);
        if (!cur) throw bad(404, 'Quotation not found');
        const expected = v.version(body ?? {});
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        if (cur.status === t.to) return { changed: false, quotation: present(cur), items: await items(db, id) };
        if (!t.from.includes(cur.status)) throw bad(422, `A ${cur.status.replace('_', ' ')} quotation cannot be ${t.to.replace('_', ' ')}`, 'INVALID_TRANSITION');
        if (name === 'approve' && cur.valid_until && cur.valid_until < v.today()) throw bad(422, 'This quotation has expired and cannot be approved', 'QUOTATION_EXPIRED');
        if (name === 'approve' && cur.bid_package_id) {
            const bid = (await db.query('SELECT status, awarded_quotation_id FROM bid_packages WHERE id = $1', [cur.bid_package_id])).rows[0];
            if (bid?.status === 'awarded' && bid.awarded_quotation_id !== id) throw bad(422, 'Another quotation was awarded for this bid package', 'BID_AWARDED_ELSEWHERE');
        }
        await db.query('UPDATE quotations SET status = $2, review_note = COALESCE($3, review_note), reviewed_by = $4, reviewed_at = clock_timestamp(), version = version + 1, updated_at = clock_timestamp() WHERE id = $1', [id, t.to, note, actor.id]);
        const row = await fetch(db, projectId, id);
        await audit.record(db, { actor, module: 'procurement', action: t.action, entityType: 'quotation', entityId: id, entityLabel: row.quote_no, projectId, summary: t.text.replace('{n}', row.quote_no), before: { status: cur.status }, after: { status: row.status, review_note: note }, labels: { ...LABELS, review_note: 'Review note' }, ip });
        return { changed: true, quotation: present(row), items: await items(db, id) };
    });
}
