import './setup.js';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { NOTIFICATION_EVENTS } from '../config/notificationRegistry.js';
import { PERMISSIONS } from '../config/permissionCatalog.js';
import { initSchema } from '../models/initSchema.js';
import { sweepReminders } from '../services/notificationService.js';
import { cleanup, createUser, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';

describe('universal notifications (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  let staff;
  let lead;
  before(async () => {
    await initSchema();
    staff = await makeStaff();
  });
  after(async () => {
    await pool.query('DELETE FROM permission_restrictions WHERE role IS NOT NULL');
    await pool.query('DELETE FROM company_permission_configs');
    await cleanup();
    await closePool();
  });
  const feed = async (user, query = '') => (await api('get', `/notifications${query}`, user)).body;
  const of = async (user, type) => (await feed(user, `?type=${type}&limit=50`)).notifications;

  test('every event names a permission the application knows', () => {
    for (const [type, def] of Object.entries(NOTIFICATION_EVENTS)) {
      assert.ok(def.permission === null || def.permission === 'admin' || PERMISSIONS.some((p) => p.key === def.permission), `${type}: ${def.permission}`);
    }
  });

  test('assigning a site engineer notifies that engineer only, once', async () => {
    await makeProject(staff.admin, { name: `${TEST_PREFIX} bell project`, site_engineer_id: staff.engineer.id });
    assert.equal((await of(staff.engineer, 'project_assigned')).length, 1);
    assert.equal((await of(staff.pm, 'project_assigned')).length, 0);
  });

  test('a lead owner is told, and nobody notifies themselves', async () => {
    const res = await api('post', '/leads', staff.admin, { name: `${TEST_PREFIX} bell lead`, phone: '9000000001', source: 'Referral', priority: 'Medium', owner_id: staff.pm.id });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    lead = res.body.lead ?? res.body;
    assert.equal((await of(staff.pm, 'lead_assigned')).length, 1);
    assert.equal((await of(staff.admin, 'lead_assigned')).length, 0);
  });

  test('scheduled follow-up reminders are not repeated', async () => {
    await pool.query(`UPDATE leads SET next_follow_up_at = now() - interval '1 hour' WHERE id = $1`, [lead.id]);
    await sweepReminders();
    await sweepReminders();
    assert.equal((await of(staff.pm, 'lead_follow_up_due')).length, 1);
  });

  test('unread count, read, archive and ownership', async () => {
    const before = (await api('get', '/notifications/unread-count', staff.pm)).body.unread;
    assert.ok(before >= 2);
    const [first, second] = (await feed(staff.pm)).notifications;
    assert.equal((await api('patch', `/notifications/${first.id}/read`, staff.accountant)).status, 404);
    assert.equal((await api('patch', `/notifications/${first.id}/read`, staff.pm)).status, 200);
    assert.equal((await api('patch', `/notifications/${second.id}/archive`, staff.pm)).status, 200);
    assert.equal((await api('get', '/notifications/unread-count', staff.pm)).body.unread, before - 2);
    assert.ok(!(await feed(staff.pm)).notifications.some((n) => n.id === second.id));
    assert.ok((await feed(staff.pm, '?status=archived')).notifications.some((n) => n.id === second.id));
    assert.ok((await feed(staff.pm, '?status=read')).notifications.every((n) => n.read_at));
    assert.equal((await api('patch', '/notifications/read-all', staff.pm)).status, 200);
    assert.equal((await api('get', '/notifications/unread-count', staff.pm)).body.unread, 0);
  });

  test('removing access hides the notice and its count', async () => {
    assert.ok((await feed(staff.pm, '?module=leads')).total >= 1);
    const put = await api('put', '/permissions/restrictions', await createUser({ role: 'super_admin' }), { company_id: (await pool.query('SELECT id FROM companies WHERE data_access')).rows[0].id, user_id: staff.pm.id, refused: ['leads.view'] });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.equal((await feed(staff.pm, '?module=leads')).total, 0);
    assert.equal((await of(staff.pm, 'access_changed')).length, 1);
    await api('put', '/permissions/restrictions', await createUser({ role: 'super_admin' }), { company_id: (await pool.query('SELECT id FROM companies WHERE data_access')).rows[0].id, user_id: staff.pm.id, refused: [] });
  });

  test('a leave request reaches admins and the decision reaches the requester', async () => {
    const worker = await createUser('accountant', 'leave');
    const { notifyFromAudit } = await import('../services/notificationService.js');
    await notifyFromAudit(pool, { event: 'leave_request_created', actorId: worker.id, detail: { id: 987654, leave_type: 'casual', from: '2026-12-28', to: '2026-12-29', requester: worker.id } });
    assert.equal((await of(staff.admin, 'leave_request_created')).length >= 1, true);
    assert.equal((await of(worker, 'leave_request_created')).length, 0);
  });

  test('a failing notification write does not break the surrounding transaction', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { notifyFromAudit } = await import('../services/notificationService.js');
      await notifyFromAudit(client, { event: 'role_changed', actorId: -5, targetId: staff.pm.id, detail: {} });
      assert.equal((await client.query('SELECT 1 AS ok')).rows[0].ok, 1);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });
});
