import pool from '../config/db.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import { fromPaise, percentOfPaise, lineAmountPaise } from '../utils/money.js';
import { canEditEstimates, canReadEstimates, canSeeCost, require as need } from './estimateAccess.js';
import { UNITS, WORK_TYPES, buildTree, figures, priceItem, pricingOf } from './boqCalc.js';
import * as audit from './auditService.js';
import * as v from './projectValidation.js';

// BOQ editor: Group -> Scope of Work -> Items. All amounts are computed here; the browser only displays them.
// An estimate is editable only in draft / revision_requested. After conversion the baseline is FROZEN: items can then change only
// through approved revisions (boq_revisions), which keep the approved values in baseline_* and the history in the revision rows.

const bad = (status, message, code) => new HttpError(status, message, code);
const EDITABLE = ['draft', 'revision_requested'];
const ITEM_LABELS = { item_code: 'Item code', description: 'Description', specification: 'Specification', unit: 'Unit', quantity: 'Quantity', selling_rate: 'Selling rate', cost_rate: 'Cost rate', tax_rate: 'Tax rate' };

export async function lockEstimate(db, id, { editable = true } = {}) {
    const est = (await db.query('SELECT * FROM estimates WHERE id = $1 AND archived_at IS NULL FOR UPDATE', [id])).rows[0];
    if (!est) throw bad(404, 'Estimate not found');
    if (editable) {
        if (est.frozen_at) throw bad(409, 'The approved BOQ baseline is frozen. Propose a revision instead.', 'BOQ_FROZEN');
        if (!EDITABLE.includes(est.status)) throw bad(409, `A ${est.status.replace(/_/g, ' ')} estimate cannot be edited`, 'NOT_EDITABLE');
    }
    return est;
}

export async function loadRaw(db, estimateId) {
    const [groups, scopes, items] = await Promise.all([
        db.query('SELECT id, name, position FROM boq_groups WHERE estimate_id = $1 ORDER BY position, id', [estimateId]),
        db.query('SELECT id, group_id, title, description, specifications, inclusions, exclusions, assumptions, notes, phase_id, position FROM boq_scopes WHERE estimate_id = $1 ORDER BY position, id', [estimateId]),
        db.query(`SELECT i.id, i.scope_id, i.item_code, i.description, i.specification, i.unit, i.quantity::float8 AS quantity, i.selling_rate::float8 AS selling_rate, i.cost_rate::float8 AS cost_rate,
                         i.tax_rate::float8 AS tax_rate, i.position, i.baseline_quantity::float8 AS baseline_quantity, i.baseline_selling_rate::float8 AS baseline_selling_rate,
                         i.baseline_cost_rate::float8 AS baseline_cost_rate, i.revision_count, i.needs_quantity, i.needs_selling, i.needs_cost, i.work_type, i.covers_codes,
                         EXISTS (SELECT 1 FROM boq_revisions r WHERE r.item_id = i.id AND r.status = 'proposed') AS revision_pending
                    FROM boq_items i WHERE i.estimate_id = $1 ORDER BY i.position, i.id`, [estimateId]),
    ]);
    return { groups: groups.rows, scopes: scopes.rows, items: items.rows };
}

/** Summary figures for one estimate; cost fields only when the viewer may see them. */
export async function summarize(db, estimateId, withCost) {
    const raw = await loadRaw(db, estimateId);
    const t = { selling: 0, cost: 0, tax: 0, items: 0 };
    for (const it of raw.items) { const p = priceItem(it); t.selling += p.selling; t.cost += p.cost; t.tax += p.tax; t.items += 1; }
    const pending = (await db.query("SELECT COUNT(*)::int AS n FROM boq_revisions WHERE estimate_id = $1 AND status = 'proposed'", [estimateId])).rows[0].n;
    return { ...figures(t, { withCost }), scope_count: raw.scopes.length, group_count: raw.groups.length, pending_revisions: pending, pricing: pricingOf(raw.items, { withCost }) };
}

export async function getBoq(user, estimateId) {
    need(user, canReadEstimates, 'You do not have access to estimates');
    const est = (await pool.query('SELECT id, estimate_no, status, frozen_at, project_id, version FROM estimates WHERE id = $1 AND archived_at IS NULL', [estimateId])).rows[0];
    if (!est) throw bad(404, 'Estimate not found');
    const withCost = canSeeCost(user);
    const tree = buildTree(await loadRaw(pool, estimateId), { withCost });
    const summary = await summarize(pool, estimateId, withCost);
    const revisions = await listRevisions(user, estimateId);
    const schedule = await getSchedule(user, estimateId);
    return {
        estimate: { ...est, editable: EDITABLE.includes(est.status) && !est.frozen_at, frozen: Boolean(est.frozen_at) },
        groups: tree.groups, summary, revisions: revisions.revisions, payment_schedule: schedule,
        units: UNITS, can_edit: canEditEstimates(user), can_see_cost: withCost,
    };
}

const num = (value, label, { max = 999999999, decimals, allowZero = true } = {}) => {
    const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > max || (!allowZero && n === 0)) throw bad(400, `${label} must be a valid ${allowZero ? 'non-negative' : 'positive'} number`);
    if (Math.round(n * 10 ** decimals) / 10 ** decimals !== n) throw bad(400, `${label} can have at most ${decimals} decimal places`);
    return n;
};
export const unitOf = (value) => {
    const u = v.text(value, 'Unit', { max: 30, required: true });
    const hit = UNITS.find((x) => x.toLowerCase() === u.toLowerCase());
    if (!hit) throw bad(400, `Unit must be one of: ${UNITS.join(', ')}`);
    return hit;
};

export function itemFields(body, partial = false) {
    const f = {};
    const has = (k) => body[k] !== undefined;
    if (!partial || has('description')) f.description = v.text(body.description, 'Description', { max: 500, required: true });
    if (!partial || has('unit')) f.unit = unitOf(body.unit);
    if (!partial || has('quantity')) f.quantity = num(body.quantity, 'Quantity', { max: 99999999, decimals: 3 });
    if (!partial || has('selling_rate')) f.selling_rate = num(body.selling_rate, 'Selling rate', { max: 9999999999, decimals: 2 });
    if (has('cost_rate')) f.cost_rate = num(body.cost_rate, 'Cost rate', { max: 9999999999, decimals: 2 });
    else if (!partial) f.cost_rate = 0;
    if (has('tax_rate')) f.tax_rate = v.percent(body.tax_rate === '' ? 0 : body.tax_rate, 'Tax rate');
    else if (!partial) f.tax_rate = 0;
    if (has('item_code')) f.item_code = v.text(body.item_code, 'Item code', { max: 40 }) ?? null;
    if (has('specification')) f.specification = v.text(body.specification, 'Specification', { max: 4000 }) ?? null;
    if (has('work_type')) f.work_type = body.work_type === null || body.work_type === '' ? null : v.oneOf(body.work_type, 'Work type', WORK_TYPES);
    if (has('covers_codes')) f.covers_codes = v.text(Array.isArray(body.covers_codes) ? body.covers_codes.join(', ') : body.covers_codes, 'Covered item codes', { max: 500 }) ?? null;
    return f;
}

/** Entering a figure confirms it (even a 0): the matching "needs pricing" flag is cleared. */
const confirmFlags = (f) => ({ ...(f.quantity !== undefined ? { needs_quantity: false } : {}), ...(f.selling_rate !== undefined ? { needs_selling: false } : {}), ...(f.cost_rate !== undefined ? { needs_cost: false } : {}) });
/** Item codes are unique inside one estimate (case-insensitive). */
async function assertCodeFree(db, estimateId, code, exceptId = null) {
    if (!code) return;
    const hit = (await db.query('SELECT id FROM boq_items WHERE estimate_id = $1 AND lower(item_code) = lower($2) AND ($3::int IS NULL OR id <> $3) LIMIT 1', [estimateId, code, exceptId])).rows[0];
    if (hit) throw bad(409, `Item code ${code} is already used in this estimate`, 'DUPLICATE_ITEM_CODE');
}

const bump = (db, id) => db.query('UPDATE estimates SET version = version + 1, updated_at = clock_timestamp() WHERE id = $1', [id]);
const nextPos = async (db, table, where, params) => (await db.query(`SELECT COALESCE(MAX(position), 0) + 1 AS n FROM ${table} WHERE ${where}`, params)).rows[0].n;

// ---------------- groups
export async function createGroup(actor, estimateId, body, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can edit estimates');
    v.requireBody(body);
    const name = v.text(body.name, 'Group name', { max: 150, required: true });
    return withTransaction(async (db) => {
        const est = await lockEstimate(db, estimateId);
        const pos = await nextPos(db, 'boq_groups', 'estimate_id = $1', [estimateId]);
        const row = (await db.query('INSERT INTO boq_groups (estimate_id, name, position) VALUES ($1,$2,$3) RETURNING id, name, position', [estimateId, name, pos])).rows[0];
        await bump(db, estimateId);
        await audit.record(db, { actor, module: 'estimates', action: 'created', entityType: 'boq_group', entityId: row.id, entityLabel: `${est.estimate_no} / ${name}`, summary: `Added BOQ group ${name} to ${est.estimate_no}`, after: { name }, ip });
        return { group: row };
    });
}
export async function updateGroup(actor, estimateId, groupId, body, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can edit estimates');
    v.requireBody(body);
    const name = v.text(body.name, 'Group name', { max: 150, required: true });
    return withTransaction(async (db) => {
        const est = await lockEstimate(db, estimateId);
        const prev = (await db.query('SELECT name FROM boq_groups WHERE id = $1 AND estimate_id = $2 FOR UPDATE', [groupId, estimateId])).rows[0];
        if (!prev) throw bad(404, 'Group not found');
        await db.query('UPDATE boq_groups SET name = $2 WHERE id = $1', [groupId, name]);
        await bump(db, estimateId);
        await audit.record(db, { actor, module: 'estimates', action: 'updated', entityType: 'boq_group', entityId: groupId, entityLabel: `${est.estimate_no} / ${name}`, summary: `Renamed BOQ group in ${est.estimate_no}`, before: { name: prev.name }, after: { name }, labels: { name: 'Group name' }, ip });
        return { group: { id: groupId, name } };
    });
}
export async function removeGroup(actor, estimateId, groupId, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can edit estimates');
    return withTransaction(async (db) => {
        const est = await lockEstimate(db, estimateId);
        const g = (await db.query('SELECT name FROM boq_groups WHERE id = $1 AND estimate_id = $2 FOR UPDATE', [groupId, estimateId])).rows[0];
        if (!g) throw bad(404, 'Group not found');
        const n = (await db.query('SELECT COUNT(*)::int AS n FROM boq_scopes WHERE group_id = $1', [groupId])).rows[0].n;
        if (n) throw bad(409, 'Remove or move the scopes of this group first', 'GROUP_NOT_EMPTY');
        await db.query('DELETE FROM boq_groups WHERE id = $1', [groupId]);
        await bump(db, estimateId);
        await audit.record(db, { actor, module: 'estimates', action: 'deleted', entityType: 'boq_group', entityId: groupId, entityLabel: `${est.estimate_no} / ${g.name}`, summary: `Removed BOQ group ${g.name} from ${est.estimate_no}`, ip });
        return { removed: true };
    });
}

// ---------------- scopes
const SCOPE_TEXT = [['description', 'Description', 4000], ['specifications', 'Specifications', 4000], ['inclusions', 'Inclusions', 4000], ['exclusions', 'Exclusions', 4000], ['assumptions', 'Assumptions', 4000], ['notes', 'Notes', 4000]];
function scopeFields(body, partial) {
    const f = {};
    if (!partial || body.title !== undefined) f.title = v.text(body.title, 'Scope title', { max: 200, required: true });
    for (const [k, label, max] of SCOPE_TEXT) if (body[k] !== undefined) f[k] = v.text(body[k], label, { max }) ?? null;
    return f;
}
export async function createScope(actor, estimateId, body, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can edit estimates');
    v.requireBody(body);
    const groupId = v.id(Number(body.group_id), 'Group');
    const f = scopeFields(body, false);
    return withTransaction(async (db) => {
        const est = await lockEstimate(db, estimateId);
        if (!(await db.query('SELECT 1 FROM boq_groups WHERE id = $1 AND estimate_id = $2', [groupId, estimateId])).rows[0]) throw bad(400, 'The group does not belong to this estimate');
        const pos = await nextPos(db, 'boq_scopes', 'group_id = $1', [groupId]);
        const row = (await db.query(`INSERT INTO boq_scopes (estimate_id, group_id, title, description, specifications, inclusions, exclusions, assumptions, notes, position)
                                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, title`, [estimateId, groupId, f.title, f.description ?? null, f.specifications ?? null, f.inclusions ?? null, f.exclusions ?? null, f.assumptions ?? null, f.notes ?? null, pos])).rows[0];
        await bump(db, estimateId);
        await audit.record(db, { actor, module: 'estimates', action: 'created', entityType: 'boq_scope', entityId: row.id, entityLabel: `${est.estimate_no} / ${f.title}`, summary: `Added scope ${f.title} to ${est.estimate_no}`, after: { title: f.title }, labels: { title: 'Scope title' }, ip });
        return { scope: row };
    });
}
export async function updateScope(actor, estimateId, scopeId, body, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can edit estimates');
    v.requireBody(body);
    const f = scopeFields(body, true);
    const phaseGiven = body.phase_id !== undefined;
    return withTransaction(async (db) => {
        // Linking a scope to a phase is the only change allowed on a frozen baseline: it carries no commercial value.
        const est = await lockEstimate(db, estimateId, { editable: !(phaseGiven && Object.keys(f).length === 0) });
        const prev = (await db.query('SELECT * FROM boq_scopes WHERE id = $1 AND estimate_id = $2 FOR UPDATE', [scopeId, estimateId])).rows[0];
        if (!prev) throw bad(404, 'Scope not found');
        if (phaseGiven) {
            if (body.phase_id === null) f.phase_id = null;
            else {
                if (!est.project_id) throw bad(422, 'Phases can be linked only after the estimate is linked to a project', 'NO_PROJECT');
                const pid = v.id(Number(body.phase_id), 'Phase');
                if (!(await db.query('SELECT 1 FROM project_phases WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL', [pid, est.project_id])).rows[0]) throw bad(400, 'The phase does not belong to the linked project');
                f.phase_id = pid;
            }
        }
        if (body.group_id !== undefined) {
            const gid = v.id(Number(body.group_id), 'Group');
            if (!(await db.query('SELECT 1 FROM boq_groups WHERE id = $1 AND estimate_id = $2', [gid, estimateId])).rows[0]) throw bad(400, 'The group does not belong to this estimate');
            f.group_id = gid;
        }
        const entries = Object.entries(f);
        if (!entries.length) throw bad(400, 'Nothing to update');
        await db.query(`UPDATE boq_scopes SET ${entries.map(([k], i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [scopeId, ...entries.map(([, x]) => x)]);
        await bump(db, estimateId);
        const next = { ...prev, ...f };
        await audit.record(db, { actor, module: 'estimates', action: 'updated', entityType: 'boq_scope', entityId: scopeId, entityLabel: `${est.estimate_no} / ${next.title}`, summary: `Updated scope ${next.title}`, before: prev, after: next, labels: { title: 'Scope title', description: 'Description', specifications: 'Specifications', inclusions: 'Inclusions', exclusions: 'Exclusions', assumptions: 'Assumptions', notes: 'Notes', phase_id: 'Linked phase' }, ip });
        return { scope: { id: scopeId, ...f } };
    });
}
export async function removeScope(actor, estimateId, scopeId, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can edit estimates');
    return withTransaction(async (db) => {
        const est = await lockEstimate(db, estimateId);
        const s = (await db.query('SELECT title FROM boq_scopes WHERE id = $1 AND estimate_id = $2 FOR UPDATE', [scopeId, estimateId])).rows[0];
        if (!s) throw bad(404, 'Scope not found');
        const n = (await db.query('SELECT COUNT(*)::int AS n FROM boq_items WHERE scope_id = $1', [scopeId])).rows[0].n;
        if (n) throw bad(409, 'Remove or move the items of this scope first', 'SCOPE_NOT_EMPTY');
        await db.query('DELETE FROM boq_scopes WHERE id = $1', [scopeId]);
        await bump(db, estimateId);
        await audit.record(db, { actor, module: 'estimates', action: 'deleted', entityType: 'boq_scope', entityId: scopeId, entityLabel: `${est.estimate_no} / ${s.title}`, summary: `Removed scope ${s.title}`, ip });
        return { removed: true };
    });
}

// ---------------- items
async function scopeOf(db, estimateId, scopeId) {
    const s = (await db.query('SELECT id, title FROM boq_scopes WHERE id = $1 AND estimate_id = $2', [scopeId, estimateId])).rows[0];
    if (!s) throw bad(400, 'The scope does not belong to this estimate');
    return s;
}
export async function createItem(actor, estimateId, body, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can edit estimates');
    v.requireBody(body);
    const scopeId = v.id(Number(body.scope_id), 'Scope');
    const f = itemFields(body);
    return withTransaction(async (db) => {
        const est = await lockEstimate(db, estimateId);
        await scopeOf(db, estimateId, scopeId);
        await assertCodeFree(db, estimateId, f.item_code);
        const count = (await db.query('SELECT COUNT(*)::int AS n FROM boq_items WHERE estimate_id = $1', [estimateId])).rows[0].n;
        if (count >= 2000) throw bad(422, 'An estimate can have at most 2000 items');
        const pos = await nextPos(db, 'boq_items', 'scope_id = $1', [scopeId]);
        const id = (await db.query(`INSERT INTO boq_items (estimate_id, scope_id, item_code, description, specification, unit, quantity, selling_rate, cost_rate, tax_rate, position, work_type, covers_codes)
                                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`, [estimateId, scopeId, f.item_code ?? null, f.description, f.specification ?? null, f.unit, f.quantity, f.selling_rate, f.cost_rate, f.tax_rate, pos, f.work_type ?? null, f.covers_codes ?? null])).rows[0].id;
        await bump(db, estimateId);
        await audit.record(db, { actor, module: 'estimates', action: 'created', entityType: 'boq_item', entityId: id, entityLabel: `${est.estimate_no} / ${f.description}`, summary: `Added BOQ item ${f.description}`, projectId: est.project_id, after: f, labels: ITEM_LABELS, ip });
        return { item: { id, ...f }, summary: await summarize(db, estimateId, canSeeCost(actor)) };
    });
}
export async function updateItem(actor, estimateId, itemId, body, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can edit estimates');
    v.requireBody(body);
    const f = itemFields(body, true);
    return withTransaction(async (db) => {
        const est = await lockEstimate(db, estimateId);
        const prev = (await db.query('SELECT * FROM boq_items WHERE id = $1 AND estimate_id = $2 FOR UPDATE', [itemId, estimateId])).rows[0];
        if (!prev) throw bad(404, 'Item not found');
        if (body.scope_id !== undefined) { const sid = v.id(Number(body.scope_id), 'Scope'); await scopeOf(db, estimateId, sid); f.scope_id = sid; }
        if (f.item_code) await assertCodeFree(db, estimateId, f.item_code, itemId);
        const entries = Object.entries({ ...f, ...confirmFlags(f) });
        if (!entries.length) throw bad(400, 'Nothing to update');
        await db.query(`UPDATE boq_items SET ${entries.map(([k], i) => `${k} = $${i + 2}`).join(', ')}, updated_at = clock_timestamp() WHERE id = $1`, [itemId, ...entries.map(([, x]) => x)]);
        await bump(db, estimateId);
        await audit.record(db, { actor, module: 'estimates', action: 'updated', entityType: 'boq_item', entityId: itemId, entityLabel: `${est.estimate_no} / ${f.description ?? prev.description}`, summary: `Updated BOQ item ${f.description ?? prev.description}`, projectId: est.project_id, before: prev, after: { ...prev, ...f }, labels: ITEM_LABELS, ip });
        return { summary: await summarize(db, estimateId, canSeeCost(actor)) };
    });
}
export async function removeItem(actor, estimateId, itemId, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can edit estimates');
    return withTransaction(async (db) => {
        const est = await lockEstimate(db, estimateId);
        const prev = (await db.query('DELETE FROM boq_items WHERE id = $1 AND estimate_id = $2 RETURNING description', [itemId, estimateId])).rows[0];
        if (!prev) throw bad(404, 'Item not found');
        await bump(db, estimateId);
        await audit.record(db, { actor, module: 'estimates', action: 'deleted', entityType: 'boq_item', entityId: itemId, entityLabel: `${est.estimate_no} / ${prev.description}`, summary: `Removed BOQ item ${prev.description}`, projectId: est.project_id, ip });
        return { removed: true, summary: await summarize(db, estimateId, canSeeCost(actor)) };
    });
}
export async function duplicateItem(actor, estimateId, itemId, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can edit estimates');
    return withTransaction(async (db) => {
        const est = await lockEstimate(db, estimateId);
        const src = (await db.query('SELECT * FROM boq_items WHERE id = $1 AND estimate_id = $2', [itemId, estimateId])).rows[0];
        if (!src) throw bad(404, 'Item not found');
        const pos = await nextPos(db, 'boq_items', 'scope_id = $1', [src.scope_id]);
        const id = (await db.query(`INSERT INTO boq_items (estimate_id, scope_id, item_code, description, specification, unit, quantity, selling_rate, cost_rate, tax_rate, position, needs_quantity, needs_selling, needs_cost, work_type, covers_codes)
                                    SELECT estimate_id, scope_id, NULL, description, specification, unit, quantity, selling_rate, cost_rate, tax_rate, $2, needs_quantity, needs_selling, needs_cost, work_type, covers_codes FROM boq_items WHERE id = $1 RETURNING id`, [itemId, pos])).rows[0].id;
        await bump(db, estimateId);
        await audit.record(db, { actor, module: 'estimates', action: 'created', entityType: 'boq_item', entityId: id, entityLabel: `${est.estimate_no} / ${src.description}`, summary: `Duplicated BOQ item ${src.description}`, projectId: est.project_id, ip });
        return { item_id: id, summary: await summarize(db, estimateId, canSeeCost(actor)) };
    });
}
/** Saves several inline edits (quantity, selling rate, cost rate) in one transaction. The server stays authoritative for every total. */
export async function bulkUpdateItems(actor, estimateId, body, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can edit estimates');
    v.requireBody(body);
    if (!Array.isArray(body.items) || body.items.length === 0) throw bad(400, 'No changes to save');
    if (body.items.length > 500) throw bad(400, 'At most 500 items can be saved at once');
    const seen = new Set();
    const edits = body.items.map((row) => {
        const id = v.id(Number(row?.id), 'Item');
        if (seen.has(id)) throw bad(400, 'An item appears twice in the same save');
        seen.add(id);
        const f = itemFields(row, true);
        const keep = Object.fromEntries(Object.entries(f).filter(([k]) => ['quantity', 'selling_rate', 'cost_rate'].includes(k)));
        if (!Object.keys(keep).length) throw bad(400, 'Each changed item needs a quantity or rate');
        return { id, f: keep };
    });
    return withTransaction(async (db) => {
        const est = await lockEstimate(db, estimateId);
        if (body.version !== undefined && Number(body.version) !== est.version) throw v.stale();
        const found = (await db.query('SELECT id FROM boq_items WHERE estimate_id = $1 AND id = ANY($2::int[]) FOR UPDATE', [estimateId, edits.map((e) => e.id)])).rows.length;
        if (found !== edits.length) throw bad(404, 'One of the items does not belong to this estimate');
        for (const e of edits) {
            const entries = Object.entries({ ...e.f, ...confirmFlags(e.f) });
            await db.query(`UPDATE boq_items SET ${entries.map(([k], i) => `${k} = $${i + 2}`).join(', ')}, updated_at = clock_timestamp() WHERE id = $1`, [e.id, ...entries.map(([, x]) => x)]);
        }
        await bump(db, estimateId);
        await audit.record(db, { actor, module: 'estimates', action: 'updated', entityType: 'estimate', entityId: estimateId, entityLabel: est.estimate_no, projectId: est.project_id, summary: `Updated quantities/rates of ${edits.length} BOQ item${edits.length === 1 ? '' : 's'} in ${est.estimate_no}`, metadata: { items: edits.length }, ip });
        return { saved: edits.length, summary: await summarize(db, estimateId, canSeeCost(actor)) };
    });
}

/**
 * Quotation readiness. "blocking" problems stop sending/approval; "warnings" are advice. Every message names the group, scope and item.
 * Drafts can always be saved: nothing here blocks editing.
 */
export async function readinessReport(db, estimateId, withCost = true) {
    const est = (await db.query(`SELECT e.id, e.estimate_no, e.project_name, c.name AS client_name, c.phone, c.email
                                   FROM estimates e JOIN clients c ON c.id = e.client_id WHERE e.id = $1`, [estimateId])).rows[0];
    if (!est) throw bad(404, 'Estimate not found');
    const raw = await loadRaw(db, estimateId);
    const blocking = []; const warnings = [];
    const B = (code, message, where = {}) => blocking.push({ code, message, ...where });
    const W = (code, message, where = {}) => warnings.push({ code, message, ...where });
    if (!est.client_name?.trim()) B('CLIENT_MISSING', 'The client name is missing');
    if (!est.phone && !est.email) W('CLIENT_CONTACT', 'The client has no phone or email on record');
    if (raw.items.length === 0) B('NO_ITEMS', 'The BOQ has no items');
    const group = new Map(raw.groups.map((g) => [g.id, g.name]));
    const scope = new Map(raw.scopes.map((s) => [s.id, s]));
    const place = (it) => { const s = scope.get(it.scope_id); return { group: group.get(s?.group_id), scope: s?.title, item_id: it.id, item: it.item_code ? `${it.item_code} ${it.description}` : it.description }; };
    const label = (w) => `${w.group} › ${w.scope} › ${w.item}`;
    const codes = new Map();
    for (const it of raw.items) {
        const w = place(it);
        if (it.needs_quantity) B('MISSING_QUANTITY', `${label(w)}: quantity is not entered`, w);
        if (it.needs_selling) B('MISSING_SELLING_RATE', `${label(w)}: selling rate is not entered`, w);
        if (withCost && it.needs_cost) B('MISSING_COST_RATE', `${label(w)}: internal cost rate is not entered`, w);
        if (![it.quantity, it.selling_rate, it.cost_rate, it.tax_rate].every((n) => Number.isFinite(n) && n >= 0)) B('INVALID_NUMBER', `${label(w)}: has an invalid number`, w);
        if (it.item_code) { const k = it.item_code.toLowerCase(); if (codes.has(k)) B('DUPLICATE_CODE', `${label(w)}: item code ${it.item_code} is used more than once`, w); codes.set(k, it); }
    }
    for (const s of raw.scopes) if (!raw.items.some((i) => i.scope_id === s.id)) W('EMPTY_SCOPE', `${group.get(s.group_id)} › ${s.title}: the scope has no items`, { group: group.get(s.group_id), scope: s.title });
    for (const g of raw.groups) if (!raw.scopes.some((s) => s.group_id === g.id)) W('EMPTY_GROUP', `${g.name}: the group has no scopes`, { group: g.name });
    // An all-inclusive supply-and-install item must not be added to the material items it covers.
    for (const it of raw.items) {
        if (it.work_type !== 'supply_install' || !it.covers_codes) continue;
        const priced = (x) => x.selling_rate > 0 && x.quantity > 0;
        if (!priced(it)) continue;
        for (const c of it.covers_codes.split(/[,;\s]+/).filter(Boolean)) {
            const other = codes.get(c.toLowerCase());
            if (other && other.id !== it.id && priced(other)) B('DOUBLE_COUNT', `${label(place(it))} already includes ${c} (${other.description}); price only one of them`, place(it));
        }
    }
    const totals = buildTree(raw, { withCost });
    const sumGroups = totals.groups.reduce((n, g) => n + Math.round(g.totals.quoted_total * 100), 0);
    if (sumGroups !== Math.round(totals.totals.quoted_total * 100)) B('TOTAL_MISMATCH', 'The group totals do not add up to the quoted total');
    const schedule = await getSchedule({ role: 'admin' }, estimateId, db).catch(() => null);
    if (schedule && schedule.items.length && Math.abs(schedule.unscheduled) > 0.004) W('SCHEDULE_INCOMPLETE', `The payment schedule covers ${schedule.scheduled_total} of ${schedule.contract_total}`);
    return { ready: blocking.length === 0, blocking, warnings, pricing: pricingOf(raw.items, { withCost }) };
}
export async function readiness(user, estimateId) {
    need(user, canReadEstimates, 'You do not have access to estimates');
    const e = (await pool.query('SELECT 1 FROM estimates WHERE id = $1 AND archived_at IS NULL', [estimateId])).rows[0];
    if (!e) throw bad(404, 'Estimate not found');
    return readinessReport(pool, estimateId, canSeeCost(user));
}

/** Moves an item up/down inside its scope (swap with the neighbour). */
export async function moveItem(actor, estimateId, itemId, body, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can edit estimates');
    const dir = v.oneOf(body?.direction, 'Direction', ['up', 'down']);
    return withTransaction(async (db) => {
        const est = await lockEstimate(db, estimateId);
        const it = (await db.query('SELECT id, scope_id, position FROM boq_items WHERE id = $1 AND estimate_id = $2 FOR UPDATE', [itemId, estimateId])).rows[0];
        if (!it) throw bad(404, 'Item not found');
        const sibs = (await db.query('SELECT id FROM boq_items WHERE scope_id = $1 ORDER BY position, id', [it.scope_id])).rows.map((r) => r.id);
        const i = sibs.indexOf(itemId);
        const j = dir === 'up' ? i - 1 : i + 1;
        if (j < 0 || j >= sibs.length) return { moved: false };
        [sibs[i], sibs[j]] = [sibs[j], sibs[i]];
        for (let k = 0; k < sibs.length; k += 1) await db.query('UPDATE boq_items SET position = $2 WHERE id = $1', [sibs[k], k + 1]);
        await bump(db, estimateId);
        await audit.record(db, { actor, module: 'estimates', action: 'updated', entityType: 'boq_item', entityId: itemId, entityLabel: est.estimate_no, summary: 'Reordered BOQ items', ip });
        return { moved: true };
    });
}

// ---------------- payment schedule (a plan: never creates an invoice, receipt or income entry)
const sched = (rows, grandPaise) => {
    const items = rows.map((r) => {
        const amount = r.kind === 'percent' ? fromPaise(percentOfPaise(grandPaise, Number(r.percent))) : Number(r.amount);
        return { id: r.id, position: r.position, title: r.title, kind: r.kind, percent: r.percent === null ? null : Number(r.percent), amount, phase_label: r.phase_label, due_date: r.due_date, due_condition: r.due_condition, notes: r.notes };
    });
    const total = items.reduce((n, i) => n + Math.round(i.amount * 100), 0);
    return { items, scheduled_total: total / 100, contract_total: grandPaise / 100, unscheduled: Math.max(0, grandPaise - total) / 100 };
};
export async function getSchedule(user, estimateId, db = pool) {
    need(user, canReadEstimates, 'You do not have access to estimates');
    const raw = await loadRaw(db, estimateId);
    let grand = 0;
    for (const it of raw.items) { const p = priceItem(it); grand += p.selling + p.tax; }
    const rows = (await db.query('SELECT id, position, title, kind, percent, amount, phase_label, due_date::text AS due_date, due_condition, notes FROM payment_schedule_items WHERE estimate_id = $1 ORDER BY position, id', [estimateId])).rows;
    return sched(rows, grand);
}
export async function saveSchedule(actor, estimateId, body, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can edit estimates');
    v.requireBody(body);
    if (!Array.isArray(body.items) || body.items.length > 30) throw bad(400, 'Provide up to 30 milestones');
    return withTransaction(async (db) => {
        const est = await lockEstimate(db, estimateId);
        const raw = await loadRaw(db, estimateId);
        let grand = 0;
        for (const it of raw.items) { const p = priceItem(it); grand += p.selling + p.tax; }
        const rows = body.items.map((m, i) => {
            const n = i + 1;
            const kind = v.oneOf(m?.kind, `Milestone ${n} type`, ['percent', 'fixed']);
            const title = v.text(m.title, `Milestone ${n} title`, { max: 200, required: true });
            let percent = null; let amount;
            if (kind === 'percent') {
                const p = typeof m.percent === 'string' ? Number(m.percent) : m.percent;
                if (typeof p !== 'number' || !(p > 0) || p > 100 || Math.round(p * 100) / 100 !== p) throw bad(400, `Milestone ${n}: percentage must be between 0 and 100 (up to 2 decimals)`);
                percent = p; amount = fromPaise(percentOfPaise(grand, p));
            } else amount = v.money(m.amount, `Milestone ${n} amount`);
            return { position: n, title, kind, percent, amount, phase_label: v.text(m.phase_label, 'Phase', { max: 120 }) ?? null, due_date: v.date(m.due_date, `Milestone ${n} due date`) ?? null, due_condition: v.text(m.due_condition, 'Condition', { max: 300 }) ?? null, notes: v.text(m.notes, 'Notes', { max: 1000 }) ?? null };
        });
        const pctTotal = rows.filter((r) => r.kind === 'percent').reduce((n, r) => n + Math.round(r.percent * 1000), 0);
        if (pctTotal > 100000) throw bad(422, 'Percentage milestones add up to more than 100%', 'SCHEDULE_OVER_100');
        const total = rows.reduce((n, r) => n + Math.round(r.amount * 100), 0);
        if (total > grand) throw bad(422, 'The scheduled amounts exceed the contract total', 'SCHEDULE_OVER_TOTAL');
        const before = (await db.query('SELECT COUNT(*)::int AS n, COALESCE(SUM(amount),0) AS total FROM payment_schedule_items WHERE estimate_id = $1', [estimateId])).rows[0];
        await db.query('DELETE FROM payment_schedule_items WHERE estimate_id = $1', [estimateId]);
        for (const r of rows) await db.query('INSERT INTO payment_schedule_items (estimate_id, position, title, kind, percent, amount, phase_label, due_date, due_condition, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [estimateId, r.position, r.title, r.kind, r.percent, r.amount, r.phase_label, r.due_date, r.due_condition, r.notes]);
        await bump(db, estimateId);
        await audit.record(db, { actor, module: 'estimates', action: 'updated', entityType: 'payment_milestone', entityId: estimateId, entityLabel: est.estimate_no, summary: `Saved the payment schedule of ${est.estimate_no} (${rows.length} milestones)`, projectId: est.project_id, before: { milestones: before.n, scheduled: before.total }, after: { milestones: rows.length, scheduled: total / 100 }, labels: { milestones: 'Milestones', scheduled: 'Scheduled amount' }, ip });
        return { payment_schedule: await getSchedule(actor, estimateId, db) };
    });
}

// ---------------- revisions of a frozen baseline
export async function listRevisions(user, estimateId, db = pool) {
    need(user, canReadEstimates, 'You do not have access to estimates');
    const withCost = canSeeCost(user);
    const rows = (await db.query(`SELECT r.id, r.rev_no, r.item_id, r.item_label, r.prev_quantity::float8 AS prev_quantity, r.prev_selling_rate::float8 AS prev_selling_rate, r.prev_cost_rate::float8 AS prev_cost_rate,
              r.new_quantity::float8 AS new_quantity, r.new_selling_rate::float8 AS new_selling_rate, r.new_cost_rate::float8 AS new_cost_rate, r.reason, r.quantity_impact::float8 AS quantity_impact,
              r.cost_impact::float8 AS cost_impact, r.commercial_impact::float8 AS commercial_impact, r.status, r.change_order_id, co.ref AS change_order_ref, r.decision_note, r.decided_at, r.created_at,
              pu.name AS proposed_by_name, du.name AS decided_by_name
         FROM boq_revisions r LEFT JOIN users pu ON pu.id = r.proposed_by LEFT JOIN users du ON du.id = r.decided_by LEFT JOIN change_orders co ON co.id = r.change_order_id
        WHERE r.estimate_id = $1 ORDER BY r.rev_no DESC`, [estimateId])).rows;
    return { revisions: rows.map((r) => (withCost ? r : { ...r, prev_cost_rate: undefined, new_cost_rate: undefined, cost_impact: undefined })) };
}

export async function proposeRevision(actor, estimateId, body, key, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can propose revisions');
    v.requireBody(body);
    const requestKey = v.requestKey(key);
    const itemId = v.id(Number(body.item_id), 'Item');
    const reason = v.text(body.reason, 'Reason', { max: 2000, required: true });
    const f = {};
    if (body.quantity !== undefined) f.quantity = num(body.quantity, 'Quantity', { max: 99999999, decimals: 3 });
    if (body.selling_rate !== undefined) f.selling_rate = num(body.selling_rate, 'Selling rate', { max: 9999999999, decimals: 2 });
    if (body.cost_rate !== undefined) f.cost_rate = num(body.cost_rate, 'Cost rate', { max: 9999999999, decimals: 2 });
    if (!Object.keys(f).length) throw bad(400, 'Enter at least one proposed value');
    return withTransaction(async (db) => {
        const est = (await db.query('SELECT * FROM estimates WHERE id = $1 AND archived_at IS NULL FOR UPDATE', [estimateId])).rows[0];
        if (!est) throw bad(404, 'Estimate not found');
        if (!est.frozen_at) throw bad(409, 'Revisions apply only to a frozen baseline. Edit the BOQ directly instead.', 'NOT_FROZEN');
        if (requestKey) { const dup = (await db.query('SELECT id FROM boq_revisions WHERE estimate_id = $1 AND client_request_id = $2', [estimateId, requestKey])).rows[0]; if (dup) return { created: false, ...(await listRevisions(actor, estimateId, db)) }; }
        const it = (await db.query('SELECT * FROM boq_items WHERE id = $1 AND estimate_id = $2 FOR UPDATE', [itemId, estimateId])).rows[0];
        if (!it) throw bad(404, 'Item not found');
        if ((await db.query("SELECT 1 FROM boq_revisions WHERE item_id = $1 AND status = 'proposed'", [itemId])).rows[0]) throw bad(409, 'This item already has a pending revision', 'REVISION_PENDING');
        const next = { quantity: f.quantity ?? Number(it.quantity), selling_rate: f.selling_rate ?? Number(it.selling_rate), cost_rate: f.cost_rate ?? Number(it.cost_rate) };
        if (next.quantity === Number(it.quantity) && next.selling_rate === Number(it.selling_rate) && next.cost_rate === Number(it.cost_rate)) throw bad(400, 'The proposed values are the same as the current values');
        const prevSell = lineAmountPaise(it.quantity, it.selling_rate); const newSell = lineAmountPaise(next.quantity, next.selling_rate);
        const prevCost = lineAmountPaise(it.quantity, it.cost_rate); const newCost = lineAmountPaise(next.quantity, next.cost_rate);
        const revNo = (await db.query('SELECT COALESCE(MAX(rev_no), 0) + 1 AS n FROM boq_revisions WHERE estimate_id = $1', [estimateId])).rows[0].n;
        const id = (await db.query(`INSERT INTO boq_revisions (estimate_id, rev_no, item_id, item_label, prev_quantity, prev_selling_rate, prev_cost_rate, new_quantity, new_selling_rate, new_cost_rate,
                                                              reason, quantity_impact, cost_impact, commercial_impact, proposed_by, client_request_id)
                                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
            [estimateId, revNo, itemId, it.description, it.quantity, it.selling_rate, it.cost_rate, next.quantity, next.selling_rate, next.cost_rate, reason,
                Math.round((next.quantity - Number(it.quantity)) * 1000) / 1000, fromPaise(newCost - prevCost), fromPaise(newSell - prevSell), actor.id, requestKey ?? null])).rows[0].id;
        await audit.record(db, { actor, module: 'estimates', action: 'revision_proposed', entityType: 'boq_revision', entityId: id, entityLabel: `${est.estimate_no} REV-${revNo}`, summary: `Proposed revision REV-${revNo} for ${it.description}`, projectId: est.project_id,
            before: { quantity: Number(it.quantity), selling_rate: Number(it.selling_rate) }, after: next, labels: { quantity: 'Quantity', selling_rate: 'Selling rate', cost_rate: 'Cost rate' }, metadata: { reason: reason.slice(0, 200) }, ip });
        return { created: true, ...(await listRevisions(actor, estimateId, db)) };
    });
}

export async function decideRevision(actor, estimateId, revisionId, decision, body, ip) {
    need(actor, (u) => u.role === 'admin', 'Only an admin can approve or reject BOQ revisions');
    const note = v.text(body?.note, 'Decision note', { max: 2000 });
    if (decision === 'reject' && !note) throw bad(400, 'A reason is required to reject a revision');
    return withTransaction(async (db) => {
        const est = (await db.query('SELECT * FROM estimates WHERE id = $1 FOR UPDATE', [estimateId])).rows[0];
        if (!est) throw bad(404, 'Estimate not found');
        const rev = (await db.query('SELECT * FROM boq_revisions WHERE id = $1 AND estimate_id = $2 FOR UPDATE', [revisionId, estimateId])).rows[0];
        if (!rev) throw bad(404, 'Revision not found');
        if (rev.status !== 'proposed') {
            if ((decision === 'approve' && rev.status === 'approved') || (decision === 'reject' && rev.status === 'rejected')) return { changed: false, ...(await listRevisions(actor, estimateId, db)) };
            throw bad(409, `This revision was already ${rev.status}`, 'ALREADY_DECIDED');
        }
        let coId = null;
        if (decision === 'approve' && body?.change_order_id) {
            coId = v.id(Number(body.change_order_id), 'Change order');
            if (!est.project_id || !(await db.query('SELECT 1 FROM change_orders WHERE id = $1 AND project_id = $2', [coId, est.project_id])).rows[0]) throw bad(400, 'The change order does not belong to the linked project');
            if ((await db.query("SELECT 1 FROM boq_revisions WHERE change_order_id = $1 AND status = 'approved'", [coId])).rows[0]) throw bad(409, 'That change order is already linked to another revision', 'CO_ALREADY_LINKED');
        }
        await db.query('UPDATE boq_revisions SET status = $2, decided_by = $3, decided_at = clock_timestamp(), decision_note = $4, change_order_id = $5 WHERE id = $1', [revisionId, decision === 'approve' ? 'approved' : 'rejected', actor.id, note ?? null, coId]);
        if (decision === 'approve') {
            // Current values change; the approved baseline stays in baseline_* and the previous values stay in this revision row.
            await db.query('UPDATE boq_items SET quantity = $2, selling_rate = $3, cost_rate = $4, revision_count = revision_count + 1, updated_at = clock_timestamp() WHERE id = $1', [rev.item_id, rev.new_quantity, rev.new_selling_rate, rev.new_cost_rate]);
        }
        await bump(db, estimateId);
        await audit.record(db, { actor, module: 'estimates', action: decision === 'approve' ? 'approved' : 'rejected', entityType: 'boq_revision', entityId: revisionId, entityLabel: `${est.estimate_no} REV-${rev.rev_no}`, summary: `${decision === 'approve' ? 'Approved' : 'Rejected'} revision REV-${rev.rev_no}`, projectId: est.project_id,
            before: { status: 'proposed' }, after: { status: decision === 'approve' ? 'approved' : 'rejected' }, labels: { status: 'Status' }, metadata: { note: note?.slice(0, 200), change_order_id: coId }, ip });
        return { changed: true, ...(await listRevisions(actor, estimateId, db)) };
    });
}
