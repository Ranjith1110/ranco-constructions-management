import pool from '../config/db.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import { PAYMENT_MODES } from '../utils/projectConstants.js';
import * as authModel from '../models/authModel.js';
import * as projectModel from '../models/projectModel.js';
import * as subcontractModel from '../models/subcontractModel.js';
import * as assetModel from '../models/assetModel.js';
import { compute } from '../utils/tax.js';
import { paise, postTransaction } from './financeLedger.js';
import { canApprove, canPay, canViewFinance, loadProject } from './projectAccess.js';
import * as labour from './labourService.js';
import * as subcontract from './subcontractService.js';
import * as assets from './assetService.js';
import * as v from './projectValidation.js';

// Add Expense. Labour, subcontractor and equipment payments are ALWAYS delegated to the module that owns the payable
// (so its paid totals, history and its single ledger DEBIT stay correct and nothing is posted twice). Vendor and "other"
// payments that have no payable record are direct expenses (direct_expenses + one ledger DEBIT).

const bad = (status, message, code) => new HttpError(status, message, code);
const SOURCES = ['vendor', 'labour', 'subcontractor', 'equipment', 'other'];
const SOURCE_LABEL = { direct_expense: 'Direct expense', labour_payment: 'Labour', subcontract_payment: 'Subcontractor', asset_posting: 'Equipment', manual: 'Manual entry', change_order_receipt: 'Change order', expense_reversal: 'Reversal' };
const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// ---- categories -----------------------------------------------------------------------------------------------------

export async function listCategories(user, { archived } = {}) {
  if (!canViewFinance(user)) throw bad(403, 'You do not have permission to view expense categories');
  const { rows } = await pool.query(
    `SELECT c.id, c.name, c.is_system, c.archived_at, (SELECT COUNT(*)::int FROM direct_expenses d WHERE d.category_id = c.id) AS usage_count
       FROM expense_categories c WHERE ($1 OR c.archived_at IS NULL) ORDER BY lower(c.name)`, [archived === 'true']);
  return { categories: rows };
}

export async function createCategory(actor, body, ip) {
  if (!canPay(actor)) throw bad(403, 'Only an admin or accountant can manage expense categories');
  v.requireBody(body);
  const name = squash(v.text(body.name, 'Category name', { max: 80, required: true }));
  try {
    const { rows } = await pool.query('INSERT INTO expense_categories (name, name_key, created_by) VALUES ($1, $2, $3) RETURNING id, name, is_system, archived_at', [name, name.toLowerCase(), actor.id]);
    await authModel.recordAudit(pool, { event: 'expense_category_created', actorId: actor.id, detail: { id: rows[0].id, name }, ip });
    return { category: { ...rows[0], usage_count: 0 } };
  } catch (error) {
    if (error.code === '23505') throw bad(409, 'A category with this name already exists', 'DUPLICATE');
    throw error;
  }
}

export async function updateCategory(actor, id, body, ip) {
  if (!canPay(actor)) throw bad(403, 'Only an admin or accountant can manage expense categories');
  v.requireBody(body);
  return withTransaction(async (db) => {
    const cat = (await db.query('SELECT * FROM expense_categories WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!cat) throw bad(404, 'Category not found');
    if (body.name !== undefined) {
      if (cat.is_system) throw bad(409, 'Built-in categories cannot be renamed', 'SYSTEM_CATEGORY');
      const name = squash(v.text(body.name, 'Category name', { max: 80, required: true }));
      try { await db.query('UPDATE expense_categories SET name = $2, name_key = $3 WHERE id = $1', [id, name, name.toLowerCase()]); } catch (error) {
        if (error.code === '23505') throw bad(409, 'A category with this name already exists', 'DUPLICATE');
        throw error;
      }
    }
    if (body.archived !== undefined) {
      if (body.archived === true) {
        const used = (await db.query('SELECT COUNT(*)::int AS n FROM direct_expenses WHERE category_id = $1', [id])).rows[0].n;
        if (used > 0) throw bad(409, 'This category is used by recorded expenses, so it cannot be archived. Its history is preserved.', 'IN_USE');
        await db.query('UPDATE expense_categories SET archived_at = COALESCE(archived_at, clock_timestamp()) WHERE id = $1', [id]);
      } else await db.query('UPDATE expense_categories SET archived_at = NULL WHERE id = $1', [id]);
    }
    await authModel.recordAudit(db, { event: 'expense_category_updated', actorId: actor.id, detail: { id }, ip });
    const { rows } = await db.query('SELECT id, name, is_system, archived_at FROM expense_categories WHERE id = $1', [id]);
    return { category: rows[0] };
  });
}

// ---- options for the Add Expense dialog ---------------------------------------------------------------------------------

export async function options(user, projectId) {
  const project = await loadProject(pool, user, projectId, 'finance');
  const [phases, vendors, workers, subs, equip, cats, spent] = await Promise.all([
    pool.query('SELECT id, name FROM project_phases WHERE project_id = $1 AND deleted_at IS NULL ORDER BY sequence_order, id', [projectId]),
    pool.query("SELECT id, name, trade FROM vendors WHERE status = 'active' ORDER BY lower(name) LIMIT 500"),
    pool.query(
      `SELECT a.id AS assignment_id, w.name, cat.name AS category, COALESCE(e.earned, 0)::float8 AS earned, COALESCE(p.paid, 0)::float8 AS paid
         FROM project_labour_assignments a JOIN labour_workers w ON w.id = a.worker_id LEFT JOIN labour_categories cat ON cat.id = w.category_id
         LEFT JOIN (SELECT assignment_id, SUM(earned) AS earned FROM labour_attendance GROUP BY assignment_id) e ON e.assignment_id = a.id
         LEFT JOIN (SELECT assignment_id, SUM(amount) AS paid FROM labour_payments GROUP BY assignment_id) p ON p.assignment_id = a.id
        WHERE a.project_id = $1 AND a.status = 'active' ORDER BY lower(w.name)`, [projectId]),
    subcontractModel.list(pool, projectId, { escapeLike: projectModel.escapeLike }),
    assetModel.costSummary(pool, { projectId }),
    pool.query('SELECT id, name FROM expense_categories WHERE archived_at IS NULL ORDER BY lower(name)'),
    pool.query("SELECT COALESCE(SUM(amount) FILTER (WHERE entry_type = 'expense' AND category IS DISTINCT FROM 'reversal'), 0) - COALESCE(SUM(amount) FILTER (WHERE entry_type = 'income' AND category = 'reversal'), 0) AS spent FROM project_finance WHERE project_id = $1", [projectId]),
  ]);
  const spentP = paise(spent.rows[0].spent);
  return {
    phases: phases.rows, categories: cats.rows, vendors: vendors.rows, payment_modes: PAYMENT_MODES,
    workers: workers.rows.map((w) => ({ ...w, due: Math.max(paise(w.earned) - paise(w.paid), 0) / 100, advance: Math.max(paise(w.paid) - paise(w.earned), 0) / 100 })),
    subcontracts: subs.filter((s) => ['executed', 'in_progress', 'completed'].includes(s.status)).map((s) => ({ id: s.id, ref: s.ref, vendor_name: s.vendor_name, scope: s.scope, status: s.status, contract_value: Number(s.contract_value), paid: Number(s.paid_total), remaining: Math.max(paise(s.contract_value) - paise(s.paid_total), 0) / 100 })),
    equipment: equip.filter((e) => paise(e.unposted_amount) > 0).map((e) => ({ asset_id: e.asset_id, asset_code: e.asset_code, name: e.asset_name, unposted: Number(e.unposted_amount) })),
    budget: { project_budget: Number(project.budget), spent: spentP / 100, remaining: (paise(project.budget) - spentP) / 100, over_budget: spentP > paise(project.budget) && paise(project.budget) > 0 },
  };
}

// ---- recording ------------------------------------------------------------------------------------------------------

function directFields(body) {
  const type = v.oneOf(body.payment_type ?? 'full', 'Payment type', ['advance', 'partial', 'full']);
  const paidOn = v.date(body.paid_on ?? v.today(), 'Payment date');
  if (paidOn > v.today()) throw bad(400, 'Payment date cannot be in the future');
  const amount = v.money(body.amount, 'Amount');
  const tax = compute({ mode: body.amount_mode === 'exclusive' ? 'exclusive' : 'inclusive', amount, treatment: body.tax_treatment ?? 'non_gst', rate: body.gst_rate });
  return {
    type, paidOn, tax, mode: v.oneOf(body.payment_mode, 'Payment mode', PAYMENT_MODES),
    description: v.text(body.description, 'Description', { max: 300, required: true }),
    reference: v.text(body.reference, 'Reference', { max: 100 }), billRef: v.text(body.bill_ref, 'Bill reference', { max: 100 }), notes: v.text(body.notes, 'Notes', { max: 2000 }),
  };
}

export async function recordExpense(actor, projectId, body, requestKey, ip) {
  await loadProject(pool, actor, projectId, 'pay');
  v.requireBody(body);
  const key = v.requestKey(requestKey);
  const source = v.oneOf(body.source, 'Expense source', SOURCES);
  const common = { paid_on: body.paid_on, payment_mode: body.payment_mode, reference: body.reference, notes: body.notes };

  if (source === 'labour') {
    const id = v.id(Number(body.assignment_id), 'Worker');
    const res = await labour.recordPayment(actor, projectId, id, { ...common, payment_type: body.payment_type, amount: body.amount }, key, ip);
    const pay = (await pool.query('SELECT voucher_no, amount::float8 AS amount FROM labour_payments WHERE id = $1', [res.payment_id])).rows[0];
    return { created: res.created, source, payment_id: res.payment_id, voucher_no: pay?.voucher_no, amount: pay?.amount, balance: res.balance };
  }
  if (source === 'subcontractor') {
    const id = v.id(Number(body.subcontract_id), 'Subcontract');
    const type = body.payment_type === 'full' ? 'final' : body.payment_type;
    const res = await subcontract.recordPayment(actor, projectId, id, { ...common, payment_type: type, amount: body.amount }, key, ip);
    return { created: res.created, source, payment_id: res.payment_id, voucher_no: res.voucher_no, subcontract: res.subcontract };
  }
  if (source === 'equipment') {
    const res = await assets.postCosts(actor, projectId, { ...common, asset_id: body.asset_id || undefined }, key, ip);
    return { created: res.created, source, payment_id: res.posting_id, voucher_no: res.voucher_no, amount: res.amount };
  }

  // vendor (no payable record) and other: direct expense
  const f = directFields(body);
  return withTransaction(async (db) => {
    if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
    if (key) {
      const dup = await db.query('SELECT id, voucher_no, amount::float8 AS amount FROM direct_expenses WHERE recorded_by = $1 AND client_request_id = $2', [actor.id, key]);
      if (dup.rows[0]) return { created: false, source, payment_id: dup.rows[0].id, voucher_no: dup.rows[0].voucher_no, amount: dup.rows[0].amount };
    }
    let phaseId = null;
    if (body.phase_id) {
      phaseId = v.id(Number(body.phase_id), 'Phase');
      if (!(await db.query('SELECT 1 FROM project_phases WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL', [phaseId, projectId])).rows[0]) throw bad(400, 'The selected phase does not belong to this project');
    }
    let categoryId = null;
    let categoryName = null;
    if (body.category_id) {
      categoryId = v.id(Number(body.category_id), 'Category');
      const cat = (await db.query('SELECT name, archived_at FROM expense_categories WHERE id = $1', [categoryId])).rows[0];
      if (!cat || cat.archived_at) throw bad(400, 'Choose an active expense category');
      categoryName = cat.name;
    } else if (source === 'other') throw bad(400, 'Choose an expense category');
    let vendorId = null;
    let payee = v.text(body.payee, 'Payee', { max: 150 });
    if (source === 'vendor') {
      vendorId = v.id(Number(body.vendor_id), 'Vendor');
      const vendor = (await db.query("SELECT name FROM vendors WHERE id = $1 AND status = 'active'", [vendorId])).rows[0];
      if (!vendor) throw bad(400, 'Choose an active vendor');
      payee = vendor.name;
    }
    const { rows } = await db.query(
      `INSERT INTO direct_expenses (project_id, phase_id, category_id, source, vendor_id, payee, description, payment_type, tax_treatment, gst_rate, taxable_amount, gst_amount, amount,
                                    paid_on, payment_mode, reference, bill_ref, notes, recorded_by, client_request_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20) RETURNING id`,
      [projectId, phaseId, categoryId, source, vendorId, payee, f.description, f.type, f.tax.treatment, f.tax.rate, f.tax.taxable, f.tax.gst, f.tax.gross, f.paidOn, f.mode, f.reference, f.billRef, f.notes, actor.id, key ?? null]);
    const ledgerCategory = source === 'vendor' ? 'vendor' : (categoryName === 'Site Expenses' ? 'site_expense' : 'other_expense');
    const entry = await postTransaction(db, {
      projectId, direction: 'DEBIT', category: ledgerCategory, amount: f.tax.gross, date: f.paidOn, sourceModule: 'direct_expense', sourceId: rows[0].id,
      description: `${f.description}${categoryName ? ` (${categoryName})` : ''}`, paymentMode: f.mode, reference: f.reference, party: payee, actorId: actor.id,
    });
    await db.query('UPDATE direct_expenses SET voucher_no = $2, ledger_id = $3 WHERE id = $1', [rows[0].id, entry.voucher_no, entry.id]);
    await db.query('UPDATE project_finance SET payment_type = $2 WHERE id = $1', [entry.id, { advance: 'Advance Payment', partial: 'Partial Payment', full: 'Full Payment' }[f.type]]);
    await authModel.recordAudit(db, { event: 'direct_expense', actorId: actor.id, detail: { project_id: projectId, expense_id: rows[0].id, amount: f.tax.gross, source }, ip });
    return { created: true, source, payment_id: rows[0].id, voucher_no: entry.voucher_no, amount: f.tax.gross };
  });
}

// ---- log --------------------------------------------------------------------------------------------------------------

/** Expense log = the ledger's actual outgoing payments (one row per payment), enriched with direct-expense detail. */
export async function listExpenses(user, projectId, query = {}) {
  await loadProject(pool, user, projectId, 'finance');
  const params = [projectId];
  const where = ["f.project_id = $1", "f.entry_type = 'expense'", "f.category IS DISTINCT FROM 'reversal'"];
  if (query.search) { params.push(`%${String(query.search).slice(0, 80).replace(/[\\%_]/g, (m) => `\\${m}`)}%`); where.push(`(f.description ILIKE $${params.length} OR f.vendor_or_party ILIKE $${params.length} OR f.voucher_no ILIKE $${params.length})`); }
  if (query.source) { params.push(String(query.source)); where.push(`COALESCE(f.source_module, 'manual') = $${params.length}`); }
  if (query.from) { params.push(v.date(query.from, 'From')); where.push(`COALESCE(f.entry_date, f.created_at::date) >= $${params.length}`); }
  if (query.to) { params.push(v.date(query.to, 'To')); where.push(`COALESCE(f.entry_date, f.created_at::date) <= $${params.length}`); }
  const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
  const offset = Math.max(Number(query.offset) || 0, 0);
  const { rows } = await pool.query(
    `SELECT f.id AS ledger_id, f.voucher_no, COALESCE(f.entry_date, f.created_at::date)::text AS date, f.amount::float8 AS amount, f.description, f.vendor_or_party AS payee,
            COALESCE(f.source_module, 'manual') AS source_module, f.source_id, f.payment_mode, f.reference, u.name AS recorded_by_name,
            d.id AS expense_id, c.name AS category_name, d.tax_treatment, d.gst_rate::float8 AS gst_rate, d.taxable_amount::float8 AS taxable_amount, d.gst_amount::float8 AS gst_amount,
            d.bill_ref, d.payment_type, d.reversed_at, d.reversal_reason, ph.name AS phase_name, COUNT(*) OVER()::int AS total
       FROM project_finance f
       LEFT JOIN users u ON u.id = f.recorded_by
       LEFT JOIN direct_expenses d ON f.source_module = 'direct_expense' AND d.id = f.source_id
       LEFT JOIN expense_categories c ON c.id = d.category_id
       LEFT JOIN project_phases ph ON ph.id = d.phase_id
      WHERE ${where.join(' AND ')} ORDER BY COALESCE(f.entry_date, f.created_at::date) DESC, f.id DESC LIMIT ${limit} OFFSET ${offset}`, params);
  const canReverse = canApprove(user);
  return {
    expenses: rows.map(({ total: _t, ...r }) => ({ ...r, source_label: SOURCE_LABEL[r.source_module] ?? r.source_module, reversible: canReverse && r.source_module === 'direct_expense' && !r.reversed_at })),
    total: rows[0]?.total ?? 0, limit, offset,
  };
}

/** Reverses a DIRECT expense with an opposite ledger entry. Payments owned by Labour/Subcontractor/Equipment cannot be reversed here (their paid totals live in those modules). */
export async function reverseExpense(actor, projectId, ledgerId, body, ip) {
  await loadProject(pool, actor, projectId, 'approve');
  v.requireBody(body);
  const reason = v.text(body.reason, 'Reason', { max: 500, required: true });
  return withTransaction(async (db) => {
    if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
    const row = (await db.query("SELECT id, source_module, source_id, amount, entry_type, voucher_no, category FROM project_finance WHERE id = $1 AND project_id = $2 FOR UPDATE", [ledgerId, projectId])).rows[0];
    if (!row || row.entry_type !== 'expense' || row.category === 'reversal') throw bad(404, 'Expense not found');
    if (row.source_module !== 'direct_expense') throw bad(422, 'This payment belongs to the Labour, Subcontractor or Equipment module. Its paid totals cannot be safely reversed from Finance yet, so it was not changed.', 'REVERSAL_UNSUPPORTED');
    const exp = (await db.query('SELECT id, reversed_at FROM direct_expenses WHERE id = $1 FOR UPDATE', [row.source_id])).rows[0];
    if (exp.reversed_at) throw bad(409, 'This expense has already been reversed', 'ALREADY_REVERSED');
    const entry = await postTransaction(db, {
      projectId, direction: 'CREDIT', category: 'reversal', amount: row.amount, date: v.today(), sourceModule: 'expense_reversal', sourceId: exp.id,
      description: `Reversal of ${row.voucher_no} (correction, not a cash refund): ${reason}`, party: null, actorId: actor.id,
    });
    await db.query('UPDATE project_finance SET reversal_of = $2 WHERE id = $1', [entry.id, ledgerId]);
    await db.query('UPDATE direct_expenses SET reversed_at = clock_timestamp(), reversed_by = $2, reversal_reason = $3, reversal_ledger_id = $4 WHERE id = $1', [exp.id, actor.id, reason, entry.id]);
    await authModel.recordAudit(db, { event: 'expense_reversed', actorId: actor.id, detail: { project_id: projectId, expense_id: exp.id, ledger_id: ledgerId, reason }, ip });
    return { reversed: true, reversal_voucher_no: entry.voucher_no };
  });
}
