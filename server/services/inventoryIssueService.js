import pool from '../config/db.js';
import * as authModel from '../models/authModel.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import * as access from './inventoryAccess.js';
import * as engine from './inventoryEngine.js';
import { lines, page as pageOf, qty as parseQty, uniqueMaterials } from './inventoryValidation.js';
import { canApprove, canManage, canProcure, loadProject } from './projectAccess.js';
import * as v from './projectValidation.js';

// Material issues (consumption) and returns to store. An issue is the ONLY inventory operation that creates project consumption cost.
// Policy: an admin's issue posts immediately (self-approved, recorded as such). Every other role creates a request that RESERVES the stock
// (so it cannot be promised twice) and an admin approves or rejects it. Posting captures the weighted-average cost of that moment.
// Nothing here touches project_finance: consuming stock is not a payment.
const bad = (status, message, code) => new HttpError(status, message, code);
const COST = ['unit_cost', 'value', 'total_value', 'returned_value', 'net_value'];
const hide = (user, row) => access.stripCost(user, row, COST);

export const canRequestIssue = (user) => canManage(user) || canProcure(user) || user.role === 'site_engineer';

async function itemsOf(db, issueId) {
    return (await db.query(`SELECT i.id, i.line_no, i.material_id, m.code, m.name AS material, m.unit, i.qty::float8 AS qty, i.returned_qty::float8 AS returned_qty, (i.qty - i.returned_qty)::float8 AS net_qty,
            i.unit_cost::float8 AS unit_cost, i.value::float8 AS value, i.returned_value::float8 AS returned_value, (i.value - i.returned_value)::float8 AS net_value, i.cost_review
         FROM inventory_issue_items i JOIN materials m ON m.id = i.material_id WHERE i.issue_id = $1 ORDER BY i.line_no`, [issueId])).rows;
}
const ISSUE_SELECT = `SELECT s.id, s.issue_no, s.issue_date, s.status, s.notes, s.location_id, CASE WHEN l.kind = 'site_store' THEN lp.name || ' — Site Store' ELSE l.name END AS location, s.project_id, p.name AS project_name,
        s.phase_id, ph.name AS phase_name, s.boq_scope_id, sc.title AS scope_title, s.requested_by, ru.name AS requested_by_name, s.decided_by, du.name AS decided_by_name, s.decided_at, s.decision_notes, s.self_approved,
        s.total_value::float8 AS total_value, s.posted_at, s.created_at
   FROM inventory_issues s JOIN inventory_locations l ON l.id = s.location_id LEFT JOIN projects lp ON lp.id = l.project_id JOIN projects p ON p.id = s.project_id LEFT JOIN project_phases ph ON ph.id = s.phase_id
        LEFT JOIN boq_scopes sc ON sc.id = s.boq_scope_id JOIN users ru ON ru.id = s.requested_by LEFT JOIN users du ON du.id = s.decided_by`;

async function assertScope(db, user, projectId) {
    if (!access.isEngineer(user)) return;
    const row = (await db.query('SELECT 1 FROM projects WHERE id = $1 AND site_engineer_id = $2 AND deleted_at IS NULL', [projectId, user.id])).rows[0];
    if (!row) throw bad(404, 'Project not found');
}

export async function getIssue(user, id) {
  const issue = (await pool.query(`${ISSUE_SELECT} WHERE s.id = $1`, [id])).rows[0];
  if (!issue) throw bad(404, 'Issue not found');
  await assertScope(pool, user, issue.project_id);
  const items = await itemsOf(pool, id);
  const returns = (await pool.query(`SELECT r.id, r.return_no, r.return_date, r.reason, r.notes, r.total_value::float8 AS total_value, u.name AS returned_by, l.name AS location, r.location_id,
        (SELECT COALESCE(json_agg(json_build_object('material', m.name, 'code', m.code, 'qty', ri.qty::float8, 'unit_cost', ri.unit_cost::float8, 'value', ri.value::float8) ORDER BY ri.id), '[]'::json)
           FROM inventory_return_items ri JOIN materials m ON m.id = ri.material_id WHERE ri.return_id = r.id) AS items
     FROM inventory_returns r JOIN users u ON u.id = r.returned_by JOIN inventory_locations l ON l.id = r.location_id WHERE r.issue_id = $1 ORDER BY r.id`, [id])).rows;
  const events = (await pool.query(`SELECT e.from_status, e.to_status, e.notes, e.created_at, u.name AS actor FROM inventory_request_events e JOIN users u ON u.id = e.actor_id WHERE e.request_type = 'issue' AND e.request_id = $1 ORDER BY e.id`, [id])).rows;
  const show = access.canSeeCost(user);
  const net = items.reduce((n, i) => n + Math.round(i.net_value * 100), 0) / 100;
  return { issue: hide(user, { ...issue, net_value: net }), items: show ? items : items.map((i) => hide(user, i)), returns: show ? returns : returns.map((r) => ({ ...r, total_value: undefined, items: r.items.map((x) => ({ ...x, unit_cost: undefined, value: undefined })) })), events };
}

async function validateTargets(db, projectId, phaseId, scopeId) {
    if (phaseId && !(await db.query('SELECT 1 FROM project_phases WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL', [phaseId, projectId])).rows[0]) throw bad(400, 'The phase does not belong to this project');
    if (scopeId && !(await db.query('SELECT 1 FROM boq_scopes sc JOIN estimates e ON e.id = sc.estimate_id WHERE sc.id = $1 AND e.project_id = $2', [scopeId, projectId])).rows[0]) throw bad(400, 'The BOQ scope does not belong to this project');
}

/** Deducts every line at the current weighted-average cost and writes the movements. `reserved` = the lines are held by a pending request. */
async function postLines(db, issue, items, actorId, { reserved }) {
    let total = 0;
    for (const it of items) {
        const t = await engine.removeStock(db, { materialId: it.material_id, locationId: issue.location_id, qty: it.qty, fromReserved: reserved });
        await db.query('UPDATE inventory_issue_items SET unit_cost = $2, value = $3, cost_review = $4 WHERE id = $1', [it.id, t.unit_cost, t.value, t.cost_review]);
        await engine.insertMovement(db, { type: 'issue', ref: issue.issue_no, materialId: it.material_id, from: issue.location_id, projectId: issue.project_id, phaseId: issue.phase_id, scopeId: issue.boq_scope_id, qty: it.qty, unitCost: t.unit_cost, value: t.value, costReview: t.cost_review, issueId: issue.id, actorId });
        total += Math.round(Number(t.value) * 100);
    }
    return total / 100;
}

export async function createIssue(user, body, requestKey, ip) {
    if (!canRequestIssue(user)) throw bad(403, 'You do not have permission to issue material');
    v.requireBody(body);
    const key = v.requestKey(requestKey);
    const locationId = v.id(body.location_id, 'Source location'); const projectId = v.id(body.project_id, 'Project');
    const phaseId = body.phase_id ? v.id(body.phase_id, 'Phase') : null; const scopeId = body.boq_scope_id ? v.id(body.boq_scope_id, 'BOQ scope') : null;
    const date = v.date(body.issue_date, 'Issue date') ?? v.today();
    if (date > v.today()) throw bad(400, 'The issue date cannot be in the future');
    const notes = v.text(body.notes, 'Notes', { max: 1000 });
    const items = lines(body.items, 'Material lines').map((it, i) => ({ material_id: v.id(it.material_id, `Line ${i + 1} material`), qty: parseQty(it.qty, `Line ${i + 1} quantity`) }));
    uniqueMaterials(items);
    return withTransaction(async (db) => {
        if (key) {
            const d = (await db.query('SELECT id FROM inventory_issues WHERE requested_by = $1 AND client_request_id = $2', [user.id, key])).rows[0];
            if (d) return { created: false, ...(await getIssue(user, d.id)) };
        }
        await loadProject(db, user, projectId, 'read');
        await assertScope(db, user, projectId);
        const loc = await engine.getLocation(db, locationId, { active: true, label: 'Source location' });
        if (loc.kind === 'site_store' && loc.project_id !== projectId) throw bad(400, 'Material in a project site store can only be issued to that project');
        if (access.isEngineer(user) && loc.kind !== 'site_store') throw bad(403, 'Site engineers issue material from their project site store');
        await validateTargets(db, projectId, phaseId, scopeId);
        for (const it of items) await engine.getMaterialRow(db, it.material_id);
        const immediate = canApprove(user);
        const issueNo = await engine.number(db, 'inventory_issue', date);
        const issue = (await db.query(`INSERT INTO inventory_issues (issue_no, location_id, project_id, phase_id, boq_scope_id, issue_date, status, notes, requested_by, client_request_id)
                                       VALUES ($1, $2, $3, $4, $5, $6, 'pending_approval', $7, $8, $9) RETURNING *`, [issueNo, locationId, projectId, phaseId, scopeId, date, notes, user.id, key ?? null])).rows[0];
        const rows = [];
        for (const [i, it] of items.entries()) rows.push((await db.query('INSERT INTO inventory_issue_items (issue_id, line_no, material_id, qty) VALUES ($1, $2, $3, $4) RETURNING id, material_id, qty::text AS qty', [issue.id, i + 1, it.material_id, it.qty])).rows[0]);
        await engine.recordEvent(db, 'issue', issue.id, null, 'pending_approval', user.id, 'Requested');
        for (const r of rows) await engine.reserve(db, { materialId: r.material_id, locationId, qty: r.qty });
        await authModel.recordAudit(db, { event: 'inventory_issue_requested', actorId: user.id, detail: { issue_id: issue.id, project_id: projectId, status: 'pending_approval', lines: rows.length }, ip });
        if (immediate) await approveIssue(db, user, issue.id, { notes: 'Posted by an administrator' }, ip);
        return { created: true, ...(await getIssueDb(db, user, issue.id)) };
    });
}
const getIssueDb = async (db, user, id) => {
    // read inside the same transaction so the caller sees its own uncommitted rows
    const issue = (await db.query(`${ISSUE_SELECT} WHERE s.id = $1`, [id])).rows[0];
    const items = await itemsOf(db, id);
    return { issue: hide(user, issue), items: access.canSeeCost(user) ? items : items.map((i) => hide(user, i)), returns: [], events: [] };
};

/** Posts a pending issue. Runs inside the caller's transaction; the row lock makes a second approval a clean 409. */
async function approveIssue(db, user, id, body, ip) {
    const issue = (await db.query('SELECT * FROM inventory_issues WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!issue) throw bad(404, 'Issue not found');
    if (issue.status !== 'pending_approval') throw bad(409, `This request is already ${issue.status.replace('_', ' ')}`, 'ALREADY_DECIDED');
    const items = (await db.query('SELECT id, material_id, qty::text AS qty FROM inventory_issue_items WHERE issue_id = $1 ORDER BY line_no', [id])).rows;
    const total = await postLines(db, issue, items, user.id, { reserved: true });
    const notes = v.text(body?.notes, 'Notes', { max: 500 });
    await db.query(`UPDATE inventory_issues SET status = 'posted', decided_by = $2, decided_at = clock_timestamp(), decision_notes = $3, self_approved = $4, total_value = $5, posted_at = clock_timestamp() WHERE id = $1`,
        [id, user.id, notes, user.id === issue.requested_by, total]);
    await engine.recordEvent(db, 'issue', id, 'pending_approval', 'posted', user.id, notes);
    await authModel.recordAudit(db, { event: 'inventory_issue_posted', actorId: user.id, detail: { issue_id: id, project_id: issue.project_id, status: 'posted', lines: items.length, total_value: total, self_approved: user.id === issue.requested_by }, ip });
}

export async function decideIssue(user, id, action, body, ip) {
    v.requireBody(body ?? {});
    return withTransaction(async (db) => {
        const issue = (await db.query('SELECT * FROM inventory_issues WHERE id = $1 FOR UPDATE', [id])).rows[0];
        if (!issue) throw bad(404, 'Issue not found');
        await assertScope(db, user, issue.project_id);
        if (action === 'approve') { access.requireAdminFor(user, 'approve a material issue'); await approveIssue(db, user, id, body, ip); }
        else {
            if (issue.status !== 'pending_approval') throw bad(409, `This request is already ${issue.status.replace('_', ' ')}`, 'ALREADY_DECIDED');
            if (action === 'reject') access.requireAdminFor(user, 'reject a material issue');
            else if (!(canApprove(user) || issue.requested_by === user.id)) throw bad(403, 'Only the requester or an admin can withdraw this request');
            const reason = v.text(body?.notes, action === 'reject' ? 'Rejection reason' : 'Notes', { max: 500, required: action === 'reject' });
            for (const it of (await db.query('SELECT material_id, qty::text AS qty FROM inventory_issue_items WHERE issue_id = $1', [id])).rows) await engine.release(db, { materialId: it.material_id, locationId: issue.location_id, qty: it.qty });
            const to = action === 'reject' ? 'rejected' : 'withdrawn';
            await db.query('UPDATE inventory_issues SET status = $2, decided_by = $3, decided_at = clock_timestamp(), decision_notes = $4 WHERE id = $1', [id, to, user.id, reason]);
            await engine.recordEvent(db, 'issue', id, 'pending_approval', to, user.id, reason);
            await authModel.recordAudit(db, { event: action === 'reject' ? 'inventory_issue_rejected' : 'inventory_issue_withdrawn', actorId: user.id, detail: { issue_id: id, project_id: issue.project_id, status: to }, ip });
        }
        return getIssueDb(db, user, id);
    });
}

export async function createReturn(user, issueId, body, requestKey, ip) {
    v.requireBody(body);
    const key = v.requestKey(requestKey);
    const date = v.date(body.return_date, 'Return date') ?? v.today();
    if (date > v.today()) throw bad(400, 'The return date cannot be in the future');
    const reason = v.text(body.reason, 'Reason', { max: 300, required: true }); const notes = v.text(body.notes, 'Notes', { max: 1000 });
    const items = lines(body.items, 'Return lines').map((it, i) => ({ issue_item_id: v.id(it.issue_item_id, `Line ${i + 1} issue line`), qty: parseQty(it.qty, `Line ${i + 1} quantity`) }));
    return withTransaction(async (db) => {
        if (key) {
            const d = (await db.query('SELECT id FROM inventory_returns WHERE returned_by = $1 AND client_request_id = $2', [user.id, key])).rows[0];
            if (d) return { created: false, ...(await getIssueDb(db, user, issueId)) };
        }
        const issue = (await db.query('SELECT * FROM inventory_issues WHERE id = $1 FOR UPDATE', [issueId])).rows[0];
        if (!issue) throw bad(404, 'Issue not found');
        await assertScope(db, user, issue.project_id);
        if (!(canManage(user) || canProcure(user) || access.isEngineer(user))) throw bad(403, 'You do not have permission to return material');
        if (!['posted', 'returned'].includes(issue.status)) throw bad(409, 'Only a posted issue can have material returned', 'NOT_POSTED');
        const dest = await engine.getLocation(db, body.location_id ? v.id(body.location_id, 'Destination store') : issue.location_id, { active: true, label: 'Destination store' });
        if (access.isEngineer(user) && !(dest.kind === 'site_store' && dest.project_id === issue.project_id)) throw bad(403, 'Site engineers return material to their project site store');
        const rows = (await db.query('SELECT * FROM inventory_issue_items WHERE issue_id = $1 FOR UPDATE', [issueId])).rows;
        const byId = new Map(rows.map((r) => [r.id, r]));
        if (new Set(items.map((i) => i.issue_item_id)).size !== items.length) throw bad(400, 'Each issue line can appear only once per return');
        const retNo = await engine.number(db, 'inventory_return', date);
        const ret = (await db.query('INSERT INTO inventory_returns (return_no, issue_id, location_id, return_date, reason, notes, returned_by, client_request_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id', [retNo, issueId, dest.id, date, reason, notes, user.id, key ?? null])).rows[0];
        let total = 0;
        for (const it of items) {
            const src = byId.get(it.issue_item_id);
            if (!src) throw bad(400, 'A return line does not belong to this issue');
            const remaining = Math.round((Number(src.qty) - Number(src.returned_qty)) * 1000) / 1000;
            if (it.qty > remaining) throw bad(409, `Only ${remaining} can still be returned for this line (the issue was ${Number(src.qty)})`, 'EXCESS_RETURN');
            // Historical cost: the issue's own value, apportioned; the last piece takes the exact remainder so nothing is lost to rounding.
            const value = it.qty === remaining ? (await db.query('SELECT ($1::numeric - $2::numeric)::text AS v', [src.value, src.returned_value])).rows[0].v
                : (await db.query('SELECT ROUND($1::numeric * $2::numeric / $3::numeric, 2)::text AS v', [src.value, it.qty, src.qty])).rows[0].v;
            await engine.addStock(db, { materialId: src.material_id, locationId: dest.id, qty: it.qty, value, costReview: src.cost_review });
            await db.query('INSERT INTO inventory_return_items (return_id, issue_item_id, material_id, qty, unit_cost, value) VALUES ($1, $2, $3, $4, $5, $6)', [ret.id, src.id, src.material_id, it.qty, src.unit_cost, value]);
            await db.query('UPDATE inventory_issue_items SET returned_qty = returned_qty + $2, returned_value = returned_value + $3 WHERE id = $1', [src.id, it.qty, value]);
            await engine.insertMovement(db, { type: 'issue_return', ref: retNo, materialId: src.material_id, to: dest.id, projectId: issue.project_id, phaseId: issue.phase_id, scopeId: issue.boq_scope_id, qty: it.qty, unitCost: src.unit_cost, value, costReview: src.cost_review, issueId, returnId: ret.id, actorId: user.id });
            total += Math.round(Number(value) * 100);
        }
        await db.query('UPDATE inventory_returns SET total_value = $2 WHERE id = $1', [ret.id, total / 100]);
        const open = (await db.query('SELECT COUNT(*)::int AS n FROM inventory_issue_items WHERE issue_id = $1 AND returned_qty < qty', [issueId])).rows[0].n;
        const status = open === 0 ? 'returned' : 'posted';
        if (status !== issue.status) { await db.query('UPDATE inventory_issues SET status = $2 WHERE id = $1', [issueId, status]); await engine.recordEvent(db, 'issue', issueId, issue.status, status, user.id, `Return ${retNo}`); }
        await authModel.recordAudit(db, { event: 'inventory_material_returned', actorId: user.id, detail: { return_id: ret.id, issue_id: issueId, project_id: issue.project_id, lines: items.length, total_value: total / 100 }, ip });
        return { created: true, return_id: ret.id, return_no: retNo, ...(await getIssueDb(db, user, issueId)) };
    });
}

export function issueFilters(user, q) {
    const params = []; const where = [access.projectScope(user, 's.project_id', params)];
    const add = (sql, val) => { params.push(val); where.push(sql.replace(/\?/g, `$${params.length}`)); };
    if (q.from) add('s.issue_date >= ?', v.date(q.from, 'From date'));
    if (q.to) add('s.issue_date <= ?', v.date(q.to, 'To date'));
    if (q.project_id) add('s.project_id = ?', v.id(q.project_id, 'Project'));
    if (q.material_id) add('i.material_id = ?', v.id(q.material_id, 'Material'));
    if (q.location_id) add('s.location_id = ?', v.id(q.location_id, 'Source location'));
    if (q.user_id) add('s.requested_by = ?', v.id(q.user_id, 'User'));
    if (q.status) add('s.status = ?', v.oneOf(q.status, 'Status', ['pending_approval', 'posted', 'rejected', 'withdrawn', 'returned']));
    if (q.approval_type === 'self_approved') where.push('s.self_approved = TRUE');
    else if (q.approval_type === 'approved') where.push("s.status IN ('posted', 'returned') AND s.self_approved = FALSE");
    else if (q.approval_type === 'pending') where.push("s.status = 'pending_approval'");
    return { where: where.join(' AND '), params };
}

export async function listIssues(user, q, { all = false } = {}) {
    const { page, limit, offset } = pageOf(q);
    const f = issueFilters(user, q);
    const base = `FROM inventory_issue_items i JOIN inventory_issues s ON s.id = i.issue_id JOIN materials m ON m.id = i.material_id JOIN projects p ON p.id = s.project_id JOIN inventory_locations l ON l.id = s.location_id
                  LEFT JOIN projects lp ON lp.id = l.project_id JOIN users ru ON ru.id = s.requested_by LEFT JOIN users du ON du.id = s.decided_by WHERE ${f.where}`;
    const total = (await pool.query(`SELECT COUNT(*)::int AS n ${base}`, f.params)).rows[0].n;
    const rows = (await pool.query(`SELECT i.id AS item_id, s.id AS issue_id, s.issue_no, s.issue_date, s.status, m.code, m.name AS material, m.unit, i.qty::float8 AS qty, i.returned_qty::float8 AS returned_qty, s.project_id, p.name AS project_name,
            CASE WHEN l.kind = 'site_store' THEN lp.name || ' — Site Store' ELSE l.name END AS from_location, i.value::float8 AS value, i.returned_value::float8 AS returned_value, i.cost_review, ru.name AS issued_by, du.name AS approved_by, s.self_approved
          ${base} ORDER BY s.issue_date DESC, s.id DESC, i.line_no ${all ? '' : `LIMIT ${limit} OFFSET ${offset}`}`, f.params)).rows;
    const ids = `SELECT s.id FROM inventory_issue_items i JOIN inventory_issues s ON s.id = i.issue_id WHERE ${f.where}`;
    const sum = (await pool.query(`SELECT COUNT(*)::int AS issues, COUNT(*) FILTER (WHERE s.status = 'pending_approval')::int AS pending, COUNT(*) FILTER (WHERE s.status = 'rejected')::int AS rejected,
            COUNT(*) FILTER (WHERE s.self_approved AND s.status IN ('posted', 'returned'))::int AS self_approved, COALESCE(SUM(s.total_value) FILTER (WHERE s.status IN ('posted', 'returned')), 0)::float8 AS posted_value,
            COALESCE((SELECT SUM(r.total_value) FROM inventory_returns r WHERE r.issue_id IN (${ids})), 0)::float8 AS returned_value
          FROM inventory_issues s WHERE s.id IN (${ids})`, f.params)).rows[0];
    const out = rows.map((r) => hide(user, r));
    if (!access.canSeeCost(user)) { delete sum.posted_value; delete sum.returned_value; }
    return { rows: out, total, page, limit, summary: sum };
}
