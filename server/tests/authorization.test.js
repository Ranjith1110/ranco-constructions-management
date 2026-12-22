import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import request from 'supertest';
import app from '../app.js';
import pool, { closePool } from '../config/db.js';
import { INTERNAL_ROLES, ROLES } from '../config/roles.js';
import { bearer, cleanup, createUser, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeLead, timeline } from './leadHelpers.js';

after(async () => {
  await cleanup();
  await closePool();
});

describe('authorization (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('every user-management endpoint rejects anonymous callers', async () => {
    for (const [method, path] of [['get', '/users'], ['post', '/users'], ['get', '/users/statistics'], ['get', '/users/1'], ['patch', '/users/1'], ['patch', '/users/1/status'], ['patch', '/users/1/role'], ['post', '/users/1/reset-password'], ['get', '/roles']]) {
      assert.equal((await request(app)[method](`/api${path}`)).status, 401, `${method} ${path}`);
    }
  });

  test('SECURITY: no non-admin role can create users, read the list, change roles/status or reset passwords', async () => {
    const victim = await createUser({ role: 'accountant' });
    for (const role of ROLES.filter((r) => r !== 'admin')) {
      const actor = await createUser({ role });
      const attempts = [
        ['post', '/users', { name: 'x', email: 'x@example.test', password: 'Passw0rd!123', role: 'admin' }],
        ['get', '/users'],
        ['get', '/users/statistics'],
        ['patch', `/users/${victim.id}/role`, { role: 'admin' }],
        ['patch', `/users/${victim.id}/status`, { status: 'inactive' }],
        ['post', `/users/${victim.id}/reset-password`, {}],
        ['patch', `/users/${actor.id}/role`, { role: 'admin' }],
        ['patch', `/users/${actor.id}`, { role: 'admin', name: 'root' }],
      ];
      for (const [method, path, body] of attempts) assert.equal((await api(method, path, actor, body)).status, 403, `${role} ${method} ${path}`);
      const mine = await pool.query("SELECT count(*)::int AS n FROM auth_audit_log WHERE event_type = 'unauthorized_privileged_attempt' AND actor_id = $1", [actor.id]);
      assert.equal(mine.rows[0].n, attempts.length);
    }
    const after = await pool.query('SELECT role, status FROM users WHERE id = $1', [victim.id]);
    assert.deepEqual(after.rows[0], { role: 'accountant', status: 'active' });
  });

  test('SECURITY: a role sent by the client (body, header, query) never changes what the server decides', async () => {
    const engineer = await createUser({ role: 'site_engineer' });
    const login = await request(app).post('/api/auth/login').send({ email: engineer.email, password: engineer.password, role: 'admin' });
    assert.equal(login.body.user.role, 'site_engineer');
    const res = await request(app).get('/api/users?role=admin').set(bearer(engineer)).set('X-Role', 'admin').set('X-User-Role', 'admin');
    assert.equal(res.status, 403);
    assert.equal((await request(app).post('/api/users').set(bearer(engineer)).send({ role: 'admin' })).status, 403);
  });

  test('SECURITY: a database role/status change applies to the very next request, even without revocation', async () => {
    const admin = await createUser({ role: 'admin' });
    assert.equal((await api('get', '/users', admin)).status, 200);
    await pool.query("UPDATE users SET role = 'client' WHERE id = $1", [admin.id]);
    assert.equal((await api('get', '/users', admin)).status, 403);
    const user = await createUser({ role: 'accountant' });
    await pool.query("UPDATE users SET status = 'inactive' WHERE id = $1", [user.id]);
    const res = await api('get', '/leads', user);
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'ACCOUNT_INACTIVE');
  });

  test('SECURITY: Client and Vendor accounts are refused on every internal lead endpoint', async () => {
    const lead = await makeLead(await createUser({ role: 'admin' }));
    for (const role of ['client', 'vendor']) {
      const external = await createUser({ role });
      for (const [method, path, body] of [['get', '/leads'], ['get', '/leads/statistics'], ['get', '/leads/options'], ['get', `/leads/${lead.id}`], ['post', '/leads', { name: 'x', phone: '9876543210' }], ['patch', `/leads/${lead.id}/stage`, { stage: 'contacted' }], ['delete', `/leads/${lead.id}`]]) {
        assert.equal((await api(method, path, external, body)).status, 403, `${role} ${method} ${path}`);
      }
    }
  });

  test('all five internal roles keep their access to the lead API', async () => {
    for (const role of INTERNAL_ROLES) assert.equal((await api('get', '/leads', await createUser({ role }))).status, 200, role);
  });
});

describe('lead management uses the real signed-in user (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('creation, stage changes, activities and follow-ups are attributed to whoever performed them', async () => {
    const maker = await createUser({ role: 'site_engineer' });
    const mover = await createUser({ role: 'project_manager' });
    const lead = await makeLead(maker);
    assert.equal(lead.created_by, maker.id);
    await api('patch', `/leads/${lead.id}/stage`, mover, { stage: 'contacted' });
    await api('post', `/leads/${lead.id}/activities`, maker, { activity_type: 'note', notes: 'spoke to the client' });
    await api('patch', `/leads/${lead.id}/follow-up`, mover, { next_follow_up_at: '2030-01-10T10:00:00+05:30' });
    const events = (await timeline(maker, lead.id)).map((e) => [e.event_type, e.performed_by]);
    assert.ok(events.some(([type, who]) => type === 'created' && who === maker.id));
    assert.ok(events.some(([type, who]) => type === 'stage_changed' && who === mover.id));
    assert.ok(events.some(([type, who]) => type === 'activity' && who === maker.id));
    assert.ok(events.some(([type, who]) => type === 'follow_up_set' && who === mover.id));
    assert.equal(events.filter(([, who]) => who === maker.id || who === mover.id).length, events.length, 'nothing is attributed to anyone else');
    const names = (await timeline(maker, lead.id)).map((e) => e.performed_by_name);
    assert.ok(names.includes(`${TEST_PREFIX} site_engineer`) && names.includes(`${TEST_PREFIX} project_manager`));
  });

  test('owner choices are the minimum needed: active internal staff only, id/name/active', async () => {
    const admin = await createUser({ role: 'admin' });
    const pm = await createUser({ role: 'project_manager' });
    const client = await createUser({ role: 'client' });
    const gone = await createUser({ role: 'accountant' });
    await pool.query("UPDATE users SET status = 'inactive' WHERE id = $1", [gone.id]);
    const { owners } = (await api('get', '/leads/options', admin)).body;
    const ids = owners.map((o) => o.id);
    assert.ok(ids.includes(pm.id));
    assert.ok(!ids.includes(client.id), 'external accounts are never owners');
    assert.ok(!ids.includes(gone.id), 'inactive staff can not be newly assigned');
    assert.deepEqual(Object.keys(owners[0]).sort(), ['active', 'deleted', 'id', 'name']);
    assert.equal((await api('post', '/leads', admin, { name: 'ztest owner', phone: '9876543210', owner_id: client.id })).status, 400);
    assert.equal((await api('post', '/leads', admin, { name: 'ztest owner', phone: '9876543210', owner_id: gone.id })).status, 400);
    assert.equal((await api('post', '/leads', admin, { name: 'ztest owner', phone: '9876543210', owner_id: 2147483000 })).status, 400);
  });

  test('an existing assignment survives its owner being deactivated, and stays visible', async () => {
    const admin = await createUser({ role: 'admin' });
    const owner = await createUser({ role: 'project_manager' });
    const lead = await makeLead(admin, { owner_id: owner.id });
    await pool.query("UPDATE users SET status = 'inactive' WHERE id = $1", [owner.id]);
    const edited = await api('patch', `/leads/${lead.id}`, admin, { company: 'Edited Co', version: lead.version });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.lead.owner_id, owner.id);
    const listed = (await api('get', '/leads/options', admin)).body.owners.find((o) => o.id === owner.id);
    assert.equal(listed.active, false);
  });
});
