import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import request from 'supertest';
import app from '../app.js';
import pool, { closePool } from '../config/db.js';
import { ROLES } from '../config/roles.js';
import { bearer, cleanup, createUser, SKIP_NO_DATABASE, TEST_PREFIX, uniqueEmail } from './helpers.js';

after(async () => {
  await cleanup();
  await closePool();
});

const call = (method, path, user, body) => {
  const req = request(app)[method](`/api${path}`).set(bearer(user));
  return body === undefined ? req : req.send(body);
};
const newUser = (extra = {}) => ({ name: `${TEST_PREFIX} Person`, email: uniqueEmail('new'), password: 'Initial-Passw0rd-7', role: 'site_engineer', ...extra });
const login = (email, password) => request(app).post('/api/auth/login').send({ email, password });

describe('admin creates users (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('creates an account for every role except administrator; each can sign in; hashes only are stored', async () => {
    const admin = await createUser({ role: 'admin' });
    assert.equal((await call('post', '/users', admin, newUser({ role: 'admin' }))).status, 403);
    assert.equal((await call('post', '/users', admin, newUser({ role: 'super_admin' }))).status, 403);
    for (const role of ROLES.filter((r) => r !== 'admin')) {
      const body = newUser({ role, phone: '+91 98765 43210', designation: 'Lead', department: 'Ops', employee_id: `${TEST_PREFIX}-${role}`, joining_date: '2026-01-15' });
      const res = await call('post', '/users', admin, body);
      assert.equal(res.status, 201, `${role}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.user.role, role);
      assert.equal(res.body.user.status, 'active');
      assert.equal(res.body.user.must_change_password, true, 'admin-issued passwords are temporary by default');
      assert.equal(res.body.user.created_by, admin.id);
      assert.equal(res.body.user.joining_date, '2026-01-15');
      assert.equal(res.body.user.password_hash, undefined);
      const stored = await pool.query('SELECT password_hash FROM users WHERE id = $1', [res.body.user.id]);
      assert.match(stored.rows[0].password_hash, /^\$2[aby]\$\d\d\$/);
      assert.ok(!JSON.stringify(res.body).includes(body.password));
      const signIn = await login(body.email, body.password);
      assert.equal(signIn.status, 200, role);
      assert.equal(signIn.body.user.role, role);
    }
  });

  test('email uniqueness is enforced case-insensitively, also under concurrent creation', async () => {
    const admin = await createUser({ role: 'admin' });
    const body = newUser();
    assert.equal((await call('post', '/users', admin, body)).status, 201);
    const dup = await call('post', '/users', admin, { ...body, email: body.email.toUpperCase() });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, 'EMAIL_EXISTS');
    const fresh = newUser();
    const results = await Promise.all(Array.from({ length: 6 }, () => call('post', '/users', admin, fresh)));
    const statuses = results.map((r) => r.status);
    assert.equal(statuses.filter((s) => s === 201).length, 1, statuses.join());
    assert.ok(statuses.every((s) => s === 201 || s === 409));
  });

  test('validation: role, email, phone, date, password policy, types', async () => {
    const admin = await createUser({ role: 'admin' });
    const bad = [
      { role: 'superuser' }, { role: 'ADMIN' }, { role: undefined }, { email: 'nope' }, { email: { $ne: 1 } }, { name: '' }, { name: 5 }, { name: 'n'.repeat(121) },
      { phone: 'abc' }, { phone: '123' }, { joining_date: '2026-13-40' }, { status: 'deleted' }, { must_change_password: 'yes' },
      { password: 'short1' }, { password: 'nodigitsatallhere' }, { password: 'x'.repeat(80) + '1' }, { password: undefined },
    ];
    for (const extra of bad) assert.equal((await call('post', '/users', admin, newUser(extra))).status, 400, JSON.stringify(extra));
    const shared = newUser();
    assert.equal((await call('post', '/users', admin, { ...shared, password: shared.email.split('@')[0] + '12345' })).status, 400, 'password must not contain the email');
  });

  test('mass assignment: unknown fields are ignored and can not set hashes, ids or audit columns', async () => {
    const admin = await createUser({ role: 'admin' });
    const res = await call('post', '/users', admin, newUser({ id: 1, password_hash: 'x', created_by: 99999, version: 50, last_login_at: '2020-01-01', is_admin: true }));
    assert.equal(res.status, 201);
    assert.notEqual(res.body.user.id, 1);
    assert.equal(res.body.user.created_by, admin.id);
    assert.equal(res.body.user.version, 1);
    assert.equal(res.body.user.last_login_at, null);
  });
});

describe('admin edits, role, status and password (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  const makeTarget = async (admin, extra = {}) => (await call('post', '/users', admin, newUser(extra))).body.user;

  test('editing keeps the id, bumps the version, is audited, rejects stale versions and duplicate emails', async () => {
    const admin = await createUser({ role: 'admin' });
    const target = await makeTarget(admin);
    const edited = await call('patch', `/users/${target.id}`, admin, { name: `${TEST_PREFIX} Renamed`, phone: '9876543210', designation: 'Engineer', version: target.version });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.user.id, target.id);
    assert.equal(edited.body.user.name, `${TEST_PREFIX} Renamed`);
    assert.equal(edited.body.user.version, target.version + 1);
    assert.equal((await call('patch', `/users/${target.id}`, admin, { name: 'again', version: target.version })).body.code, 'STALE_USER');
    const other = await makeTarget(admin);
    const dup = await call('patch', `/users/${target.id}`, admin, { email: other.email.toUpperCase() });
    assert.equal(dup.status, 409);
    const noop = await call('patch', `/users/${target.id}`, admin, { designation: 'Engineer' });
    assert.equal(noop.body.changed, false);
    assert.equal((await call('patch', `/users/${target.id}`, admin, {})).status, 400);
    const audit = await pool.query("SELECT detail FROM auth_audit_log WHERE event_type = 'user_updated' AND target_id = $1", [target.id]);
    assert.deepEqual(audit.rows[0].detail.fields.sort(), ['designation', 'name', 'phone']);
  });

  test('editing a profile can never change role, status or password', async () => {
    const admin = await createUser({ role: 'admin' });
    const target = await makeTarget(admin, { role: 'client' });
    await call('patch', `/users/${target.id}`, admin, { name: `${TEST_PREFIX} X`, role: 'admin', status: 'inactive', password: 'Hijack-Passw0rd-1', password_hash: 'x' });
    const { rows } = await pool.query('SELECT role, status FROM users WHERE id = $1', [target.id]);
    assert.deepEqual(rows[0], { role: 'client', status: 'active' });
    assert.equal((await login(target.email, 'Initial-Passw0rd-7')).status, 200);
  });

  test('role change: history and id kept, every old session ends, the new role applies at once', async () => {
    const admin = await createUser({ role: 'admin' });
    const target = await makeTarget(admin, { role: 'site_engineer' });
    const session = await login(target.email, 'Initial-Passw0rd-7');
    const token = session.body.token;
    // must_change_password blocks business routes, so clear it to exercise a real lead call
    await pool.query('UPDATE users SET must_change_password = FALSE WHERE id = $1', [target.id]);
    assert.equal((await request(app).get('/api/leads').set('Authorization', `Bearer ${token}`)).status, 200);
    const res = await call('patch', `/users/${target.id}/role`, admin, { role: 'client' });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.id, target.id);
    assert.equal(res.body.user.role, 'client');
    assert.equal((await request(app).get('/api/leads').set('Authorization', `Bearer ${token}`)).status, 401, 'previous session is gone');
    const fresh = await login(target.email, 'Initial-Passw0rd-7');
    assert.equal(fresh.body.user.role, 'client');
    await pool.query('UPDATE users SET must_change_password = FALSE WHERE id = $1', [target.id]);
    assert.equal((await request(app).get('/api/leads').set('Authorization', `Bearer ${fresh.body.token}`)).status, 403, 'client has no lead access');
    assert.equal((await call('patch', `/users/${target.id}/role`, admin, { role: 'nope' })).status, 400);
    const audit = await pool.query("SELECT detail FROM auth_audit_log WHERE event_type = 'role_changed' AND target_id = $1", [target.id]);
    assert.equal(audit.rows[0].detail.previous, 'site_engineer');
    assert.equal(audit.rows[0].detail.next, 'client');
  });

  test('deactivate: sign-in refused, live session rejected, history kept; reactivate: works again', async () => {
    const admin = await createUser({ role: 'admin' });
    const target = await makeTarget(admin);
    const token = (await login(target.email, 'Initial-Passw0rd-7')).body.token;
    const off = await call('patch', `/users/${target.id}/status`, admin, { status: 'inactive' });
    assert.equal(off.status, 200);
    assert.equal(off.body.user.status, 'inactive');
    assert.equal((await login(target.email, 'Initial-Passw0rd-7')).status, 403);
    assert.equal((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`)).status, 401);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM users WHERE id = $1', [target.id])).rows[0].n, 1, 'the record is kept');
    assert.equal((await call('patch', `/users/${target.id}/status`, admin, { status: 'active' })).status, 200);
    assert.equal((await login(target.email, 'Initial-Passw0rd-7')).status, 200);
    assert.equal((await call('patch', `/users/${target.id}/status`, admin, { status: 'banned' })).status, 400);
  });

  test('admin reset: one-time temporary password, old password and sessions die, change required at next sign-in', async () => {
    const admin = await createUser({ role: 'admin' });
    const target = await makeTarget(admin);
    const token = (await login(target.email, 'Initial-Passw0rd-7')).body.token;
    const res = await call('post', `/users/${target.id}/reset-password`, admin, {});
    assert.equal(res.status, 200);
    const temporary = res.body.temporary_password;
    assert.ok(temporary && temporary.length >= 12);
    assert.equal(res.body.user.must_change_password, true);
    assert.equal((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`)).status, 401);
    assert.equal((await login(target.email, 'Initial-Passw0rd-7')).status, 401);
    const signIn = await login(target.email, temporary);
    assert.equal(signIn.status, 200);
    assert.equal(signIn.body.user.must_change_password, true);
    const audit = await pool.query("SELECT detail FROM auth_audit_log WHERE event_type = 'password_reset' AND target_id = $1", [target.id]);
    assert.doesNotMatch(JSON.stringify(audit.rows), new RegExp(temporary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    // an administrator-chosen temporary password must satisfy the policy too
    assert.equal((await call('post', `/users/${target.id}/reset-password`, admin, { password: 'weak' })).status, 400);
    assert.equal((await call('post', `/users/${target.id}/reset-password`, admin, { password: 'Chosen-By-Admin-55' })).status, 200);
  });

  test('self-service limits: an admin can not deactivate, demote or reset themselves', async () => {
    const admin = await createUser({ role: 'admin' });
    await createUser({ role: 'admin' });
    for (const [method, path, body] of [['patch', `/users/${admin.id}/status`, { status: 'inactive' }], ['patch', `/users/${admin.id}/role`, { role: 'client' }], ['post', `/users/${admin.id}/reset-password`, {}]]) {
      const res = await call(method, path, admin, body);
      assert.equal(res.status, 409, path);
      assert.equal(res.body.code, 'SELF_CHANGE');
    }
  });

  test('administrator accounts are out of reach: no edit, status, role or password change of a peer', async () => {
    const admin = await createUser({ role: 'admin' });
    const peer = await createUser({ role: 'admin' });
    const root = await createUser({ role: 'super_admin' });
    for (const [method, suffix, body] of [['patch', '', { name: 'x' }], ['patch', '/status', { status: 'inactive' }], ['patch', '/role', { role: 'accountant' }], ['post', '/reset-password', {}]]) {
      const res = await call(method, `/users/${peer.id}${suffix}`, admin, body);
      assert.equal(res.status, 403, suffix);
      assert.equal(res.body.code, 'ADMIN_MANAGED');
      assert.equal((await call(method, `/users/${root.id}${suffix}`, admin, body)).status, 404, `super admin ${suffix}`);
    }
    assert.equal((await call('patch', `/users/${admin.id}`, admin, { name: 'My own name' })).status, 200, 'own profile stays editable');
    assert.equal((await call('get', `/users/${root.id}`, admin)).status, 404);
    assert.equal((await call('get', `/users?search=${encodeURIComponent(root.email)}`, admin)).body.pagination.total, 0);
    assert.equal((await login(peer.email, peer.password)).status, 200);
  });
});

describe('admin listing, search and statistics (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('lists with search, role/status filters, sorting and pagination; counts match the database', async () => {
    const admin = await createUser({ role: 'admin' });
    const tag = `${TEST_PREFIX}find`;
    for (let i = 0; i < 3; i += 1) await call('post', '/users', admin, newUser({ name: `${tag} Person ${i}`, role: i === 2 ? 'vendor' : 'accountant' }));
    const search = await call('get', `/users?search=${tag}&limit=2&page=1&sort=name&order=asc`, admin);
    assert.equal(search.status, 200);
    assert.equal(search.body.pagination.total, 3);
    assert.equal(search.body.users.length, 2);
    assert.equal(search.body.pagination.pages, 2);
    assert.equal(search.body.users[0].name, `${tag} Person 0`);
    assert.equal(search.body.users.every((u) => u.password_hash === undefined), true);
    assert.equal((await call('get', `/users?search=${tag}&role=vendor`, admin)).body.pagination.total, 1);
    assert.equal((await call('get', `/users?search=${tag}&status=inactive`, admin)).body.pagination.total, 0);
    assert.equal((await call('get', '/users?search=%25', admin)).body.pagination.total, 0, 'wildcards in search are literal');
    for (const q of ['role=boss', 'status=gone', 'sort=password_hash', 'order=sideways', 'page=0', 'limit=1000', 'search[]=x']) assert.equal((await call('get', `/users?${q}`, admin)).status, 400, q);

    const stats = (await call('get', '/users/statistics', admin)).body;
    const db = await pool.query('SELECT count(*)::int AS total, count(*) FILTER (WHERE status = \'active\')::int AS active FROM users WHERE role <> \'super_admin\'');
    assert.equal(stats.total, db.rows[0].total);
    assert.equal(stats.active, db.rows[0].active);
    assert.equal(stats.total, stats.active + stats.inactive);
    assert.deepEqual(Object.keys(stats.by_role).sort(), [...ROLES].sort());
    assert.equal(Object.values(stats.by_role).reduce((a, b) => a + b, 0), stats.total);
  });

  test('single user lookup and the role catalogue', async () => {
    const admin = await createUser({ role: 'admin' });
    const created = (await call('post', '/users', admin, newUser())).body.user;
    assert.equal((await call('get', `/users/${created.id}`, admin)).body.user.email, created.email);
    assert.equal((await call('get', '/users/2147483000', admin)).status, 404);
    assert.equal((await call('get', '/users/abc', admin)).status, 400);
    const roles = await call('get', '/roles', admin);
    assert.deepEqual(roles.body.roles.map((r) => r.key), [...ROLES]);
    assert.equal(roles.body.roles[2].label, 'Site Engineer');
  });
});
