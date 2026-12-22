import pool from '../config/db.js';
import * as authModel from '../models/authModel.js';
import { ADJUST_REASON_LABELS, ISSUE_REASONS_ADJUST } from '../config/inventoryConfig.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import * as access from './inventoryAccess.js';
import * as engine from './inventoryEngine.js';
import { cost, page as pageOf, qty as parseQty, qtyOrZero } from './inventoryValidation.js';
import * as v from './projectValidation.js';

const bad = (status, message, code) => new HttpError(status, message, code);
const COST_FIELDS = ['avg_cost', 'stock_value', 'unit_cost', 'value'];

// "Stock in transit" is derived from transfers that have been dispatched and not yet received or returned (in_transit, and declined until returned).
const TRANSIT_SQL = `COALESCE((SELECT SUM(ti.qty) FROM inventory_transfer_items ti JOIN inventory_transfers t ON t.id = ti.transfer_id
                               WHERE ti.material_id = s.material_id AND t.from_location_id = s.location_id AND t.status IN ('in_transit', 'declined')), 0)`;
const STOCK_SELECT = `SELECT s.material_id, m.code, m.name AS material, m.unit, c.name AS category, m.reorder_level::float8 AS reorder_level,
        s.location_id, l.kind, CASE WHEN l.kind = 'site_store' THEN p.name || ' — Site Store' ELSE l.name END AS location, l.project_id,
        s.on_hand::float8 AS on_hand, s.reserved::float8 AS reserved, (s.on_hand - s.reserved)::float8 AS available, ${TRANSIT_SQL}::float8 AS in_transit,
        CASE WHEN s.on_hand > 0 THEN ROUND(s.stock_value / s.on_hand, 4) ELSE 0 END::float8 AS avg_cost, s.stock_value::float8 AS stock_value, s.cost_review, s.last_movement_at,
        (m.reorder_level IS NOT NULL AND (s.on_hand - s.reserved) <= m.reorder_level) AS low_stock
   FROM stock_levels s JOIN materials m ON m.id = s.material_id LEFT JOIN material_categories c ON c.id = m.category_id
        JOIN inventory_locations l ON l.id = s.location_id LEFT JOIN projects p ON p.id = l.project_id`;

function stockFilters(user, q) {
    const params = []; const where = [access.locationScope(user, 'l', params)];
    const add = (sql, val) => { params.push(val); where.push(sql.replace(/\?/g, `$${params.length}`)); };
    if (q.location_id) add('s.location_id = ?', v.id(q.location_id, 'Location'));
    if (q.kind) add('l.kind = ?', v.oneOf(q.kind, 'Location type', ['warehouse', 'site_store']));
    if (q.material_id) add('s.material_id = ?', v.id(q.material_id, 'Material'));
    if (q.category_id) add('m.category_id = ?', v.id(q.category_id, 'Category'));
    if (q.project_id) add('l.project_id = ?', v.id(q.project_id, 'Project'));
    if (q.search) add('(m.code ILIKE ? OR m.name ILIKE ?)', `%${q.search.replace(/[%_]/g, '')}%`);
    if (q.availability === 'in_stock') where.push('(s.on_hand - s.reserved) > 0');
    else if (q.availability === 'out_of_stock') where.push('s.on_hand - s.reserved <= 0');
    else if (q.include_zero !== 'true') where.push(`(s.on_hand > 0 OR s.reserved > 0 OR ${TRANSIT_SQL} > 0)`);
    if (q.low_stock === 'true') where.push('(m.reorder_level IS NOT NULL AND (s.on_hand - s.reserved) <= m.reorder_level)');
    if (q.cost_review === 'true') where.push('s.cost_review = TRUE');
    return { where: where.join(' AND '), params };
}

export async function stock(user, q, { all = false } = {}) {
    const { page, limit, offset } = pageOf(q);
    const f = stockFilters(user, q);
    const total = (await pool.query(`SELECT COUNT(*)::int AS n FROM stock_levels s JOIN materials m ON m.id = s.material_id JOIN inventory_locations l ON l.id = s.location_id WHERE ${f.where}`, f.params)).rows[0].n;
    const rows = (await pool.query(`${STOCK_SELECT} WHERE ${f.where} ORDER BY m.name, l.kind DESC, location ${all ? '' : `LIMIT ${limit} OFFSET ${offset}`}`, f.params)).rows;
    return { rows: rows.map((r) => access.stripCost(user, r, COST_FIELDS)), total, page, limit, show_cost: access.canSeeCost(user) };
}

export async function stockSummary(user, q) {
    const f = stockFilters(user, { ...q, include_zero: undefined });
    const base = `FROM stock_levels s JOIN materials m ON m.id = s.material_id JOIN inventory_locations l ON l.id = s.location_id LEFT JOIN projects p ON p.id = l.project_id WHERE ${f.where}`;
    const t = (await pool.query(`SELECT COUNT(*)::int AS lines, COUNT(DISTINCT s.material_id)::int AS materials, COALESCE(SUM(s.stock_value), 0)::float8 AS value,
            COUNT(*) FILTER (WHERE m.reorder_level IS NOT NULL AND (s.on_hand - s.reserved) <= m.reorder_level)::int AS low_stock,
            COUNT(*) FILTER (WHERE s.cost_review)::int AS cost_review, COALESCE(SUM(s.stock_value) FILTER (WHERE s.cost_review), 0)::float8 AS cost_review_value ${base}`, f.params)).rows[0];
    const byKind = (await pool.query(`SELECT l.kind, COALESCE(SUM(s.stock_value), 0)::float8 AS value, COUNT(*)::int AS lines ${base} GROUP BY l.kind`, f.params)).rows;
    const byCategory = (await pool.query(`SELECT COALESCE(c.name, 'Uncategorised') AS category, COALESCE(SUM(s.stock_value), 0)::float8 AS value ${base.replace('WHERE', 'LEFT JOIN material_categories c ON c.id = m.category_id WHERE')} GROUP BY 1 ORDER BY 2 DESC`, f.params)).rows;
    const tp = []; const ts = access.locationScope(user, 'fl', tp);
    const transit = (await pool.query(`SELECT COUNT(DISTINCT t.id)::int AS transfers, COALESCE(SUM(ti.value), 0)::float8 AS value FROM inventory_transfers t JOIN inventory_transfer_items ti ON ti.transfer_id = t.id
                                         JOIN inventory_locations fl ON fl.id = t.from_location_id WHERE t.status IN ('in_transit', 'declined') AND ${ts}`, tp)).rows[0];
    const out = { ...t, in_transit: transit, by_kind: byKind, by_category: byCategory };
    if (!access.canSeeCost(user)) { delete out.value; delete out.cost_review_value; delete out.by_kind; delete out.by_category; delete out.in_transit.value; }
    return out;
}

export async function movements(user, q) {
    const { page, limit, offset } = pageOf(q);
    const params = []; const where = ['TRUE'];
    const add = (sql, val) => { params.push(val); where.push(sql.replace(/\?/g, `$${params.length}`)); };
    if (q.material_id) add('x.material_id = ?', v.id(q.material_id, 'Material'));
    if (q.location_id) add('(x.from_location_id = ? OR x.to_location_id = ?)', v.id(q.location_id, 'Location'));
    if (q.project_id) add('x.project_id = ?', v.id(q.project_id, 'Project'));
    if (q.type) add('x.movement_type = ?', q.type);
    if (user.role === 'site_engineer') {
        params.push(user.id);
        where.push(`(COALESCE(x.project_id, 0) IN (SELECT id FROM projects WHERE site_engineer_id = $${params.length}) OR EXISTS (SELECT 1 FROM inventory_locations l WHERE l.id IN (x.from_location_id, x.to_location_id) AND l.project_id IN (SELECT id FROM projects WHERE site_engineer_id = $${params.length})))`);
    }
    const w = where.join(' AND ');
    const total = (await pool.query(`SELECT COUNT(*)::int AS n FROM stock_movements x WHERE ${w}`, params)).rows[0].n;
    const rows = (await pool.query(`SELECT x.id, x.movement_type, x.txn_ref, x.created_at, x.material_id, m.code, m.name AS material, m.unit, x.from_location_id, x.to_location_id, x.project_id, x.qty::float8 AS qty,
            x.unit_cost::float8 AS unit_cost, x.value::float8 AS value, x.cost_review, u.name AS actor
          FROM stock_movements x JOIN materials m ON m.id = x.material_id JOIN users u ON u.id = x.actor_id WHERE ${w} ORDER BY x.id DESC LIMIT ${limit} OFFSET ${offset}`, params)).rows;
    return { rows: rows.map((r) => access.stripCost(user, r, COST_FIELDS)), total, page, limit };
}

// ---------- adjustments (admin only) ----------
export async function createAdjustment(user, body, requestKey, ip) {
    access.requireAdminFor(user, 'adjust stock');
    v.requireBody(body);
    const key = v.requestKey(requestKey);
    const locationId = v.id(body.location_id, 'Location'); const materialId = v.id(body.material_id, 'Material');
    const reason = v.oneOf(body.reason, 'Reason', ISSUE_REASONS_ADJUST);
    const date = v.date(body.adjustment_date, 'Date') ?? v.today();
    if (date > v.today()) throw bad(400, 'The adjustment date cannot be in the future');
    const reference = v.text(body.reference, 'Reference', { max: 100 }); const notes = v.text(body.notes, 'Notes', { max: 1000 });
    const hasCount = body.counted_qty !== undefined && body.counted_qty !== null && body.counted_qty !== '';
    const dirIn = hasCount ? null : v.oneOf(body.direction, 'Direction', ['increase', 'decrease']);
    const counted = hasCount ? qtyOrZero(body.counted_qty, 'Counted quantity') : null;
    const amount = hasCount ? null : parseQty(body.qty, 'Adjustment quantity');
    const costIn = body.unit_cost === undefined || body.unit_cost === null || body.unit_cost === '' ? null : cost(body.unit_cost);
    const costUnknown = body.cost_unknown === true;
    return withTransaction(async (db) => {
        if (key) {
            const dupRow = (await db.query('SELECT id FROM inventory_adjustments WHERE adjusted_by = $1 AND client_request_id = $2', [user.id, key])).rows[0];
            if (dupRow) return { created: false, adjustment: await adjustmentRow(db, dupRow.id) };
        }
        await engine.getLocation(db, locationId, { active: true });
        await engine.getMaterialRow(db, materialId);
        const cur = (await db.query('SELECT on_hand::text, reserved::text, stock_value::text, cost_review FROM stock_levels WHERE material_id = $1 AND location_id = $2 FOR UPDATE', [materialId, locationId])).rows[0];
        const onHand = Number(cur?.on_hand ?? 0);
        let direction = dirIn; let qty = amount;
        if (hasCount) {
            const diff = Math.round((counted - onHand) * 1000) / 1000;
            if (diff === 0) throw bad(400, 'The counted quantity equals the system quantity; there is nothing to adjust');
            direction = diff > 0 ? 'increase' : 'decrease'; qty = Math.abs(diff);
        }
        const adjNo = await engine.number(db, 'inventory_adjustment', date);
        let value; let unitCost; let review;
        if (direction === 'decrease') {
            if (!cur) throw engine.insufficient();
            const taken = await engine.removeStock(db, { materialId, locationId, qty });
            value = taken.value; unitCost = taken.unit_cost; review = taken.cost_review;
        } else {
            let uc = costIn;
            if (uc === null && !costUnknown && cur && Number(cur.on_hand) > 0) uc = Number((await db.query('SELECT ROUND($1::numeric / $2::numeric, 4)::float8 AS c', [cur.stock_value, cur.on_hand])).rows[0].c);
            if (uc === null && !costUnknown) throw bad(400, 'A unit cost is required for an increase (or mark the cost as unknown so the stock is flagged for review)');
            review = costUnknown && costIn === null;
            unitCost = review ? null : uc; value = review ? '0.00' : await engine.lineValue(db, qty, uc);
            await engine.addStock(db, { materialId, locationId, qty, value, costReview: review });
        }
        const id = (await db.query(`INSERT INTO inventory_adjustments (adjustment_no, location_id, material_id, adjustment_date, direction, system_qty, counted_qty, qty, unit_cost, value, reason, reference, notes, adjusted_by, client_request_id)
                                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
            [adjNo, locationId, materialId, date, direction, onHand, counted, qty, unitCost, value, reason, reference, notes, user.id, key ?? null])).rows[0].id;
        await engine.insertMovement(db, { type: direction === 'increase' ? 'adjust_in' : 'adjust_out', ref: adjNo, materialId, from: direction === 'decrease' ? locationId : null, to: direction === 'increase' ? locationId : null, qty, unitCost, value, costReview: review, adjustmentId: id, actorId: user.id });
        await authModel.recordAudit(db, { event: 'inventory_stock_adjusted', actorId: user.id, detail: { adjustment_id: id, direction, qty, material_id: materialId, location_id: locationId, reason, value: Number(value) }, ip });
        return { created: true, adjustment: await adjustmentRow(db, id) };
    });
}

async function adjustmentRow(db, id) {
    return (await db.query(`SELECT a.id, a.adjustment_no, a.adjustment_date, a.direction, a.system_qty::float8 AS system_qty, a.counted_qty::float8 AS counted_qty, a.qty::float8 AS qty, a.unit_cost::float8 AS unit_cost, a.value::float8 AS value,
            a.reason, a.reference, a.notes, m.code, m.name AS material, a.location_id, u.name AS adjusted_by
          FROM inventory_adjustments a JOIN materials m ON m.id = a.material_id JOIN users u ON u.id = a.adjusted_by WHERE a.id = $1`, [id])).rows[0];
}

export async function listAdjustments(user, q) {
    access.requireAdminFor(user, 'view stock adjustments');
    const { page, limit, offset } = pageOf(q);
    const total = (await pool.query('SELECT COUNT(*)::int AS n FROM inventory_adjustments')).rows[0].n;
    const rows = (await pool.query(`SELECT a.id, a.adjustment_no, a.adjustment_date, a.direction, a.qty::float8 AS qty, a.value::float8 AS value, a.reason, a.reference, m.code, m.name AS material, l.name AS location, u.name AS adjusted_by
          FROM inventory_adjustments a JOIN materials m ON m.id = a.material_id JOIN inventory_locations l ON l.id = a.location_id JOIN users u ON u.id = a.adjusted_by ORDER BY a.id DESC LIMIT ${limit} OFFSET ${offset}`)).rows;
    return { rows: rows.map((r) => ({ ...r, reason_label: ADJUST_REASON_LABELS[r.reason] })), total, page, limit, reasons: ADJUST_REASON_LABELS };
}
