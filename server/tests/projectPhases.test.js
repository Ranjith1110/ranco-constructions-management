import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { cleanup, SKIP_NO_DATABASE } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';

after(async () => {
  await cleanup();
  await closePool();
});

const overall = async (admin, id) => (await api('get', `/projects/${id}`, admin)).body.project.overall_progress;

describe('project phases (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('a new project has no phases and 0% completion; existing phases of other projects are untouched', async () => {
    const { admin } = await makeStaff();
    const existing = await makeProject(admin);
    const fresh = await makeProject(admin, { withPhases: false });
    assert.deepEqual(fresh.phases, []);
    assert.equal((await api('get', `/projects/${fresh.project.id}`, admin)).body.project.overall_progress, 0);
    assert.equal((await api('get', `/projects/${existing.project.id}/phases`, admin)).body.phases.length, 4);
    const added = await api('post', `/projects/${fresh.project.id}/phases`, admin, { name: 'Site Preparation' });
    assert.equal(added.status, 201);
    assert.equal((await api('get', `/projects/${fresh.project.id}/phases`, admin)).body.phases.length, 1);
  });

  test('add, edit and reorder phases; sequence stays dense', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin);
    const added = await api('post', `/projects/${project.id}/phases`, admin, { name: 'Finishing', planned_start: '2026-03-01', planned_end: '2026-04-01', description: 'Paint' });
    assert.equal(added.status, 201);
    assert.equal(added.body.phase.sequence_order, 5);
    assert.equal(added.body.project.phase_count, 5);
    const inserted = await api('post', `/projects/${project.id}/phases`, admin, { name: 'Survey', sequence_order: 1 });
    assert.equal(inserted.body.phase.sequence_order, 1);
    let list = (await api('get', `/projects/${project.id}/phases`, admin)).body.phases;
    assert.deepEqual(list.map((p) => p.name), ['Survey', 'Foundation', 'Engineering', 'Procurement', 'Construction', 'Finishing']);
    assert.deepEqual(list.map((p) => p.sequence_order), [1, 2, 3, 4, 5, 6]);
    const edited = await api('patch', `/projects/${project.id}/phases/${phases[3].id}`, admin, { name: 'Build', sequence_order: 2, planned_end: '2026-09-09' });
    assert.equal(edited.status, 200);
    list = (await api('get', `/projects/${project.id}/phases`, admin)).body.phases;
    assert.deepEqual(list.map((p) => p.name), ['Survey', 'Build', 'Foundation', 'Engineering', 'Procurement', 'Finishing']);
    assert.equal(list[1].planned_end, '2026-09-09');
  });

  test('phase validation: names, dates, progress, status combinations, foreign phase ids', async () => {
    const { admin } = await makeStaff();
    const a = await makeProject(admin);
    const b = await makeProject(admin);
    const path = `/projects/${a.project.id}/phases`;
    for (const body of [{}, { name: '' }, { name: 'x'.repeat(151) }, { name: 'ok', planned_start: '2026-05-01', planned_end: '2026-04-01' }, { name: 'ok', progress: 101 }, { name: 'ok', progress: -1 }, { name: 'ok', progress: 'abc' }, { name: 'ok', status: 'done' }, { name: 'ok', status: 'not_started', progress: 10 }, { name: 'ok', sequence_order: 0 }]) {
      assert.equal((await api('post', path, admin, body)).status, 400, JSON.stringify(body));
    }
    assert.equal((await api('patch', `${path}/${b.phases[0].id}`, admin, { name: 'hijack' })).status, 404, 'phase of another project');
    assert.equal((await api('patch', `${path}/${a.phases[0].id}`, admin, { status: 'not_started', progress: 5 })).status, 400);
    assert.equal((await api('patch', `${path}/${a.phases[0].id}`, admin, { name: 'x', version: 99 })).status, 409);
  });

  test('overall completion is the average of phase progress: 100 -> 25%, then +50 -> 37.5%', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin);
    assert.equal(await overall(admin, project.id), 0);
    await api('patch', `/projects/${project.id}/phases/${phases[0].id}`, admin, { progress: 100 });
    assert.equal(await overall(admin, project.id), 25);
    await api('patch', `/projects/${project.id}/phases/${phases[1].id}`, admin, { progress: 50 });
    assert.equal(await overall(admin, project.id), 37.5);
    const list = (await api('get', `/projects/${project.id}/phases`, admin)).body.phases;
    assert.deepEqual(list.map((p) => [p.status, p.progress]), [['completed', 100], ['in_progress', 50], ['not_started', 0], ['not_started', 0]]);
    assert.equal(list[0].actual_end !== null, true);
    const legacy = (await pool.query('SELECT progress, stage FROM projects WHERE id = $1', [project.id])).rows[0];
    assert.deepEqual([legacy.progress, legacy.stage], [38, 'Engineering'], 'cached legacy columns follow the derived value');
  });

  test('adding a phase dilutes the average; deleting one restores it; with no phases it is 0', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin);
    for (const phase of phases) await api('patch', `/projects/${project.id}/phases/${phase.id}`, admin, { progress: 100 });
    assert.equal(await overall(admin, project.id), 100);
    const extra = (await api('post', `/projects/${project.id}/phases`, admin, { name: 'Extra' })).body.phase;
    assert.equal(await overall(admin, project.id), 80);
    const removed = await api('delete', `/projects/${project.id}/phases/${extra.id}`, admin);
    assert.equal(removed.status, 200);
    assert.equal(removed.body.project.overall_progress, 100);
    for (const phase of phases) await api('delete', `/projects/${project.id}/phases/${phase.id}`, admin);
    const empty = (await api('get', `/projects/${project.id}`, admin)).body.project;
    assert.deepEqual([empty.overall_progress, empty.phase_count], [0, 0]);
    assert.equal((await api('delete', `/projects/${project.id}/phases/${extra.id}`, admin)).status, 404);
  });

  test('statuses: completed forces 100, a drop reopens it, on_hold survives, crew is only a count from real labour records', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin);
    const url = `/projects/${project.id}/phases/${phases[0].id}`;
    assert.equal((await api('patch', url, admin, { status: 'completed' })).status, 200);
    let phase = (await api('get', `/projects/${project.id}/phases`, admin)).body.phases[0];
    assert.deepEqual([phase.status, phase.progress], ['completed', 100]);
    phase = (await api('patch', url, admin, { progress: 60 })).body.phase;
    assert.deepEqual([phase.status, phase.progress], ['in_progress', 60]);
    phase = (await api('patch', url, admin, { status: 'on_hold' })).body.phase;
    assert.deepEqual([phase.status, phase.progress], ['on_hold', 60]);
    assert.equal(phase.crew_count, 0, 'no crew until real labour records are assigned');
    assert.equal(Object.keys(phase).some((key) => /labou?r|employee/i.test(key)), false);
  });

  test('only admins and project managers change phases; engineers and read-only roles cannot', async () => {
    const { admin, pm, engineer, accountant } = await makeStaff();
    const { project, phases } = await makeProject(admin, { site_engineer_id: engineer.id });
    assert.equal((await api('post', `/projects/${project.id}/phases`, pm, { name: 'PM phase' })).status, 201);
    for (const user of [engineer, accountant]) {
      assert.equal((await api('get', `/projects/${project.id}/phases`, user)).status, 200);
      assert.equal((await api('post', `/projects/${project.id}/phases`, user, { name: 'x' })).status, 403);
      assert.equal((await api('patch', `/projects/${project.id}/phases/${phases[0].id}`, user, { progress: 5 })).status, 403);
      assert.equal((await api('delete', `/projects/${project.id}/phases/${phases[0].id}`, user)).status, 403);
    }
  });

  test('the database refuses a phase with progress outside 0-100 and a tracking row pointing at another project', async () => {
    const { admin } = await makeStaff();
    const a = await makeProject(admin);
    const b = await makeProject(admin);
    await assert.rejects(pool.query('UPDATE project_phases SET progress = 120 WHERE id = $1', [a.phases[0].id]), /check/i);
    await assert.rejects(
      pool.query(`INSERT INTO project_tracking_updates (project_id, phase_id, description, reported_progress, update_date) VALUES ($1, $2, 'x', 5, CURRENT_DATE)`, [b.project.id, a.phases[0].id]),
      /foreign key/i,
    );
  });
});
