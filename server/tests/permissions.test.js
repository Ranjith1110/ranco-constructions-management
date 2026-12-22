import './setup.js';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { PERMISSIONS, permissionFor } from '../config/permissionCatalog.js';
import { initSchema } from '../models/initSchema.js';
import { cleanup, createUser, SKIP_NO_DATABASE } from './helpers.js';
import { api, makeStaff } from './projectHelpers.js';

describe('permission route mapping', () => {
  const cases = [
    ['POST', '/projects/5/finance/expenses', 'finance.record_expense'], ['POST', '/finance/5', 'finance.record_expense'], ['GET', '/projects/5/finance', 'finance.view'],
    ['GET', '/projects/5', 'projects.view'], ['PATCH', '/Projects/5/', 'projects.edit'], ['POST', '/leads/9/convert', 'leads.convert'], ['GET', '/leads/export', 'leads.export'],
    ['GET', '/clients/options', null], ['DELETE', '/clients/3', null], ['POST', '/procurement/4/quotations/2/approve', 'procurement.manage'],
    ['GET', '/inventory/export/stock/xlsx', 'inventory.export'], ['GET', '/dashboard', null], ['POST', '/attendance/check-in', 'attendance.check_in'],
  ];
  test('requests map to stable permission identifiers', () => {
    for (const [method, path, key] of cases) assert.equal(permissionFor(method, path), key, `${method} ${path}`);
  });
  test('identifiers are unique', () => assert.equal(new Set(PERMISSIONS.map((p) => p.key)).size, PERMISSIONS.length));
});

describe('role and user restrictions (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  let staff;
  let root;
  let company_id;
  before(async () => { await initSchema(); staff = await makeStaff(); root = await createUser({ role: 'super_admin' }); company_id = (await pool.query('SELECT id FROM companies WHERE data_access')).rows[0].id; });
  after(async () => {
    await pool.query("DELETE FROM permission_restrictions WHERE role IS NOT NULL");
    await pool.query('DELETE FROM company_permission_configs');
    await cleanup();
    await closePool();
  });
  const restrict = (body) => api('put', '/permissions/restrictions', root, { company_id, ...body });
  const mine = async (user) => (await api('get', '/permissions/me', user)).body;

  test('only the Super Admin manages access, including access of administrators', async () => {
    for (const u of [staff.admin, staff.pm, staff.accountant, staff.engineer, staff.buyer]) {
      assert.equal((await api('get', '/permissions/catalogue', u)).status, 403);
      assert.equal((await api('put', '/permissions/restrictions', u, { role: 'accountant', refused: [] })).status, 403);
    }
    assert.equal((await api('get', '/permissions/catalogue', staff.client)).status, 403);
    assert.equal((await restrict({ user_id: staff.admin.id, refused: ['leads.view'] })).status, 200);
    assert.equal((await api('get', '/leads', staff.admin)).status, 403);
    assert.equal((await restrict({ user_id: staff.admin.id, refused: [] })).status, 200);
    assert.equal((await api('get', '/leads', staff.admin)).status, 200);
    assert.equal((await restrict({ user_id: root.id, refused: ['leads.view'] })).status, 409, 'the Super Admin can not be restricted');
    assert.equal((await restrict({ role: 'super_admin', refused: [] })).status, 400);
    assert.equal((await restrict({ role: 'accountant', refused: ['payroll.everything'] })).status, 400);
  });

  test('a refused role loses the button flag and the API, at once and on the same session', async () => {
    const url = '/finance/expense-categories';
    assert.ok((await mine(staff.accountant)).allowed.includes('finance.manage_categories'));
    assert.equal((await api('post', url, staff.accountant, {})).status, 400);
    assert.equal((await restrict({ role: 'accountant', refused: ['finance.manage_categories', 'finance.record_expense'] })).status, 200);
    const denied = await api('post', url, staff.accountant, {});
    assert.equal(denied.status, 403);
    assert.equal(denied.body.code, 'PERMISSION_REFUSED');
    assert.ok((await mine(staff.accountant)).refused.includes('finance.record_expense'));
    assert.equal((await api('post', url, staff.admin, {})).status, 400, 'administrators are unaffected');
    assert.equal((await restrict({ role: 'accountant', refused: [] })).status, 200);
    assert.equal((await api('post', url, staff.accountant, {})).status, 400);
  });

  test('one person can be restricted without affecting others, and refusing view closes the module', async () => {
    const other = await createUser({ role: 'project_manager' });
    assert.equal((await restrict({ user_id: staff.pm.id, refused: ['leads.view'] })).status, 200);
    assert.equal((await api('get', '/leads', staff.pm)).status, 403);
    assert.equal((await api('post', '/leads', staff.pm, {})).status, 403);
    assert.equal((await api('get', '/leads/export', staff.pm)).status, 403);
    assert.equal((await api('get', '/leads', other)).status, 200);
    const events = (await pool.query("SELECT detail FROM auth_audit_log WHERE event_type = 'user_access_changed' AND target_id = $1", [staff.pm.id])).rows;
    assert.equal(events.length, 1);
    assert.equal((await restrict({ user_id: staff.pm.id, refused: [] })).status, 200);
  });

  test('a restriction never widens access, and the role matrix reports it', async () => {
    assert.equal((await restrict({ role: 'site_engineer', refused: ['finance.view'] })).status, 200);
    assert.equal((await api('get', '/finance/overview', staff.engineer)).status, 403);
    assert.equal((await restrict({ role: 'site_engineer', refused: [] })).status, 200);
    assert.equal((await api('get', '/finance/overview', staff.engineer)).status, 403, 'removing a restriction returns to the role default');
    await restrict({ role: 'project_manager', refused: ['estimates.view'] });
    const matrix = (await api('get', `/workflow/matrix?module=estimates&company_id=${company_id}`, root)).body;
    assert.ok(matrix.groups[0].rows.every((r) => r.cells.project_manager.access === 'refused'));
    await restrict({ role: 'project_manager', refused: [] });
  });
});
