import './setup.js';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { initSchema } from '../models/initSchema.js';
import { cleanup, createUser, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api } from './projectHelpers.js';

// Role permissions are configured per company. Two extra companies are used beside the one that owns the business data.
describe('company-specific role permissions (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  let root;
  let primary;
  let b;
  let c;
  let accountantA;
  let adminB;
  let accountantB;
  let defaults; // whatever the default rows were before these tests

  const reset = async () => {
    await pool.query('DELETE FROM company_permission_configs');
    await pool.query('DELETE FROM permission_restrictions WHERE role IS NOT NULL');
  };
  const join = async (user, company) => { await pool.query('UPDATE users SET company_id = $1 WHERE id = $2', [company, user.id]); return user; };
  const read = async (company) => (await api('get', `/permissions/matrix?company_id=${company}`, root)).body;
  const save = (company_id, changes) => api('put', '/permissions/matrix', root, { company_id, changes });
  const refusedOf = async (user) => (await api('get', '/permissions/me', user)).body.refused;

  before(async () => {
    await initSchema();
    await reset();
    // An approved default that exists before any company is configured.
    await pool.query("INSERT INTO permission_restrictions (role, permission_key) VALUES ('accountant', 'leads.export')");
    primary = (await pool.query('SELECT id FROM companies WHERE data_access')).rows[0].id;
    root = await createUser({ role: 'super_admin' });
    const make = async (name) => (await api('post', '/super-admin/companies', root, { name: `${TEST_PREFIX} ${name}` })).body.company.id;
    b = await make('Company B');
    c = await make('Company C');
    accountantA = await createUser({ role: 'accountant' });
    adminB = await join(await createUser({ role: 'admin' }), b);
    accountantB = await join(await createUser({ role: 'accountant' }), b);
    defaults = ['leads.export'];
  });
  after(async () => {
    await reset();
    await cleanup();
    await pool.query('DELETE FROM companies WHERE NOT data_access AND name LIKE $1', [`${TEST_PREFIX}%`]);
    await closePool();
  });

  test('a company must be named and must exist', async () => {
    assert.equal((await api('get', '/permissions/matrix', root)).status, 400);
    assert.equal((await api('get', '/permissions/matrix?company_id=999999', root)).status, 404);
    assert.equal((await api('put', '/permissions/matrix', root, { changes: { accountant: { refused: [], previous: defaults } } })).status, 400);
    assert.equal((await api('put', '/permissions/restrictions', root, { role: 'accountant', refused: [] })).status, 400);
    assert.equal((await api('get', '/permissions/catalogue', root)).status, 400);
  });

  test('unconfigured companies inherit the default, existing users keep it', async () => {
    for (const company of [primary, b, c]) {
      const m = await read(company);
      assert.equal(m.customized, false);
      assert.deepEqual(m.refused.accountant, defaults);
    }
    assert.deepEqual(await refusedOf(accountantA), defaults);
    assert.deepEqual(await refusedOf(accountantB), defaults);
  });

  test('saving one company changes only that company, at once, on existing sessions', async () => {
    assert.equal((await api('get', '/finance/overview', accountantA)).status, 200);
    assert.equal((await save(b, { accountant: { refused: ['leads.export', 'finance.view'], previous: defaults } })).status, 200);
    assert.deepEqual((await read(b)).refused.accountant, ['finance.view', 'leads.export']);
    assert.equal((await read(b)).customized, true);
    for (const company of [primary, c]) assert.deepEqual((await read(company)).refused.accountant, defaults);
    assert.equal((await api('get', '/finance/overview', accountantA)).status, 200, 'company A is untouched');
    assert.ok((await refusedOf(accountantB)).includes('finance.view'));

    assert.equal((await save(primary, { accountant: { refused: ['finance.view'], previous: defaults } })).status, 200);
    assert.equal((await api('get', '/finance/overview', accountantA)).status, 403);
    assert.deepEqual((await read(b)).refused.accountant, ['finance.view', 'leads.export'], 'A did not overwrite B');
    assert.deepEqual((await read(c)).refused.accountant, defaults);
    assert.equal((await save(primary, { accountant: { refused: defaults, previous: ['finance.view'] } })).status, 200);
    assert.equal((await api('get', '/finance/overview', accountantA)).status, 200);
  });

  test('a configured company keeps an empty set; the default rows are never rewritten', async () => {
    assert.equal((await save(c, { accountant: { refused: [], previous: defaults } })).status, 200);
    assert.deepEqual((await read(c)).refused.accountant, []);
    const rows = await pool.query('SELECT permission_key FROM permission_restrictions WHERE company_id IS NULL AND role IS NOT NULL');
    assert.deepEqual(rows.rows.map((r) => r.permission_key), defaults);
    await initSchema();
    assert.deepEqual((await read(c)).refused.accountant, [], 'survives a restart');
  });

  test('person-level access is limited to the selected company', async () => {
    const listed = (await api('get', `/permissions/catalogue?company_id=${b}`, root)).body.users.map((u) => u.id);
    assert.ok(listed.includes(adminB.id) && listed.includes(accountantB.id) && !listed.includes(accountantA.id));
    assert.equal((await api('put', '/permissions/restrictions', root, { company_id: b, user_id: accountantA.id, refused: ['leads.view'] })).status, 404);
    assert.equal((await api('get', `/permissions/restrictions?company_id=${primary}&user_id=${accountantB.id}`, root)).status, 404);
  });

  test('the access explorer follows the selected company', async () => {
    const cell = async (company) => (await api('get', `/workflow/matrix?module=finance&role=accountant&company_id=${company}`, root)).body.counts.refused;
    assert.ok((await cell(b)) > (await cell(c)));
  });

  test('admins and business roles can neither read nor change permissions, and get no business data through them', async () => {
    for (const user of [adminB, accountantB, accountantA]) {
      assert.equal((await api('get', `/permissions/matrix?company_id=${b}`, user)).status, 403);
      assert.equal((await api('put', '/permissions/matrix', user, { company_id: b, changes: {} })).status, 403);
    }
    assert.equal((await api('get', '/finance/overview', accountantB)).status, 403);
    assert.equal((await save(b, { super_admin: { refused: [], previous: [] } })).status, 400);
  });

  test('changes are audited with the company', async () => {
    const { rows } = await pool.query("SELECT detail FROM auth_audit_log WHERE event_type = 'role_access_changed' AND actor_id = $1 ORDER BY id LIMIT 1", [root.id]);
    assert.equal(rows[0].detail.company_id, b);
  });
});
