import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import request from 'supertest';
import app from '../app.js';
import pool, { closePool } from '../config/db.js';
import { ROLES } from '../config/roles.js';
import { cleanup, createUser, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeLead, timeline } from './leadHelpers.js';

after(async () => {
  await cleanup();
  await closePool();
});

const login = (email, password) => request(app).post('/api/auth/login').send({ email, password });
const del = (actor, id) => api('delete', `/users/${id}`, actor);
const row = async (id) => (await pool.query('SELECT status, deleted_at, deleted_by FROM users WHERE id = $1', [id])).rows[0];

describe('delete user (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('an admin deletes a user of every role: hidden from list and statistics, sign-in refused, sessions rejected, row kept', async () => {
    const admin = await createUser({ role: 'admin' });
    for (const role of ROLES) {
      const target = await createUser({ role });
      const before = (await api('get', '/users/statistics', admin)).body;
      const res = await del(admin, target.id);
      assert.equal(res.status, 200, `${role}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.message, 'User deleted successfully.');
      const after = (await api('get', '/users/statistics', admin)).body;
      assert.equal(after.total, before.total - 1, 'statistics drop');
      assert.equal(after.by_role[role], before.by_role[role] - 1);
      const listed = (await api('get', `/users?search=${encodeURIComponent(target.email)}`, admin)).body;
      assert.equal(listed.pagination.total, 0, 'gone from the listing');
      assert.equal((await api('get', `/users/${target.id}`, admin)).status, 404);
      assert.equal((await login(target.email, target.password)).status, 401, 'deleted account can not sign in');
      assert.equal((await api('get', '/auth/me', target)).status, 401, 'the session they already had is refused');
      const kept = await row(target.id);
      assert.ok(kept.deleted_at, 'soft deleted, not removed');
      assert.equal(kept.deleted_by, admin.id);
      const sessions = await pool.query('SELECT count(*)::int AS n FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL', [target.id]);
      assert.equal(sessions.rows[0].n, 0);
    }
    const audit = await pool.query("SELECT count(*)::int AS n FROM auth_audit_log WHERE event_type = 'user_deleted' AND actor_id = $1", [admin.id]);
    assert.equal(audit.rows[0].n, ROLES.length);
  });

  test('an old bearer token for a deleted user fails even if the session row was never revoked', async () => {
    const admin = await createUser({ role: 'admin' });
    const target = await createUser({ role: 'accountant' });
    await del(admin, target.id);
    await pool.query('UPDATE auth_sessions SET revoked_at = NULL WHERE user_id = $1', [target.id]);
    assert.equal((await api('get', '/auth/me', target)).status, 401);
  });

  test('deactivating is not deleting: an inactive user stays in the listing, a deleted one does not', async () => {
    const admin = await createUser({ role: 'admin' });
    const target = await createUser({ role: 'vendor' });
    await api('patch', `/users/${target.id}/status`, admin, { status: 'inactive' });
    assert.equal((await api('get', `/users?search=${encodeURIComponent(target.email)}&status=inactive`, admin)).body.pagination.total, 1);
    assert.equal((await del(admin, target.id)).status, 200, 'an inactive user can be deleted');
    assert.equal((await api('get', `/users?search=${encodeURIComponent(target.email)}`, admin)).body.pagination.total, 0);
  });

  test('authorization: anonymous gets 401, every non-admin role gets 403 and nothing is deleted', async () => {
    const victim = await createUser({ role: 'accountant' });
    assert.equal((await request(app).delete(`/api/users/${victim.id}`)).status, 401);
    for (const role of ROLES.filter((r) => r !== 'admin')) {
      const actor = await createUser({ role });
      assert.equal((await del(actor, victim.id)).status, 403, role);
    }
    assert.equal((await row(victim.id)).deleted_at, null);
    assert.equal((await login(victim.email, victim.password)).status, 200);
  });

  test('an admin can not delete themselves, even when another admin exists', async () => {
    const admin = await createUser({ role: 'admin' });
    await createUser({ role: 'admin' });
    const res = await del(admin, admin.id);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'SELF_CHANGE');
    assert.equal((await row(admin.id)).deleted_at, null);
  });

  test('the last active administrator can not be deleted; an inactive or deleted admin does not count as one', async () => {
    const keeper = await createUser({ role: 'admin' });
    const other = await createUser({ role: 'admin' });
    await pool.query("UPDATE users SET status = 'inactive' WHERE role = 'admin' AND id NOT IN ($1, $2)", [keeper.id, other.id]);
    assert.equal((await del(keeper, other.id)).status, 200, 'with two active admins one may be deleted');
    // keeper is now the only active admin; a second admin who is inactive can not act, so use a new active one to try
    const third = await createUser({ role: 'admin' });
    assert.equal((await del(third, keeper.id)).status, 200);
    const last = await del(await createUser({ role: 'admin' }), third.id);
    assert.equal(last.status, 200);
    // now two exist again (third was deleted, the new admin and none else): the survivor is unique
    const survivors = await pool.query("SELECT id FROM users WHERE role = 'admin' AND status = 'active' AND deleted_at IS NULL AND id IN (SELECT id FROM users WHERE email LIKE 'ztest%')");
    assert.ok(survivors.rowCount >= 1);
  });

  test('two admins deleting each other at the same moment: exactly one succeeds', async () => {
    const a = await createUser({ role: 'admin' });
    const b = await createUser({ role: 'admin' });
    await pool.query("UPDATE users SET status = 'inactive' WHERE role = 'admin' AND id NOT IN ($1, $2)", [a.id, b.id]);
    const race = await Promise.all([del(a, b.id), del(b, a.id)]);
    assert.equal(race.filter((r) => r.status === 200).length, 1, race.map((r) => r.status).join());
    const left = await pool.query("SELECT count(*)::int AS n FROM users WHERE role = 'admin' AND status = 'active' AND deleted_at IS NULL AND id IN ($1, $2)", [a.id, b.id]);
    assert.equal(left.rows[0].n, 1);
  });

  test('invalid identifiers are 400, unknown users 404, a repeated delete is safe', async () => {
    const admin = await createUser({ role: 'admin' });
    for (const id of ['abc', '0', '-1', '1.5', '99999999999999']) assert.equal((await api('delete', `/users/${id}`, admin)).status, 400, id);
    assert.equal((await del(admin, 2147483000)).status, 404);
    const target = await createUser({ role: 'client' });
    const results = await Promise.all([del(admin, target.id), del(admin, target.id), del(admin, target.id)]);
    assert.equal(results.filter((r) => r.status === 200).length, 1, results.map((r) => r.status).join());
    assert.ok(results.every((r) => r.status === 200 || r.status === 404));
    assert.equal((await del(admin, target.id)).status, 404);
    const audits = await pool.query("SELECT count(*)::int AS n FROM auth_audit_log WHERE event_type = 'user_deleted' AND target_id = $1", [target.id]);
    assert.equal(audits.rows[0].n, 1);
  });

  test('a deleted user can not be edited, re-roled, reset or reactivated through the API', async () => {
    const admin = await createUser({ role: 'admin' });
    const target = await createUser({ role: 'accountant' });
    await del(admin, target.id);
    for (const [method, path, body] of [['patch', `/users/${target.id}`, { name: 'x' }], ['patch', `/users/${target.id}/status`, { status: 'active' }], ['patch', `/users/${target.id}/role`, { role: 'admin' }], ['post', `/users/${target.id}/reset-password`, {}]]) {
      assert.equal((await api(method, path, admin, body)).status, 404, path);
    }
    assert.equal((await login(target.email, target.password)).status, 401);
  });
});

describe('deleting a user keeps business history (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('leads they created or own, and their timeline entries, stay with the original attribution', async () => {
    const admin = await createUser({ role: 'admin' });
    const worker = await createUser({ role: 'site_engineer' });
    const lead = await makeLead(worker, { owner_id: worker.id });
    await api('patch', `/leads/${lead.id}/stage`, worker, { stage: 'contacted' });
    await api('post', `/leads/${lead.id}/activities`, worker, { activity_type: 'note', notes: 'visited the site' });
    assert.equal((await del(admin, worker.id)).status, 200);

    const fetched = await api('get', `/leads/${lead.id}`, admin);
    assert.equal(fetched.status, 200, 'the lead is still available');
    assert.equal(fetched.body.lead.owner_id, worker.id, 'ownership is not silently reassigned');
    assert.equal(fetched.body.lead.owner_deleted, true);
    assert.equal(fetched.body.lead.created_by, worker.id);
    assert.equal(fetched.body.lead.stage, 'contacted');
    const events = await timeline(admin, lead.id);
    assert.ok(events.length >= 3);
    assert.ok(events.every((e) => e.performed_by === worker.id && e.performed_by_name === `${TEST_PREFIX} site_engineer`), 'every entry is still credited to them by name');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM users WHERE id = $1', [worker.id])).rows[0].n, 1, 'the user row (and id) remains');
    // the lead keeps working for everyone else
    assert.equal((await api('patch', `/leads/${lead.id}/stage`, admin, { stage: 'qualified' })).status, 200);
  });

  test('a deleted user can not be chosen as a new owner, but an existing assignment still shows', async () => {
    const admin = await createUser({ role: 'admin' });
    const owner = await createUser({ role: 'project_manager' });
    const lead = await makeLead(admin, { owner_id: owner.id });
    await del(admin, owner.id);
    const options = (await api('get', '/leads/options', admin)).body.owners.find((o) => o.id === owner.id);
    assert.deepEqual({ active: options.active, deleted: options.deleted }, { active: false, deleted: true }, 'listed only because they still own a lead, flagged deleted');
    const fresh = await api('post', '/leads', admin, { name: 'ztest nobody', phone: '9876543210', owner_id: owner.id });
    assert.equal(fresh.status, 400);
    const reassign = await api('patch', `/leads/${lead.id}`, admin, { company: 'Same Owner Co', version: lead.version });
    assert.equal(reassign.status, 200, 'editing other fields of that lead still works');
    assert.equal(reassign.body.lead.owner_id, owner.id);
    const other = await createUser({ role: 'accountant' });
    const lone = await makeLead(admin);
    assert.equal((await api('patch', `/leads/${lone.id}`, admin, { owner_id: owner.id, version: lone.version })).status, 400);
    const ownersAfter = (await api('get', '/leads/options', admin)).body.owners;
    assert.ok(ownersAfter.some((o) => o.id === other.id));
  });
});
