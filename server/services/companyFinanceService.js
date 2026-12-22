import pool from '../config/db.js';
import * as authModel from '../models/authModel.js';
import { env } from '../config/env.js';
import { HttpError } from '../utils/httpError.js';
import { buildPdf } from '../utils/simplePdf.js';
import { buildXlsx } from '../utils/simpleXlsx.js';
import { resolveRange } from './balanceSheetService.js';
import { paise } from './financeLedger.js';
import { canViewFinance } from './projectAccess.js';
import { companyLogoForPdf, getCompany } from './companyService.js';
import { today } from './projectValidation.js';

// Company-level Finance. NOTHING is stored here: every figure is an aggregate over the existing records.
//   Cash:   project_finance (the project cash ledger) + payroll_payments + staff_advances (staff salary cash has no project).
//   Billing: invoices + receipt_allocations.   Commitments: purchase orders, subcontracts, labour wages earned.
// "Net cash" = money received - money paid out. It is a cash-movement figure, not accounting profit.

const bad = (status, message, code) => new HttpError(status, message, code);
export const requireViewer = (user) => { if (!canViewFinance(user)) throw bad(403, 'You do not have permission to view company finances'); };

export const CATEGORY_LABEL = {
    client_receipt: 'Client receipts', change_order_receipt: 'Change order receipts', other_income: 'Other income', reversal: 'Reversals',
    labour: 'Labour payments', subcontractor: 'Subcontractor payments', equipment: 'Equipment expenses', vendor: 'Vendor payments', procurement: 'Procurement payments',
    site_expense: 'Direct site expenses', staff_payroll: 'Staff salaries', staff_advance: 'Staff advances', other_expense: 'Other expenses',
};
const SOURCE_LABEL = {
    client_receipt: 'Client receipt', change_order_receipt: 'Change order receipt', labour_payment: 'Labour payment', subcontract_payment: 'Subcontract payment', asset_posting: 'Equipment',
    po_payment: 'Purchase order payment', direct_expense: 'Direct expense', expense_reversal: 'Expense reversal', payroll_payment: 'Salary payment', staff_advance: 'Staff advance', manual: 'Manual entry',
};

// One read-only view of every cash source. rank keeps ordering stable between sources that share a date.
const LEDGER_CTE = `
  ledger AS (
    SELECT 0 AS rank, f.id AS src_id, f.project_id, COALESCE(f.entry_date, f.created_at::date) AS date, f.voucher_no,
           COALESCE(f.category, CASE f.entry_type WHEN 'income' THEN 'client_receipt' ELSE 'other_expense' END) AS category,
           CASE f.entry_type WHEN 'income' THEN 'CREDIT' ELSE 'DEBIT' END AS direction, f.amount, f.description, f.vendor_or_party AS party,
           COALESCE(f.source_module, 'manual') AS source_module, f.source_id AS related_id, f.payment_mode, f.reference, f.recorded_by
      FROM project_finance f
    UNION ALL
    SELECT 1, p.id, NULL, p.paid_on, p.voucher_no, 'staff_payroll', 'DEBIT', p.amount, 'Salary payment - ' || u.name, u.name, 'payroll_payment', p.line_id, p.payment_mode, p.reference, p.recorded_by
      FROM payroll_payments p JOIN users u ON u.id = p.user_id
    UNION ALL
    SELECT 2, a.id, NULL, a.advance_date, a.voucher_no, 'staff_advance', 'DEBIT', a.amount, 'Staff advance - ' || u.name, u.name, 'staff_advance', a.id, a.payment_mode, a.reference, a.recorded_by
      FROM staff_advances a JOIN users u ON u.id = a.user_id
  )`;
const SIGNED = "CASE direction WHEN 'CREDIT' THEN amount ELSE -amount END";
// Income = money in (reversal credits are returned expenses, so they reduce outgoing instead). Outgoing = money out net of returns.
const IS_INCOME = "(direction = 'CREDIT' AND category <> 'reversal')";
const IS_REVERSAL_IN = "(direction = 'CREDIT' AND category = 'reversal')";

async function projectScope(user, projectId) {
    requireViewer(user);
    if (projectId === undefined) return null;
    const { rows } = await pool.query('SELECT id, name FROM projects WHERE id = $1', [projectId]);
    if (!rows[0]) throw bad(404, 'Project not found');
    return rows[0];
}
const idParam = (value) => {
    if (value === undefined || value === '') return undefined;
    if (!/^\d+$/.test(String(value)) || Number(value) < 1 || Number(value) > 2147483647) throw bad(400, 'The project filter is not valid');
    return Number(value);
};
const filterSql = (params, { projectId, from, to }) => {
    const where = [];
    if (projectId) { params.push(projectId); where.push(`project_id = $${params.length}`); }
    if (from) { params.push(from); where.push(`date >= $${params.length}`); }
    if (to) { params.push(to); where.push(`date <= $${params.length}`); }
    return where;
};
const money = (p) => Number(p) / 100;
const asDate = (text) => new Date(`${text}T00:00:00Z`);
const shiftMonths = (ym, delta) => { const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + delta, 1)); return d.toISOString().slice(0, 7); };

/** Projects a finance viewer can filter or post to (every project that has not been deleted). */
export async function projectOptions(user) {
    requireViewer(user);
    const { rows } = await pool.query('SELECT p.id, p.name, p.status, p.client_id, p.client_name FROM projects p WHERE p.deleted_at IS NULL ORDER BY lower(p.name), p.id');
    return { projects: rows, can_record: ['admin', 'accountant'].includes(user.role) };
}

// ---- totals ---------------------------------------------------------------------------------------------------------------

export async function cashTotals(db, { projectId, from, to } = {}) {
    const params = [];
    const where = filterSql(params, { projectId, from, to });
    const { rows } = await db.query(
        `WITH ${LEDGER_CTE}
         SELECT COALESCE(SUM(amount) FILTER (WHERE ${IS_INCOME}), 0) AS income,
                COALESCE(SUM(amount) FILTER (WHERE direction = 'DEBIT'), 0) AS debits,
                COALESCE(SUM(amount) FILTER (WHERE ${IS_REVERSAL_IN}), 0) AS returned,
                COALESCE(SUM(amount) FILTER (WHERE direction = 'CREDIT'), 0) AS credits
           FROM ledger ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`, params);
    const income = paise(rows[0].income); const debits = paise(rows[0].debits); const returned = paise(rows[0].returned);
    return { income, outgoing: debits - returned, net: income - (debits - returned), credits: paise(rows[0].credits), debits };
}

async function invoiceRows(db, { projectId } = {}) {
    const params = [];
    let extra = '';
    if (projectId) { params.push(projectId); extra = ` AND i.project_id = $${params.length}`; }
    const { rows } = await db.query(
        `SELECT i.id, i.invoice_no, i.project_id, p.name AS project_name, c.name AS client_name, i.invoice_date::text AS invoice_date, i.due_date::text AS due_date,
                i.gross_amount, COALESCE(a.paid, 0) AS paid
           FROM invoices i JOIN projects p ON p.id = i.project_id JOIN clients c ON c.id = i.client_id
           LEFT JOIN (SELECT invoice_id, SUM(amount) AS paid FROM receipt_allocations GROUP BY invoice_id) a ON a.invoice_id = i.id
          WHERE i.status = 'issued'${extra} ORDER BY i.due_date NULLS LAST, i.id`, params);
    const now = today();
    return rows.map((r) => {
        const out = paise(r.gross_amount) - paise(r.paid);
        const overdue = out > 0 && Boolean(r.due_date) && r.due_date < now;
        const daysOverdue = overdue ? Math.round((asDate(now) - asDate(r.due_date)) / 86400000) : 0;
        return { ...r, gross_amount: Number(r.gross_amount), paid_amount: Number(r.paid), outstanding_amount: Math.max(out, 0) / 100, overdue, days_overdue: daysOverdue, status: out <= 0 ? 'Paid' : paise(r.paid) > 0 ? 'Partially paid' : 'Unpaid' };
    });
}

export async function overdueInvoices(user, query = {}) {
    requireViewer(user);
    const projectId = idParam(query.project_id);
    if (projectId) await projectScope(user, projectId);
    const rows = (await invoiceRows(pool, { projectId })).filter((r) => r.overdue).sort((a, b) => b.days_overdue - a.days_overdue || a.id - b.id);
    return { as_of: today(), timezone: env.businessTimeZone, total_outstanding: rows.reduce((t, r) => t + paise(r.outstanding_amount), 0) / 100, count: rows.length, invoices: rows };
}

// ---- trends ---------------------------------------------------------------------------------------------------------------

const GRAIN = { month: { sql: "to_char(date, 'YYYY-MM')", def: 6, max: 36 }, quarter: { sql: "to_char(date, 'YYYY-\"Q\"Q')", def: 4, max: 20 }, year: { sql: "to_char(date, 'YYYY')", def: 3, max: 10 } };
function periodKeys(grain, count, now) {
    const ym = now.slice(0, 7);
    const keys = [];
    if (grain === 'month') for (let i = count - 1; i >= 0; i -= 1) keys.push(shiftMonths(ym, -i));
    else if (grain === 'quarter') {
        const q = Math.floor((Number(ym.slice(5, 7)) - 1) / 3); const y = Number(ym.slice(0, 4));
        for (let i = count - 1; i >= 0; i -= 1) { const idx = y * 4 + q - i; keys.push(`${Math.floor(idx / 4)}-Q${(idx % 4) + 1}`); }
    } else for (let i = count - 1; i >= 0; i -= 1) keys.push(String(Number(ym.slice(0, 4)) - i));
    return keys;
}
const keyStart = (grain, key) => (grain === 'month' ? `${key}-01` : grain === 'year' ? `${key}-01-01` : `${key.slice(0, 4)}-${String((Number(key.slice(6)) - 1) * 3 + 1).padStart(2, '0')}-01`);
const keyEnd = (grain, key) => {
    const start = keyStart(grain, key);
    const months = grain === 'month' ? 1 : grain === 'quarter' ? 3 : 12;
    const d = new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)) - 1 + months, 0));
    return d.toISOString().slice(0, 10);
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const keyLabel = (grain, key) => (grain === 'month' ? `${MONTHS[Number(key.slice(5)) - 1]} ${key.slice(0, 4)}` : grain === 'quarter' ? `${key.slice(5)} ${key.slice(0, 4)}` : key);

export async function trends(user, query = {}) {
    requireViewer(user);
    const grain = query.granularity ?? 'month';
    if (!GRAIN[grain]) throw bad(400, 'Granularity must be month, quarter or year');
    const count = query.periods === undefined ? GRAIN[grain].def : Number(query.periods);
    if (!Number.isInteger(count) || count < 1 || count > GRAIN[grain].max) throw bad(400, `Choose between 1 and ${GRAIN[grain].max} periods`);
    const projectId = idParam(query.project_id);
    if (projectId) await projectScope(user, projectId);
    const keys = periodKeys(grain, count, today());
    const params = [];
    const where = filterSql(params, { projectId, from: keyStart(grain, keys[0]), to: keyEnd(grain, keys[keys.length - 1]) });
    const { rows } = await pool.query(
        `WITH ${LEDGER_CTE}
         SELECT ${GRAIN[grain].sql} AS period,
                COALESCE(SUM(amount) FILTER (WHERE ${IS_INCOME}), 0) AS income,
                COALESCE(SUM(amount) FILTER (WHERE direction = 'DEBIT'), 0) - COALESCE(SUM(amount) FILTER (WHERE ${IS_REVERSAL_IN}), 0) AS expenses
           FROM ledger WHERE ${where.join(' AND ')} GROUP BY 1`, params);
    const byKey = new Map(rows.map((r) => [r.period, r]));
    const series = keys.map((key) => {
        const r = byKey.get(key);
        const income = r ? paise(r.income) : 0; const expenses = r ? paise(r.expenses) : 0;
        return { key, label: keyLabel(grain, key), from: keyStart(grain, key), to: keyEnd(grain, key), income: money(income), expenses: money(expenses), net_cash: money(income - expenses) };
    });
    const sum = (f) => series.reduce((t, r) => t + paise(r[f]), 0) / 100;
    return { granularity: grain, periods: count, timezone: env.businessTimeZone, project_id: projectId ?? null, series, totals: { income: sum('income'), expenses: sum('expenses'), net_cash: sum('net_cash') } };
}

// ---- overview -------------------------------------------------------------------------------------------------------------

async function payrollPanel(user, month) {
    if (user.role !== 'admin') return { visible: false, reason: 'Payroll details are visible to an administrator only.' };
    const m = month ?? `${today().slice(0, 7)}-01`;
    const run = (await pool.query(
        `SELECT r.id, r.status, r.pay_month::text AS pay_month, COUNT(l.id)::int AS staff_count, COALESCE(SUM(l.net_salary), 0) AS total, COALESCE(SUM(l.paid_amount), 0) AS paid
           FROM payroll_runs r LEFT JOIN payroll_lines l ON l.run_id = r.id WHERE r.pay_month = $1 AND r.status <> 'cancelled' GROUP BY r.id`, [m])).rows[0];
    const eligible = (await pool.query("SELECT COUNT(*)::int AS n FROM staff_salary_profiles s JOIN users u ON u.id = s.user_id WHERE u.status = 'active' AND u.deleted_at IS NULL AND u.joining_date <= (date_trunc('month', $1::date) + interval '1 month - 1 day')", [m])).rows[0].n;
    if (!run) return { visible: true, month: m, run: null, eligible_staff: eligible };
    return { visible: true, month: m, eligible_staff: eligible, run: { id: run.id, status: run.status, staff_count: run.staff_count, total_payroll: Number(run.total), paid: Number(run.paid), outstanding: (paise(run.total) - paise(run.paid)) / 100 } };
}

export async function overview(user, query = {}) {
    requireViewer(user);
    const projectId = idParam(query.project_id);
    if (projectId) await projectScope(user, projectId);
    const period = resolveRange(query.range ?? 'all', query.from, query.to);
    const [totals, invoices, trend, payroll] = await Promise.all([
        cashTotals(pool, { projectId, from: period.from, to: period.to }),
        invoiceRows(pool, { projectId }),
        trends(user, { granularity: query.granularity, periods: query.periods, project_id: projectId }),
        payrollPanel(user, query.payroll_month),
    ]);
    const outstanding = invoices.filter((r) => r.outstanding_amount > 0);
    const overdue = outstanding.filter((r) => r.overdue);
    const sum = (rows) => rows.reduce((t, r) => t + paise(r.outstanding_amount), 0) / 100;
    return {
        period, project_id: projectId ?? null,
        cards: {
            income_to_date: money(totals.income), cost_to_date: money(totals.outgoing), net_cash: money(totals.net),
            outstanding_invoices: sum(outstanding), outstanding_invoice_count: outstanding.length, overdue_amount: sum(overdue), overdue_count: overdue.length,
        },
        definitions: {
            income_to_date: 'Money actually received (client receipts, change order receipts, other income).',
            cost_to_date: 'Money actually paid out (vendors, procurement, labour, subcontractors, equipment, site expenses, salaries, advances), net of reversals.',
            net_cash: 'Income received minus payments made. A cash-movement figure, not accounting profit.',
            outstanding_invoices: 'Unpaid balance of issued, non-cancelled invoices after receipt allocations. Unallocated advances are not subtracted a second time.',
        },
        trend, overdue_invoices: overdue.slice(0, 10).map((r) => ({ ...r })), payroll,
    };
}

// ---- company balance sheet (cash ledger) ---------------------------------------------------------------------------------

const PAGE_MAX = 200;
export async function balanceSheet(user, query = {}, { all = false } = {}) {
    requireViewer(user);
    const projectId = idParam(query.project_id);
    const project = projectId ? await projectScope(user, projectId) : null;
    const period = resolveRange(query.range ?? 'all', query.from, query.to);
    const page = Math.max(Number(query.page) || 1, 1);
    const limit = all ? 100000 : Math.min(Math.max(Number(query.limit) || 25, 1), PAGE_MAX);
    const direction = ['CREDIT', 'DEBIT'].includes(query.direction) ? query.direction : null;
    const category = query.category && CATEGORY_LABEL[query.category] ? query.category : null;
    if (query.category && !category) throw bad(400, 'The category filter is not valid');
    const search = typeof query.search === 'string' ? query.search.trim().slice(0, 80) : '';

    const openingTotals = period.from ? await cashTotals(pool, { projectId, to: shiftDay(period.from, -1) }) : { net: 0 };
    const periodTotals = await cashTotals(pool, { projectId, from: period.from, to: period.to });
    const opening = openingTotals.net;
    const netMovement = periodTotals.credits - periodTotals.debits;
    const closing = opening + netMovement;

    const params = [opening / 100];
    const inner = filterSql(params, { projectId, from: period.from, to: period.to });
    const outer = [];
    if (direction) { params.push(direction); outer.push(`direction = $${params.length}`); }
    if (category) { params.push(category); outer.push(`category = $${params.length}`); }
    if (search) { params.push(`%${search.replace(/[\\%_]/g, '\\$&')}%`); outer.push(`(voucher_no ILIKE $${params.length} OR reference ILIKE $${params.length} OR description ILIKE $${params.length} OR party ILIKE $${params.length} OR project_name ILIKE $${params.length})`); }
    const base = `WITH ${LEDGER_CTE},
        run AS (SELECT l.*, p.name AS project_name, $1::numeric + SUM(${SIGNED}) OVER (ORDER BY l.date, l.rank, l.src_id) AS running
                  FROM ledger l LEFT JOIN projects p ON p.id = l.project_id ${inner.length ? `WHERE ${inner.map((w) => `l.${w}`).join(' AND ')}` : ''})`;
    const whereOuter = outer.length ? `WHERE ${outer.join(' AND ')}` : '';
    const count = (await pool.query(`${base} SELECT COUNT(*)::int AS n FROM run ${whereOuter}`, params)).rows[0].n;
    const pageParams = [...params, limit, (page - 1) * limit];
    const { rows } = await pool.query(
        `${base} SELECT r.*, r.date::text AS date_text, u.name AS recorded_by_name FROM run r LEFT JOIN users u ON u.id = r.recorded_by ${whereOuter}
          ORDER BY r.date, r.rank, r.src_id LIMIT $${pageParams.length - 1} OFFSET $${pageParams.length}`, pageParams);
    const entries = rows.map((r) => ({
        key: `${['F', 'P', 'A'][r.rank]}${r.src_id}`, date: r.date_text, voucher_no: r.voucher_no ?? `LEG-${String(r.src_id).padStart(6, '0')}`, reference: r.reference, project_id: r.project_id, project_name: r.project_name ?? 'Company (no project)',
        source: SOURCE_LABEL[r.source_module] ?? r.source_module, source_module: r.source_module, category: r.category, category_label: CATEGORY_LABEL[r.category] ?? r.category, description: r.description || CATEGORY_LABEL[r.category],
        party: r.party, credit: r.direction === 'CREDIT' ? Number(r.amount) : 0, debit: r.direction === 'DEBIT' ? Number(r.amount) : 0, running_balance: Number(r.running),
        related_id: r.related_id, recorded_by_name: r.recorded_by_name, payment_mode: r.payment_mode,
    }));

    const catParams = [];
    const catWhere = filterSql(catParams, { projectId, from: period.from, to: period.to });
    const catRows = (await pool.query(`WITH ${LEDGER_CTE} SELECT category, direction, SUM(amount) AS amount FROM ledger ${catWhere.length ? `WHERE ${catWhere.join(' AND ')}` : ''} GROUP BY 1, 2`, catParams)).rows;
    const groups = (dir) => catRows.filter((r) => r.direction === dir).map((r) => ({ key: r.category, label: CATEGORY_LABEL[r.category] ?? r.category, amount: Number(r.amount) })).sort((a, b) => b.amount - a.amount);

    const scopeP = projectId ? [projectId] : [];
    const pf = projectId ? ' AND project_id = $1' : '';
    const [contract, clientAll, invoices, po, labour, subs] = await Promise.all([
        pool.query(`SELECT COALESCE(SUM(p.budget), 0) AS original, COALESCE(SUM((SELECT SUM(approved_amount) FROM change_orders c WHERE c.project_id = p.id AND c.status = 'approved')), 0) AS approved FROM projects p WHERE p.deleted_at IS NULL${projectId ? ' AND p.id = $1' : ''}`, scopeP),
        pool.query(`WITH ${LEDGER_CTE} SELECT COALESCE(SUM(amount), 0) AS received FROM ledger WHERE category IN ('client_receipt', 'change_order_receipt')${pf}`, scopeP),
        invoiceRows(pool, { projectId }),
        pool.query(`SELECT COALESCE(SUM(o.grand_total - COALESCE(pp.paid, 0)), 0) AS due FROM purchase_orders o LEFT JOIN (SELECT purchase_order_id, SUM(amount) AS paid FROM purchase_order_payments GROUP BY 1) pp ON pp.purchase_order_id = o.id WHERE o.status = 'issued' AND o.grand_total > COALESCE(pp.paid, 0)${projectId ? ' AND o.project_id = $1' : ''}`, scopeP),
        pool.query(`SELECT COALESCE(SUM(GREATEST(e.earned - COALESCE(p.paid, 0), 0)), 0) AS due FROM (SELECT assignment_id, SUM(earned) AS earned FROM labour_attendance ${projectId ? 'WHERE project_id = $1' : ''} GROUP BY assignment_id) e LEFT JOIN (SELECT assignment_id, SUM(amount) AS paid FROM labour_payments ${projectId ? 'WHERE project_id = $1' : ''} GROUP BY assignment_id) p ON p.assignment_id = e.assignment_id`, scopeP),
        pool.query(`SELECT COALESCE(SUM(GREATEST(s.contract_value - COALESCE(p.paid, 0), 0)), 0) AS due FROM subcontracts s LEFT JOIN (SELECT subcontract_id, SUM(amount) AS paid FROM subcontract_payments GROUP BY 1) p ON p.subcontract_id = s.id WHERE s.status <> 'draft'${projectId ? ' AND s.project_id = $1' : ''}`, scopeP),
    ]);
    const outInv = invoices.filter((r) => r.outstanding_amount > 0).reduce((t, r) => t + paise(r.outstanding_amount), 0);
    const original = paise(contract.rows[0].original); const approved = paise(contract.rows[0].approved);
    const result = {
        report_type: 'Company cash ledger (cash-movement report). It is not a double-entry accounting balance sheet and the closing figure is not a bank balance.',
        period, project: project ? { id: project.id, name: project.name } : null, timezone: env.businessTimeZone,
        cards: {
            total_contract_value: money(original), revised_contract_value: money(original + approved), client_payments_received: money(paise(clientAll.rows[0].received)),
            total_outgoing: money(periodTotals.outgoing), net_cash: money(periodTotals.net), period_income: money(periodTotals.income),
            outstanding_invoices: outInv / 100, outstanding_vendor_obligations: money(paise(po.rows[0].due)),
        },
        commitments: { labour_earned_unpaid: money(paise(labour.rows[0].due)), subcontractor_outstanding: money(paise(subs.rows[0].due)), vendor_po_outstanding: money(paise(po.rows[0].due)) },
        breakdown: { out: groups('DEBIT'), in: groups('CREDIT') },
        ledger: { opening_balance: money(opening), total_credits: money(periodTotals.credits), total_debits: money(periodTotals.debits), net_movement: money(netMovement), closing_balance: money(closing), rows: entries, page, limit, total: count, pages: Math.max(Math.ceil(count / limit), 1) },
    };
    // The category breakdown, the ledger totals and the running balance are three independent calculations; they must agree.
    const lastRow = !outer.length && page === result.ledger.pages && rows.length ? entries[entries.length - 1] : null;
    result.reconciled = paise(result.breakdown.in.reduce((t, r) => t + paise(r.amount), 0) / 100) === periodTotals.credits
        && paise(result.breakdown.out.reduce((t, r) => t + paise(r.amount), 0) / 100) === periodTotals.debits
        && (lastRow ? paise(lastRow.running_balance) === closing : true);
    return result;
}
function shiftDay(date, days) { return new Date(asDate(date).getTime() + days * 86400000).toISOString().slice(0, 10); }

// ---- exports --------------------------------------------------------------------------------------------------------------

const fmt = (n) => Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const periodText = (p) => `${p.label}${p.from || p.to ? ` (${p.from ?? 'start'} to ${p.to ?? 'today'})` : ''}`;

async function exportContext(user, query, ip, kind) {
    const data = await balanceSheet(user, { ...query, page: 1 }, { all: true });
    const company = await getCompany();
    await authModel.recordAudit(pool, { event: 'finance_report_exported', actorId: user.id, detail: { report: 'company_balance_sheet', format: kind, range: data.period.range, from: data.period.from, to: data.period.to, project_id: data.project?.id ?? null, rows: data.ledger.rows.length }, ip });
    return { data, company };
}

export async function exportExcel(user, query, ip) {
    const { data: d, company } = await exportContext(user, query, ip, 'xlsx');
    const m = (v) => ({ v, style: 'money' }); const mb = (v) => ({ v, style: 'moneyBold' }); const b = (v) => ({ v, style: 'bold' }); const h = (v) => ({ v, style: 'head' });
    const c = d.cards;
    const summary = [
        [b(company?.legal_name || 'Vasantha Construction Management')], [b('Company Balance Sheet - cash ledger')], ['Scope', d.project?.name ?? 'All projects and company payroll'], ['Period', periodText(d.period)], ['Time zone', d.timezone],
        [d.report_type], [],
        [b('Cash for the period')], ['Opening balance', m(d.ledger.opening_balance)], ['Credits (money in)', m(d.ledger.total_credits)], ['Debits (money out)', m(d.ledger.total_debits)], ['Closing balance', mb(d.ledger.closing_balance)], [],
        [b('Position (whole scope)')], ['Total contract value', m(c.total_contract_value)], ['Revised contract value', m(c.revised_contract_value)], ['Client payments received', m(c.client_payments_received)], ['Outstanding invoices', m(c.outstanding_invoices)], ['Outstanding vendor obligations (issued POs)', m(c.outstanding_vendor_obligations)], [],
        [b('Money out by category')], ...d.breakdown.out.map((r) => [r.label, m(r.amount)]), [], [b('Money in by category')], ...d.breakdown.in.map((r) => [r.label, m(r.amount)]), [],
        [b('Commitments (not cash)')], ['Earned but unpaid labour wages', m(d.commitments.labour_earned_unpaid)], ['Subcontractor outstanding', m(d.commitments.subcontractor_outstanding)],
    ];
    const ledger = [
        [b('Transaction ledger')], ['Period', periodText(d.period)], [],
        [h('Date'), h('Voucher'), h('Reference'), h('Project'), h('Source'), h('Description'), h('Credit'), h('Debit'), h('Running balance')],
        ['', '', '', '', '', 'Opening balance', '', '', m(d.ledger.opening_balance)],
        ...d.ledger.rows.map((r) => [r.date, r.voucher_no, r.reference ?? '', r.project_name, r.source, r.description ?? '', r.credit ? m(r.credit) : '', r.debit ? m(r.debit) : '', m(r.running_balance)]),
        ['', '', '', '', '', b('Totals / closing'), mb(d.ledger.total_credits), mb(d.ledger.total_debits), mb(d.ledger.closing_balance)],
    ];
    return buildXlsx([{ name: 'Summary', rows: summary }, { name: 'Ledger', rows: ledger }]);
}

export async function exportPdf(user, query, ip) {
    const { data: d, company } = await exportContext(user, query, ip, 'pdf');
    const c = d.cards;
    return buildPdf({
        logo: await companyLogoForPdf(company),
        title: `${company?.legal_name || 'Vasantha Construction Management'} - Company Balance Sheet (cash ledger)`,
        subtitle: [`Scope: ${d.project?.name ?? 'All projects and company payroll'}`, `Period: ${periodText(d.period)}`, `Generated: ${today()} (${d.timezone})`, 'Cash-movement report. Not a double-entry balance sheet; closing figure is not a bank balance.'],
        sections: [
            { heading: 'Cash for the period', lines: [`Opening balance: Rs. ${fmt(d.ledger.opening_balance)}`, `Credits: Rs. ${fmt(d.ledger.total_credits)}`, `Debits: Rs. ${fmt(d.ledger.total_debits)}`, `Closing balance: Rs. ${fmt(d.ledger.closing_balance)}`] },
            { heading: 'Position', lines: [`Total contract value: Rs. ${fmt(c.total_contract_value)}`, `Revised contract value: Rs. ${fmt(c.revised_contract_value)}`, `Client payments received: Rs. ${fmt(c.client_payments_received)}`, `Outstanding invoices: Rs. ${fmt(c.outstanding_invoices)}`, `Outstanding vendor obligations: Rs. ${fmt(c.outstanding_vendor_obligations)}`] },
            { heading: 'Money out by category', table: { columns: [{ title: 'Category', width: 4 }, { title: 'Amount (Rs.)', width: 2, align: 'right' }], rows: d.breakdown.out.map((r) => [r.label, fmt(r.amount)]) } },
            {
                heading: 'Transaction ledger',
                table: {
                    columns: [{ title: 'Date', width: 1.3 }, { title: 'Voucher', width: 1.4 }, { title: 'Project', width: 1.8 }, { title: 'Description', width: 2.6 }, { title: 'Credit', width: 1.4, align: 'right' }, { title: 'Debit', width: 1.4, align: 'right' }, { title: 'Balance', width: 1.6, align: 'right' }],
                    rows: [['', '', '', 'Opening balance', '', '', fmt(d.ledger.opening_balance)], ...d.ledger.rows.map((r) => [r.date, r.voucher_no, `${r.project_name}`.slice(0, 24), `${r.description ?? ''}`.slice(0, 46), r.credit ? fmt(r.credit) : '', r.debit ? fmt(r.debit) : '', fmt(r.running_balance)]),
                        ['', '', '', 'Totals / closing', fmt(d.ledger.total_credits), fmt(d.ledger.total_debits), fmt(d.ledger.closing_balance)]],
                },
            },
        ],
    });
}
