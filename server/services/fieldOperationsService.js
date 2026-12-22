import pool from '../config/db.js';
import * as projectModel from '../models/projectModel.js';
import * as labour from './labourService.js';
import { ATTENDANCE_STATUSES } from '../utils/projectConstants.js';
import { HttpError } from '../utils/httpError.js';
import { canManage, canTrack, canViewFinance, loadProject } from './projectAccess.js';
import * as v from './projectValidation.js';

// Field Operations = a daily-attendance workspace over the EXISTING labour tables (labour_workers, project_labour_assignments,
// labour_attendance, labour_wage_rates, phase_crew_assignments). It owns no tables. Every attendance write goes through
// labourService.markAttendance, the same function the project Employees tab uses, so both screens share one set of records
// and one wage calculation (the rate in force on the day is stored on the attendance row).
//   Total days worked = present + half x 0.5      Marked = present + half + absent + leave      Not marked = eligible - marked
const bad = (status, message, code) => new HttpError(status, message, code);
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const num = (x) => Number(x ?? 0);
const money = (user) => canViewFinance(user);
const STATUSES = Object.keys(ATTENDANCE_STATUSES);
const MAX_PAGE = 100;

const pageOf = (query) => {
    const page = Math.max(1, Math.floor(Number(query.page ?? 1)) || 1);
    const limit = Math.min(MAX_PAGE, Math.max(1, Math.floor(Number(query.limit ?? 25)) || 25));
    return { page, limit };
};

// ---- projects -------------------------------------------------------------------------------------------------------

export async function projects(user) {
    const values = [];
    let scope = '';
    if (user.role === 'site_engineer') { values.push(user.id); scope = ` AND p.site_engineer_id = $${values.length}`; }
    const { rows } = await pool.query(
        `SELECT p.id, p.name, p.status, COALESCE(c.name, p.client_name) AS client_name,
                (SELECT COUNT(*)::int FROM project_labour_assignments a JOIN labour_workers w ON w.id = a.worker_id WHERE a.project_id = p.id AND a.status = 'active' AND w.status = 'active') AS active_workers
           FROM projects p LEFT JOIN clients c ON c.id = p.client_id
          WHERE p.deleted_at IS NULL${scope} ORDER BY lower(p.name), p.id LIMIT 500`, values);
    return { projects: rows, today: v.today(), time_zone: 'business', statuses: ATTENDANCE_STATUSES, can_manage: canManage(user), can_see_wages: money(user) };
}

// ---- daily attendance -----------------------------------------------------------------------------------------------

function dayOf(value, today) {
    const date = v.date(value ?? today, 'Date') ?? today;
    if (date > today) throw bad(400, 'Attendance cannot be viewed or marked for a future date');
    return date;
}

/** Workers eligible on a date: engagement covers the date, and the worker is active (or already has a mark that day). One row per worker. */
async function roster(db, projectId, date) {
    const { rows } = await db.query(
        `SELECT DISTINCT ON (a.worker_id) a.id AS assignment_id, a.worker_id, w.name, w.status AS worker_status, c.name AS category_name, a.joining_date::text AS joining_date, a.end_date::text AS end_date,
                t.id AS attendance_id, t.status AS attendance_status, t.earned, t.daily_wage AS marked_wage, t.updated_at, u.name AS updated_by_name,
                op.id AS other_project_id, op.name AS other_project_name,
                (SELECT COALESCE(array_agg(DISTINCT ph.name ORDER BY ph.name), '{}') FROM phase_crew_assignments pc JOIN project_phases ph ON ph.id = pc.phase_id AND ph.deleted_at IS NULL
                  WHERE pc.assignment_id = a.id AND pc.removed_at IS NULL) AS phases,
                (SELECT r.daily_wage FROM labour_wage_rates r WHERE r.assignment_id = a.id AND r.effective_from <= $2::date ORDER BY r.effective_from DESC LIMIT 1) AS wage_on_date
           FROM project_labour_assignments a
           JOIN labour_workers w ON w.id = a.worker_id
           LEFT JOIN labour_categories c ON c.id = w.category_id
           LEFT JOIN labour_attendance t ON t.assignment_id = a.id AND t.work_date = $2::date
           LEFT JOIN users u ON u.id = t.updated_by
           LEFT JOIN labour_attendance o ON o.worker_id = a.worker_id AND o.work_date = $2::date AND o.project_id <> a.project_id
           LEFT JOIN projects op ON op.id = o.project_id
          WHERE a.project_id = $1 AND a.joining_date <= $2::date AND (a.end_date IS NULL OR a.end_date >= $2::date) AND (w.status = 'active' OR t.id IS NOT NULL)
          ORDER BY a.worker_id, (t.id IS NULL), a.joining_date DESC, a.id DESC`, [projectId, date]);
    return rows.sort((x, y) => x.name.localeCompare(y.name) || x.assignment_id - y.assignment_id);
}

export function summarise(statuses) {
    const s = { total_workers: statuses.length, present: 0, half: 0, absent: 0, leave: 0, marked: 0, not_marked: 0, days_worked: 0 };
    for (const st of statuses) { if (st) { s[st] += 1; s.marked += 1; } }
    s.not_marked = s.total_workers - s.marked;
    s.days_worked = s.present + s.half * 0.5;
    return s;
}

export async function daily(user, query) {
    const projectId = v.id(Number(query.project_id), 'Project');
    const project = await loadProject(pool, user, projectId);
    const today = v.today();
    const date = dayOf(query.date, today);
    const rows = await roster(pool, projectId, date);
    const tracker = canTrack(user, project);
    const manager = canManage(user);
    const windowOk = manager || date >= addDays(today, -6);
    const showMoney = money(user);
    const workers = rows.map((r) => {
        const blocked = r.other_project_id && !r.attendance_id ? r.other_project_name : null;
        const reason = !tracker ? 'You can view attendance but not change it'
            : !windowOk ? 'Only an admin or project manager can change attendance older than 7 days'
                : r.worker_status !== 'active' && !r.attendance_id ? 'The worker is inactive'
                    : blocked ? `Already marked on ${blocked} for this date` : null;
        return {
            assignment_id: r.assignment_id, worker_id: r.worker_id, name: r.name, category_name: r.category_name, phases: r.phases,
            status: r.attendance_status, can_mark: !reason && (r.worker_status === 'active' || manager), blocked_reason: reason,
            updated_at: r.updated_at, updated_by_name: r.updated_by_name,
            ...(showMoney ? { daily_wage: r.attendance_id ? num(r.marked_wage) : r.wage_on_date === null ? null : num(r.wage_on_date), earned: r.attendance_id ? num(r.earned) : null } : {}),
        };
    });
    return { project: { id: project.id, name: project.name, status: project.status }, date, today, is_today: date === today, summary: summarise(rows.map((r) => r.attendance_status)), workers, can_mark: tracker && windowOk, can_see_wages: showMoney };
}

/** Marks one worker via the shared service. A repeat of the saved status changes nothing and records nothing. */
export async function mark(actor, body, ip) {
    v.requireBody(body);
    const projectId = v.id(Number(body.project_id), 'Project');
    const entries = Array.isArray(body.entries) ? body.entries : [{ assignment_id: body.assignment_id, work_date: body.work_date, status: body.status }];
    const result = await labour.markAttendance(actor, projectId, { entries, reason: body.reason }, ip);
    const date = entries[0]?.work_date ?? v.today();
    const view = entries.length === 1 || entries.every((e) => (e.work_date ?? date) === date) ? await daily(actor, { project_id: projectId, date }) : null;
    return { ...result, ...(view ? { daily: view } : {}) };
}

// ---- reporting ------------------------------------------------------------------------------------------------------

function period(query, today) {
    const range = query.range ?? 'last7';
    let from; let to = today;
    if (range === 'today') from = today;
    else if (range === 'last7') from = addDays(today, -6);
    else if (range === 'month') from = `${today.slice(0, 7)}-01`;
    else if (range === 'custom') { from = v.date(query.from, 'From date'); to = v.date(query.to ?? today, 'To date') ?? today; if (!from) throw bad(400, 'Choose a From date'); }
    else throw bad(400, 'Range is not valid');
    if (to > today) to = today;
    if (to < from) throw bad(400, 'The To date cannot be before the From date');
    if (Date.parse(to) - Date.parse(from) > 366 * 86400000) throw bad(400, 'Choose a period of one year or less');
    return { from, to, range };
}

/** Shared filter: attendance rows the caller may see, inside the period. Engineers only see their own projects. */
function filters(user, query, { from, to }) {
    const values = [from, to];
    const where = ['t.work_date BETWEEN $1 AND $2'];
    let projectId;
    if (query.project_id) { projectId = v.id(Number(query.project_id), 'Project'); values.push(projectId); where.push(`t.project_id = $${values.length}`); }
    if (user.role === 'site_engineer') { values.push(user.id); where.push(`p.site_engineer_id = $${values.length}`); }
    const text = query.worker?.trim();
    if (text) { values.push(`%${projectModel.escapeLike(text.slice(0, 100))}%`); where.push(`w.name ILIKE $${values.length}`); }
    if (query.category_id) { values.push(v.id(Number(query.category_id), 'Category')); where.push(`w.category_id = $${values.length}`); }
    if (query.status) { values.push(v.oneOf(query.status, 'Status', STATUSES)); where.push(`t.status = $${values.length}`); }
    const narrowed = Boolean(text || query.category_id || query.status);
    return { values, where: where.join(' AND '), projectId, narrowed };
}

const BASE = `FROM labour_attendance t JOIN projects p ON p.id = t.project_id JOIN labour_workers w ON w.id = t.worker_id LEFT JOIN labour_categories c ON c.id = w.category_id`;
const COUNTS = `COUNT(*) FILTER (WHERE t.status = 'present')::int AS present, COUNT(*) FILTER (WHERE t.status = 'half')::int AS half,
                COUNT(*) FILTER (WHERE t.status = 'absent')::int AS absent, COUNT(*) FILTER (WHERE t.status = 'leave')::int AS leave`;

export async function records(user, query) {
    const today = v.today();
    const per = period(query, today);
    const view = query.view === 'day' ? 'day' : 'worker';
    const { page, limit } = pageOf(query);
    if (query.project_id) await loadProject(pool, user, v.id(Number(query.project_id), 'Project'));
    const f = filters(user, query, per);
    const showMoney = money(user);
    const [totals] = (await pool.query(`SELECT ${COUNTS}, COALESCE(SUM(t.wage_factor), 0)::float8 AS payable_days, COALESCE(SUM(t.earned), 0)::float8 AS earned ${BASE} WHERE ${f.where}`, f.values)).rows;
    const summary = { present: totals.present, half: totals.half, absent: totals.absent, leave: totals.leave, total_days_worked: totals.present + totals.half * 0.5, payable_days: totals.payable_days, ...(showMoney ? { earned: totals.earned } : {}) };
    if (view === 'worker') {
        const group = 't.assignment_id, t.worker_id, w.name, c.name, t.project_id, p.name';
        const total = (await pool.query(`SELECT COUNT(*)::int AS n FROM (SELECT 1 ${BASE} WHERE ${f.where} GROUP BY ${group}) g`, f.values)).rows[0].n;
        const vals = [...f.values, limit, (page - 1) * limit];
        const { rows } = await pool.query(
            `SELECT t.assignment_id, t.worker_id, w.name, c.name AS category_name, t.project_id, p.name AS project_name, ${COUNTS},
                    COALESCE(SUM(t.wage_factor), 0)::float8 AS payable_days, COALESCE(SUM(t.earned), 0)::float8 AS earned
               ${BASE} WHERE ${f.where} GROUP BY ${group} ORDER BY lower(w.name), t.assignment_id LIMIT $${vals.length - 1} OFFSET $${vals.length}`, vals);
        return { view, ...per, summary, page, limit, total, can_see_wages: showMoney, rows: rows.map((r) => ({ ...r, total_days_worked: r.present + r.half * 0.5, ...(showMoney ? {} : { earned: undefined }) })) };
    }
    return { view, ...per, summary, page, limit, can_see_wages: showMoney, ...await byDay(user, query, per, f, { page, limit }) };
}

async function byDay(user, query, per, f, { page, limit }) {
    const elig = `(SELECT COUNT(*)::int FROM project_labour_assignments a JOIN labour_workers w2 ON w2.id = a.worker_id
                    WHERE a.project_id = b.project_id AND a.joining_date <= b.work_date AND (a.end_date IS NULL OR a.end_date >= b.work_date)
                      AND (w2.status = 'active' OR EXISTS (SELECT 1 FROM labour_attendance x WHERE x.assignment_id = a.id AND x.work_date = b.work_date)))`;
    const marks = `SELECT t.project_id, t.work_date, COUNT(*)::int AS marked, ${COUNTS} ${BASE} WHERE ${f.where} GROUP BY t.project_id, t.work_date`;
    const span = (Date.parse(per.to) - Date.parse(per.from)) / 86400000;
    let source;
    const values = [...f.values];
    if (f.projectId && span <= 92) {
        // a single project over a short period lists every date, so days nobody was marked are visible too
        values.push(f.projectId);
        source = `SELECT $${values.length}::int AS project_id, d::date AS work_date, COALESCE(m.marked, 0) AS marked, COALESCE(m.present, 0) AS present, COALESCE(m.half, 0) AS half, COALESCE(m.absent, 0) AS absent, COALESCE(m.leave, 0) AS leave
                    FROM generate_series($1::date, $2::date, '1 day') d LEFT JOIN (${marks}) m ON m.work_date = d::date`;
    } else source = marks;
    const wrapped = `SELECT b.*, p.name AS project_name, ${f.narrowed ? 'NULL::int' : elig} AS eligible FROM (${source}) b JOIN projects p ON p.id = b.project_id`;
    const visible = `SELECT * FROM (${wrapped}) r WHERE r.marked > 0 OR COALESCE(r.eligible, 0) > 0`;
    const total = (await pool.query(`SELECT COUNT(*)::int AS n FROM (${visible}) q`, values)).rows[0].n;
    const vals = [...values, limit, (page - 1) * limit];
    const { rows } = await pool.query(`${visible} ORDER BY work_date DESC, lower(project_name), project_id LIMIT $${vals.length - 1} OFFSET $${vals.length}`, vals);
    return {
        total, note: f.narrowed ? 'Not Marked is not shown while a worker, category or status filter is applied.' : null,
        rows: rows.map((r) => ({ work_date: typeof r.work_date === 'string' ? r.work_date : new Date(r.work_date.getTime() - r.work_date.getTimezoneOffset() * 60000).toISOString().slice(0, 10), project_id: r.project_id, project_name: r.project_name, total_workers: r.eligible, marked: r.marked, present: r.present, half: r.half, absent: r.absent, leave: r.leave, not_marked: r.eligible === null ? null : Math.max(r.eligible - r.marked, 0) })),
    };
}

/** One worker's attendance rows for the history drill-down. */
export async function workerHistory(user, query) {
    const assignmentId = v.id(Number(query.assignment_id), 'Worker');
    const a = (await pool.query('SELECT a.id, a.project_id, w.name FROM project_labour_assignments a JOIN labour_workers w ON w.id = a.worker_id WHERE a.id = $1', [assignmentId])).rows[0];
    if (!a) throw bad(404, 'Worker not found');
    await loadProject(pool, user, a.project_id);
    const per = period({ range: query.range ?? 'month', from: query.from, to: query.to }, v.today());
    const { rows } = await pool.query(
        `SELECT t.work_date::text AS work_date, t.status, t.earned, t.daily_wage, u.name AS updated_by_name, t.updated_at,
                (SELECT COUNT(*)::int FROM labour_attendance_history h WHERE h.attendance_id = t.id) AS revisions
           FROM labour_attendance t LEFT JOIN users u ON u.id = t.updated_by
          WHERE t.assignment_id = $1 AND t.work_date BETWEEN $2 AND $3 ORDER BY t.work_date DESC LIMIT 400`, [assignmentId, per.from, per.to]);
    const showMoney = money(user);
    return { worker: { assignment_id: a.id, name: a.name }, ...per, rows: rows.map((r) => ({ work_date: r.work_date, status: r.status, updated_by_name: r.updated_by_name, updated_at: r.updated_at, revisions: r.revisions, ...(showMoney ? { earned: num(r.earned), daily_wage: num(r.daily_wage) } : {}) })) };
}

// ---- labour register ------------------------------------------------------------------------------------------------

export async function register(user, query) {
    const { page, limit } = pageOf(query);
    const values = [];
    const where = ['TRUE'];
    const engineer = user.role === 'site_engineer';
    let scopeProj = 'p.deleted_at IS NULL';
    if (engineer) { values.push(user.id); scopeProj += ` AND p.site_engineer_id = $${values.length}`; where.push(`EXISTS (SELECT 1 FROM project_labour_assignments a JOIN projects p ON p.id = a.project_id WHERE a.worker_id = w.id AND ${scopeProj})`); }
    const text = query.search?.trim();
    if (text) {
        values.push(`%${projectModel.escapeLike(text.slice(0, 100))}%`);
        const i = values.length;
        where.push(`(w.name ILIKE $${i} OR c.name ILIKE $${i} OR w.phone ILIKE $${i} OR EXISTS (SELECT 1 FROM project_labour_assignments a JOIN projects p ON p.id = a.project_id WHERE a.worker_id = w.id AND a.status = 'active' AND ${scopeProj} AND p.name ILIKE $${i}))`);
    }
    if (query.category_id) { values.push(v.id(Number(query.category_id), 'Category')); where.push(`w.category_id = $${values.length}`); }
    if (query.status) { values.push(v.oneOf(query.status, 'Status', ['active', 'inactive'])); where.push(`w.status = $${values.length}`); }
    if (query.project_id) { values.push(v.id(Number(query.project_id), 'Project')); where.push(`EXISTS (SELECT 1 FROM project_labour_assignments a WHERE a.worker_id = w.id AND a.status = 'active' AND a.project_id = $${values.length})`); }
    const from = `FROM labour_workers w LEFT JOIN labour_categories c ON c.id = w.category_id WHERE ${where.join(' AND ')}`;
    const total = (await pool.query(`SELECT COUNT(*)::int AS n ${from}`, values)).rows[0].n;
    const vals = [...values, limit, (page - 1) * limit];
    const { rows } = await pool.query(
        `SELECT w.id, w.name, w.phone, w.status, w.version, w.category_id, c.name AS category_name, c.active AS category_active, w.created_at,
                (SELECT COALESCE(json_agg(json_build_object('assignment_id', a.id, 'project_id', a.project_id, 'project_name', p.name, 'joining_date', a.joining_date::text,
                        'daily_wage', (SELECT r.daily_wage::float8 FROM labour_wage_rates r WHERE r.assignment_id = a.id AND r.effective_from <= $${vals.length + 1}::date ORDER BY r.effective_from DESC LIMIT 1)) ORDER BY p.name), '[]'::json)
                   FROM project_labour_assignments a JOIN projects p ON p.id = a.project_id WHERE a.worker_id = w.id AND a.status = 'active' AND ${scopeProj}) AS projects
           ${from} ORDER BY lower(w.name), w.id LIMIT $${vals.length - 1} OFFSET $${vals.length}`, [...vals, v.today()]);
    const showMoney = money(user);
    return {
        total, page, limit, can_see_wages: showMoney, can_manage: canManage(user),
        categories: await labourCategories(),
        workers: rows.map((r) => ({ ...r, projects: r.projects.map((p) => (showMoney ? p : { ...p, daily_wage: undefined })) })),
    };
}

const labourCategories = () => labour.listCategories();
