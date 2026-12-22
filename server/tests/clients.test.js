import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import request from 'supertest';
import app from '../app.js';
import pool, { closePool } from '../config/db.js';
import { cleanup, createUser, createProject, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeLead } from './leadHelpers.js';

after(async () => {
  await cleanup();
  await closePool();
});

let n = 0;
const clientBody = (extra = {}) => ({ name: `${TEST_PREFIX} client ${(n += 1)}`, phone: '9876543210', email: `c${n}@example.test`, city: 'Chennai', ...extra });
const create = (user, body = clientBody(), headers) => api('post', '/clients', user, body, headers);

describe('client management (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('creates a direct client with the real creator and ignores protected fields', async () => {
    const admin = await createUser({ role: 'admin' });
    const res = await create(admin, clientBody({ origin: 'lead_conversion', created_by: 9999, source_lead_id: 1, version: 50, id: 123456 }));
    assert.equal(res.status, 201);
    const c = res.body.client;
    assert.equal(c.origin, 'direct');
    assert.equal(c.created_by, admin.id);
    assert.equal(c.source_lead_id, null);
    assert.equal(c.version, 1);
    assert.notEqual(c.id, 123456);
    assert.equal(c.status, 'Active');
    assert.equal((await pool.query('SELECT COUNT(*)::int n FROM leads WHERE name = $1', [c.name])).rows[0].n, 0, 'no lead is created');
    assert.equal((await pool.query('SELECT COUNT(*)::int n FROM projects WHERE client_id = $1', [c.id])).rows[0].n, 0, 'no project is created');
  });

  test('validates input', async () => {
    const admin = await createUser({ role: 'admin' });
    for (const bad of [
      { name: '' }, { name: 5 }, { email: 'nope' }, { phone: 'abc' }, { client_type: 'Alien' }, { status: 'Gone' },
      { name: 'x'.repeat(151) }, { postal_code: '!!' }, { notes: 'x'.repeat(5001) },
    ]) {
      const res = await create(admin, { ...clientBody(), ...bad });
      assert.equal(res.status, 400, JSON.stringify(bad));
    }
    assert.equal((await create(admin, { phone: '9876543210' })).status, 400, 'name is required');
    assert.equal((await api('post', '/clients', admin, [1])).status, 400);
  });

  test('only admin and project manager may write; staff read; external roles are refused', async () => {
    const admin = await createUser({ role: 'admin' });
    const made = (await create(admin)).body.client;
    for (const role of ['site_engineer', 'accountant', 'procurement_officer']) {
      const u = await createUser({ role });
      assert.equal((await create(u)).status, 403, `${role} create`);
      assert.equal((await api('patch', `/clients/${made.id}`, u, { notes: 'x' })).status, 403, `${role} edit`);
      assert.equal((await api('get', '/clients', u)).status, 200, `${role} read`);
    }
    const pm = await createUser({ role: 'project_manager' });
    assert.equal((await create(pm)).status, 201);
    for (const role of ['client', 'vendor']) {
      const u = await createUser({ role });
      assert.equal((await api('get', '/clients', u)).status, 403);
      assert.equal((await api('get', `/clients/${made.id}`, u)).status, 403);
      assert.equal((await api('get', '/clients/statistics', u)).status, 403);
    }
    const anon = await request(app).get('/api/clients');
    assert.equal(anon.status, 401);
  });

  test('lists, searches, filters, pages and counts', async () => {
    const admin = await createUser({ role: 'admin' });
    const tag = `srch${process.pid}`;
    const a = (await create(admin, clientBody({ name: `${TEST_PREFIX} ${tag} Alpha`, company: 'Zeta Builders', city: 'Madurai' }))).body.client;
    const b = (await create(admin, clientBody({ name: `${TEST_PREFIX} ${tag} Beta`, status: 'Inactive' }))).body.client;
    const found = await api('get', `/clients?search=${tag}&limit=1`, admin);
    assert.equal(found.status, 200);
    assert.equal(found.body.pagination.total, 2);
    assert.equal(found.body.pagination.pages, 2);
    assert.equal(found.body.clients.length, 1);
    assert.equal((await api('get', `/clients?search=Zeta`, admin)).body.clients.some((c) => c.id === a.id), true);
    assert.equal((await api('get', `/clients?search=Madurai&status=Active`, admin)).body.clients.some((c) => c.id === a.id), true);
    const inactive = await api('get', `/clients?search=${tag}&status=Inactive`, admin);
    assert.deepEqual(inactive.body.clients.map((c) => c.id), [b.id]);
    assert.equal((await api('get', `/clients?search=${tag}&origin=direct`, admin)).body.pagination.total, 2);
    assert.equal((await api('get', `/clients?search=${tag}&origin=lead_conversion`, admin)).body.pagination.total, 0);
    assert.equal((await api('get', `/clients?search=%25`, admin)).body.pagination.total, 0, 'wildcards are literal');
    assert.equal((await api('get', '/clients?sort=password', admin)).status, 400);
    assert.equal((await api('get', '/clients?status=bogus', admin)).status, 400);
    assert.equal((await api('get', '/clients?page=0', admin)).status, 400);
    assert.equal((await api('get', '/clients?search[]=a', admin)).status, 400);
  });

  test('statistics come from the database', async () => {
    const admin = await createUser({ role: 'admin' });
    const before = (await api('get', '/clients/statistics', admin)).body;
    await create(admin);
    const lead = await makeLead(admin, { email: `st${process.pid}@example.test` });
    await api('post', `/leads/${lead.id}/convert`, admin, { confirm: true });
    const after_ = (await api('get', '/clients/statistics', admin)).body;
    assert.equal(after_.total, before.total + 2);
    assert.equal(after_.direct, before.direct + 1);
    assert.equal(after_.lead_converted, before.lead_converted + 1);
    assert.equal(after_.active, before.active + 2);
  });

  test('details show projects (budget only where authorised) and the original lead', async () => {
    const admin = await createUser({ role: 'admin' });
    const engineer = await createUser({ role: 'site_engineer' });
    const accountant = await createUser({ role: 'accountant' });
    const procurement = await createUser({ role: 'procurement_officer' });
    const lead = await makeLead(admin, { source: 'Web Enquiry', email: `dt${process.pid}@example.test` });
    const conv = await api('post', `/leads/${lead.id}/convert`, admin, { confirm: true });
    const clientId = conv.body.client_id;
    const mine = await createProject(admin, { client_id: clientId, name: `${TEST_PREFIX} mine`, site_engineer_id: engineer.id, budget: 5000000 });
    const other = await createProject(admin, { client_id: clientId, name: `${TEST_PREFIX} other`, budget: 100 });

    const full = await api('get', `/clients/${clientId}`, admin);
    assert.equal(full.status, 200);
    assert.equal(full.body.client.origin, 'lead_conversion');
    assert.equal(full.body.client.lead_id, lead.id);
    assert.equal(full.body.client.lead_source, 'Web Enquiry', 'the original source stays traceable');
    assert.equal(full.body.client.project_count, 2);
    assert.deepEqual(full.body.projects.map((p) => p.id).sort(), [mine.id, other.id].sort());
    assert.equal(full.body.projects.find((p) => p.id === mine.id).budget, 5000000);
    assert.equal(full.body.can_edit, true);

    const eng = await api('get', `/clients/${clientId}`, engineer);
    assert.deepEqual(eng.body.projects.map((p) => p.id), [mine.id], 'engineers only see their own projects');
    assert.equal(eng.body.projects[0].budget, null);
    assert.equal(eng.body.can_edit, false);
    assert.equal((await api('get', `/clients/${clientId}`, accountant)).body.projects[0].budget !== null, true);
    assert.equal((await api('get', `/clients/${clientId}`, procurement)).body.projects[0].budget, null);
    assert.equal((await api('get', '/clients/999999', admin)).status, 404);
    assert.equal((await api('get', '/clients/abc', admin)).status, 400);
  });

  test('editing keeps the id, projects and lead link, and updates the project client name', async () => {
    const admin = await createUser({ role: 'admin' });
    const lead = await makeLead(admin, { email: `ed${process.pid}@example.test` });
    const clientId = (await api('post', `/leads/${lead.id}/convert`, admin, { confirm: true })).body.client_id;
    const project = await createProject(admin, { client_id: clientId, name: `${TEST_PREFIX} edit proj` });
    const before = (await api('get', `/clients/${clientId}`, admin)).body.client;

    const res = await api('patch', `/clients/${clientId}`, admin, { name: `${TEST_PREFIX} renamed`, city: 'Salem', version: before.version, origin: 'direct', source_lead_id: null });
    assert.equal(res.status, 200);
    assert.equal(res.body.client.id, clientId);
    assert.equal(res.body.client.name, `${TEST_PREFIX} renamed`);
    assert.equal(res.body.client.version, before.version + 1);
    assert.equal(res.body.client.origin, 'lead_conversion', 'origin can not be edited');
    assert.equal(res.body.client.source_lead_id, lead.id);
    assert.equal(res.body.client.updated_by, admin.id);
    const proj = (await api('get', `/projects/${project.id}`, admin)).body.project;
    assert.equal(proj.client_id, clientId);
    assert.equal(proj.client_name, `${TEST_PREFIX} renamed`);
    const leadRow = (await pool.query('SELECT name, stage, converted_client_id FROM leads WHERE id = $1', [lead.id])).rows[0];
    assert.equal(leadRow.name, lead.name, 'the lead history is not rewritten');
    assert.equal(leadRow.converted_client_id, clientId);

    const stale = await api('patch', `/clients/${clientId}`, admin, { notes: 'x', version: before.version });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'STALE_CLIENT');
    assert.equal((await api('patch', `/clients/${clientId}`, admin, {})).status, 400);
    assert.equal((await api('patch', `/clients/${clientId}`, admin, { name: '' })).status, 400);
    assert.equal((await api('patch', `/clients/999999`, admin, { notes: 'x' })).status, 404);
  });

  test('duplicate submissions and similar clients', async () => {
    const admin = await createUser({ role: 'admin' });
    const body = clientBody();
    const key = `key-${process.pid}-${Date.now()}`;
    const [one, two] = await Promise.all([create(admin, body, { 'Idempotency-Key': key }), create(admin, body, { 'Idempotency-Key': key })]);
    assert.equal(new Set([one.body.client.id, two.body.client.id]).size, 1);
    assert.deepEqual([one.status, two.status].sort(), [200, 201]);
    assert.equal((await create(admin, body, { 'Idempotency-Key': 'bad key!' })).status, 400);

    // Same phone and email, different name: allowed, but flagged, and never merged.
    const similar = await create(admin, { ...body, name: `${TEST_PREFIX} other person` });
    assert.equal(similar.status, 201);
    assert.notEqual(similar.body.client.id, one.body.client.id);
    assert.equal(similar.body.possible_duplicates.some((d) => d.id === one.body.client.id), true);
  });

  test('project options include direct and converted clients, and a project saves the right client id', async () => {
    const admin = await createUser({ role: 'admin' });
    const direct = (await create(admin)).body.client;
    const webLead = await makeLead(admin, { source: 'Web Enquiry', email: `po${process.pid}@example.test` });
    const converted = (await api('post', `/leads/${webLead.id}/convert`, admin, { confirm: true })).body.client_id;
    const inactive = (await create(admin, clientBody({ status: 'Inactive' }))).body.client;
    const options = (await api('get', '/projects/options', admin)).body.clients;
    const ids = options.map((c) => c.id);
    assert.equal(ids.includes(direct.id), true);
    assert.equal(ids.includes(converted), true);
    assert.equal(ids.includes(inactive.id), false, 'inactive clients are not offered for new projects');
    assert.equal(new Set(ids).size, ids.length, 'no duplicate entries');
    const project = await createProject(admin, { client_id: direct.id, name: `${TEST_PREFIX} opt proj` });
    assert.equal(project.client_id, direct.id);
  });

  test('conversion: repeat, concurrent and reopen/reconvert create exactly one client', async () => {
    const admin = await createUser({ role: 'admin' });
    const lead = await makeLead(admin, { source: 'Web Enquiry', email: `cv${process.pid}@example.test` });
    const results = await Promise.all([1, 2, 3].map(() => api('post', `/leads/${lead.id}/convert`, admin, { confirm: true })));
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    const clientId = results.find((r) => r.status === 200).body.client_id;
    assert.equal((await api('post', `/leads/${lead.id}/convert`, admin, { confirm: true })).status, 409);
    assert.equal((await api('post', `/leads/${lead.id}/convert`, admin, {})).status, 400, 'confirm is still required');
    assert.equal((await api('post', `/leads/${lead.id}/reopen`, admin, { stage: 'contacted', confirm: true, reason: 'customer came back' })).status, 200);
    const again = await api('post', `/leads/${lead.id}/convert`, admin, { confirm: true });
    assert.equal(again.status, 200);
    assert.equal(again.body.client_id, clientId);
    assert.equal(again.body.reused_existing_client, true);
    assert.equal((await pool.query('SELECT COUNT(*)::int n FROM clients WHERE source_lead_id = $1', [lead.id])).rows[0].n, 1);
    const acts = (await api('get', `/leads/${lead.id}/activities?limit=100`, admin)).body.activities;
    assert.equal(acts.some((a) => a.event_type === 'created'), true, 'original history is kept');
    assert.equal(acts.filter((a) => a.event_type === 'converted').length, 2);
  });

  test('a manually created similar client is never merged into a conversion', async () => {
    const admin = await createUser({ role: 'admin' });
    const email = `mg${process.pid}@example.test`;
    const direct = (await create(admin, clientBody({ email, phone: '9000000001' }))).body.client;
    const lead = await makeLead(admin, { email, phone: '9000000001' });
    const clientId = (await api('post', `/leads/${lead.id}/convert`, admin, { confirm: true })).body.client_id;
    assert.notEqual(clientId, direct.id);
  });
});
