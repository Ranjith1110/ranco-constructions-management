import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { initSchema } from '../models/initSchema.js';
import { cleanup, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';
import { today } from '../services/projectValidation.js';

after(async () => {
  await cleanup();
  await closePool();
});

const day = (offset) => today(offset);
let seq = 0;
const phoneNo = () => `8${String(Date.now()).slice(-6)}${String((seq += 1)).padStart(3, '0')}`;
const setup = async () => {
  const staff = await makeStaff();
  const { project, phases } = await makeProject(staff.admin, { budget: 1000000, site_engineer_id: staff.engineer.id });
  const category = (await api('post', '/labour/categories', staff.admin, { name: `${TEST_PREFIX} FO Mason ${(seq += 1)}` })).body.category;
  return { ...staff, project, phases, category, base: `/projects/${project.id}/labour` };
};
const addWorker = async (ctx, extra = {}) => (await api('post', ctx.base, ctx.admin, { name: `${TEST_PREFIX} FO Worker ${(seq += 1)}`, phone: phoneNo(), category_id: ctx.category.id, joining_date: day(-20), daily_wage: 1000, ...extra })).body.worker;
const mark = (ctx, user, aid, date, status, extra = {}) => api('put', '/field-operations/attendance', user, { project_id: ctx.project.id, assignment_id: aid, work_date: date, status, ...extra });
const daily = async (ctx, user, date = day(0)) => (await api('get', `/field-operations/attendance?project_id=${ctx.project.id}&date=${date}`, user)).body;
const auditRows = async (workerId) => (await pool.query("SELECT e.id, e.action_type AS action, e.summary, c.previous_value, c.updated_value FROM audit_events e LEFT JOIN audit_changes c ON c.audit_event_id = e.id WHERE e.entity_type = 'labour_worker' AND e.entity_id = $1 AND e.module_key = 'labour' AND e.action_type IN ('marked', 'corrected') ORDER BY e.id", [String(workerId)])).rows;

describe('field operations (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('project selection: live projects only, engineers see just their own, clients and vendors refused', async () => {
    const ctx = await setup();
    const mine = (await api('get', '/field-operations/projects', ctx.engineer)).body;
    assert.ok(mine.projects.some((p) => p.id === ctx.project.id));
    assert.ok(mine.projects.every((p) => p.id === ctx.project.id || p.id !== undefined));
    const others = (await api('get', '/field-operations/projects', ctx.otherEngineer)).body;
    assert.ok(!others.projects.some((p) => p.id === ctx.project.id), 'cross-project isolation');
    assert.ok((await api('get', '/field-operations/projects', ctx.admin)).body.projects.some((p) => p.id === ctx.project.id));
    assert.equal((await api('get', '/field-operations/projects', ctx.client)).status, 403);
    assert.equal((await api('get', '/field-operations/projects', ctx.vendor)).status, 403);
    assert.equal((await api('delete', `/projects/${ctx.project.id}`, ctx.admin)).status, 200);
    assert.ok(!(await api('get', '/field-operations/projects', ctx.admin)).body.projects.some((p) => p.id === ctx.project.id), 'deleted projects are not offered');
    assert.equal((await api('get', `/field-operations/attendance?project_id=${ctx.project.id}`, ctx.admin)).status, 404);
  });

  test('daily roster: eligibility by dates and status, crew does not duplicate, unmarked is not absent', async () => {
    const ctx = await setup();
    const a = await addWorker(ctx, { joining_date: day(-5) });
    const late = await addWorker(ctx, { joining_date: day(2) });
    const inactive = await addWorker(ctx);
    assert.equal((await api('patch', `${ctx.base}/${inactive.id}`, ctx.admin, { worker_status: 'inactive' })).status, 200);
    // the same worker in two phase crews still appears once
    for (const ph of ctx.phases.slice(0, 2)) assert.equal((await api('post', `/projects/${ctx.project.id}/phases/${ph.id}/crew`, ctx.admin, { worker_ids: [a.worker_id] })).status, 201);
    const d = await daily(ctx, ctx.admin);
    assert.deepEqual(d.workers.map((w) => w.assignment_id), [a.id], 'future joiners and inactive workers are not eligible');
    assert.equal(d.workers[0].phases.length, 2);
    assert.deepEqual([d.summary.total_workers, d.summary.marked, d.summary.not_marked, d.summary.absent], [1, 0, 1, 0]);
    assert.equal(d.workers[0].status, null, 'unmarked is not absent');
    // a date before joining lists nobody
    assert.equal((await daily(ctx, ctx.admin, day(-6))).summary.total_workers, 0);
    assert.equal((await api('get', `/field-operations/attendance?project_id=${ctx.project.id}&date=${day(1)}`, ctx.admin)).status, 400, 'future dates are refused');
    assert.ok(late.id);
  });

  test('marking: present, half, absent, leave; corrections; duplicates; summary arithmetic; wage engine', async () => {
    const ctx = await setup();
    const ws = [await addWorker(ctx), await addWorker(ctx), await addWorker(ctx), await addWorker(ctx), await addWorker(ctx)];
    for (const [w, s] of [[ws[0], 'present'], [ws[1], 'half'], [ws[2], 'absent'], [ws[3], 'leave']]) assert.equal((await mark(ctx, ctx.engineer, w.id, day(0), s)).status, 200, s);
    const d = await daily(ctx, ctx.engineer);
    assert.deepEqual([d.summary.present, d.summary.half, d.summary.absent, d.summary.leave, d.summary.marked, d.summary.not_marked, d.summary.total_workers], [1, 1, 1, 1, 4, 1, 5]);
    assert.equal(d.summary.marked, d.summary.present + d.summary.half + d.summary.absent + d.summary.leave);
    assert.equal(d.summary.days_worked, 1.5);
    assert.equal(d.workers.find((w) => w.assignment_id === ws[1].id).status, 'half');
    assert.equal(d.workers[0].daily_wage, undefined, 'engineers do not see wages');
    const admin = await daily(ctx, ctx.admin);
    assert.equal(admin.workers.find((w) => w.assignment_id === ws[0].id).earned, 1000);
    assert.equal(admin.workers.find((w) => w.assignment_id === ws[1].id).earned, 500);
    assert.equal(admin.workers.find((w) => w.assignment_id === ws[2].id).earned, 0);
    // correction Present -> Half Day keeps one row, records history, uses the engine
    assert.equal((await mark(ctx, ctx.engineer, ws[0].id, day(0), 'half', { reason: 'left at noon' })).status, 200);
    assert.equal((await pool.query('SELECT COUNT(*)::int n FROM labour_attendance WHERE assignment_id = $1', [ws[0].id])).rows[0].n, 1);
    assert.equal((await pool.query('SELECT earned::float8 AS e FROM labour_attendance WHERE assignment_id = $1', [ws[0].id])).rows[0].e, 500);
    const hist = (await pool.query('SELECT old_status, new_status, reason FROM labour_attendance_history h JOIN labour_attendance t ON t.id = h.attendance_id WHERE t.assignment_id = $1 ORDER BY h.id', [ws[0].id])).rows;
    assert.deepEqual(hist.map((h) => [h.old_status, h.new_status]), [[null, 'present'], ['present', 'half']]);
    assert.equal(hist[1].reason, 'left at noon');
    // repeating the saved status: no new history row, no audit event
    const before = (await auditRows(ws[0].worker_id)).length;
    const again = await mark(ctx, ctx.engineer, ws[0].id, day(0), 'half');
    assert.equal(again.status, 200); assert.equal(again.body.changed, 0);
    assert.equal((await auditRows(ws[0].worker_id)).length, before);
    assert.equal((await pool.query('SELECT COUNT(*)::int n FROM labour_attendance_history h JOIN labour_attendance t ON t.id = h.attendance_id WHERE t.assignment_id = $1', [ws[0].id])).rows[0].n, 2);
    // invalid input
    assert.equal((await mark(ctx, ctx.engineer, ws[0].id, day(0), 'holiday')).status, 400);
    assert.equal((await mark(ctx, ctx.engineer, ws[0].id, day(1), 'present')).status, 400, 'future');
    assert.equal((await mark(ctx, ctx.engineer, 999999999, day(0), 'present')).status, 400, 'unknown worker');
    // wage change later does not rewrite earlier attendance; the new rate applies only to later days
    assert.equal((await api('patch', `${ctx.base}/${ws[1].id}`, ctx.admin, { daily_wage: 2000, wage_effective_from: day(0) })).status, 200);
    assert.equal((await mark(ctx, ctx.admin, ws[1].id, day(-1), 'present')).status, 200);
    assert.equal((await pool.query('SELECT earned::float8 AS e FROM labour_attendance WHERE assignment_id = $1 AND work_date = $2', [ws[1].id, day(-1)])).rows[0].e, 1000, 'rate in force on that day');
    assert.equal((await pool.query('SELECT earned::float8 AS e FROM labour_attendance WHERE assignment_id = $1 AND work_date = $2', [ws[1].id, day(0)])).rows[0].e, 500, 'earlier mark keeps its rate');
    // no payment or ledger row is created by attendance
    assert.equal((await pool.query('SELECT COUNT(*)::int n FROM labour_payments WHERE project_id = $1', [ctx.project.id])).rows[0].n, 0);
    assert.equal((await pool.query("SELECT COUNT(*)::int n FROM project_finance WHERE project_id = $1 AND source_module = 'labour_payment'", [ctx.project.id])).rows[0].n, 0);
  });

  test('single source of truth: Field Operations and the project Employees tab read the same records', async () => {
    const ctx = await setup();
    const w = await addWorker(ctx);
    assert.equal((await mark(ctx, ctx.engineer, w.id, day(0), 'present')).status, 200);
    const tab = (await api('get', `${ctx.base}/attendance`, ctx.engineer)).body;
    assert.equal(tab.workers.find((x) => x.assignment_id === w.id).marks[day(0)], 'present', 'Workflow A');
    assert.equal((await api('put', `${ctx.base}/attendance`, ctx.engineer, { entries: [{ assignment_id: w.id, work_date: day(0), status: 'half' }] })).status, 200);
    const fo = await daily(ctx, ctx.engineer);
    assert.equal(fo.workers.find((x) => x.assignment_id === w.id).status, 'half', 'Workflow B');
    assert.equal(fo.summary.half, 1);
    assert.equal((await pool.query('SELECT COUNT(*)::int n FROM labour_attendance WHERE assignment_id = $1', [w.id])).rows[0].n, 1, 'one row, no duplicate table');
  });

  test('concurrent updates never duplicate attendance or audit events', async () => {
    const ctx = await setup();
    const w = await addWorker(ctx);
    const results = await Promise.all(Array.from({ length: 6 }, () => mark(ctx, ctx.admin, w.id, day(0), 'present')));
    assert.ok(results.every((r) => r.status === 200), JSON.stringify(results.map((r) => r.status)));
    assert.equal((await pool.query('SELECT COUNT(*)::int n FROM labour_attendance WHERE assignment_id = $1', [w.id])).rows[0].n, 1);
    assert.equal((await auditRows(w.worker_id)).length, 1, 'only the first request is a real change');
  });

  test('authorization: other engineers, accountants and clients cannot read or change; old dates are manager-only', async () => {
    const ctx = await setup();
    const w = await addWorker(ctx);
    assert.equal((await mark(ctx, ctx.otherEngineer, w.id, day(0), 'present')).status, 404, 'outside their assignment');
    assert.equal((await api('get', `/field-operations/attendance?project_id=${ctx.project.id}`, ctx.otherEngineer)).status, 404);
    assert.equal((await mark(ctx, ctx.accountant, w.id, day(0), 'present')).status, 403, 'read-only role');
    const readOnly = await daily(ctx, ctx.accountant);
    assert.equal(readOnly.workers[0].can_mark, false);
    assert.equal(readOnly.workers[0].daily_wage, 1000, 'accountants may see wages');
    assert.equal((await mark(ctx, ctx.client, w.id, day(0), 'present')).status, 403);
    assert.equal((await mark(ctx, ctx.engineer, w.id, day(-7), 'present')).status, 403, 'engineer limited to 7 days');
    assert.equal((await mark(ctx, ctx.pm, w.id, day(-7), 'present')).status, 200);
    assert.equal((await daily(ctx, ctx.engineer, day(-7))).workers[0].can_mark, false);
    // assignment dates are respected
    assert.equal((await mark(ctx, ctx.admin, w.id, day(-30), 'present')).status, 400, 'before joining');
    assert.equal((await api('patch', `${ctx.base}/${w.id}`, ctx.admin, { end_assignment: true, end_date: day(-3) })).status, 200);
    assert.equal((await mark(ctx, ctx.admin, w.id, day(-1), 'present')).status, 400, 'after the assignment ended');
    const hist = await daily(ctx, ctx.admin, day(-7));
    assert.equal(hist.workers.length, 1, 'history stays visible for the days the worker was engaged');
    assert.equal(hist.workers[0].status, 'present');
    assert.equal((await daily(ctx, ctx.admin, day(-1))).workers.length, 0, 'not eligible after the end date');
  });

  test('a worker is never payable on two projects the same day', async () => {
    const ctx = await setup();
    const w = await addWorker(ctx);
    const other = await makeProject(ctx.admin, { budget: 1, site_engineer_id: ctx.engineer.id });
    const second = (await api('post', `/projects/${other.project.id}/labour`, ctx.admin, { worker_id: w.worker_id, joining_date: day(-10), daily_wage: 900 })).body.worker;
    assert.equal((await mark(ctx, ctx.admin, w.id, day(0), 'present')).status, 200);
    const res = await api('put', '/field-operations/attendance', ctx.admin, { project_id: other.project.id, assignment_id: second.id, work_date: day(0), status: 'present' });
    assert.equal(res.status, 409);
    const view = (await api('get', `/field-operations/attendance?project_id=${other.project.id}&date=${day(0)}`, ctx.admin)).body;
    assert.equal(view.workers[0].can_mark, false);
    assert.match(view.workers[0].blocked_reason, /Already marked on/);
    assert.equal(view.summary.not_marked, 1);
  });

  test('records: By Worker, By Day, ranges, filters, pagination, isolation', async () => {
    const ctx = await setup();
    const [a, b] = [await addWorker(ctx), await addWorker(ctx)];
    for (const [w, d, s] of [[a, 0, 'present'], [a, -1, 'present'], [a, -2, 'half'], [a, -3, 'absent'], [a, -4, 'leave'], [b, 0, 'present'], [b, -1, 'half']]) assert.equal((await mark(ctx, ctx.admin, w.id, day(d), s)).status, 200);
    const q = (s) => api('get', `/field-operations/attendance/records?project_id=${ctx.project.id}&${s}`, ctx.admin);
    const byWorker = (await q('view=worker&range=last7')).body;
    const ra = byWorker.rows.find((r) => r.assignment_id === a.id);
    assert.deepEqual([ra.present, ra.half, ra.absent, ra.leave, ra.total_days_worked, ra.earned], [2, 1, 1, 1, 2.5, 2500]);
    assert.equal(byWorker.summary.total_days_worked, 2.5 + 1.5);
    assert.equal(byWorker.total, 2);
    const today1 = (await q('view=worker&range=today')).body;
    assert.equal(today1.summary.present, 2); assert.equal(today1.summary.half, 0);
    assert.equal((await q(`view=worker&range=custom&from=${day(-2)}&to=${day(-1)}`)).body.summary.half, 2);
    assert.equal((await q('view=worker&range=last7&status=absent')).body.rows.length, 1);
    assert.equal((await q('view=worker&range=last7&worker=nobody-here')).body.rows.length, 0);
    assert.equal((await q(`view=worker&range=last7&category_id=${ctx.category.id}`)).body.total, 2);
    assert.equal((await q('view=worker&range=last7&limit=1&page=2')).body.rows.length, 1, 'paginated');
    assert.equal((await q('view=worker&range=custom&from=2020-01-02&to=2020-01-01')).status, 400);
    assert.equal((await q('view=worker&range=bogus')).status, 400);
    assert.equal((await q('view=worker&range=custom&from=2019-01-01&to=2022-01-01')).status, 400, 'one year at most');
    const byDay = (await q('view=day&range=last7')).body;
    const d0 = byDay.rows.find((r) => r.work_date === day(0));
    assert.deepEqual([d0.total_workers, d0.marked, d0.present, d0.not_marked], [2, 2, 2, 0]);
    const d4 = byDay.rows.find((r) => r.work_date === day(-4));
    assert.deepEqual([d4.total_workers, d4.marked, d4.leave, d4.not_marked], [2, 1, 1, 1], 'unmarked is computed from the historical roster');
    assert.equal(byDay.rows.length, 7, 'every date of a single project is listed');
    assert.equal((await q('view=day&range=last7&status=present')).body.rows.find((r) => r.work_date === day(0)).not_marked, null);
    // history drill-down
    const hist = (await api('get', `/field-operations/attendance/worker-history?assignment_id=${a.id}&range=last7`, ctx.admin)).body;
    assert.equal(hist.rows.length, 5);
    // isolation + role scoping
    assert.equal((await api('get', `/field-operations/attendance/records?project_id=${ctx.project.id}&range=today`, ctx.otherEngineer)).status, 404);
    const eng = (await api('get', '/field-operations/attendance/records?range=last7', ctx.otherEngineer)).body;
    assert.ok(!eng.rows.some((r) => r.project_id === ctx.project.id), 'all-projects view excludes projects the engineer cannot access');
    assert.equal((await api('get', `/field-operations/attendance/worker-history?assignment_id=${a.id}`, ctx.otherEngineer)).status, 404);
    const own = (await api('get', `/field-operations/attendance/records?project_id=${ctx.project.id}&range=today`, ctx.engineer)).body;
    assert.equal(own.rows[0].earned, undefined, 'no wages for engineers');
    assert.equal(own.summary.earned, undefined);
  });

  test('labour register: org-wide, searchable, no duplicates per project, wages only for finance roles', async () => {
    const ctx = await setup();
    const w = await addWorker(ctx, { name: `${TEST_PREFIX} FO Register Rahul` });
    const other = await makeProject(ctx.admin, { budget: 1 });
    await api('post', `/projects/${other.project.id}/labour`, ctx.admin, { worker_id: w.worker_id, joining_date: day(-2), daily_wage: 800 });
    const find = async (user, s) => (await api('get', `/field-operations/labour-register?search=${encodeURIComponent(s)}`, user)).body;
    const r = await find(ctx.admin, 'Register Rahul');
    assert.equal(r.workers.length, 1, 'one worker row though assigned to two projects');
    assert.equal(r.workers[0].projects.length, 2);
    assert.deepEqual(r.workers[0].projects.map((p) => p.daily_wage).sort((x, y) => x - y), [800, 1000]);
    assert.equal((await find(ctx.admin, ctx.category.name)).workers.length >= 1, true, 'by category');
    assert.equal((await find(ctx.admin, other.project.name)).workers.some((x) => x.id === w.worker_id), true, 'by project');
    const phone = (await pool.query('SELECT phone FROM labour_workers WHERE id = $1', [w.worker_id])).rows[0].phone;
    assert.equal((await find(ctx.admin, phone)).workers.length, 1, 'by phone');
    const eng = await find(ctx.engineer, 'Register Rahul');
    assert.equal(eng.workers.length, 1);
    assert.equal(eng.workers[0].projects.length, 1, 'engineers only see their own project');
    assert.equal(eng.workers[0].projects[0].daily_wage, undefined);
    assert.equal((await find(ctx.otherEngineer, 'Register Rahul')).workers.length, 0);
    assert.equal((await api('get', '/field-operations/labour-register?status=bogus', ctx.admin)).status, 400);
  });

  test('add labour (master or assigned), edit, duplicate protection, permissions', async () => {
    const ctx = await setup();
    const name = `${TEST_PREFIX} FO Master ${(seq += 1)}`;
    const key = { 'Idempotency-Key': `fo-${Date.now()}-${seq}` };
    const first = await api('post', '/field-operations/labour', ctx.pm, { name, phone: phoneNo(), category_id: ctx.category.id }, key);
    assert.equal(first.status, 201);
    const again = await api('post', '/field-operations/labour', ctx.pm, { name, phone: phoneNo(), category_id: ctx.category.id }, key);
    assert.equal(again.status, 200); assert.equal(again.body.worker.id, first.body.worker.id, 'double submit returns the same worker');
    assert.equal((await api('post', '/field-operations/labour', ctx.pm, { name, daily_wage: 500 })).status, 400, 'wages need a project');
    assert.equal((await api('post', '/field-operations/labour', ctx.engineer, { name: `${TEST_PREFIX} nope` })).status, 403);
    assert.equal((await api('post', '/field-operations/labour', ctx.accountant, { name: `${TEST_PREFIX} nope` })).status, 403);
    assert.equal((await api('post', '/field-operations/labour', ctx.pm, { name: '' })).status, 400);
    const assigned = await api('post', '/field-operations/labour', ctx.pm, { name: `${TEST_PREFIX} FO Assigned ${(seq += 1)}`, phone: phoneNo(), category_id: ctx.category.id, project_id: ctx.project.id, joining_date: day(-1), daily_wage: 700 });
    assert.equal(assigned.status, 201); assert.equal(assigned.body.worker.daily_wage, 700);
    assert.equal((await daily(ctx, ctx.admin)).workers.some((x) => x.assignment_id === assigned.body.worker.id), true, 'assigned workers appear for attendance');
    assert.equal((await daily(ctx, ctx.admin)).workers.some((x) => x.worker_id === first.body.worker.id), false, 'unassigned workers are not eligible');
    const upd = await api('patch', `/field-operations/labour/${first.body.worker.id}`, ctx.admin, { name: `${name} Jr`, status: 'inactive' });
    assert.equal(upd.status, 200); assert.equal(upd.body.worker.status, 'inactive');
    assert.equal((await api('patch', `/field-operations/labour/${first.body.worker.id}`, ctx.engineer, { name: 'x' })).status, 403);
    assert.equal((await api('patch', `/field-operations/labour/${first.body.worker.id}`, ctx.admin, { version: 1, name: 'stale' })).status, 409, 'stale version');
  });

  test('categories: rename, deactivate, activate, safe delete, history stays readable', async () => {
    const ctx = await setup();
    const name = `${TEST_PREFIX} FO Cat ${(seq += 1)}`;
    const cat = (await api('post', '/labour/categories', ctx.admin, { name })).body.category;
    assert.equal(cat.id > 0, true);
    assert.equal((await api('patch', `/labour/categories/${cat.id}`, ctx.pm, { name: `${name} Renamed` })).status, 200);
    assert.equal((await api('patch', `/labour/categories/${ctx.category.id}`, ctx.pm, { name: `  ${name.toUpperCase()} RENAMED ` })).status, 409, 'duplicate after normalisation');
    assert.equal((await api('patch', `/labour/categories/${cat.id}`, ctx.engineer, { name: 'x' })).status, 403);
    const w = await addWorker(ctx, { category_id: cat.id });
    assert.equal((await api('delete', `/labour/categories/${cat.id}`, ctx.admin)).status, 409, 'in use');
    assert.equal((await api('patch', `/labour/categories/${cat.id}`, ctx.admin, { active: false })).body.category.active, false);
    assert.equal((await addWorker(ctx, { category_id: cat.id })), undefined, 'inactive categories cannot be assigned');
    assert.equal((await api('get', `${ctx.base}`, ctx.admin)).body.workers.find((x) => x.id === w.id).category_name, `${name} Renamed`, 'history stays readable');
    assert.ok(!(await api('get', `${ctx.base}`, ctx.admin)).body.categories.some((c) => c.id === cat.id), 'not offered for new workers');
    assert.equal((await api('patch', `/labour/categories/${cat.id}`, ctx.admin, { active: true })).body.category.active, true);
    const unused = (await api('post', '/labour/categories', ctx.admin, { name: `${name} Unused` })).body.category;
    assert.equal((await api('delete', `/labour/categories/${unused.id}`, ctx.admin)).status, 200);
    assert.equal((await api('delete', `/labour/categories/${unused.id}`, ctx.admin)).status, 404);
    const events = (await pool.query("SELECT action_type AS action FROM audit_events WHERE entity_type = 'labour_category' AND entity_id = $1 ORDER BY id", [String(cat.id)])).rows.map((r) => r.action);
    assert.deepEqual(events, ['created', 'updated', 'deactivated', 'activated']);
  });

  test('audit: marking and correcting record previous and updated status once', async () => {
    const ctx = await setup();
    const w = await addWorker(ctx);
    await mark(ctx, ctx.engineer, w.id, day(0), 'present');
    await mark(ctx, ctx.engineer, w.id, day(0), 'present');
    await mark(ctx, ctx.engineer, w.id, day(0), 'absent', { reason: 'did not stay' });
    const rows = await auditRows(w.worker_id);
    assert.deepEqual(rows.map((r) => [r.action, r.previous_value, r.updated_value]), [['marked', null, 'present'], ['corrected', 'present', 'absent']]);
    const meta = (await pool.query("SELECT metadata, project_id FROM audit_events WHERE id = $1", [rows[1].id])).rows[0];
    assert.equal(meta.project_id, ctx.project.id);
    assert.equal(meta.metadata.work_date, day(0)); assert.equal(meta.metadata.reason, 'did not stay');
    // reading never audits
    const count = async () => (await pool.query("SELECT COUNT(*)::int n FROM audit_events WHERE module_key = 'labour' AND project_id = $1", [ctx.project.id])).rows[0].n;
    const n = await count();
    await daily(ctx, ctx.admin); await api('get', '/field-operations/attendance/records?range=today', ctx.admin); await api('get', '/field-operations/labour-register', ctx.admin);
    assert.equal(await count(), n);
  });

  test('migration is idempotent and keeps existing attendance', async () => {
    const ctx = await setup();
    const w = await addWorker(ctx);
    await mark(ctx, ctx.admin, w.id, day(0), 'present');
    const count = async () => (await pool.query('SELECT (SELECT COUNT(*) FROM labour_attendance) a, (SELECT COUNT(*) FROM labour_categories) c, (SELECT COUNT(*) FROM labour_workers) w')).rows[0];
    const before = await count();
    await initSchema(); await initSchema();
    assert.deepEqual(await count(), before);
    const idx = (await pool.query("SELECT indexname FROM pg_indexes WHERE tablename = 'labour_attendance'")).rows.map((r) => r.indexname);
    assert.ok(idx.includes('labour_attendance_project_date_idx'));
    assert.equal((await daily(ctx, ctx.admin)).summary.present, 1);
  });
});
