import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import app from '../app.js';
import { closePool } from '../config/db.js';
import { ACCESS, ACTIONS, REGISTRY, ROLES, classify } from '../config/workflowRegistry.js';
import * as workflow from '../services/workflowService.js';
import { cleanup, SKIP_NO_DATABASE, createUser } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';

after(async () => { await cleanup(); await closePool(); });

describe('workflow registry (no database needed)', () => {
  test('every action has a unique id and a classification for all seven roles', () => {
    assert.equal(ROLES.length, 7);
    assert.equal(new Set(REGISTRY.map((a) => a.id)).size, REGISTRY.length);
    for (const a of REGISTRY) for (const r of ROLES) assert.ok(Object.values(ACCESS).includes(classify(a, r).access), `${a.id} ${r}`);
  });

  test('limited access always names its scope; unimplemented and unverified are never allowed or refused', () => {
    for (const a of REGISTRY) {
      for (const r of ROLES) {
        const c = classify(a, r);
        if (c.access === ACCESS.LIMITED) assert.ok(c.scope, `${a.id} ${r} needs a scope`);
        if (a.status === 'not_implemented') assert.equal(c.access, ACCESS.NOT_IMPLEMENTED);
        if (a.unverified) assert.equal(c.access, ACCESS.UNVERIFIED);
      }
    }
    assert.ok(REGISTRY.some((a) => a.status === 'not_implemented'));
    assert.ok(REGISTRY.some((a) => a.unverified));
  });

  test('table-driven rules follow the existing helpers', () => {
    const byLabel = (l) => REGISTRY.find((a) => a.label === l);
    const table = [
      ['Delete a client', { admin: 'allowed', project_manager: 'refused', site_engineer: 'refused', accountant: 'refused', procurement_officer: 'refused', client: 'refused', vendor: 'refused' }],
      ['Record an expense', { admin: 'allowed', project_manager: 'refused', site_engineer: 'refused', accountant: 'allowed', procurement_officer: 'refused', client: 'refused', vendor: 'refused' }],
      ['Edit a project', { admin: 'allowed', project_manager: 'allowed', site_engineer: 'refused', accountant: 'refused', procurement_officer: 'refused', client: 'refused', vendor: 'refused' }],
      ['View projects', { admin: 'allowed', project_manager: 'allowed', site_engineer: 'limited', accountant: 'allowed', procurement_officer: 'allowed', client: 'refused', vendor: 'refused' }],
      ['Register or edit an asset', { admin: 'allowed', project_manager: 'allowed', site_engineer: 'refused', accountant: 'refused', procurement_officer: 'allowed', client: 'refused', vendor: 'refused' }],
      ['Create and edit estimates and BOQ', { admin: 'allowed', project_manager: 'allowed', site_engineer: 'refused', accountant: 'refused', procurement_officer: 'refused', client: 'refused', vendor: 'refused' }],
      ['View estimates and BOQ', { admin: 'allowed', project_manager: 'allowed', site_engineer: 'refused', accountant: 'allowed', procurement_officer: 'allowed', client: 'refused', vendor: 'refused' }],
      ['Approve an estimate and convert it to a project', { admin: 'allowed', project_manager: 'refused', site_engineer: 'refused', accountant: 'refused', procurement_officer: 'refused', client: 'refused', vendor: 'refused' }],
      ['Record a vendor payment against a purchase order', { admin: 'allowed', project_manager: 'refused', site_engineer: 'refused', accountant: 'allowed', procurement_officer: 'refused', client: 'refused', vendor: 'refused' }],
    ];
    for (const [label, expected] of table) for (const r of ROLES) assert.equal(classify(byLabel(label), r).access, expected[r], `${label} / ${r}`);
  });

  test('counts are derived from the registry', () => {
    const s = workflow.summary();
    assert.equal(s.action_count, REGISTRY.length);
    assert.equal(s.totals.total, REGISTRY.length * ROLES.length);
    for (const r of ROLES) {
      const c = s.by_role[r];
      assert.equal(c.total, REGISTRY.length);
      assert.equal(Object.values(ACCESS).reduce((n, k) => n + c[k], 0), c.total);
    }
    const m = workflow.matrix({});
    assert.equal(m.action_count, REGISTRY.length);
    assert.equal(m.groups.reduce((n, g) => n + g.rows.length, 0), REGISTRY.length);
  });

  test('journey is consistent for each role and invalid roles are rejected', () => {
    for (const r of ROLES) {
      const j = workflow.journey(r);
      assert.equal(j.steps[0].key, 'start');
      assert.equal(j.steps[1].key, 'login');
      assert.equal(j.steps.at(-1).key, 'end');
      assert.equal(j.steps.at(-2).key, 'logout');
      assert.equal(j.steps.reduce((n, s) => n + s.actions.length, 0) <= REGISTRY.length, true);
      for (const s of j.steps) assert.equal(s.counts.total, s.actions.length);
    }
    const numbered = workflow.journey('admin').steps.filter((x) => x.number);
    assert.deepEqual(numbered.map((x) => x.number), numbered.map((_, i) => i + 1));
    assert.equal(workflow.journey('admin').steps[0].number, null);
    assert.equal(workflow.journey('site-engineer').role.key, 'site_engineer');
    assert.throws(() => workflow.journey('superuser'), /Unknown role/);
    assert.throws(() => workflow.matrix({ access: 'maybe' }), /Unknown access/);
    assert.throws(() => workflow.matrix({ module: 'nope' }), /Unknown module/);
  });

  test('matrix filters', () => {
    const only = workflow.matrix({ module: 'finance', role: 'accountant' });
    assert.deepEqual(only.roles.map((r) => r.key), ['accountant']);
    assert.ok(only.groups.every((g) => g.module === 'finance'));
    assert.ok(workflow.matrix({ missing_only: 'true' }).groups.every((g) => g.rows.every((r) => r.implementation === 'not_implemented')));
    assert.ok(workflow.matrix({ search: 'invoice' }).action_count > 0);
    assert.equal(workflow.matrix({ search: 'zzzz-none' }).action_count, 0);
  });
});

describe('workflow API (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('Super Admin only, read-only, validated', async () => {
    const root = await createUser({ role: 'super_admin' });
    const staff = await makeStaff();
    assert.equal((await api('get', '/workflow/roles', staff.admin)).status, 403, 'administrators no longer have the matrix');
    for (const u of [staff.pm, staff.engineer, staff.accountant, staff.buyer, staff.client, staff.vendor]) {
      for (const p of ['/workflow/roles', '/workflow/matrix', '/workflow/modules', '/workflow/summary', '/workflow/journey/admin']) {
        assert.equal((await api('get', p, u)).status, 403, `${u.role} ${p}`);
      }
    }
    assert.equal((await (await import('supertest')).default(app).get('/api/workflow/roles')).status, 401);
    assert.equal((await api('get', '/workflow/roles', root)).body.roles.length, 7);
    assert.equal((await api('get', '/workflow/journey/vendor', root)).status, 200);
    assert.equal((await api('get', '/workflow/journey/hacker', root)).status, 400);
    assert.equal((await api('get', '/workflow/matrix?access=bogus', root)).status, 400);
    const s = (await api('get', '/workflow/summary', root)).body.summary;
    assert.equal(s.action_count, REGISTRY.length);
    for (const m of ['post', 'put', 'patch', 'delete']) {
      for (const p of ['/workflow/roles', '/workflow/matrix', '/workflow/journey/admin', '/workflow']) assert.equal((await api(m, p, root, {})).status, 404, `${m} ${p}`);
    }
  });

  test('registry predictions match the live API for every role (probes)', async () => {
    const staff = await makeStaff();
    const { project } = await makeProject(staff.admin, { budget: 100000, site_engineer_id: staff.engineer.id });
    const users = { admin: staff.admin, project_manager: staff.pm, site_engineer: staff.engineer, accountant: staff.accountant, procurement_officer: staff.buyer, client: staff.client, vendor: staff.vendor };
    const probed = ACTIONS.filter((a) => a.probe);
    assert.ok(probed.length >= 30);
    const mismatches = [];
    for (const action of REGISTRY.filter((a) => a.probe)) {
      for (const role of ROLES) {
        const { method, path, body, expectForAll } = action.probe;
        const res = await api(method, path.replace('{pid}', project.id).replace(/^\/api/, ''), users[role], body);
        const refused = res.status === 403 || res.status === 401;
        const predicted = classify(action, role).access;
        const expectRefused = expectForAll ? false : predicted === ACCESS.REFUSED;
        if (res.status === 500) mismatches.push(`${action.id} ${role}: 500`);
        else if (refused !== expectRefused) mismatches.push(`${action.id} ${action.label} / ${role}: predicted ${predicted}, API ${res.status}`);
      }
    }
    assert.deepEqual(mismatches, []);
  });
});
