import pool from '../config/db.js';
import * as assetModel from '../models/assetModel.js';
import * as changeOrderModel from '../models/changeOrderModel.js';
import * as subcontractModel from '../models/subcontractModel.js';
import { HttpError } from '../utils/httpError.js';
import { env } from '../config/env.js';
import { buildPdf } from '../utils/simplePdf.js';
import { buildXlsx } from '../utils/simpleXlsx.js';
import { paise } from './financeLedger.js';
import { loadProject } from './projectAccess.js';
import { today } from './projectValidation.js';

// The Project Balance Sheet is an OPERATIONAL project cash summary and ledger (not a statutory balance sheet).
// Everything cash-related comes from ONE table, project_finance:  CREDIT = money received, DEBIT = money paid.
//   Approved variations change the CONTRACT value only (never cash). Commitments and calculated costs are shown separately.
//   Opening balance = net cash before the period start; closing = opening + period credits - period debits.

const bad = (status, message) => new HttpError(status, message);
export const RANGES = ['all', 'today', 'yesterday', 'this_week', 'last_7_days', 'this_month', 'custom'];
const RANGE_LABEL = { all: 'All time', today: 'Today', yesterday: 'Yesterday', this_week: 'This week', last_7_days: 'Last 7 days', this_month: 'This month', custom: 'Custom range' };
const DEBIT_GROUPS = [['labour', 'Daily-Wage Labour'], ['staff_payroll', 'Staff Payroll'], ['site_expense', 'Site Expenses'], ['procurement', 'Procurement'], ['subcontractor', 'Subcontractors'], ['vendor', 'Vendor Payments'], ['equipment', 'Equipment Payments'], ['other_expense', 'Other Expenses'], ['reversal', 'Reversals']];
const CREDIT_GROUPS = [['client_receipt', 'Client Receipts'], ['change_order_receipt', 'Change Order Receipts'], ['other_income', 'Other Income'], ['reversal', 'Reversals']];
const CATEGORY_LABEL = Object.fromEntries([...DEBIT_GROUPS, ...CREDIT_GROUPS]);
const CLIENT_CATEGORIES = ['client_receipt', 'change_order_receipt'];
// Legacy rows (before the shared ledger) have no category: income counts as a client receipt, an expense as "other".
const CATEGORY_SQL = "COALESCE(category, CASE entry_type WHEN 'income' THEN 'client_receipt' ELSE 'other_expense' END)";
const DATE_SQL = 'COALESCE(entry_date, created_at::date)';

const asDate = (text) => new Date(`${text}T00:00:00Z`);
const shift = (date, days) => new Date(asDate(date).getTime() + days * 86400000).toISOString().slice(0, 10);

/** Resolves a named range in the business time zone (Asia/Kolkata unless configured otherwise). */
export function resolveRange(range = 'all', from, to) {
    if (!RANGES.includes(range)) throw bad(400, 'The date range is not valid');
    const now = today();
    let start = null;
    let end = null;
    if (range === 'today') { start = now; end = now; }
    else if (range === 'yesterday') { start = shift(now, -1); end = start; }
    else if (range === 'last_7_days') { start = shift(now, -6); end = now; }
    else if (range === 'this_month') { start = `${now.slice(0, 7)}-01`; end = now; }
    else if (range === 'this_week') { const dow = asDate(now).getUTCDay(); start = shift(now, -((dow + 6) % 7)); end = now; } // week starts on Monday
    else if (range === 'custom') {
        if (!from && !to) throw bad(400, 'Choose a start or end date for a custom range');
        start = from ?? null;
        end = to ?? null;
        if (start && end && end < start) throw bad(400, 'The end date cannot be before the start date');
    }
    return { range, from: start, to: end, label: RANGE_LABEL[range], timezone: env.businessTimeZone };
}

const sumBy = (rows, direction, categories) => rows.filter((r) => r.direction === direction && (!categories || categories.includes(r.category))).reduce((t, r) => t + r.paise, 0);

export async function getBalanceSheet(user, projectId, query = {}) {
    const project = await loadProject(pool, user, projectId, 'finance');
    const period = resolveRange(query.range, query.from, query.to);
    const [ledgerRows, contract, subSummary, equipment, labourDue, variations] = await Promise.all([
        pool.query(
            `SELECT id, voucher_no, ${DATE_SQL}::text AS date, ${CATEGORY_SQL} AS category, CASE entry_type WHEN 'income' THEN 'CREDIT' ELSE 'DEBIT' END AS direction,
                    amount, description, vendor_or_party AS party, source_module, source_id, payment_mode, reference
               FROM project_finance WHERE project_id = $1 ORDER BY ${DATE_SQL}, id`, [projectId]),
        changeOrderModel.summary(pool, projectId),
        subcontractModel.summary(pool, projectId),
        assetModel.costSummary(pool, { projectId }),
        pool.query(
            `SELECT COALESCE(SUM(GREATEST(e.earned - COALESCE(p.paid, 0), 0)), 0) AS due
               FROM (SELECT assignment_id, SUM(earned) AS earned FROM labour_attendance WHERE project_id = $1 GROUP BY assignment_id) e
               LEFT JOIN (SELECT assignment_id, SUM(amount) AS paid FROM labour_payments WHERE project_id = $1 GROUP BY assignment_id) p ON p.assignment_id = e.assignment_id`, [projectId]),
        pool.query("SELECT ref, title, approved_amount, approved_at::date::text AS approved_on FROM change_orders WHERE project_id = $1 AND status = 'approved' ORDER BY approved_at, id", [projectId]),
    ]);
    const all = ledgerRows.rows.map((r) => ({ ...r, paise: paise(r.amount), voucher_no: r.voucher_no ?? `LEG-${String(r.id).padStart(6, '0')}`, particulars: r.description || CATEGORY_LABEL[r.category] || r.category }));
    const before = period.from ? all.filter((r) => r.date < period.from) : [];
    const inPeriod = all.filter((r) => (!period.from || r.date >= period.from) && (!period.to || r.date <= period.to));
    const opening = sumBy(before, 'CREDIT') - sumBy(before, 'DEBIT');
    const credits = sumBy(inPeriod, 'CREDIT');
    const debits = sumBy(inPeriod, 'DEBIT');
    const closing = opening + credits - debits;
    let running = opening;
    const ledger = inPeriod.map((r) => {
        running += r.direction === 'CREDIT' ? r.paise : -r.paise;
        return {
            id: r.id, date: r.date, voucher_no: r.voucher_no, particulars: r.particulars, party: r.party, category: r.category, category_label: CATEGORY_LABEL[r.category] ?? r.category, direction: r.direction,
            debit: r.direction === 'DEBIT' ? r.paise / 100 : 0, credit: r.direction === 'CREDIT' ? r.paise / 100 : 0, running_balance: running / 100,
            source_module: r.source_module, source_id: r.source_id, payment_mode: r.payment_mode, reference: r.reference,
        };
    });
    const breakdown = (groups, direction) => groups.map(([key, label]) => ({ key, label, amount: sumBy(inPeriod, direction, [key]) / 100 }));
    const out = breakdown(DEBIT_GROUPS, 'DEBIT');
    const inn = breakdown(CREDIT_GROUPS, 'CREDIT');
    const allIn = sumBy(all, 'CREDIT');
    const allOut = sumBy(all, 'DEBIT');
    const clientReceipts = sumBy(all, 'CREDIT', CLIENT_CATEGORIES);
    const revised = paise(contract.revised_contract);
    const budget = paise(contract.original_contract);
    const unposted = equipment.reduce((t, r) => t + paise(r.unposted_amount), 0);
    const result = {
        project: { id: project.id, name: project.name, client_name: project.client_name ?? null, location: project.location ?? null },
        period,
        cards: {
            total_budget: budget / 100, revised_contract: revised / 100, approved_variations: paise(contract.approved_variations) / 100,
            money_in: credits / 100, money_out: debits / 100, cash_balance: closing / 100,
            all_time_in: allIn / 100, all_time_out: allOut / 100, all_time_balance: (allIn - allOut) / 100,
            client_receipts_to_date: clientReceipts / 100,
            outstanding_from_client: Math.max(revised - clientReceipts, 0) / 100,
            budget_remaining: (budget - allOut) / 100,
        },
        breakdown: { out, in: inn, total_out: out.reduce((t, r) => t + paise(r.amount), 0) / 100, total_in: inn.reduce((t, r) => t + paise(r.amount), 0) / 100 },
        commitments: { labour_earned_unpaid: paise(labourDue.rows[0].due) / 100, subcontractor_outstanding: subSummary.outstanding, equipment_unposted: unposted / 100 },
        subcontractors: subSummary,
        variations: variations.rows.filter((v) => (!period.from || v.approved_on >= period.from) && (!period.to || v.approved_on <= period.to)).map((v) => ({ ref: v.ref, title: v.title, approved_amount: Number(v.approved_amount), approved_on: v.approved_on, cash: false })),
        ledger: { opening_balance: opening / 100, total_credits: credits / 100, total_debits: debits / 100, closing_balance: closing / 100, rows: ledger },
    };
    result.reconciled = result.breakdown.total_out === result.ledger.total_debits && result.breakdown.total_in === result.ledger.total_credits
        && (ledger.length ? ledger[ledger.length - 1].running_balance === result.ledger.closing_balance : opening === closing);
    return result;
}

// ---- exports: formatted from exactly the same getBalanceSheet result the screen uses -------------------------------------

const money = (n) => Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const periodText = (p) => `${p.label}${p.from || p.to ? ` (${p.from ?? 'start'} to ${p.to ?? 'today'})` : ''}`;
const dirText = (r) => (r.direction === 'CREDIT' ? 'Credit' : 'Debit');

export async function exportExcel(user, projectId, query) {
    const d = await getBalanceSheet(user, projectId, query);
    const m = (v) => ({ v, style: 'money' });
    const mb = (v) => ({ v, style: 'moneyBold' });
    const b = (v) => ({ v, style: 'bold' });
    const h = (v) => ({ v, style: 'head' });
    const c = d.cards;
    const summary = [
        [b('Vasantha Construction Management')], [b(`Project Balance Sheet - ${d.project.name}`)], ['Client', d.project.client_name ?? ''], ['Period', periodText(d.period)], ['Time zone', d.period.timezone], [],
        [b('Contract')], ['Original budget', m(c.total_budget)], ['Approved variations (non-cash)', m(c.approved_variations)], ['Revised contract', m(c.revised_contract)],
        ['Outstanding from client (revised contract - client receipts to date)', m(c.outstanding_from_client)], ['Budget remaining (original budget - cash paid to date)', m(c.budget_remaining)], [],
        [b('Cash for the selected period')], ['Opening balance', m(d.ledger.opening_balance)], ['Total receipts (money in)', m(c.money_in)], ['Total payments (money out)', m(c.money_out)], ['Closing balance', mb(d.ledger.closing_balance)], [],
        [b('Payments released by category')], ...d.breakdown.out.map((r) => [r.label, m(r.amount)]), ['Total payments released', mb(d.breakdown.total_out)], [],
        [b('Receipts by category')], ...d.breakdown.in.map((r) => [r.label, m(r.amount)]), ['Total receipts', mb(d.breakdown.total_in)], [],
        [b('Commitments and calculated costs (not cash)')], ['Earned but unpaid labour wages', m(d.commitments.labour_earned_unpaid)], ['Subcontractor outstanding', m(d.commitments.subcontractor_outstanding)], ['Equipment cost not yet posted', m(d.commitments.equipment_unposted)], [],
        [b('Subcontractor summary')], ['Executed contract value', m(d.subcontractors.commitments)], ['Total paid', m(d.subcontractors.paid)], ['Outstanding due', m(d.subcontractors.outstanding)],
    ];
    const ledger = [
        [b(`Transaction Ledger - ${d.project.name}`)], ['Period', periodText(d.period)], [], [h('Date'), h('Voucher'), h('Particulars'), h('Category'), h('Direction'), h('Debit'), h('Credit'), h('Running balance')],
        ['', '', 'Opening balance', '', '', '', '', m(d.ledger.opening_balance)],
        ...d.ledger.rows.map((r) => [r.date, r.voucher_no, r.particulars, r.category_label, dirText(r), r.debit ? m(r.debit) : '', r.credit ? m(r.credit) : '', m(r.running_balance)]),
        ['', '', b('Totals / closing balance'), '', '', mb(d.ledger.total_debits), mb(d.ledger.total_credits), mb(d.ledger.closing_balance)],
    ];
    return buildXlsx([{ name: 'Summary', rows: summary }, { name: 'Ledger', rows: ledger }]);
}

export async function exportPdf(user, projectId, query) {
    const d = await getBalanceSheet(user, projectId, query);
    const c = d.cards;
    return buildPdf({
        title: 'Vasantha Construction Management - Project Balance Sheet',
        subtitle: [`Project: ${d.project.name}`, `Client: ${d.project.client_name ?? ''}`, `Period: ${periodText(d.period)}`, `Generated: ${today()} (${d.period.timezone})`],
        sections: [
            { heading: 'Contract (whole project)', lines: [`Original budget: Rs. ${money(c.total_budget)}`, `Approved variations (non-cash): Rs. ${money(c.approved_variations)}`, `Revised contract: Rs. ${money(c.revised_contract)}`, `Outstanding from client: Rs. ${money(c.outstanding_from_client)}`, `Budget remaining (budget - cash paid to date): Rs. ${money(c.budget_remaining)}`] },
            { heading: 'Cash for the selected period', lines: [`Opening balance: Rs. ${money(d.ledger.opening_balance)}`, `Total receipts: Rs. ${money(c.money_in)}`, `Total payments: Rs. ${money(c.money_out)}`, `Closing balance: Rs. ${money(d.ledger.closing_balance)}`] },
            { heading: 'Payments released by category', table: { columns: [{ title: 'Category', width: 4 }, { title: 'Amount (Rs.)', width: 2, align: 'right' }], rows: [...d.breakdown.out.map((r) => [r.label, money(r.amount)]), ['Total payments released', money(d.breakdown.total_out)]] } },
            { heading: 'Subcontractors and commitments (not cash)', lines: [`Executed contract value: Rs. ${money(d.subcontractors.commitments)}`, `Paid: Rs. ${money(d.subcontractors.paid)}`, `Outstanding due: Rs. ${money(d.subcontractors.outstanding)}`, `Earned but unpaid labour wages: Rs. ${money(d.commitments.labour_earned_unpaid)}`, `Equipment cost not yet posted: Rs. ${money(d.commitments.equipment_unposted)}`] },
            {
                heading: 'Transaction ledger',
                table: {
                    columns: [{ title: 'Date', width: 1.4 }, { title: 'Voucher', width: 1.5 }, { title: 'Particulars', width: 3 }, { title: 'Debit', width: 1.4, align: 'right' }, { title: 'Credit', width: 1.4, align: 'right' }, { title: 'Balance', width: 1.6, align: 'right' }],
                    rows: [['', '', 'Opening balance', '', '', money(d.ledger.opening_balance)], ...d.ledger.rows.map((r) => [r.date, r.voucher_no, `${r.particulars}`.slice(0, 60), r.debit ? money(r.debit) : '', r.credit ? money(r.credit) : '', money(r.running_balance)]),
                        ['', '', 'Totals / closing', money(d.ledger.total_debits), money(d.ledger.total_credits), money(d.ledger.closing_balance)]],
                },
            },
        ],
    });
}
