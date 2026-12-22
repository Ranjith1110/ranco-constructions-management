import pool from '../config/db.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import { PAYMENT_MODES } from '../utils/projectConstants.js';
import * as authModel from '../models/authModel.js';
import * as clientModel from '../models/clientModel.js';
import * as projectModel from '../models/projectModel.js';
import * as changeOrderModel from '../models/changeOrderModel.js';
import { compute } from '../utils/tax.js';
import { paise, postTransaction } from './financeLedger.js';
import { loadProject } from './projectAccess.js';
import { fetchInvoice, insertDraft, issueInTx } from './invoiceService.js';
import * as v from './projectValidation.js';

// Client receipts (Add Income). One receipt = one real payment = exactly one ledger CREDIT. A receipt is allocated to an
// invoice through receipt_allocations; an unallocated receipt is a client advance (or a contract-level settlement).
// Allocation totals are enforced under row locks (invoice first, then receipt) so concurrent requests cannot overpay.

const bad = (status, message, code) => new HttpError(status, message, code);
const PAY_TYPES = ['advance', 'partial', 'full'];
const CLIENT_CATEGORIES = ['client_receipt', 'change_order_receipt'];

/** Remaining contract amount = revised contract value - client receipts in the ledger (contract and receipts are both treated as gross, GST-inclusive). */
export async function contractPosition(db, projectId) {
  const contract = await changeOrderModel.summary(db, projectId);
  const { rows } = await db.query(
    `SELECT COALESCE(SUM(CASE WHEN entry_type = 'income' AND category = ANY($2) THEN amount END), 0) AS received,
            COALESCE(SUM(CASE WHEN entry_type = 'expense' AND category = 'reversal' THEN amount END), 0) AS reversed
       FROM project_finance WHERE project_id = $1`, [projectId, CLIENT_CATEGORIES]);
  const received = paise(rows[0].received);
  const revised = paise(contract.revised_contract);
  return { contract, revised: revised / 100, received: received / 100, remaining: Math.max(revised - received, 0) / 100 };
}

async function nextReceiptNo(db) {
  const { rows } = await db.query("SELECT 'RCT-' || lpad(nextval('receipt_seq')::text, 6, '0') AS no");
  return rows[0].no;
}

function parseFields(body) {
  const type = v.oneOf(body.payment_type, 'Payment type', PAY_TYPES);
  const paidOn = v.date(body.paid_on ?? v.today(), 'Payment date');
  if (paidOn > v.today()) throw bad(400, 'Payment date cannot be in the future');
  return {
    type, paidOn,
    mode: v.oneOf(body.payment_mode, 'Payment mode', PAYMENT_MODES),
    reference: v.text(body.reference, 'Reference', { max: 100 }),
    notes: v.text(body.notes, 'Notes', { max: 2000 }),
    description: v.text(body.description, 'Description', { max: 300 }),
    amount: body.amount === undefined || body.amount === null || body.amount === '' ? null : v.money(body.amount, 'Amount'),
  };
}

async function insertReceipt(db, actor, project, f, { phaseId, tax, amount, settlesContract, key, label }) {
  const receiptNo = await nextReceiptNo(db);
  const { rows } = await db.query(
    `INSERT INTO client_receipts (receipt_no, project_id, client_id, phase_id, description, payment_type, amount, tax_treatment, gst_rate, taxable_amount, gst_amount,
                                  paid_on, payment_mode, reference, notes, settles_contract, recorded_by, client_request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING id`,
    [receiptNo, project.id, project.client_id, phaseId, f.description, f.type, amount, tax.treatment, tax.rate, tax.taxable, tax.gst, f.paidOn, f.mode, f.reference, f.notes, settlesContract, actor.id, key ?? null]);
  const id = rows[0].id;
  const entry = await postTransaction(db, {
    projectId: project.id, direction: 'CREDIT', category: 'client_receipt', amount, date: f.paidOn, sourceModule: 'client_receipt', sourceId: id,
    description: label, paymentMode: f.mode, reference: f.reference, party: project.client_name ?? null, actorId: actor.id,
  });
  await db.query('UPDATE client_receipts SET ledger_id = $2 WHERE id = $1', [id, entry.id]);
  await db.query("UPDATE project_finance SET payment_type = $2, phase = $3 WHERE id = $1", [entry.id, { advance: 'Advance Payment', partial: 'Partial Payment', full: 'Full Payment' }[f.type], null]);
  return { id, receiptNo, voucherNo: entry.voucher_no };
}

/** Share of the invoice's GST that a payment represents (informational; GST is never recalculated on a payment). */
const proportional = (inv, amount) => {
  const gst = inv.gross_amount > 0 ? Math.round((paise(amount) * paise(inv.gst_amount)) / paise(inv.gross_amount)) : 0;
  return { treatment: inv.tax_treatment, rate: inv.gst_rate, gst: gst / 100, taxable: (paise(amount) - gst) / 100 };
};

async function allocate(db, actor, receiptId, invoiceId, amount) {
  await db.query('INSERT INTO receipt_allocations (receipt_id, invoice_id, amount, allocated_by) VALUES ($1, $2, $3, $4)', [receiptId, invoiceId, amount, actor.id]);
}

export async function recordIncome(actor, projectId, body, requestKey, ip) {
  const project = await loadProject(pool, actor, projectId, 'pay');
  v.requireBody(body);
  const key = v.requestKey(requestKey);
  const f = parseFields(body);
  const invoiceId = body.invoice_id ? v.id(Number(body.invoice_id), 'Invoice') : null;
  const create = body.create_invoice && typeof body.create_invoice === 'object' ? body.create_invoice : null;
  if (invoiceId && create) throw bad(400, 'Choose an existing invoice or create a new one, not both');
  if (!project.client_id) throw bad(422, 'This project has no client to receive payments from');
  const settleContract = body.settle_contract === true;
  if (f.type === 'advance' && (invoiceId || create || settleContract)) throw bad(400, 'An advance is recorded without an invoice. Allocate it to an invoice later.');
  if (f.type === 'partial' && !invoiceId && !create) throw bad(400, 'Select the invoice this partial payment is for, or create one');
  if (f.type === 'full' && !invoiceId && !create && !settleContract) throw bad(400, 'Select an invoice to settle, create one, or explicitly settle the whole remaining contract amount');
  if (settleContract && (invoiceId || create)) throw bad(400, 'Settling the whole contract is not tied to a single invoice');

  return withTransaction(async (db) => {
    if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
    if (key) {
      const dup = await db.query('SELECT id, receipt_no, amount::float8 AS amount FROM client_receipts WHERE recorded_by = $1 AND client_request_id = $2', [actor.id, key]);
      if (dup.rows[0]) return { created: false, receipt: dup.rows[0] };
    }
    if (!(await clientModel.lockActiveClientShared(db, project.client_id))) throw bad(422, 'This project\'s client has been deleted, so a new payment cannot be recorded', 'CLIENT_DELETED');
    let phaseId = null;
    if (body.phase_id) {
      phaseId = v.id(Number(body.phase_id), 'Phase');
      if (!(await db.query('SELECT 1 FROM project_phases WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL', [phaseId, projectId])).rows[0]) throw bad(400, 'The selected phase does not belong to this project');
    }
    const typeLabel = { advance: 'Advance Payment', partial: 'Partial Payment', full: 'Full Payment' }[f.type];

    // ---- no invoice: advance or whole-contract settlement ----
    if (!invoiceId && !create) {
      let amount;
      if (settleContract) {
        const pos = await contractPosition(db, projectId);
        if (!(pos.remaining > 0)) throw bad(422, 'Nothing remains on the contract to settle', 'NOTHING_DUE');
        if (f.amount !== null && paise(f.amount) !== paise(pos.remaining)) throw bad(409, `The remaining contract amount is now ${pos.remaining}. Reload and confirm.`, 'STALE_BALANCE');
        amount = pos.remaining;
      } else {
        if (f.amount === null || !(f.amount > 0)) throw bad(400, 'Amount must be greater than zero');
        amount = f.amount;
      }
      const tax = compute({ mode: 'inclusive', amount, treatment: body.tax_treatment ?? 'non_gst', rate: body.gst_rate });
      const label = `Client ${typeLabel.toLowerCase()}${settleContract ? ' (contract settlement)' : ''}${f.description ? `: ${f.description}` : ''}`;
      const r = await insertReceipt(db, actor, project, f, { phaseId, tax, amount, settlesContract: settleContract, key, label });
      await authModel.recordAudit(db, { event: 'client_receipt', actorId: actor.id, detail: { project_id: projectId, receipt_id: r.id, amount, type: f.type }, ip });
      return { created: true, receipt: { id: r.id, receipt_no: r.receiptNo, amount }, voucher_no: r.voucherNo, invoice: null };
    }

    // ---- against an invoice (existing or created in the same transaction) ----
    let invId = invoiceId;
    if (create) {
      if (f.type === 'full' && f.amount === null && create.amount === undefined) throw bad(400, 'Enter the invoice amount');
      invId = await insertDraft(db, actor, project, { phase_id: phaseId, ...create, amount: create.amount ?? f.amount, description: create.description ?? f.description ?? `Client payment - ${typeLabel}` }, null);
      await issueInTx(db, actor, invId, ip);
    }
    const inv = await fetchInvoice(db, invId, { lock: true });
    if (!inv || inv.project_id !== projectId) throw bad(404, 'Invoice not found on this project');
    if (inv.status !== 'issued') throw bad(409, inv.status === 'draft' ? 'Issue the invoice before recording a payment against it' : 'A cancelled invoice cannot take payments', 'INVOICE_NOT_PAYABLE');
    const outstanding = paise(inv.gross_amount) - paise(inv.paid_amount); // read under the invoice row lock
    if (outstanding <= 0) throw bad(422, 'This invoice is already fully paid', 'NOTHING_DUE');
    let pay;
    if (f.type === 'full') {
      pay = outstanding;
      if (f.amount !== null && paise(f.amount) !== outstanding && !create) throw bad(409, `The outstanding balance is now ${outstanding / 100}. Reload and confirm.`, 'STALE_BALANCE');
    } else {
      pay = paise(f.amount ?? 0);
      if (!(pay > 0)) throw bad(400, 'Amount must be greater than zero');
      if (create && pay >= outstanding) throw bad(400, 'A partial payment must be less than the invoice amount');
      if (pay > outstanding) throw bad(422, `The amount exceeds the invoice outstanding (${outstanding / 100}). Use an Advance payment for money beyond the invoice.`, 'EXCEEDS_OUTSTANDING');
    }
    const amount = pay / 100;
    const tax = proportional(inv, amount);
    const r = await insertReceipt(db, actor, project, f, { phaseId: phaseId ?? inv.phase_id, tax, amount, settlesContract: false, key, label: `Client ${typeLabel.toLowerCase()} - ${inv.invoice_no}${f.description ? `: ${f.description}` : ''}` });
    await allocate(db, actor, r.id, invId, amount);
    await authModel.recordAudit(db, { event: 'client_receipt', actorId: actor.id, detail: { project_id: projectId, receipt_id: r.id, invoice_id: invId, amount, type: f.type }, ip });
    return { created: true, receipt: { id: r.id, receipt_no: r.receiptNo, amount }, voucher_no: r.voucherNo, invoice: await fetchInvoice(db, invId) };
  });
}

/** Applies money that is already in the ledger (an advance) to an invoice. Creates NO new cash and NO ledger row. */
export async function allocateAdvance(actor, invoiceId, body, ip) {
  v.requireBody(body);
  const head = await fetchInvoice(pool, invoiceId);
  if (!head) throw bad(404, 'Invoice not found');
  await loadProject(pool, actor, head.project_id, 'pay');
  const receiptId = v.id(Number(body.receipt_id), 'Receipt');
  const wanted = body.amount === undefined || body.amount === '' ? null : v.money(body.amount, 'Amount');
  return withTransaction(async (db) => {
    const inv = await fetchInvoice(db, invoiceId, { lock: true });
    if (inv.status !== 'issued') throw bad(409, 'Only an issued invoice can take payments', 'INVOICE_NOT_PAYABLE');
    const rc = (await db.query('SELECT * FROM client_receipts WHERE id = $1 FOR UPDATE', [receiptId])).rows[0];
    if (!rc || rc.project_id !== inv.project_id || rc.client_id !== inv.client_id) throw bad(404, 'Receipt not found for this invoice\'s project');
    const allocated = paise((await db.query('SELECT COALESCE(SUM(amount), 0) AS s FROM receipt_allocations WHERE receipt_id = $1', [receiptId])).rows[0].s);
    const available = paise(rc.amount) - allocated;
    const outstanding = paise(inv.gross_amount) - paise(inv.paid_amount);
    if (available <= 0) throw bad(422, 'This receipt has already been fully allocated', 'RECEIPT_ALLOCATED');
    if (outstanding <= 0) throw bad(422, 'This invoice is already fully paid', 'NOTHING_DUE');
    const take = wanted === null ? Math.min(available, outstanding) : paise(wanted);
    if (!(take > 0)) throw bad(400, 'Amount must be greater than zero');
    if (take > available) throw bad(422, `Only ${available / 100} of this receipt is unallocated`, 'EXCEEDS_RECEIPT');
    if (take > outstanding) throw bad(422, `The amount exceeds the invoice outstanding (${outstanding / 100})`, 'EXCEEDS_OUTSTANDING');
    await allocate(db, actor, receiptId, invoiceId, take / 100);
    await authModel.recordAudit(db, { event: 'receipt_allocated', actorId: actor.id, detail: { project_id: inv.project_id, receipt_id: receiptId, invoice_id: invoiceId, amount: take / 100 }, ip });
    return { allocated: take / 100, invoice: await fetchInvoice(db, invoiceId) };
  });
}

/** Receipts that still have unallocated money (client advances / contract settlements), for the Add Income and invoice dialogs. */
export async function unallocated(user, projectId) {
  await loadProject(pool, user, projectId, 'finance');
  const { rows } = await pool.query(
    `SELECT r.id, r.receipt_no, r.paid_on::text AS paid_on, r.payment_type, r.settles_contract, r.amount::float8 AS amount, (r.amount - COALESCE(a.allocated, 0))::float8 AS unallocated
       FROM client_receipts r LEFT JOIN (SELECT receipt_id, SUM(amount) AS allocated FROM receipt_allocations GROUP BY receipt_id) a ON a.receipt_id = r.id
      WHERE r.project_id = $1 AND r.amount - COALESCE(a.allocated, 0) > 0 ORDER BY r.paid_on, r.id`, [projectId]);
  return { receipts: rows, total: rows.reduce((t, r) => t + paise(r.unallocated), 0) / 100 };
}
