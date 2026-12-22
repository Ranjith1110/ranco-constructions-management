import pool from '../config/db.js';
import * as authModel from '../models/authModel.js';
import * as model from '../models/changeOrderModel.js';
import * as projectModel from '../models/projectModel.js';
import { openFile, saveFile, discardFiles, inspectUpload, isInlineMime, DOCUMENT_EXTENSIONS } from '../utils/fileStorage.js';
import { HttpError } from '../utils/httpError.js';
import { CHANGE_ORDER_CATEGORIES, CHANGE_ORDER_STATUSES, PAYMENT_MODES } from '../utils/projectConstants.js';
import { buildPdf } from '../utils/simplePdf.js';
import { buildXlsx } from '../utils/simpleXlsx.js';
import { withTransaction } from '../utils/transaction.js';
import { postTransaction, paise } from './financeLedger.js';
import { loadProject } from './projectAccess.js';
import * as v from './projectValidation.js';

// Change Order lifecycle (every transition is validated here, inside the transaction, against the locked row):
//   draft -> pending_review (submit) -> approved | rejected | revision_requested
//   revision_requested -> revise (new estimate version, optionally resubmitted) -> pending_review
// Approved and rejected are final. An approved variation is never edited; a further change is a new Change Order.
// Approval changes the CONTRACT value only. Cash moves only when a receipt is recorded (a ledger CREDIT).

const audit = (db, event, actor, projectId, detail, ip) => authModel.recordAudit(db, { event, actorId: actor.id, detail: { project_id: projectId, ...detail }, ip });
const MAX_FILES = 6;
const ATTACHMENT_EXTENSIONS = DOCUMENT_EXTENSIONS.filter((ext) => ['jpg', 'jpeg', 'png', 'webp', 'pdf'].includes(ext));
const bad = (status, message, code) => new HttpError(status, message, code);
const transitionError = (co, action) => bad(409, `A change order that is ${co.status.replace('_', ' ')} cannot be ${action}`, 'INVALID_TRANSITION');

/** Signed money: scope reductions are negative. Two decimals at most, bounded. */
function amount(value, label = 'Estimated cost') {
    const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (typeof number !== 'number' || !Number.isFinite(number) || Math.abs(number) > 999999999999.99) throw bad(400, `${label} must be a valid amount`);
    if (Math.round(number * 100) / 100 !== number) throw bad(400, `${label} can have at most two decimal places`);
    return number;
}
const timeImpact = (value) => {
    if (value === undefined || value === null || value === '') return 0;
    const number = typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value) : value;
    if (!Number.isInteger(number) || Math.abs(number) > 3650) throw bad(400, 'Time impact must be a whole number of days (-3650 to 3650)');
    return number;
};
/** Scope reductions must be negative; every other category must not be. */
function checkSign(category, value) {
    if (category === 'Scope Reduction' && !(value < 0)) throw bad(400, 'A scope reduction must have a negative estimated cost');
    if (category !== 'Scope Reduction' && value < 0) throw bad(400, 'Only a scope reduction can have a negative estimated cost');
}
const flag = (value) => value === true || value === 'true' || value === 'on' || value === '1';

async function checkPhase(db, projectId, phaseId) {
    if (phaseId && !await projectModel.getPhase(db, projectId, phaseId)) throw bad(400, 'Choose a phase that belongs to this project');
}

async function log(db, id, action, actor, { from = null, to = null, note = null } = {}) {
    await db.query('INSERT INTO change_order_activities (change_order_id, action, from_status, to_status, note, actor_id) VALUES ($1, $2, $3, $4, $5, $6)', [id, action, from, to, note, actor.id]);
}

async function storeAttachments(db, id, projectId, files, actor) {
    for (const f of files) {
        await db.query(
            `INSERT INTO change_order_attachments (change_order_id, original_filename, storage_key, mime_type, file_size, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6)`,
            [id, f.info.name, f.key, f.info.mime, f.info.size, actor.id],
        );
    }
    if (files.length) await log(db, id, 'attachments_added', actor, { note: `${files.length} file${files.length === 1 ? '' : 's'} attached` });
}

async function prepareFiles(projectId, files = []) {
    if (files.length > MAX_FILES) throw bad(400, `At most ${MAX_FILES} files per change order`);
    const infos = files.map((f) => inspectUpload(f, ATTACHMENT_EXTENSIONS));
    const saved = [];
    try {
        for (const [i, f] of files.entries()) saved.push({ info: infos[i], key: await saveFile(projectId, 'change-orders', f.buffer, infos[i].ext) });
    } catch (error) {
        await discardFiles(saved.map((s) => s.key));
        throw error;
    }
    return saved;
}

const parseFilters = (q) => ({
    search: q.search, status: q.status ? v.oneOf(q.status, 'Status', CHANGE_ORDER_STATUSES) : undefined,
    phaseId: q.phase_id, category: q.category ? v.oneOf(q.category, 'Category', CHANGE_ORDER_CATEGORIES) : undefined,
});

export async function list(user, projectId, query) {
    await loadProject(pool, user, projectId, 'finance');
    const [change_orders, summary] = await Promise.all([model.list(pool, projectId, parseFilters(query), projectModel.escapeLike), model.summary(pool, projectId)]);
    return { change_orders, summary, categories: CHANGE_ORDER_CATEGORIES };
}

export async function getOne(user, projectId, id) {
    await loadProject(pool, user, projectId, 'finance');
    const co = await model.get(pool, projectId, id);
    if (!co) throw bad(404, 'Change order not found');
    const [estimates, activities, attachments, receipts] = await Promise.all([model.estimates(pool, id), model.activities(pool, id), model.attachments(pool, id), model.receipts(pool, id)]);
    return { ...co, estimates, activities, attachments, receipts };
}

export async function create(actor, projectId, body, files, requestKey, ip) {
    await loadProject(pool, actor, projectId, 'manage');
    const key = v.requestKey(requestKey);
    const title = v.text(body.title, 'Title', { max: 200, required: true });
    const category = body.category === undefined || body.category === '' ? 'Other' : v.oneOf(body.category, 'Category', CHANGE_ORDER_CATEGORIES);
    const phaseId = body.phase_id ? v.id(Number(body.phase_id), 'Phase') : null;
    const scope = v.text(body.scope_description, 'Scope description', { max: 5000 });
    const cost = amount(body.estimated_cost);
    if (body.estimated_cost === undefined || body.estimated_cost === '') throw bad(400, 'Estimated cost is required');
    checkSign(category, cost);
    const days = timeImpact(body.time_impact_days);
    const submit = flag(body.send_for_review);
    if (key) {
        const existing = await pool.query('SELECT id FROM change_orders WHERE created_by = $1 AND client_request_id = $2 AND project_id = $3', [actor.id, key, projectId]);
        if (existing.rows[0]) return { change_order: await model.get(pool, projectId, existing.rows[0].id), created: false };
    }
    const saved = await prepareFiles(projectId, files);
    try {
        return await withTransaction(async (db) => {
            if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
            await checkPhase(db, projectId, phaseId);
            const { rows: [{ seq }] } = await db.query('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM change_orders WHERE project_id = $1', [projectId]);
            const ref = `CO-${projectId}-${String(seq).padStart(3, '0')}`;
            const { rows } = await db.query(
                `INSERT INTO change_orders (project_id, seq, ref, title, category, phase_id, scope_description, status, current_amount, current_time_impact, created_by, updated_by, client_request_id)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11, $12) RETURNING id`,
                [projectId, seq, ref, title, category, phaseId, scope, submit ? 'pending_review' : 'draft', cost, days, actor.id, key ?? null],
            );
            const id = rows[0].id;
            await db.query('INSERT INTO change_order_estimates (change_order_id, version_no, amount, time_impact_days, scope_notes, reason, created_by) VALUES ($1, 1, $2, $3, $4, $5, $6)', [id, cost, days, scope, 'Initial estimate', actor.id]);
            await log(db, id, 'created', actor, { to: submit ? 'pending_review' : 'draft', note: submit ? 'Created and submitted for review' : 'Saved as draft' });
            if (submit) await log(db, id, 'submitted', actor, { from: 'draft', to: 'pending_review', note: 'Submitted for client review' });
            await storeAttachments(db, id, projectId, saved, actor);
            await audit(db, 'change_order_created', actor, projectId, { change_order_id: id, ref, status: submit ? 'pending_review' : 'draft' }, ip);
            return { change_order: await model.get(db, projectId, id), created: true };
        });
    } catch (error) {
        await discardFiles(saved.map((s) => s.key));
        throw error;
    }
}

/** Edits a DRAFT in place (it has not been shown to anyone yet, so version 1 may still change). */
export async function update(actor, projectId, id, body, ip) {
    await loadProject(pool, actor, projectId, 'manage');
    return withTransaction(async (db) => {
        const co = await model.get(db, projectId, id, { lock: true });
        if (!co) throw bad(404, 'Change order not found');
        if (co.status !== 'draft') throw bad(409, 'Only a draft can be edited. Use Revise Estimate to change a submitted change order.', 'INVALID_TRANSITION');
        const expected = v.version(body);
        if (expected !== undefined && expected !== co.version) throw v.stale();
        const title = body.title === undefined ? co.title : v.text(body.title, 'Title', { max: 200, required: true });
        const category = body.category === undefined ? co.category : v.oneOf(body.category, 'Category', CHANGE_ORDER_CATEGORIES);
        const phaseId = body.phase_id === undefined ? co.phase_id : (body.phase_id ? v.id(Number(body.phase_id), 'Phase') : null);
        const scope = body.scope_description === undefined ? co.scope_description : v.text(body.scope_description, 'Scope description', { max: 5000 });
        const cost = body.estimated_cost === undefined ? co.current_amount : amount(body.estimated_cost);
        const days = body.time_impact_days === undefined ? co.current_time_impact : timeImpact(body.time_impact_days);
        checkSign(category, cost);
        await checkPhase(db, projectId, phaseId);
        await db.query(
            `UPDATE change_orders SET title = $3, category = $4, phase_id = $5, scope_description = $6, current_amount = $7, current_time_impact = $8,
                    version = version + 1, updated_by = $9, updated_at = clock_timestamp() WHERE id = $1 AND project_id = $2`,
            [id, projectId, title, category, phaseId, scope, cost, days, actor.id],
        );
        await db.query('UPDATE change_order_estimates SET amount = $2, time_impact_days = $3, scope_notes = $4 WHERE change_order_id = $1 AND version_no = 1', [id, cost, days, scope]);
        await log(db, id, 'edited', actor, { note: 'Draft edited' });
        await audit(db, 'change_order_edited', actor, projectId, { change_order_id: id }, ip);
        return { change_order: await model.get(db, projectId, id) };
    });
}

async function transition(actor, projectId, id, { need, ip, event, apply }) {
    await loadProject(pool, actor, projectId, need);
    return withTransaction(async (db) => {
        const project = await projectModel.lockProject(db, projectId);
        if (!project) throw bad(404, 'Project not found');
        const co = await model.get(db, projectId, id, { lock: true });
        if (!co) throw bad(404, 'Change order not found');
        await apply(db, co, project);
        await audit(db, event, actor, projectId, { change_order_id: id, ref: co.ref }, ip);
        return { change_order: await model.get(db, projectId, id) };
    });
}

const setStatus = (db, co, actor, status, extra = '', values = []) => db.query(
    `UPDATE change_orders SET status = $3, version = version + 1, updated_by = $4, updated_at = clock_timestamp()${extra} WHERE id = $1 AND project_id = $2`,
    [co.id, co.project_id, status, actor.id, ...values],
);

export const submit = (actor, projectId, id, ip) => transition(actor, projectId, id, {
    need: 'manage', ip, event: 'change_order_submitted',
    apply: async (db, co) => {
        if (!['draft', 'revision_requested'].includes(co.status)) throw transitionError(co, 'submitted');
        await setStatus(db, co, actor, 'pending_review');
        await log(db, co.id, 'submitted', actor, { from: co.status, to: 'pending_review', note: co.status === 'draft' ? 'Submitted for client review' : `Resubmitted with estimate v${co.current_version}` });
    },
});

export const approve = (actor, projectId, id, body, ip) => transition(actor, projectId, id, {
    need: 'approve', ip, event: 'change_order_approved',
    apply: async (db, co, project) => {
        if (co.status !== 'pending_review') throw transitionError(co, 'approved');
        if (body.confirm !== true) throw bad(400, 'Confirm the approval to continue');
        const note = v.text(body.approval_note, 'Approval note', { max: 2000, required: true });
        const { rows } = await db.query(`SELECT COALESCE(SUM(approved_amount), 0) AS total FROM change_orders WHERE project_id = $1 AND status = 'approved'`, [projectId]);
        const revised = paise(project.budget ?? 0) + paise(rows[0].total) + paise(co.current_amount);
        if (revised < 0) throw bad(422, 'Approving this change order would make the revised contract value negative', 'NEGATIVE_CONTRACT');
        await setStatus(db, co, actor, 'approved', ', approved_version = current_version, approved_amount = current_amount, approved_time_impact = current_time_impact, approved_by = $4, approved_at = clock_timestamp(), approval_note = $5', [note]);
        await log(db, co.id, 'approved', actor, { from: 'pending_review', to: 'approved', note: `Approved estimate v${co.current_version} (${co.current_amount}). Client approval recorded by an admin: ${note}` });
    },
});

export const reject = (actor, projectId, id, body, ip) => transition(actor, projectId, id, {
    need: 'manage', ip, event: 'change_order_rejected',
    apply: async (db, co) => {
        if (co.status !== 'pending_review') throw transitionError(co, 'rejected');
        const reason = v.text(body.reason, 'Rejection reason', { max: 2000, required: true });
        await setStatus(db, co, actor, 'rejected', ', rejected_reason = $5', [reason]);
        await log(db, co.id, 'rejected', actor, { from: 'pending_review', to: 'rejected', note: `Rejected: ${reason}` });
    },
});

export const requestRevision = (actor, projectId, id, body, ip) => transition(actor, projectId, id, {
    need: 'manage', ip, event: 'change_order_revision_requested',
    apply: async (db, co) => {
        if (co.status !== 'pending_review') throw transitionError(co, 'sent back for revision');
        const comment = v.text(body.comment, 'Revision comments', { max: 2000, required: true });
        await setStatus(db, co, actor, 'revision_requested', ', revision_comment = $5', [comment]);
        await log(db, co.id, 'revision_requested', actor, { from: 'pending_review', to: 'revision_requested', note: `Revision requested: ${comment}` });
    },
});

/** Adds a NEW estimate version (earlier versions are never touched). With resubmit (default) it goes straight back to review. */
export const revise = (actor, projectId, id, body, ip) => transition(actor, projectId, id, {
    need: 'manage', ip, event: 'change_order_revised',
    apply: async (db, co) => {
        if (co.status !== 'revision_requested') throw transitionError(co, 'revised');
        const cost = body.estimated_cost === undefined ? co.current_amount : amount(body.estimated_cost);
        const days = body.time_impact_days === undefined ? co.current_time_impact : timeImpact(body.time_impact_days);
        const notes = body.scope_notes === undefined ? co.scope_description : v.text(body.scope_notes, 'Scope notes', { max: 5000 });
        const reason = v.text(body.reason, 'Revision reason', { max: 2000, required: true });
        checkSign(co.category, cost);
        const next = co.current_version + 1;
        await db.query('INSERT INTO change_order_estimates (change_order_id, version_no, amount, time_impact_days, scope_notes, reason, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)', [co.id, next, cost, days, notes, reason, actor.id]);
        const resubmit = body.resubmit === undefined ? true : flag(body.resubmit);
        await setStatus(db, co, actor, resubmit ? 'pending_review' : 'revision_requested', ', current_version = $5, current_amount = $6, current_time_impact = $7, scope_description = $8', [next, cost, days, notes]);
        await log(db, co.id, 'revised', actor, { from: co.status, to: resubmit ? 'pending_review' : 'revision_requested', note: `Revised estimate v${next} (${cost}): ${reason}` });
    },
});

export async function recordPayment(actor, projectId, id, body, requestKey, ip) {
    await loadProject(pool, actor, projectId, 'pay');
    const key = v.requestKey(requestKey);
    const value = v.money(body.amount, 'Amount');
    if (!(paise(value) > 0)) throw bad(400, 'Amount must be greater than zero');
    const paidOn = v.date(body.paid_on ?? v.today(), 'Payment date');
    if (paidOn > v.today()) throw bad(400, 'Payment date cannot be in the future');
    const mode = v.oneOf(body.payment_mode, 'Payment mode', PAYMENT_MODES);
    const reference = v.text(body.reference, 'Reference', { max: 100 });
    const notes = v.text(body.notes, 'Notes', { max: 2000 });
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
        const co = await model.get(db, projectId, id, { lock: true });
        if (!co) throw bad(404, 'Change order not found');
        if (key) {
            const dup = await db.query('SELECT id FROM change_order_receipts WHERE change_order_id = $1 AND client_request_id = $2', [id, key]);
            if (dup.rows[0]) return { change_order: co, created: false };
        }
        if (co.status !== 'approved' || !(co.approved_amount > 0)) throw bad(409, 'Payments can only be recorded against an approved change order with a positive amount', 'NOT_PAYABLE');
        const remaining = paise(co.approved_amount) - paise(co.received_amount);
        if (paise(value) > remaining) throw bad(422, `The amount exceeds the remaining receivable (${remaining / 100})`, 'OVERPAYMENT');
        const { rows } = await db.query(
            `INSERT INTO change_order_receipts (change_order_id, project_id, amount, paid_on, payment_mode, reference, notes, recorded_by, client_request_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
            [id, projectId, value, paidOn, mode, reference, notes, actor.id, key ?? null],
        );
        const entry = await postTransaction(db, {
            projectId, direction: 'CREDIT', category: 'change_order_receipt', amount: value, date: paidOn, sourceModule: 'change_order_receipt', sourceId: rows[0].id,
            description: `${co.ref} ${co.title}`, paymentMode: mode, reference, actorId: actor.id,
        });
        await db.query('UPDATE change_order_receipts SET voucher_no = $2 WHERE id = $1', [rows[0].id, entry.voucher_no]);
        await log(db, id, 'payment_recorded', actor, { note: `Payment received: ${value} by ${mode} (${entry.voucher_no})` });
        await audit(db, 'change_order_payment', actor, projectId, { change_order_id: id, receipt_id: rows[0].id, amount: value }, ip);
        return { change_order: await model.get(db, projectId, id), created: true };
    });
}

export async function addAttachments(actor, projectId, id, files, ip) {
    await loadProject(pool, actor, projectId, 'manage');
    if (!files?.length) throw bad(400, 'Choose at least one file');
    const saved = await prepareFiles(projectId, files);
    try {
        return await withTransaction(async (db) => {
            const co = await model.get(db, projectId, id, { lock: true });
            if (!co) throw bad(404, 'Change order not found');
            if (await db.query('SELECT COUNT(*)::int AS n FROM change_order_attachments WHERE change_order_id = $1', [id]).then((r) => r.rows[0].n + saved.length > 20)) throw bad(400, 'A change order can have at most 20 attachments');
            await storeAttachments(db, id, projectId, saved, actor);
            await audit(db, 'change_order_attachments', actor, projectId, { change_order_id: id, count: saved.length }, ip);
            return { change_order: await model.get(db, projectId, id) };
        });
    } catch (error) {
        await discardFiles(saved.map((s) => s.key));
        throw error;
    }
}

export async function attachmentFile(user, projectId, id, attachmentId) {
    await loadProject(pool, user, projectId, 'finance');
    const a = await model.getAttachment(pool, projectId, id, attachmentId);
    if (!a) throw bad(404, 'Attachment not found');
    return { ...(await openFile(a.storage_key)), mime: a.mime_type, name: a.original_filename, inline: isInlineMime(a.mime_type) };
}

// ---- export (same filtered data as the screen) --------------------------------------------------------------------

const STATUS_LABEL = { draft: 'Draft', pending_review: 'Pending Client Review', approved: 'Approved', rejected: 'Rejected', revision_requested: 'Revision Requested' };
const money = (n) => (n === null || n === undefined ? '' : Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

async function exportData(user, projectId, query) {
    const project = await loadProject(pool, user, projectId, 'finance');
    const rows = await model.list(pool, projectId, parseFilters(query), projectModel.escapeLike);
    const total = rows.reduce((sum, r) => sum + paise(r.display_amount), 0) / 100;
    const approved = rows.filter((r) => r.status === 'approved').reduce((sum, r) => sum + paise(r.approved_amount), 0) / 100;
    return { project, rows, total, approved, summary: await model.summary(pool, projectId) };
}

export async function exportExcel(user, projectId, query) {
    const { project, rows, total, approved, summary } = await exportData(user, projectId, query);
    const head = ['Reference', 'Title', 'Category', 'Phase', 'Status', 'Estimated / Approved Amount', 'Time Impact (days)', 'Created By', 'Created', 'Attachments', 'Received'].map((v2) => ({ v: v2, style: 'head' }));
    const data = rows.map((r) => [r.ref, r.title, r.category, r.phase_name ?? '', STATUS_LABEL[r.status], { v: r.display_amount, style: 'money' }, r.status === 'approved' ? r.approved_time_impact : r.current_time_impact, r.created_by_name ?? '', r.created_at.toISOString().slice(0, 10), r.attachment_count, { v: r.received_amount, style: 'money' }]);
    return buildXlsx([{ name: 'Change Orders', rows: [
        [{ v: `Change Orders - ${project.name}`, style: 'bold' }], [`Rows: ${rows.length}`], [], head, ...data, [],
        [{ v: 'Total of listed amounts', style: 'bold' }, '', '', '', '', { v: total, style: 'moneyBold' }], [{ v: 'Approved in listed rows', style: 'bold' }, '', '', '', '', { v: approved, style: 'moneyBold' }], [],
        ['Original contract', { v: summary.original_contract, style: 'money' }], ['Approved variations (project)', { v: summary.approved_variations, style: 'money' }], ['Revised contract (project)', { v: summary.revised_contract, style: 'money' }], ['Pending review (project)', { v: summary.pending_review_amount, style: 'money' }],
    ] }]);
}

export async function exportPdf(user, projectId, query) {
    const { project, rows, total, approved, summary } = await exportData(user, projectId, query);
    return buildPdf({
        title: 'Change Orders', subtitle: [`Project: ${project.name}`, `Client: ${project.client_name ?? ''}`, `Generated: ${new Date().toISOString().slice(0, 10)}  |  Rows: ${rows.length}`],
        sections: [
            { heading: 'Contract summary (whole project)', lines: [`Original contract: Rs. ${money(summary.original_contract)}`, `Approved variations: Rs. ${money(summary.approved_variations)}`, `Revised contract: Rs. ${money(summary.revised_contract)}`, `Pending review: Rs. ${money(summary.pending_review_amount)}`] },
            { heading: 'Change orders', table: { columns: [{ title: 'Ref', width: 1.3 }, { title: 'Title', width: 3 }, { title: 'Category', width: 1.8 }, { title: 'Status', width: 1.8 }, { title: 'Amount (Rs.)', width: 1.6, align: 'right' }, { title: 'Days', width: 0.7, align: 'right' }], rows: rows.map((r) => [r.ref, r.title, r.category, STATUS_LABEL[r.status], money(r.display_amount), String(r.status === 'approved' ? r.approved_time_impact : r.current_time_impact)]) } },
            { lines: [`Total of listed amounts: Rs. ${money(total)}`, `Approved in listed rows: Rs. ${money(approved)}`] },
        ],
    });
}
