import pool from '../config/db.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import { canEditEstimates, canReadEstimates, canSeeCost, require as need } from './estimateAccess.js';
import { loadRaw, itemFields, unitOf } from './boqService.js';
import { parseTemplateCsv, templateToCsv } from './boqTemplateCsv.js';
import * as projectModel from '../models/projectModel.js';
import * as audit from './auditService.js';
import * as v from './projectValidation.js';

// BOQ Setup Library. A template is a JSONB tree {groups:[{name, scopes:[{title, ..., items:[{...}]}]}]}. USING a template copies the tree into
// the new estimate (insertTree) - there is no foreign key back, so later template edits never change an estimate that already used it.
// One built-in template (models/builtinTemplates.js) is seeded idempotently at startup and is PROTECTED here on the server: it can be viewed, used,
// copied and exported, never edited, archived or deleted. Custom templates are fully editable. Reference rates are optional and visible only to roles that may see cost.

const bad = (status, message, code) => new HttpError(status, message, code);
const LIMITS = { groups: 50, scopes: 100, items: 1000 };
const TEXT = ['description', 'specifications', 'inclusions', 'exclusions', 'assumptions', 'notes'];

/** Validates a template tree and returns a clean copy (unknown keys dropped). */
export function cleanTree(raw, { requireItems = false } = {}) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.groups)) throw bad(400, 'Template data must contain a list of groups');
    if (raw.groups.length > LIMITS.groups) throw bad(400, `A template can have at most ${LIMITS.groups} groups`);
    let scopes = 0; let items = 0;
    const seenCodes = new Set();
    const groups = raw.groups.map((g, gi) => {
        const name = v.text(g?.name, `Group ${gi + 1} name`, { max: 150, required: true });
        if (!Array.isArray(g.scopes ?? [])) throw bad(400, `Group ${name}: scopes must be a list`);
        return { name, scopes: (g.scopes ?? []).map((s, si) => {
            scopes += 1;
            if (scopes > LIMITS.scopes) throw bad(400, `A template can have at most ${LIMITS.scopes} scopes`);
            const scope = { title: v.text(s?.title, `Scope ${si + 1} title in ${name}`, { max: 200, required: true }) };
            for (const k of TEXT) if (s[k] !== undefined && s[k] !== null && s[k] !== '') scope[k] = v.text(s[k], k, { max: 4000 });
            scope.items = (s.items ?? []).map((it, ii) => {
                items += 1;
                if (items > LIMITS.items) throw bad(400, `A template can have at most ${LIMITS.items} items`);
                const src = { ...it };
                for (const k of ['quantity', 'selling_rate', 'cost_rate']) if (src[k] === null || src[k] === undefined || src[k] === '') src[k] = 0;
                const f = itemFields(src);
                if (f.item_code) {
                    const k = f.item_code.toLowerCase();
                    if (seenCodes.has(k)) throw bad(400, `Item code ${f.item_code} is used more than once in this template`, 'DUPLICATE_ITEM_CODE');
                    seenCodes.add(k);
                }
                return { item_code: f.item_code ?? undefined, description: f.description, specification: f.specification ?? undefined, unit: f.unit, quantity: f.quantity, selling_rate: f.selling_rate, cost_rate: f.cost_rate, tax_rate: f.tax_rate, work_type: f.work_type ?? undefined, covers_codes: f.covers_codes ?? undefined, _n: ii };
            }).map(({ _n, ...rest }) => rest);
            return scope;
        }) };
    });
    if (requireItems && items === 0) throw bad(400, 'The template has no items');
    return { groups };
}

/** Copies a template tree into an estimate (inside the caller's transaction). */
export async function insertTree(db, estimateId, tree, { quantities = true, rates = true } = {}) {
    let gp = 0;
    for (const g of tree.groups) {
        const gid = (await db.query('INSERT INTO boq_groups (estimate_id, name, position) VALUES ($1,$2,$3) RETURNING id', [estimateId, g.name, (gp += 1)])).rows[0].id;
        let sp = 0;
        for (const s of g.scopes) {
            const sid = (await db.query(`INSERT INTO boq_scopes (estimate_id, group_id, title, description, specifications, inclusions, exclusions, assumptions, notes, position)
                                        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [estimateId, gid, s.title, s.description ?? null, s.specifications ?? null, s.inclusions ?? null, s.exclusions ?? null, s.assumptions ?? null, s.notes ?? null, (sp += 1)])).rows[0].id;
            let ip = 0;
            for (const it of s.items) {
                const q = quantities ? it.quantity : 0; const sr = rates ? it.selling_rate : 0; const cr = rates ? it.cost_rate : 0;
                // A figure of 0 in a template means "not priced yet": the item is flagged until the user enters it (a typed 0 then confirms it).
                await db.query(`INSERT INTO boq_items (estimate_id, scope_id, item_code, description, specification, unit, quantity, selling_rate, cost_rate, tax_rate, position,
                                                       needs_quantity, needs_selling, needs_cost, work_type, covers_codes)
                                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
                [estimateId, sid, it.item_code ?? null, it.description, it.specification ?? null, it.unit, q, sr, cr, rates ? (it.tax_rate ?? 0) : 0, (ip += 1), !(q > 0), !(sr > 0), !(cr > 0), it.work_type ?? null, it.covers_codes ?? null]);
            }
        }
    }
}

const nameKey = (name) => name.toLowerCase().replace(/\s+/g, ' ');
const walk = (data) => data.groups.flatMap((g) => g.scopes.flatMap((sc) => sc.items));
const stats = (data) => {
    const all = walk(data);
    const needs = all.filter((i) => !(i.quantity > 0) || !(i.selling_rate > 0) || !(i.cost_rate > 0)).length;
    return { groups: data.groups.length, scopes: data.groups.reduce((n, g) => n + g.scopes.length, 0), items: all.length, items_needing_pricing: needs, pricing_status: all.length === 0 ? 'Empty' : needs ? 'Needs Pricing' : 'Priced', work_categories: data.groups.map((g) => g.name) };
};
const hideRates = (data) => ({ groups: data.groups.map((g) => ({ ...g, scopes: g.scopes.map((s) => ({ ...s, items: s.items.map(({ cost_rate: _c, ...rest }) => rest) })) })) });
export const presentTemplate = (row, user, full) => {
    const data = canSeeCost(user) ? row.data : hideRates(row.data);
    return { id: row.id, name: row.name, description: row.description, category: row.category, is_builtin: row.is_builtin, type: row.is_builtin ? 'Built-in' : 'Custom', status: row.status, version: row.version, updated_at: row.updated_at, ...stats(row.data), ...(full ? { data } : {}) };
};
const present = presentTemplate;
const PROTECTED = 'The built-in template is protected. Make a copy to customize it.';
const protectedCheck = (row) => { if (row.is_builtin) throw bad(403, PROTECTED, 'BUILTIN_PROTECTED'); };

export async function list(user, query = {}) {
    need(user, canReadEstimates, 'You do not have access to estimates');
    const where = []; const p = [];
    if (query.status) { p.push(v.oneOf(query.status, 'Status', ['active', 'archived'])); where.push(`status = $${p.length}`); }
    if (query.type) { p.push(v.oneOf(query.type, 'Type', ['builtin', 'custom']) === 'builtin'); where.push(`is_builtin = $${p.length}`); }
    if (query.search) { p.push(`%${projectModel.escapeLike(String(query.search))}%`); where.push(`(name ILIKE $${p.length} OR description ILIKE $${p.length} OR category ILIKE $${p.length})`); }
    const rows = (await pool.query(`SELECT * FROM boq_templates ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY is_builtin DESC, lower(name) LIMIT 500`, p)).rows;
    return { templates: rows.map((r) => present(r, user, false)), can_edit: canEditEstimates(user) };
}
export async function getOne(user, id) {
    need(user, canReadEstimates, 'You do not have access to estimates');
    const row = (await pool.query('SELECT * FROM boq_templates WHERE id = $1', [id])).rows[0];
    if (!row) throw bad(404, 'Template not found');
    return { template: present(row, user, true) };
}

async function insertTemplate(db, actor, { name, description, data, category }, ip, action = 'created', summary) {
    try {
        const row = (await db.query('INSERT INTO boq_templates (name, name_key, description, data, created_by, category) VALUES ($1,$2,$3,$4::jsonb,$5,$6) RETURNING *', [name, nameKey(name), description ?? null, JSON.stringify(data), actor.id, category ?? null])).rows[0];
        await audit.record(db, { actor, module: 'estimates', action, entityType: 'boq_template', entityId: row.id, entityLabel: name, summary: summary ?? `Created BOQ template ${name}`, after: { name, ...stats(data) }, labels: { name: 'Name', groups: 'Groups', scopes: 'Scopes', items: 'Items' }, ip });
        return row;
    } catch (e) {
        if (e.code === '23505') throw bad(409, 'A template with this name already exists', 'DUPLICATE_NAME');
        throw e;
    }
}
export async function create(actor, body, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can manage templates');
    v.requireBody(body);
    const name = v.text(body.name, 'Name', { max: 150, required: true });
    const data = cleanTree(body.data ?? { groups: [] });
    const row = await withTransaction((db) => insertTemplate(db, actor, { name, description: v.text(body.description, 'Description', { max: 2000 }), data, category: v.text(body.category, 'Category', { max: 100 }) }, ip));
    return { template: present(row, actor, true) };
}
export async function update(actor, id, body, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can manage templates');
    v.requireBody(body);
    return withTransaction(async (db) => {
        const cur = (await db.query('SELECT * FROM boq_templates WHERE id = $1 FOR UPDATE', [id])).rows[0];
        if (!cur) throw bad(404, 'Template not found');
        protectedCheck(cur);
        const expected = v.version(body);
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        const name = body.name !== undefined ? v.text(body.name, 'Name', { max: 150, required: true }) : cur.name;
        const description = body.description !== undefined ? v.text(body.description, 'Description', { max: 2000 }) ?? null : cur.description;
        const data = body.data !== undefined ? cleanTree(body.data) : cur.data;
        const category = body.category !== undefined ? v.text(body.category, 'Category', { max: 100 }) ?? null : cur.category;
        try {
            await db.query('UPDATE boq_templates SET name = $2, name_key = $3, description = $4, data = $5::jsonb, category = $6, version = version + 1, updated_at = clock_timestamp() WHERE id = $1', [id, name, nameKey(name), description, JSON.stringify(data), category]);
        } catch (e) { if (e.code === '23505') throw bad(409, 'A template with this name already exists', 'DUPLICATE_NAME'); throw e; }
        await audit.record(db, { actor, module: 'estimates', action: 'updated', entityType: 'boq_template', entityId: id, entityLabel: name, summary: `Updated BOQ template ${name}`, before: { name: cur.name, ...stats(cur.data) }, after: { name, ...stats(data) }, labels: { name: 'Name', groups: 'Groups', scopes: 'Scopes', items: 'Items' }, ip });
        return { template: present((await db.query('SELECT * FROM boq_templates WHERE id = $1', [id])).rows[0], actor, true) };
    });
}
export async function copy(actor, id, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can manage templates');
    return withTransaction(async (db) => {
        const src = (await db.query('SELECT * FROM boq_templates WHERE id = $1', [id])).rows[0];
        if (!src) throw bad(404, 'Template not found');
        let name = `${src.name} (copy)`; let n = 1;
        while ((await db.query('SELECT 1 FROM boq_templates WHERE name_key = $1', [nameKey(name)])).rows[0]) { n += 1; name = `${src.name} (copy ${n})`; }
        const row = await insertTemplate(db, actor, { name: name.slice(0, 150), description: src.description, data: JSON.parse(JSON.stringify(src.data)), category: src.category }, ip, 'created', `Copied BOQ template ${src.name}`);
        return { template: present(row, actor, true) };
    });
}
export async function setStatus(actor, id, status, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can manage templates');
    return withTransaction(async (db) => {
        const cur = (await db.query('SELECT name, status, is_builtin FROM boq_templates WHERE id = $1 FOR UPDATE', [id])).rows[0];
        if (!cur) throw bad(404, 'Template not found');
        protectedCheck(cur);
        if (cur.status === status) return { changed: false };
        await db.query('UPDATE boq_templates SET status = $2, version = version + 1, updated_at = clock_timestamp() WHERE id = $1', [id, status]);
        await audit.record(db, { actor, module: 'estimates', action: status === 'archived' ? 'archived' : 'restored', entityType: 'boq_template', entityId: id, entityLabel: cur.name, summary: `${status === 'archived' ? 'Archived' : 'Restored'} BOQ template ${cur.name}`, before: { status: cur.status }, after: { status }, labels: { status: 'Status' }, ip });
        return { changed: true };
    });
}
export async function remove(actor, id, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can manage templates');
    return withTransaction(async (db) => {
        const cur = (await db.query('DELETE FROM boq_templates WHERE id = $1 AND NOT is_builtin RETURNING name', [id])).rows[0];
        if (!cur) {
            const exists = (await db.query('SELECT is_builtin FROM boq_templates WHERE id = $1', [id])).rows[0];
            if (exists?.is_builtin) throw bad(403, PROTECTED, 'BUILTIN_PROTECTED');
            throw bad(404, 'Template not found');
        }
        // Estimates created from a template hold their own copies, so deleting the template cannot affect them.
        await audit.record(db, { actor, module: 'estimates', action: 'deleted', entityType: 'boq_template', entityId: id, entityLabel: cur.name, summary: `Deleted BOQ template ${cur.name}`, ip });
        return { removed: true };
    });
}
export async function exportOne(actor, id, ip) {
    const { template } = await getOne(actor, id);
    await audit.record(null, { actor, module: 'estimates', action: 'exported', entityType: 'boq_template', entityId: id, entityLabel: template.name, summary: `Exported BOQ template ${template.name}`, ip });
    return { format: 'ranco-boq-template', version: 1, name: template.name, description: template.description, category: template.category, data: template.data };
}
export async function exportCsv(actor, id, ip) {
    const { template } = await getOne(actor, id);
    await audit.record(null, { actor, module: 'estimates', action: 'exported', entityType: 'boq_template', entityId: id, entityLabel: template.name, summary: `Exported BOQ template ${template.name} as CSV`, ip });
    return { name: template.name, csv: templateToCsv(template.data, { withCost: canSeeCost(actor) }) };
}
const IMPORT_MAX_BYTES = 1024 * 1024;
/** Validates an import (JSON export or CSV text) without saving anything. Returns the summary and every problem found. */
export async function previewImport(actor, body) {
    need(actor, canEditEstimates, 'Only an admin or project manager can manage templates');
    v.requireBody(body);
    const parsed = parseImport(body);
    if (parsed.errors.length) return { ok: false, errors: parsed.errors, summary: null };
    let data;
    try { data = cleanTree(parsed.data); } catch (e) { return { ok: false, errors: [{ row: null, message: e.message }], summary: null }; }
    const clash = (await pool.query('SELECT 1 FROM boq_templates WHERE name_key = $1', [nameKey(parsed.name)])).rows[0];
    return { ok: !clash, errors: clash ? [{ row: null, message: 'A template with this name already exists' }] : [], summary: { name: parsed.name, description: parsed.description, category: parsed.category, ...stats(data) } };
}
function parseImport(body) {
    if (body.format === 'ranco-boq-template' || body.format === 'vasantha-boq-template') { // the legacy format id stays importable
        if (JSON.stringify(body).length > IMPORT_MAX_BYTES) throw bad(413, 'The file is larger than 1 MB');
        let name; try { name = v.text(body.name, 'Name', { max: 150, required: true }); } catch (e) { return { errors: [{ row: null, message: e.message }] }; }
        return { errors: [], name, description: v.text(body.description, 'Description', { max: 2000 }), category: v.text(body.category, 'Category', { max: 100 }), data: body.data };
    }
    if (body.format === 'csv') {
        if (typeof body.csv !== 'string' || !body.csv.trim()) throw bad(400, 'The CSV file is empty');
        if (Buffer.byteLength(body.csv) > IMPORT_MAX_BYTES) throw bad(413, 'The file is larger than 1 MB');
        let name; try { name = v.text(body.name, 'Template name', { max: 150, required: true }); } catch (e) { return { errors: [{ row: null, message: e.message }] }; }
        const r = parseTemplateCsv(body.csv, { unitOf });
        return { errors: r.errors, name, description: v.text(body.description, 'Description', { max: 2000 }), category: v.text(body.category, 'Category', { max: 100 }), data: r.data };
    }
    throw bad(400, 'This file is not a BOQ template export or a CSV import');
}
export async function importOne(actor, body, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can manage templates');
    v.requireBody(body);
    const parsed = parseImport(body);
    if (parsed.errors.length) throw bad(400, `The file has ${parsed.errors.length} problem${parsed.errors.length === 1 ? '' : 's'}: ${parsed.errors[0].message}`, 'IMPORT_INVALID');
    const data = cleanTree(parsed.data, { requireItems: body.format === 'csv' });
    // One transaction: either the whole template is created or nothing is.
    const row = await withTransaction((db) => insertTemplate(db, actor, { name: parsed.name, description: parsed.description, category: parsed.category, data }, ip, 'imported', `Imported BOQ template ${parsed.name}`));
    return { template: present(row, actor, true), summary: stats(data) };
}
/** Saves the BOQ of an estimate as a new template (quantities and rates only when asked). */
export async function fromEstimate(actor, estimateId, body, ip) {
    need(actor, canEditEstimates, 'Only an admin or project manager can manage templates');
    v.requireBody(body);
    const name = v.text(body.name, 'Name', { max: 150, required: true });
    const withQty = body.include_quantities === true; const withRates = body.include_rates === true;
    const raw = await loadRaw(pool, estimateId);
    const est = (await pool.query('SELECT id FROM estimates WHERE id = $1', [estimateId])).rows[0];
    if (!est) throw bad(404, 'Estimate not found');
    const data = { groups: raw.groups.map((g) => ({ name: g.name, scopes: raw.scopes.filter((s) => s.group_id === g.id).map((s) => ({
        title: s.title, ...Object.fromEntries(['description', 'specifications', 'inclusions', 'exclusions', 'assumptions', 'notes'].filter((k) => s[k]).map((k) => [k, s[k]])),
        items: raw.items.filter((i) => i.scope_id === s.id).map((i) => ({ item_code: i.item_code ?? undefined, description: i.description, specification: i.specification ?? undefined, unit: unitOf(i.unit), quantity: withQty ? i.quantity : 0, selling_rate: withRates ? i.selling_rate : 0, cost_rate: withRates ? i.cost_rate : 0, tax_rate: withRates ? i.tax_rate : 0 })),
    })) })) };
    const row = await withTransaction((db) => insertTemplate(db, actor, { name, description: v.text(body.description, 'Description', { max: 2000 }), data: cleanTree(data), category: v.text(body.category, 'Category', { max: 100 }) }, ip));
    return { template: present(row, actor, true) };
}
