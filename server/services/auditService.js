import pool from '../config/db.js';
import { env } from '../config/env.js';
import { ACTION_LABELS, AUDIT_MODULES, ENTITY_TYPES, LABEL_QUERIES, LEAD_ACTIONS, LEGACY_EVENTS } from '../config/auditCatalog.js';
import { HttpError } from '../utils/httpError.js';
import { cleanMetadata, diffFields } from '../utils/auditDiff.js';
import { currentRequest } from '../utils/requestContext.js';
import { notifyFromRecord } from './notificationService.js';

// Central, append-only business activity history.
//   record()        - explicit call from a service, inside the same transaction as the business change
//   recordLegacy()  - bridge used by authModel.recordAudit(), so every existing mutation lands here as well
//   recordLead()    - bridge used by the lead timeline writer
// The functions take the caller's db handle (a transaction client or the pool). When that handle is a transaction, the audit
// row commits or rolls back together with the business change. Nothing here ever updates or deletes audit rows.

const TZ = `'${env.businessTimeZone.replace(/'/g, "''")}'`;
const clip = (value, max) => (value === null || value === undefined ? null : String(value).slice(0, max));

async function actorSnapshot(db, actor, actorId) {
    const id = actor?.id ?? actorId ?? null;
    if (!id) return { id: null, role: null, name: null };
    if (actor?.role && actor?.name) return { id, role: actor.role, name: actor.name };
    const { rows } = await db.query('SELECT name, role FROM users WHERE id = $1', [id]);
    return { id, role: actor?.role ?? rows[0]?.role ?? null, name: actor?.name ?? rows[0]?.name ?? null };
}

async function labelFor(db, entityType, entityId) {
    const fallback = `${ENTITY_TYPES[entityType] ?? entityType}${entityId ? ` #${entityId}` : ''}`;
    const query = LABEL_QUERIES[entityType];
    if (!query || !entityId || !/^\d{1,10}$/.test(String(entityId))) return fallback;
    const { rows } = await db.query(query, [Number(entityId)]);
    return rows[0]?.label ? String(rows[0].label).slice(0, 200) : fallback;
}

/** Records one event (and its field changes). Returns { id } or { duplicate: true } when the dedupe key was already used. */
export async function record(db, spec) {
    const handle = db ?? pool;
    const {
        actor, actorId, module, action, entityType, entityId = null, entityLabel, projectId = null, summary, before, after, changes,
        labels, source, metadata, dedupeKey, ip, dropActor = false,
    } = spec;
    if (!AUDIT_MODULES[module]) throw new Error(`Unknown audit module "${module}"`);
    const who = dropActor ? { id: null, role: null, name: null } : await actorSnapshot(handle, actor, actorId);
    const id = entityId === null || entityId === undefined ? null : String(entityId);
    const label = entityLabel ?? await labelFor(handle, entityType, id);
    const text = String(summary ?? `${ACTION_LABELS[action] ?? action} ${label}`).replace(/\{label\}/g, label).slice(0, 400);
    const ctx = currentRequest();
    const list = changes ?? diffFields(before, after, { labels });
    const { rows } = await handle.query(
        `INSERT INTO audit_events (actor_user_id, actor_role, actor_name, module_key, action_type, entity_type, entity_id, entity_label, project_id,
                                   summary, source, request_id, correlation_id, dedupe_key, metadata, ip)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16)
         ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
         RETURNING id`,
        [who.id, who.role, clip(who.name, 150), module, action, entityType, id, clip(label, 200), projectId ?? null, text,
         source ?? (who.id ? 'user' : 'system'), clip(ctx.requestId, 80), clip(ctx.correlationId, 80), clip(dedupeKey, 160),
         JSON.stringify(cleanMetadata(metadata ?? {})), clip(ip ?? ctx.ip, 64)]
    );
    if (!rows[0]) return { duplicate: true };
    for (const change of list) {
        await handle.query(
            'INSERT INTO audit_changes (audit_event_id, field_name, field_label, previous_value, updated_value) VALUES ($1,$2,$3,$4,$5)',
            [rows[0].id, clip(change.field, 80), clip(change.label, 120), change.previous, change.updated]
        );
    }
    // Legacy event names are turned into notices by authModel; everything recorded directly is handled here.
    if (!spec.legacy) await notifyFromRecord(handle, { module, action, entityType, entityId: id, actorId: who.id, auditId: Number(rows[0].id) });
    return { id: rows[0].id };
}

const numeric = (v) => (v !== null && v !== undefined && /^\d{1,10}$/.test(String(v)) ? Number(v) : null);

/** Bridge for authModel.recordAudit(): maps an existing event name onto the central trail. Unknown events are ignored. */
export async function recordLegacy(db, { event, actorId = null, targetId = null, detail = {}, ip = null, before, after, changes, labels }) {
    const m = LEGACY_EVENTS[event];
    if (!m) return null;
    const ctx = { detail: detail ?? {}, targetId, actorId };
    const metadata = {};
    for (const key of m.safeDetail ?? []) if (detail?.[key] !== undefined) metadata[key] = detail[key];
    let list = changes;
    if (!list && m.change && detail) {
        const previous = detail[m.change.previous];
        const updated = detail[m.change.updated];
        if (previous !== undefined || updated !== undefined) list = [{ field: m.change.field, label: m.change.field[0].toUpperCase() + m.change.field.slice(1), previous: previous === null || previous === undefined ? null : String(previous), updated: updated === null || updated === undefined ? null : String(updated) }];
    }
    return record(db, {
        legacy: true, actorId, module: m.module, action: m.action, entityType: m.entity, entityId: m.id(ctx), entityLabel: m.label ?? (m.safeDetail?.includes('name') ? detail?.name : undefined),
        projectId: numeric(detail?.project_id), summary: m.phrase, before, after, changes: list, labels, source: m.source, metadata, ip, dropActor: m.dropActor,
    });
}

/** Bridge for the lead timeline writer (leadActivityModel.insertActivity). */
export async function recordLead(db, { leadId, eventType, title, previous, next, metadata, actor, audit }) {
    const mapped = LEAD_ACTIONS[eventType];
    if (!mapped) return null;
    const [action, phrase] = mapped;
    let changes;
    if (audit?.before || audit?.after) changes = diffFields(audit.before, audit.after, { labels: audit.labels });
    else if (previous !== undefined && previous !== null || next !== undefined && next !== null) {
        const field = { stage_changed: 'stage', lost: 'stage', reopened: 'stage', owner_changed: 'owner', priority_changed: 'priority' }[eventType] ?? 'value';
        changes = [{ field, label: field[0].toUpperCase() + field.slice(1), previous: previous === undefined ? null : previous, updated: next === undefined ? null : String(next) }];
    }
    const publicSource = !actor?.id && ['created'].includes(eventType);
    return record(db, {
        actor, module: 'leads', action, entityType: 'lead', entityId: leadId, summary: eventType === 'activity' && title ? `Logged an activity on lead {label}: ${title}` : phrase,
        changes, metadata: eventType === 'created' ? { source: metadata?.source } : eventType === 'activity' ? { activity_type: metadata?.activity_type } : undefined,
        source: actor?.id ? 'user' : publicSource ? 'public' : 'system',
    });
}

/* --------------------------------- reading --------------------------------- */

const ROLE_VALUES = ['admin', 'project_manager', 'site_engineer', 'accountant', 'procurement_officer', 'client', 'vendor'];
const SELECT = `
    SELECT e.id, e.created_at, e.actor_user_id, e.actor_role, e.actor_name, e.module_key, e.action_type, e.entity_type, e.entity_id, e.entity_label,
           e.project_id, e.summary, e.source, e.request_id, e.correlation_id, e.metadata, e.ip,
           (SELECT p.name FROM projects p WHERE p.id = e.project_id) AS project_name,
           COALESCE((SELECT json_agg(json_build_object('field', c.field_name, 'label', c.field_label, 'previous', c.previous_value, 'updated', c.updated_value) ORDER BY c.id)
                       FROM audit_changes c WHERE c.audit_event_id = e.id), '[]'::json) AS changes
    FROM audit_events e`;

const bad = (message) => new HttpError(400, message);
const escapeLike = (value) => value.replace(/[\\%_]/g, '\\$&');
const validDate = (value, label) => {
    if (value === undefined || value === '') return null;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) throw bad(`${label} must be a date (YYYY-MM-DD)`);
    return value;
};
const text = (value, label, max = 100) => {
    if (value === undefined || value === '') return null;
    if (typeof value !== 'string') throw bad(`${label} is not valid`);
    const t = value.trim();
    if (t.length > max) throw bad(`${label} is too long`);
    return t || null;
};
const intId = (value, label) => {
    const t = text(value, label, 12);
    if (t === null) return null;
    if (!/^\d{1,10}$/.test(t)) throw bad(`${label} is not valid`);
    return Number(t);
};
const oneOf = (value, label, allowed) => {
    const t = text(value, label, 60);
    if (t === null) return null;
    if (!allowed.includes(t)) throw bad(`${label} is not valid`);
    return t;
};

/** Validates raw query values into a filter object. Throws 400 on anything unexpected. */
export function parseFilters(query = {}) {
    const f = {
        search: text(query.search, 'Search'),
        actorId: intId(query.user_id, 'User'),
        role: oneOf(query.role, 'Role', ROLE_VALUES),
        action: oneOf(query.action, 'Action', Object.keys(ACTION_LABELS)),
        entityType: oneOf(query.entity_type, 'Record type', Object.keys(ENTITY_TYPES)),
        module: oneOf(query.module, 'Module', Object.keys(AUDIT_MODULES)),
        projectId: intId(query.project_id, 'Project'),
        from: validDate(query.from, 'From date'),
        to: validDate(query.to, 'To date'),
    };
    if (f.from && f.to && f.from > f.to) throw bad('From date cannot be after To date');
    return f;
}

// The business Audit Trail belongs to the company that owns the data; another company's branding history is not part of it.
const OWN_BRANDING_ONLY = `(e.module_key <> 'theme' OR COALESCE(e.metadata->>'company_id', '') IN ('', (SELECT id::text FROM companies WHERE data_access)))`;

function where(f, { entityType, entityId } = {}) {
    const params = [];
    const add = (sql, value) => { params.push(value); return sql.replace('?', `$${params.length}`); };
    const c = [OWN_BRANDING_ONLY];
    if (entityType) { c.push(add('e.entity_type = ?', entityType)); c.push(add('e.entity_id = ?', String(entityId))); }
    if (f.search) {
        params.push(`%${escapeLike(f.search)}%`);
        const i = `$${params.length}`;
        c.push(`(e.summary ILIKE ${i} OR e.entity_label ILIKE ${i} OR e.actor_name ILIKE ${i} OR e.entity_id = ${add('?', f.search)})`);
    }
    if (f.actorId) c.push(add('e.actor_user_id = ?', f.actorId));
    if (f.role) c.push(add('e.actor_role = ?', f.role));
    if (f.action) c.push(add('e.action_type = ?', f.action));
    if (f.entityType) c.push(add('e.entity_type = ?', f.entityType));
    if (f.module) c.push(add('e.module_key = ?', f.module));
    if (f.projectId) c.push(add('e.project_id = ?', f.projectId));
    // Dates are calendar days in the business time zone.
    if (f.from) c.push(add(`e.created_at >= (?::date)::timestamp AT TIME ZONE ${TZ}`, f.from));
    if (f.to) c.push(add(`e.created_at < ((?::date) + 1)::timestamp AT TIME ZONE ${TZ}`, f.to));
    return { clause: `WHERE ${c.join(' AND ')}`, params };
}

export function parsePaging(query = {}) {
    const num = (v, label, min, max, fallback) => {
        const t = text(v, label, 8);
        if (t === null) return fallback;
        const n = Number(t);
        if (!/^\d+$/.test(t) || n < min || n > max) throw bad(`${label} must be a whole number from ${min} to ${max}`);
        return n;
    };
    return { page: num(query.page, 'Page', 1, 100000, 1), limit: num(query.limit, 'Limit', 1, 100, 25) };
}

const present = (r) => ({ ...r, id: Number(r.id), action_label: ACTION_LABELS[r.action_type] ?? r.action_type, module_label: AUDIT_MODULES[r.module_key] ?? r.module_key, entity_label_type: ENTITY_TYPES[r.entity_type] ?? r.entity_type });

export async function list(filters, { page, limit }, scope) {
    const { clause, params } = where(filters, scope);
    const total = (await pool.query(`SELECT COUNT(*)::int AS n FROM audit_events e ${clause}`, params)).rows[0].n;
    const { rows } = await pool.query(`${SELECT} ${clause} ORDER BY e.created_at DESC, e.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, (page - 1) * limit]);
    return { events: rows.map(present), pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } };
}

export async function getOne(id) {
    const { rows } = await pool.query(`${SELECT} WHERE e.id = $1 AND ${OWN_BRANDING_ONLY}`, [id]);
    if (!rows[0]) throw new HttpError(404, 'Audit event not found');
    return present(rows[0]);
}

export async function recordHistory(entityType, entityId, paging) {
    if (!Object.hasOwn(ENTITY_TYPES, entityType)) throw bad('Record type is not valid');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(entityId))) throw bad('Record id is not valid');
    return list({}, paging, { entityType, entityId });
}

export async function filterOptions() {
    const [users, actions, entities, projects] = await Promise.all([
        pool.query(`SELECT actor_user_id AS id, MAX(actor_name) AS name FROM audit_events WHERE actor_user_id IS NOT NULL GROUP BY actor_user_id ORDER BY lower(MAX(actor_name)) LIMIT 500`),
        pool.query('SELECT DISTINCT action_type FROM audit_events ORDER BY 1'),
        pool.query('SELECT DISTINCT entity_type FROM audit_events ORDER BY 1'),
        pool.query(`SELECT DISTINCT p.id, p.name FROM audit_events e JOIN projects p ON p.id = e.project_id ORDER BY p.name LIMIT 500`),
    ]);
    return {
        users: users.rows,
        roles: ROLE_VALUES,
        modules: Object.entries(AUDIT_MODULES).map(([key, label]) => ({ key, label })),
        actions: Object.entries(ACTION_LABELS).map(([key, label]) => ({ key, label })).filter((a) => actions.rows.some((r) => r.action_type === a.key)),
        entity_types: Object.entries(ENTITY_TYPES).map(([key, label]) => ({ key, label })).filter((e) => entities.rows.some((r) => r.entity_type === e.key)),
        projects: projects.rows,
    };
}

export const EXPORT_LIMIT = 5000;

/** Rows for the auditor export (filters applied, newest first, capped). */
export async function exportRows(filters) {
    const { clause, params } = where(filters);
    const { rows } = await pool.query(`${SELECT} ${clause} ORDER BY e.created_at DESC, e.id DESC LIMIT ${EXPORT_LIMIT + 1}`, params);
    return { rows: rows.slice(0, EXPORT_LIMIT).map(present), truncated: rows.length > EXPORT_LIMIT };
}
