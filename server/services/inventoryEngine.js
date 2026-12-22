import { HttpError } from '../utils/httpError.js';
import { nextNumber } from './documentNumbers.js';

// The only code that changes stock balances. Every change happens inside the caller's transaction, takes the row lock of
// the balance it changes, and is paired with an append-only stock_movements row by the caller. All arithmetic is PostgreSQL NUMERIC.

const short = (qty) => String(Number(qty));
export const insufficient = (what = 'stock') => new HttpError(409, `Not enough available ${what}`, 'INSUFFICIENT_STOCK');

/** quantity (3 dp) x unit cost (4 dp) rounded half-up to paise, computed by PostgreSQL. */
export async function lineValue(db, qty, unitCost) {
    return (await db.query('SELECT ROUND($1::numeric * $2::numeric, 2)::text AS v', [qty, unitCost])).rows[0].v;
}

export async function addStock(db, { materialId, locationId, qty, value, costReview = false }) {
    const { rows } = await db.query(
        `INSERT INTO stock_levels (material_id, location_id, on_hand, stock_value, cost_review, last_movement_at)
         VALUES ($1, $2, $3, $4, $5, clock_timestamp())
         ON CONFLICT (material_id, location_id) DO UPDATE SET on_hand = stock_levels.on_hand + EXCLUDED.on_hand,
             stock_value = stock_levels.stock_value + EXCLUDED.stock_value, cost_review = stock_levels.cost_review OR EXCLUDED.cost_review,
             last_movement_at = clock_timestamp(), updated_at = clock_timestamp()
         RETURNING on_hand::text, stock_value::text`, [materialId, locationId, qty, value, costReview]);
    return rows[0];
}

/**
 * Takes `qty` out of a balance at its current weighted-average cost. With fromReserved the quantity must have been reserved by
 * the request being posted; otherwise it must be available (on hand minus reserved). Returns the value taken and the unit cost.
 */
export async function removeStock(db, { materialId, locationId, qty, fromReserved = false }) {
    const { rows } = await db.query(
        `WITH cur AS (
             SELECT material_id, location_id, on_hand, reserved, cost_review,
                    CASE WHEN on_hand = $3::numeric THEN stock_value ELSE ROUND(stock_value * $3::numeric / on_hand, 2) END AS take
               FROM stock_levels WHERE material_id = $1 AND location_id = $2 FOR UPDATE)
         UPDATE stock_levels s SET on_hand = s.on_hand - $3::numeric, stock_value = s.stock_value - cur.take,
                reserved = s.reserved - CASE WHEN $4::boolean THEN $3::numeric ELSE 0 END, last_movement_at = clock_timestamp(), updated_at = clock_timestamp()
           FROM cur WHERE s.material_id = cur.material_id AND s.location_id = cur.location_id
            AND (CASE WHEN $4::boolean THEN cur.on_hand >= $3::numeric AND cur.reserved >= $3::numeric ELSE cur.on_hand - cur.reserved >= $3::numeric END)
         RETURNING cur.take::text AS value, ROUND(cur.take / $3::numeric, 4)::text AS unit_cost, cur.cost_review, s.on_hand::text AS on_hand`,
        [materialId, locationId, qty, fromReserved]);
    if (!rows[0]) throw insufficient();
    return rows[0];
}

export async function reserve(db, { materialId, locationId, qty }) {
    const { rowCount } = await db.query(
        `UPDATE stock_levels SET reserved = reserved + $3::numeric, updated_at = clock_timestamp()
          WHERE material_id = $1 AND location_id = $2 AND on_hand - reserved >= $3::numeric`, [materialId, locationId, qty]);
    if (!rowCount) throw insufficient();
}

export async function release(db, { materialId, locationId, qty }) {
    const { rowCount } = await db.query(
        `UPDATE stock_levels SET reserved = reserved - $3::numeric, updated_at = clock_timestamp()
          WHERE material_id = $1 AND location_id = $2 AND reserved >= $3::numeric`, [materialId, locationId, qty]);
    if (!rowCount) throw new HttpError(500, 'Reservation record is inconsistent; nothing was changed');
}

export async function insertMovement(db, m) {
    const { rows } = await db.query(
        `INSERT INTO stock_movements (movement_type, txn_ref, material_id, from_location_id, to_location_id, project_id, phase_id, boq_scope_id, qty, unit_cost, value,
                cost_review, receipt_id, issue_id, return_id, transfer_id, adjustment_id, actor_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING id`,
        [m.type, m.ref, m.materialId, m.from ?? null, m.to ?? null, m.projectId ?? null, m.phaseId ?? null, m.scopeId ?? null, m.qty, m.unitCost ?? null, m.value,
            m.costReview ?? false, m.receiptId ?? null, m.issueId ?? null, m.returnId ?? null, m.transferId ?? null, m.adjustmentId ?? null, m.actorId]);
    return rows[0].id;
}

export async function recordEvent(db, type, requestId, from, to, actorId, notes) {
    await db.query('INSERT INTO inventory_request_events (request_type, request_id, from_status, to_status, actor_id, notes) VALUES ($1, $2, $3, $4, $5, $6)', [type, requestId, from, to, actorId, notes ?? null]);
}

/**
 * The default site store of a project (created on first need). Concurrent callers are safe: the partial unique index lets exactly
 * one INSERT win and the others read the winner's row. Returns { id, created }.
 */
export async function ensureSiteStore(db, projectId, actorId) {
    const ins = await db.query(
        `INSERT INTO inventory_locations (kind, code, name, project_id, created_by)
         SELECT 'site_store', 'SITE-' || p.id, p.name || ' — Site Store', p.id, $2 FROM projects p WHERE p.id = $1 AND p.deleted_at IS NULL
         ON CONFLICT DO NOTHING RETURNING id`, [projectId, actorId]);
    if (ins.rows[0]) return { id: ins.rows[0].id, created: true };
    const row = (await db.query("SELECT id FROM inventory_locations WHERE kind = 'site_store' AND project_id = $1", [projectId])).rows[0];
    if (!row) throw new HttpError(404, 'Project not found');
    return { id: row.id, created: false };
}

export const number = (db, kind, onDate) => nextNumber(db, kind, onDate);
export { short };

/** A location row; with `active` it must be active (stock cannot be added to or moved into a deactivated location). */
export async function getLocation(db, id, { active = false, label = 'Location' } = {}) {
    const row = (await db.query('SELECT id, kind, code, name, project_id, status FROM inventory_locations WHERE id = $1', [id])).rows[0];
    if (!row) throw new HttpError(404, `${label} not found`);
    if (active && row.status !== 'active') throw new HttpError(409, `${label} is inactive`, 'LOCATION_INACTIVE');
    return row;
}
export async function getMaterialRow(db, id, { active = true } = {}) {
    const row = (await db.query('SELECT id, code, name, unit, product_id, status FROM materials WHERE id = $1', [id])).rows[0];
    if (!row) throw new HttpError(400, 'A selected material does not exist');
    if (active && row.status !== 'active') throw new HttpError(409, `Material ${row.code} is inactive`, 'MATERIAL_INACTIVE');
    return row;
}
