import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import request from 'supertest';
import app from '../app.js';
import pool, { closePool } from '../config/db.js';
import { bearer, cleanup, createProject, createUser, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';

after(async () => {
  await cleanup();
  await closePool();
});

const api = (method, path, user, body) => request(app)[method](`/api${path}`).set(bearer(user)).send(body);

describe('finance (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('stores valid entries and computes the summary', async () => {
    const user = await createUser({ role: 'admin' });
    const project = await createProject(user);
    assert.equal((await api('post', `/finance/${project.id}`, user, { entry_type: 'income', amount: '1000.50' })).status, 201);
    assert.equal((await api('post', `/finance/${project.id}`, user, { entry_type: 'expense', amount: 250, balance: -10 })).status, 201);
    const res = await api('get', `/finance/${project.id}`, user);
    assert.deepEqual(res.body.summary, { totalIncome: 1000.5, totalExpense: 250, profit: 750.5 });
    assert.equal(res.body.entries.length, 2);
  });

  test('rejects NaN, zero, negative, huge amounts and bad dates (NaN used to be stored)', async () => {
    const user = await createUser({ role: 'admin' });
    const project = await createProject(user);
    for (const extra of [{ amount: 'abc' }, { amount: 0 }, { amount: '0' }, { amount: -5 }, { amount: 1e15 }, { amount: 'NaN' }, { amount: 5, balance: 'x' }, { amount: 5, entry_date: '2026-13-01' }, { entry_type: 'refund', amount: 5 }]) {
      const res = await api('post', `/finance/${project.id}`, user, { entry_type: 'income', ...extra });
      assert.equal(res.status, 400, JSON.stringify(extra));
    }
  });

  test('legacy finance endpoints enforce roles, project access and deleted projects, and write through the shared ledger', async () => {
    const admin = await createUser({ role: 'admin' });
    const accountant = await createUser({ role: 'accountant' });
    const pm = await createUser({ role: 'project_manager' });
    const engineer = await createUser();
    const client = await createUser({ role: 'client' });
    const project = await createProject(admin);
    assert.equal((await api('post', `/finance/${project.id}`, accountant, { entry_type: 'expense', amount: 10 })).status, 201);
    assert.equal((await api('post', `/finance/${project.id}`, pm, { entry_type: 'expense', amount: 10 })).status, 403, 'managers view but do not pay');
    assert.equal((await api('get', `/finance/${project.id}`, pm)).status, 200);
    assert.equal((await api('get', `/finance/${project.id}`, engineer)).status, 404, 'engineer not assigned to this project');
    assert.equal((await api('get', `/finance/${project.id}`, client)).status, 403);
    assert.equal((await request(app).get(`/api/finance/${project.id}`)).status, 401);
    const entry = (await api('get', `/finance/${project.id}`, admin)).body.entries[0];
    assert.match(entry.voucher_no, /^VCH-\d{6}$/);
    assert.equal(entry.category, 'other_expense');
    assert.equal(entry.recorded_by, accountant.id);
    await pool.query('UPDATE projects SET deleted_at = now() WHERE id = $1', [project.id]);
    assert.equal((await api('post', `/finance/${project.id}`, admin, { entry_type: 'income', amount: 5 })).status, 404, 'archived project takes no new transactions');
    assert.equal((await api('get', `/procurement/${project.id}`, admin)).status, 404);
  });

  test('an entry for a missing project is 404 (was 500 with constraint text)', async () => {
    const user = await createUser({ role: 'admin' });
    const res = await api('post', '/finance/2147483647', user, { entry_type: 'income', amount: 5 });
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { message: 'Project not found' });
  });
});

describe('procurement (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('creates and lists commitments; validates input; missing project is 404', async () => {
    const user = await createUser({ role: 'admin' });
    const project = await createProject(user);
    const created = await api('post', `/procurement/${project.id}`, user, { vendor_name: 'Acme', original_amount: 100, line_items: [{ item: 'Cement' }] });
    assert.equal(created.status, 201);
    assert.equal((await api('get', `/procurement/${project.id}`, user)).body.commitments.length, 1);
    for (const extra of [{ vendor_name: 5 }, { committed_amount: -1 }, { original_amount: 'x' }, { line_items: 'not-an-array' }, { valid_until: 'soon' }]) {
      assert.equal((await api('post', `/procurement/${project.id}`, user, { vendor_name: 'A', ...extra })).status, 400, JSON.stringify(extra));
    }
    assert.equal((await api('post', '/procurement/2147483647', user, { vendor_name: 'A' })).status, 404);
  });
});

describe('leads and dashboard (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('lead lifecycle with validation and 404s', async () => {
    const user = await createUser();
    assert.equal((await api('post', '/leads', user, { name: `${TEST_PREFIX} x` })).status, 400, 'phone or email required');
    for (const extra of [{ email: 'nope' }, { budget: -1 }, { next_follow_up: 'tomorrow' }, { name: 5 }]) {
      assert.equal((await api('post', '/leads', user, { name: `${TEST_PREFIX} lead`, phone: '1', ...extra })).status, 400, JSON.stringify(extra));
    }
    const created = await api('post', '/leads', user, { name: `${TEST_PREFIX} lead`, email: 'a@b.co', budget: '2500' });
    assert.equal(created.status, 201);
    const id = created.body.lead.id;
    assert.equal((await api('patch', `/leads/${id}/stage`, user, { stage: 'qualified' })).body.lead.stage, 'qualified');
    assert.equal((await api('patch', `/leads/${id}/stage`, user, { stage: { a: 1 } })).status, 400);
    const activity = await api('post', `/leads/${id}/activities`, user, { activity_type: 'call', notes: 'spoke' });
    assert.equal(activity.status, 201);
    assert.equal(activity.body.activity.logged_by, user.id ? `${TEST_PREFIX} site_engineer` : '');
    assert.equal((await api('post', '/leads/2147483647/activities', user, { activity_type: 'call', notes: 'x' })).status, 404);
    // The timeline now also holds system entries: created + stage change + the logged call.
    assert.equal((await api('get', `/leads/${id}`, user)).body.activities.length, 3);
    assert.equal((await api('delete', `/leads/${id}`, user)).status, 200);
    assert.equal((await api('get', `/leads/${id}`, user)).status, 404);
  });

  test('dashboard returns the existing structure', async () => {
    const user = await createUser();
    const res = await api('get', '/dashboard', user);
    assert.equal(res.status, 200);
    for (const key of ['byStage', 'byStatus', 'kpis', 'recentProjects']) assert.ok(key in res.body, `${key} is still returned`);
    for (const key of ['portfolioProgress', 'projectsByStatus', 'projectsByStage', 'timeline', 'scheduleVariance', 'metadata']) assert.ok(key in res.body, `${key} is part of the extended response`);
  });
});
