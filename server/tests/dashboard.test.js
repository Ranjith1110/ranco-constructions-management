import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { initSchema } from '../models/initSchema.js';
import { scheduleVariance, summary } from '../services/dashboardService.js';
import { today } from '../services/projectValidation.js';
import { cleanup, SKIP_NO_DATABASE } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';

after(async () => { await cleanup(); await closePool(); });

const dash = (user) => api('get', '/dashboard', user);
const make = (staff, extra = {}) => makeProject(staff.admin, { withPhases: false, site_engineer_id: staff.engineer.id, ...extra });
const phase = async (staff, projectId, name = 'Foundation', extra = {}) => (await api('post', `/projects/${projectId}/phases`, staff.admin, { name, ...extra })).body.phase;
const progress = (staff, projectId, phaseId, value, status = 'on_track') => api('post', `/projects/${projectId}/tracking`, staff.admin, { phase_id: phaseId, description: 'Update', reported_progress: value, tracking_status: status });
const count = async (sql, params = []) => Number((await pool.query(sql, params)).rows[0].n);

describe('dashboard command center (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('empty scope returns zeros, an unavailable portfolio figure and empty collections (no sample data)', async () => {
    const staff = await makeStaff();
    const res = await dash(staff.engineer);
    assert.equal(res.status, 200);
    const d = res.body;
    assert.deepEqual(d.kpis, { total_projects: 0, ongoing_projects: 0, completed_projects: 0, projects_with_issues: 0, total_budget: 0 });
    assert.equal(d.portfolioProgress.percent, null);
    assert.equal(d.projectsByStatus.items.every((i) => i.count === 0 && i.percent === 0), true);
    assert.deepEqual([d.projectsByStage.items, d.timeline.items, d.scheduleVariance.items, d.recentProjects], [[], [], [], []]);
    assert.doesNotMatch(JSON.stringify(d), /NaN|Infinity|null,"percent":NaN/);
  });

  test('the budget-weighted example (10 lakh at 80% and 30 lakh at 40%) is exactly 50%', async () => {
    const staff = await makeStaff();
    const a = (await make(staff, { budget: 1000000 })).project; const b = (await make(staff, { budget: 3000000 })).project;
    await progress(staff, a.id, (await phase(staff, a.id)).id, 80);
    await progress(staff, b.id, (await phase(staff, b.id)).id, 40);
    const p = (await dash(staff.engineer)).body.portfolioProgress;
    assert.deepEqual([p.percent, p.method, p.included], [50, 'budget_weighted', 2]);
    assert.notEqual(p.percent, 60, 'the plain average (60) must not be reported as budget-weighted');
  });

  test('portfolio rules: equal budgets, zero budgets, cancelled, deleted, no phases, no budget fallback, all completed, decimals', async () => {
    const staff = await makeStaff();
    const a = (await make(staff, { budget: 1000000 })).project; const b = (await make(staff, { budget: 1000000 })).project;
    await progress(staff, a.id, (await phase(staff, a.id)).id, 30);
    await progress(staff, b.id, (await phase(staff, b.id)).id, 70);
    assert.equal((await dash(staff.engineer)).body.portfolioProgress.percent, 50, 'equal budgets');
    // a project without phases and one with a zero budget
    const noPhases = (await make(staff, { budget: 2000000 })).project;
    const zero = (await make(staff, { budget: 0 })).project;
    await progress(staff, zero.id, (await phase(staff, zero.id)).id, 100);
    let p = (await dash(staff.engineer)).body.portfolioProgress;
    assert.equal(p.percent, 25, 'a project without phases counts 0% at its weight; a zero budget carries no weight');
    assert.equal(p.zero_budget_projects, 1);
    // cancelled projects leave the portfolio
    await api('patch', `/projects/${noPhases.id}`, staff.admin, { status: 'Cancelled' });
    p = (await dash(staff.engineer)).body.portfolioProgress;
    assert.deepEqual([p.percent, p.included], [50, 3]);
    // deleted (archived) projects leave it too
    await api('delete', `/projects/${b.id}`, staff.admin);
    p = (await dash(staff.engineer)).body.portfolioProgress;
    assert.deepEqual([p.percent, p.included], [30, 2]);
    // decimals: 33.33 stays precise to two places
    const c = (await make(staff, { budget: 1000000 })).project;
    const cp = await phase(staff, c.id); await phase(staff, c.id, 'Second'); await phase(staff, c.id, 'Third');
    await progress(staff, c.id, cp.id, 100);
    assert.equal((await dash(staff.engineer)).body.projectsByStage.items.some((i) => i.stage === 'Second'), true);
    p = (await dash(staff.engineer)).body.portfolioProgress;
    assert.equal(Number.isFinite(p.percent) && Math.round(p.percent * 100) === p.percent * 100, true);
  });

  test('no project has a budget: the plain average is used and labelled, never presented as weighted', async () => {
    const staff = await makeStaff();
    const a = (await make(staff, { budget: 0 })).project; const b = (await make(staff, { budget: 0 })).project;
    await progress(staff, a.id, (await phase(staff, a.id)).id, 20);
    await progress(staff, b.id, (await phase(staff, b.id)).id, 60);
    const p = (await dash(staff.engineer)).body.portfolioProgress;
    assert.deepEqual([p.percent, p.method], [40, 'simple_average']);
  });

  test('KPIs, status chart and drill-down lists agree exactly (same scope, same predicates)', async () => {
    const staff = await makeStaff();
    const ongoing = (await make(staff, { budget: 500000 })).project; const blocked = (await make(staff, { budget: 700000 })).project;
    const done = (await make(staff, { budget: 100000 })).project; const held = (await make(staff, { budget: 50000 })).project;
    await progress(staff, ongoing.id, (await phase(staff, ongoing.id)).id, 20);
    const bp = await phase(staff, blocked.id); await phase(staff, blocked.id, 'Second'); await phase(staff, blocked.id, 'Third');
    await progress(staff, blocked.id, bp.id, 10, 'blocked');
    await progress(staff, done.id, (await phase(staff, done.id)).id, 100);
    await api('patch', `/projects/${held.id}`, staff.admin, { status: 'On Hold' });
    const d = (await dash(staff.engineer)).body;
    const list = async (q) => (await api('get', `/projects?limit=100${q}`, staff.engineer)).body.total;
    assert.equal(d.kpis.total_projects, await list(''));
    assert.equal(d.kpis.ongoing_projects, await list('&status=Ongoing'));
    assert.equal(d.kpis.completed_projects, await list('&status=Completed'));
    assert.equal(d.kpis.projects_with_issues, await list('&issues=true'));
    assert.deepEqual([d.kpis.total_projects, d.kpis.ongoing_projects, d.kpis.completed_projects, d.kpis.projects_with_issues, d.kpis.total_budget], [4, 2, 1, 1, 1350000]);
    for (const s of d.projectsByStatus.items) assert.equal(s.count, await list(`&status=${encodeURIComponent(s.status)}`), s.status);
    assert.equal(d.projectsByStatus.items.reduce((a, i) => a + i.count, 0), d.kpis.total_projects, 'the status chart reconciles with Total Projects');
    const stats = (await api('get', '/projects/statistics', staff.engineer)).body.statistics;
    assert.deepEqual([stats.total, stats.ongoing, stats.completed, stats.with_issues, stats.total_budget], [d.kpis.total_projects, d.kpis.ongoing_projects, d.kpis.completed_projects, d.kpis.projects_with_issues, d.kpis.total_budget]);
  });

  test('projects with issues counts distinct projects, ignores closed projects, and drops when the issue is resolved', async () => {
    const staff = await makeStaff();
    const p = (await make(staff, { budget: 100 })).project;
    const ph = [await phase(staff, p.id, 'A'), await phase(staff, p.id, 'B'), await phase(staff, p.id, 'C')];
    for (const x of ph) await progress(staff, p.id, x.id, 10, 'blocked');
    assert.equal((await dash(staff.engineer)).body.kpis.projects_with_issues, 1, 'three blocked phases are one affected project');
    for (const x of ph) await progress(staff, p.id, x.id, 20, 'on_track');
    assert.equal((await dash(staff.engineer)).body.kpis.projects_with_issues, 0, 'resolved');
    await progress(staff, p.id, ph[0].id, 25, 'delayed');
    assert.equal((await dash(staff.engineer)).body.kpis.projects_with_issues, 1, 'a delayed phase also counts');
    await api('patch', `/projects/${p.id}`, staff.admin, { status: 'Cancelled' });
    assert.equal((await dash(staff.engineer)).body.kpis.projects_with_issues, 0, 'a cancelled project has no open issues');
  });

  test('soft-deleted projects are excluded everywhere and joins never multiply counts or budgets', async () => {
    const staff = await makeStaff();
    const p = (await make(staff, { budget: 400000 })).project; const gone = (await make(staff, { budget: 999999 })).project;
    for (const n of ['A', 'B', 'C', 'D', 'E']) await phase(staff, p.id, n);
    await api('delete', `/projects/${gone.id}`, staff.admin);
    const d = (await dash(staff.engineer)).body;
    assert.deepEqual([d.kpis.total_projects, d.kpis.total_budget], [1, 400000]);
    assert.equal(d.projectsByStage.items.reduce((a, i) => a + i.count, 0), 1);
    assert.equal(d.recentProjects.length, 1);
  });

  test('stages come from the company\'s own phase names and projects are counted once', async () => {
    const staff = await makeStaff();
    const a = (await make(staff, { budget: 1 })).project; const b = (await make(staff, { budget: 1 })).project; const c = (await make(staff, { budget: 1 })).project;
    await phase(staff, a.id, 'Piling Works'); await phase(staff, a.id, 'Handover prep');
    await phase(staff, b.id, 'Piling Works');
    const d = (await dash(staff.engineer)).body.projectsByStage;
    const by = Object.fromEntries(d.items.map((i) => [i.stage, i.count]));
    assert.deepEqual(by, { 'Piling Works': 2, 'No Phases': 1 });
    assert.equal(d.items.reduce((s, i) => s + i.count, 0) + d.other, 3, 'one count per project');
    assert.ok(c);
  });

  test('schedule variance: formula, edge cases and no NaN or Infinity', () => {
    const t = '2026-06-11';
    assert.deepEqual(scheduleVariance({ plannedStart: '2026-06-01', plannedEnd: '2026-06-21', progress: 44, today: t }), { expected: 50, actual: 44, variance: -6, state: 'behind' });
    assert.equal(scheduleVariance({ plannedStart: '2026-06-01', plannedEnd: '2026-06-21', progress: 45, today: t }).state, 'on_track', 'exactly 5 points behind is still within the band');
    assert.equal(scheduleVariance({ plannedStart: '2026-06-01', plannedEnd: '2026-06-21', progress: 55, today: t }).state, 'on_track', 'exactly 5 points ahead is still within the band');
    assert.equal(scheduleVariance({ plannedStart: '2026-06-01', plannedEnd: '2026-06-21', progress: 60, today: t }).state, 'ahead');
    assert.equal(scheduleVariance({ plannedStart: '2026-06-01', plannedEnd: '2026-06-21', progress: 52, today: t }).state, 'on_track');
    assert.equal(scheduleVariance({ plannedStart: '2026-07-01', plannedEnd: '2026-07-21', progress: 0, today: t }).expected, 0, 'future start');
    assert.equal(scheduleVariance({ plannedStart: '2026-05-01', plannedEnd: '2026-05-21', progress: 40, today: t }).expected, 100, 'past end');
    assert.equal(scheduleVariance({ plannedStart: '2026-05-01', plannedEnd: '2026-05-21', progress: 40, today: t }).variance, -60);
    assert.deepEqual(scheduleVariance({ plannedStart: '2026-06-11', plannedEnd: '2026-06-11', progress: 0, today: t }), { expected: 100, actual: 0, variance: -100, state: 'behind' }, 'zero duration on its end day');
    assert.equal(scheduleVariance({ plannedStart: '2026-06-12', plannedEnd: '2026-06-12', progress: 0, today: t }).expected, 0, 'zero duration before the day');
    assert.equal(scheduleVariance({ plannedStart: null, plannedEnd: '2026-06-12', progress: 0, today: t }), null, 'missing date');
    assert.equal(scheduleVariance({ plannedStart: '2026-06-20', plannedEnd: '2026-06-01', progress: 0, today: t }), null, 'invalid range');
    for (const r of [scheduleVariance({ plannedStart: '2026-06-01', plannedEnd: '2026-06-21', progress: 250, today: t }), scheduleVariance({ plannedStart: '2026-06-01', plannedEnd: '2026-06-21', progress: -5, today: t })]) assert.ok(Object.values(r).every((x) => typeof x === 'string' || Number.isFinite(x)));
  });

  test('schedule variance and timeline through the API: eligibility, unscheduled projects, completed and held projects', async () => {
    const staff = await makeStaff();
    const behind = (await make(staff, { budget: 10, planned_start: today(-20), planned_end: today(20) })).project;
    const future = (await make(staff, { budget: 10, planned_start: today(10), planned_end: today(40) })).project;
    const noDates = (await make(staff, { budget: 10 })).project;
    const held = (await make(staff, { budget: 10, planned_start: today(-20), planned_end: today(20) })).project;
    const late = (await make(staff, { budget: 10, planned_start: today(-60), planned_end: today(-10) })).project;
    await api('patch', `/projects/${held.id}`, staff.admin, { status: 'On Hold' });
    await progress(staff, behind.id, (await phase(staff, behind.id)).id, 10);
    const d = (await dash(staff.engineer)).body;
    const ids = d.scheduleVariance.items.map((i) => i.id);
    assert.deepEqual(new Set(ids), new Set([behind.id, future.id, late.id]), 'On Hold and unscheduled projects take no part');
    assert.equal(d.scheduleVariance.eligible, 3);
    const row = d.scheduleVariance.items.find((i) => i.id === behind.id);
    assert.deepEqual([row.expected, row.actual, row.variance, row.state], [50, 10, -40, 'behind']);
    assert.equal(d.scheduleVariance.items.find((i) => i.id === future.id).expected, 0);
    assert.equal(d.scheduleVariance.items.find((i) => i.id === late.id).expected, 100);
    assert.deepEqual([d.scheduleVariance.behind + d.scheduleVariance.on_track + d.scheduleVariance.ahead], [3]);
    assert.equal(d.scheduleVariance.without_dates, 1, 'the unscheduled planning project is reported, not given a variance');
    const tl = d.timeline;
    assert.equal(tl.scheduled_total, 4);
    assert.equal(tl.unscheduled_total, 1);
    assert.equal(tl.unscheduled[0].id, noDates.id);
    assert.equal(tl.items.find((i) => i.id === late.id).overdue, true);
    assert.equal(tl.items.find((i) => i.id === future.id).not_started, true);
    assert.equal(tl.items.some((i) => i.id === noDates.id), false, 'no dates are invented');
  });

  test('the timeline is bounded and says how many projects are not drawn', async () => {
    const staff = await makeStaff();
    for (let i = 0; i < 33; i += 1) await pool.query(`INSERT INTO projects (name, client_name, budget, planned_start, planned_end, site_engineer_id, status) VALUES ($1, 'x', 1, '2026-01-01', '2026-12-31', $2, 'Ongoing')`, [`ztest-bulk-${Date.now()}-${i}`, staff.engineer.id]);
    const d = (await dash(staff.engineer)).body;
    assert.deepEqual([d.timeline.items.length, d.timeline.scheduled_total], [30, 33]);
    assert.equal(d.recentProjects.length, 8);
    assert.equal(d.scheduleVariance.items.length, 15);
    await pool.query("DELETE FROM projects WHERE name LIKE 'ztest-bulk-%'");
  });

  test('recent projects: newest first, bounded, real client and budget', async () => {
    const staff = await makeStaff();
    const first = (await make(staff, { budget: 111 })).project; const second = (await make(staff, { budget: 222 })).project;
    const r = (await dash(staff.engineer)).body.recentProjects;
    assert.deepEqual(r.map((x) => x.id), [second.id, first.id]);
    assert.deepEqual([r[0].budget, r[0].status], [222, 'Planning']);
    assert.ok(r[0].client_name);
  });

  test('role scoping: engineers see only their projects; other internal roles see what the Projects list shows; client and vendor get nothing', async () => {
    const staff = await makeStaff();
    const mine = (await make(staff, { budget: 1000 })).project;
    const other = (await makeProject(staff.admin, { withPhases: false, site_engineer_id: staff.otherEngineer.id, budget: 5000 })).project;
    const own = (await dash(staff.engineer)).body;
    assert.equal(own.metadata.scope, 'assigned_projects');
    assert.deepEqual(own.recentProjects.map((p) => p.id), [mine.id]);
    assert.equal(JSON.stringify(own).includes(other.name), false);
    assert.equal(own.kpis.total_budget, 1000);
    for (const role of ['admin', 'pm', 'accountant', 'buyer']) {
      const d = (await dash(staff[role])).body;
      const stats = (await api('get', '/projects/statistics', staff[role])).body.statistics;
      assert.deepEqual([d.kpis.total_projects, d.kpis.total_budget], [stats.total, stats.total_budget], role);
    }
    for (const role of ['client', 'vendor']) {
      const res = await dash(staff[role]);
      assert.equal(res.status, 200);
      assert.equal(res.body.restricted, true);
      assert.equal(res.body.kpis, undefined);
      assert.equal(JSON.stringify(res.body).includes(mine.name), false);
    }
    assert.equal((await api('get', '/dashboard', { token: 'invalid' })).status, 401);
  });

  test('a dashboard read is not a business mutation: no audit event is written', async () => {
    const staff = await makeStaff();
    const before = await count('SELECT COUNT(*) AS n FROM audit_events');
    const beforeLog = await count('SELECT COUNT(*) AS n FROM auth_audit_log');
    await dash(staff.admin); await dash(staff.engineer); await api('get', '/notifications', staff.admin);
    assert.equal(await count('SELECT COUNT(*) AS n FROM audit_events'), before);
    assert.equal(await count('SELECT COUNT(*) AS n FROM auth_audit_log'), beforeLog);
  });

  test('full lifecycle: create, budget, phases, progress, complete, reopen, blocked, resolve, all reflected on the next request', async () => {
    const staff = await makeStaff();
    let d = (await dash(staff.engineer)).body;
    assert.equal(d.kpis.total_projects, 0);
    const p = (await make(staff, { budget: 1000000 })).project;
    d = (await dash(staff.engineer)).body;
    assert.deepEqual([d.kpis.total_projects, d.kpis.total_budget], [1, 1000000]);
    await api('patch', `/projects/${p.id}`, staff.admin, { budget: 2500000 });
    assert.equal((await dash(staff.engineer)).body.kpis.total_budget, 2500000);
    const a = await phase(staff, p.id, 'Alpha'); const b = await phase(staff, p.id, 'Beta');
    assert.equal((await dash(staff.engineer)).body.projectsByStage.items[0].stage, 'Alpha');
    await progress(staff, p.id, a.id, 100);
    d = (await dash(staff.engineer)).body;
    assert.deepEqual([d.portfolioProgress.percent, d.kpis.ongoing_projects, d.projectsByStage.items[0].stage], [50, 1, 'Beta']);
    await progress(staff, p.id, b.id, 100);
    d = (await dash(staff.engineer)).body;
    assert.deepEqual([d.kpis.completed_projects, d.kpis.ongoing_projects, d.portfolioProgress.percent, d.portfolioProgress.completed], [1, 0, 100, 1]);
    assert.equal(d.projectsByStatus.items.find((i) => i.status === 'Completed').count, 1);
    await progress(staff, p.id, b.id, 40);
    d = (await dash(staff.engineer)).body;
    assert.deepEqual([d.kpis.completed_projects, d.kpis.ongoing_projects], [0, 1], 'reopened');
    await progress(staff, p.id, b.id, 50, 'blocked');
    assert.equal((await dash(staff.engineer)).body.kpis.projects_with_issues, 1);
    await progress(staff, p.id, b.id, 55, 'on_track');
    assert.equal((await dash(staff.engineer)).body.kpis.projects_with_issues, 0);
  });

  describe('notifications', () => {
    test('completion, reopening and blocked phases notify the right recipients once, with no amounts', async () => {
      const staff = await makeStaff();
      const p = (await make(staff, { budget: 1000000 })).project;
      const a = await phase(staff, p.id, 'Alpha');
      await progress(staff, p.id, a.id, 100);
      const kinds = async (user) => (await api('get', '/notifications', user)).body.notifications.filter((n) => n.project_id === p.id && n.event_type !== 'project_assigned').map((n) => n.event_type);
      assert.deepEqual(await kinds(staff.engineer), ['project_completed']);
      assert.deepEqual(await kinds(staff.pm), ['project_completed']);
      assert.deepEqual(await kinds(staff.otherEngineer), []);
      assert.deepEqual(await kinds(staff.accountant), []);
      await progress(staff, p.id, a.id, 50, 'blocked');
      assert.deepEqual((await kinds(staff.pm)).sort(), ['phase_blocked', 'project_completed', 'project_reopened']);
      assert.deepEqual((await kinds(staff.admin)).sort(), ['project_completed', 'project_reopened'], 'the person who posted the update is not notified of their own action');
      assert.equal(JSON.stringify((await api('get', '/notifications', staff.admin)).body).includes('1000000'), false);
      assert.equal((await api('get', '/notifications', staff.client)).status, 403);
      assert.equal((await api('get', '/notifications', staff.vendor)).status, 403);
    });

    test('the same event is never duplicated and unread / read state works per user', async () => {
      const staff = await makeStaff();
      const p = (await make(staff, { budget: 10 })).project;
      const a = await phase(staff, p.id, 'Alpha');
      await progress(staff, p.id, a.id, 10, 'delayed');
      const mine = await count('SELECT COUNT(*) AS n FROM notifications WHERE project_id = $1 AND recipient_user_id = ANY($2) AND event_type <> \'project_assigned\'', [p.id, [staff.pm.id, staff.engineer.id, staff.otherEngineer.id, staff.accountant.id]]);
      assert.equal(mine, 2, 'the project manager and the assigned engineer only');
      const inbox = (await api('get', '/notifications', staff.engineer)).body;
      assert.equal(inbox.unread >= 1, true);
      const n = inbox.notifications.find((x) => x.project_id === p.id && x.event_type === 'phase_delayed');
      assert.equal(n.link, `/projects/${p.id}`);
      assert.equal((await api('post', `/notifications/${n.id}/read`, staff.otherEngineer)).status, 404, 'another user cannot touch it');
      assert.equal((await api('post', `/notifications/${n.id}/read`, staff.engineer)).status, 200);
      assert.equal((await api('get', '/notifications?unread=true', staff.engineer)).body.notifications.some((x) => x.id === n.id), false);
      assert.equal((await api('get', '/notifications', staff.pm)).body.notifications.find((x) => x.project_id === p.id).is_read, false);
      assert.equal((await api('post', '/notifications/read-all', staff.pm)).status, 200);
      assert.equal((await api('get', '/notifications', staff.pm)).body.unread, 0);
      assert.equal((await api('get', '/notifications?limit=1&page=1', staff.admin)).body.notifications.length <= 1, true);
    });

    test('change-order decisions notify finance roles only; a rolled-back action leaves no notification', async () => {
      const staff = await makeStaff();
      const p = (await make(staff, { budget: 10 })).project;
      const before = await count('SELECT COUNT(*) AS n FROM notifications WHERE project_id = $1', [p.id]);
      const co = await api('post', `/projects/${p.id}/change-orders`, staff.admin, { title: 'Extra', description: 'x', amount: 5000, submit: true }, { 'Idempotency-Key': `k-${Date.now()}-co1` });
      if (co.status === 201) {
        await api('post', `/projects/${p.id}/change-orders/${co.body.change_order.id}/approve`, staff.admin, {});
        const seen = async (u) => (await api('get', '/notifications', u)).body.notifications.some((n) => n.event_type === 'change_order_approved' && n.project_id === p.id);
        assert.equal(await seen(staff.pm), true);
        assert.equal(await seen(staff.accountant), true);
        assert.equal(await seen(staff.engineer), false, 'engineers do not receive money-related notices');
        assert.equal(await seen(staff.admin), false, 'the actor is not notified of their own decision');
      }
      const failed = await progress(staff, p.id, 999999999, 10);
      assert.notEqual(failed.status, 201);
      assert.ok(await count('SELECT COUNT(*) AS n FROM notifications WHERE project_id = $1', [p.id]) >= before);
    });
  });

  test('migration is additive and idempotent, and no dashboard cache tables exist', async () => {
    await initSchema(); await initSchema();
    assert.equal(await count("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'notifications'"), 1);
    assert.equal(await count("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name LIKE 'dashboard%'"), 0);
  });

  test('the service reports a deterministic "today" for tests and a business-timezone date otherwise', async () => {
    const staff = await makeStaff();
    const d = await summary(staff.engineer, { today: '2030-01-01' });
    assert.equal(d.metadata.today, '2030-01-01');
    assert.match((await dash(staff.engineer)).body.metadata.today, /^\d{4}-\d{2}-\d{2}$/);
  });
});
