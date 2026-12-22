import pool from '../config/db.js';
import * as authModel from '../models/authModel.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import * as access from './inventoryAccess.js';
import * as engine from './inventoryEngine.js';
import { cost, lines, page as pageOf, qty as parseQty, qtyOrZero, uniqueMaterials } from './inventoryValidation.js';
import * as v from './projectValidation.js';

// Goods Receipt Notes. Costing policy: stock is valued at the actual unit cost of the receipt. For a purchase-order line the default is
// the NET price (after the line discount, before tax); tax is not capitalised and no freight is apportioned, because no input-tax-credit
// or landed-cost rule has been approved. Receiving moves no cash and creates no vendor payment.
const bad = (status, message, code) => new HttpError(status, message, code);
const notEngineer = (user) => { if (access.isEngineer(user)) throw bad(403, 'Goods receipts are not available to site engineers'); };

const RECEIVED_SQL = `COALESCE((SELECT SUM(g.qty_accepted) FROM goods_receipt_items g WHERE g.po_item_id = i.id), 0)`;

/** Issued purchase orders that still have something to receive (or all with ?all=true) - the Receive tab's PO picker. */
export async function receivableOrders(user, q) {
    notEngineer(user);
    const params = [];
    const search = q.search ? ` AND (po.po_no ILIKE $${params.push(`%${q.search.replace(/[%_]/g, '')}%`)} OR vd.name ILIKE $${params.length})` : '';
    const rows = (await pool.query(`SELECT po.id, po.po_no, po.issue_date, po.project_id, pr.name AS project_name, po.vendor_id, vd.name AS vendor_name,
              (SELECT COALESCE(SUM(i.quantity - ${RECEIVED_SQL}), 0)::float8 FROM purchase_order_items i WHERE i.purchase_order_id = po.id) AS remaining_qty
         FROM purchase_orders po JOIN projects pr ON pr.id = po.project_id JOIN vendors vd ON vd.id = po.vendor_id
        WHERE po.status = 'issued' ${search} ORDER BY po.issue_date DESC, po.id DESC LIMIT 200`, params)).rows;
    return { orders: q.all === 'true' ? rows : rows.filter((r) => r.remaining_qty > 0) };
}

export async function orderLines(user, poId) {
    notEngineer(user);
    const po = (await pool.query(`SELECT po.id, po.po_no, po.status, po.project_id, pr.name AS project_name, po.vendor_id, vd.name AS vendor_name FROM purchase_orders po
                                    JOIN projects pr ON pr.id = po.project_id JOIN vendors vd ON vd.id = po.vendor_id WHERE po.id = $1`, [poId])).rows[0];
    if (!po) throw bad(404, 'Purchase order not found');
    const items = (await pool.query(`SELECT i.id AS po_item_id, i.line_no, i.description, i.unit, i.product_id, i.quantity::float8 AS ordered, ${RECEIVED_SQL}::float8 AS received,
              (i.quantity - ${RECEIVED_SQL})::float8 AS remaining, ROUND((i.line_gross - i.line_discount) / i.quantity, 4)::float8 AS suggested_cost
         FROM purchase_order_items i WHERE i.purchase_order_id = $1 ORDER BY i.line_no`, [poId])).rows;
    for (const it of items) {
        // Materials that can receive this line: linked to the same product (or the same unit when the line has no product).
        it.materials = (await pool.query(`SELECT id, code, name, unit FROM materials WHERE status = 'active' AND unit ILIKE $1 AND ($2::int IS NULL OR product_id = $2) ORDER BY name LIMIT 20`, [it.unit, it.product_id])).rows;
        if (it.product_id && !it.materials.length) it.unlinked = true;
    }
    return { order: po, items, eligible: po.status === 'issued' };
}

async function receiptRow(db, id) {
    const r = (await db.query(`SELECT g.id, g.grn_no, g.receipt_date, g.source, g.location_id, l.name AS location, g.vendor_id, vd.name AS vendor, g.purchase_order_id, po.po_no, po.project_id, g.delivery_ref, g.invoice_ref, g.notes,
              g.total_value::float8 AS total_value, u.name AS received_by, g.created_at
         FROM goods_receipts g JOIN inventory_locations l ON l.id = g.location_id LEFT JOIN vendors vd ON vd.id = g.vendor_id LEFT JOIN purchase_orders po ON po.id = g.purchase_order_id JOIN users u ON u.id = g.received_by WHERE g.id = $1`, [id])).rows[0];
    if (!r) throw bad(404, 'Goods receipt not found');
    r.items = (await db.query(`SELECT i.id, i.line_no, i.material_id, m.code, m.name AS material, m.unit, i.po_item_id, i.qty_received::float8 AS qty_received, i.qty_accepted::float8 AS qty_accepted, i.qty_rejected::float8 AS qty_rejected,
              i.unit_cost::float8 AS unit_cost, i.line_value::float8 AS line_value, i.cost_unknown, i.notes FROM goods_receipt_items i JOIN materials m ON m.id = i.material_id WHERE i.receipt_id = $1 ORDER BY i.line_no`, [id])).rows;
    return r;
}

export async function createReceipt(user, body, requestKey, ip) {
    notEngineer(user);
    access.requireProcure(user, 'receive material');
    v.requireBody(body);
    const key = v.requestKey(requestKey);
    const locationId = v.id(body.location_id, 'Receiving warehouse');
    const date = v.date(body.receipt_date, 'Receipt date') ?? v.today();
    if (date > v.today()) throw bad(400, 'The receipt date cannot be in the future');
    const poId = body.purchase_order_id ? v.id(body.purchase_order_id, 'Purchase order') : null;
    const source = poId ? 'purchase_order' : v.oneOf(body.source ?? 'direct', 'Receipt type', ['direct', 'opening_stock']);
    if (source === 'opening_stock') access.requireAdminFor(user, 'record opening stock');
    const deliveryRef = v.text(body.delivery_ref, 'Delivery reference', { max: 100 }); const invoiceRef = v.text(body.invoice_ref, 'Invoice or delivery-note reference', { max: 100 });
    const notes = v.text(body.notes, 'Notes', { max: 1000 });
    if (source === 'direct' && !deliveryRef && !invoiceRef) throw bad(400, 'A direct receipt needs a delivery or invoice reference');
    if (source === 'opening_stock' && !notes) throw bad(400, 'Opening stock needs a note explaining the source of the figures');
    const vendorIn = body.vendor_id ? v.id(body.vendor_id, 'Vendor') : null;
    const items = lines(body.items, 'Material lines').map((it, i) => {
        const received = parseQty(it.qty_received ?? it.qty_accepted, `Line ${i + 1} quantity received`);
        const accepted = it.qty_accepted === undefined || it.qty_accepted === null || it.qty_accepted === '' ? received : qtyOrZero(it.qty_accepted, `Line ${i + 1} accepted quantity`);
        const rejected = it.qty_rejected === undefined || it.qty_rejected === null || it.qty_rejected === '' ? Math.round((received - accepted) * 1000) / 1000 : qtyOrZero(it.qty_rejected, `Line ${i + 1} rejected quantity`);
        if (accepted > received) throw bad(400, `Line ${i + 1}: the accepted quantity cannot exceed the quantity received`);
        if (Math.round((accepted + rejected) * 1000) !== Math.round(received * 1000)) throw bad(400, `Line ${i + 1}: accepted plus rejected must equal the quantity received`);
        return { material_id: v.id(it.material_id, `Line ${i + 1} material`), po_item_id: it.po_item_id ? v.id(it.po_item_id, `Line ${i + 1} purchase order line`) : null, received, accepted, rejected,
            unit_cost: it.unit_cost === undefined || it.unit_cost === null || it.unit_cost === '' ? null : cost(it.unit_cost, `Line ${i + 1} unit cost`), cost_unknown: it.cost_unknown === true, notes: v.text(it.notes, 'Line notes', { max: 300 }) };
    });
    uniqueMaterials(items);
    if (!items.some((i) => i.accepted > 0)) throw bad(400, 'At least one line must have an accepted quantity');
    return withTransaction(async (db) => {
        if (key) {
            const d = (await db.query('SELECT id FROM goods_receipts WHERE received_by = $1 AND client_request_id = $2', [user.id, key])).rows[0];
            if (d) return { created: false, receipt: await receiptRow(db, d.id) };
        }
        const loc = await engine.getLocation(db, locationId, { active: true, label: 'Receiving warehouse' });
        if (loc.kind !== 'warehouse') throw bad(400, 'Goods are received into a warehouse; use a transfer to move them to a site');
        let po = null; const poItems = new Map(); let vendorId = vendorIn;
        if (poId) {
            po = (await db.query('SELECT id, po_no, status, project_id, vendor_id FROM purchase_orders WHERE id = $1 FOR UPDATE', [poId])).rows[0];
            if (!po) throw bad(404, 'Purchase order not found');
            if (po.status !== 'issued') throw bad(409, `Purchase order ${po.po_no ?? po.id} is ${po.status}; only an issued purchase order can be received against`, 'PO_NOT_RECEIVABLE');
            vendorId = po.vendor_id;
            for (const r of (await db.query(`SELECT i.id, i.line_no, i.product_id, i.unit, i.quantity, ROUND((i.line_gross - i.line_discount) / i.quantity, 4) AS net_cost, ${RECEIVED_SQL} AS received FROM purchase_order_items i WHERE i.purchase_order_id = $1`, [poId])).rows) poItems.set(r.id, r);
        } else if (vendorId && !(await db.query('SELECT 1 FROM vendors WHERE id = $1', [vendorId])).rows[0]) throw bad(400, 'The selected vendor does not exist');
        const ready = [];
        const seenPo = new Set();
        for (const [i, it] of items.entries()) {
            const m = await engine.getMaterialRow(db, it.material_id);
            let unitCost = it.unit_cost; let costUnknown = false;
            if (poId) {
                const pi = poItems.get(it.po_item_id);
                if (!pi) throw bad(400, `Line ${i + 1} must be a line of purchase order ${po.po_no}`);
                if (seenPo.has(pi.id)) throw bad(400, 'A purchase order line can appear only once per receipt');
                seenPo.add(pi.id);
                if (m.unit.toLowerCase() !== pi.unit.toLowerCase()) throw bad(400, `Line ${i + 1}: material ${m.code} is in ${m.unit} but the order line is in ${pi.unit} (unit conversion is not supported)`);
                if (pi.product_id && m.product_id !== pi.product_id) throw bad(400, `Line ${i + 1}: material ${m.code} is not linked to the product ordered on this line`);
                const remaining = Number(pi.quantity) - Number(pi.received);
                if (it.accepted > remaining + 1e-9) throw bad(409, `Line ${i + 1}: only ${remaining} remain to be received on the order (over-receipt is not permitted)`, 'OVER_RECEIPT');
                if (unitCost === null) unitCost = Number(pi.net_cost);
            } else {
                if (it.po_item_id) throw bad(400, 'A purchase order line was given without a purchase order');
                if (unitCost === null) {
                    if (!it.cost_unknown) throw bad(400, `Line ${i + 1}: a unit cost is required. Mark the cost as unknown only if it genuinely cannot be determined; that stock will be flagged for review.`);
                    costUnknown = true;
                }
            }
            const value = it.accepted > 0 ? (costUnknown ? '0.00' : await engine.lineValue(db, it.accepted, unitCost)) : '0.00';
            ready.push({ ...it, m, unitCost, value, costUnknown });
        }
        const grnNo = await engine.number(db, 'goods_receipt', date);
        const sum = (await db.query('SELECT $1::numeric AS t', [ready.reduce((n, r) => n + Math.round(Number(r.value) * 100), 0) / 100])).rows[0].t;
        const id = (await db.query(`INSERT INTO goods_receipts (grn_no, location_id, receipt_date, vendor_id, purchase_order_id, source, delivery_ref, invoice_ref, notes, total_value, received_by, client_request_id)
                                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`, [grnNo, locationId, date, vendorId, poId, source, deliveryRef, invoiceRef, notes, sum, user.id, key ?? null])).rows[0].id;
        for (const [i, r] of ready.entries()) {
            await db.query(`INSERT INTO goods_receipt_items (receipt_id, line_no, material_id, po_item_id, qty_received, qty_accepted, qty_rejected, unit_cost, line_value, cost_unknown, notes) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
                [id, i + 1, r.material_id, r.po_item_id, r.received, r.accepted, r.rejected, r.costUnknown ? null : r.unitCost, r.value, r.costUnknown, r.notes]);
            if (r.accepted > 0) {
                await engine.addStock(db, { materialId: r.material_id, locationId, qty: r.accepted, value: r.value, costReview: r.costUnknown });
                await engine.insertMovement(db, { type: 'receipt', ref: grnNo, materialId: r.material_id, to: locationId, qty: r.accepted, unitCost: r.costUnknown ? null : r.unitCost, value: r.value, costReview: r.costUnknown, receiptId: id, actorId: user.id });
            }
        }
        await authModel.recordAudit(db, { event: 'inventory_receipt_posted', actorId: user.id, detail: { receipt_id: id, po_id: poId, lines: ready.length, total_value: Number(sum), location_id: locationId, project_id: po?.project_id }, ip });
        return { created: true, receipt: await receiptRow(db, id) };
    });
}

export async function getReceipt(user, id) { notEngineer(user); return { receipt: await receiptRow(pool, id) }; }

export async function listReceipts(user, q, { all = false } = {}) {
    notEngineer(user);
    const { page, limit, offset } = pageOf(q);
    const params = []; const where = ['TRUE'];
    const add = (sql, val) => { params.push(val); where.push(sql.replace(/\?/g, `$${params.length}`)); };
    if (q.from) add('g.receipt_date >= ?', v.date(q.from, 'From date'));
    if (q.to) add('g.receipt_date <= ?', v.date(q.to, 'To date'));
    if (q.location_id) add('g.location_id = ?', v.id(q.location_id, 'Location'));
    if (q.vendor_id) add('g.vendor_id = ?', v.id(q.vendor_id, 'Vendor'));
    if (q.purchase_order_id) add('g.purchase_order_id = ?', v.id(q.purchase_order_id, 'Purchase order'));
    if (q.material_id) add('EXISTS (SELECT 1 FROM goods_receipt_items i WHERE i.receipt_id = g.id AND i.material_id = ?)', v.id(q.material_id, 'Material'));
    if (q.search) add('(g.grn_no ILIKE ? OR po.po_no ILIKE ? OR g.delivery_ref ILIKE ? OR g.invoice_ref ILIKE ?)', `%${q.search.replace(/[%_]/g, '')}%`);
    const w = where.join(' AND ');
    const base = `FROM goods_receipts g JOIN inventory_locations l ON l.id = g.location_id LEFT JOIN vendors vd ON vd.id = g.vendor_id LEFT JOIN purchase_orders po ON po.id = g.purchase_order_id JOIN users u ON u.id = g.received_by WHERE ${w}`;
    const agg = (await pool.query(`SELECT COUNT(*)::int AS n, COALESCE(SUM(g.total_value), 0)::float8 AS value ${base}`, params)).rows[0];
    const rows = (await pool.query(`SELECT g.id, g.grn_no, g.receipt_date, g.source, l.name AS location, vd.name AS vendor, po.po_no, g.delivery_ref, g.invoice_ref, g.total_value::float8 AS total_value, u.name AS received_by,
              (SELECT COUNT(*)::int FROM goods_receipt_items i WHERE i.receipt_id = g.id) AS lines ${base} ORDER BY g.receipt_date DESC, g.id DESC ${all ? '' : `LIMIT ${limit} OFFSET ${offset}`}`, params)).rows;
    return { rows, total: agg.n, total_value: agg.value, page, limit };
}
