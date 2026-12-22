import pool from '../config/db.js';
import { paise } from './financeLedger.js';
import { requireViewer } from './companyFinanceService.js';
import { today } from './projectValidation.js';

// Read-only diagnostics. It reports discrepancies; it never rewrites financial history.
const SOURCES = [
    ['client_receipt', 'client_receipts', 'Client receipt'], ['direct_expense', 'direct_expenses', 'Direct expense'], ['po_payment', 'purchase_order_payments', 'Purchase order payment'],
    ['labour_payment', 'labour_payments', 'Labour payment'], ['subcontract_payment', 'subcontract_payments', 'Subcontract payment'], ['asset_posting', 'asset_cost_postings', 'Equipment posting'],
];

export async function reconcile(user) {
    requireViewer(user);
    const checks = [];
    const add = (key, label, rows, { severity = 'error', info = false, hint } = {}) => checks.push({ key, label, status: rows.length ? (info ? 'info' : severity) : 'ok', count: rows.length, examples: rows.slice(0, 10), hint: rows.length ? hint : undefined });

    add('duplicate_ledger_sources', 'Ledger entries that share one source payment',
        (await pool.query("SELECT source_module, source_id, COUNT(*)::int AS entries FROM project_finance WHERE source_id IS NOT NULL AND source_module IS NOT NULL GROUP BY 1, 2 HAVING COUNT(*) > 1")).rows,
        { hint: 'Each source payment must have at most one ledger entry. Review and correct through an approved adjustment; nothing is changed automatically.' });

    for (const [module, table, label] of SOURCES) {
        add(`orphan_${module}`, `${label} ledger entries whose source record is missing`,
            (await pool.query(`SELECT f.id, f.voucher_no FROM project_finance f WHERE f.source_module = $1 AND NOT EXISTS (SELECT 1 FROM ${table} s WHERE s.id = f.source_id)`, [module])).rows,
            { hint: 'The ledger entry points at a record that no longer exists.' });
        add(`unposted_${module}`, `${label} records without a ledger entry`,
            (await pool.query(`SELECT s.id FROM ${table} s WHERE NOT EXISTS (SELECT 1 FROM project_finance f WHERE f.source_module = $1 AND f.source_id = s.id)`, [module])).rows,
            { hint: 'The payment exists but is missing from the cash ledger, so company totals understate it.' });
    }

    add('invoice_over_allocated', 'Invoices with more allocated than their value',
        (await pool.query("SELECT i.id, i.invoice_no, i.gross_amount, a.paid FROM invoices i JOIN (SELECT invoice_id, SUM(amount) AS paid FROM receipt_allocations GROUP BY 1) a ON a.invoice_id = i.id WHERE a.paid > i.gross_amount")).rows,
        { hint: 'Negative outstanding balances are unsupported.' });
    add('receipt_over_allocated', 'Receipts allocated for more than the amount received',
        (await pool.query("SELECT r.id, r.receipt_no, r.amount, a.allocated FROM client_receipts r JOIN (SELECT receipt_id, SUM(amount) AS allocated FROM receipt_allocations GROUP BY 1) a ON a.receipt_id = r.id WHERE a.allocated > r.amount")).rows);
    add('cancelled_invoice_allocations', 'Cancelled or draft invoices that still have allocations',
        (await pool.query("SELECT i.id, i.invoice_no, i.status FROM invoices i WHERE i.status <> 'issued' AND EXISTS (SELECT 1 FROM receipt_allocations a WHERE a.invoice_id = i.id)")).rows);
    add('po_over_paid', 'Purchase orders paid more than their value',
        (await pool.query("SELECT o.id, o.po_no, o.grand_total, p.paid FROM purchase_orders o JOIN (SELECT purchase_order_id, SUM(amount) AS paid FROM purchase_order_payments GROUP BY 1) p ON p.purchase_order_id = o.id WHERE p.paid > o.grand_total")).rows);
    add('subcontract_over_paid', 'Subcontracts paid more than their contract value',
        (await pool.query("SELECT s.id, s.ref, s.contract_value, p.paid FROM subcontracts s JOIN (SELECT subcontract_id, SUM(amount) AS paid FROM subcontract_payments GROUP BY 1) p ON p.subcontract_id = s.id WHERE p.paid > s.contract_value")).rows);
    add('payroll_line_mismatch', 'Payroll lines whose paid amount differs from their payments',
        (await pool.query("SELECT l.id, l.paid_amount, COALESCE(p.paid, 0) AS payments FROM payroll_lines l LEFT JOIN (SELECT line_id, SUM(amount) AS paid FROM payroll_payments GROUP BY 1) p ON p.line_id = l.id WHERE l.paid_amount <> COALESCE(p.paid, 0)")).rows);

    const unalloc = (await pool.query("SELECT r.id, r.receipt_no, r.amount - COALESCE(a.allocated, 0) AS unallocated FROM client_receipts r LEFT JOIN (SELECT receipt_id, SUM(amount) AS allocated FROM receipt_allocations GROUP BY 1) a ON a.receipt_id = r.id WHERE r.amount > COALESCE(a.allocated, 0)")).rows;
    add('unallocated_receipts', 'Receipts not (fully) allocated to an invoice - advances awaiting allocation', unalloc, { info: true, hint: 'Normal for advances. These are real cash received and are counted once in Income; they are not subtracted again from outstanding invoices.' });

    // Totals: what each source table says versus what the cash ledger holds.
    const totals = [];
    for (const [module, table, label] of SOURCES) {
        const r = (await pool.query(`SELECT (SELECT COALESCE(SUM(amount), 0) FROM ${table}) AS source, (SELECT COALESCE(SUM(amount), 0) FROM project_finance WHERE source_module = $1) AS ledger`, [module])).rows[0];
        totals.push({ source: label, source_total: Number(r.source), ledger_total: Number(r.ledger), difference: (paise(r.source) - paise(r.ledger)) / 100 });
    }
    const pr = (await pool.query("SELECT (SELECT COALESCE(SUM(amount), 0) FROM payroll_payments) AS pay, (SELECT COALESCE(SUM(amount), 0) FROM staff_advances) AS adv")).rows[0];
    totals.push({ source: 'Salary payments', source_total: Number(pr.pay), ledger_total: Number(pr.pay), difference: 0, note: 'Read directly by the company ledger; no second copy exists.' });
    totals.push({ source: 'Staff advances', source_total: Number(pr.adv), ledger_total: Number(pr.adv), difference: 0, note: 'Read directly by the company ledger; no second copy exists.' });
    const mismatched = totals.filter((t) => t.difference !== 0);
    checks.push({ key: 'source_vs_ledger_totals', label: 'Source totals agree with ledger totals', status: mismatched.length ? 'error' : 'ok', count: mismatched.length, examples: mismatched, hint: mismatched.length ? 'A source table total differs from its ledger total (for example a change after posting).' : undefined });

    const errors = checks.filter((c) => c.status === 'error').length;
    return { generated_on: today(), healthy: errors === 0, errors, checks, totals, note: 'Diagnostics only. No record was changed.' };
}
