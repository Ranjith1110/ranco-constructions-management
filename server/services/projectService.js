import pool from '../config/db.js';
import * as changeOrderModel from '../models/changeOrderModel.js';
import * as authModel from '../models/authModel.js';
import * as projectModel from '../models/projectModel.js';
import * as trackingModel from '../models/projectTrackingModel.js';
import { HttpError } from '../utils/httpError.js';
import { PHASE_STATUSES, PROJECT_STATUSES } from '../utils/projectConstants.js';
import { withTransaction } from '../utils/transaction.js';
import { capabilities, canManage, canViewFinance, loadProject, scopeEngineerId } from './projectAccess.js';
import * as v from './projectValidation.js';

const PROJECT_LABELS = { name: 'Project name', client_id: 'Client', site_engineer_id: 'Site engineer', location: 'Location', description: 'Description', budget: 'Budget', status: 'Status', planned_start: 'Planned start', planned_end: 'Planned end', latitude: 'Latitude', longitude: 'Longitude' };
const audit = (db, event, actor, projectId, detail, ip) => authModel.recordAudit(db, { event, actorId: actor.id, detail: { project_id: projectId, ...detail }, ip });

// ---- progress reconciliation ---------------------------------------------------------------------------------------
// A phase's progress is decided by its newest live tracking event (or its initial value when it has none). Everything
// that changes events or phases ends by calling reconcilePhase / reconcileProject inside the same transaction, so the
// stored values can never drift from the history. Overall completion = average of the live phases' progress.

/** Brings one phase's progress, health, lifecycle status and actual dates in line with its tracking history. */
export async function reconcilePhase(db, phaseId, today = v.today()) {
    const { rows } = await db.query('SELECT * FROM project_phases WHERE id = $1 AND deleted_at IS NULL', [phaseId]);
    const phase = rows[0];
    if (!phase) return null;
    const event = await trackingModel.latestEvent(db, phaseId);
    const progress = event ? event.progress : Number(phase.initial_progress);
    const health = event ? event.tracking_status : null;
    let status = phase.status;
    if (progress >= 100) status = 'completed';
    else if (status === 'completed') status = 'in_progress';
    else if (status === 'not_started' && progress > 0) status = 'in_progress';
    const actualStart = phase.actual_start ?? (status !== 'not_started' ? today : null);
    const actualEnd = status === 'completed' ? (phase.actual_end ?? today) : null;
    await db.query(
        `UPDATE project_phases SET progress = $2, health = $3, status = $4, actual_start = $5, actual_end = $6, updated_at = clock_timestamp()
         WHERE id = $1 AND (progress, health, status, actual_start, actual_end) IS DISTINCT FROM ($2::numeric, $3::varchar, $4::varchar, $5::date, $6::date)`,
        [phaseId, progress, health, status, actualStart, actualEnd],
    );
    return { progress, health, status };
}

/**
 * Completion state from the authoritative phase rows (exact values, never the rounded display figure):
 * complete = at least one live phase AND every live phase is at 100.
 */
export async function completionState(db, projectId) {
    const { rows } = await db.query(
        `SELECT COUNT(*)::int AS n, COALESCE(AVG(progress), 0)::float8 AS average, COALESCE(MIN(progress), 0)::float8 AS lowest,
                (SELECT name FROM project_phases WHERE project_id = $1 AND deleted_at IS NULL AND status <> 'completed' ORDER BY sequence_order, id LIMIT 1) AS current_phase,
                COALESCE(BOOL_OR(progress > 0), false) AS started
           FROM project_phases WHERE project_id = $1 AND deleted_at IS NULL`, [projectId]);
    const r = rows[0];
    return { count: r.n, average: r.average, complete: r.n > 0 && r.lowest >= 100, started: r.started, currentPhase: r.current_phase };
}

/**
 * Refreshes the project's cached progress/stage AND synchronises its lifecycle status with the authoritative completion:
 *   no phases          -> status untouched, 0%
 *   every phase 100%   -> Planning/Ongoing become Completed (completed_at, actual_end set)
 *   below 100% again   -> a Completed project reopens to Ongoing (completed_at/actual_end cleared; the audit log keeps the history)
 *   progress started   -> Planning becomes Ongoing
 * On Hold and Cancelled are explicit decisions and are never changed automatically; a deleted (archived) project is never touched.
 * Runs inside the caller's transaction, after every operation that changes phases or tracking events.
 */
export async function reconcileProject(db, projectId, today = v.today()) {
    const state = await completionState(db, projectId);
    const stage = state.count === 0 ? 'No Phases' : (state.currentPhase ?? 'Completed');
    const overall = state.complete ? 100 : Math.min(99, Math.round(state.average));
    const { rows } = await db.query(
        `UPDATE projects SET progress = $2, stage = $3, actual_start = CASE WHEN $4 THEN COALESCE(actual_start, $5::date) ELSE actual_start END, updated_at = clock_timestamp()
          WHERE id = $1 RETURNING status, deleted_at`,
        [projectId, overall, stage.slice(0, 80), state.started, today],
    );
    const project = rows[0];
    if (!project || project.deleted_at || state.count === 0) return;
    let next = null;
    if (state.complete && ['Planning', 'Ongoing'].includes(project.status)) next = 'Completed';
    else if (!state.complete && project.status === 'Completed') next = 'Ongoing';
    else if (!state.complete && project.status === 'Planning' && state.started) next = 'Ongoing';
    if (!next) return;
    await db.query(
        `UPDATE projects SET status = $2::varchar, completed_at = CASE WHEN $2::varchar = 'Completed' THEN clock_timestamp() ELSE NULL END,
                actual_end = CASE WHEN $2::varchar = 'Completed' THEN $3::date ELSE NULL END, version = version + 1 WHERE id = $1`, [projectId, next, today]);
    await authModel.recordAudit(db, { event: 'project_status_auto', actorId: null, detail: { project_id: projectId, from: project.status, to: next, completion: overall, automatic: true } });
}

// ---- projects ------------------------------------------------------------------------------------------------------

function parseCoordinates(body) {
    const hasLat = body.latitude !== undefined && body.latitude !== null && body.latitude !== '';
    const hasLng = body.longitude !== undefined && body.longitude !== null && body.longitude !== '';
    if (hasLat !== hasLng) throw new HttpError(400, 'Latitude and longitude must be provided together');
    if (!hasLat) return { latitude: null, longitude: null };
    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) throw new HttpError(400, 'Latitude must be between -90 and 90');
    if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) throw new HttpError(400, 'Longitude must be between -180 and 180');
    return { latitude: Math.round(latitude * 1e6) / 1e6, longitude: Math.round(longitude * 1e6) / 1e6 };
}

async function resolveClient(db, value) {
    const client = await projectModel.findClient(db, v.id(value, 'Client'));
    if (!client) throw new HttpError(400, 'The selected client does not exist');
    return client;
}
async function resolveEngineer(db, value) {
    const engineer = await projectModel.findActiveEngineer(db, v.id(value, 'Site engineer'));
    if (!engineer) throw new HttpError(400, 'Choose an active Site Engineer');
    return engineer;
}

export async function create(actor, body, requestKey, ip) {
    if (!canManage(actor)) throw new HttpError(403, 'Only an admin or project manager can do this');
    v.requireBody(body);
    const key = v.requestKey(requestKey);
    const name = v.text(body.name, 'Project name', { max: 200, required: true });
    const location = v.text(body.location, 'Location', { max: 255 });
    const description = v.text(body.description, 'Description', { max: 5000 });
    const { latitude, longitude } = parseCoordinates(body);
    const budget = body.budget === undefined || body.budget === null || body.budget === '' ? 0 : v.money(body.budget, 'Budget');
    const plannedStart = v.date(body.planned_start, 'Planned start');
    const plannedEnd = v.date(body.planned_end, 'Planned end');
    v.dateRange(plannedStart, plannedEnd, 'Planned end');
    const status = body.status === undefined ? 'Planning' : v.oneOf(body.status, 'Status', PROJECT_STATUSES);
    if (body.client_id === undefined || body.client_id === null || body.client_id === '') throw new HttpError(400, 'Client is required');

    return withTransaction(async (db) => {
        if (key) {
            const existing = await db.query('SELECT id FROM projects WHERE created_by = $1 AND client_request_id = $2', [actor.id, key]);
            if (existing.rows[0]) return { project: await projectModel.getProject(db, existing.rows[0].id), created: false };
        }
        const client = await resolveClient(db, body.client_id);
        const engineer = body.site_engineer_id ? await resolveEngineer(db, body.site_engineer_id) : null;
        const { rows } = await db.query(
            `INSERT INTO projects (name, client_id, client_name, site_engineer_id, site_engineer, location, latitude, longitude, budget, planned_start, planned_end,
                                   status, stage, description, created_by, updated_by, client_request_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'No Phases', $13, $14, $14, $15) RETURNING id`,
            [name, client.id, client.name, engineer?.id ?? null, engineer?.name ?? null, location, latitude, longitude, budget, plannedStart, plannedEnd, status, description, actor.id, key ?? null],
        );
        const projectId = rows[0].id;
        await reconcileProject(db, projectId);
        await audit(db, 'project_created', actor, projectId, { name }, ip);
        return { project: await projectModel.getProject(db, projectId), created: true };
    });
}

export async function list(user, filters, paging) {
    if (filters.deleted && !canManage(user)) throw new HttpError(403, 'Only an admin or project manager can view deleted projects');
    return projectModel.listProjects(pool, { ...filters, scopeEngineerId: scopeEngineerId(user) }, paging);
}

export const statistics = (user) => projectModel.statistics(pool, scopeEngineerId(user));

export async function options() {
    const [clients, engineers] = await Promise.all([projectModel.clientOptions(pool), projectModel.engineerOptions(pool)]);
    return { clients, engineers, statuses: PROJECT_STATUSES };
}

export async function get(user, projectId) {
    const project = await loadProject(pool, user, projectId);
    return { project, ...capabilities(user, project) };
}

export async function update(actor, projectId, body, ip) {
    if (!canManage(actor)) throw new HttpError(403, 'Only an admin or project manager can do this');
    v.requireBody(body);
    const expected = v.version(body);
    return withTransaction(async (db) => {
        const current = await projectModel.lockProject(db, projectId);
        if (!current) throw new HttpError(404, 'Project not found');
        await loadProject(db, actor, projectId, 'manage');
        if (expected !== undefined && expected !== current.version) throw v.stale();

        const next = {};
        if (body.name !== undefined) next.name = v.text(body.name, 'Project name', { max: 200, required: true });
        if (body.location !== undefined) next.location = v.text(body.location, 'Location', { max: 255 });
        if (body.description !== undefined) next.description = v.text(body.description, 'Description', { max: 5000 });
        if (body.budget !== undefined) next.budget = v.money(body.budget, 'Budget');
        if (body.status !== undefined) next.status = v.oneOf(body.status, 'Status', PROJECT_STATUSES);
        if (body.planned_start !== undefined) next.planned_start = v.date(body.planned_start, 'Planned start');
        if (body.planned_end !== undefined) next.planned_end = v.date(body.planned_end, 'Planned end');
        if (body.latitude !== undefined || body.longitude !== undefined) Object.assign(next, parseCoordinates(body));
        const start = 'planned_start' in next ? next.planned_start : (current.planned_start && toDay(current.planned_start));
        const end = 'planned_end' in next ? next.planned_end : (current.planned_end && toDay(current.planned_end));
        v.dateRange(start, end, 'Planned end');
        if (body.client_id !== undefined) {
            if (body.client_id === null || body.client_id === '') throw new HttpError(400, 'Client is required');
            if (Number(body.client_id) !== current.client_id) {
                const client = await resolveClient(db, body.client_id);
                next.client_id = client.id;
                next.client_name = client.name;
            }
        }
        if (body.site_engineer_id !== undefined) {
            if (body.site_engineer_id === null || body.site_engineer_id === '') {
                next.site_engineer_id = null;
                next.site_engineer = null;
            } else if (Number(body.site_engineer_id) !== current.site_engineer_id) {
                const engineer = await resolveEngineer(db, body.site_engineer_id);
                next.site_engineer_id = engineer.id;
                next.site_engineer = engineer.name;
            }
        }
        if (next.status !== undefined && next.status !== current.status) {
            const state = await completionState(db, projectId);
            if (next.status === 'Completed' && !state.complete) throw new HttpError(409, 'A project becomes Completed automatically when every phase reaches 100%. It cannot be set to Completed before that.', 'COMPLETION_REQUIRED');
            if (['Planning', 'Ongoing'].includes(next.status) && state.complete) throw new HttpError(409, 'Every phase is 100% complete, so this project is Completed. Reduce a phase\'s progress first if work has been reopened.', 'ALREADY_COMPLETE');
            if (next.status === 'Completed') { next.completed_at = new Date(); next.actual_end = v.today(); }
            else if (current.status === 'Completed') { next.completed_at = null; next.actual_end = null; }
        }
        const fields = Object.keys(next);
        if (fields.length === 0) return { project: await projectModel.getProject(db, projectId), changed: [] };
        const sets = fields.map((field, i) => `${field} = $${i + 3}`);
        await db.query(`UPDATE projects SET ${sets.join(', ')}, updated_by = $2, version = version + 1, updated_at = clock_timestamp() WHERE id = $1`, [projectId, actor.id, ...fields.map((f) => next[f])]);
        const SKIP = ['client_name', 'site_engineer', 'completed_at', 'actual_end'];
        const shown = fields.filter((f) => !SKIP.includes(f));
        await authModel.recordAudit(db, { event: 'project_updated', actorId: actor.id, detail: { project_id: projectId, fields }, ip,
            before: Object.fromEntries(shown.map((f) => [f, f === 'client_id' ? current.client_name : f === 'site_engineer_id' ? current.site_engineer : toDay(current[f])])),
            after: Object.fromEntries(shown.map((f) => [f, f === 'client_id' ? next.client_name : f === 'site_engineer_id' ? next.site_engineer ?? null : next[f]])),
            labels: PROJECT_LABELS });
        return { project: await projectModel.getProject(db, projectId), changed: fields };
    });
}

// DATE values come back from SELECT * as JS Dates at local midnight; format them without timezone drift.
const toDay = (value) => (value instanceof Date ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}` : value);

/** Brings a deleted project back exactly as it was (its phases, finance and documents were never touched by the delete). */
export async function restore(actor, projectId, ip) {
    if (!canManage(actor)) throw new HttpError(403, 'Only an admin or project manager can restore a project');
    return withTransaction(async (db) => {
        const current = await projectModel.lockAnyProject(db, projectId);
        if (!current) throw new HttpError(404, 'Project not found');
        if (!current.deleted_at) throw new HttpError(409, 'This project is not deleted', 'NOT_DELETED');
        if (current.client_id) {
            const client = await db.query('SELECT deleted_at FROM clients WHERE id = $1 FOR SHARE', [current.client_id]);
            if (client.rows[0]?.deleted_at) throw new HttpError(409, 'The project\'s client has been deleted. Restore the client first.', 'CLIENT_DELETED');
        }
        await db.query('UPDATE projects SET deleted_at = NULL, deleted_by = NULL, updated_by = $2, version = version + 1, updated_at = clock_timestamp() WHERE id = $1', [projectId, actor.id]);
        await audit(db, 'project_restored', actor, projectId, { name: current.name }, ip);
        return { project: await projectModel.getProject(db, projectId) };
    });
}

export async function remove(actor, projectId, ip) {
    return withTransaction(async (db) => {
        const current = await projectModel.lockProject(db, projectId);
        if (!current) throw new HttpError(404, 'Project not found');
        if (!canManage(actor)) throw new HttpError(403, 'Only an admin or project manager can do this');
        await db.query('UPDATE projects SET deleted_at = clock_timestamp(), deleted_by = $2, updated_by = $2, version = version + 1 WHERE id = $1', [projectId, actor.id]);
        await audit(db, 'project_deleted', actor, projectId, { name: current.name }, ip);
    });
}

// ---- phases --------------------------------------------------------------------------------------------------------

async function renumber(db, projectId, movedId, position) {
    const phases = (await projectModel.listPhases(db, projectId)).filter((phase) => phase.id !== movedId);
    if (movedId !== null) phases.splice(Math.min(Math.max(position - 1, 0), phases.length), 0, { id: movedId });
    for (const [index, phase] of phases.entries()) {
        await db.query('UPDATE project_phases SET sequence_order = $2 WHERE id = $1 AND sequence_order IS DISTINCT FROM $2', [phase.id, index + 1]);
    }
}

export async function listPhases(user, projectId) {
    await loadProject(pool, user, projectId);
    const phases = await projectModel.listPhases(pool, projectId);
    if (!canViewFinance(user)) return phases;
    // Approved change orders linked to a phase are shown as an indicator; they never change the phase's progress.
    const variations = await changeOrderModel.variationsByPhase(pool, projectId);
    return phases.map((phase) => ({ ...phase, approved_variation_count: variations[phase.id]?.count ?? 0, approved_variation_amount: variations[phase.id]?.amount ?? 0 }));
}

export async function createPhase(actor, projectId, body, ip) {
    if (!canManage(actor)) throw new HttpError(403, 'Only an admin or project manager can do this');
    v.requireBody(body);
    const name = v.text(body.name, 'Phase name', { max: 150, required: true });
    const description = v.text(body.description, 'Description', { max: 2000 });
    const start = v.date(body.planned_start, 'Planned start');
    const end = v.date(body.planned_end, 'Planned end');
    v.dateRange(start, end, 'Planned end');
    const status = body.status === undefined ? 'not_started' : v.oneOf(body.status, 'Status', PHASE_STATUSES);
    const progress = body.progress === undefined || body.progress === '' ? 0 : v.percent(body.progress, 'Progress');
    if (status === 'not_started' && progress > 0) throw new HttpError(400, 'A phase that has not started cannot have progress');
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw new HttpError(404, 'Project not found');
        await loadProject(db, actor, projectId, 'manage');
        const count = (await projectModel.listPhases(db, projectId)).length;
        if (count >= 50) throw new HttpError(409, 'A project can have at most 50 phases');
        const position = body.sequence_order === undefined ? count + 1 : v.id(body.sequence_order, 'Sequence');
        const { rows } = await db.query(
            `INSERT INTO project_phases (project_id, name, description, sequence_order, planned_start, planned_end, status, progress, initial_progress, created_by, updated_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9, $9) RETURNING id`,
            [projectId, name, description, count + 1, start, end, status, progress, actor.id],
        );
        const phaseId = rows[0].id;
        await renumber(db, projectId, phaseId, position);
        await reconcilePhase(db, phaseId);
        await reconcileProject(db, projectId);
        await audit(db, 'project_phase_created', actor, projectId, { phase_id: phaseId, name }, ip);
        return { phase: await projectModel.getPhase(db, projectId, phaseId), project: await projectModel.getProject(db, projectId) };
    });
}

export async function updatePhase(actor, projectId, phaseId, body, ip) {
    if (!canManage(actor)) throw new HttpError(403, 'Only an admin or project manager can do this');
    v.requireBody(body);
    const expected = v.version(body);
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw new HttpError(404, 'Project not found');
        await loadProject(db, actor, projectId, 'manage');
        const phase = await projectModel.lockPhase(db, projectId, phaseId);
        if (!phase) throw new HttpError(404, 'Phase not found');
        if (expected !== undefined && expected !== phase.version) throw v.stale();

        const next = {};
        if (body.name !== undefined) next.name = v.text(body.name, 'Phase name', { max: 150, required: true });
        if (body.description !== undefined) next.description = v.text(body.description, 'Description', { max: 2000 });
        if (body.planned_start !== undefined) next.planned_start = v.date(body.planned_start, 'Planned start');
        if (body.planned_end !== undefined) next.planned_end = v.date(body.planned_end, 'Planned end');
        v.dateRange('planned_start' in next ? next.planned_start : toDay(phase.planned_start), 'planned_end' in next ? next.planned_end : toDay(phase.planned_end), 'Planned end');
        if (body.status !== undefined) next.status = v.oneOf(body.status, 'Status', PHASE_STATUSES);
        const progressGiven = body.progress !== undefined && body.progress !== '';
        let target = progressGiven ? v.percent(body.progress, 'Progress') : Number(phase.progress);
        if (next.status === 'completed') target = 100;
        if (next.status === 'not_started' && target > 0) throw new HttpError(400, 'A phase that has not started cannot have progress');

        const fields = Object.keys(next);
        if (fields.length) {
            const sets = fields.map((field, i) => `${field} = $${i + 3}`);
            await db.query(`UPDATE project_phases SET ${sets.join(', ')}, updated_by = $2 WHERE id = $1`, [phaseId, actor.id, ...fields.map((f) => next[f])]);
        }
        // A manual progress change becomes part of the history, so it is the "latest event" until a newer update arrives.
        if (target !== Number(phase.progress)) {
            await db.query(
                `INSERT INTO project_tracking_updates (project_id, phase_id, event_type, description, reported_progress, tracking_status, update_date, created_by, updated_by)
                 VALUES ($1, $2, 'manual', $3, $4, $5, $6, $7, $7)`,
                [projectId, phaseId, 'Progress adjusted manually', target, phase.health ?? 'on_track', v.today(), actor.id],
            );
        }
        if (body.sequence_order !== undefined) await renumber(db, projectId, phaseId, v.id(body.sequence_order, 'Sequence'));
        await db.query('UPDATE project_phases SET version = version + 1, updated_at = clock_timestamp() WHERE id = $1', [phaseId]);
        await reconcilePhase(db, phaseId);
        await reconcileProject(db, projectId);
        await audit(db, 'project_phase_updated', actor, projectId, { phase_id: phaseId, fields: [...fields, ...(target !== Number(phase.progress) ? ['progress'] : []), ...(body.sequence_order !== undefined ? ['sequence_order'] : [])] }, ip);
        return { phase: await projectModel.getPhase(db, projectId, phaseId), project: await projectModel.getProject(db, projectId) };
    });
}

export async function removePhase(actor, projectId, phaseId, ip) {
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw new HttpError(404, 'Project not found');
        await loadProject(db, actor, projectId, 'manage');
        const phase = await projectModel.lockPhase(db, projectId, phaseId);
        if (!phase) throw new HttpError(404, 'Phase not found');
        // The phase is archived together with its progress history; uploaded files stay on disk and in the database.
        await db.query('UPDATE project_tracking_updates SET deleted_at = clock_timestamp(), deleted_by = $2 WHERE phase_id = $1 AND deleted_at IS NULL', [phaseId, actor.id]);
        await db.query('UPDATE project_phases SET deleted_at = clock_timestamp(), updated_by = $2, version = version + 1 WHERE id = $1', [phaseId, actor.id]);
        await renumber(db, projectId, null, 0);
        await reconcileProject(db, projectId);
        await audit(db, 'project_phase_deleted', actor, projectId, { phase_id: phaseId, name: phase.name }, ip);
        return { project: await projectModel.getProject(db, projectId), phases: await projectModel.listPhases(db, projectId) };
    });
}
