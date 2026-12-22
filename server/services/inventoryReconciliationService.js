import pool from '../config/db.js';
import { HttpError } from '../utils/httpError.js';
import { canProcure } from './projectAccess.js';

// Read-only inventory reconciliation. It compares the movement ledger, the balances, reservations, in-transit stock, receipts, purchase-order
// received quantities, issues, returns and the cash ledger, and REPORTS differences. It never changes a record.
const LIMIT = 25;
export async function reconcile(user) {
    if (!(canProcure(user))) throw new HttpError(403, 'You do not have permission to run the inventory reconciliation');
    const q = async (sql) => (await pool.query(sql)).rows;
    const checks = [];
    const add = (key, label, rows, extra = {}) => checks.push({ key, label, status: rows.length ? 'issue' : 'ok', count: rows.length, details: rows.slice(0, LIMIT), ...extra });

    add('balances_vs_movements', 'Stock balances equal the movement history (quantity and value) for every material and location', await q(`
        WITH flows AS (
            SELECT material_id, to_location_id AS loc, qty, value FROM stock_movements WHERE to_location_id IS NOT NULL
            UNION ALL SELECT material_id, from_location_id, -qty, -value FROM stock_movements WHERE from_location_id IS NOT NULL),
        net AS (SELECT material_id, loc, SUM(qty) AS qty, SUM(value) AS value FROM flows GROUP BY 1, 2)
        SELECT COALESCE(s.material_id, n.material_id) AS material_id, COALESCE(s.location_id, n.loc) AS location_id, COALESCE(s.on_hand, 0)::float8 AS balance_qty, COALESCE(n.qty, 0)::float8 AS movement_qty,
               COALESCE(s.stock_value, 0)::float8 AS balance_value, COALESCE(n.value, 0)::float8 AS movement_value
          FROM stock_levels s FULL JOIN net n ON n.material_id = s.material_id AND n.loc = s.location_id
         WHERE COALESCE(s.on_hand, 0) <> COALESCE(n.qty, 0) OR COALESCE(s.stock_value, 0) <> COALESCE(n.value, 0)`));

    add('in_transit', 'In-transit quantity from movements equals dispatched, unreceived transfers', await q(`
        WITH mv AS (SELECT material_id, SUM(CASE movement_type WHEN 'transfer_out' THEN qty WHEN 'transfer_in' THEN -qty WHEN 'transfer_return' THEN -qty ELSE 0 END) AS qty,
                           SUM(CASE movement_type WHEN 'transfer_out' THEN value WHEN 'transfer_in' THEN -value WHEN 'transfer_return' THEN -value ELSE 0 END) AS value
                      FROM stock_movements WHERE movement_type IN ('transfer_out', 'transfer_in', 'transfer_return') GROUP BY 1),
             tr AS (SELECT i.material_id, SUM(i.qty) AS qty, SUM(i.value) AS value FROM inventory_transfer_items i JOIN inventory_transfers t ON t.id = i.transfer_id WHERE t.status IN ('in_transit', 'declined') GROUP BY 1)
        SELECT COALESCE(mv.material_id, tr.material_id) AS material_id, COALESCE(mv.qty, 0)::float8 AS movement_qty, COALESCE(tr.qty, 0)::float8 AS transfer_qty
          FROM mv FULL JOIN tr ON tr.material_id = mv.material_id WHERE COALESCE(mv.qty, 0) <> COALESCE(tr.qty, 0) OR COALESCE(mv.value, 0) <> COALESCE(tr.value, 0)`));

    add('reservations', 'Reserved quantities equal pending issues and not-yet-dispatched transfers', await q(`
        WITH want AS (
            SELECT i.material_id, s.location_id, SUM(i.qty) AS qty FROM inventory_issue_items i JOIN inventory_issues s ON s.id = i.issue_id WHERE s.status = 'pending_approval' GROUP BY 1, 2
            UNION ALL SELECT i.material_id, t.from_location_id, SUM(i.qty) FROM inventory_transfer_items i JOIN inventory_transfers t ON t.id = i.transfer_id WHERE t.status IN ('awaiting_approval', 'approved') GROUP BY 1, 2),
        w AS (SELECT material_id, location_id, SUM(qty) AS qty FROM want GROUP BY 1, 2)
        SELECT COALESCE(s.material_id, w.material_id) AS material_id, COALESCE(s.location_id, w.location_id) AS location_id, COALESCE(s.reserved, 0)::float8 AS reserved, COALESCE(w.qty, 0)::float8 AS expected
          FROM stock_levels s FULL JOIN w ON w.material_id = s.material_id AND w.location_id = s.location_id WHERE COALESCE(s.reserved, 0) <> COALESCE(w.qty, 0)`));

    add('receipts', 'Goods receipt accepted quantities equal receipt movements', await q(`
        SELECT g.id AS receipt_id, g.grn_no, i.material_id, i.qty_accepted::float8 AS accepted, COALESCE(m.qty, 0)::float8 AS moved
          FROM goods_receipt_items i JOIN goods_receipts g ON g.id = i.receipt_id
          LEFT JOIN LATERAL (SELECT SUM(qty) AS qty FROM stock_movements x WHERE x.receipt_id = g.id AND x.material_id = i.material_id AND x.movement_type = 'receipt') m ON TRUE
         WHERE i.qty_accepted <> COALESCE(m.qty, 0)`));

    add('po_received', 'Purchase order received quantities never exceed the ordered quantity', await q(`
        SELECT po.po_no, i.line_no, i.quantity::float8 AS ordered, SUM(g.qty_accepted)::float8 AS received FROM purchase_order_items i JOIN purchase_orders po ON po.id = i.purchase_order_id
          JOIN goods_receipt_items g ON g.po_item_id = i.id GROUP BY po.po_no, i.line_no, i.quantity, i.id HAVING SUM(g.qty_accepted) > i.quantity`));

    add('issues', 'Posted issue quantities and values equal issue movements', await q(`
        SELECT s.issue_no, i.material_id, i.qty::float8 AS issued, COALESCE(m.qty, 0)::float8 AS moved, i.value::float8 AS item_value, COALESCE(m.value, 0)::float8 AS moved_value
          FROM inventory_issue_items i JOIN inventory_issues s ON s.id = i.issue_id
          LEFT JOIN LATERAL (SELECT SUM(qty) AS qty, SUM(value) AS value FROM stock_movements x WHERE x.issue_id = s.id AND x.material_id = i.material_id AND x.movement_type = 'issue') m ON TRUE
         WHERE s.status IN ('posted', 'returned') AND (i.qty <> COALESCE(m.qty, 0) OR i.value IS DISTINCT FROM COALESCE(m.value, 0))`));

    add('returns', 'Returned quantities and values equal return movements and never exceed the issue', await q(`
        SELECT s.issue_no, i.material_id, i.qty::float8 AS issued, i.returned_qty::float8 AS returned, COALESCE(r.qty, 0)::float8 AS return_items, COALESCE(x.qty, 0)::float8 AS moved
          FROM inventory_issue_items i JOIN inventory_issues s ON s.id = i.issue_id
          LEFT JOIN LATERAL (SELECT SUM(qty) AS qty, SUM(value) AS value FROM inventory_return_items WHERE issue_item_id = i.id) r ON TRUE
          LEFT JOIN LATERAL (SELECT SUM(qty) AS qty FROM stock_movements WHERE issue_id = s.id AND material_id = i.material_id AND movement_type = 'issue_return') x ON TRUE
         WHERE i.returned_qty > i.qty OR i.returned_qty <> COALESCE(r.qty, 0) OR i.returned_qty <> COALESCE(x.qty, 0) OR i.returned_value <> COALESCE(r.value, 0)`));

    add('conservation', 'For every material: received + increases = on hand + in transit + net consumed + decreases', await q(`
        WITH mv AS (SELECT material_id, SUM(qty) FILTER (WHERE movement_type IN ('receipt', 'adjust_in')) AS inflow, SUM(qty) FILTER (WHERE movement_type = 'adjust_out') AS adjust_out,
                           COALESCE(SUM(qty) FILTER (WHERE movement_type = 'issue'), 0) - COALESCE(SUM(qty) FILTER (WHERE movement_type = 'issue_return'), 0) AS consumed,
                           COALESCE(SUM(qty) FILTER (WHERE movement_type = 'transfer_out'), 0) - COALESCE(SUM(qty) FILTER (WHERE movement_type IN ('transfer_in', 'transfer_return')), 0) AS transit
                      FROM stock_movements GROUP BY 1),
             oh AS (SELECT material_id, SUM(on_hand) AS on_hand FROM stock_levels GROUP BY 1)
        SELECT mv.material_id, COALESCE(mv.inflow, 0)::float8 AS received, COALESCE(oh.on_hand, 0)::float8 AS on_hand, mv.transit::float8 AS in_transit, mv.consumed::float8 AS net_consumed, COALESCE(mv.adjust_out, 0)::float8 AS decreases
          FROM mv LEFT JOIN oh ON oh.material_id = mv.material_id WHERE COALESCE(mv.inflow, 0) <> COALESCE(oh.on_hand, 0) + mv.transit + mv.consumed + COALESCE(mv.adjust_out, 0)`));

    add('no_cash_posting', 'Inventory has created no cash ledger entries (receipts, transfers, issues and returns move no cash)', await q(`
        SELECT id, source_module, voucher_no FROM project_finance WHERE source_module ILIKE 'inventory%' OR source_module IN ('goods_receipt', 'stock_issue', 'material_issue', 'material_return')`));

    const review = (await q(`SELECT COUNT(*)::int AS lines, COALESCE(SUM(stock_value), 0)::float8 AS value FROM stock_levels WHERE cost_review AND on_hand > 0`))[0];
    checks.push({ key: 'cost_review', label: 'Stock received with an unknown cost (needs review)', status: review.lines ? 'info' : 'ok', count: review.lines, details: [], note: review.lines ? `${review.lines} stock line(s) carry a cost that was never confirmed; their value is understated until the cost is corrected.` : undefined });
    const totals = (await q(`SELECT (SELECT COALESCE(SUM(stock_value), 0) FROM stock_levels)::float8 AS stock_value,
            (SELECT COALESCE(SUM(value), 0) FROM stock_movements WHERE movement_type = 'issue')::float8 AS issued_value, (SELECT COALESCE(SUM(value), 0) FROM stock_movements WHERE movement_type = 'issue_return')::float8 AS returned_value,
            (SELECT COALESCE(SUM(value), 0) FROM stock_movements WHERE movement_type = 'receipt')::float8 AS received_value`))[0];
    return { ok: checks.every((c) => c.status !== 'issue'), checked_at: new Date().toISOString(), checks, totals: { ...totals, net_consumed_value: Math.round((totals.issued_value - totals.returned_value) * 100) / 100 }, note: 'This check only reports differences. It never rewrites inventory or financial records.' };
}
