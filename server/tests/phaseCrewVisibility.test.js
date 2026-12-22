import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { cleanup, createUser, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';
import { today } from '../services/projectValidation.js';

after(async () => {
  await cleanup();
  await closePool();
});

let seq = 0;
const setup = async () => {
  const staff = await makeStaff();
  const { project, phases } = await makeProject(staff.admin, { budget: 1000000, site_engineer_id: staff.engineer.id });
  const cat = async (name) => (await api('post', '/labour/categories', staff.admin, { name: `${TEST_PREFIX} ${name} ${(seq += 1)}` })).body.category;
  return { ...staff, project, phases, mason: await cat('Mason'), helper: await cat('Helper'), base: `/projects/${project.id}/labour` };
};
const worker = async (ctx, name, category) => (await api('post', ctx.base, ctx.admin, { name: `${TEST_PREFIX} ${name} ${(seq += 1)}`, phone: `9${String(Date.now()).slice(-6)}${String((seq += 1)).padStart(3, '0')}`, category_id: category.id, joining_date: today(-5), daily_wage: 900 })).body.worker;
const phasesOf = async (ctx, user = ctx.admin) => (await api('get', `/projects/${ctx.project.id}/phases`, user)).body.phases;
const crewPath = (ctx, phase) => `/projects/${ctx.project.id}/phases/${phase.id}/crew`;
const finance = async (id) => (await pool.query('SELECT COUNT(*)::int AS n FROM project_finance WHERE project_id = $1', [id])).rows[0].n;

describe('phase crew visibility (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('phase response carries real crew names and categories, count matches, empty phase is an empty list', async () => {
    const ctx = await setup();
    const [p1, p2] = ctx.phases;
    const empty = (await phasesOf(ctx)).find((p) => p.id === p1.id);
    assert.deepEqual(empty.crew_members, []);
    assert.equal(empty.crew_count, 0);

    const a = await worker(ctx, 'Ramesh', ctx.mason);
    const b = await worker(ctx, 'Suresh', ctx.helper);
    const c = await worker(ctx, 'Kumar', ctx.mason);
    assert.equal((await api('post', crewPath(ctx, p1), ctx.pm, { worker_ids: [a.worker_id] })).status, 201);
    let phase = (await phasesOf(ctx)).find((p) => p.id === p1.id);
    assert.equal(phase.crew_count, 1);
    assert.deepEqual(phase.crew_members.map((m) => [m.worker_id, m.name, m.category]), [[a.worker_id, a.name, ctx.mason.name]]);

    assert.equal((await api('post', crewPath(ctx, p1), ctx.pm, { worker_ids: [b.worker_id, c.worker_id] })).status, 201);
    phase = (await phasesOf(ctx)).find((p) => p.id === p1.id);
    assert.equal(phase.crew_count, 3);
    assert.equal(phase.crew_members.length, phase.crew_count);
    assert.deepEqual(phase.crew_members.map((m) => m.name), [...phase.crew_members.map((m) => m.name)].sort((x, y) => x.toLowerCase().localeCompare(y.toLowerCase())), 'sorted by name');
    assert.equal(phase.crew_members.find((m) => m.worker_id === b.worker_id).category, ctx.helper.name);
    assert.ok(phase.crew_members.every((m) => Object.keys(m).sort().join() === 'assigned_at,category,name,worker_id,worker_status'), 'only presentation fields, no wages or phone');
    assert.equal((await phasesOf(ctx)).find((p) => p.id === p2.id).crew_members.length, 0, 'other phase unaffected');
    assert.equal(JSON.stringify(phase).includes('daily_wage'), false);
  });

  test('removal updates the list; edits to a worker name and category appear on refetch; history kept; wages and finance untouched', async () => {
    const ctx = await setup();
    const [p1] = ctx.phases;
    const a = await worker(ctx, 'Anil', ctx.mason);
    const b = await worker(ctx, 'Babu', ctx.helper);
    await api('post', crewPath(ctx, p1), ctx.pm, { worker_ids: [a.worker_id, b.worker_id] });
    const moneyBefore = await finance(ctx.project.id);
    const attendanceBefore = (await pool.query('SELECT COUNT(*)::int AS n FROM labour_attendance WHERE project_id = $1', [ctx.project.id])).rows[0].n;

    const renamed = `${TEST_PREFIX} Anil Renamed ${(seq += 1)}`;
    const edit = await api('patch', `${ctx.base}/${a.id}`, ctx.pm, { name: renamed, category_id: ctx.helper.id });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    let phase = (await phasesOf(ctx)).find((p) => p.id === p1.id);
    const member = phase.crew_members.find((m) => m.worker_id === a.worker_id);
    assert.equal(member.name, renamed, 'name edit visible');
    assert.equal(member.category, ctx.helper.name, 'category edit visible');
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM phase_crew_assignments WHERE phase_id = $1', [p1.id])).rows[0].n, 2, 'names are not copied into assignment rows');

    assert.equal((await api('delete', `${crewPath(ctx, p1)}/${b.worker_id}`, ctx.pm)).status, 200);
    phase = (await phasesOf(ctx)).find((p) => p.id === p1.id);
    assert.deepEqual(phase.crew_members.map((m) => m.worker_id), [a.worker_id]);
    assert.equal(phase.crew_count, 1);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM phase_crew_assignments WHERE assignment_id = $1 AND removed_at IS NOT NULL', [b.id])).rows[0].n, 1, 'history preserved');

    assert.equal(await finance(ctx.project.id), moneyBefore, 'crew changes create no financial record');
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM labour_attendance WHERE project_id = $1', [ctx.project.id])).rows[0].n, attendanceBefore, 'crew changes create no attendance');
  });

  test('inactive or ended workers leave the active crew; duplicates and foreign workers are refused; access is scoped', async () => {
    const ctx = await setup();
    const [p1] = ctx.phases;
    const a = await worker(ctx, 'Active', ctx.mason);
    const b = await worker(ctx, 'Leaving', ctx.helper);
    await api('post', crewPath(ctx, p1), ctx.pm, { worker_ids: [a.worker_id, b.worker_id] });
    assert.equal((await api('post', crewPath(ctx, p1), ctx.pm, { worker_ids: [a.worker_id] })).status, 409);
    const other = await makeProject(ctx.admin, { budget: 1 });
    const foreign = (await api('post', `/projects/${other.project.id}/labour`, ctx.admin, { name: `${TEST_PREFIX} Foreign ${(seq += 1)}`, joining_date: today(-1), daily_wage: 500 })).body.worker;
    assert.equal((await api('post', crewPath(ctx, p1), ctx.pm, { worker_ids: [foreign.worker_id] })).status, 400);

    await api('patch', `${ctx.base}/${b.id}`, ctx.pm, { worker_status: 'inactive' });
    let phase = (await phasesOf(ctx)).find((p) => p.id === p1.id);
    assert.equal(phase.crew_members.find((m) => m.worker_id === b.worker_id).worker_status, 'inactive', 'inactive workers stay visible and are flagged');
    const ended = await api('patch', `${ctx.base}/${b.id}`, ctx.pm, { end_assignment: true });
    assert.equal(ended.status, 200, JSON.stringify(ended.body));
    phase = (await phasesOf(ctx)).find((p) => p.id === p1.id);
    assert.deepEqual(phase.crew_members.map((m) => m.worker_id), [a.worker_id], 'an ended assignment is not current crew');
    assert.equal(phase.crew_count, phase.crew_members.length, 'count and list always agree');
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM phase_crew_assignments WHERE assignment_id = $1', [b.id])).rows[0].n, 1, 'assignment history kept');

    assert.equal((await phasesOf(ctx, ctx.engineer)).find((p) => p.id === p1.id).crew_members.length, 1, 'assigned engineer sees the crew');
    const stranger = await createUser({ role: 'site_engineer' });
    assert.equal((await api('get', `/projects/${ctx.project.id}/phases`, stranger)).status, 404, 'unassigned engineer cannot read phases or crew');
    assert.equal((await api('get', crewPath(ctx, p1), stranger)).status, 404);
    assert.equal((await api('get', `/projects/${ctx.project.id}/phases`, await createUser({ role: 'client' }))).status, 403);
  });
});
