import pool from '../config/db.js';
import * as authModel from '../models/authModel.js';
import * as model from '../models/labourModel.js';
import * as projectModel from '../models/projectModel.js';
import { HttpError } from '../utils/httpError.js';
import { LABOUR_PAYMENT_TYPES, PAYMENT_MODES, WAGE_TYPES, ATTENDANCE_STATUSES } from '../utils/projectConstants.js';
import { withTransaction } from '../utils/transaction.js';
import { paise, postTransaction } from './financeLedger.js';
import { canViewFinance, loadProject } from './projectAccess.js';
import * as v from './projectValidation.js';

// Labour = construction workers (never application users). See models/operationsSchema.js for the data model.
//   Earned wage  = daily wage in force on the day x attendance factor (P 1, half 0.5, absent 0, leave 0). The rate and
//                  the amount are stored on the attendance row, so later wage changes never rewrite history.
//   Net balance  = total earned - total paid;  Due = max(net, 0);  Advance = max(-net, 0).

const audit = (db, event, actor, projectId, detail, ip) => authModel.recordAudit(db, { event, actorId: actor.id, detail: { project_id: projectId, ...detail }, ip });
const bad = (status, message, code) => new HttpError(status, message, code);
const nameKey = (name) => name.trim().replace(/\s+/g, ' ').toLowerCase();
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

function phone(value) {
    const raw = v.text(value, 'Phone number', { max: 30 });
    if (!raw) return { phone: null, key: null };
    if (!/^\+?[\d\s\-()]{7,20}$/.test(raw)) throw bad(400, 'Enter a valid phone number');
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) throw bad(400, 'Enter a valid phone number (7 to 15 digits)');
    return { phone: raw, key: digits };
}
function wage(value, label = 'Daily wage') {
    const amount = v.money(value, label);
    if (!(paise(amount) > 0)) throw bad(400, `${label} must be greater than zero`);
    return amount;
}
const wageType = (value) => (value === undefined || value === '' ? 'daily' : v.oneOf(value, 'Wage type', WAGE_TYPES));
const showMoney = (user) => canViewFinance(user);

// ---- categories -----------------------------------------------------------------------------------------------------

export const listCategories = () => model.listCategories(pool);

export async function createCategory(actor, body, ip) {
    if (!['admin', 'project_manager'].includes(actor.role)) throw bad(403, 'Only an admin or project manager can add labour categories');
    v.requireBody(body);
    const name = v.text(body.name, 'Category name', { max: 80, required: true }).replace(/\s+/g, ' ');
    const type = wageType(body.default_wage_type);
    try {
        const { rows } = await pool.query('INSERT INTO labour_categories (name, name_key, default_wage_type, created_by) VALUES ($1, $2, $3, $4) RETURNING id, name, default_wage_type', [name, nameKey(name), type, actor.id]);
        await audit(pool, 'labour_category_created', actor, null, { id: rows[0].id, name }, ip);
        return rows[0];
    } catch (error) {
        if (error.code === '23505') throw bad(409, 'A category with this name already exists', 'DUPLICATE_CATEGORY');
        throw error;
    }
}

const MANAGE_CATEGORIES = 'Only an admin or project manager can manage labour categories';

export async function updateCategory(actor, id, body, ip) {
    if (!['admin', 'project_manager'].includes(actor.role)) throw bad(403, MANAGE_CATEGORIES);
    v.requireBody(body);
    return withTransaction(async (db) => {
        const cur = (await db.query('SELECT id, name, active FROM labour_categories WHERE id = $1 FOR UPDATE', [id])).rows[0];
        if (!cur) throw bad(404, 'Category not found');
        const sets = []; const vals = [id];
        let renamed = null;
        if (body.name !== undefined) {
            const name = v.text(body.name, 'Category name', { max: 80, required: true }).replace(/\s+/g, ' ');
            if (nameKey(name) !== nameKey(cur.name) || name !== cur.name) { vals.push(name, nameKey(name)); sets.push(`name = $${vals.length - 1}`, `name_key = $${vals.length}`); renamed = name; }
        }
        let active = null;
        if (body.active !== undefined) {
            if (typeof body.active !== 'boolean') throw bad(400, 'Active must be true or false');
            if (body.active !== cur.active) { vals.push(body.active); sets.push(`active = $${vals.length}`); active = body.active; }
        }
        if (!sets.length) return { category: (await model.listCategories(db)).find((c) => c.id === id), changed: false };
        try { await db.query(`UPDATE labour_categories SET ${sets.join(', ')}, updated_at = clock_timestamp() WHERE id = $1`, vals); } catch (error) {
            if (error.code === '23505') throw bad(409, 'A category with this name already exists', 'DUPLICATE_CATEGORY');
            throw error;
        }
        if (renamed) await audit(db, 'labour_category_updated', actor, null, { id, name: renamed, previous: cur.name, next: renamed }, ip);
        if (active !== null) await audit(db, active ? 'labour_category_activated' : 'labour_category_deactivated', actor, null, { id, name: renamed ?? cur.name }, ip);
        return { category: (await model.listCategories(db)).find((c) => c.id === id), changed: true };
    });
}

/** Only a category no worker uses can be deleted; anything in use must be deactivated so history stays readable. */
export async function deleteCategory(actor, id, ip) {
    if (!['admin', 'project_manager'].includes(actor.role)) throw bad(403, MANAGE_CATEGORIES);
    return withTransaction(async (db) => {
        const cur = (await db.query('SELECT id, name FROM labour_categories WHERE id = $1 FOR UPDATE', [id])).rows[0];
        if (!cur) throw bad(404, 'Category not found');
        const used = (await db.query('SELECT COUNT(*)::int AS n FROM labour_workers WHERE category_id = $1', [id])).rows[0].n;
        if (used > 0) throw bad(409, `${used} worker${used === 1 ? ' uses' : 's use'} this category, so it cannot be deleted. Deactivate it instead.`, 'CATEGORY_IN_USE');
        await db.query('DELETE FROM labour_categories WHERE id = $1', [id]);
        await audit(db, 'labour_category_deleted', actor, null, { id, name: cur.name }, ip);
        return { deleted: true };
    });
}

// ---- register -------------------------------------------------------------------------------------------------------

export async function list(user, projectId, { search, status }) {
    await loadProject(pool, user, projectId);
    const rows = await model.listAssignments(pool, projectId, v.today(), { search, status, escapeLike: projectModel.escapeLike });
    return { workers: rows.map((r) => model.presentAssignment(r, { showMoney: showMoney(user) })), categories: await model.listCategories(pool, { activeOnly: true }), wage_types: WAGE_TYPES, can_see_wages: showMoney(user) };
}

async function categoryOrThrow(db, id) {
    const { rows } = await db.query('SELECT id, active FROM labour_categories WHERE id = $1', [id]);
    if (!rows[0]) throw bad(400, 'Choose a valid labour category');
    if (!rows[0].active) throw bad(409, 'This labour category is inactive. Activate it or choose another category.', 'CATEGORY_INACTIVE');
}

export async function create(actor, projectId, body, requestKey, ip) {
    await loadProject(pool, actor, projectId, 'manage');
    v.requireBody(body);
    const key = v.requestKey(requestKey);
    const today = v.today();
    const joining = v.date(body.joining_date ?? today, 'Joining date');
    if (joining > addDays(today, 30)) throw bad(400, 'Joining date cannot be more than 30 days in the future');
    const type = wageType(body.wage_type);
    const dailyWage = wage(body.daily_wage);
    const existingWorkerId = body.worker_id ? v.id(Number(body.worker_id), 'Worker') : null;
    const categoryId = body.category_id ? v.id(Number(body.category_id), 'Category') : null;
    const person = existingWorkerId ? null : { name: v.text(body.name, 'Full name', { max: 150, required: true }), ...phone(body.phone) };
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
        if (key) {
            const dup = await db.query('SELECT id FROM project_labour_assignments WHERE created_by = $1 AND client_request_id = $2 AND project_id = $3', [actor.id, key, projectId]);
            if (dup.rows[0]) return { worker: await model.getAssignment(db, projectId, dup.rows[0].id, today).then((r) => model.presentAssignment(r, { showMoney: true })), created: false };
        }
        if (categoryId) await categoryOrThrow(db, categoryId);
        let workerId = existingWorkerId;
        if (workerId) {
            const w = await db.query('SELECT id, status FROM labour_workers WHERE id = $1 FOR UPDATE', [workerId]);
            if (!w.rows[0]) throw bad(404, 'Worker not found');
            if (w.rows[0].status !== 'active') throw bad(409, 'This worker is inactive. Activate the worker before assigning to a project.');
        } else {
            // The same person (same phone number) is one worker identity, reused across projects.
            const found = person.key ? (await db.query('SELECT id, name FROM labour_workers WHERE phone_key = $1', [person.key])).rows[0] : null;
            if (found) {
                if (nameKey(found.name) !== nameKey(person.name)) throw bad(409, `This phone number already belongs to ${found.name}. Use that worker or a different number.`, 'PHONE_IN_USE');
                workerId = found.id;
            } else {
                workerId = (await db.query('INSERT INTO labour_workers (name, phone, phone_key, category_id, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id', [person.name, person.phone, person.key, categoryId, actor.id])).rows[0].id;
                await audit(db, 'labour_worker_created', actor, projectId, { worker_id: workerId }, ip);
            }
        }
        if (categoryId && existingWorkerId) await db.query('UPDATE labour_workers SET category_id = $2, updated_at = clock_timestamp() WHERE id = $1', [workerId, categoryId]);
        const active = await db.query("SELECT id FROM project_labour_assignments WHERE project_id = $1 AND worker_id = $2 AND status = 'active'", [projectId, workerId]);
        if (active.rows[0]) throw bad(409, 'This worker is already assigned to the project', 'ALREADY_ASSIGNED');
        const { rows } = await db.query(
            'INSERT INTO project_labour_assignments (project_id, worker_id, joining_date, wage_type, created_by, client_request_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
            [projectId, workerId, joining, type, actor.id, key ?? null],
        );
        await db.query('INSERT INTO labour_wage_rates (assignment_id, effective_from, daily_wage, created_by) VALUES ($1, $2, $3, $4)', [rows[0].id, joining, dailyWage, actor.id]);
        await audit(db, 'labour_assigned', actor, projectId, { assignment_id: rows[0].id, worker_id: workerId }, ip);
        return { worker: model.presentAssignment(await model.getAssignment(db, projectId, rows[0].id, today), { showMoney: true }), created: true };
    });
}

/** Organisation-level Add Labour. With project_id the worker is also assigned (the established project workflow); without it only the worker master record is created. */
export async function createWorker(actor, body, requestKey, ip) {
    v.requireBody(body);
    if (body.project_id !== undefined && body.project_id !== null && body.project_id !== '') return create(actor, v.id(Number(body.project_id), 'Project'), body, requestKey, ip);
    if (!['admin', 'project_manager'].includes(actor.role)) throw bad(403, 'Only an admin or project manager can add labour');
    const key = v.requestKey(requestKey);
    const person = { name: v.text(body.name, 'Full name', { max: 150, required: true }), ...phone(body.phone) };
    const status = body.status === undefined || body.status === '' ? 'active' : v.oneOf(body.status, 'Status', ['active', 'inactive']);
    const categoryId = body.category_id ? v.id(Number(body.category_id), 'Category') : null;
    if (body.daily_wage !== undefined && body.daily_wage !== null && body.daily_wage !== '') throw bad(400, 'Wages belong to a project assignment. Choose a project to set the daily wage.');
    return withTransaction(async (db) => {
        if (key) {
            const dup = await db.query('SELECT id FROM labour_workers WHERE created_by = $1 AND client_request_id = $2', [actor.id, key]);
            if (dup.rows[0]) return { worker: await workerRow(db, dup.rows[0].id), created: false };
        }
        if (categoryId) await categoryOrThrow(db, categoryId);
        if (person.key) {
            const found = (await db.query('SELECT id, name FROM labour_workers WHERE phone_key = $1', [person.key])).rows[0];
            if (found) {
                if (nameKey(found.name) !== nameKey(person.name)) throw bad(409, `This phone number already belongs to ${found.name}. Use that worker or a different number.`, 'PHONE_IN_USE');
                return { worker: await workerRow(db, found.id), created: false };
            }
        }
        const id = (await db.query('INSERT INTO labour_workers (name, phone, phone_key, category_id, status, created_by, client_request_id) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id', [person.name, person.phone, person.key, categoryId, status, actor.id, key ?? null])).rows[0].id;
        await audit(db, 'labour_worker_created', actor, null, { worker_id: id }, ip);
        return { worker: await workerRow(db, id), created: true };
    });
}

async function workerRow(db, id) {
    const { rows } = await db.query('SELECT w.id, w.name, w.phone, w.status, w.category_id, c.name AS category_name, w.version FROM labour_workers w LEFT JOIN labour_categories c ON c.id = w.category_id WHERE w.id = $1', [id]);
    return rows[0];
}

export async function updateWorker(actor, workerId, body, ip) {
    if (!['admin', 'project_manager'].includes(actor.role)) throw bad(403, 'Only an admin or project manager can edit labour');
    v.requireBody(body);
    return withTransaction(async (db) => {
        const cur = (await db.query('SELECT * FROM labour_workers WHERE id = $1 FOR UPDATE', [workerId])).rows[0];
        if (!cur) throw bad(404, 'Worker not found');
        const expected = v.version(body);
        if (expected !== undefined && expected !== cur.version) throw v.stale();
        const sets = []; const vals = [workerId]; const fields = [];
        if (body.name !== undefined) { vals.push(v.text(body.name, 'Full name', { max: 150, required: true })); sets.push(`name = $${vals.length}`); fields.push('name'); }
        if (body.phone !== undefined) {
            const p = phone(body.phone);
            if (p.key) {
                const clash = await db.query('SELECT name FROM labour_workers WHERE phone_key = $1 AND id <> $2', [p.key, workerId]);
                if (clash.rows[0]) throw bad(409, `This phone number already belongs to ${clash.rows[0].name}`, 'PHONE_IN_USE');
            }
            vals.push(p.phone, p.key); sets.push(`phone = $${vals.length - 1}`, `phone_key = $${vals.length}`); fields.push('phone');
        }
        if (body.category_id !== undefined) {
            const cid = body.category_id ? v.id(Number(body.category_id), 'Category') : null;
            if (cid && cid !== cur.category_id) await categoryOrThrow(db, cid);
            vals.push(cid); sets.push(`category_id = $${vals.length}`); fields.push('category');
        }
        if (body.status !== undefined) { vals.push(v.oneOf(body.status, 'Status', ['active', 'inactive'])); sets.push(`status = $${vals.length}`); fields.push('status'); }
        if (sets.length) {
            await db.query(`UPDATE labour_workers SET ${sets.join(', ')}, updated_at = clock_timestamp(), version = version + 1 WHERE id = $1`, vals);
            await audit(db, 'labour_worker_updated', actor, null, { worker_id: workerId, fields }, ip);
        }
        return { worker: await workerRow(db, workerId) };
    });
}

export async function update(actor, projectId, id, body, ip) {
    await loadProject(pool, actor, projectId, 'manage');
    v.requireBody(body);
    const today = v.today();
    return withTransaction(async (db) => {
        const row = await model.getAssignment(db, projectId, id, today, { lock: true });
        if (!row) throw bad(404, 'Labour record not found');
        const expected = v.version(body);
        if (expected !== undefined && expected !== row.version) throw v.stale();
        const sets = [];
        const vals = [row.worker_id];
        if (body.name !== undefined) { vals.push(v.text(body.name, 'Full name', { max: 150, required: true })); sets.push(`name = $${vals.length}`); }
        if (body.phone !== undefined) {
            const p = phone(body.phone);
            if (p.key) {
                const clash = await db.query('SELECT name FROM labour_workers WHERE phone_key = $1 AND id <> $2', [p.key, row.worker_id]);
                if (clash.rows[0]) throw bad(409, `This phone number already belongs to ${clash.rows[0].name}`, 'PHONE_IN_USE');
            }
            vals.push(p.phone, p.key); sets.push(`phone = $${vals.length - 1}`, `phone_key = $${vals.length}`);
        }
        if (body.category_id !== undefined) {
            const cid = body.category_id ? v.id(Number(body.category_id), 'Category') : null;
            if (cid && cid !== row.category_id) await categoryOrThrow(db, cid);
            vals.push(cid); sets.push(`category_id = $${vals.length}`);
        }
        if (body.worker_status !== undefined) { vals.push(v.oneOf(body.worker_status, 'Status', ['active', 'inactive'])); sets.push(`status = $${vals.length}`); }
        if (sets.length) {
            await db.query(`UPDATE labour_workers SET ${sets.join(', ')}, updated_at = clock_timestamp(), version = version + 1 WHERE id = $1`, vals);
            await audit(db, 'labour_worker_updated', actor, projectId, { worker_id: row.worker_id, fields: sets.map((s) => s.split(' = ')[0]).filter((f) => f !== 'phone_key') }, ip);
        }

        if (body.daily_wage !== undefined) {
            const amount = wage(body.daily_wage);
            const from = v.date(body.wage_effective_from ?? today, 'Wage effective date');
            if (from < row.joining_date) throw bad(400, 'The new wage cannot start before the joining date');
            if (from > today) throw bad(400, 'The new wage cannot start in the future');
            // New rate applies from this date; attendance already recorded keeps the rate it was recorded with.
            await db.query(
                `INSERT INTO labour_wage_rates (assignment_id, effective_from, daily_wage, created_by) VALUES ($1, $2, $3, $4)
                 ON CONFLICT (assignment_id, effective_from) DO UPDATE SET daily_wage = EXCLUDED.daily_wage, created_by = EXCLUDED.created_by`,
                [id, from, amount, actor.id],
            );
        }
        if (body.end_assignment === true) {
            if (row.assignment_status !== 'active') throw bad(409, 'The assignment has already ended');
            const end = v.date(body.end_date ?? today, 'End date');
            if (end < row.joining_date) throw bad(400, 'The end date cannot be before the joining date');
            const last = await db.query('SELECT MAX(work_date)::text AS d FROM labour_attendance WHERE assignment_id = $1', [id]);
            if (last.rows[0].d && end < last.rows[0].d) throw bad(400, `The end date cannot be before the last attendance (${last.rows[0].d})`);
            await db.query("UPDATE project_labour_assignments SET status = 'ended', end_date = $2, ended_by = $3 WHERE id = $1", [id, end, actor.id]);
            await db.query('UPDATE phase_crew_assignments SET removed_at = clock_timestamp(), removed_by = $2 WHERE assignment_id = $1 AND removed_at IS NULL', [id, actor.id]);
        }
        await db.query('UPDATE project_labour_assignments SET version = version + 1 WHERE id = $1', [id]);
        await audit(db, 'labour_updated', actor, projectId, { assignment_id: id }, ip);
        return { worker: model.presentAssignment(await model.getAssignment(db, projectId, id, today), { showMoney: true }) };
    });
}

// ---- attendance -----------------------------------------------------------------------------------------------------

export async function attendance(user, projectId) {
    await loadProject(pool, user, projectId);
    const today = v.today();
    const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
    const rows = await model.listAssignments(pool, projectId, today, {});
    const { rows: marks } = await pool.query(
        `SELECT assignment_id, work_date::text AS d, status FROM labour_attendance WHERE project_id = $1 AND work_date BETWEEN $2 AND $3`, [projectId, days[0], today]);
    const byAssignment = {};
    for (const m of marks) (byAssignment[m.assignment_id] ??= {})[m.d] = m.status;
    // eligible = assignment still running and worker active; ended workers stay visible in the 7-day register while they have marks in the window
    const eligible = rows.filter((r) => r.assignment_status === 'active' && r.worker_status === 'active' && r.joining_date <= today);
    const register = rows.filter((r) => eligible.includes(r) || Object.keys(byAssignment[r.id] ?? {}).length > 0);
    const present = (r) => ({
        assignment_id: r.id, worker_id: r.worker_id, name: r.name, category_name: r.category_name, joining_date: r.joining_date, end_date: r.end_date,
        can_mark_new: eligible.includes(r), marks: byAssignment[r.id] ?? {},
        // a day is markable when it is inside the engagement; the server re-checks everything on save
        markable: Object.fromEntries(days.map((d) => [d, d >= r.joining_date && (!r.end_date || d <= r.end_date) && r.worker_status === 'active'])),
    });
    const counts = { present: 0, half: 0, absent: 0, leave: 0, unmarked: 0 };
    for (const r of eligible) { const s = byAssignment[r.id]?.[today]; counts[s ?? 'unmarked'] += 1; }
    return { today, days, workers: register.map(present), eligible_today: eligible.map((r) => r.id), summary: counts, legend: ATTENDANCE_STATUSES };
}

/** entries: [{ assignment_id, work_date, status }]. Every rule is re-validated here; the frontend is never trusted. */
export async function markAttendance(actor, projectId, body, ip) {
    await loadProject(pool, actor, projectId, 'track');
    v.requireBody(body);
    const entries = Array.isArray(body.entries) ? body.entries : [body];
    if (entries.length < 1 || entries.length > 200) throw bad(400, 'Send between 1 and 200 attendance entries');
    const today = v.today();
    const isManager = ['admin', 'project_manager'].includes(actor.role);
    const parsed = entries.map((e) => ({
        assignment_id: v.id(Number(e?.assignment_id), 'Worker'),
        work_date: v.date(e?.work_date ?? today, 'Date') ?? today,
        status: v.oneOf(e?.status, 'Attendance status', Object.keys(ATTENDANCE_STATUSES)),
    }));
    for (const e of parsed) {
        if (e.work_date > today) throw bad(400, 'Attendance cannot be marked for a future date');
        if (!isManager && e.work_date < addDays(today, -6)) throw bad(403, 'Only an admin or project manager can change attendance older than 7 days');
    }
    const reason = body.reason === undefined ? null : v.text(body.reason, 'Reason', { max: 300 }) ?? null;
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
        const saved = [];
        const changes = [];
        const seen = new Set();
        for (const e of parsed) {
            const dupKey = `${e.assignment_id}|${e.work_date}`;
            if (seen.has(dupKey)) throw bad(400, 'The same worker and date appear twice in one request');
            seen.add(dupKey);
            const a = await model.getAssignment(db, projectId, e.assignment_id, today, { lock: true });
            if (!a) throw bad(400, 'The worker is not assigned to this project');
            if (e.work_date < a.joining_date) throw bad(400, `${a.name} joined on ${a.joining_date}; attendance cannot be marked before that date`, 'BEFORE_JOINING');
            if (a.end_date && e.work_date > a.end_date) throw bad(400, `${a.name}'s assignment ended on ${a.end_date}`, 'AFTER_END');
            const existing = (await db.query('SELECT * FROM labour_attendance WHERE worker_id = $1 AND work_date = $2 FOR UPDATE', [a.worker_id, e.work_date])).rows[0];
            if (existing && existing.project_id !== projectId) throw bad(409, `${a.name} already has attendance recorded for ${e.work_date} on another project`, 'DUPLICATE_ATTENDANCE');
            const factor = ATTENDANCE_STATUSES[e.status].factor;
            if (existing) {
                saved.push(existing.id);
                // the same status again is a no-op: no history row, no audit event
                if (existing.status === e.status) continue;
                if (a.worker_status !== 'active' && !isManager) throw bad(409, `${a.name} is inactive`);
                const upd = await db.query(
                    `UPDATE labour_attendance SET status = $2, wage_factor = $3, earned = ROUND(daily_wage * $3::numeric, 2), updated_by = $4, updated_at = clock_timestamp() WHERE id = $1 RETURNING earned`,
                    [existing.id, e.status, factor, actor.id],
                );
                await db.query('INSERT INTO labour_attendance_history (attendance_id, old_status, new_status, old_earned, new_earned, changed_by, reason) VALUES ($1, $2, $3, $4, $5, $6, $7)', [existing.id, existing.status, e.status, existing.earned, upd.rows[0].earned, actor.id, reason]);
                changes.push({ a, e, previous: existing.status, corrected: true });
            } else {
                if (a.worker_status !== 'active') throw bad(409, `${a.name} is inactive and cannot be marked`, 'WORKER_INACTIVE');
                const rate = (await db.query('SELECT daily_wage FROM labour_wage_rates WHERE assignment_id = $1 AND effective_from <= $2 ORDER BY effective_from DESC LIMIT 1', [a.id, e.work_date])).rows[0];
                if (!rate) throw bad(409, `No wage rate is in force for ${a.name} on ${e.work_date}`);
                const ins = await db.query(
                    `INSERT INTO labour_attendance (assignment_id, worker_id, project_id, work_date, status, wage_factor, daily_wage, earned, marked_by, updated_by)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, ROUND($7::numeric * $6::numeric, 2), $8, $8) RETURNING id, earned`,
                    [a.id, a.worker_id, projectId, e.work_date, e.status, factor, rate.daily_wage, actor.id],
                );
                await db.query('INSERT INTO labour_attendance_history (attendance_id, old_status, new_status, old_earned, new_earned, changed_by) VALUES ($1, NULL, $2, NULL, $3, $4)', [ins.rows[0].id, e.status, ins.rows[0].earned, actor.id]);
                saved.push(ins.rows[0].id);
                changes.push({ a, e, previous: null, corrected: false });
            }
        }
        // one audit event per real change; repeating an identical request records nothing
        for (const c of changes) {
            await audit(db, c.corrected ? 'labour_attendance_corrected' : 'labour_attendance_set', actor, projectId,
                { worker_id: c.a.worker_id, assignment_id: c.a.id, work_date: c.e.work_date, previous: c.previous, next: c.e.status, ...(c.corrected && reason ? { reason } : {}) }, ip);
        }
        return { saved: saved.length, changed: changes.length, unchanged: saved.length - changes.length };
    }).catch((error) => {
        if (error.code === '23505') throw bad(409, 'Attendance for this worker and day was just recorded. Reload and try again.', 'DUPLICATE_ATTENDANCE');
        throw error;
    });
}

// ---- cost report and payments ---------------------------------------------------------------------------------------

export async function costReport(user, projectId, { from, to }) {
    await loadProject(pool, user, projectId, 'finance');
    if (from && to && to < from) throw bad(400, 'The end date cannot be before the start date');
    const rows = await model.costReport(pool, projectId, from, to, v.today());
    const sum = (key) => rows.reduce((total, r) => total + paise(r[key]), 0) / 100;
    return { from: from ?? null, to: to ?? null, rows, totals: { earned: sum('earned'), paid: sum('paid'), due: sum('due'), advance: sum('advance'), payable_days: rows.reduce((t, r) => t + r.payable_days, 0) } };
}

export async function listPayments(user, projectId, id) {
    await loadProject(pool, user, projectId, 'finance');
    const a = await model.getAssignment(pool, projectId, id, v.today());
    if (!a) throw bad(404, 'Labour record not found');
    const [payments, balance] = await Promise.all([model.payments(pool, id), model.balanceOf(pool, id)]);
    return { worker: { id: a.id, name: a.name, category_name: a.category_name }, balance, payments };
}

async function payOne(db, actor, projectId, id, { type, amount, paidOn, mode, reference, notes, key }) {
    const a = await model.getAssignment(db, projectId, id, paidOn, { lock: true });
    if (!a) throw bad(404, 'Labour record not found');
    if (key) {
        const dup = await db.query('SELECT id FROM labour_payments WHERE assignment_id = $1 AND client_request_id = $2', [id, key]);
        if (dup.rows[0]) return { duplicate: true, id: dup.rows[0].id };
    }
    // The authoritative balance is read here, inside the transaction, under the assignment row lock.
    const bal = await model.balanceOf(db, id);
    const due = paise(bal.due);
    let pay = paise(amount ?? 0);
    if (type === 'full') {
        if (due <= 0) throw bad(422, 'There is no outstanding due to settle', 'NOTHING_DUE');
        pay = due;
    } else if (type === 'partial') {
        if (due <= 0) throw bad(422, 'There is no outstanding due. Use an Advance payment to pay ahead.', 'NOTHING_DUE');
        if (!(pay > 0)) throw bad(400, 'Amount must be greater than zero');
        if (pay > due) throw bad(422, `The amount exceeds the outstanding due (${due / 100}). Use Full payment to settle it, or an Advance payment after settling.`, 'EXCEEDS_DUE');
    } else {
        if (!(pay > 0)) throw bad(400, 'Amount must be greater than zero');
        if (due > 0) throw bad(422, `There is an outstanding due of ${due / 100}. Settle it with a Partial or Full payment first.`, 'DUE_OUTSTANDING');
    }
    const value = pay / 100;
    const { rows } = await db.query(
        `INSERT INTO labour_payments (assignment_id, worker_id, project_id, amount, payment_type, paid_on, payment_mode, reference, notes, recorded_by, client_request_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [id, a.worker_id, projectId, value, type, paidOn, mode, reference, notes, actor.id, key ?? null],
    );
    const entry = await postTransaction(db, {
        projectId, direction: 'DEBIT', category: 'labour', amount: value, date: paidOn, sourceModule: 'labour_payment', sourceId: rows[0].id,
        description: `Labour ${type} payment · ${a.name}`, paymentMode: mode, reference, party: a.name, actorId: actor.id,
    });
    await db.query('UPDATE labour_payments SET voucher_no = $2 WHERE id = $1', [rows[0].id, entry.voucher_no]);
    return { duplicate: false, id: rows[0].id, voucher_no: entry.voucher_no, amount: value };
}

function paymentFields(body, requireType = true) {
    const paidOn = v.date(body.paid_on ?? v.today(), 'Payment date');
    if (paidOn > v.today()) throw bad(400, 'Payment date cannot be in the future');
    return {
        type: requireType ? v.oneOf(body.payment_type, 'Payment type', LABOUR_PAYMENT_TYPES) : 'full',
        amount: body.payment_type === 'full' || body.amount === undefined ? null : v.money(body.amount, 'Amount'),
        paidOn, mode: v.oneOf(body.payment_mode, 'Payment mode', PAYMENT_MODES),
        reference: v.text(body.reference, 'Reference', { max: 100 }), notes: v.text(body.notes, 'Notes', { max: 2000 }),
    };
}

export async function recordPayment(actor, projectId, id, body, requestKey, ip) {
    await loadProject(pool, actor, projectId, 'pay');
    v.requireBody(body);
    const key = v.requestKey(requestKey);
    const fields = paymentFields(body);
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
        const result = await payOne(db, actor, projectId, id, { ...fields, key });
        if (!result.duplicate) await audit(db, 'labour_payment', actor, projectId, { assignment_id: id, payment_id: result.id, amount: result.amount, type: fields.type }, ip);
        return { created: !result.duplicate, balance: await model.balanceOf(db, id), payment_id: result.id };
    });
}

/** Settles the outstanding due of several workers in ONE transaction (all or nothing). Workers with nothing due are reported as skipped. */
export async function bulkPayments(actor, projectId, body, requestKey, ip) {
    await loadProject(pool, actor, projectId, 'pay');
    v.requireBody(body);
    const key = v.requestKey(requestKey);
    if (!key) throw bad(400, 'An Idempotency-Key header is required for bulk payments');
    const ids = [...new Set((Array.isArray(body.assignment_ids) ? body.assignment_ids : []).map((x) => v.id(Number(x), 'Worker')))];
    if (ids.length < 1 || ids.length > 50) throw bad(400, 'Select between 1 and 50 workers');
    const fields = paymentFields({ ...body, payment_type: 'full' });
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
        const paid = [];
        const skipped = [];
        let duplicate = false;
        for (const id of ids) {
            const itemKey = `${key.slice(0, 40)}-${id}`;
            const seen = await db.query('SELECT 1 FROM labour_payments WHERE assignment_id = $1 AND client_request_id = $2', [id, itemKey]);
            if (seen.rows[0]) { duplicate = true; continue; }
            const bal = await model.balanceOf(db, id);
            if (!(paise(bal.due) > 0)) { skipped.push(id); continue; }
            const result = await payOne(db, actor, projectId, id, { ...fields, type: 'full', key: itemKey });
            if (result.duplicate) duplicate = true; else paid.push({ assignment_id: id, payment_id: result.id, voucher_no: result.voucher_no, amount: result.amount });
        }
        if (paid.length) await audit(db, 'labour_bulk_payment', actor, projectId, { count: paid.length }, ip);
        return { created: !duplicate, paid, skipped, total: paid.reduce((t, p) => t + paise(p.amount), 0) / 100 };
    });
}

// ---- phase crew -----------------------------------------------------------------------------------------------------

export async function crew(user, projectId, phaseId) {
    await loadProject(pool, user, projectId);
    if (!await projectModel.getPhase(pool, projectId, phaseId)) throw bad(404, 'Phase not found');
    const { rows } = await pool.query(
        `SELECT c.assignment_id, a.worker_id, w.name, cat.name AS category_name, c.assigned_at
           FROM phase_crew_assignments c JOIN project_labour_assignments a ON a.id = c.assignment_id JOIN labour_workers w ON w.id = a.worker_id LEFT JOIN labour_categories cat ON cat.id = w.category_id
          WHERE c.phase_id = $1 AND c.removed_at IS NULL AND a.status = 'active' ORDER BY w.name`, [phaseId]);
    const available = await pool.query(
        `SELECT a.id AS assignment_id, a.worker_id, w.name, cat.name AS category_name FROM project_labour_assignments a JOIN labour_workers w ON w.id = a.worker_id LEFT JOIN labour_categories cat ON cat.id = w.category_id
          WHERE a.project_id = $1 AND a.status = 'active' AND w.status = 'active'
            AND NOT EXISTS (SELECT 1 FROM phase_crew_assignments c WHERE c.phase_id = $2 AND c.assignment_id = a.id AND c.removed_at IS NULL) ORDER BY w.name`, [projectId, phaseId]);
    return { crew: rows, available: available.rows };
}

export async function assignCrew(actor, projectId, phaseId, body, ip) {
    await loadProject(pool, actor, projectId, 'track');
    v.requireBody(body);
    const workerIds = [...new Set((Array.isArray(body.worker_ids) ? body.worker_ids : []).map((x) => v.id(Number(x), 'Worker')))];
    if (workerIds.length < 1 || workerIds.length > 100) throw bad(400, 'Select between 1 and 100 workers');
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw bad(404, 'Project not found');
        if (!await projectModel.lockPhase(db, projectId, phaseId)) throw bad(404, 'Phase not found');
        for (const workerId of workerIds) {
            const a = (await db.query(
                `SELECT a.id, w.name, w.status AS worker_status, a.status FROM project_labour_assignments a JOIN labour_workers w ON w.id = a.worker_id
                  WHERE a.project_id = $1 AND a.worker_id = $2 AND a.status = 'active' FOR UPDATE OF a`, [projectId, workerId])).rows[0];
            if (!a) throw bad(400, 'Every selected worker must be an active labourer of this project', 'NOT_ELIGIBLE');
            if (a.worker_status !== 'active') throw bad(400, `${a.name} is inactive and cannot be assigned`, 'NOT_ELIGIBLE');
            const dup = await db.query('SELECT 1 FROM phase_crew_assignments WHERE phase_id = $1 AND assignment_id = $2 AND removed_at IS NULL', [phaseId, a.id]);
            if (dup.rows[0]) throw bad(409, `${a.name} is already in this phase's crew`, 'DUPLICATE_CREW');
            await db.query('INSERT INTO phase_crew_assignments (phase_id, project_id, assignment_id, assigned_by) VALUES ($1, $2, $3, $4)', [phaseId, projectId, a.id, actor.id]);
        }
        await audit(db, 'phase_crew_assigned', actor, projectId, { phase_id: phaseId, count: workerIds.length }, ip);
        return { assigned: workerIds.length };
    });
}

export async function removeCrew(actor, projectId, phaseId, workerId, ip) {
    await loadProject(pool, actor, projectId, 'track');
    return withTransaction(async (db) => {
        const { rowCount } = await db.query(
            `UPDATE phase_crew_assignments c SET removed_at = clock_timestamp(), removed_by = $4
               FROM project_labour_assignments a WHERE a.id = c.assignment_id AND c.phase_id = $1 AND c.project_id = $2 AND a.worker_id = $3 AND c.removed_at IS NULL`,
            [phaseId, projectId, workerId, actor.id],
        );
        if (!rowCount) throw bad(404, 'This worker is not in the phase crew');
        await audit(db, 'phase_crew_removed', actor, projectId, { phase_id: phaseId, worker_id: workerId }, ip);
        return { removed: true };
    });
}
