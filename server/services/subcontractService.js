import pool from '../config/db.js';
import * as authModel from '../models/authModel.js';
import * as model from '../models/subcontractModel.js';
import * as projectModel from '../models/projectModel.js';
import { HttpError } from '../utils/httpError.js';
import { PAYMENT_MODES, SUBCONTRACT_PAYMENT_TYPES, SUBCONTRACT_STATUSES } from '../utils/projectConstants.js';
import { withTransaction } from '../utils/transaction.js';
import { discardFiles, DOCUMENT_EXTENSIONS, inspectUpload, isInlineMime, openFile, saveFile } from '../utils/fileStorage.js';
import { paise, postTransaction } from './financeLedger.js';
import { loadProject } from './projectAccess.js';
import * as v from './projectValidation.js';
import { insuranceStatus } from './vendorService.js';

// A subcontract is a fixed-price contract with an external vendor. Operational status and payment status are separate:
//   status: draft -> executed -> in_progress -> completed -> closed   payment: unpaid | partial | paid (computed)
// The contract value is a COMMITMENT once executed; only actual payments are cash outflow (one ledger DEBIT each).

const bad = (status, message, code) => new HttpError(status, message, code);
const audit = (db, event, actor, projectId, detail, ip) => authModel.recordAudit(db, { event, actorId: actor.id, detail: { project_id: projectId, ...detail }, ip });
const log = (db, id, event, actor, detail) => db.query('INSERT INTO subcontract_history (subcontract_id, event, detail, actor_id) VALUES ($1, $2, $3, $4)', [id, event, detail ?? null, actor.id]);
const flag = (value) => value === true || value === 'true' || value === '1' || value === 'on';
const NEXT = { executed: 'in_progress', in_progress: 'completed', completed: 'closed' };
const PAYABLE = ['executed', 'in_progress', 'completed'];

// ---- subcontracts -----------------------------------------------------------------------------------------------------

const withVendorInsurance = (row) => ({ ...model.present(row), vendor_insurance_status: insuranceStatus(row.vendor_insurance_expiry) });

export async function list(user, projectId, { search, status }) {
    await loadProject(pool, user, projectId, 'finance');
    if (status && !SUBCONTRACT_STATUSES.includes(status)) throw bad(400, 'Status is not valid');
    const [rows, summary] = await Promise.all([model.list(pool, projectId, { search, status, escapeLike: projectModel.escapeLike }), model.summary(pool, projectId)]);
    return { subcontracts: rows.map(withVendorInsurance), summary };
}

export async function getOne(user, projectId, id) {
    await loadProject(pool, user, projectId, 'finance');
    const row = await model.get(pool, projectId, id);
    if (!row) throw bad(404, 'Subcontract not found');
    const [history, payments] = await Promise.all([model.history(pool, id), model.payments(pool, id)]);
    return { subcontract: withVendorInsurance(row), history, payments };
}

function fields(body, { partial }) {
    const out = {};
    if (!partial || body.scope !== undefined) out.scope = v.text(body.scope, 'Scope of work', { max: 5000 });
    if (!partial || body.phase_id !== undefined) out.phase_id = body.phase_id ? v.id(Number(body.phase_id), 'Phase') : null;
    if (!partial || body.planned_start !== undefined) out.planned_start = body.planned_start ? v.date(body.planned_start, 'Planned start') : null;
    if (!partial || body.planned_end !== undefined) out.planned_end = body.planned_end ? v.date(body.planned_end, 'Planned end') : null;
    if (out.planned_start && out.planned_end && out.planned_end < out.planned_start) throw bad(400, 'Planned end cannot be before planned start');
    return out;
}
function contractValue(value) {
    if (value === undefined || value === '') throw bad(400, 'Contract value is required');
    const amount = v.money(value, 'Contract value');
    if (!(paise(amount) > 0)) throw bad(400, 'Contract value must be greater than zero');
    return amount;
}

async function checkPhase(db, projectId, phaseId) {
    if (!phaseId) return;
    if (!await projectModel.getPhase(db, projectId, phaseId)) throw bad(400, 'The linked phase does not belong to this project');
}

/** The one place that decides whether a contract may be executed. Unknown or expired insurance is never treated as valid. */
async function assertExecutable(db, s) {
    const vendor = (await db.query('SELECT name, status, insurance_expiry::text AS insurance_expiry FROM vendors WHERE id = $1 FOR SHARE', [s.vendor_id])).rows[0];
    if (!vendor) throw bad(400, 'Choose a valid vendor');
    if (vendor.status !== 'active') throw bad(422, `${vendor.name} is inactive. Activate the vendor before executing a contract.`, 'VENDOR_INACTIVE');
    if (!(paise(s.contract_value) > 0)) throw bad(422, 'The contract value must be greater than zero before execution', 'INVALID_VALUE');
    if (!s.scope?.trim()) throw bad(422, 'Describe the scope of work before executing the contract', 'SCOPE_REQUIRED');
    if (!vendor.insurance_expiry) throw bad(422, `${vendor.name} has no insurance on record. Add the insurance expiry date to the vendor before executing.`, 'INSURANCE_MISSING');
    if (vendor.insurance_expiry < v.today()) throw bad(422, `${vendor.name}'s insurance expired on ${vendor.insurance_expiry}. Renew it and update the vendor before executing.`, 'INSURANCE_EXPIRED');
    return vendor;
}

async function storeDocument(projectId, files) {
    if (!files?.length) return null;
    if (files.length > 1) throw bad(400, 'Attach one contract document');
    const info = inspectUpload(files[0], DOCUMENT_EXTENSIONS);
    return { info, key: await saveFile(projectId, 'subcontracts', files[0].buffer, info.ext) };
}

export async function create(actor, projectId, body, files, requestKey, ip) {
    await loadProject(pool, actor, projectId, 'manage');
    v.requireBody(body);
    const key = v.requestKey(requestKey);
    const vendorId = v.id(Number(body.vendor_id), 'Vendor');
    const value = contractValue(body.contract_value);
    const f = fields(body, { partial: false });
    const executeNow = flag(body.execute_now);
    if (key) {
        const existing = await pool.query('SELECT id FROM subcontracts WHERE created_by = $1 AND client_request_id = $2 AND project_id = $3', [actor.id, key, projectId]);
        if (existing.rows[0]) return { subcontract: withVendorInsurance(await model.get(pool, projectId, existing.rows[0].id)), created: false };
    }
    const doc = await storeDocument(projectId, files);
    try {
        return await withTransaction(async (db) => {
            if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
            await checkPhase(db, projectId, f.phase_id);
            const vendor = (await db.query('SELECT id, status FROM vendors WHERE id = $1', [vendorId])).rows[0];
            if (!vendor) throw bad(400, 'Choose a valid vendor');
            if (vendor.status !== 'active') throw bad(400, 'The selected vendor is inactive');
            const { rows: [{ seq }] } = await db.query('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM subcontracts WHERE project_id = $1', [projectId]);
            const ref = `SC-${projectId}-${String(seq).padStart(3, '0')}`;
            const { rows } = await db.query(
                `INSERT INTO subcontracts (project_id, seq, ref, vendor_id, phase_id, scope, contract_value, planned_start, planned_end, document_name, document_key, document_mime, document_size, created_by, client_request_id)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id, vendor_id, scope, contract_value`,
                [projectId, seq, ref, vendorId, f.phase_id, f.scope, value, f.planned_start, f.planned_end, doc?.info.name ?? null, doc?.key ?? null, doc?.info.mime ?? null, doc?.info.size ?? null, actor.id, key ?? null]);
            const id = rows[0].id;
            await log(db, id, 'created', actor, { status: 'draft', contract_value: value });
            if (executeNow) await doExecute(db, actor, rows[0], id);
            await audit(db, 'subcontract_created', actor, projectId, { subcontract_id: id, ref, executed: executeNow }, ip);
            return { subcontract: withVendorInsurance(await model.get(db, projectId, id)), created: true };
        });
    } catch (error) {
        if (doc) await discardFiles([doc.key]);
        throw error;
    }
}

async function doExecute(db, actor, row, id) {
    const vendor = await assertExecutable(db, row);
    await db.query(
        "UPDATE subcontracts SET status = 'executed', executed_at = clock_timestamp(), executed_by = $2, insurance_expiry_at_execution = $3, version = version + 1, updated_at = clock_timestamp() WHERE id = $1",
        [id, actor.id, vendor.insurance_expiry]);
    await log(db, id, 'executed', actor, { from: 'draft', to: 'executed', insurance_expiry: vendor.insurance_expiry });
}

export async function update(actor, projectId, id, body, ip) {
    await loadProject(pool, actor, projectId, 'manage');
    v.requireBody(body);
    return withTransaction(async (db) => {
        const cur = await model.get(db, projectId, id, { lock: true });
        if (!cur) throw bad(404, 'Subcontract not found');
        const expected = v.version(body);
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        if (cur.status === 'closed') throw bad(409, 'A closed subcontract cannot be changed', 'CLOSED');
        const f = fields(body, { partial: true });
        const changes = {};
        const draft = cur.status === 'draft';
        if (body.contract_value !== undefined && Number(body.contract_value) !== Number(cur.contract_value)) {
            if (!draft) throw bad(422, 'The contract value of an executed contract cannot be edited. Contract amendments are not available yet.', 'CONTRACT_LOCKED');
            changes.contract_value = contractValue(body.contract_value);
        }
        if (body.vendor_id !== undefined && Number(body.vendor_id) !== cur.vendor_id) {
            if (!draft) throw bad(422, 'The vendor of an executed contract cannot be changed', 'CONTRACT_LOCKED');
            const vid = v.id(Number(body.vendor_id), 'Vendor');
            const vendor = (await db.query('SELECT status FROM vendors WHERE id = $1', [vid])).rows[0];
            if (!vendor || vendor.status !== 'active') throw bad(400, 'Choose an active vendor');
            changes.vendor_id = vid;
        }
        if (f.phase_id) await checkPhase(db, projectId, f.phase_id);
        const merged = { ...f };
        const diff = {};
        for (const [k, val] of Object.entries({ ...changes, ...merged })) {
            const old = k === 'contract_value' ? Number(cur[k]) : (cur[k] ?? null);
            if (String(old ?? '') !== String(val ?? '')) diff[k] = { from: old, to: val ?? null };
        }
        if (!Object.keys(diff).length) return { subcontract: withVendorInsurance(cur) };
        const sets = Object.keys(diff).map((k, i) => `${k} = $${i + 2}`);
        await db.query(`UPDATE subcontracts SET ${sets.join(', ')}, version = version + 1, updated_at = clock_timestamp() WHERE id = $1`, [id, ...Object.values(diff).map((d) => d.to)]);
        await log(db, id, 'updated', actor, diff);
        await audit(db, 'subcontract_updated', actor, projectId, { subcontract_id: id }, ip);
        return { subcontract: withVendorInsurance(await model.get(db, projectId, id)) };
    });
}

export async function execute(actor, projectId, id, body, ip) {
    await loadProject(pool, actor, projectId, 'manage');
    return withTransaction(async (db) => {
        const cur = await model.get(db, projectId, id, { lock: true });
        if (!cur) throw bad(404, 'Subcontract not found');
        const expected = v.version(body ?? {});
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        if (cur.status !== 'draft') throw bad(409, 'Only a draft contract can be executed', 'NOT_DRAFT');
        await doExecute(db, actor, cur, id);
        await audit(db, 'subcontract_executed', actor, projectId, { subcontract_id: id }, ip);
        return { subcontract: withVendorInsurance(await model.get(db, projectId, id)) };
    });
}

export async function setStatus(actor, projectId, id, body, ip) {
    await loadProject(pool, actor, projectId, 'manage');
    v.requireBody(body);
    const to = v.oneOf(body.status, 'Status', SUBCONTRACT_STATUSES);
    return withTransaction(async (db) => {
        const cur = await model.get(db, projectId, id, { lock: true });
        if (!cur) throw bad(404, 'Subcontract not found');
        const expected = v.version(body);
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        if (NEXT[cur.status] !== to) throw bad(409, cur.status === 'closed' ? 'A closed subcontract cannot change status' : `A ${cur.status.replace('_', ' ')} contract can only move to ${NEXT[cur.status]?.replace('_', ' ') ?? 'no further status'}`, 'INVALID_TRANSITION');
        if (to === 'closed') {
            const due = model.present(cur).due;
            if (due > 0) throw bad(422, `Cannot close the contract while ₹${due} is still payable. Record the remaining payment first.`, 'DUE_OUTSTANDING');
        }
        await db.query('UPDATE subcontracts SET status = $2, version = version + 1, updated_at = clock_timestamp() WHERE id = $1', [id, to]);
        await log(db, id, 'status', actor, { from: cur.status, to });
        await audit(db, 'subcontract_status', actor, projectId, { subcontract_id: id, from: cur.status, to }, ip);
        return { subcontract: withVendorInsurance(await model.get(db, projectId, id)) };
    });
}

export async function listPayments(user, projectId, id) {
    await loadProject(pool, user, projectId, 'finance');
    const row = await model.get(pool, projectId, id);
    if (!row) throw bad(404, 'Subcontract not found');
    return { subcontract: withVendorInsurance(row), payments: await model.payments(pool, id) };
}

export async function recordPayment(actor, projectId, id, body, requestKey, ip) {
    await loadProject(pool, actor, projectId, 'pay');
    v.requireBody(body);
    const key = v.requestKey(requestKey);
    const type = v.oneOf(body.payment_type, 'Payment type', SUBCONTRACT_PAYMENT_TYPES);
    const paidOn = v.date(body.paid_on ?? v.today(), 'Payment date');
    if (paidOn > v.today()) throw bad(400, 'Payment date cannot be in the future');
    const mode = v.oneOf(body.payment_mode, 'Payment mode', PAYMENT_MODES);
    const reference = v.text(body.reference, 'Reference', { max: 100 });
    const notes = v.text(body.notes, 'Notes', { max: 2000 });
    const requested = type === 'final' || body.amount === undefined || body.amount === '' ? null : v.money(body.amount, 'Amount');
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
        const cur = await model.get(db, projectId, id, { lock: true });
        if (!cur) throw bad(404, 'Subcontract not found');
        if (key) {
            const dup = await db.query('SELECT id FROM subcontract_payments WHERE subcontract_id = $1 AND client_request_id = $2', [id, key]);
            if (dup.rows[0]) return { created: false, subcontract: withVendorInsurance(cur), payment_id: dup.rows[0].id };
        }
        if (cur.status === 'draft') throw bad(422, 'Execute the contract before recording payments', 'NOT_EXECUTED');
        if (!PAYABLE.includes(cur.status)) throw bad(422, 'This contract is closed and cannot take payments', 'CLOSED');
        // Remaining is computed here, inside the transaction, under the contract row lock.
        const remaining = paise(cur.contract_value) - paise(cur.paid_total);
        let pay = paise(requested ?? 0);
        if (type === 'final') {
            if (remaining <= 0) throw bad(422, 'Nothing is left to pay on this contract', 'NOTHING_DUE');
            pay = remaining;
        } else {
            if (!(pay > 0)) throw bad(400, 'Amount must be greater than zero');
            if (pay > remaining) throw bad(422, `The amount exceeds the remaining contract value (₹${remaining / 100}). Contract amendments are not available yet.`, 'EXCEEDS_CONTRACT');
        }
        const amount = pay / 100;
        const { rows } = await db.query(
            `INSERT INTO subcontract_payments (subcontract_id, project_id, amount, payment_type, paid_on, payment_mode, reference, notes, recorded_by, client_request_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`, [id, projectId, amount, type, paidOn, mode, reference, notes, actor.id, key ?? null]);
        const entry = await postTransaction(db, {
            projectId, direction: 'DEBIT', category: 'subcontractor', amount, date: paidOn, sourceModule: 'subcontract_payment', sourceId: rows[0].id,
            description: `Subcontract ${type} payment · ${cur.ref} · ${cur.vendor_name}`, paymentMode: mode, reference, party: cur.vendor_name, actorId: actor.id,
        });
        await db.query('UPDATE subcontract_payments SET voucher_no = $2 WHERE id = $1', [rows[0].id, entry.voucher_no]);
        await log(db, id, 'payment', actor, { type, amount, voucher_no: entry.voucher_no });
        await audit(db, 'subcontract_payment', actor, projectId, { subcontract_id: id, payment_id: rows[0].id, amount, type }, ip);
        return { created: true, subcontract: withVendorInsurance(await model.get(db, projectId, id)), payment_id: rows[0].id, voucher_no: entry.voucher_no };
    });
}

export async function documentFile(user, projectId, id) {
    await loadProject(pool, user, projectId, 'finance');
    const { rows } = await pool.query('SELECT document_key, document_name, document_mime FROM subcontracts WHERE id = $1 AND project_id = $2', [id, projectId]);
    if (!rows[0]?.document_key) throw bad(404, 'No document attached');
    return { ...(await openFile(rows[0].document_key)), mime: rows[0].document_mime, name: rows[0].document_name, inline: isInlineMime(rows[0].document_mime) };
}
