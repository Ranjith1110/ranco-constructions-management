import pool from '../config/db.js';
import * as authModel from '../models/authModel.js';
import { env } from '../config/env.js';
import { HttpError } from '../utils/httpError.js';
import { buildPdf } from '../utils/simplePdf.js';
import { buildXlsx } from '../utils/simpleXlsx.js';
import { paise } from './financeLedger.js';
import { companyLogoForPdf, getCompany } from './companyService.js';
import { requireViewer } from './companyFinanceService.js';
import { today } from './projectValidation.js';

// Internal GST summary and reconciliation. Tax comes ONLY from the documents that carry it:
//   Sales     = issued client invoices (taxable, rate, GST, and the CGST/SGST/IGST split when it was recorded)
//   Purchases = issued purchase orders (per line tax rate)
//   Expenses  = direct expenses recorded with GST (the payment date is used because no separate bill date is stored)
// Cash receipts and payments are never used to derive tax, so a purchase order and its payments are counted once (the PO).
// Cancelled invoices/POs and reversed expenses are listed with their status but excluded from every total.
// This is NOT a statutory GST return: input-tax-credit eligibility, reverse charge, credit notes and filing are not implemented.

const bad = (status, message) => new HttpError(status, message);
const TYPES = ['sales', 'purchases', 'expenses'];
const TYPE_LABEL = { sales: 'Sales (client invoices)', purchases: 'Purchases (purchase orders)', expenses: 'Expenses (direct expenses)' };
export const LIMITATIONS = [
    'Internal reconciliation report. It is not a statutory GST return and does not file or connect to any government portal.',
    'Input GST is shown as recorded on purchase orders and direct expenses. Input-tax-credit eligibility rules are not implemented, so Net GST is a provisional figure, not tax payable.',
    'Labour wages, subcontract payments and equipment postings carry no tax data in the system and are not included.',
    'Credit notes, reverse charge and place-of-supply rules are not implemented. CGST/SGST/IGST appear only where an invoice recorded the split.',
    'Direct expenses use the payment date because a separate bill date is not stored.',
];

const DOCS = `
  docs AS (
    SELECT 'sales' AS type, i.id AS doc_id, i.invoice_date AS doc_date, COALESCE(i.invoice_no, 'Draft #' || i.id) AS reference, c.name AS party, i.project_id, p.name AS project_name,
           i.taxable_amount AS taxable, CASE WHEN i.tax_treatment = 'gst' THEN i.gst_rate ELSE 0 END AS rate, i.gst_amount AS gst, i.gross_amount AS total,
           CASE i.status WHEN 'cancelled' THEN 'Cancelled' ELSE 'Issued' END AS status, (i.tax_treatment = 'gst') AS is_gst, i.status = 'issued' AS counted,
           COALESCE((i.tax_split->>'cgst')::numeric, 0) AS cgst, COALESCE((i.tax_split->>'sgst')::numeric, 0) AS sgst, COALESCE((i.tax_split->>'igst')::numeric, 0) AS igst
      FROM invoices i JOIN clients c ON c.id = i.client_id JOIN projects p ON p.id = i.project_id WHERE i.status IN ('issued', 'cancelled')
    UNION ALL
    SELECT 'purchases', o.id, o.issue_date, COALESCE(o.po_no, 'Draft PO #' || o.id), v.name, o.project_id, p.name,
           t.taxable, t.rate, t.gst, t.taxable + t.gst, CASE o.status WHEN 'cancelled' THEN 'Cancelled' ELSE 'Issued' END, t.rate > 0, o.status = 'issued', 0, 0, 0
      FROM purchase_orders o JOIN vendors v ON v.id = o.vendor_id JOIN projects p ON p.id = o.project_id
      JOIN (SELECT purchase_order_id, tax_rate AS rate, SUM(line_total - line_tax) AS taxable, SUM(line_tax) AS gst FROM purchase_order_items GROUP BY 1, 2) t ON t.purchase_order_id = o.id
     WHERE o.status IN ('issued', 'cancelled') AND o.issue_date IS NOT NULL
    UNION ALL
    SELECT 'expenses', d.id, d.paid_on, COALESCE(d.bill_ref, d.reference, d.voucher_no, 'Expense #' || d.id), COALESCE(d.payee, 'Direct expense'), d.project_id, p.name,
           d.taxable_amount, CASE WHEN d.tax_treatment = 'gst' THEN d.gst_rate ELSE 0 END, d.gst_amount, d.amount, CASE WHEN d.reversed_at IS NULL THEN 'Recorded' ELSE 'Reversed' END,
           (d.tax_treatment = 'gst'), d.reversed_at IS NULL, 0, 0, 0
      FROM direct_expenses d JOIN projects p ON p.id = d.project_id
  )`;

function parse(query) {
    const from = query.from || null; const to = query.to || null;
    for (const [value, label] of [[from, 'From date'], [to, 'To date']]) if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw bad(400, `${label} is not valid`);
    if (from && to && to < from) throw bad(400, 'The end date cannot be before the start date');
    if (query.type && !TYPES.includes(query.type)) throw bad(400, 'The transaction type is not valid');
    if (query.taxability && !['gst', 'non_gst'].includes(query.taxability)) throw bad(400, 'Choose GST or Non-GST');
    if (query.project_id && !/^\d+$/.test(String(query.project_id))) throw bad(400, 'The project filter is not valid');
    if (query.rate !== undefined && query.rate !== '' && !Number.isFinite(Number(query.rate))) throw bad(400, 'The tax rate filter is not valid');
    return {
        from, to, type: query.type || null, taxability: query.taxability || null, projectId: query.project_id ? Number(query.project_id) : null,
        rate: query.rate === undefined || query.rate === '' ? null : Number(query.rate), search: typeof query.search === 'string' ? query.search.trim().slice(0, 80) : '',
        page: Math.max(Number(query.page) || 1, 1), limit: Math.min(Math.max(Number(query.limit) || 25, 1), 200),
    };
}
function where(f, params) {
    const w = [];
    const add = (sql, value) => { params.push(value); w.push(sql.replace('?', `$${params.length}`)); };
    if (f.from) add('doc_date >= ?', f.from);
    if (f.to) add('doc_date <= ?', f.to);
    if (f.projectId) add('project_id = ?', f.projectId);
    if (f.type) add('type = ?', f.type);
    if (f.taxability) w.push(f.taxability === 'gst' ? 'is_gst' : 'NOT is_gst');
    if (f.rate !== null) add('rate = ?', f.rate);
    if (f.search) { params.push(`%${f.search.replace(/[\\%_]/g, '\\$&')}%`); w.push(`(reference ILIKE $${params.length} OR party ILIKE $${params.length} OR project_name ILIKE $${params.length})`); }
    return w.length ? `WHERE ${w.join(' AND ')}` : '';
}
const n = (v) => Number(v);

export async function report(user, query = {}, { all = false } = {}) {
    requireViewer(user);
    const f = parse(query);
    const params = [];
    const filter = where(f, params);
    const counted = filter ? `${filter} AND counted` : 'WHERE counted';
    const [summary, byRate, rows, count] = await Promise.all([
        pool.query(`WITH ${DOCS} SELECT type, COUNT(*)::int AS count, COALESCE(SUM(taxable) FILTER (WHERE is_gst), 0) AS taxable, COALESCE(SUM(gst) FILTER (WHERE is_gst), 0) AS gst,
                    COALESCE(SUM(total) FILTER (WHERE is_gst), 0) AS gst_total, COALESCE(SUM(total) FILTER (WHERE NOT is_gst), 0) AS non_gst, COUNT(*) FILTER (WHERE is_gst)::int AS gst_count
                    FROM docs ${counted} GROUP BY type`, params),
        pool.query(`WITH ${DOCS} SELECT type, rate, COUNT(*)::int AS count, SUM(taxable) AS taxable, SUM(gst) AS gst, SUM(cgst) AS cgst, SUM(sgst) AS sgst, SUM(igst) AS igst
                    FROM docs ${counted} AND is_gst GROUP BY type, rate ORDER BY rate, type`, params),
        pool.query(`WITH ${DOCS} SELECT type, doc_id, doc_date::text AS date, reference, party, project_id, project_name, taxable, rate, gst, total, status, is_gst, counted FROM docs ${filter}
                    ORDER BY doc_date DESC, type, doc_id DESC ${all ? '' : `LIMIT ${f.limit} OFFSET ${(f.page - 1) * f.limit}`}`, params),
        pool.query(`WITH ${DOCS} SELECT COUNT(*)::int AS n FROM docs ${filter}`, params),
    ]);
    const get = (type) => summary.rows.find((r) => r.type === type) ?? { count: 0, taxable: 0, gst: 0, gst_total: 0, non_gst: 0, gst_count: 0 };
    const group = (type) => { const r = get(type); return { type, label: TYPE_LABEL[type], count: r.count, gst_count: r.gst_count, taxable: n(r.taxable), gst: n(r.gst), total: n(r.gst_total), non_gst: n(r.non_gst) }; };
    const groups = TYPES.map(group);
    const output = paise(get('sales').gst);
    const input = paise(get('purchases').gst) + paise(get('expenses').gst);
    const company = await getCompany();
    return {
        filters: { from: f.from, to: f.to, type: f.type, taxability: f.taxability, project_id: f.projectId, rate: f.rate, search: f.search },
        timezone: env.businessTimeZone, as_of: today(), company: { legal_name: company?.legal_name ?? null, gstin: company?.gstin ?? null }, limitations: LIMITATIONS,
        kpis: {
            gst_sales_taxable: n(get('sales').taxable), output_gst: output / 100, recorded_input_gst: input / 100, net_gst_estimate: (output - input) / 100,
            non_gst_total: groups.reduce((t, g) => t + paise(g.non_gst), 0) / 100,
            net_gst_label: 'Provisional reconciliation figure (recorded output GST minus recorded input GST). Not statutory tax payable.',
        },
        summary: groups,
        by_rate: byRate.rows.map((r) => ({ type: r.type, rate: n(r.rate), count: r.count, taxable: n(r.taxable), gst: n(r.gst), cgst: n(r.cgst), sgst: n(r.sgst), igst: n(r.igst), split_not_recorded: (paise(r.gst) - paise(r.cgst) - paise(r.sgst) - paise(r.igst)) / 100 })),
        transactions: rows.rows.map((r) => ({ type: r.type, type_label: TYPE_LABEL[r.type], doc_id: r.doc_id, date: r.date, reference: r.reference, party: r.party, project_id: r.project_id, project_name: r.project_name, taxable: n(r.taxable), rate: n(r.rate), gst: n(r.gst), total: n(r.total), status: r.status, is_gst: r.is_gst, counted: r.counted })),
        page: f.page, limit: f.limit, total: count.rows[0].n, pages: Math.max(Math.ceil(count.rows[0].n / f.limit), 1),
    };
}

const fmt = (v) => Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const label = (f) => `${f.from ?? 'start'} to ${f.to ?? 'today'}`;
async function prepared(user, query, ip, format) {
    const d = await report(user, query, { all: true });
    await authModel.recordAudit(pool, { event: 'gst_report_exported', actorId: user.id, detail: { format, from: d.filters.from, to: d.filters.to, project_id: d.filters.project_id, rows: d.transactions.length }, ip });
    return d;
}
export async function exportExcel(user, query, ip) {
    const d = await prepared(user, query, ip, 'xlsx');
    const m = (v) => ({ v, style: 'money' }); const b = (v) => ({ v, style: 'bold' }); const h = (v) => ({ v, style: 'head' });
    const k = d.kpis;
    return buildXlsx([
        { name: 'Summary', rows: [
            [b(d.company.legal_name || 'Vasantha Construction Management')], ['GSTIN (as entered in company settings)', d.company.gstin ?? 'not set'], [b('GST report - internal reconciliation')], ['Period', label(d.filters)], ['Time zone', d.timezone], [],
            ['GST sales - taxable value', m(k.gst_sales_taxable)], ['Output GST', m(k.output_gst)], ['Recorded input GST', m(k.recorded_input_gst)], ['Net GST estimate (provisional)', m(k.net_gst_estimate)], ['Non-GST transaction total', m(k.non_gst_total)], [],
            [h('Source'), h('Documents'), h('Taxable'), h('GST'), h('Total (GST docs)'), h('Non-GST total')], ...d.summary.map((s) => [s.label, s.count, m(s.taxable), m(s.gst), m(s.total), m(s.non_gst)]), [],
            [h('Rate %'), h('Source'), h('Documents'), h('Taxable'), h('GST'), h('CGST'), h('SGST'), h('IGST')], ...d.by_rate.map((r) => [r.rate, TYPE_LABEL[r.type], r.count, m(r.taxable), m(r.gst), m(r.cgst), m(r.sgst), m(r.igst)]), [],
            [b('Limitations')], ...d.limitations.map((t) => [t]),
        ] },
        { name: 'Transactions', rows: [[h('Date'), h('Type'), h('Reference'), h('Party'), h('Project'), h('Taxable'), h('GST %'), h('GST'), h('Total'), h('Status'), h('Class'), h('In totals')],
            ...d.transactions.map((r) => [r.date, r.type_label, r.reference, r.party, r.project_name, m(r.taxable), r.rate, m(r.gst), m(r.total), r.status, r.is_gst ? 'GST' : 'Non-GST', r.counted ? 'Yes' : 'No'])] },
    ]);
}
export async function exportPdf(user, query, ip) {
    const d = await prepared(user, query, ip, 'pdf');
    const k = d.kpis;
    return buildPdf({
        logo: await companyLogoForPdf(d.company),
        title: `${d.company.legal_name || 'Vasantha Construction Management'} - GST Report (internal reconciliation)`,
        subtitle: [`Period: ${label(d.filters)}`, `Generated: ${d.as_of} (${d.timezone})`, `GSTIN as entered in company settings: ${d.company.gstin ?? 'not set'}`],
        sections: [
            { heading: 'Summary', lines: [`GST sales taxable value: Rs. ${fmt(k.gst_sales_taxable)}`, `Output GST: Rs. ${fmt(k.output_gst)}`, `Recorded input GST: Rs. ${fmt(k.recorded_input_gst)}`, `Net GST estimate (provisional): Rs. ${fmt(k.net_gst_estimate)}`, `Non-GST transaction total: Rs. ${fmt(k.non_gst_total)}`] },
            { heading: 'By source', table: { columns: [{ title: 'Source', width: 3 }, { title: 'Docs', width: 0.8, align: 'right' }, { title: 'Taxable', width: 1.6, align: 'right' }, { title: 'GST', width: 1.4, align: 'right' }, { title: 'Non-GST', width: 1.6, align: 'right' }], rows: d.summary.map((s) => [s.label, String(s.count), fmt(s.taxable), fmt(s.gst), fmt(s.non_gst)]) } },
            { heading: 'By GST rate', table: { columns: [{ title: 'Rate %', width: 0.8 }, { title: 'Source', width: 2.6 }, { title: 'Taxable', width: 1.6, align: 'right' }, { title: 'GST', width: 1.4, align: 'right' }], rows: d.by_rate.map((r) => [String(r.rate), TYPE_LABEL[r.type], fmt(r.taxable), fmt(r.gst)]) } },
            { heading: 'Transactions', table: { columns: [{ title: 'Date', width: 1.2 }, { title: 'Reference', width: 1.6 }, { title: 'Party', width: 1.8 }, { title: 'Taxable', width: 1.4, align: 'right' }, { title: '%', width: 0.5, align: 'right' }, { title: 'GST', width: 1.2, align: 'right' }, { title: 'Status', width: 1 }], rows: d.transactions.map((r) => [r.date ?? '', `${r.reference}`.slice(0, 18), `${r.party}`.slice(0, 22), fmt(r.taxable), String(r.rate), fmt(r.gst), r.status]) } },
            { heading: 'Reporting limitations', lines: d.limitations },
        ],
    });
}
