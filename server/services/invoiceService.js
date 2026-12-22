import pool from '../config/db.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import * as authModel from '../models/authModel.js';
import * as clientModel from '../models/clientModel.js';
import * as projectModel from '../models/projectModel.js';
import { compute, splitGst } from '../utils/tax.js';
import { getCompany } from './companyService.js';
import { loadProject } from './projectAccess.js';
import { paise } from './financeLedger.js';
import * as v from './projectValidation.js';

// Invoices. An invoice is a RECEIVABLE: creating, issuing or cancelling one never touches the cash ledger. Cash only
// moves when a receipt is recorded (incomeService), which is then ALLOCATED to invoices through receipt_allocations.
//   status (stored): draft -> issued -> cancelled.   Payment state and overdue are DERIVED from the allocations and due date.

const bad = (status, message, code) => new HttpError(status, message, code);
const audit = (db, event, actor, projectId, detail, ip) => authModel.recordAudit(db, { event, actorId: actor.id, detail: { project_id: projectId, ...detail }, ip });

const SELECT = `
  SELECT i.id, i.project_id, p.name AS project_name, i.client_id, c.name AS client_name, c.company AS client_company, c.email AS client_email, c.phone AS client_phone,
         i.phase_id, ph.name AS phase_name, i.invoice_no, i.status, i.invoice_date::text AS invoice_date, i.due_date::text AS due_date, i.description, i.contract_ref, i.notes,
         i.tax_treatment, i.gst_rate::float8 AS gst_rate, i.taxable_amount::float8 AS taxable_amount, i.gst_amount::float8 AS gst_amount, i.gross_amount::float8 AS gross_amount,
         i.tax_split, i.document_kind, i.issued_at, i.cancelled_at, i.cancel_reason, i.created_at,
         COALESCE(a.paid, 0)::float8 AS paid_amount
    FROM invoices i
    JOIN projects p ON p.id = i.project_id
    JOIN clients c ON c.id = i.client_id
    LEFT JOIN project_phases ph ON ph.id = i.phase_id
    LEFT JOIN (SELECT invoice_id, SUM(amount) AS paid FROM receipt_allocations GROUP BY invoice_id) a ON a.invoice_id = i.id`;

export function present(row, today = v.today()) {
  const outstanding = row.status === 'issued' ? (paise(row.gross_amount) - paise(row.paid_amount)) / 100 : 0;
  let display = row.status;
  if (row.status === 'issued') {
    if (outstanding <= 0) display = 'paid';
    else if (row.paid_amount > 0) display = 'partially_paid';
    else display = 'unpaid';
  }
  const overdue = row.status === 'issued' && outstanding > 0 && Boolean(row.due_date) && row.due_date < today;
  return { ...row, outstanding_amount: outstanding, display_status: display, overdue, payment_status: row.status === 'issued' ? (outstanding <= 0 ? 'paid' : row.paid_amount > 0 ? 'partial' : 'unpaid') : null };
}

export async function fetchInvoice(db, id, { lock = false } = {}) {
  if (lock) await db.query('SELECT id FROM invoices WHERE id = $1 FOR UPDATE', [id]);
  const { rows } = await db.query(`${SELECT} WHERE i.id = $1`, [id]);
  return rows[0] ? present(rows[0]) : null;
}

const itemsOf = (db, id) => db.query('SELECT line_no, description, quantity::float8 AS quantity, unit_rate::float8 AS unit_rate, amount::float8 AS amount FROM invoice_items WHERE invoice_id = $1 ORDER BY line_no', [id]).then((r) => r.rows);
const allocationsOf = (db, id) => db.query(
  `SELECT a.id, a.amount::float8 AS amount, a.created_at, r.id AS receipt_id, r.receipt_no, r.paid_on::text AS paid_on, r.payment_type, r.payment_mode, r.reference, u.name AS recorded_by_name, f.voucher_no
     FROM receipt_allocations a JOIN client_receipts r ON r.id = a.receipt_id LEFT JOIN users u ON u.id = r.recorded_by LEFT JOIN project_finance f ON f.id = r.ledger_id
    WHERE a.invoice_id = $1 ORDER BY r.paid_on, a.id`, [id]).then((r) => r.rows);

/** Full detail of one invoice the caller may see (project-level access is verified against the invoice's own project). */
export async function getInvoice(user, id) {
  const base = await fetchInvoice(pool, id);
  if (!base) throw bad(404, 'Invoice not found');
  await loadProject(pool, user, base.project_id, 'finance');
  const [items, allocations, emails] = await Promise.all([
    itemsOf(pool, id), allocationsOf(pool, id),
    pool.query('SELECT recipient, outcome, error, sent_at FROM invoice_email_log WHERE invoice_id = $1 ORDER BY id DESC LIMIT 10', [id]).then((r) => r.rows),
  ]);
  return { invoice: { ...base, items, allocations, email_log: emails } };
}

function listFilters(query, base) {
  const where = [...base.where];
  const params = [...base.params];
  const put = (sql, value) => { params.push(value); where.push(sql.replaceAll('?', `$${params.length}`)); };
  if (query.search) put('(i.invoice_no ILIKE ? OR i.description ILIKE ?)', `%${String(query.search).slice(0, 80).replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
  if (query.from) put('i.invoice_date >= ?::date', v.date(query.from, 'From'));
  if (query.to) put('i.invoice_date <= ?::date', v.date(query.to, 'To'));
  if (query.status === 'draft' || query.status === 'cancelled') where.push(`i.status = '${query.status}'`);
  return { where, params };
}

function filterDerived(rows, query) {
  const s = query.status;
  const p = query.payment;
  return rows.filter((r) => (!['unpaid', 'partially_paid', 'paid'].includes(s) || r.display_status === s)
    && (s !== 'overdue' || r.overdue) && (!['unpaid', 'partial', 'paid'].includes(p) || r.payment_status === p));
}

const summarise = (rows) => {
  const live = rows.filter((r) => r.status === 'issued');
  const sum = (key, list = live) => list.reduce((t, r) => t + paise(r[key]), 0) / 100;
  return { issued_count: live.length, invoiced: sum('gross_amount'), allocated: sum('paid_amount'), outstanding: sum('outstanding_amount'), overdue: sum('outstanding_amount', live.filter((r) => r.overdue)) };
};

export async function listForProject(user, projectId, query = {}) {
  await loadProject(pool, user, projectId, 'finance');
  const { where, params } = listFilters(query, { where: ['i.project_id = $1'], params: [projectId] });
  const { rows } = await pool.query(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY i.invoice_date DESC, i.id DESC LIMIT 500`, params);
  const all = rows.map((r) => present(r));
  return { invoices: filterDerived(all, query), summary: summarise(all) };
}

export async function listForClient(user, clientId) {
  const own = await pool.query('SELECT id FROM clients WHERE id = $1 AND deleted_at IS NULL', [clientId]);
  if (!own.rows[0]) throw bad(404, 'Client not found');
  const projects = await projectModel.listByClient(pool, clientId, { engineerId: user.role === 'site_engineer' ? user.id : undefined });
  if (!['admin', 'project_manager', 'accountant'].includes(user.role)) throw bad(403, 'You do not have permission to view invoices');
  const ids = projects.map((p) => p.id);
  const { rows } = ids.length ? await pool.query(`${SELECT} WHERE i.client_id = $1 AND i.project_id = ANY($2::int[]) AND i.status <> 'draft' ORDER BY i.invoice_date DESC, i.id DESC`, [clientId, ids]) : { rows: [] };
  const invoices = rows.map((r) => present(r));
  const adv = ids.length ? await pool.query(
    `SELECT COALESCE(SUM(r.amount - COALESCE(a.allocated, 0)), 0)::float8 AS unallocated FROM client_receipts r
       LEFT JOIN (SELECT receipt_id, SUM(amount) AS allocated FROM receipt_allocations GROUP BY receipt_id) a ON a.receipt_id = r.id
      WHERE r.client_id = $1 AND r.project_id = ANY($2::int[])`, [clientId, ids]) : { rows: [{ unallocated: 0 }] };
  const s = summarise(invoices);
  return { invoices, summary: { invoiced: s.invoiced, received: s.allocated, outstanding: s.outstanding, overdue: s.overdue, issued_count: s.issued_count, unallocated_advances: adv.rows[0].unallocated }, invoicing_available: true };
}

// ---- create / edit -----------------------------------------------------------------------------------------------

async function buildFields(db, project, body) {
  const description = v.text(body.description, 'Description', { max: 300, required: true });
  const invoiceDate = v.date(body.invoice_date ?? v.today(), 'Invoice date');
  const dueDate = body.due_date ? v.date(body.due_date, 'Due date') : null;
  if (dueDate && dueDate < invoiceDate) throw bad(400, 'Due date cannot be before the invoice date');
  let phaseId = null;
  if (body.phase_id) {
    phaseId = v.id(Number(body.phase_id), 'Phase');
    const ph = await db.query('SELECT id FROM project_phases WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL', [phaseId, project.id]);
    if (!ph.rows[0]) throw bad(400, 'The selected phase does not belong to this project');
  }
  const treatment = body.tax_treatment ?? 'non_gst';
  let items;
  let tax;
  if (Array.isArray(body.items) && body.items.length) {
    if (body.items.length > 50) throw bad(400, 'An invoice can have at most 50 lines');
    items = body.items.map((it, i) => {
      const q = Number(it.quantity ?? 1);
      const rate = v.money(it.unit_rate, `Line ${i + 1} rate`);
      if (!Number.isFinite(q) || q <= 0 || q > 1e7 || Math.round(q * 1000) / 1000 !== q) throw bad(400, `Line ${i + 1} quantity is not valid`);
      return { description: v.text(it.description, `Line ${i + 1} description`, { max: 300, required: true }), quantity: q, unit_rate: rate, amount: Math.round(q * rate * 100) / 100 };
    });
    const total = items.reduce((t, it) => t + Math.round(it.amount * 100), 0) / 100;
    tax = compute({ mode: 'exclusive', amount: total, treatment, rate: body.gst_rate });
  } else {
    const amount = v.money(body.amount, 'Amount');
    tax = compute({ mode: body.amount_mode === 'exclusive' ? 'exclusive' : 'inclusive', amount, treatment, rate: body.gst_rate });
    items = [{ description, quantity: 1, unit_rate: tax.taxable, amount: tax.taxable }];
  }
  return { description, invoiceDate, dueDate, phaseId, tax, items, contractRef: v.text(body.contract_ref, 'Contract reference', { max: 100 }), notes: v.text(body.notes, 'Notes', { max: 2000 }) };
}

async function writeItems(db, invoiceId, items) {
  await db.query('DELETE FROM invoice_items WHERE invoice_id = $1', [invoiceId]);
  for (const [i, it] of items.entries()) {
    await db.query('INSERT INTO invoice_items (invoice_id, line_no, description, quantity, unit_rate, amount) VALUES ($1, $2, $3, $4, $5, $6)', [invoiceId, i + 1, it.description, it.quantity, it.unit_rate, it.amount]);
  }
}

/** Inserts a DRAFT invoice inside the caller's transaction. */
export async function insertDraft(db, actor, project, body, key) {
  if (!project.client_id) throw bad(422, 'This project has no client, so it cannot be invoiced');
  if (!(await clientModel.lockActiveClientShared(db, project.client_id))) throw bad(422, 'This project\'s client has been deleted, so a new invoice cannot be created', 'CLIENT_DELETED');
  const f = await buildFields(db, project, body);
  const { rows } = await db.query(
    `INSERT INTO invoices (project_id, client_id, phase_id, invoice_date, due_date, description, contract_ref, notes, tax_treatment, gst_rate, taxable_amount, gst_amount, gross_amount, created_by, updated_by, client_request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14, $15) RETURNING id`,
    [project.id, project.client_id, f.phaseId, f.invoiceDate, f.dueDate, f.description, f.contractRef, f.notes, f.tax.treatment, f.tax.rate, f.tax.taxable, f.tax.gst, f.tax.gross, actor.id, key ?? null]);
  await writeItems(db, rows[0].id, f.items);
  return rows[0].id;
}

const fyOf = (date) => { const y = Number(date.slice(0, 4)); const start = Number(date.slice(5, 7)) >= 4 ? y : y - 1; return `${String(start).slice(2)}${String(start + 1).slice(2)}`; };

/** Finalises a draft: number (transactional counter), immutable company/client snapshots, document kind. No cash is created. */
export async function issueInTx(db, actor, invoiceId, ip) {
  const inv = await fetchInvoice(db, invoiceId, { lock: true });
  if (!inv) throw bad(404, 'Invoice not found');
  if (inv.status !== 'draft') throw bad(409, 'Only a draft invoice can be issued', 'NOT_DRAFT');
  const company = await getCompany(db);
  if (!company.legal_name) throw bad(422, 'Set the legal business name in Company Settings before issuing invoices', 'COMPANY_INCOMPLETE');
  if (inv.tax_treatment === 'gst' && !company.gstin) throw bad(422, 'A GST invoice needs the company GSTIN. Add it in Company Settings, or issue this invoice as Non-GST.', 'GSTIN_REQUIRED');
  const clientRow = (await db.query('SELECT name, company, email, phone, address, city, state, postal_code FROM clients WHERE id = $1', [inv.client_id])).rows[0];
  const issueDate = v.today();
  const fy = fyOf(issueDate);
  const { rows } = await db.query('INSERT INTO invoice_counters (fy, last_no) VALUES ($1, 1) ON CONFLICT (fy) DO UPDATE SET last_no = invoice_counters.last_no + 1 RETURNING last_no', [fy]);
  const number = `INV-${fy}-${String(rows[0].last_no).padStart(4, '0')}`;
  const kind = inv.tax_treatment === 'gst' && company.address ? 'tax_invoice' : 'invoice';
  const split = inv.tax_treatment === 'gst' ? splitGst(inv.gst_amount, company.state, clientRow.state) : null;
  const { gst_rates: _rates, updated_at: _at, ...companySnapshot } = company;
  await db.query(
    `UPDATE invoices SET status = 'issued', invoice_no = $2, issued_at = clock_timestamp(), issued_by = $3, updated_by = $3, company_snapshot = $4, client_snapshot = $5,
            document_kind = $6, tax_split = $7, updated_at = clock_timestamp() WHERE id = $1`,
    [invoiceId, number, actor.id, JSON.stringify(companySnapshot), JSON.stringify(clientRow), kind, split ? JSON.stringify(split) : null]);
  await audit(db, 'invoice_issued', actor, inv.project_id, { invoice_id: invoiceId, invoice_no: number, gross: inv.gross_amount }, ip);
  return number;
}

export async function create(actor, projectId, body, requestKey, ip) {
  const project = await loadProject(pool, actor, projectId, 'pay');
  v.requireBody(body);
  const key = v.requestKey(requestKey);
  return withTransaction(async (db) => {
    if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
    if (key) {
      const dup = await db.query('SELECT id FROM invoices WHERE created_by = $1 AND client_request_id = $2', [actor.id, key]);
      if (dup.rows[0]) return { created: false, invoice: await fetchInvoice(db, dup.rows[0].id) };
    }
    const id = await insertDraft(db, actor, project, body, key);
    await audit(db, 'invoice_created', actor, projectId, { invoice_id: id }, ip);
    if (body.issue === true || body.issue === 'true') await issueInTx(db, actor, id, ip);
    return { created: true, invoice: await fetchInvoice(db, id) };
  });
}

export async function updateDraft(actor, id, body, ip) {
  v.requireBody(body);
  const current = await fetchInvoice(pool, id);
  if (!current) throw bad(404, 'Invoice not found');
  const project = await loadProject(pool, actor, current.project_id, 'pay');
  return withTransaction(async (db) => {
    const inv = await fetchInvoice(db, id, { lock: true });
    if (inv.status !== 'draft') throw bad(409, 'Only a draft invoice can be edited. Issued invoices are immutable.', 'NOT_DRAFT');
    const f = await buildFields(db, project, { description: inv.description, invoice_date: inv.invoice_date, due_date: inv.due_date, phase_id: inv.phase_id, contract_ref: inv.contract_ref, notes: inv.notes, tax_treatment: inv.tax_treatment, gst_rate: inv.gst_rate, amount: inv.gross_amount, ...body });
    await db.query(
      `UPDATE invoices SET phase_id = $2, invoice_date = $3, due_date = $4, description = $5, contract_ref = $6, notes = $7, tax_treatment = $8, gst_rate = $9,
              taxable_amount = $10, gst_amount = $11, gross_amount = $12, updated_by = $13, updated_at = clock_timestamp() WHERE id = $1`,
      [id, f.phaseId, f.invoiceDate, f.dueDate, f.description, f.contractRef, f.notes, f.tax.treatment, f.tax.rate, f.tax.taxable, f.tax.gst, f.tax.gross, actor.id]);
    await writeItems(db, id, f.items);
    await audit(db, 'invoice_updated', actor, inv.project_id, { invoice_id: id }, ip);
    return { invoice: await fetchInvoice(db, id) };
  });
}

export async function issue(actor, id, ip) {
  const current = await fetchInvoice(pool, id);
  if (!current) throw bad(404, 'Invoice not found');
  await loadProject(pool, actor, current.project_id, 'pay');
  return withTransaction(async (db) => {
    await issueInTx(db, actor, id, ip);
    return { invoice: await fetchInvoice(db, id) };
  });
}

/** A draft is discarded; an issued invoice is cancelled only if NO payment is allocated (the number is kept, never reused). */
export async function cancel(actor, id, body, ip) {
  const current = await fetchInvoice(pool, id);
  if (!current) throw bad(404, 'Invoice not found');
  await loadProject(pool, actor, current.project_id, 'pay');
  const reason = v.text(body?.reason, 'Reason', { max: 500, required: true });
  return withTransaction(async (db) => {
    const inv = await fetchInvoice(db, id, { lock: true });
    if (inv.status === 'cancelled') throw bad(409, 'This invoice is already cancelled', 'ALREADY_CANCELLED');
    if (paise(inv.paid_amount) > 0) throw bad(409, 'This invoice has payments allocated to it. Payment reversal, refund and credit-note workflows are not available yet, so it cannot be cancelled.', 'HAS_PAYMENTS');
    await db.query("UPDATE invoices SET status = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = $2, cancel_reason = $3, updated_by = $2, updated_at = clock_timestamp() WHERE id = $1", [id, actor.id, reason]);
    await audit(db, 'invoice_cancelled', actor, inv.project_id, { invoice_id: id, invoice_no: inv.invoice_no, reason }, ip);
    return { invoice: await fetchInvoice(db, id) };
  });
}
