import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { cleanup, createClient, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeProject, makeStaff, projectName } from './projectHelpers.js';

after(async () => {
  await cleanup();
  await closePool();
});

describe('projects: create, read, list (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('creates a project with a client, engineer, geolocation, NUMERIC budget and no automatic phases', async () => {
    const { admin, engineer } = await makeStaff();
    const client = await createClient();
    const res = await api('post', '/projects', admin, {
      name: projectName('villa'), client_id: client.id, site_engineer_id: engineer.id, location: 'Pune', latitude: 18.5204, longitude: 73.8567,
      budget: '1500000.50', planned_start: '2026-01-10', planned_end: '2026-12-31', status: 'Ongoing',
    });
    assert.equal(res.status, 201);
    const project = res.body.project;
    assert.equal(project.client_id, client.id);
    assert.equal(project.client_name, client.name);
    assert.equal(project.site_engineer_id, engineer.id);
    assert.equal(project.budget, 1500000.5);
    assert.equal(project.latitude, 18.5204);
    assert.equal(project.planned_start, '2026-01-10');
    assert.equal(project.overall_progress, 0);
    assert.equal(project.phase_count, 0);
    const phases = (await api('get', `/projects/${project.id}/phases`, admin)).body.phases;
    assert.deepEqual(phases, [], 'a new project starts with an empty timeline');
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM project_phases WHERE project_id = $1', [project.id])).rows[0].n, 0);
    const stored = (await pool.query('SELECT budget, latitude, client_name, site_engineer FROM projects WHERE id = $1', [project.id])).rows[0];
    assert.equal(stored.budget, '1500000.50', 'budget is stored as NUMERIC');
    assert.equal(stored.client_name, client.name, 'legacy text column stays in step');
  });

  test('validation: required fields, bad references, ranges, dates, money', async () => {
    const { admin, engineer, accountant } = await makeStaff();
    const client = await createClient();
    const inactive = (await pool.query(`INSERT INTO users (name, email, password_hash, role, status) VALUES ($1, $2, 'x', 'site_engineer', 'inactive') RETURNING id`, [`${TEST_PREFIX} idle`, `${TEST_PREFIX}-idle-${Date.now()}@example.test`])).rows[0].id;
    const base = { name: projectName(), client_id: client.id };
    const bad = [
      { name: '' }, { name: 'n'.repeat(201) }, { client_id: undefined }, { client_id: 2147483646 }, { client_id: 'abc' },
      { site_engineer_id: accountant.id }, { site_engineer_id: inactive }, { site_engineer_id: 2147483646 },
      { latitude: 91, longitude: 10 }, { latitude: 10, longitude: 181 }, { latitude: 10 }, { longitude: 10 }, { latitude: 'x', longitude: 'y' },
      { budget: -1 }, { budget: 'abc' }, { budget: 1e15 }, { budget: 10.123 },
      { planned_start: '2026-02-30' }, { planned_start: '2026-05-01', planned_end: '2026-04-01' },
      { status: 'Done' }, { description: 'd'.repeat(5001) },
    ];
    for (const extra of bad) assert.equal((await api('post', '/projects', admin, { ...base, ...extra })).status, 400, JSON.stringify(extra));
    assert.equal((await api('post', '/projects', admin, { ...base, site_engineer_id: engineer.id })).status, 201);
    const leaked = JSON.stringify((await api('post', '/projects', admin, { ...base, budget: 'abc' })).body);
    assert.doesNotMatch(leaked, /constraint|relation|syntax/i);
  });

  test('Idempotency-Key makes a retried create return the same project', async () => {
    const { admin } = await makeStaff();
    const client = await createClient();
    const body = { name: projectName('idem'), client_id: client.id };
    const headers = { 'Idempotency-Key': `key-${Date.now()}-abcdef` };
    const first = await api('post', '/projects', admin, body, headers);
    const second = await api('post', '/projects', admin, body, headers);
    assert.equal(first.status, 201);
    assert.equal(second.status, 200);
    assert.equal(second.body.project.id, first.body.project.id);
    assert.equal((await api('post', '/projects', admin, body, { 'Idempotency-Key': 'short' })).status, 400);
  });

  test('a Lead-converted client can be used for a project (no duplicate client store)', async () => {
    const { admin } = await makeStaff();
    const lead = (await api('post', '/leads', admin, { name: `${TEST_PREFIX} convert me`, phone: '9876543210' })).body.lead;
    const converted = await api('post', `/leads/${lead.id}/convert`, admin, { confirm: true });
    assert.equal(converted.status, 200, JSON.stringify(converted.body));
    const options = (await api('get', '/projects/options', admin)).body;
    const clientId = converted.body.lead.converted_client_id;
    assert.ok(options.clients.some((c) => c.id === clientId));
    assert.equal((await api('post', '/projects', admin, { name: projectName('from lead'), client_id: clientId })).status, 201);
  });

  test('options list clients and only active, non-deleted Site Engineers', async () => {
    const { admin, engineer, accountant } = await makeStaff();
    const options = (await api('get', '/projects/options', admin)).body;
    assert.ok(options.engineers.some((e) => e.id === engineer.id));
    assert.ok(!options.engineers.some((e) => e.id === accountant.id));
    assert.deepEqual(Object.keys(options.engineers[0]).sort(), ['id', 'name']);
  });

  test('list: search / client / engineer / status filters, literal % search, repeated params rejected, paging', async () => {
    const { admin, engineer, pm } = await makeStaff();
    const a = await makeProject(admin, { name: projectName('100% villa'), status: 'Ongoing', site_engineer_id: engineer.id });
    await makeProject(admin, { name: projectName('1000 villa'), status: 'Completed' });
    const names = async (qs) => (await api('get', `/projects?${qs}`, admin)).body.projects.map((p) => p.id);
    assert.deepEqual(await names(`search=${encodeURIComponent('100% villa')}`), [a.project.id]);
    assert.deepEqual(await names(`client_id=${a.client.id}`), [a.project.id]);
    assert.deepEqual(await names(`engineer_id=${engineer.id}&search=${TEST_PREFIX}`), [a.project.id]);
    assert.ok((await names(`status=Ongoing&search=${TEST_PREFIX}`)).includes(a.project.id));
    assert.ok(!(await names(`status=Completed&search=${TEST_PREFIX}`)).includes(a.project.id));
    for (const qs of ['status=a&status=b', 'search[x]=1', 'status=Nope', 'client_id=abc', 'page=0', 'limit=1000', 'issues=maybe']) assert.equal((await api('get', `/projects?${qs}`, admin)).status, 400, qs);
    const page = await api('get', `/projects?search=${TEST_PREFIX}&limit=1&page=2`, pm);
    assert.equal(page.body.projects.length, 1);
    assert.ok(page.body.total >= 2);
  });

  test('statistics follow the data: totals, ongoing, completed, with issues, total budget', async () => {
    const { admin } = await makeStaff();
    const before = (await api('get', '/projects/statistics', admin)).body.statistics;
    const ongoing = await makeProject(admin, { status: 'Ongoing', budget: 1000 });
    const done = await makeProject(admin, { status: 'Completed', budget: 500.25 });
    // A project is Completed only while every phase is at 100% (adding phases to a 'Completed' project reopens it).
    for (const phase of done.phases) await api('post', `/projects/${done.project.id}/tracking`, admin, { phase_id: phase.id, description: 'Finished', reported_progress: 100, tracking_status: 'on_track' });
    const trackedPhase = ongoing.phases[0];
    await api('post', `/projects/${ongoing.project.id}/tracking`, admin, { phase_id: trackedPhase.id, description: 'Water seepage', reported_progress: 10, tracking_status: 'blocked' });
    const after = (await api('get', '/projects/statistics', admin)).body.statistics;
    assert.equal(after.total - before.total, 2);
    assert.equal(after.ongoing - before.ongoing, 1);
    assert.equal(after.completed - before.completed, 1);
    assert.equal(after.with_issues - before.with_issues, 1);
    assert.equal(Math.round((after.total_budget - before.total_budget) * 100) / 100, 1500.25);
    const issues = (await api('get', `/projects?issues=true&search=${TEST_PREFIX}`, admin)).body.projects.map((p) => p.id);
    assert.ok(issues.includes(ongoing.project.id));
  });
});

describe('projects: edit and delete (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('patch updates only the sent fields, bumps the version, keeps legacy columns in step', async () => {
    const { admin, engineer } = await makeStaff();
    const { project } = await makeProject(admin, { location: 'Pune' });
    const other = await createClient();
    const res = await api('patch', `/projects/${project.id}`, admin, { name: projectName('renamed'), client_id: other.id, site_engineer_id: engineer.id, status: 'Ongoing', version: project.version });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.project.location, 'Pune');
    assert.equal(res.body.project.client_name, other.name);
    assert.equal(res.body.project.version, project.version + 1);
    const legacy = (await pool.query('SELECT client_name, site_engineer FROM projects WHERE id = $1', [project.id])).rows[0];
    assert.equal(legacy.client_name, other.name);
    assert.ok(legacy.site_engineer);
    assert.equal((await api('patch', `/projects/${project.id}`, admin, { site_engineer_id: null })).body.project.site_engineer_id, null);
  });

  test('a stale version is 409; invalid values are 400; a missing project is 404', async () => {
    const { admin } = await makeStaff();
    const { project } = await makeProject(admin);
    assert.equal((await api('patch', `/projects/${project.id}`, admin, { name: projectName(), version: project.version })).status, 200);
    assert.equal((await api('patch', `/projects/${project.id}`, admin, { name: projectName(), version: project.version })).status, 409);
    for (const body of [{ budget: -1 }, { status: 'x' }, { planned_end: '2000-01-01', planned_start: '2001-01-01' }, { client_id: null }, { name: '' }]) {
      assert.equal((await api('patch', `/projects/${project.id}`, admin, body)).status, 400, JSON.stringify(body));
    }
    assert.equal((await api('patch', '/projects/2147483647', admin, { name: 'x' })).status, 404);
  });

  test('soft delete hides the project everywhere, keeps the rows, and cannot be repeated', async () => {
    const { admin, pm } = await makeStaff();
    const { project, phases } = await makeProject(admin);
    assert.equal((await api('delete', `/projects/${project.id}`, pm)).status, 200);
    assert.equal((await api('get', `/projects/${project.id}`, admin)).status, 404);
    assert.equal((await api('delete', `/projects/${project.id}`, admin)).status, 404);
    assert.equal((await api('get', `/projects/${project.id}/phases`, admin)).status, 404);
    assert.equal((await api('post', `/projects/${project.id}/tracking`, admin, { phase_id: phases[0].id, description: 'x', reported_progress: 5 })).status, 404);
    assert.ok(!(await api('get', `/projects?search=${TEST_PREFIX}&limit=200`, admin)).body.projects.some((p) => p.id === project.id));
    const row = (await pool.query('SELECT deleted_at, deleted_by FROM projects WHERE id = $1', [project.id])).rows[0];
    assert.ok(row.deleted_at);
    assert.equal(row.deleted_by, pm.id);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM project_phases WHERE project_id = $1', [project.id])).rows[0].n, 4);
  });

  test('the dashboard no longer counts deleted projects', async () => {
    const { admin } = await makeStaff();
    const { project } = await makeProject(admin, { budget: 777 });
    const before = (await api('get', '/dashboard', admin)).body.kpis.total_projects;
    await api('delete', `/projects/${project.id}`, admin);
    assert.equal(before - (await api('get', '/dashboard', admin)).body.kpis.total_projects, 1);
  });
});

describe('projects: access control (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('client and vendor are refused everywhere; anonymous is 401', async () => {
    const { admin, client, vendor } = await makeStaff();
    const { project } = await makeProject(admin);
    for (const user of [client, vendor]) {
      for (const [method, path] of [['get', '/projects'], ['get', '/projects/options'], ['get', '/projects/statistics'], ['get', `/projects/${project.id}`], ['get', `/projects/${project.id}/documents`], ['get', `/projects/${project.id}/tracking`]]) {
        assert.equal((await api(method, path, user)).status, 403, `${user.role} ${path}`);
      }
    }
    assert.equal((await api('get', '/projects', { token: 'bad' })).status, 401);
  });

  test('accountant and procurement officer can read but not change anything', async () => {
    const { admin, accountant, buyer } = await makeStaff();
    const { project, phases } = await makeProject(admin);
    for (const user of [accountant, buyer]) {
      assert.equal((await api('get', `/projects/${project.id}`, user)).status, 200);
      assert.equal((await api('get', `/projects/${project.id}`, user)).body.can_manage, false);
      assert.equal((await api('post', '/projects', user, { name: projectName(), client_id: 1 })).status, 403);
      assert.equal((await api('patch', `/projects/${project.id}`, user, { name: 'x' })).status, 403);
      assert.equal((await api('delete', `/projects/${project.id}`, user)).status, 403);
      assert.equal((await api('post', `/projects/${project.id}/phases`, user, { name: 'P' })).status, 403);
      assert.equal((await api('post', `/projects/${project.id}/tracking`, user, { phase_id: phases[0].id, description: 'x', reported_progress: 5 })).status, 403);
    }
  });

  test('a Site Engineer sees and works only on assigned projects; others look like 404', async () => {
    const { admin, engineer, otherEngineer } = await makeStaff();
    const mine = await makeProject(admin, { site_engineer_id: engineer.id });
    const theirs = await makeProject(admin, { site_engineer_id: otherEngineer.id });
    const listed = (await api('get', `/projects?search=${TEST_PREFIX}&limit=200`, engineer)).body.projects.map((p) => p.id);
    assert.ok(listed.includes(mine.project.id));
    assert.ok(!listed.includes(theirs.project.id));
    assert.equal((await api('get', `/projects/${theirs.project.id}`, engineer)).status, 404);
    assert.equal((await api('get', `/projects/${theirs.project.id}/tracking`, engineer)).status, 404);
    assert.equal((await api('get', `/projects/${mine.project.id}`, engineer)).body.can_manage, false);
    assert.equal((await api('patch', `/projects/${mine.project.id}`, engineer, { name: 'x' })).status, 403);
    assert.equal((await api('post', '/projects', engineer, { name: projectName(), client_id: 1 })).status, 403);
    const stats = (await api('get', '/projects/statistics', engineer)).body.statistics;
    assert.equal(stats.total, (await pool.query('SELECT COUNT(*)::int AS n FROM projects WHERE site_engineer_id = $1 AND deleted_at IS NULL', [engineer.id])).rows[0].n);
  });
});
