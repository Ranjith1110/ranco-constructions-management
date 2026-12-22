import { worksOnBusinessData } from '../utils/companyScope.js';
import pool from '../config/db.js';
import { INTERNAL_ROLES } from '../config/roles.js';
import { isAbsent, isEmail, toMoney } from '../middleware/validateMiddleware.js';
import * as authModel from '../models/authModel.js';
import * as leadModel from '../models/leadModel.js';
import { insertActivity, listActivities } from '../models/leadActivityModel.js';
import { HttpError } from '../utils/httpError.js';
import {
    ACTIVITY_LABELS,
    ACTIVITY_TYPE_VALUES,
    CONTACT_ACTIVITY_TYPES,
    EVENT_TYPES,
    LEAD_PRIORITIES,
    LEAD_SOURCES,
    LEAD_STAGES,
    STAGE_LABELS,
    WEB_ENQUIRY_SOURCE,
    STAGE_ORDER,
    isActiveStage,
} from '../utils/leadConstants.js';
import { withTransaction } from '../utils/transaction.js';

const stageLabel = (stage) => STAGE_LABELS[stage] ?? stage;
const closed = (stage) => stage === LEAD_STAGES.WON || stage === LEAD_STAGES.LOST;

/* ------------------------------ validation ------------------------------ */

const PHONE_PATTERN = /^\+?[0-9\s\-().]+$/;
const MAX_FOLLOW_UP = Date.UTC(2100, 0, 1);
const MIN_FOLLOW_UP = Date.UTC(2000, 0, 1);

const matchOption = (value, options) => (typeof value === 'string' ? options.find((option) => option.toLowerCase() === value.trim().toLowerCase()) : undefined);

/** Accepts an ISO-8601 instant that carries an explicit offset (Z or +hh:mm); returns an ISO string. */
export function parseInstant(value, label = 'Follow-up') {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) {
        throw new HttpError(400, `${label} must be a date and time with a time zone, e.g. 2027-02-14T09:00:00+05:30`);
    }
    const time = Date.parse(value);
    if (Number.isNaN(time) || time < MIN_FOLLOW_UP || time >= MAX_FOLLOW_UP) {
        throw new HttpError(400, `${label} is not a valid date and time`);
    }
    return new Date(time).toISOString();
}

export const cleanText = (value, max, label, { required = false } = {}) => {
    if (isAbsent(value)) {
        if (required) throw new HttpError(400, `${label} is required`);
        return null;
    }
    if (typeof value !== 'string') throw new HttpError(400, `${label} must be text`);
    const text = value.trim();
    if (!text) {
        if (required) throw new HttpError(400, `${label} is required`);
        return null;
    }
    if (text.length > max) throw new HttpError(400, `${label} must be at most ${max} characters`);
    return text;
};

export const FIELD_PARSERS = {
    name: (v) => cleanText(v, 150, 'Name', { required: true }),
    company: (v) => cleanText(v, 150, 'Company'),
    location: (v) => cleanText(v, 200, 'Location'),
    project_type: (v) => cleanText(v, 100, 'Project type'),
    requirement: (v) => cleanText(v, 5000, 'Requirement'),
    phone: (v) => {
        const phone = cleanText(v, 30, 'Phone');
        if (phone === null) return null;
        const digits = phone.replace(/\D/g, '');
        if (!PHONE_PATTERN.test(phone) || digits.length < 7 || digits.length > 15) throw new HttpError(400, 'Phone must contain 7 to 15 digits');
        return phone;
    },
    email: (v) => {
        const email = cleanText(v, 150, 'Email');
        if (email === null) return null;
        if (!isEmail(email)) throw new HttpError(400, 'Email is not a valid email address');
        return email;
    },
    budget: (v) => {
        if (isAbsent(v)) return 0;
        const budget = toMoney(v);
        if (budget === null) throw new HttpError(400, 'Budget must be a non-negative amount');
        return budget;
    },
    source: (v) => {
        const source = matchOption(v, LEAD_SOURCES);
        if (!source) throw new HttpError(400, `Source must be one of: ${LEAD_SOURCES.join(', ')}`);
        return source;
    },
    priority: (v) => {
        const priority = matchOption(v, LEAD_PRIORITIES);
        if (!priority) throw new HttpError(400, `Priority must be one of: ${LEAD_PRIORITIES.join(', ')}`);
        return priority;
    },
    owner_id: (v) => {
        if (isAbsent(v)) return null;
        const id = Number(v);
        if (!Number.isInteger(id) || id < 1 || id > 2147483647) throw new HttpError(400, 'Owner is not valid');
        return id;
    },
};
const EDITABLE_FIELDS = Object.keys(FIELD_PARSERS);
const FIELD_LABELS = { name: 'Name', company: 'Company', location: 'Location', project_type: 'Project type', requirement: 'Requirement', phone: 'Phone', email: 'Email', budget: 'Budget', source: 'Source', priority: 'Priority', owner_id: 'Owner' };

function parseFields(body, { partial }) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Request body must be a JSON object');
    const values = {};
    for (const field of EDITABLE_FIELDS) {
        const present = Object.hasOwn(body, field);
        if (partial && !present) continue;
        // Defaults only on create: unknown request fields are ignored, never copied into the record.
        if (!present && !partial) {
            values[field] = field === 'source' ? 'Walk-in' : field === 'priority' ? 'Medium' : FIELD_PARSERS[field](undefined);
            continue;
        }
        values[field] = FIELD_PARSERS[field](body[field]);
    }
    return values;
}

async function assertOwner(db, ownerId) {
    if (ownerId === null || ownerId === undefined) return null;
    const { rows } = await db.query(`SELECT id, name FROM users WHERE id = $1 AND status = 'active' AND deleted_at IS NULL AND role = ANY($2) AND ${worksOnBusinessData()}`, [ownerId, INTERNAL_ROLES]);
    if (!rows[0]) throw new HttpError(400, 'The selected owner does not exist or is not an active staff member');
    return rows[0];
}

const actorOf = (user) => ({ id: user.id, name: user.name });
const notFound = () => new HttpError(404, 'Lead not found');

/* -------------------------------- queries -------------------------------- */

export const getOptions = async () => ({
    stages: STAGE_ORDER.map((id) => ({ id, label: STAGE_LABELS[id] })),
    activity_types: ACTIVITY_TYPE_VALUES.map((id) => ({ id, label: ACTIVITY_LABELS[id] })),
    sources: LEAD_SOURCES,
    priorities: LEAD_PRIORITIES,
    owners: await leadModel.listOwners(pool, INTERNAL_ROLES),
});

export const getStatistics = () => leadModel.getStatistics(pool);

export async function listLeads(filters, paging) {
    const result = await leadModel.listLeads(pool, filters, paging);
    return {
        leads: result.leads,
        stage_totals: result.stageTotals,
        pagination: { page: paging.page, limit: paging.limit, total: result.total, pages: Math.max(1, Math.ceil(result.total / paging.limit)) },
    };
}

export async function getLeadWithActivities(id, { limit = 30 } = {}) {
    const lead = await leadModel.getLead(pool, id);
    if (!lead) throw notFound();
    const { activities, nextCursor } = await listActivities(pool, id, { limit });
    return { lead, activities, next_cursor: nextCursor };
}

export async function getActivities(id, paging) {
    const lead = await leadModel.getLead(pool, id);
    if (!lead) throw notFound();
    const { activities, nextCursor } = await listActivities(pool, id, paging);
    return { activities, next_cursor: nextCursor };
}

/* -------------------------------- create -------------------------------- */

export async function createLead(body, user, { requestId } = {}) {
    const values = parseFields(body, { partial: false });
    if (!values.phone && !values.email) throw new HttpError(400, 'Name and at least a phone or email are required');
    const followUpAt = isAbsent(body.next_follow_up_at) ? null : parseInstant(body.next_follow_up_at);
    if (requestId !== undefined && !/^[A-Za-z0-9_-]{8,80}$/.test(requestId)) throw new HttpError(400, 'Idempotency-Key must be 8-80 letters, digits, - or _');

    const actor = actorOf(user);
    const outcome = await withTransaction(async (client) => {
        await assertOwner(client, values.owner_id);

        // A repeated submission with the same key returns the lead it already created.
        if (requestId) {
            const existing = await client.query('SELECT id FROM leads WHERE created_by = $1 AND client_request_id = $2', [actor.id, requestId]);
            if (existing.rows[0]) return { id: existing.rows[0].id, created: false };
        }

        const { rows } = await client.query(
            `INSERT INTO leads
                (name, company, phone, email, location, project_type, budget, source, priority, owner_id, requirement,
                 next_follow_up_at, stage, created_by, updated_by, client_request_id, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'new',$13,$13,$14, clock_timestamp(), clock_timestamp())
             RETURNING id`,
            [values.name, values.company, values.phone, values.email, values.location, values.project_type, values.budget,
             values.source, values.priority, values.owner_id, values.requirement, followUpAt, actor.id, requestId ?? null]
        );
        const id = rows[0].id;
        await insertActivity(client, {
            leadId: id, eventType: EVENT_TYPES.CREATED, title: 'Lead created', notes: `Lead created · source ${values.source}`,
            next: LEAD_STAGES.NEW, metadata: { source: values.source }, actor,
        });
        if (followUpAt) {
            await insertActivity(client, {
                leadId: id, eventType: EVENT_TYPES.FOLLOW_UP_SET, title: 'Follow-up scheduled', notes: 'Follow-up scheduled', next: followUpAt, actor,
            });
        }
        return { id, created: true, duplicates: await leadModel.findPossibleDuplicates(client, { phone: values.phone, email: values.email, excludeId: id }) };
    }).catch(async (error) => {
        // Two simultaneous submissions with the same key: the unique index lets one win; the other returns that lead.
        if (requestId && error.code === '23505' && error.constraint === 'leads_client_request_uidx') {
            const existing = await pool.query('SELECT id FROM leads WHERE created_by = $1 AND client_request_id = $2', [actor.id, requestId]);
            if (existing.rows[0]) return { id: existing.rows[0].id, created: false };
        }
        throw error;
    });

    return { lead: await leadModel.getLead(pool, outcome.id), created: outcome.created, possible_duplicates: outcome.duplicates ?? [] };
}

/**
 * Creates the lead for a public web enquiry. It reuses the same field validation as Add Lead but has no signed-in author:
 * created_by stays NULL (the timeline shows "System"), the stage is always New, the owner Unassigned and the priority the
 * default. `fields` must already be mapped to lead field names by the caller's allowlist.
 */
export async function createPublicLead(fields, { requestId } = {}) {
    const values = parseFields({ ...fields, source: WEB_ENQUIRY_SOURCE, priority: 'Medium', owner_id: null }, { partial: false });
    if (!values.phone && !values.email) throw new HttpError(400, 'Please provide a phone number or an email address');
    if (requestId !== undefined && !/^[A-Za-z0-9_-]{8,80}$/.test(requestId)) throw new HttpError(400, 'Submission key is not valid');

    const attempt = () => withTransaction(async (client) => {
        if (requestId) {
            const existing = await client.query('SELECT id FROM leads WHERE created_by IS NULL AND client_request_id = $1', [requestId]);
            if (existing.rows[0]) return { id: existing.rows[0].id, created: false };
        }
        // A near-identical enquiry in the last few minutes (double click, refresh, retry) is the same enquiry.
        const recent = await leadModel.findRecentWebEnquiry(client, values);
        if (recent) return { id: recent, created: false };

        const { rows } = await client.query(
            `INSERT INTO leads
                (name, company, phone, email, location, project_type, budget, source, priority, owner_id, requirement,
                 stage, created_by, updated_by, client_request_id, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NULL,$10,'new',NULL,NULL,$11, clock_timestamp(), clock_timestamp())
             RETURNING id`,
            [values.name, values.company, values.phone, values.email, values.location, values.project_type, values.budget,
             values.source, values.priority, values.requirement, requestId ?? null]
        );
        const id = rows[0].id;
        await insertActivity(client, {
            leadId: id, eventType: EVENT_TYPES.CREATED, title: 'Lead created', notes: `Lead created · Source: ${WEB_ENQUIRY_SOURCE}`,
            next: LEAD_STAGES.NEW, metadata: { source: WEB_ENQUIRY_SOURCE, public: true }, actor: { id: null, name: 'Web enquiry form' },
        });
        await client.query('INSERT INTO enquiry_notifications (lead_id) VALUES ($1)', [id]);
        return { id, created: true };
    });

    try {
        return await attempt();
    } catch (error) {
        // Two simultaneous submissions with the same key: the unique index lets one win; the other returns that lead.
        if (requestId && error.code === '23505' && error.constraint === 'leads_public_request_uidx') {
            const existing = await pool.query('SELECT id FROM leads WHERE created_by IS NULL AND client_request_id = $1', [requestId]);
            if (existing.rows[0]) return { id: existing.rows[0].id, created: false };
        }
        throw error;
    }
}

/* --------------------------------- edit --------------------------------- */

export async function updateLead(id, body, user) {
    const values = parseFields(body, { partial: true });
    let expectedVersion;
    if (!isAbsent(body.version)) {
        expectedVersion = Number(body.version);
        if (!Number.isInteger(expectedVersion) || expectedVersion < 1) throw new HttpError(400, 'Version is not valid');
    }
    if (Object.keys(values).length === 0) throw new HttpError(400, 'No editable fields were provided');
    const actor = actorOf(user);

    await withTransaction(async (client) => {
        const current = await leadModel.lockLead(client, id);
        if (!current) throw notFound();
        if (expectedVersion !== undefined && expectedVersion !== current.version) {
            throw new HttpError(409, 'This lead was changed by someone else. Reload it and try again.', 'STALE_LEAD');
        }

        const same = (field) => (field === 'budget' ? Number(current.budget) === values.budget : (current[field] ?? null) === (values[field] ?? null));
        const changed = Object.keys(values).filter((field) => !same(field));
        const merged = { ...current, ...values };
        if (!merged.phone && !merged.email) throw new HttpError(400, 'A lead needs at least a phone or an email');
        if (changed.length === 0) return;

        const previousOwner = current.owner_id ? (await client.query('SELECT name FROM users WHERE id = $1', [current.owner_id])).rows[0] : null;
        const nextOwner = changed.includes('owner_id') ? await assertOwner(client, values.owner_id) : null;

        // Column names come from the EDITABLE_FIELDS whitelist, never from the request.
        const sets = changed.map((field, index) => `${field} = $${index + 3}`);
        await client.query(
            `UPDATE leads SET ${sets.join(', ')}, updated_by = $1, updated_at = clock_timestamp(), version = version + 1 WHERE id = $2`,
            [actor.id, id, ...changed.map((field) => values[field])]
        );

        const others = changed.filter((field) => field !== 'owner_id' && field !== 'priority');
        if (others.length) {
            await insertActivity(client, {
                leadId: id, eventType: EVENT_TYPES.UPDATED, title: 'Lead details updated',
                notes: `Updated: ${others.map((field) => FIELD_LABELS[field]).join(', ')}`, metadata: { fields: others }, actor,
                audit: { before: Object.fromEntries(others.map((f) => [f, current[f]])), after: Object.fromEntries(others.map((f) => [f, values[f]])), labels: FIELD_LABELS },
            });
        }
        if (changed.includes('owner_id')) {
            await insertActivity(client, {
                leadId: id, eventType: EVENT_TYPES.OWNER_CHANGED, title: 'Owner changed',
                notes: `Owner: ${previousOwner?.name ?? 'Unassigned'} → ${nextOwner?.name ?? 'Unassigned'}`,
                previous: previousOwner?.name ?? null, next: nextOwner?.name ?? null, actor,
            });
        }
        if (changed.includes('priority')) {
            await insertActivity(client, {
                leadId: id, eventType: EVENT_TYPES.PRIORITY_CHANGED, title: 'Priority changed',
                notes: `Priority: ${current.priority} → ${values.priority}`, previous: current.priority, next: values.priority, actor,
            });
        }
    });
    return { lead: await leadModel.getLead(pool, id) };
}

/* ----------------------------- stage movement ----------------------------- */

/**
 * The only code path that changes a lead's stage (overview stage bar, Kanban drag and drop, list action
 * and the reopen endpoint all land here), so the stage and its history entry are always written together.
 */
async function applyStageChange(client, current, target, { reason, confirm }, actor) {
    const from = current.stage;
    if (target === LEAD_STAGES.LOST) {
        if (from === LEAD_STAGES.WON) throw new HttpError(409, 'Reopen the converted lead before marking it Lost', 'REOPEN_REQUIRED');
        await client.query(
            `UPDATE leads SET stage = 'lost', lost_reason = $1, lost_at = clock_timestamp(), updated_by = $2, updated_at = clock_timestamp(), version = version + 1 WHERE id = $3`,
            [reason, actor.id, current.id]
        );
        await insertActivity(client, {
            leadId: current.id, eventType: EVENT_TYPES.LOST, title: 'Marked as Lost',
            notes: reason ? `Marked as Lost (was ${stageLabel(from)}). Reason: ${reason}` : `Marked as Lost (was ${stageLabel(from)})`,
            previous: from, next: target, metadata: { previous_stage: from, new_stage: target, reason }, actor,
        });
        return;
    }

    // Moving to an active stage. Coming out of Won or Lost is an explicit reopen.
    const reopening = closed(from);
    if (from === LEAD_STAGES.WON && confirm !== true) {
        throw new HttpError(400, 'Reopening a converted lead needs confirmation', 'CONFIRMATION_REQUIRED');
    }
    await client.query(
        `UPDATE leads SET stage = $1, lost_reason = NULL, lost_at = NULL, updated_by = $2, updated_at = clock_timestamp(), version = version + 1 WHERE id = $3`,
        [target, actor.id, current.id]
    );
    await insertActivity(client, {
        leadId: current.id,
        eventType: reopening ? EVENT_TYPES.REOPENED : EVENT_TYPES.STAGE_CHANGED,
        title: reopening ? 'Lead reopened' : 'Status Updated',
        notes: reopening
            ? `Reopened: ${stageLabel(from)} → ${stageLabel(target)}${reason ? `. Reason: ${reason}` : ''}`
            : `Status: ${stageLabel(from)} → ${stageLabel(target)}`,
        previous: from, next: target,
        metadata: { previous_stage: from, new_stage: target, ...(reopening ? { reason, linked_client_id: current.converted_client_id } : {}) },
        actor,
    });
}

function parseStageRequest(body, { requireStage }) {
    const stage = body?.stage;
    if (stage === undefined && !requireStage) return { stage: undefined };
    if (typeof stage !== 'string' || !STAGE_ORDER.includes(stage)) {
        throw new HttpError(400, `Stage must be one of: ${STAGE_ORDER.join(', ')}`);
    }
    const reason = cleanText(body.reason, 500, 'Reason');
    return { stage, reason, confirm: body.confirm === true };
}

export async function changeStage(id, body, user) {
    const { stage, reason, confirm } = parseStageRequest(body, { requireStage: true });
    if (stage === LEAD_STAGES.WON) throw new HttpError(400, 'Use the convert action to mark a lead as Won', 'USE_CONVERT');
    const actor = actorOf(user);

    const changed = await withTransaction(async (client) => {
        const current = await leadModel.lockLead(client, id);
        if (!current) throw notFound();
        // Decided from the row locked in this transaction, never from the stage the browser believes the lead has.
        if (current.stage === stage) return false;
        await applyStageChange(client, current, stage, { reason, confirm }, actor);
        return true;
    });
    return { lead: await leadModel.getLead(pool, id), changed };
}

export async function reopenLead(id, body, user) {
    const requested = parseStageRequest({ ...body, stage: body?.stage ?? LEAD_STAGES.NEW }, { requireStage: true });
    if (!isActiveStage(requested.stage)) throw new HttpError(400, 'A lead can only be reopened into an active stage');
    const actor = actorOf(user);

    await withTransaction(async (client) => {
        const current = await leadModel.lockLead(client, id);
        if (!current) throw notFound();
        if (!closed(current.stage)) throw new HttpError(409, 'Only Won or Lost leads can be reopened');
        await applyStageChange(client, current, requested.stage, requested, actor);
    });
    return { lead: await leadModel.getLead(pool, id), changed: true };
}

/* ------------------------------- conversion ------------------------------- */

export async function convertLead(id, body, user) {
    if (body?.confirm !== true) throw new HttpError(400, 'Converting a lead needs confirmation', 'CONFIRMATION_REQUIRED');
    const actor = actorOf(user);

    const result = await withTransaction(async (client) => {
        const current = await leadModel.lockLead(client, id);
        if (!current) throw notFound();
        if (current.stage === LEAD_STAGES.WON) throw new HttpError(409, 'This lead is already converted', 'ALREADY_CONVERTED');
        if (current.stage === LEAD_STAGES.LOST) throw new HttpError(409, 'Reopen this Lost lead before converting it', 'REOPEN_REQUIRED');
        if (!current.phone && !current.email) throw new HttpError(400, 'A phone or email is required before a lead can be converted');

        // A lead that was converted before and reopened keeps its client: reuse it, never create a second one.
        // A deleted client is never silently reused or recreated: an admin has to restore it first.
        const linked = (await client.query('SELECT id, deleted_at FROM clients WHERE id = $1 OR source_lead_id = $2 ORDER BY id LIMIT 1', [current.converted_client_id ?? 0, current.id])).rows[0];
        if (linked?.deleted_at) throw new HttpError(409, 'The client created from this lead was deleted. An admin must restore that client before this lead can be converted again.', 'CLIENT_DELETED');
        let clientId = current.converted_client_id;
        let reused = Boolean(clientId);
        if (!clientId) {
            const inserted = await client.query(
                `INSERT INTO clients (name, company, email, phone, address, source_lead_id, created_by, origin)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, 'lead_conversion')
                 ON CONFLICT (source_lead_id) WHERE source_lead_id IS NOT NULL DO NOTHING
                 RETURNING id`,
                [current.name, current.company, current.email, current.phone, current.location, current.id, actor.id]
            );
            clientId = inserted.rows[0]?.id;
            if (clientId) await authModel.recordAudit(client, { event: 'client_created', actorId: actor.id, detail: { client_id: clientId, origin: 'lead_conversion', source_lead_id: current.id } });
            if (!clientId) {
                clientId = (await client.query('SELECT id FROM clients WHERE source_lead_id = $1', [current.id])).rows[0].id;
                reused = true;
            }
        }

        await client.query(
            `UPDATE leads SET stage = 'won', converted_client_id = $1, converted_at = clock_timestamp(), converted_by = $2,
                    lost_reason = NULL, lost_at = NULL, updated_by = $2, updated_at = clock_timestamp(), version = version + 1
             WHERE id = $3`,
            [clientId, actor.id, current.id]
        );
        await insertActivity(client, {
            leadId: current.id, eventType: EVENT_TYPES.CONVERTED, title: 'Converted to client',
            notes: reused ? `Won: ${stageLabel(current.stage)} → Won. Linked to existing client #${clientId}` : `Won: ${stageLabel(current.stage)} → Won. Client #${clientId} created`,
            previous: current.stage, next: LEAD_STAGES.WON,
            metadata: { previous_stage: current.stage, new_stage: LEAD_STAGES.WON, client_id: clientId, reused_existing_client: reused }, actor,
        });
        return { clientId, reused };
    });

    return { lead: await leadModel.getLead(pool, id), client_id: result.clientId, reused_existing_client: result.reused };
}

/* -------------------------------- activities -------------------------------- */

export async function logActivity(id, body, user) {
    const activityType = typeof body?.activity_type === 'string' ? body.activity_type.trim().toLowerCase() : '';
    if (!ACTIVITY_TYPE_VALUES.includes(activityType)) throw new HttpError(400, `Activity type must be one of: ${ACTIVITY_TYPE_VALUES.join(', ')}`);
    const notes = cleanText(body.notes, 5000, 'Notes', { required: true });
    const followUpAt = isAbsent(body.next_follow_up_at) ? undefined : parseInstant(body.next_follow_up_at);
    const actor = actorOf(user);

    const activity = await withTransaction(async (client) => {
        const current = await leadModel.lockLead(client, id);
        if (!current) throw notFound();
        if (followUpAt && closed(current.stage)) throw new HttpError(409, 'Reopen the lead before scheduling a follow-up');

        const saved = await insertActivity(client, {
            leadId: id, eventType: EVENT_TYPES.ACTIVITY, activityType, title: ACTIVITY_LABELS[activityType], notes,
            metadata: followUpAt ? { next_follow_up_at: followUpAt } : {}, actor,
        });

        // The stage is deliberately untouched: logging an activity never moves the lead.
        const contact = CONTACT_ACTIVITY_TYPES.includes(activityType);
        const followUpChanged = followUpAt && new Date(followUpAt).getTime() !== (current.next_follow_up_at ? current.next_follow_up_at.getTime() : null);
        await client.query(
            `UPDATE leads SET updated_by = $1, updated_at = clock_timestamp(), version = version + 1
                 ${contact ? ', last_contacted_at = clock_timestamp()' : ''}
                 ${followUpChanged ? ', next_follow_up_at = $3' : ''}
             WHERE id = $2`,
            followUpChanged ? [actor.id, id, followUpAt] : [actor.id, id]
        );
        if (followUpChanged) await recordFollowUp(client, current, followUpAt, actor);
        return saved;
    });
    return { activity, lead: await leadModel.getLead(pool, id) };
}

/* -------------------------------- follow-up -------------------------------- */

const recordFollowUp = (client, current, next, actor) => {
    const had = Boolean(current.next_follow_up_at);
    return insertActivity(client, {
        leadId: current.id,
        eventType: had ? EVENT_TYPES.FOLLOW_UP_RESCHEDULED : EVENT_TYPES.FOLLOW_UP_SET,
        title: had ? 'Follow-up rescheduled' : 'Follow-up scheduled',
        notes: had ? 'Follow-up rescheduled' : 'Follow-up scheduled',
        previous: had ? current.next_follow_up_at.toISOString() : null, next, actor,
    });
};

export async function setFollowUp(id, body, user) {
    if (isAbsent(body?.next_follow_up_at)) throw new HttpError(400, 'Follow-up date and time are required');
    const followUpAt = parseInstant(body.next_follow_up_at);
    const actor = actorOf(user);

    const changed = await withTransaction(async (client) => {
        const current = await leadModel.lockLead(client, id);
        if (!current) throw notFound();
        if (closed(current.stage)) throw new HttpError(409, 'Reopen the lead before scheduling a follow-up');
        if (current.next_follow_up_at && current.next_follow_up_at.getTime() === new Date(followUpAt).getTime()) return false;
        await client.query(
            'UPDATE leads SET next_follow_up_at = $1, updated_by = $2, updated_at = clock_timestamp(), version = version + 1 WHERE id = $3',
            [followUpAt, actor.id, id]
        );
        await recordFollowUp(client, current, followUpAt, actor);
        return true;
    });
    return { lead: await leadModel.getLead(pool, id), changed };
}

export async function clearFollowUp(id, user) {
    const actor = actorOf(user);
    const changed = await withTransaction(async (client) => {
        const current = await leadModel.lockLead(client, id);
        if (!current) throw notFound();
        if (!current.next_follow_up_at) return false;
        await client.query(
            'UPDATE leads SET next_follow_up_at = NULL, updated_by = $1, updated_at = clock_timestamp(), version = version + 1 WHERE id = $2',
            [actor.id, id]
        );
        await insertActivity(client, {
            leadId: id, eventType: EVENT_TYPES.FOLLOW_UP_CLEARED, title: 'Follow-up cleared', notes: 'Follow-up cleared',
            previous: current.next_follow_up_at.toISOString(), actor,
        });
        return true;
    });
    return { lead: await leadModel.getLead(pool, id), changed };
}

/* --------------------------------- delete --------------------------------- */

/** Archives the lead (soft delete). Its history and any linked client are kept. */
export async function archiveLead(id, user) {
    const actor = actorOf(user);
    await withTransaction(async (client) => {
        const current = await leadModel.lockLead(client, id);
        if (!current) throw notFound();
        await client.query(
            'UPDATE leads SET deleted_at = clock_timestamp(), deleted_by = $1, updated_by = $1, updated_at = clock_timestamp(), version = version + 1 WHERE id = $2',
            [actor.id, id]
        );
        await insertActivity(client, { leadId: id, eventType: EVENT_TYPES.ARCHIVED, title: 'Lead archived', notes: 'Lead archived', actor });
    });
}
