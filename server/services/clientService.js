import * as leadModel from '../models/leadModel.js';
import { STAGE_ORDER } from '../utils/leadConstants.js';
import pool from '../config/db.js';
import * as clientModel from '../models/clientModel.js';
import * as projectModel from '../models/projectModel.js';
import { isAbsent } from '../middleware/validateMiddleware.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import * as authModel from '../models/authModel.js';
import { canApprove, canManage, scopeEngineerId } from './projectAccess.js';
import { FIELD_PARSERS, cleanText } from './leadService.js';

export const CLIENT_STATUSES = Object.freeze(['Active', 'Inactive']);
export const CLIENT_TYPES = Object.freeze(['Individual', 'Company', 'Government', 'Other']);
export const CLIENT_ORIGINS = Object.freeze(['direct', 'lead_conversion', 'unknown']);

const matchOption = (value, options, label) => {
    const match = typeof value === 'string' ? options.find((o) => o.toLowerCase() === value.trim().toLowerCase()) : undefined;
    if (!match) throw new HttpError(400, `${label} must be one of: ${options.join(', ')}`);
    return match;
};

// Only these request properties ever reach the database; origin, created_by, source_lead_id and the like are never read.
const PARSERS = {
    name: (v) => cleanText(v, 150, 'Name', { required: true }),
    company: (v) => cleanText(v, 150, 'Company'),
    email: FIELD_PARSERS.email,
    phone: FIELD_PARSERS.phone,
    alternate_phone: (v) => FIELD_PARSERS.phone(v),
    address: (v) => cleanText(v, 255, 'Address'),
    city: (v) => cleanText(v, 100, 'City'),
    state: (v) => cleanText(v, 100, 'State'),
    postal_code: (v) => {
        const code = cleanText(v, 12, 'Postal code');
        if (code !== null && !/^[A-Za-z0-9][A-Za-z0-9 -]{2,11}$/.test(code)) throw new HttpError(400, 'Postal code is not valid');
        return code;
    },
    client_type: (v) => (isAbsent(v) ? null : matchOption(v, CLIENT_TYPES, 'Client type')),
    notes: (v) => cleanText(v, 5000, 'Notes'),
    status: (v) => (isAbsent(v) ? 'Active' : matchOption(v, CLIENT_STATUSES, 'Status')),
};
const FIELDS = Object.keys(PARSERS);
const CLIENT_LABELS = { name: 'Name', company: 'Company', email: 'Email', phone: 'Phone', alternate_phone: 'Alternative phone', address: 'Address', city: 'City', state: 'State', postal_code: 'Postal code', client_type: 'Client type', notes: 'Notes', status: 'Status' };

function parse(body, { partial }) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Request body must be a JSON object');
    const values = {};
    for (const field of FIELDS) {
        if (partial && !Object.hasOwn(body, field)) continue;
        values[field] = PARSERS[field](body[field]);
    }
    return values;
}

const notFound = () => new HttpError(404, 'Client not found');
const requireManager = (user) => {
    if (!canManage(user)) throw new HttpError(403, 'Only an admin or project manager can change clients');
};
const BUDGET_ROLES = ['admin', 'project_manager', 'accountant'];

export const getOptions = () => ({ statuses: CLIENT_STATUSES, types: CLIENT_TYPES, origins: CLIENT_ORIGINS });
export const getStatistics = () => clientModel.getStatistics(pool);

export async function listClients(filters, paging, user) {
    const result = await clientModel.listClients(pool, filters, paging);
    const billing = user && BUDGET_ROLES.includes(user.role) ? await clientModel.billingForClients(pool, result.clients.map((c) => c.id)) : null;
    return {
        clients: result.clients.map((c) => ({ ...c, active_project_count: (billing?.get(c.id)?.active_project_count) ?? null, billing: billing?.get(c.id) ?? null })),
        pagination: { page: paging.page, limit: paging.limit, total: result.total, pages: Math.max(1, Math.ceil(result.total / paging.limit)) },
    };
}

export async function getClient(id, user) {
    const client = await clientModel.getClient(pool, id);
    if (!client) throw notFound();
    const projects = await projectModel.listByClient(pool, id, { engineerId: scopeEngineerId(user) });
    const showBudget = BUDGET_ROLES.includes(user.role);
    return {
        client: { ...client, project_count: projects.length },
        billing: showBudget ? (await clientModel.billingForClients(pool, [id])).get(id) ?? null : null,
        projects: projects.map((p) => (showBudget ? p : { ...p, budget: null })),
        can_edit: canManage(user),
    };
}

export async function createClient(body, user, { requestId } = {}) {
    requireManager(user);
    const values = parse(body, { partial: false });
    if (requestId !== undefined && !/^[A-Za-z0-9_-]{8,80}$/.test(requestId)) throw new HttpError(400, 'Idempotency-Key must be 8-80 letters, digits, - or _');

    const attempt = () => withTransaction(async (db) => {
        if (requestId) {
            const existing = await db.query('SELECT id FROM clients WHERE created_by = $1 AND client_request_id = $2', [user.id, requestId]);
            if (existing.rows[0]) return { id: existing.rows[0].id, created: false };
        }
        const { rows } = await db.query(
            `INSERT INTO clients (name, company, email, phone, alternate_phone, address, city, state, postal_code, client_type, notes, status,
                                  origin, created_by, updated_by, client_request_id, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'direct',$13,$13,$14, clock_timestamp(), clock_timestamp())
             RETURNING id`,
            [values.name, values.company, values.email, values.phone, values.alternate_phone, values.address, values.city, values.state,
             values.postal_code, values.client_type, values.notes, values.status, user.id, requestId ?? null]
        );
        await authModel.recordAudit(db, { event: 'client_created', actorId: user.id, detail: { client_id: rows[0].id, origin: 'direct' }, ip: undefined, after: { name: values.name, company: values.company, status: values.status, client_type: values.client_type }, labels: CLIENT_LABELS });
        return { id: rows[0].id, created: true };
    });

    let outcome;
    try {
        outcome = await attempt();
    } catch (error) {
        if (requestId && error.code === '23505' && error.constraint === 'clients_request_uidx') {
            outcome = { id: (await pool.query('SELECT id FROM clients WHERE created_by = $1 AND client_request_id = $2', [user.id, requestId])).rows[0].id, created: false };
        } else throw error;
    }
    const client = await clientModel.getClient(pool, outcome.id);
    const possible = outcome.created ? await clientModel.findPossibleDuplicates(pool, { phone: values.phone, email: values.email, excludeId: outcome.id }) : [];
    return { client, created: outcome.created, possible_duplicates: possible };
}

export async function updateClient(id, body, user) {
    requireManager(user);
    const values = parse(body, { partial: true });
    let expectedVersion;
    if (!isAbsent(body.version)) {
        expectedVersion = Number(body.version);
        if (!Number.isInteger(expectedVersion) || expectedVersion < 1) throw new HttpError(400, 'Version is not valid');
    }
    if (Object.keys(values).length === 0) throw new HttpError(400, 'No editable fields were provided');

    await withTransaction(async (db) => {
        const current = await clientModel.lockClient(db, id);
        if (!current) throw notFound();
        if (expectedVersion !== undefined && expectedVersion !== current.version) {
            throw new HttpError(409, 'This client was changed by someone else. Reload it and try again.', 'STALE_CLIENT');
        }
        const changed = Object.keys(values).filter((f) => (current[f] ?? null) !== (values[f] ?? null));
        if (changed.length === 0) return;
        // Column names come from the PARSERS whitelist, never from the request.
        const sets = changed.map((field, index) => `${field} = $${index + 3}`);
        await db.query(
            `UPDATE clients SET ${sets.join(', ')}, updated_by = $1, updated_at = clock_timestamp(), version = version + 1 WHERE id = $2`,
            [user.id, id, ...changed.map((f) => values[f])]
        );
        await authModel.recordAudit(db, { event: 'client_updated', actorId: user.id, detail: { client_id: id, fields: changed }, before: Object.fromEntries(changed.map((f) => [f, current[f]])), after: Object.fromEntries(changed.map((f) => [f, values[f]])), labels: CLIENT_LABELS });
        // Projects keep a denormalised copy of the client's name for older screens; keep it in step.
        if (changed.includes('name')) await db.query('UPDATE projects SET client_name = $1 WHERE client_id = $2', [values.name, id]);
    });

    const client = await clientModel.getClient(pool, id);
    const possible = await clientModel.findPossibleDuplicates(pool, { phone: client.phone, email: client.email, excludeId: id });
    return { client, possible_duplicates: possible };
}

/**
 * Customer lifecycle: every lead at its CURRENT stage, read straight from the leads table (the authoritative pipeline). Nothing is copied
 * into clients, so a stage change made anywhere (Lead Management, Kanban, convert, lost, reopen) is what this returns next time.
 * A lead is "converted" when it still references its client (converted_client_id), even after it was reopened to an active stage.
 */
export async function lifecycle(filters, paging) {
    const [list, counts] = await Promise.all([leadModel.listLeads(pool, filters, paging), leadModel.stageCounts(pool, filters)]);
    const stageCountsFull = Object.fromEntries(STAGE_ORDER.map((stage) => [stage, counts[stage] ?? 0]));
    return {
        records: list.leads.map((l) => ({
            lead_id: l.id, client_id: l.converted_client_id ?? null, client_name: l.converted_client_name ?? null, client_deleted: Boolean(l.converted_client_deleted), record_type: l.converted_client_id ? 'converted' : 'prospect',
            is_converted: Boolean(l.converted_client_id), converted_at: l.converted_at, stage: l.stage, name: l.name, company: l.company, phone: l.phone, email: l.email,
            location: l.location, project_type: l.project_type, budget: l.budget, source: l.source, priority: l.priority, owner_name: l.owner_name, lost_reason: l.stage === 'lost' ? l.lost_reason : null,
            created_at: l.created_at,
        })),
        stage_counts: stageCountsFull,
        total_leads: Object.values(stageCountsFull).reduce((t, n) => t + n, 0),
        pagination: { page: paging.page, limit: paging.limit, total: list.total, pages: Math.max(1, Math.ceil(list.total / paging.limit)) },
    };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * Soft delete. The row, its id and every project, invoice, receipt, document and lead link stay exactly as they are; the client simply stops
 * being listed, counted or selectable. Admin only, decided here and not just in the UI. Deleting is refused while the client has unresolved
 * obligations (open projects, invoices with a balance due, draft invoices, unallocated advances). A second delete of the same client is a 404.
 */
export async function removeClient(id, actor, ip) {
    if (!canApprove(actor)) throw new HttpError(403, 'Only an admin can delete a client');
    await withTransaction(async (db) => {
        const target = await clientModel.lockClient(db, id);
        if (!target) throw notFound();
        const b = await clientModel.deletionBlockers(db, id);
        const reasons = [];
        if (b.open_projects) reasons.push(plural(b.open_projects, 'ongoing project', 'ongoing projects'));
        if (b.unpaid_invoices) reasons.push(plural(b.unpaid_invoices, 'invoice with a balance due', 'invoices with a balance due'));
        if (b.draft_invoices) reasons.push(plural(b.draft_invoices, 'draft invoice to issue or discard', 'draft invoices to issue or discard'));
        if (b.unallocated_receipts) reasons.push(plural(b.unallocated_receipts, 'unsettled client advance', 'unsettled client advances'));
        if (reasons.length) {
            throw new HttpError(409, `This client cannot be deleted because there are ongoing projects or outstanding financial obligations associated with this account (${reasons.join(', ')}).`, 'CLIENT_HAS_OBLIGATIONS');
        }
        await clientModel.markDeleted(db, id, actor.id);
        await authModel.recordAudit(db, { event: 'client_deleted', actorId: actor.id, targetId: null, detail: { client_id: id, origin: target.origin, source_lead_id: target.source_lead_id }, ip });
    });
    return { message: 'Client deleted successfully.', id };
}

/** The explicit, admin-only resolution for a deleted client (needed before its converted lead can be converted again). */
export async function restoreClient(id, actor, ip) {
    if (!canApprove(actor)) throw new HttpError(403, 'Only an admin can restore a client');
    await withTransaction(async (db) => {
        const target = await clientModel.lockAnyClient(db, id);
        if (!target) throw notFound();
        if (!target.deleted_at) throw new HttpError(409, 'This client is not deleted', 'NOT_DELETED');
        await clientModel.markRestored(db, id, actor.id);
        await authModel.recordAudit(db, { event: 'client_restored', actorId: actor.id, targetId: null, detail: { client_id: id }, ip });
    });
    return { client: await clientModel.getClient(pool, id), message: 'Client restored.' };
}
