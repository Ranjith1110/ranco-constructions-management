import pool from '../config/db.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import { fromPaise } from '../utils/money.js';
import { buildPdf } from '../utils/simplePdf.js';
import { discardFiles, inspectUpload, openFile, saveFile } from '../utils/fileStorage.js';
import { canApprove, canEditEstimates, canReadEstimates, canSeeCost, require as need } from './estimateAccess.js';
import { UNITS, buildTree, priceItem } from './boqCalc.js';
import { insertTree, cleanTree, presentTemplate } from './boqTemplateService.js';
import { getSchedule, loadRaw, lockEstimate, readinessReport, summarize } from './boqService.js';
import { nextNumber } from './documentNumbers.js';
import { companyLogoForPdf, getCompany } from './companyService.js';
import { reconcileProject } from './projectService.js';
import * as projectModel from '../models/projectModel.js';
import * as audit from './auditService.js';
import * as v from './projectValidation.js';

// Estimates. Status machine (history row for every change):
//   draft -> submitted -> sent_to_client -> approved -> converted        revision_requested -> draft/submitted
//   submitted | sent_to_client -> approved | revision_requested | rejected      rejected -> draft (reopen)      any open status -> cancelled
//   submit / send / reopen / cancel: admin or project manager.  approve / request revision / reject / convert: admin only (no wider policy exists).
// Approved estimates are not editable. Conversion freezes the BOQ baseline; from then on only approved revisions change it.
// Contract value transferred to the project = GRAND TOTAL (quoted total + tax), because that is what the client is billed; the internal
// cost budget stays on the estimate (baseline_cost) and is never copied into the project budget. Margin is always pre-tax.
// Change orders vs revisions: an approved revision updates the BOQ only. Project budget changes happen ONLY through the existing Change Order
// workflow; an approved revision may be linked to the change order that carries its commercial effect, so one variation is never applied twice.

const bad = (status, message, code) => new HttpError(status, message, code);
export const STATUSES = ['draft', 'submitted', 'sent_to_client', 'approved', 'revision_requested', 'rejected', 'converted', 'cancelled'];
const LABELS = { project_name: 'Project name', estimate_date: 'Estimate date', category_id: 'Category', phase_label: 'Phase', notes: 'Notes', terms: 'Terms', status: 'Status', client_id: 'Client', lead_id: 'Lead', project_id: 'Linked project' };
const SORTS = { date: 'e.estimate_date', number: 'e.estimate_no', project: 'lower(e.project_name)', client: 'lower(c.name)', status: 'e.status', total: 'totals.grand' };

// ---------------- categories
const catKey = (n) => n.toLowerCase().replace(/\s+/g, ' ');
export async function listCategories(user, { all } = {}) {
    need(user, canReadEstimates, 'You do not have access to estimates');
    const rows = (await pool.query(`SELECT c.id, c.name, c.status, (SELECT COUNT(*)::int FROM estimates e WHERE e.category_id = c.id) AS estimate_count FROM estimate_categories c ${all ? '' : "WHERE c.status = 'active'"} ORDER BY lower(c.name)`)).rows;
    return { categories: rows, can_edit: canEditEstimates(user) };
}
export async function createCategory(actor, body, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can manage categories');
    v.requireBody(body);
    const name = v.text(body.name, 'Category name', { max: 100, required: true });
    return withTransaction(async (db) => {
        try {
            const row = (await db.query('INSERT INTO estimate_categories (name, name_key, created_by) VALUES ($1,$2,$3) RETURNING id, name, status', [name, catKey(name), actor.id])).rows[0];
            await audit.record(db, { actor, module: 'estimates', action: 'created', entityType: 'estimate_category', entityId: row.id, entityLabel: name, summary: `Created estimate category ${name}`, ip });
            return { category: row };
        } catch (e) { if (e.code === '23505') throw bad(409, 'A category with this name already exists', 'DUPLICATE_NAME'); throw e; }
    });
}
export async function updateCategory(actor, id, body, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can manage categories');
    v.requireBody(body);
    return withTransaction(async (db) => {
        const cur = (await db.query('SELECT * FROM estimate_categories WHERE id = $1 FOR UPDATE', [id])).rows[0];
        if (!cur) throw bad(404, 'Category not found');
        const name = body.name !== undefined ? v.text(body.name, 'Category name', { max: 100, required: true }) : cur.name;
        const status = body.status !== undefined ? v.oneOf(body.status, 'Status', ['active', 'inactive']) : cur.status;
        try { await db.query('UPDATE estimate_categories SET name = $2, name_key = $3, status = $4, updated_at = clock_timestamp() WHERE id = $1', [id, name, catKey(name), status]); } catch (e) { if (e.code === '23505') throw bad(409, 'A category with this name already exists', 'DUPLICATE_NAME'); throw e; }
        await audit.record(db, { actor, module: 'estimates', action: status !== cur.status ? (status === 'active' ? 'activated' : 'deactivated') : 'updated', entityType: 'estimate_category', entityId: id, entityLabel: name, summary: `Updated estimate category ${name}`, before: { name: cur.name, status: cur.status }, after: { name, status }, labels: { name: 'Name', status: 'Status' }, ip });
        return { category: { id, name, status } };
    });
}
export async function removeCategory(actor, id, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can manage categories');
    return withTransaction(async (db) => {
        const cur = (await db.query('SELECT name FROM estimate_categories WHERE id = $1 FOR UPDATE', [id])).rows[0];
        if (!cur) throw bad(404, 'Category not found');
        if ((await db.query('SELECT 1 FROM estimates WHERE category_id = $1 LIMIT 1', [id])).rows[0]) throw bad(409, 'This category is used by estimates. Deactivate it instead.', 'CATEGORY_IN_USE');
        await db.query('DELETE FROM estimate_categories WHERE id = $1', [id]);
        await audit.record(db, { actor, module: 'estimates', action: 'deleted', entityType: 'estimate_category', entityId: id, entityLabel: cur.name, summary: `Deleted estimate category ${cur.name}`, ip });
        return { removed: true };
    });
}

// ---------------- reads
const HEAD = `e.id, e.estimate_no, e.client_id, c.name AS client_name, e.lead_id, e.project_id, p.name AS linked_project_name, e.project_name, e.category_id, cat.name AS category_name,
    e.estimate_date::text AS estimate_date, e.phase_label, e.notes, e.terms, e.status, e.version, e.frozen_at, e.approved_at, e.converted_at, e.archived_at, e.created_at, e.source_template_id, e.source_template_name, e.source_template_version,
    (SELECT COUNT(*)::int FROM estimate_attachments a WHERE a.estimate_id = e.id) AS drawing_count`;
const FROM = `FROM estimates e JOIN clients c ON c.id = e.client_id LEFT JOIN projects p ON p.id = e.project_id LEFT JOIN estimate_categories cat ON cat.id = e.category_id`;
const TOTALS = `LEFT JOIN LATERAL (SELECT COUNT(*)::int AS items, COALESCE(SUM(ROUND(i.quantity * i.selling_rate, 2)), 0) AS quoted,
        COALESCE(SUM(ROUND(i.quantity * i.selling_rate, 2) + ROUND(ROUND(i.quantity * i.selling_rate, 2) * i.tax_rate / 100, 2)), 0) AS grand FROM boq_items i WHERE i.estimate_id = e.id) totals ON true`;

export async function list(user, f = {}, paging = {}) {
    need(user, canReadEstimates, 'You do not have access to estimates');
    const where = [f.archived ? 'e.archived_at IS NOT NULL' : 'e.archived_at IS NULL']; const p = [];
    const add = (sql, val) => { p.push(val); where.push(sql.replace('?', `$${p.length}`)); };
    if (f.search) { p.push(`%${projectModel.escapeLike(String(f.search))}%`); where.push(`(e.estimate_no ILIKE $${p.length} OR e.project_name ILIKE $${p.length} OR c.name ILIKE $${p.length})`); }
    if (f.client_id) add('e.client_id = ?', v.id(Number(f.client_id), 'Client'));
    if (f.project_id) add('e.project_id = ?', v.id(Number(f.project_id), 'Project'));
    if (f.category_id) add('e.category_id = ?', v.id(Number(f.category_id), 'Category'));
    if (f.status) add('e.status = ?', v.oneOf(f.status, 'Status', STATUSES));
    if (f.from) add('e.estimate_date >= ?', v.date(f.from, 'From'));
    if (f.to) add('e.estimate_date <= ?', v.date(f.to, 'To'));
    const page = Math.max(1, Number(paging.page) || 1); const limit = Math.min(100, Math.max(1, Number(paging.limit) || 20));
    const sort = SORTS[f.sort] ?? SORTS.date; const dir = f.dir === 'asc' ? 'ASC' : 'DESC';
    const rows = (await pool.query(`SELECT ${HEAD}, totals.items AS item_count, totals.quoted, totals.grand AS grand_total, COUNT(*) OVER()::int AS total_rows ${FROM} ${TOTALS} WHERE ${where.join(' AND ')} ORDER BY ${sort} ${dir}, e.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, p)).rows;
    const total = rows[0]?.total_rows ?? 0;
    return { estimates: rows.map(({ total_rows: _t, ...r }) => ({ ...r, quoted_total: Number(r.quoted), grand_total: Number(r.grand_total), quoted: undefined })), pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) }, can_edit: canEditEstimates(user), can_approve: canApprove(user) };
}

async function loadEstimate(db, id) {
    const e = (await db.query(`SELECT ${HEAD}, e.baseline_quoted::float8 AS baseline_quoted, e.baseline_tax::float8 AS baseline_tax, e.baseline_cost::float8 AS baseline_cost ${FROM} WHERE e.id = $1`, [id])).rows[0];
    if (!e) throw bad(404, 'Estimate not found');
    return e;
}
export async function getOne(user, id) {
    need(user, canReadEstimates, 'You do not have access to estimates');
    const e = await loadEstimate(pool, id);
    const withCost = canSeeCost(user);
    if (!withCost) delete e.baseline_cost;
    const [summary, history, files] = await Promise.all([
        summarize(pool, id, withCost),
        pool.query('SELECT h.id, h.from_status, h.to_status, h.note, h.created_at, u.name AS actor_name FROM estimate_history h LEFT JOIN users u ON u.id = h.actor_id WHERE h.estimate_id = $1 ORDER BY h.id', [id]),
        pool.query('SELECT id, file_name, mime, size_bytes, created_at FROM estimate_attachments WHERE estimate_id = $1 ORDER BY id', [id]),
    ]);
    const next = ALLOWED[e.status] ?? {};
    const actions = Object.entries(next).filter(([, rule]) => (rule.admin ? canApprove(user) : canEditEstimates(user))).map(([a]) => a);
    return { estimate: e, summary, history: history.rows, attachments: files.rows, actions, can_edit: canEditEstimates(user) && ['draft', 'revision_requested'].includes(e.status) && !e.frozen_at, can_see_cost: withCost, can_approve: canApprove(user) };
}

// ---------------- create / update
async function resolveRefs(db, body) {
    const client = (await db.query('SELECT id, name FROM clients WHERE id = $1', [v.id(Number(body.client_id), 'Client')])).rows[0];
    if (!client) throw bad(400, 'The selected client does not exist');
    let leadId = null; let projectId = null; let categoryId = null;
    if (body.lead_id) { leadId = v.id(Number(body.lead_id), 'Lead'); if (!(await db.query('SELECT 1 FROM leads WHERE id = $1', [leadId])).rows[0]) throw bad(400, 'The selected lead does not exist'); }
    if (body.project_id) {
        projectId = v.id(Number(body.project_id), 'Project');
        const p = (await db.query('SELECT client_id FROM projects WHERE id = $1 AND deleted_at IS NULL', [projectId])).rows[0];
        if (!p) throw bad(400, 'The selected project does not exist');
        if (p.client_id !== client.id) throw bad(422, 'That project belongs to a different client', 'PROJECT_CLIENT_MISMATCH');
        if ((await db.query("SELECT 1 FROM estimates WHERE project_id = $1 AND status <> 'cancelled'", [projectId])).rows[0]) throw bad(409, 'That project is already linked to an estimate', 'PROJECT_ALREADY_LINKED');
    }
    if (body.category_id) { categoryId = v.id(Number(body.category_id), 'Category'); const c = (await db.query('SELECT status FROM estimate_categories WHERE id = $1', [categoryId])).rows[0]; if (!c) throw bad(400, 'The selected category does not exist'); if (c.status !== 'active') throw bad(422, 'That category is inactive', 'CATEGORY_INACTIVE'); }
    return { client, leadId, projectId, categoryId };
}

export async function create(actor, body, key, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can create estimates');
    v.requireBody(body);
    const requestKey = v.requestKey(key);
    const projectName = v.text(body.project_name, 'Project name', { max: 200, required: true });
    const date = v.date(body.estimate_date, 'Estimate date') ?? v.today();
    const phase = v.text(body.phase_label, 'Phase', { max: 120 });
    const notes = v.text(body.notes, 'Notes', { max: 5000 }); const terms = v.text(body.terms, 'Terms', { max: 8000 });
    const status = body.status === undefined ? 'draft' : v.oneOf(body.status, 'Status', ['draft', 'submitted']);
    let tree = null;
    if (body.items !== undefined) {
        if (!Array.isArray(body.items) || body.items.length > 500) throw bad(400, 'Initial items must be a list of at most 500 entries');
        if (body.items.length) tree = cleanTree({ groups: [{ name: 'General', scopes: [{ title: 'General works', items: body.items }] }] });
    }
    const run = () => withTransaction(async (db) => {
        if (requestKey) { const dup = (await db.query('SELECT id FROM estimates WHERE created_by = $1 AND client_request_id = $2', [actor.id, requestKey])).rows[0]; if (dup) return { created: false, estimate: await loadEstimate(db, dup.id) }; }
        const refs = await resolveRefs(db, body);
        const no = await nextNumber(db, 'estimate', date);
        const id = (await db.query(`INSERT INTO estimates (estimate_no, client_id, lead_id, project_id, project_name, category_id, estimate_date, phase_label, notes, terms, status, created_by, client_request_id)
                                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'draft',$11,$12) RETURNING id`, [no, refs.client.id, refs.leadId, refs.projectId, projectName, refs.categoryId, date, phase ?? null, notes ?? null, terms ?? null, actor.id, requestKey ?? null])).rows[0].id;
        await db.query("INSERT INTO estimate_history (estimate_id, from_status, to_status, note, actor_id) VALUES ($1, NULL, 'draft', 'Created', $2)", [id, actor.id]);
        if (body.template_id) {
            const t = (await db.query("SELECT id, name, version, data FROM boq_templates WHERE id = $1 AND status = 'active'", [v.id(Number(body.template_id), 'Template')])).rows[0];
            if (!t) throw bad(400, 'The selected template does not exist or is archived');
            // The BOQ is COPIED (snapshot). Only the origin is remembered, for traceability; there is no live link to the template.
            await insertTree(db, id, t.data, { rates: canSeeCost(actor) });
            await db.query('UPDATE estimates SET source_template_id = $2, source_template_name = $3, source_template_version = $4 WHERE id = $1', [id, t.id, t.name, t.version]);
            await audit.record(db, { actor, module: 'estimates', action: 'created', entityType: 'estimate', entityId: id, entityLabel: `${no} ${projectName}`, summary: `Copied BOQ template ${t.name} (v${t.version}) into estimate ${no}`, metadata: { template_id: t.id, template_version: t.version }, ip });
        }
        if (tree) await insertTree(db, id, tree);
        await audit.record(db, { actor, module: 'estimates', action: 'created', entityType: 'estimate', entityId: id, entityLabel: `${no} ${projectName}`, summary: `Created estimate ${no} for ${refs.client.name}`, projectId: refs.projectId, after: { project_name: projectName, estimate_date: date, client_id: refs.client.id, category_id: refs.categoryId }, labels: LABELS, ip });
        if (status === 'submitted') await changeStatus(db, actor, await lockRow(db, id), 'submitted', null, ip, { allowEmpty: true });
        return { created: true, estimate: await loadEstimate(db, id) };
    });
    try { return await run(); } catch (e) {
        // Two identical submissions racing: the loser finds the winner's estimate instead of failing or creating a second one.
        if (e.code === '23505' && requestKey) { const dup = (await pool.query('SELECT id FROM estimates WHERE created_by = $1 AND client_request_id = $2', [actor.id, requestKey])).rows[0]; if (dup) return { created: false, estimate: await loadEstimate(pool, dup.id) }; }
        throw e;
    }
}

const lockRow = async (db, id) => { const e = (await db.query('SELECT * FROM estimates WHERE id = $1 FOR UPDATE', [id])).rows[0]; if (!e) throw bad(404, 'Estimate not found'); return e; };

export async function update(actor, id, body, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can edit estimates');
    v.requireBody(body);
    return withTransaction(async (db) => {
        const cur = await lockEstimate(db, id);
        const expected = v.version(body);
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        const f = {};
        if (body.project_name !== undefined) f.project_name = v.text(body.project_name, 'Project name', { max: 200, required: true });
        if (body.estimate_date !== undefined) f.estimate_date = v.date(body.estimate_date, 'Estimate date');
        if (body.phase_label !== undefined) f.phase_label = v.text(body.phase_label, 'Phase', { max: 120 }) ?? null;
        if (body.notes !== undefined) f.notes = v.text(body.notes, 'Notes', { max: 5000 }) ?? null;
        if (body.terms !== undefined) f.terms = v.text(body.terms, 'Terms', { max: 8000 }) ?? null;
        if (body.client_id !== undefined || body.project_id !== undefined || body.category_id !== undefined || body.lead_id !== undefined) {
            const refs = await resolveRefs(db, { client_id: body.client_id ?? cur.client_id, lead_id: body.lead_id === undefined ? cur.lead_id : body.lead_id, project_id: body.project_id === undefined ? cur.project_id : body.project_id, category_id: body.category_id === undefined ? cur.category_id : body.category_id }).catch((e) => {
                if (e.code === 'PROJECT_ALREADY_LINKED' && (body.project_id === undefined || Number(body.project_id) === cur.project_id)) return null;
                throw e;
            });
            if (refs) { f.client_id = refs.client.id; f.lead_id = refs.leadId; f.project_id = refs.projectId; f.category_id = refs.categoryId; }
        }
        const entries = Object.entries(f);
        if (!entries.length) throw bad(400, 'Nothing to update');
        await db.query(`UPDATE estimates SET ${entries.map(([k], i) => `${k} = $${i + 2}`).join(', ')}, version = version + 1, updated_at = clock_timestamp() WHERE id = $1`, [id, ...entries.map(([, x]) => x)]);
        await audit.record(db, { actor, module: 'estimates', action: 'updated', entityType: 'estimate', entityId: id, entityLabel: `${cur.estimate_no} ${f.project_name ?? cur.project_name}`, summary: `Updated estimate ${cur.estimate_no}`, projectId: f.project_id ?? cur.project_id, before: cur, after: { ...cur, ...f }, labels: LABELS, ip });
        return { estimate: await loadEstimate(db, id) };
    });
}

/** Archive hides an estimate from the default list; delete is allowed only for a draft that never left draft. */
export async function archive(actor, id, restore, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can archive estimates');
    return withTransaction(async (db) => {
        const cur = (await db.query('SELECT * FROM estimates WHERE id = $1 FOR UPDATE', [id])).rows[0];
        if (!cur) throw bad(404, 'Estimate not found');
        if (!restore && cur.status === 'converted') throw bad(409, 'A converted estimate is part of the project record and cannot be archived', 'ESTIMATE_CONVERTED');
        if (restore ? !cur.archived_at : cur.archived_at) return { changed: false };
        await db.query(`UPDATE estimates SET archived_at = ${restore ? 'NULL' : 'clock_timestamp()'}, updated_at = clock_timestamp() WHERE id = $1`, [id]);
        await audit.record(db, { actor, module: 'estimates', action: restore ? 'restored' : 'archived', entityType: 'estimate', entityId: id, entityLabel: `${cur.estimate_no} ${cur.project_name}`, summary: `${restore ? 'Restored' : 'Archived'} estimate ${cur.estimate_no}`, ip });
        return { changed: true };
    });
}
export async function remove(actor, id, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can delete estimates');
    const keys = [];
    const result = await withTransaction(async (db) => {
        const cur = (await db.query('SELECT * FROM estimates WHERE id = $1 FOR UPDATE', [id])).rows[0];
        if (!cur) throw bad(404, 'Estimate not found');
        const moved = (await db.query('SELECT COUNT(*)::int AS n FROM estimate_history WHERE estimate_id = $1', [id])).rows[0].n;
        if (cur.status !== 'draft' || moved > 1 || cur.project_id || cur.frozen_at) throw bad(409, 'Only a draft that was never submitted can be deleted. Archive it instead.', 'ESTIMATE_HAS_HISTORY');
        for (const r of (await db.query('SELECT storage_key FROM estimate_attachments WHERE estimate_id = $1', [id])).rows) keys.push(r.storage_key);
        await db.query('DELETE FROM estimates WHERE id = $1', [id]);
        await audit.record(db, { actor, module: 'estimates', action: 'deleted', entityType: 'estimate', entityId: id, entityLabel: `${cur.estimate_no} ${cur.project_name}`, summary: `Deleted draft estimate ${cur.estimate_no}`, ip });
        return { removed: true };
    });
    await discardFiles(keys);
    return result;
}

// ---------------- lifecycle
// action -> { from: [...], to, admin?: only admin }
const ALLOWED_RULES = {
    submit: { from: ['draft', 'revision_requested'], to: 'submitted' },
    send: { from: ['submitted'], to: 'sent_to_client' },
    approve: { from: ['submitted', 'sent_to_client'], to: 'approved', admin: true },
    request_revision: { from: ['submitted', 'sent_to_client'], to: 'revision_requested', admin: true, note: true },
    reject: { from: ['submitted', 'sent_to_client'], to: 'rejected', admin: true, note: true },
    reopen: { from: ['rejected', 'revision_requested'], to: 'draft' },
    cancel: { from: ['draft', 'submitted', 'sent_to_client', 'approved', 'revision_requested', 'rejected'], to: 'cancelled', note: true },
};
const ALLOWED = {};
for (const [action, rule] of Object.entries(ALLOWED_RULES)) for (const from of rule.from) (ALLOWED[from] ??= {})[action] = rule;
const AUDIT_ACTION = { submitted: 'submitted', sent_to_client: 'status_changed', approved: 'approved', revision_requested: 'revision_requested', rejected: 'rejected', draft: 'reopened', cancelled: 'cancelled' };

async function changeStatus(db, actor, est, to, note, ip, { allowEmpty = false } = {}) {
    if (to === 'submitted' && !allowEmpty) {
        const n = (await db.query('SELECT COUNT(*)::int AS n FROM boq_items WHERE estimate_id = $1', [est.id])).rows[0].n;
        if (!n) throw bad(422, 'Add at least one BOQ item before submitting', 'EMPTY_BOQ');
    }
    const extra = to === 'approved' ? ', approved_by = $3, approved_at = clock_timestamp()' : '';
    await db.query(`UPDATE estimates SET status = $2${extra}, version = version + 1, updated_at = clock_timestamp() WHERE id = $1`, to === 'approved' ? [est.id, to, actor.id] : [est.id, to]);
    await db.query('INSERT INTO estimate_history (estimate_id, from_status, to_status, note, actor_id) VALUES ($1,$2,$3,$4,$5)', [est.id, est.status, to, note ?? null, actor.id]);
    await audit.record(db, { actor, module: 'estimates', action: AUDIT_ACTION[to] ?? 'status_changed', entityType: 'estimate', entityId: est.id, entityLabel: `${est.estimate_no} ${est.project_name}`, summary: `Estimate ${est.estimate_no}: ${est.status.replace(/_/g, ' ')} to ${to.replace(/_/g, ' ')}`, projectId: est.project_id, before: { status: est.status }, after: { status: to }, labels: LABELS, metadata: note ? { note: note.slice(0, 200) } : undefined, ip });
}

export async function transition(actor, id, action, body, ip) {
    const rule = ALLOWED_RULES[action];
    if (!rule) throw bad(404, 'Unknown action');
    need(actor, rule.admin ? canApprove : canEditEstimates, rule.admin ? 'Only an admin can do this' : 'Only an admin or project manager can do this');
    const note = v.text(body?.note, 'Note', { max: 2000 });
    if ((action === 'request_revision' || action === 'reject' || action === 'cancel') && !note) throw bad(400, 'A reason is required');
    return withTransaction(async (db) => {
        const est = await lockRow(db, id);
        if (est.archived_at) throw bad(409, 'Restore the estimate before changing its status', 'ARCHIVED');
        if (est.status === rule.to) return { changed: false, estimate: await loadEstimate(db, id) };
        if (!rule.from.includes(est.status)) throw bad(422, `A ${est.status.replace(/_/g, ' ')} estimate cannot be ${action.replace(/_/g, ' ')}ed`, 'INVALID_TRANSITION');
        if (action === 'send' || action === 'approve') {
            const r = await readinessReport(db, id, true);
            if (!r.ready) throw bad(422, `The estimate is not ready: ${r.blocking.length} problem${r.blocking.length === 1 ? '' : 's'} must be fixed first (${r.blocking[0].message})`, 'NOT_READY');
        }
        await changeStatus(db, actor, est, rule.to, note, ip);
        return { changed: true, estimate: await loadEstimate(db, id) };
    });
}

// ---------------- conversion to a project
export async function convert(actor, id, body, key, ip) {
    need(actor, canApprove, 'Only an admin can convert an estimate into a project');
    v.requireBody(body ?? {});
    const mode = body?.project_id ? 'link' : 'create';
    const proj = body?.project ?? {};
    return withTransaction(async (db) => {
        const est = await lockRow(db, id);
        if (est.status === 'converted') return { created: false, project_id: est.project_id, estimate: await loadEstimate(db, id) };
        if (est.status !== 'approved') throw bad(422, 'Only an approved estimate can be converted', 'NOT_APPROVED');
        const raw = await loadRaw(db, id);
        if (!raw.items.length) throw bad(422, 'The estimate has no BOQ items', 'EMPTY_BOQ');
        const t = { selling: 0, cost: 0, tax: 0 };
        for (const it of raw.items) { const p = priceItem(it); t.selling += p.selling; t.cost += p.cost; t.tax += p.tax; }
        const contract = fromPaise(t.selling + t.tax);
        if (!(contract > 0)) throw bad(422, 'The contract value is zero. Enter selling rates before converting.', 'ZERO_CONTRACT');
        let projectId; let createdProject = false; let budgetSet = true;
        if (mode === 'link') {
            projectId = v.id(Number(body.project_id), 'Project');
            const p = (await db.query('SELECT id, client_id, budget FROM projects WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [projectId])).rows[0];
            if (!p) throw bad(400, 'The selected project does not exist');
            if (p.client_id !== est.client_id) throw bad(422, 'That project belongs to a different client', 'PROJECT_CLIENT_MISMATCH');
            if ((await db.query("SELECT 1 FROM estimates WHERE project_id = $1 AND id <> $2 AND status <> 'cancelled'", [projectId, id])).rows[0]) throw bad(409, 'That project is already linked to another estimate', 'PROJECT_ALREADY_LINKED');
            // An existing contract value is never overwritten; only an empty (zero) budget receives the approved value.
            if (Number(p.budget) === 0) await db.query('UPDATE projects SET budget = $2, updated_at = clock_timestamp() WHERE id = $1', [projectId, contract]); else budgetSet = false;
        } else {
            const client = (await db.query('SELECT id, name FROM clients WHERE id = $1', [est.client_id])).rows[0];
            const name = v.text(proj.name ?? est.project_name, 'Project name', { max: 200, required: true });
            const start = v.date(proj.planned_start, 'Planned start') ?? null; const end = v.date(proj.planned_end, 'Planned end') ?? null;
            v.dateRange(start, end, 'Planned end');
            let engineer = null;
            if (proj.site_engineer_id) { engineer = await projectModel.findActiveEngineer(db, v.id(Number(proj.site_engineer_id), 'Site engineer')); if (!engineer) throw bad(400, 'Choose an active Site Engineer'); }
            const requestKey = v.requestKey(key);
            projectId = (await db.query(`INSERT INTO projects (name, client_id, client_name, site_engineer_id, site_engineer, location, budget, planned_start, planned_end, status, stage, description, created_by, updated_by, client_request_id)
                                         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'Planning','No Phases',$10,$11,$11,$12) RETURNING id`,
                [name, client.id, client.name, engineer?.id ?? null, engineer?.name ?? null, v.text(proj.location, 'Location', { max: 255 }) ?? null, contract, start, end, `Created from estimate ${est.estimate_no}`, actor.id, requestKey ?? null])).rows[0].id;
            await reconcileProject(db, projectId);
            createdProject = true;
        }
        // Freeze: the approved values are copied into baseline_* and never overwritten; only approved revisions change the live values afterwards.
        await db.query('UPDATE boq_items SET baseline_quantity = quantity, baseline_selling_rate = selling_rate, baseline_cost_rate = cost_rate WHERE estimate_id = $1', [id]);
        await db.query(`UPDATE estimates SET status = 'converted', project_id = $2, frozen_at = clock_timestamp(), converted_at = clock_timestamp(), converted_by = $3,
                                              baseline_quoted = $4, baseline_tax = $5, baseline_cost = $6, version = version + 1, updated_at = clock_timestamp() WHERE id = $1`, [id, projectId, actor.id, fromPaise(t.selling), fromPaise(t.tax), fromPaise(t.cost)]);
        await db.query("INSERT INTO estimate_history (estimate_id, from_status, to_status, note, actor_id) VALUES ($1,'approved','converted',$2,$3)", [id, createdProject ? 'Project created' : 'Linked to existing project', actor.id]);
        const label = `${est.estimate_no} ${est.project_name}`;
        await audit.record(db, { actor, module: 'estimates', action: 'converted', entityType: 'estimate', entityId: id, entityLabel: label, summary: `Converted estimate ${est.estimate_no} into ${createdProject ? 'a new' : 'an existing'} project`, projectId, before: { status: 'approved' }, after: { status: 'converted', project_id: projectId }, labels: { status: 'Status', project_id: 'Linked project' }, metadata: { contract_value: contract, budget_set: budgetSet }, ip });
        await audit.record(db, { actor, module: 'estimates', action: 'frozen', entityType: 'estimate', entityId: id, entityLabel: label, summary: `Froze the BOQ baseline of ${est.estimate_no}`, projectId, metadata: { quoted_total: fromPaise(t.selling), tax_total: fromPaise(t.tax) }, ip });
        return { created: true, project_created: createdProject, budget_set: budgetSet, project_id: projectId, contract_value: contract, estimate: await loadEstimate(db, id) };
    });
}

// ---------------- client-facing quotation document (never contains cost rates, cost amounts or margins)
export async function quotationDocument(user, id) {
    need(user, canReadEstimates, 'You do not have access to estimates');
    const est = await loadEstimate(pool, id);
    const tree = buildTree(await loadRaw(pool, id), { withCost: false });
    const client = (await pool.query('SELECT name, company, email, phone, address FROM clients WHERE id = $1', [est.client_id])).rows[0];
    const company = await getCompany();
    const schedule = await getSchedule(user, id);
    // Strip every internal field explicitly so nothing can leak through a future column.
    const safeItems = (items) => items.map((i) => ({ item_code: i.item_code, description: i.description, specification: i.specification, unit: i.unit, quantity: i.quantity, selling_rate: i.selling_rate, tax_rate: i.tax_rate, selling_amount: i.selling_amount, tax_amount: i.tax_amount }));
    return {
        estimate: { estimate_no: est.estimate_no, estimate_date: est.estimate_date, project_name: est.project_name, category_name: est.category_name, phase_label: est.phase_label, status: est.status, terms: est.terms, notes: est.notes },
        company: { name: company.legal_name, address: [company.address, company.city, company.state, company.postal_code].filter(Boolean).join(', '), phone: company.phone, email: company.email, gstin: company.gstin },
        client,
        groups: tree.groups.map((g) => ({ name: g.name, totals: { quoted_total: g.totals.quoted_total, tax_total: g.totals.tax_total, grand_total: g.totals.grand_total }, scopes: g.scopes.map((s) => ({ title: s.title, description: s.description, specifications: s.specifications, inclusions: s.inclusions, exclusions: s.exclusions, assumptions: s.assumptions, totals: { quoted_total: s.totals.quoted_total }, items: safeItems(s.items) })) })),
        totals: { quoted_total: tree.totals.quoted_total, tax_total: tree.totals.tax_total, grand_total: tree.totals.grand_total },
        payment_schedule: schedule.items.map((m) => ({ title: m.title, amount: m.amount, percent: m.percent, due_date: m.due_date, due_condition: m.due_condition, phase_label: m.phase_label })),
    };
}
const inr = (n) => Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export async function quotationPdf(user, id) {
    const doc = await quotationDocument(user, id);
    const head = [doc.company.name ?? '(company name not set)', doc.company.address, [doc.company.phone, doc.company.email].filter(Boolean).join(' | '), doc.company.gstin ? `GSTIN: ${doc.company.gstin}` : ''].filter(Boolean);
    const sections = [
        { heading: 'Quotation', lines: [`Quotation no: ${doc.estimate.estimate_no}`, `Date: ${doc.estimate.estimate_date}`, `Project: ${doc.estimate.project_name}`, doc.estimate.category_name && `Category: ${doc.estimate.category_name}`].filter(Boolean) },
        { heading: 'Client', lines: [doc.client.name, doc.client.company, doc.client.address, [doc.client.phone, doc.client.email].filter(Boolean).join(' | ')].filter(Boolean) },
    ];
    for (const g of doc.groups) for (const s of g.scopes) {
        sections.push({ heading: `${g.name} - ${s.title}`, lines: [s.description, s.specifications && `Specifications: ${s.specifications}`].filter(Boolean).flatMap((l) => String(l).split(/\r?\n/)),
            table: { columns: [{ title: '#', width: 1 }, { title: 'Description', width: 6 }, { title: 'Unit', width: 1.4 }, { title: 'Qty', width: 1.6, align: 'right' }, { title: 'Rate', width: 2.2, align: 'right' }, { title: 'Tax %', width: 1.2, align: 'right' }, { title: 'Amount', width: 2.6, align: 'right' }],
                rows: s.items.map((i, n) => [String(n + 1), i.description, i.unit, String(i.quantity), inr(i.selling_rate), String(i.tax_rate), inr(i.selling_amount)]) } });
    }
    sections.push({ heading: 'Summary', lines: [`Quoted total (before tax): Rs. ${inr(doc.totals.quoted_total)}`, `Tax: Rs. ${inr(doc.totals.tax_total)}`, `Grand total: Rs. ${inr(doc.totals.grand_total)}`] });
    const scoped = doc.groups.flatMap((g) => g.scopes).filter((s) => s.inclusions || s.exclusions || s.assumptions);
    if (scoped.length) sections.push({ heading: 'Scope of work', lines: scoped.flatMap((s) => [s.title, s.inclusions && `Inclusions: ${s.inclusions}`, s.exclusions && `Exclusions: ${s.exclusions}`, s.assumptions && `Assumptions: ${s.assumptions}`].filter(Boolean)).flatMap((l) => String(l).split(/\r?\n/)) });
    if (doc.payment_schedule.length) sections.push({ heading: 'Payment schedule', table: { columns: [{ title: '#', width: 1 }, { title: 'Milestone', width: 6 }, { title: 'Due', width: 3 }, { title: 'Amount', width: 2.6, align: 'right' }], rows: doc.payment_schedule.map((m, n) => [String(n + 1), m.title + (m.percent ? ` (${m.percent}%)` : ''), m.due_date ?? m.due_condition ?? '-', inr(m.amount)]) } });
    if (doc.estimate.terms || doc.estimate.notes) sections.push({ heading: 'Terms and conditions', lines: [doc.estimate.terms, doc.estimate.notes].filter(Boolean).flatMap((l) => String(l).split(/\r?\n/)) });
    return { buffer: buildPdf({ title: 'QUOTATION', subtitle: head, sections, logo: await companyLogoForPdf(await getCompany()) }), filename: `${doc.estimate.estimate_no}.pdf` };
}

// ---------------- drawing attachments
const DRAWINGS = ['pdf', 'jpg', 'jpeg', 'png', 'webp'];
export async function addAttachment(actor, id, file, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can attach drawings');
    const info = inspectUpload(file, DRAWINGS);
    const key = await saveFile(id, 'drawings', file.buffer, info.ext, 'estimates');
    try {
        return await withTransaction(async (db) => {
            const est = await lockRow(db, id);
            const n = (await db.query('SELECT COUNT(*)::int AS n FROM estimate_attachments WHERE estimate_id = $1', [id])).rows[0].n;
            if (n >= 10) throw bad(422, 'An estimate can have at most 10 drawings');
            const row = (await db.query('INSERT INTO estimate_attachments (estimate_id, file_name, storage_key, mime, size_bytes, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, file_name, mime, size_bytes, created_at', [id, info.name, key, info.mime, info.size, actor.id])).rows[0];
            await audit.record(db, { actor, module: 'estimates', action: 'uploaded', entityType: 'estimate_attachment', entityId: row.id, entityLabel: info.name, summary: `Attached drawing ${info.name} to ${est.estimate_no}`, projectId: est.project_id, ip });
            return { attachment: row };
        });
    } catch (e) { await discardFiles([key]); throw e; }
}
export async function attachmentFile(user, id, attachmentId) {
    need(user, canReadEstimates, 'You do not have access to estimates');
    const a = (await pool.query('SELECT file_name, storage_key, mime FROM estimate_attachments WHERE id = $1 AND estimate_id = $2', [attachmentId, id])).rows[0];
    if (!a) throw bad(404, 'Drawing not found');
    const { stream, size } = await openFile(a.storage_key);
    return { stream, size, name: a.file_name, mime: a.mime, inline: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(a.mime) };
}
export async function removeAttachment(actor, id, attachmentId, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can remove drawings');
    let key;
    const out = await withTransaction(async (db) => {
        const est = await lockRow(db, id);
        const a = (await db.query('DELETE FROM estimate_attachments WHERE id = $1 AND estimate_id = $2 RETURNING file_name, storage_key', [attachmentId, id])).rows[0];
        if (!a) throw bad(404, 'Drawing not found');
        key = a.storage_key;
        await audit.record(db, { actor, module: 'estimates', action: 'deleted', entityType: 'estimate_attachment', entityId: attachmentId, entityLabel: a.file_name, summary: `Removed drawing ${a.file_name} from ${est.estimate_no}`, ip });
        return { removed: true };
    });
    await discardFiles([key]);
    return out;
}

export async function options(user) {
    need(user, canReadEstimates, 'You do not have access to estimates');
    const [clients, categories, templates] = await Promise.all([
        pool.query("SELECT id, name, company FROM clients WHERE status = 'Active' ORDER BY lower(name) LIMIT 1000"),
        pool.query("SELECT id, name FROM estimate_categories WHERE status = 'active' ORDER BY lower(name)"),
        pool.query("SELECT * FROM boq_templates WHERE status = 'active' ORDER BY is_builtin DESC, lower(name)"),
    ]);
    return { clients: clients.rows, categories: categories.rows, templates: templates.rows.map((t) => presentTemplate(t, user, false)), units: UNITS, statuses: STATUSES };
}
