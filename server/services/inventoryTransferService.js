import pool from '../config/db.js';
import * as authModel from '../models/authModel.js';
import { TRANSFER_DIRECTIONS, TRANSFER_OVERDUE_DAYS } from '../config/inventoryConfig.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import * as access from './inventoryAccess.js';
import * as engine from './inventoryEngine.js';
import { lines, page as pageOf, qty as parseQty, uniqueMaterials } from './inventoryValidation.js';
import { canApprove, canManage, canProcure } from './projectAccess.js';
import * as v from './projectValidation.js';

// Stock transfers. Lifecycle: awaiting_approval -> approved -> in_transit -> received, with rejected / withdrawn (before dispatch) and
// declined (after dispatch) -> returned. A transfer moves quantity and cost basis between locations and never creates project cost or cash.
//   request   reserves the quantity at the source (it stays on hand there)
//   dispatch  takes it off the source on-hand stock and holds it in transit at its weighted-average cost
//   receive   adds it to the destination with the same cost basis
//   decline   keeps it in transit: it is NOT put back until a return is confirmed (returned_to_source)
const bad = (status, message, code) => new HttpError(status, message, code);
const COST = ['unit_cost', 'value', 'total_value'];

const SELECT = `SELECT t.id, t.transfer_no, t.direction, t.status, t.transfer_date, t.reference, t.notes, t.from_location_id, t.to_location_id,
        CASE WHEN fl.kind = 'site_store' THEN fp.name || ' — Site Store' ELSE fl.name END AS from_name, fl.kind AS from_kind, fl.project_id AS from_project_id,
        CASE WHEN tl.kind = 'site_store' THEN tp.name || ' — Site Store' ELSE tl.name END AS to_name, tl.kind AS to_kind, tl.project_id AS to_project_id,
        t.requested_by, ru.name AS requested_by_name, t.decided_by, du.name AS approved_by_name, t.decided_at, t.decision_notes, t.self_approved,
        t.dispatched_at, dpu.name AS dispatched_by_name, t.received_at, rcu.name AS received_by_name, t.declined_at, dcu.name AS declined_by_name, t.decline_reason, t.returned_at, rtu.name AS returned_by_name, t.created_at,
        CASE WHEN t.status IN ('in_transit', 'declined') THEN GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (clock_timestamp() - t.dispatched_at)) / 86400))::int END AS days_in_transit,
        (t.status IN ('in_transit', 'declined') AND t.dispatched_at < clock_timestamp() - make_interval(days => ${TRANSFER_OVERDUE_DAYS})) AS overdue,
        (SELECT COALESCE(SUM(value), 0)::float8 FROM inventory_transfer_items WHERE transfer_id = t.id) AS total_value,
        (SELECT string_agg(m.name || ' ' || trim(trailing '.' FROM trim(trailing '0' FROM i.qty::text)) || ' ' || m.unit, ', ' ORDER BY i.line_no) FROM inventory_transfer_items i JOIN materials m ON m.id = i.material_id WHERE i.transfer_id = t.id) AS materials_text,
        (SELECT COUNT(*)::int FROM inventory_transfer_items WHERE transfer_id = t.id) AS lines
   FROM inventory_transfers t JOIN inventory_locations fl ON fl.id = t.from_location_id LEFT JOIN projects fp ON fp.id = fl.project_id JOIN inventory_locations tl ON tl.id = t.to_location_id LEFT JOIN projects tp ON tp.id = tl.project_id
        JOIN users ru ON ru.id = t.requested_by LEFT JOIN users du ON du.id = t.decided_by LEFT JOIN users dpu ON dpu.id = t.dispatched_by LEFT JOIN users rcu ON rcu.id = t.received_by
        LEFT JOIN users dcu ON dcu.id = t.declined_by LEFT JOIN users rtu ON rtu.id = t.returned_by`;

const direction = (from, to) => `${from.kind === 'warehouse' ? 'warehouse' : 'site'}_to_${to.kind === 'warehouse' ? 'warehouse' : 'site'}`;

async function ownsSite(db, user, location) {
    if (location.kind !== 'site_store') return false;
    return !!(await db.query('SELECT 1 FROM projects WHERE id = $1 AND site_engineer_id = $2 AND deleted_at IS NULL', [location.project_id, user.id])).rows[0];
}
/** Which actions the user may take on a transfer right now (also used by the UI to show only valid buttons). */
export async function actionsFor(db, user, t) {
    const staff = canProcure(user) || canManage(user);
    const srcOwn = !staff && access.isEngineer(user) && await ownsSite(db, user, { kind: t.from_kind, project_id: t.from_project_id });
    const dstOwn = !staff && access.isEngineer(user) && await ownsSite(db, user, { kind: t.to_kind, project_id: t.to_project_id });
    const a = [];
    if (t.status === 'awaiting_approval') { if (canApprove(user)) a.push('approve', 'reject'); if (canApprove(user) || t.requested_by === user.id) a.push('withdraw'); }
    if (t.status === 'approved') { if (staff || srcOwn) a.push('dispatch'); if (canApprove(user) || t.requested_by === user.id) a.push('withdraw'); }
    if (t.status === 'in_transit' && (staff || dstOwn)) a.push('receive', 'decline');
    if (t.status === 'declined' && (staff || srcOwn)) a.push('return');
    return a;
}

async function itemsOf(db, id) {
    return (await db.query(`SELECT i.id, i.line_no, i.material_id, m.code, m.name AS material, m.unit, i.qty::float8 AS qty, i.unit_cost::float8 AS unit_cost, i.value::float8 AS value, i.cost_review
         FROM inventory_transfer_items i JOIN materials m ON m.id = i.material_id WHERE i.transfer_id = $1 ORDER BY i.line_no`, [id])).rows;
}
function scope(user, params) {
    if (!access.isEngineer(user)) return 'TRUE';
    params.push(user.id);
    return `(fl.project_id IN (SELECT id FROM projects WHERE site_engineer_id = $${params.length} AND deleted_at IS NULL) OR tl.project_id IN (SELECT id FROM projects WHERE site_engineer_id = $${params.length} AND deleted_at IS NULL))`;
}

export async function getTransfer(user, id, db = pool) {
    const params = [id];
    const row = (await db.query(`${SELECT} WHERE t.id = $1 AND ${scope(user, params)}`, params)).rows[0];
    if (!row) throw bad(404, 'Transfer not found');
    const items = await itemsOf(db, id);
    const events = (await db.query(`SELECT e.from_status, e.to_status, e.notes, e.created_at, u.name AS actor FROM inventory_request_events e JOIN users u ON u.id = e.actor_id WHERE e.request_type = 'transfer' AND e.request_id = $1 ORDER BY e.id`, [id])).rows;
    const actions = await actionsFor(db, user, row);
    const show = access.canSeeCost(user);
    return { transfer: access.stripCost(user, { ...row, actions }, COST), items: show ? items : items.map((i) => access.stripCost(user, i, COST)), events };
}

export async function createTransfer(user, body, requestKey, ip) {
    if (!(canManage(user) || canProcure(user) || access.isEngineer(user))) throw bad(403, 'You do not have permission to request a transfer');
    v.requireBody(body);
    const key = v.requestKey(requestKey);
    const date = v.date(body.transfer_date, 'Transfer date') ?? v.today();
    if (date > v.today()) throw bad(400, 'The transfer date cannot be in the future');
    const reference = v.text(body.reference, 'Reference', { max: 100 }); const notes = v.text(body.notes, 'Notes', { max: 1000 });
    const items = lines(body.items, 'Material lines').map((it, i) => ({ material_id: v.id(it.material_id, `Line ${i + 1} material`), qty: parseQty(it.qty, `Line ${i + 1} quantity`) }));
    uniqueMaterials(items);
    return withTransaction(async (db) => {
        if (key) {
            const d = (await db.query('SELECT id FROM inventory_transfers WHERE requested_by = $1 AND client_request_id = $2', [user.id, key])).rows[0];
            if (d) return { created: false, ...(await getTransfer(user, d.id, db)) };
        }
        let fromId = body.from_location_id ? v.id(body.from_location_id, 'Source') : null;
        if (!fromId && body.from_project_id) {
            fromId = (await db.query("SELECT id FROM inventory_locations WHERE kind = 'site_store' AND project_id = $1", [v.id(body.from_project_id, 'Source project')])).rows[0]?.id;
            if (!fromId) throw bad(409, 'This project has no site store yet, so it holds no stock to transfer', 'NO_STORE');
        }
        if (!fromId) throw bad(400, 'Choose the source location');
        let toId = body.to_location_id ? v.id(body.to_location_id, 'Destination') : null; let createdStore = null;
        if (!toId && body.to_project_id) { const s = await engine.ensureSiteStore(db, v.id(body.to_project_id, 'Destination project'), user.id); toId = s.id; if (s.created) createdStore = s; }
        if (!toId) throw bad(400, 'Choose the destination location');
        if (fromId === toId) throw bad(400, 'The source and destination must be different locations');
        const from = await engine.getLocation(db, fromId, { active: true, label: 'Source' }); const to = await engine.getLocation(db, toId, { active: true, label: 'Destination' });
        if (access.isEngineer(user)) {
            const srcOwn = await ownsSite(db, user, from); const dstOwn = await ownsSite(db, user, to);
            if (!(srcOwn || (from.kind === 'warehouse' && dstOwn))) throw bad(403, 'You can request a transfer from your own project site store, or into it from a warehouse');
        }
        for (const it of items) await engine.getMaterialRow(db, it.material_id);
        const auto = canApprove(user);
        const no = await engine.number(db, 'inventory_transfer', date);
        const status = auto ? 'approved' : 'awaiting_approval';
        const t = (await db.query(`INSERT INTO inventory_transfers (transfer_no, from_location_id, to_location_id, direction, status, transfer_date, reference, notes, requested_by, decided_by, decided_at, self_approved, client_request_id)
                                   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
            [no, fromId, toId, direction(from, to), status, date, reference, notes, user.id, auto ? user.id : null, auto ? new Date() : null, auto, key ?? null])).rows[0];
        for (const [i, it] of items.entries()) {
            await db.query('INSERT INTO inventory_transfer_items (transfer_id, line_no, material_id, qty) VALUES ($1, $2, $3, $4)', [t.id, i + 1, it.material_id, it.qty]);
            await engine.reserve(db, { materialId: it.material_id, locationId: fromId, qty: it.qty });
        }
        await engine.recordEvent(db, 'transfer', t.id, null, 'awaiting_approval', user.id, 'Requested');
        if (auto) await engine.recordEvent(db, 'transfer', t.id, 'awaiting_approval', 'approved', user.id, 'Approved by an administrator');
        if (createdStore) await authModel.recordAudit(db, { event: 'inventory_site_store_created', actorId: user.id, detail: { location_id: createdStore.id, project_id: to.project_id, kind: 'site_store' }, ip });
        await authModel.recordAudit(db, { event: 'inventory_transfer_requested', actorId: user.id, detail: { transfer_id: t.id, status, direction: direction(from, to), lines: items.length, self_approved: auto }, ip });
        return { created: true, ...(await getTransfer(user, t.id, db)) };
    });
}

async function lockTransfer(db, id) {
    const t = (await db.query('SELECT * FROM inventory_transfers WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!t) throw bad(404, 'Transfer not found');
    return t;
}
const wrongState = (t, expected) => bad(409, `This transfer is ${t.status.replace('_', ' ')}; it must be ${expected} for this action`, 'WRONG_STATE');

export async function act(user, id, action, body, ip) {
    v.requireBody(body ?? {});
    return withTransaction(async (db) => {
        const t = await lockTransfer(db, id);
        const full = (await db.query(`${SELECT} WHERE t.id = $1`, [id])).rows[0];
        const scoped = [id]; if (!(await db.query(`SELECT 1 FROM inventory_transfers t JOIN inventory_locations fl ON fl.id = t.from_location_id JOIN inventory_locations tl ON tl.id = t.to_location_id WHERE t.id = $1 AND ${scope(user, scoped)}`, scoped)).rows[0]) throw bad(404, 'Transfer not found');
        const allowed = await actionsFor(db, user, full);
        const notes = v.text(body?.notes, 'Notes', { max: 500 });
        const items = (await db.query('SELECT id, material_id, qty::text AS qty, value::text AS value, unit_cost::text AS unit_cost, cost_review FROM inventory_transfer_items WHERE transfer_id = $1 ORDER BY line_no', [id])).rows;
        const move = async (to, event, text, extra = '', params = []) => {
            await db.query(`UPDATE inventory_transfers SET status = $2${extra} WHERE id = $1`, [id, to, ...params]);
            await engine.recordEvent(db, 'transfer', id, t.status, to, user.id, text ?? notes);
            await authModel.recordAudit(db, { event, actorId: user.id, detail: { transfer_id: id, status: to, lines: items.length }, ip });
        };
        const need = (what, ...states) => {
            if (!states.includes(t.status)) throw wrongState(t, what);
            if (!allowed.includes(action)) throw bad(403, 'You do not have permission to do this to this transfer');
        };
        if (action === 'approve') {
            if (t.status !== 'awaiting_approval') throw bad(409, `This request is already ${t.status.replace('_', ' ')}`, 'ALREADY_DECIDED');
            need('awaiting approval', 'awaiting_approval');
            for (const it of items) { // revalidate the held stock
                const lv = (await db.query('SELECT on_hand, reserved FROM stock_levels WHERE material_id = $1 AND location_id = $2 FOR UPDATE', [it.material_id, t.from_location_id])).rows[0];
                if (!lv || Number(lv.on_hand) < Number(it.qty) || Number(lv.reserved) < Number(it.qty)) throw engine.insufficient();
            }
            await move('approved', 'inventory_transfer_approved', notes, ', decided_by = $3, decided_at = clock_timestamp(), decision_notes = $4, self_approved = $5', [user.id, notes, user.id === t.requested_by]);
        } else if (action === 'reject' || action === 'withdraw') {
            if (t.status === 'awaiting_approval' || t.status === 'approved') need('before dispatch', 'awaiting_approval', 'approved');
            else if (['rejected', 'withdrawn'].includes(t.status)) throw bad(409, `This request is already ${t.status}`, 'ALREADY_DECIDED');
            else throw wrongState(t, 'before dispatch');
            if (action === 'reject' && t.status !== 'awaiting_approval') throw wrongState(t, 'awaiting approval');
            const why = v.text(body?.notes, action === 'reject' ? 'Rejection reason' : 'Notes', { max: 500, required: action === 'reject' });
            for (const it of items) await engine.release(db, { materialId: it.material_id, locationId: t.from_location_id, qty: it.qty });
            await move(action === 'reject' ? 'rejected' : 'withdrawn', action === 'reject' ? 'inventory_transfer_rejected' : 'inventory_transfer_withdrawn', why, ', decided_by = $3, decided_at = clock_timestamp(), decision_notes = $4', [user.id, why]);
        } else if (action === 'dispatch') {
            need('approved', 'approved');
            await engine.getLocation(db, t.from_location_id, { active: true, label: 'Source' });
            for (const it of items) {
                const r = await engine.removeStock(db, { materialId: it.material_id, locationId: t.from_location_id, qty: it.qty, fromReserved: true });
                await db.query('UPDATE inventory_transfer_items SET unit_cost = $2, value = $3, cost_review = $4 WHERE id = $1', [it.id, r.unit_cost, r.value, r.cost_review]);
                await engine.insertMovement(db, { type: 'transfer_out', ref: t.transfer_no, materialId: it.material_id, from: t.from_location_id, qty: it.qty, unitCost: r.unit_cost, value: r.value, costReview: r.cost_review, transferId: id, actorId: user.id });
            }
            await move('in_transit', 'inventory_transfer_dispatched', notes, ', dispatched_by = $3, dispatched_at = clock_timestamp()', [user.id]);
        } else if (action === 'receive') {
            need('in transit', 'in_transit');
            await engine.getLocation(db, t.to_location_id, { active: true, label: 'Destination' });
            for (const it of items) {
                await engine.addStock(db, { materialId: it.material_id, locationId: t.to_location_id, qty: it.qty, value: it.value, costReview: it.cost_review });
                await engine.insertMovement(db, { type: 'transfer_in', ref: t.transfer_no, materialId: it.material_id, to: t.to_location_id, qty: it.qty, unitCost: it.unit_cost, value: it.value, costReview: it.cost_review, transferId: id, actorId: user.id });
            }
            await move('received', 'inventory_transfer_received', notes, ', received_by = $3, received_at = clock_timestamp()', [user.id]);
        } else if (action === 'decline') {
            need('in transit', 'in_transit');
            const why = v.text(body?.notes, 'Decline reason', { max: 500, required: true });
            await move('declined', 'inventory_transfer_declined', why, ', declined_by = $3, declined_at = clock_timestamp(), decline_reason = $4', [user.id, why]);
        } else if (action === 'return') {
            need('declined', 'declined');
            await engine.getLocation(db, t.from_location_id, { active: true, label: 'Source' });
            for (const it of items) {
                await engine.addStock(db, { materialId: it.material_id, locationId: t.from_location_id, qty: it.qty, value: it.value, costReview: it.cost_review });
                await engine.insertMovement(db, { type: 'transfer_return', ref: t.transfer_no, materialId: it.material_id, to: t.from_location_id, qty: it.qty, unitCost: it.unit_cost, value: it.value, costReview: it.cost_review, transferId: id, actorId: user.id });
            }
            await move('returned', 'inventory_transfer_returned', notes, ', returned_by = $3, returned_at = clock_timestamp()', [user.id]);
        } else throw bad(400, 'Unknown action');
        return getTransfer(user, id, db);
    });
}

export function transferFilters(user, q) {
    const params = []; const where = [scope(user, params)];
    const add = (sql, val) => { params.push(val); where.push(sql.replace(/\?/g, `$${params.length}`)); };
    if (q.direction) add('t.direction = ?', v.oneOf(q.direction, 'Direction', Object.keys(TRANSFER_DIRECTIONS)));
    if (q.status) add('t.status = ?', v.oneOf(q.status, 'Status', ['awaiting_approval', 'approved', 'in_transit', 'received', 'rejected', 'withdrawn', 'declined', 'returned']));
    if (q.material_id) add('EXISTS (SELECT 1 FROM inventory_transfer_items i WHERE i.transfer_id = t.id AND i.material_id = ?)', v.id(q.material_id, 'Material'));
    if (q.from_location_id) add('t.from_location_id = ?', v.id(q.from_location_id, 'Source'));
    if (q.to_location_id) add('t.to_location_id = ?', v.id(q.to_location_id, 'Destination'));
    if (q.sent_by) add('t.dispatched_by = ?', v.id(q.sent_by, 'User'));
    if (q.from) add('t.transfer_date >= ?', v.date(q.from, 'From date'));
    if (q.to) add('t.transfer_date <= ?', v.date(q.to, 'To date'));
    if (q.search) add('(t.transfer_no ILIKE ? OR t.reference ILIKE ?)', `%${q.search.replace(/[%_]/g, '')}%`);
    if (q.overdue === 'true') where.push(`(t.status IN ('in_transit', 'declined') AND t.dispatched_at < clock_timestamp() - make_interval(days => ${TRANSFER_OVERDUE_DAYS}))`);
    return { where: where.join(' AND '), params };
}

export async function listTransfers(user, q, { all = false } = {}) {
    const { page, limit, offset } = pageOf(q);
    const f = transferFilters(user, q);
    const total = (await pool.query(`SELECT COUNT(*)::int AS n FROM inventory_transfers t JOIN inventory_locations fl ON fl.id = t.from_location_id JOIN inventory_locations tl ON tl.id = t.to_location_id WHERE ${f.where}`, f.params)).rows[0].n;
    const rows = (await pool.query(`${SELECT} WHERE ${f.where} ORDER BY t.id DESC ${all ? '' : `LIMIT ${limit} OFFSET ${offset}`}`, f.params)).rows;
    const out = [];
    for (const r of rows) out.push(access.stripCost(user, { ...r, actions: await actionsFor(pool, user, r) }, COST));
    const sum = (await pool.query(`SELECT COUNT(*) FILTER (WHERE t.status = 'awaiting_approval')::int AS awaiting, COUNT(*) FILTER (WHERE t.status = 'in_transit')::int AS in_transit,
            COUNT(*) FILTER (WHERE t.status IN ('in_transit', 'declined') AND t.dispatched_at < clock_timestamp() - make_interval(days => ${TRANSFER_OVERDUE_DAYS}))::int AS overdue, COUNT(*) FILTER (WHERE t.status = 'declined')::int AS declined
          FROM inventory_transfers t JOIN inventory_locations fl ON fl.id = t.from_location_id JOIN inventory_locations tl ON tl.id = t.to_location_id WHERE ${scope(user, [])}`, user.role === 'site_engineer' ? [user.id] : [])).rows[0];
    return { rows: out, total, page, limit, summary: sum, overdue_days: TRANSFER_OVERDUE_DAYS, directions: TRANSFER_DIRECTIONS };
}
