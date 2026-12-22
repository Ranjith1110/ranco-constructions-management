import { worksOnBusinessData } from '../utils/companyScope.js';
import { CLOSED_PROJECT_STATUSES } from '../utils/projectConstants.js';

// Read/write queries for projects and their phases. Dates are returned as YYYY-MM-DD text (no timezone shifting)
// and money as plain numbers. Overall progress is always derived here from the live phases - it is never stored as truth.

const D = (column) => `to_char(${column}, 'YYYY-MM-DD')`;
const CLOSED = CLOSED_PROJECT_STATUSES.map((s) => `'${s}'`).join(', ');

export const PROJECT_SELECT = `
    SELECT p.id, p.name, p.client_id, COALESCE(c.name, p.client_name) AS client_name, c.company AS client_company,
           p.site_engineer_id, COALESCE(u.name, p.site_engineer) AS site_engineer_name, (u.deleted_at IS NOT NULL) AS engineer_removed,
           p.location, p.latitude::float8 AS latitude, p.longitude::float8 AS longitude, p.budget::float8 AS budget,
           ${D('p.planned_start')} AS planned_start, ${D('p.planned_end')} AS planned_end, ${D('p.actual_start')} AS actual_start,
           p.status, p.description,
           COALESCE(ph.phase_count, 0) AS phase_count, COALESCE(ph.completed_phases, 0) AS completed_phases,
           COALESCE(ph.overall, 0)::float8 AS overall_progress,
           (COALESCE(ph.issue_phases, 0) > 0 AND p.status NOT IN (${CLOSED})) AS has_issues,
           (SELECT COUNT(*)::int FROM project_documents d WHERE d.project_id = p.id AND d.deleted_at IS NULL) AS document_count,
           p.created_by, p.created_at, p.updated_at, p.version
    FROM projects p
    LEFT JOIN clients c ON c.id = p.client_id
    LEFT JOIN users u ON u.id = p.site_engineer_id
    LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS phase_count,
               COUNT(*) FILTER (WHERE status = 'completed')::int AS completed_phases,
               ROUND(AVG(progress), 2) AS overall,
               COUNT(*) FILTER (WHERE status <> 'completed' AND health IN ('delayed', 'blocked'))::int AS issue_phases
        FROM project_phases WHERE project_id = p.id AND deleted_at IS NULL
    ) ph ON true`;

export const escapeLike = (value) => value.replace(/[\\%_]/g, '\\$&');

export async function getProject(db, id) {
    const { rows } = await db.query(`${PROJECT_SELECT} WHERE p.id = $1 AND p.deleted_at IS NULL`, [id]);
    return rows[0] ?? null;
}

export async function getAnyProject(db, id) {
    const { rows } = await db.query(`${PROJECT_SELECT} WHERE p.id = $1`, [id]);
    return rows[0] ?? null;
}

/** Locks a project row whether or not it is soft-deleted (restore only). */
export async function lockAnyProject(db, id) {
    const { rows } = await db.query('SELECT * FROM projects WHERE id = $1 FOR UPDATE', [id]);
    return rows[0] ?? null;
}

/** Locks the project row for the rest of the transaction (serialises phase / tracking / progress changes). */
export async function lockProject(db, id) {
    const { rows } = await db.query('SELECT * FROM projects WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
    return rows[0] ?? null;
}

/** Builds the WHERE for lists and statistics. `scope.engineerId` limits a Site Engineer to their own projects. */
export function where({ search, clientId, engineerId, status, issues, scopeEngineerId, deleted }, values) {
    const clauses = [deleted ? 'p.deleted_at IS NOT NULL' : 'p.deleted_at IS NULL'];
    const add = (sql, value) => { values.push(value); clauses.push(sql.replace('?', `$${values.length}`)); };
    if (scopeEngineerId) add('p.site_engineer_id = ?', scopeEngineerId);
    if (search) {
        values.push(`%${escapeLike(search)}%`);
        const n = `$${values.length}`;
        clauses.push(`(p.name ILIKE ${n} OR COALESCE(c.name, p.client_name) ILIKE ${n} OR COALESCE(u.name, p.site_engineer) ILIKE ${n} OR p.location ILIKE ${n})`);
    }
    if (clientId) add('p.client_id = ?', clientId);
    if (engineerId) add('p.site_engineer_id = ?', engineerId);
    if (status) add('p.status = ?', status);
    if (issues) clauses.push(`COALESCE(ph.issue_phases, 0) > 0 AND p.status NOT IN (${CLOSED})`);
    return clauses.join(' AND ');
}

// Sort keys are a whitelist; the user's value only selects one of these fixed expressions.
export const PROJECT_SORTS = Object.freeze({
    created_at: 'p.created_at',
    name: 'lower(p.name)',
    budget: 'p.budget',
    progress: 'COALESCE(ph.overall, 0)',
    status: 'p.status',
    planned_end: 'p.planned_end',
});

export async function listProjects(db, filters, { page, limit, sort = 'created_at', order = 'desc' }) {
    const values = [];
    const clause = where(filters, values);
    const { rows: count } = await db.query(`SELECT COUNT(*)::int AS total FROM (${PROJECT_SELECT} WHERE ${clause}) t`, values);
    values.push(limit, (page - 1) * limit);
    const { rows } = await db.query(`${PROJECT_SELECT} WHERE ${clause} ORDER BY ${PROJECT_SORTS[sort] ?? PROJECT_SORTS.created_at} ${order === 'asc' ? 'ASC' : 'DESC'} NULLS LAST, p.id DESC LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
    return { projects: rows, total: count[0].total };
}

/** KPI counts for the filter-independent set the caller may see (search/client/engineer filters are NOT applied). */
export async function statistics(db, scopeEngineerId) {
    const values = [];
    const clause = where({ scopeEngineerId }, values);
    const { rows } = await db.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status = 'Ongoing')::int AS ongoing,
                COUNT(*) FILTER (WHERE status = 'Completed')::int AS completed,
                COUNT(*) FILTER (WHERE has_issues)::int AS with_issues,
                COALESCE(SUM(budget), 0)::float8 AS total_budget
         FROM (${PROJECT_SELECT} WHERE ${clause}) t`,
        values,
    );
    return rows[0];
}

export async function clientOptions(db) {
    const { rows } = await db.query(`SELECT id, name, company FROM clients WHERE status <> 'Inactive' AND deleted_at IS NULL ORDER BY name ASC, id ASC LIMIT 1000`);
    return rows;
}

export async function engineerOptions(db) {
    const { rows } = await db.query(`SELECT id, name FROM users WHERE role = 'site_engineer' AND status = 'active' AND deleted_at IS NULL AND ${worksOnBusinessData()} ORDER BY name ASC, id ASC LIMIT 1000`);
    return rows;
}

export async function findClient(db, id) {
    return (await db.query('SELECT id, name FROM clients WHERE id = $1 AND deleted_at IS NULL FOR SHARE', [id])).rows[0] ?? null;
}

export async function findActiveEngineer(db, id) {
    return (await db.query(`SELECT id, name FROM users WHERE id = $1 AND role = 'site_engineer' AND status = 'active' AND deleted_at IS NULL AND ${worksOnBusinessData()}`, [id])).rows[0] ?? null;
}

// ---- phases ---------------------------------------------------------------------------------------------------

const PHASE_SELECT = `
    SELECT id, project_id, name, description, sequence_order, ${D('planned_start')} AS planned_start, ${D('planned_end')} AS planned_end,
           ${D('actual_start')} AS actual_start, ${D('actual_end')} AS actual_end, status, progress::float8 AS progress, health,
           (SELECT COUNT(*)::int FROM phase_crew_assignments c JOIN project_labour_assignments a ON a.id = c.assignment_id
             WHERE c.phase_id = project_phases.id AND c.removed_at IS NULL AND a.status = 'active') AS crew_count,
           COALESCE((SELECT json_agg(json_build_object('worker_id', w.id, 'name', w.name, 'category', cat.name, 'worker_status', w.status, 'assigned_at', c.assigned_at) ORDER BY lower(w.name), w.id)
                       FROM phase_crew_assignments c JOIN project_labour_assignments a ON a.id = c.assignment_id JOIN labour_workers w ON w.id = a.worker_id LEFT JOIN labour_categories cat ON cat.id = w.category_id
                      WHERE c.phase_id = project_phases.id AND c.removed_at IS NULL AND a.status = 'active'), '[]'::json) AS crew_members,
           created_at, updated_at, version
    FROM project_phases`;

export async function listPhases(db, projectId) {
    const { rows } = await db.query(`${PHASE_SELECT} WHERE project_id = $1 AND deleted_at IS NULL ORDER BY sequence_order ASC, id ASC`, [projectId]);
    return rows;
}

export async function getPhase(db, projectId, phaseId) {
    const { rows } = await db.query(`${PHASE_SELECT} WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL`, [phaseId, projectId]);
    return rows[0] ?? null;
}

export async function lockPhase(db, projectId, phaseId) {
    const { rows } = await db.query('SELECT * FROM project_phases WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL FOR UPDATE', [phaseId, projectId]);
    return rows[0] ?? null;
}

/** Live projects of one client, in the same shape (and with the same progress calculation) as the project list. */
export async function listByClient(db, clientId, { engineerId } = {}) {
    const params = [clientId];
    let scope = '';
    if (engineerId) { params.push(engineerId); scope = `AND p.site_engineer_id = $${params.length}`; }
    const { rows } = await db.query(`${PROJECT_SELECT} WHERE p.client_id = $1 AND p.deleted_at IS NULL ${scope} ORDER BY p.id DESC`, params);
    return rows;
}
