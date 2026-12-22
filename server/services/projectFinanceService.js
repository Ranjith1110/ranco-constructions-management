import pool from '../config/db.js';
import * as changeOrderModel from '../models/changeOrderModel.js';
import { paise } from './financeLedger.js';
import { canApprove, canPay, loadProject } from './projectAccess.js';
import { getBalanceSheet } from './balanceSheetService.js';
import { getCompany } from './companyService.js';
import * as v from './projectValidation.js';

// Project Finance overview. Cash figures come ONLY from the central ledger (project_finance); receivables come from invoices.
// These are deliberately different numbers and are never merged:
//   Revenue        = money actually received (ledger credits)         Net cash = Revenue - Expense (= ledger credits - debits)
//   Expense        = money actually paid (ledger debits)              Invoice outstanding = issued invoices - allocated receipts
//   Revised contract = original + approved variations (no cash)        Remaining contract = revised contract - client receipts
//   Unallocated advances = received but not yet applied to an invoice  Remaining spending budget = project budget - actual payments

const DATE = 'COALESCE(entry_date, created_at::date)';

export async function overview(user, projectId, query = {}) {
  const project = await loadProject(pool, user, projectId, 'finance');
  const from = query.from ? v.date(query.from, 'From') : null;
  const to = query.to ? v.date(query.to, 'To') : null;
  const [cash, all, contract, inv, adv, company, received] = await Promise.all([
    pool.query(
      `SELECT COALESCE(SUM(amount) FILTER (WHERE entry_type = 'income' AND category IS DISTINCT FROM 'reversal'), 0) AS credits,
              COALESCE(SUM(amount) FILTER (WHERE entry_type = 'expense' AND category IS DISTINCT FROM 'reversal'), 0) AS debits,
              COALESCE(SUM(amount) FILTER (WHERE entry_type = 'income' AND category = 'reversal'), 0) AS expense_reversed,
              COALESCE(SUM(amount) FILTER (WHERE entry_type = 'expense' AND category = 'reversal'), 0) AS income_reversed
         FROM project_finance WHERE project_id = $1 AND ($2::date IS NULL OR ${DATE} >= $2) AND ($3::date IS NULL OR ${DATE} <= $3)`, [projectId, from, to]),
    pool.query(
      `SELECT COALESCE(SUM(amount) FILTER (WHERE entry_type = 'expense' AND category IS DISTINCT FROM 'reversal'), 0) - COALESCE(SUM(amount) FILTER (WHERE entry_type = 'income' AND category = 'reversal'), 0) AS spent
         FROM project_finance WHERE project_id = $1`, [projectId]),
    changeOrderModel.summary(pool, projectId),
    pool.query(
      `SELECT COUNT(*)::int AS issued_count,
              COALESCE(SUM(i.gross_amount), 0) AS invoiced, COALESCE(SUM(COALESCE(a.paid, 0)), 0) AS allocated,
              COALESCE(SUM(i.gross_amount - COALESCE(a.paid, 0)), 0) AS outstanding,
              COALESCE(SUM(i.gross_amount - COALESCE(a.paid, 0)) FILTER (WHERE i.due_date < $2::date AND i.gross_amount - COALESCE(a.paid, 0) > 0), 0) AS overdue
         FROM invoices i LEFT JOIN (SELECT invoice_id, SUM(amount) AS paid FROM receipt_allocations GROUP BY invoice_id) a ON a.invoice_id = i.id
        WHERE i.project_id = $1 AND i.status = 'issued'`, [projectId, v.today()]),
    pool.query(
      `SELECT COALESCE(SUM(r.amount - COALESCE(a.allocated, 0)), 0) AS unallocated FROM client_receipts r
         LEFT JOIN (SELECT receipt_id, SUM(amount) AS allocated FROM receipt_allocations GROUP BY receipt_id) a ON a.receipt_id = r.id WHERE r.project_id = $1`, [projectId]),
    getCompany(),
    pool.query("SELECT COALESCE(SUM(amount), 0) AS received FROM project_finance WHERE project_id = $1 AND entry_type = 'income' AND COALESCE(category, 'client_receipt') IN ('client_receipt', 'change_order_receipt')", [projectId]),
  ]);
  const c = cash.rows[0];
  const revenue = paise(c.credits) - paise(c.income_reversed);
  const expense = paise(c.debits) - paise(c.expense_reversed);
  const spent = paise(all.rows[0].spent);
  const budget = paise(project.budget);
  const revised = paise(contract.revised_contract);
  const i = inv.rows[0];
  return {
    project: { id: project.id, name: project.name, status: project.status, client_id: project.client_id ?? null, client_name: project.client_name ?? null, budget: budget / 100 },
    period: { from, to },
    kpis: { revenue: revenue / 100, expense: expense / 100, net_cash: (revenue - expense) / 100, invoice_outstanding: paise(i.outstanding) / 100 },
    contract: {
      original_contract: contract.original_contract, approved_variations: contract.approved_variations, approved_count: (await pool.query("SELECT COUNT(*)::int AS n FROM change_orders WHERE project_id = $1 AND status = 'approved'", [projectId])).rows[0].n,
      revised_contract: revised / 100, pending_review_amount: contract.pending_review_amount,
      client_receipts_to_date: paise(received.rows[0].received) / 100, remaining_contract_amount: Math.max(revised - paise(received.rows[0].received), 0) / 100,
    },
    invoices: { issued_count: i.issued_count, invoiced: paise(i.invoiced) / 100, allocated: paise(i.allocated) / 100, outstanding: paise(i.outstanding) / 100, overdue: paise(i.overdue) / 100 },
    unallocated_advances: paise(adv.rows[0].unallocated) / 100,
    budget: { project_budget: budget / 100, spent: spent / 100, remaining_spending_budget: (budget - spent) / 100, over_budget: budget > 0 && spent > budget },
    company: { ready_for_invoices: Boolean(company.legal_name), has_gstin: Boolean(company.gstin), state: company.state ?? null },
    gst_rates: company.gst_rates,
    capabilities: { can_pay: canPay(user), can_approve: canApprove(user) },
  };
}

/** The ledger view: exactly the Balance Sheet's rows (same opening balance and running balance), plus search and source filters. */
export async function transactions(user, projectId, query = {}) {
  const sheet = await getBalanceSheet(user, projectId, { range: query.range, from: query.from, to: query.to });
  const search = String(query.search ?? '').trim().toLowerCase().slice(0, 80);
  const source = query.source ? String(query.source) : null;
  const rows = sheet.ledger.rows.filter((r) => (!source || (r.source_module ?? 'manual') === source)
    && (!search || [r.voucher_no, r.particulars, r.party, r.reference].some((x) => String(x ?? '').toLowerCase().includes(search))));
  const sources = [...new Set(sheet.ledger.rows.map((r) => r.source_module ?? 'manual'))];
  return { period: sheet.period, opening_balance: sheet.ledger.opening_balance, total_credits: sheet.ledger.total_credits, total_debits: sheet.ledger.total_debits, net_cash: sheet.ledger.total_credits - sheet.ledger.total_debits, closing_balance: sheet.ledger.closing_balance, rows, sources, filtered: Boolean(search || source) };
}
