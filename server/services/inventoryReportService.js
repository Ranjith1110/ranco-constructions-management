import pool from '../config/db.js';
import * as authModel from '../models/authModel.js';
import { TRANSFER_DIRECTIONS } from '../config/inventoryConfig.js';
import { HttpError } from '../utils/httpError.js';
import { buildPdf } from '../utils/simplePdf.js';
import { buildXlsx } from '../utils/simpleXlsx.js';
import * as access from './inventoryAccess.js';
import * as issues from './inventoryIssueService.js';
import * as receipts from './goodsReceiptService.js';
import * as stockSvc from './inventoryStockService.js';
import * as transfers from './inventoryTransferService.js';
import { page as pageOf } from './inventoryValidation.js';
import * as v from './projectValidation.js';

const bad = (status, message, code) => new HttpError(status, message, code);

// ---------- approvals queue (pending issues and transfers awaiting approval) ----------
export async function approvals(user, q) {
    const { page, limit, offset } = pageOf(q);
    const params = []; const ip = access.projectScope(user, 's.project_id', params);
    const issueRows = (await pool.query(`SELECT 'issue' AS request_type, s.id, s.issue_no AS request_no, s.status, s.issue_date AS request_date, s.created_at, s.requested_by, ru.name AS requested_by_name, s.project_id, p.name AS project_name,
            CASE WHEN l.kind = 'site_store' THEN lp.name || ' — Site Store' ELSE l.name END AS source, NULL::text AS destination,
            (SELECT string_agg(m.name || ' ' || trim(trailing '.' FROM trim(trailing '0' FROM i.qty::text)) || ' ' || m.unit, ', ' ORDER BY i.line_no) FROM inventory_issue_items i JOIN materials m ON m.id = i.material_id WHERE i.issue_id = s.id) AS materials_text,
            (SELECT COALESCE(SUM(CASE WHEN sl.on_hand > 0 THEN ROUND(i.qty * sl.stock_value / sl.on_hand, 2) ELSE 0 END), 0)::float8 FROM inventory_issue_items i LEFT JOIN stock_levels sl ON sl.material_id = i.material_id AND sl.location_id = s.location_id WHERE i.issue_id = s.id) AS estimated_value
          FROM inventory_issues s JOIN inventory_locations l ON l.id = s.location_id LEFT JOIN projects lp ON lp.id = l.project_id JOIN projects p ON p.id = s.project_id JOIN users ru ON ru.id = s.requested_by
         WHERE s.status = 'pending_approval' AND ${ip}`, params)).rows;
    const tp = []; const ts = (() => { if (!access.isEngineer(user)) return 'TRUE'; tp.push(user.id); return `(fl.project_id IN (SELECT id FROM projects WHERE site_engineer_id = $1) OR tl.project_id IN (SELECT id FROM projects WHERE site_engineer_id = $1))`; })();
    const trRows = (await pool.query(`SELECT 'transfer' AS request_type, t.id, t.transfer_no AS request_no, t.status, t.transfer_date AS request_date, t.created_at, t.requested_by, ru.name AS requested_by_name, COALESCE(tl.project_id, fl.project_id) AS project_id, tp.name AS project_name,
            CASE WHEN fl.kind = 'site_store' THEN fp.name || ' — Site Store' ELSE fl.name END AS source, CASE WHEN tl.kind = 'site_store' THEN tp.name || ' — Site Store' ELSE tl.name END AS destination,
            (SELECT string_agg(m.name || ' ' || trim(trailing '.' FROM trim(trailing '0' FROM i.qty::text)) || ' ' || m.unit, ', ' ORDER BY i.line_no) FROM inventory_transfer_items i JOIN materials m ON m.id = i.material_id WHERE i.transfer_id = t.id) AS materials_text,
            (SELECT COALESCE(SUM(CASE WHEN sl.on_hand > 0 THEN ROUND(i.qty * sl.stock_value / sl.on_hand, 2) ELSE 0 END), 0)::float8 FROM inventory_transfer_items i LEFT JOIN stock_levels sl ON sl.material_id = i.material_id AND sl.location_id = t.from_location_id WHERE i.transfer_id = t.id) AS estimated_value
          FROM inventory_transfers t JOIN inventory_locations fl ON fl.id = t.from_location_id LEFT JOIN projects fp ON fp.id = fl.project_id JOIN inventory_locations tl ON tl.id = t.to_location_id LEFT JOIN projects tp ON tp.id = tl.project_id JOIN users ru ON ru.id = t.requested_by
         WHERE t.status = 'awaiting_approval' AND ${ts}`, tp)).rows;
    const all = [...issueRows, ...trRows].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    const filtered = q.type ? all.filter((r) => r.request_type === q.type) : all;
    const rows = [];
    for (const r of filtered.slice(offset, offset + limit)) {
        const actions = r.request_type === 'issue'
            ? [...(access.canDecide(user) ? ['approve', 'reject'] : []), ...(access.canDecide(user) || r.requested_by === user.id ? ['withdraw'] : [])]
            : (await transfers.actionsFor(pool, user, { status: r.status, requested_by: r.requested_by, from_kind: 'warehouse', to_kind: 'warehouse' })).filter((a) => ['approve', 'reject', 'withdraw'].includes(a));
        rows.push(access.stripCost(user, { ...r, actions }, ['estimated_value']));
    }
    return { rows, total: filtered.length, page, limit, can_decide: access.canDecide(user) };
}

// ---------- project material consumption (non-cash; net of returns) ----------
export async function consumption(user, q) {
    const params = []; const where = [`x.movement_type IN ('issue', 'issue_return')`, `x.project_id IS NOT NULL`, access.projectScope(user, 'x.project_id', params)];
    const add = (sql, val) => { params.push(val); where.push(sql.replace(/\?/g, `$${params.length}`)); };
    if (q.project_id) add('x.project_id = ?', v.id(q.project_id, 'Project'));
    if (q.material_id) add('x.material_id = ?', v.id(q.material_id, 'Material'));
    if (q.from) add('COALESCE(r.return_date, s.issue_date) >= ?', v.date(q.from, 'From date'));
    if (q.to) add('COALESCE(r.return_date, s.issue_date) <= ?', v.date(q.to, 'To date'));
    const base = `FROM stock_movements x JOIN projects p ON p.id = x.project_id JOIN materials m ON m.id = x.material_id LEFT JOIN project_phases ph ON ph.id = x.phase_id LEFT JOIN inventory_issues s ON s.id = x.issue_id AND x.movement_type = 'issue'
                  LEFT JOIN inventory_returns r ON r.id = x.return_id WHERE ${where.join(' AND ')}`;
    const rows = (await pool.query(`SELECT x.project_id, p.name AS project_name, x.phase_id, ph.name AS phase_name, x.material_id, m.code, m.name AS material, m.unit,
            COALESCE(SUM(x.qty) FILTER (WHERE x.movement_type = 'issue'), 0)::float8 AS issued_qty, COALESCE(SUM(x.qty) FILTER (WHERE x.movement_type = 'issue_return'), 0)::float8 AS returned_qty,
            (COALESCE(SUM(x.qty) FILTER (WHERE x.movement_type = 'issue'), 0) - COALESCE(SUM(x.qty) FILTER (WHERE x.movement_type = 'issue_return'), 0))::float8 AS net_qty,
            COALESCE(SUM(x.value) FILTER (WHERE x.movement_type = 'issue'), 0)::float8 AS issued_value, COALESCE(SUM(x.value) FILTER (WHERE x.movement_type = 'issue_return'), 0)::float8 AS returned_value,
            (COALESCE(SUM(x.value) FILTER (WHERE x.movement_type = 'issue'), 0) - COALESCE(SUM(x.value) FILTER (WHERE x.movement_type = 'issue_return'), 0))::float8 AS net_value
          ${base} GROUP BY x.project_id, p.name, x.phase_id, ph.name, x.material_id, m.code, m.name, m.unit ORDER BY p.name, ph.name NULLS LAST, m.name`, params)).rows;
    const totals = rows.reduce((t, r) => ({ issued_value: t.issued_value + Math.round(r.issued_value * 100), returned_value: t.returned_value + Math.round(r.returned_value * 100) }), { issued_value: 0, returned_value: 0 });
    const out = { rows: rows.map((r) => access.stripCost(user, r, ['issued_value', 'returned_value', 'net_value'])), note: 'Material consumption is a cost recorded when stock is issued to a project. It is not a payment and is never added to the cash ledger.' };
    if (access.canSeeCost(user)) out.totals = { issued_value: totals.issued_value / 100, returned_value: totals.returned_value / 100, net_value: (totals.issued_value - totals.returned_value) / 100 };
    return out;
}

// ---------- exports ----------
const label = { stock: 'Stock register', valuation: 'Stock valuation', receipts: 'Goods receipt history', issues: 'Issue log', transfers: 'Transfer history', approvals: 'Pending approvals', consumption: 'Project material consumption' };
async function dataset(user, report, q) {
    const m = (x) => ({ v: x, style: 'money' });
    switch (report) {
        case 'stock': case 'valuation': {
            const d = await stockSvc.stock(user, q, { all: true });
            const cost = d.show_cost;
            return { head: ['Code', 'Material', 'Category', 'Location', 'Unit', 'On hand', 'Reserved', 'Available', 'In transit', ...(cost ? ['Average cost', 'Stock value', 'Cost review'] : [])],
                rows: d.rows.map((r) => [r.code, r.material, r.category ?? '', r.location, r.unit, r.on_hand, r.reserved, r.available, r.in_transit, ...(cost ? [m(r.avg_cost), m(r.stock_value), r.cost_review ? 'Review' : ''] : [])]) };
        }
        case 'receipts': { const d = await receipts.listReceipts(user, q, { all: true }); return { head: ['GRN', 'Date', 'Warehouse', 'Vendor', 'Purchase order', 'Delivery ref', 'Invoice ref', 'Value', 'Received by'], rows: d.rows.map((r) => [r.grn_no, r.receipt_date, r.location, r.vendor ?? '', r.po_no ?? '', r.delivery_ref ?? '', r.invoice_ref ?? '', m(r.total_value), r.received_by]) }; }
        case 'issues': {
            const d = await issues.listIssues(user, q, { all: true }); const cost = access.canSeeCost(user);
            return { head: ['Issue', 'Date', 'Material', 'Quantity', 'Returned', 'Project', 'From', ...(cost ? ['Value', 'Returned value'] : []), 'Issued by', 'Approved by', 'Status'],
                rows: d.rows.map((r) => [r.issue_no, r.issue_date, r.material, `${r.qty} ${r.unit}`, r.returned_qty, r.project_name, r.from_location, ...(cost ? [m(r.value ?? 0), m(r.returned_value ?? 0)] : []), r.issued_by, r.approved_by ?? '', r.status]) };
        }
        case 'transfers': {
            const d = await transfers.listTransfers(user, q, { all: true });
            return { head: ['Transfer', 'Direction', 'Materials', 'From', 'To', 'Requested by', 'Approved by', 'Sent', 'Received', 'Received by', 'Status', 'Days in transit'],
                rows: d.rows.map((r) => [r.transfer_no, TRANSFER_DIRECTIONS[r.direction], r.materials_text, r.from_name, r.to_name, r.requested_by_name, r.approved_by_name ?? '', r.dispatched_at ? String(r.dispatched_at.toISOString?.() ?? r.dispatched_at).slice(0, 10) : '', r.received_at ? String(r.received_at.toISOString?.() ?? r.received_at).slice(0, 10) : '', r.received_by_name ?? '', r.status, r.days_in_transit ?? '']) };
        }
        case 'approvals': { const d = await approvals(user, { ...q, limit: 100 }); return { head: ['Request', 'Type', 'Requested by', 'Project', 'Source', 'Destination', 'Materials', 'Status'], rows: d.rows.map((r) => [r.request_no, r.request_type, r.requested_by_name, r.project_name ?? '', r.source ?? '', r.destination ?? '', r.materials_text, r.status]) }; }
        case 'consumption': { const d = await consumption(user, q); const cost = access.canSeeCost(user); return { head: ['Project', 'Phase', 'Material', 'Unit', 'Issued', 'Returned', 'Net quantity', ...(cost ? ['Net cost'] : [])], rows: d.rows.map((r) => [r.project_name, r.phase_name ?? 'No phase', r.material, r.unit, r.issued_qty, r.returned_qty, r.net_qty, ...(cost ? [m(r.net_value)] : [])]) }; }
        default: throw bad(400, 'Unknown report');
    }
}
export async function exportReport(user, report, q, format, ip) {
    if (!['xlsx', 'pdf'].includes(format)) throw bad(400, 'Unsupported format');
    const d = await dataset(user, report, q);
    await authModel.recordAudit(pool, { event: 'inventory_report_exported', actorId: user.id, detail: { report, format, rows: d.rows.length }, ip });
    const title = label[report];
    if (format === 'xlsx') return buildXlsx([{ name: title, rows: [[{ v: `${title} - ${v.today()}`, style: 'bold' }], [], d.head.map((h) => ({ v: h, style: 'head' })), ...d.rows] }]);
    const cell = (x) => String(x && typeof x === 'object' ? x.v : x ?? '');
    return buildPdf({ title: `Vasantha Construction Management - ${title}`, subtitle: [`Generated ${v.today()}`], sections: [{ table: { columns: d.head.map((h) => ({ title: h, width: 1 })), rows: d.rows.map((r) => r.map(cell)) } }] });
}
