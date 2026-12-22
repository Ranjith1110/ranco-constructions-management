import pool from '../config/db.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import { canApprove, canProcure, loadProject } from './projectAccess.js';
import * as audit from './auditService.js';
import { nextNumber } from './documentNumbers.js';
import { insuranceStatus } from './vendorService.js';
import * as projectModel from '../models/projectModel.js';
import * as v from './projectValidation.js';

// Bid packages: an internal bidding round. Invited vendors' quotations are recorded by staff (no vendor portal yet) and compared
// side by side. NOTHING is awarded automatically, not even the lowest price: the award is a deliberate, audited decision.
// Permissions: read = project read; create / edit / close / cancel = canProcure; AWARD = canApprove (admin only, no wider
// approval authority has been defined).

const bad = (status, message, code) => new HttpError(status, message, code);
const LABELS = { title: 'Title', scope: 'Scope', deadline: 'Submission deadline', status: 'Status', award_note: 'Award note', awarded_quotation_id: 'Awarded quotation' };
const HEAD = `b.id, b.bid_no, b.project_id, b.title, b.scope, b.items, b.deadline::text AS deadline, b.status, b.awarded_quotation_id, b.awarded_at, b.award_note, b.version, b.created_at,
    (SELECT COUNT(*)::int FROM bid_package_vendors bv WHERE bv.bid_package_id = b.id) AS vendor_count,
    (SELECT COUNT(*)::int FROM quotations q WHERE q.bid_package_id = b.id AND q.status <> 'cancelled') AS quotation_count`;

function parseItems(raw) {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw) || raw.length > 200) throw bad(400, 'Items must be a list of at most 200 entries');
    return raw.map((it, i) => ({
        description: v.text(it?.description, `Item ${i + 1} description`, { max: 500, required: true }),
        unit: v.text(it?.unit, `Item ${i + 1} unit`, { max: 30 }),
        quantity: it?.quantity === undefined || it?.quantity === '' ? null : (() => { const n = Number(it.quantity); if (!(n > 0)) throw bad(400, `Item ${i + 1} quantity must be greater than zero`); return n; })(),
    }));
}

export async function list(user, projectId) {
    await loadProject(pool, user, projectId, 'read');
    const rows = (await pool.query(`SELECT ${HEAD} FROM bid_packages b WHERE b.project_id = $1 ORDER BY b.id DESC LIMIT 200`, [projectId])).rows;
    return { bid_packages: rows, can_manage: canProcure(user), can_award: canApprove(user) };
}

async function load(db, projectId, id, lock = false) {
    return (await db.query(`SELECT ${HEAD} FROM bid_packages b WHERE b.id = $1 AND b.project_id = $2 ${lock ? 'FOR UPDATE OF b' : ''}`, [id, projectId])).rows[0];
}

/** Package details plus the comparison of every non-cancelled quotation recorded against it. */
export async function getOne(user, projectId, id) {
    await loadProject(pool, user, projectId, 'read');
    const bid = await load(pool, projectId, id);
    if (!bid) throw bad(404, 'Bid package not found');
    const vendors = (await pool.query('SELECT vn.id, vn.name, vn.status, vn.insurance_expiry::text AS insurance_expiry FROM bid_package_vendors bv JOIN vendors vn ON vn.id = bv.vendor_id WHERE bv.bid_package_id = $1 ORDER BY lower(vn.name)', [id])).rows
        .map((r) => ({ ...r, insurance_status: insuranceStatus(r.insurance_expiry) }));
    const quotes = (await pool.query(
        `SELECT q.id, q.quote_no, q.vendor_id, vn.name AS vendor_name, q.status, q.subtotal, q.discount_total, q.tax_total, q.grand_total, q.delivery_terms, q.payment_terms, q.valid_until::text AS valid_until, q.notes
           FROM quotations q JOIN vendors vn ON vn.id = q.vendor_id WHERE q.bid_package_id = $1 AND q.status <> 'cancelled' ORDER BY q.grand_total, q.id`, [id])).rows;
    // The lowest total is only flagged for information; choosing it (or any other) is the award decision.
    const lowest = quotes.length ? Math.min(...quotes.map((q) => Number(q.grand_total))) : null;
    return { bid_package: bid, vendors, comparison: quotes.map((q) => ({ ...q, is_lowest: lowest !== null && Number(q.grand_total) === lowest, is_awarded: q.id === bid.awarded_quotation_id })), can_manage: canProcure(user), can_award: canApprove(user) };
}

export async function create(actor, projectId, body, requestKey, ip) {
    await loadProject(pool, actor, projectId, 'procure');
    v.requireBody(body);
    const key = v.requestKey(requestKey);
    const title = v.text(body.title, 'Title', { max: 200, required: true });
    const scope = v.text(body.scope, 'Scope', { max: 4000 });
    const deadline = v.date(body.deadline, 'Submission deadline');
    if (deadline && deadline < v.today()) throw bad(400, 'The submission deadline cannot be in the past');
    const items = parseItems(body.items);
    const vendorIds = [...new Set((Array.isArray(body.vendor_ids) ? body.vendor_ids : []).map((x) => v.id(Number(x), 'Vendor')))];
    if (!vendorIds.length) throw bad(400, 'Invite at least one vendor');
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
        if (key) { const dup = (await db.query('SELECT id FROM bid_packages WHERE project_id = $1 AND client_request_id = $2', [projectId, key])).rows[0]; if (dup) return { created: false, bid_package: await load(db, projectId, dup.id) }; }
        const eligible = (await db.query("SELECT id FROM vendors WHERE id = ANY($1::int[]) AND status = 'active'", [vendorIds])).rows.map((r) => r.id);
        if (eligible.length !== vendorIds.length) throw bad(422, 'Only active vendors can be invited', 'VENDOR_NOT_ACTIVE');
        const bidNo = await nextNumber(db, 'bid_package');
        const id = (await db.query('INSERT INTO bid_packages (bid_no, project_id, title, scope, items, deadline, created_by, client_request_id) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8) RETURNING id', [bidNo, projectId, title, scope, JSON.stringify(items), deadline, actor.id, key ?? null])).rows[0].id;
        for (const vid of vendorIds) await db.query('INSERT INTO bid_package_vendors (bid_package_id, vendor_id) VALUES ($1,$2)', [id, vid]);
        await audit.record(db, { actor, module: 'procurement', action: 'created', entityType: 'bid_package', entityId: id, entityLabel: `${bidNo} ${title}`, projectId, summary: `Created bid package ${bidNo} inviting ${vendorIds.length} vendor${vendorIds.length === 1 ? '' : 's'}`, after: { title, scope, deadline }, labels: LABELS, ip });
        return { created: true, bid_package: await load(db, projectId, id) };
    });
}

export async function update(actor, projectId, id, body, ip) {
    await loadProject(pool, actor, projectId, 'procure');
    v.requireBody(body);
    return withTransaction(async (db) => {
        const cur = await load(db, projectId, id, true);
        if (!cur) throw bad(404, 'Bid package not found');
        const expected = v.version(body);
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        if (cur.status !== 'open') throw bad(422, 'Only an open bid package can be edited', 'NOT_OPEN');
        const f = {};
        if (body.title !== undefined) f.title = v.text(body.title, 'Title', { max: 200, required: true });
        if (body.scope !== undefined) f.scope = v.text(body.scope, 'Scope', { max: 4000 });
        if (body.deadline !== undefined) f.deadline = v.date(body.deadline, 'Submission deadline');
        if (body.items !== undefined) f.items = JSON.stringify(parseItems(body.items));
        const entries = Object.entries(f);
        if (!entries.length) throw bad(400, 'Nothing to update');
        await db.query(`UPDATE bid_packages SET ${entries.map(([k], i) => `${k} = $${i + 2}${k === 'items' ? '::jsonb' : ''}`).join(', ')}, version = version + 1, updated_at = clock_timestamp() WHERE id = $1`, [id, ...entries.map(([, x]) => x)]);
        const row = await load(db, projectId, id);
        await audit.record(db, { actor, module: 'procurement', action: 'updated', entityType: 'bid_package', entityId: id, entityLabel: `${row.bid_no} ${row.title}`, projectId, summary: `Updated bid package ${row.bid_no}`, before: { title: cur.title, scope: cur.scope, deadline: cur.deadline }, after: { title: row.title, scope: row.scope, deadline: row.deadline }, labels: LABELS, ip });
        return { bid_package: row };
    });
}

async function close(actor, projectId, id, to, body, ip) {
    await loadProject(pool, actor, projectId, 'procure');
    return withTransaction(async (db) => {
        const cur = await load(db, projectId, id, true);
        if (!cur) throw bad(404, 'Bid package not found');
        if (cur.status === to) return { bid_package: cur, changed: false };
        if (cur.status !== 'open' && !(to === 'cancelled' && cur.status === 'closed')) throw bad(422, `A ${cur.status} bid package cannot be ${to}`, 'INVALID_TRANSITION');
        await db.query('UPDATE bid_packages SET status = $2, version = version + 1, updated_at = clock_timestamp() WHERE id = $1', [id, to]);
        await audit.record(db, { actor, module: 'procurement', action: to === 'cancelled' ? 'cancelled' : 'status_changed', entityType: 'bid_package', entityId: id, entityLabel: `${cur.bid_no} ${cur.title}`, projectId, summary: `Marked bid package ${cur.bid_no} as ${to}`, before: { status: cur.status }, after: { status: to }, labels: LABELS, ip });
        return { bid_package: await load(db, projectId, id), changed: true };
    });
}
export const closeBid = (actor, projectId, id, body, ip) => close(actor, projectId, id, 'closed', body, ip);
export const cancelBid = (actor, projectId, id, body, ip) => close(actor, projectId, id, 'cancelled', body, ip);

/** The award decision. Links the chosen quotation to the procurement process by approving it, ready for conversion to a purchase order. */
export async function award(actor, projectId, id, body, ip) {
    await loadProject(pool, actor, projectId, 'approve');
    v.requireBody(body);
    const quotationId = v.id(Number(body.quotation_id), 'Quotation');
    const note = v.text(body.note, 'Award note', { max: 2000, required: true });
    return withTransaction(async (db) => {
        const cur = await load(db, projectId, id, true);
        if (!cur) throw bad(404, 'Bid package not found');
        const expected = v.version(body);
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        if (cur.status === 'awarded') { if (cur.awarded_quotation_id === quotationId) return { bid_package: cur, changed: false }; throw bad(409, 'This bid package has already been awarded', 'ALREADY_AWARDED'); }
        if (!['open', 'closed'].includes(cur.status)) throw bad(422, 'A cancelled bid package cannot be awarded', 'INVALID_TRANSITION');
        const q = (await db.query('SELECT id, quote_no, status, vendor_id, valid_until::text AS valid_until FROM quotations WHERE id = $1 AND bid_package_id = $2 FOR UPDATE', [quotationId, id])).rows[0];
        if (!q) throw bad(400, 'That quotation does not belong to this bid package');
        if (['cancelled', 'rejected', 'converted'].includes(q.status)) throw bad(422, `A ${q.status} quotation cannot be awarded`, 'INVALID_QUOTATION');
        if (q.valid_until && q.valid_until < v.today()) throw bad(422, 'That quotation has expired', 'QUOTATION_EXPIRED');
        if ((await db.query('SELECT status FROM vendors WHERE id = $1', [q.vendor_id])).rows[0].status !== 'active') throw bad(422, 'The vendor is not active', 'VENDOR_NOT_ACTIVE');
        await db.query("UPDATE bid_packages SET status = 'awarded', awarded_quotation_id = $2, awarded_by = $3, awarded_at = clock_timestamp(), award_note = $4, version = version + 1, updated_at = clock_timestamp() WHERE id = $1", [id, quotationId, actor.id, note]);
        if (q.status !== 'approved') await db.query("UPDATE quotations SET status = 'approved', reviewed_by = $2, reviewed_at = clock_timestamp(), review_note = COALESCE(review_note, 'Approved by bid award'), version = version + 1, updated_at = clock_timestamp() WHERE id = $1", [quotationId, actor.id]);
        await audit.record(db, { actor, module: 'procurement', action: 'awarded', entityType: 'bid_package', entityId: id, entityLabel: `${cur.bid_no} ${cur.title}`, projectId, summary: `Awarded bid package ${cur.bid_no} to quotation ${q.quote_no}`, before: { status: cur.status }, after: { status: 'awarded', awarded_quotation_id: quotationId, award_note: note }, labels: LABELS, ip });
        return { bid_package: await load(db, projectId, id), changed: true };
    });
}
