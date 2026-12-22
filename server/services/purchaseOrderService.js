import pool from '../config/db.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import { PAYMENT_MODES } from '../utils/projectConstants.js';
import { canPay, canProcure, canViewFinance, loadProject } from './projectAccess.js';
import * as audit from './auditService.js';
import { nextNumber } from './documentNumbers.js';
import { paise, postTransaction } from './financeLedger.js';
import { companyLogoForPdf, getCompany } from './companyService.js';
import { buildPdf } from '../utils/simplePdf.js';
import { isEmailEnabled, safeAddress, sendMail } from './emailService.js';
import * as projectModel from '../models/projectModel.js';
import * as v from './projectValidation.js';

// Purchase orders and vendor payments.
//   Commitment vs cash: an ISSUED purchase order is a COMMITMENT (an obligation); only a recorded payment is cash out. A payment
//   creates exactly one ledger DEBIT (category 'vendor', source 'po_payment'); the PO itself never touches the ledger, so a PO and
//   its payments are never counted as two expenses.
//   Outstanding = grand_total - SUM(payments) of that PO (derived, never stored).
// Permissions (existing helpers): read = project 'read'; convert / edit draft / issue / cancel / share = canProcure;
//   record payment = canPay (admin, accountant, like every other payment); payment history and balances = canViewFinance or canProcure.
// A conversion is atomic and idempotent: the quotation row is locked, a unique index allows only one PO per quotation.

const bad = (status, message, code) => new HttpError(status, message, code);
const money = (n) => Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const HEAD = `o.id, o.po_no, o.project_id, p.name AS project_name, o.vendor_id, vn.name AS vendor_name, o.quotation_id, qt.quote_no AS quotation_no, o.status, o.issue_date::text AS issue_date,
    o.subtotal, o.discount_total, o.tax_total, o.grand_total, o.payment_terms, o.delivery_terms, o.notes, o.issued_at, o.cancelled_at, o.cancel_reason, o.version, o.created_at,
    COALESCE((SELECT SUM(amount) FROM purchase_order_payments WHERE purchase_order_id = o.id), 0) AS paid_total`;
const FROM = 'FROM purchase_orders o JOIN projects p ON p.id = o.project_id JOIN vendors vn ON vn.id = o.vendor_id LEFT JOIN quotations qt ON qt.id = o.quotation_id';
const LABELS = { status: 'Status', payment_terms: 'Payment terms', delivery_terms: 'Delivery terms', notes: 'Notes', grand_total: 'Total', cancel_reason: 'Cancellation reason' };

const present = (r) => {
    const total = paise(r.grand_total);
    const paid = paise(r.paid_total);
    return { ...r, paid_total: paid / 100, outstanding: Math.max(0, total - paid) / 100, payment_status: paid === 0 ? 'unpaid' : paid >= total ? 'paid' : 'partial' };
};
async function lines(db, id) {
    return (await db.query('SELECT line_no, description, unit, quantity, unit_price, discount_pct, tax_rate, line_gross, line_discount, line_tax, line_total FROM purchase_order_items WHERE purchase_order_id = $1 ORDER BY line_no', [id])).rows;
}
async function fetch(db, projectId, id, lock = false) {
    if (lock) { const locked = (await db.query('SELECT id FROM purchase_orders WHERE id = $1 AND project_id = $2 FOR UPDATE', [id, projectId])).rows[0]; if (!locked) return undefined; }
    return (await db.query(`SELECT ${HEAD} ${FROM} WHERE o.id = $1 AND o.project_id = $2`, [id, projectId])).rows[0];
}
const showMoney = (user) => canViewFinance(user) || canProcure(user);

export async function list(user, projectId, query) {
    await loadProject(pool, user, projectId, 'read');
    const values = [projectId];
    let where = 'WHERE o.project_id = $1';
    if (query.status) { values.push(v.oneOf(query.status, 'Status', ['draft', 'issued', 'cancelled'])); where += ` AND o.status = $${values.length}`; }
    const rows = (await pool.query(`SELECT ${HEAD} ${FROM} ${where} ORDER BY o.id DESC LIMIT 200`, values)).rows;
    return { purchase_orders: rows.map(present), can_manage: canProcure(user), can_pay: canPay(user) };
}

export async function getOne(user, projectId, id) {
    await loadProject(pool, user, projectId, 'read');
    const row = await fetch(pool, projectId, id);
    if (!row) throw bad(404, 'Purchase order not found');
    const payments = showMoney(user) ? (await pool.query('SELECT id, payment_type, amount, paid_on::text AS paid_on, payment_mode, reference, notes, voucher_no, recorded_by, created_at FROM purchase_order_payments WHERE purchase_order_id = $1 ORDER BY id', [id])).rows : [];
    return { purchase_order: present(row), items: await lines(pool, id), payments, can_manage: canProcure(user), can_pay: canPay(user) };
}

/** Atomic quotation -> PO conversion. Safe to repeat or to run concurrently: the second caller receives the existing PO. */
export async function convert(actor, projectId, quotationId, body, ip) {
    await loadProject(pool, actor, projectId, 'procure');
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
        const q = (await db.query('SELECT *, valid_until::text AS valid_text FROM quotations WHERE id = $1 AND project_id = $2 FOR UPDATE', [quotationId, projectId])).rows[0];
        if (!q) throw bad(404, 'Quotation not found');
        const existing = (await db.query('SELECT id FROM purchase_orders WHERE quotation_id = $1', [quotationId])).rows[0];
        if (existing) return { created: false, ...(await getOneDb(db, projectId, existing.id)) };
        if (q.status !== 'approved') throw bad(422, 'Only an approved quotation can be converted to a purchase order', 'NOT_APPROVED');
        if (q.valid_text && q.valid_text < v.today()) throw bad(422, 'This quotation has expired', 'QUOTATION_EXPIRED');
        if (q.bid_package_id) {
            const bid = (await db.query('SELECT status, awarded_quotation_id FROM bid_packages WHERE id = $1', [q.bid_package_id])).rows[0];
            if (bid?.status !== 'awarded' || bid.awarded_quotation_id !== quotationId) throw bad(422, 'Only the awarded quotation of a bid package can be converted', 'NOT_AWARDED');
        }
        const vendor = (await db.query('SELECT status FROM vendors WHERE id = $1', [q.vendor_id])).rows[0];
        if (vendor.status !== 'active') throw bad(422, 'The vendor is not active', 'VENDOR_NOT_ACTIVE');
        const terms = { payment_terms: v.text(body?.payment_terms, 'Payment terms', { max: 2000 }) ?? q.payment_terms, delivery_terms: v.text(body?.delivery_terms, 'Delivery terms', { max: 2000 }) ?? q.delivery_terms, notes: v.text(body?.notes, 'Notes', { max: 4000 }) ?? q.notes };
        const id = (await db.query(
            `INSERT INTO purchase_orders (project_id, vendor_id, quotation_id, subtotal, discount_total, tax_total, grand_total, payment_terms, delivery_terms, notes, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
            [projectId, q.vendor_id, quotationId, q.subtotal, q.discount_total, q.tax_total, q.grand_total, terms.payment_terms, terms.delivery_terms, terms.notes, actor.id])).rows[0].id;
        // Line snapshots: copied values, so the PO is unaffected by later catalog or quotation changes.
        await db.query(
            `INSERT INTO purchase_order_items (purchase_order_id, line_no, product_id, description, unit, quantity, unit_price, discount_pct, tax_rate, line_gross, line_discount, line_tax, line_total)
             SELECT $1, line_no, product_id, description, unit, quantity, unit_price, discount_pct, tax_rate, line_gross, line_discount, line_tax, line_total FROM quotation_items WHERE quotation_id = $2`, [id, quotationId]);
        await db.query("UPDATE quotations SET status = 'converted', version = version + 1, updated_at = clock_timestamp() WHERE id = $1", [quotationId]);
        await audit.record(db, { actor, module: 'procurement', action: 'converted', entityType: 'quotation', entityId: quotationId, entityLabel: q.quote_no, projectId, summary: `Converted quotation ${q.quote_no} to a draft purchase order`, before: { status: 'approved' }, after: { status: 'converted' }, labels: LABELS, metadata: { purchase_order_id: id }, ip });
        await audit.record(db, { actor, module: 'procurement', action: 'created', entityType: 'purchase_order', entityId: id, entityLabel: `Draft PO from ${q.quote_no}`, projectId, summary: `Created a draft purchase order from quotation ${q.quote_no}`, after: { grand_total: q.grand_total }, labels: LABELS, ip });
        return { created: true, ...(await getOneDb(db, projectId, id)) };
    });
}
async function getOneDb(db, projectId, id) { return { purchase_order: present(await fetch(db, projectId, id)), items: await lines(db, id) }; }

export async function update(actor, projectId, id, body, ip) {
    await loadProject(pool, actor, projectId, 'procure');
    v.requireBody(body);
    return withTransaction(async (db) => {
        const cur = await fetch(db, projectId, id, true);
        if (!cur) throw bad(404, 'Purchase order not found');
        const expected = v.version(body);
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        if (cur.status !== 'draft') throw bad(422, 'Only a draft purchase order can be edited', 'NOT_EDITABLE');
        const f = {};
        if (body.payment_terms !== undefined) f.payment_terms = v.text(body.payment_terms, 'Payment terms', { max: 2000 });
        if (body.delivery_terms !== undefined) f.delivery_terms = v.text(body.delivery_terms, 'Delivery terms', { max: 2000 });
        if (body.notes !== undefined) f.notes = v.text(body.notes, 'Notes', { max: 4000 });
        const entries = Object.entries(f);
        if (!entries.length) throw bad(400, 'Nothing to update');
        await db.query(`UPDATE purchase_orders SET ${entries.map(([k], i) => `${k} = $${i + 2}`).join(', ')}, version = version + 1, updated_at = clock_timestamp() WHERE id = $1`, [id, ...entries.map(([, x]) => x)]);
        const row = await fetch(db, projectId, id);
        await audit.record(db, { actor, module: 'procurement', action: 'updated', entityType: 'purchase_order', entityId: id, entityLabel: `Draft PO #${id}`, projectId, summary: 'Edited a draft purchase order', before: cur, after: row, labels: LABELS, ip });
        return await getOneDb(db, projectId, id);
    });
}

export async function issue(actor, projectId, id, body, ip) {
    await loadProject(pool, actor, projectId, 'procure');
    return withTransaction(async (db) => {
        const cur = await fetch(db, projectId, id, true);
        if (!cur) throw bad(404, 'Purchase order not found');
        const expected = v.version(body ?? {});
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        if (cur.status === 'issued') return { issued: false, ...(await getOneDb(db, projectId, id)) };
        if (cur.status !== 'draft') throw bad(422, 'A cancelled purchase order cannot be issued', 'INVALID_STATE');
        const vendor = (await db.query('SELECT name, vendor_type, contact_person, phone, email, address, tax_id, status FROM vendors WHERE id = $1', [cur.vendor_id])).rows[0];
        if (vendor.status !== 'active') throw bad(422, 'The vendor is not active, so the order cannot be issued', 'VENDOR_NOT_ACTIVE');
        const company = await getCompany(db);
        const date = v.today();
        const poNo = await nextNumber(db, 'purchase_order', date);
        await db.query(`UPDATE purchase_orders SET status = 'issued', po_no = $2, issue_date = $3, company_snapshot = $4, vendor_snapshot = $5, issued_by = $6, issued_at = clock_timestamp(), version = version + 1, updated_at = clock_timestamp() WHERE id = $1`,
            [id, poNo, date, JSON.stringify(company ?? {}), JSON.stringify(vendor), actor.id]);
        await audit.record(db, { actor, module: 'procurement', action: 'issued', entityType: 'purchase_order', entityId: id, entityLabel: poNo, projectId, summary: `Issued purchase order ${poNo} to ${cur.vendor_name} (a commitment, not a payment)`, before: { status: 'draft' }, after: { status: 'issued', grand_total: cur.grand_total }, labels: LABELS, ip });
        return { issued: true, ...(await getOneDb(db, projectId, id)) };
    });
}

export async function cancel(actor, projectId, id, body, ip) {
    await loadProject(pool, actor, projectId, 'procure');
    const reason = v.text(body?.reason, 'Reason', { max: 1000, required: true });
    return withTransaction(async (db) => {
        const cur = await fetch(db, projectId, id, true);
        if (!cur) throw bad(404, 'Purchase order not found');
        if (cur.status === 'cancelled') return { cancelled: false, ...(await getOneDb(db, projectId, id)) };
        if (paise(cur.paid_total) > 0) throw bad(422, 'Payments have been recorded against this purchase order, so it cannot be cancelled', 'HAS_PAYMENTS');
        await db.query("UPDATE purchase_orders SET status = 'cancelled', cancelled_by = $2, cancelled_at = clock_timestamp(), cancel_reason = $3, version = version + 1, updated_at = clock_timestamp() WHERE id = $1", [id, actor.id, reason]);
        await audit.record(db, { actor, module: 'procurement', action: 'cancelled', entityType: 'purchase_order', entityId: id, entityLabel: cur.po_no ?? `Draft PO #${id}`, projectId, summary: `Cancelled purchase order ${cur.po_no ?? `#${id}`}`, before: { status: cur.status }, after: { status: 'cancelled', cancel_reason: reason }, labels: LABELS, ip });
        return { cancelled: true, ...(await getOneDb(db, projectId, id)) };
    });
}

// ---- vendor payments --------------------------------------------------------------------------------------------------

export async function listPayments(user, projectId, id) {
    await loadProject(pool, user, projectId, 'read');
    if (!showMoney(user)) throw bad(403, 'You do not have permission to view vendor payments');
    return getOne(user, projectId, id);
}

export async function recordPayment(actor, projectId, id, body, requestKey, ip) {
    await loadProject(pool, actor, projectId, 'pay');
    v.requireBody(body);
    const key = v.requestKey(requestKey);
    const type = v.oneOf(body.payment_type, 'Payment type', ['advance', 'partial', 'full']);
    const paidOn = v.date(body.paid_on ?? v.today(), 'Payment date');
    if (paidOn > v.today()) throw bad(400, 'Payment date cannot be in the future');
    const mode = v.oneOf(body.payment_mode, 'Payment method', PAYMENT_MODES);
    const reference = v.text(body.reference, 'Reference number', { max: 100 });
    const notes = v.text(body.notes, 'Notes', { max: 2000 });
    const requested = type === 'full' || body.amount === undefined || body.amount === '' ? null : v.money(body.amount, 'Amount');
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
        const cur = await fetch(db, projectId, id, true);
        if (!cur) throw bad(404, 'Purchase order not found');
        if (key) {
            const dup = (await db.query('SELECT id FROM purchase_order_payments WHERE purchase_order_id = $1 AND client_request_id = $2', [id, key])).rows[0];
            if (dup) return { created: false, payment_id: dup.id, ...(await getOneDb(db, projectId, id)) };
        }
        if (cur.status !== 'issued') throw bad(422, cur.status === 'draft' ? 'Issue the purchase order before recording payments' : 'This purchase order is cancelled', 'NOT_PAYABLE');
        // Remaining is computed here, inside the transaction, under the PO row lock, from the payments that really exist.
        const remaining = paise(cur.grand_total) - paise(cur.paid_total);
        if (remaining <= 0) throw bad(422, 'This purchase order is already fully paid', 'NOTHING_DUE');
        const pay = type === 'full' ? remaining : paise(requested ?? 0);
        if (!(pay > 0)) throw bad(400, 'Amount must be greater than zero');
        if (pay > remaining) throw bad(422, `The amount exceeds the outstanding balance of ₹${money(remaining / 100)}`, 'EXCEEDS_OUTSTANDING');
        if (type === 'advance' && pay === remaining && paise(cur.paid_total) > 0) throw bad(422, 'Use a partial or full payment to settle the remaining balance', 'NOT_AN_ADVANCE');
        const amount = pay / 100;
        const { rows } = await db.query(
            `INSERT INTO purchase_order_payments (purchase_order_id, project_id, payment_type, amount, paid_on, payment_mode, reference, notes, recorded_by, client_request_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [id, projectId, type, amount, paidOn, mode, reference, notes, actor.id, key ?? null]);
        const entry = await postTransaction(db, {
            projectId, direction: 'DEBIT', category: 'vendor', amount, date: paidOn, sourceModule: 'po_payment', sourceId: rows[0].id,
            description: `Vendor ${type} payment · ${cur.po_no} · ${cur.vendor_name}`, paymentMode: mode, reference, party: cur.vendor_name, actorId: actor.id,
        });
        await db.query('UPDATE purchase_order_payments SET voucher_no = $2 WHERE id = $1', [rows[0].id, entry.voucher_no]);
        await audit.record(db, { actor, module: 'procurement', action: 'paid', entityType: 'po_payment', entityId: rows[0].id, entityLabel: `${cur.po_no} payment`, projectId, summary: `Recorded a ${type} payment of ₹${money(amount)} on ${cur.po_no}`, after: { amount, payment_type: type, payment_mode: mode, reference, voucher_no: entry.voucher_no }, labels: { amount: 'Amount', payment_type: 'Payment type', payment_mode: 'Payment method', reference: 'Reference number', voucher_no: 'Voucher' }, metadata: { purchase_order_id: id }, ip });
        return { created: true, payment_id: rows[0].id, voucher_no: entry.voucher_no, ...(await getOneDb(db, projectId, id)) };
    });
}

// ---- documents --------------------------------------------------------------------------------------------------------

async function context(user, projectId, id) {
    await loadProject(pool, user, projectId, 'read');
    const row = (await pool.query(`SELECT ${HEAD}, o.company_snapshot, o.vendor_snapshot ${FROM} WHERE o.id = $1 AND o.project_id = $2`, [id, projectId])).rows[0];
    if (!row) throw bad(404, 'Purchase order not found');
    // Issued orders print from the snapshots taken at issue; drafts use the live company profile and vendor.
    const company = row.status === 'draft' ? (await getCompany()) ?? {} : row.company_snapshot ?? {};
    const vendor = row.vendor_snapshot ?? (await pool.query('SELECT name, contact_person, phone, email, address, tax_id FROM vendors WHERE id = $1', [row.vendor_id])).rows[0];
    return { po: present(row), items: await lines(pool, id), company, vendor };
}

export async function buildPoPdf(user, projectId, id) {
    const { po, items, company, vendor } = await context(user, projectId, id);
    const head = [company.legal_name ?? '(company name not set)', [company.address, company.city, company.state, company.postal_code].filter(Boolean).join(', '), [company.phone, company.email].filter(Boolean).join(' | '), company.gstin ? `GSTIN: ${company.gstin}` : ''].filter(Boolean);
    const pdf = buildPdf({
        logo: await companyLogoForPdf(company),
        title: po.status === 'draft' ? 'DRAFT PURCHASE ORDER' : po.status === 'cancelled' ? 'PURCHASE ORDER - CANCELLED' : 'PURCHASE ORDER',
        subtitle: head,
        sections: [
            { heading: 'Order details', lines: [`PO number: ${po.po_no ?? 'Draft (not numbered)'}`, `Issue date: ${po.issue_date ?? '-'}`, `Quotation reference: ${po.quotation_no ?? '-'}`, `Project: ${po.project_name}`] },
            { heading: 'Vendor', lines: [vendor.name, vendor.contact_person, [vendor.phone, vendor.email].filter(Boolean).join(' | '), vendor.address, vendor.tax_id ? `Tax ID: ${vendor.tax_id}` : ''].filter(Boolean) },
            { heading: 'Items', table: { columns: [{ title: '#', width: 1 }, { title: 'Description', width: 6 }, { title: 'Unit', width: 1.5 }, { title: 'Qty', width: 1.5, align: 'right' }, { title: 'Rate', width: 2.2, align: 'right' }, { title: 'Disc %', width: 1.3, align: 'right' }, { title: 'Tax %', width: 1.3, align: 'right' }, { title: 'Total', width: 2.6, align: 'right' }],
                rows: items.map((it) => [String(it.line_no), it.description, it.unit, String(it.quantity), money(it.unit_price), String(it.discount_pct), String(it.tax_rate), money(it.line_total)]) } },
            { heading: 'Summary', lines: [`Subtotal: Rs. ${money(po.subtotal)}`, `Discount: Rs. ${money(po.discount_total)}`, `Tax: Rs. ${money(po.tax_total)}`, `Grand total: Rs. ${money(po.grand_total)}`] },
            ...((po.payment_terms || po.delivery_terms || po.notes) ? [{ heading: 'Terms', lines: [po.payment_terms && `Payment terms: ${po.payment_terms}`, po.delivery_terms && `Delivery terms: ${po.delivery_terms}`, po.notes && `Notes: ${po.notes}`].filter(Boolean).flatMap((l) => String(l).split(/\r?\n/)) }] : []),
        ],
    });
    return { buffer: pdf, filename: `${po.po_no ?? `draft-po-${po.id}`}.pdf` };
}

export async function emailPreview(user, projectId, id) {
    const { po, vendor } = await context(user, projectId, id);
    if (po.status !== 'issued') throw bad(409, 'Only an issued purchase order can be emailed', 'NOT_ISSUED');
    return { recipient: safeAddress(vendor.email), vendor_name: vendor.name, po_no: po.po_no, email_enabled: isEmailEnabled(), attachment: `${po.po_no}.pdf` };
}

/** Sends the PO PDF to the vendor's email ON RECORD; the caller must repeat that address to confirm. "Accepted" is not "delivered". */
export async function sendEmail(actor, projectId, id, body, ip) {
    await loadProject(pool, actor, projectId, 'procure');
    const preview = await emailPreview(actor, projectId, id);
    if (!preview.recipient) throw bad(422, 'This vendor has no valid email address on record', 'NO_RECIPIENT');
    if (body?.confirm_recipient !== preview.recipient) throw bad(400, 'Confirm the recipient address shown before sending', 'CONFIRM_REQUIRED');
    if (!preview.email_enabled) throw bad(424, 'Email is not configured on this server', 'EMAIL_DISABLED');
    const company = (await getCompany()) ?? {};
    const pdf = await buildPoPdf(actor, projectId, id);
    const name = company.legal_name || 'Ranco Construction Management';
    try {
        await sendMail({ to: preview.recipient, subject: `Purchase order ${preview.po_no} | ${name}`, text: `Dear ${preview.vendor_name},\n\nPlease find attached purchase order ${preview.po_no}.\n\nRegards,\n${name}`, attachments: [{ filename: pdf.filename, content: pdf.buffer, contentType: 'application/pdf' }], replyTo: company.email });
    } catch (error) {
        throw error instanceof HttpError ? error : bad(424, 'The email could not be sent. Nothing was delivered.', 'EMAIL_FAILED');
    }
    await audit.record(pool, { actor, module: 'procurement', action: 'emailed', entityType: 'purchase_order', entityId: id, entityLabel: preview.po_no, projectId, summary: `Emailed purchase order ${preview.po_no} to the vendor`, ip });
    return { accepted: true, recipient: preview.recipient, message: 'The mail server accepted the message. This is not a delivery guarantee.' };
}

/** Link-based WhatsApp sharing only: opening the link sends nothing. */
export async function whatsappLink(user, projectId, id) {
    const { po, vendor, company } = await context(user, projectId, id);
    if (po.status !== 'issued') throw bad(409, 'Only an issued purchase order can be shared', 'NOT_ISSUED');
    let digits = String(vendor.phone ?? '').replace(/\D/g, '');
    if (digits.length === 10) digits = `91${digits}`;
    if (digits.length < 11 || digits.length > 15) throw bad(422, 'This vendor has no valid phone number for WhatsApp', 'NO_PHONE');
    const text = [`Dear ${vendor.name},`, `Purchase order ${po.po_no} for project ${po.project_name} from ${company.legal_name ?? 'us'}.`, `Order value: Rs. ${money(po.grand_total)}`, 'The purchase order PDF will follow as an attachment.'].join('\n');
    return { url: `https://wa.me/${digits}?text=${encodeURIComponent(text)}`, message: text, note: 'Opening WhatsApp does not send anything. Attach the downloaded PDF and press send yourself.' };
}

