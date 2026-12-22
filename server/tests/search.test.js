import './setup.js';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { SEARCH_ENTITIES } from '../config/searchRegistry.js';
import { initSchema } from '../models/initSchema.js';
import { cleanup, createUser, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';

describe('universal search (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  let staff;
  let mine;
  let other;
  const word = `${TEST_PREFIX}needle`;
  before(async () => {
    await initSchema();
    staff = await makeStaff();
    mine = (await makeProject(staff.admin, { name: `${TEST_PREFIX} ${word} assigned`, site_engineer_id: staff.engineer.id })).project;
    other = (await makeProject(staff.admin, { name: `${TEST_PREFIX} ${word} other` })).project;
  });
  after(async () => {
    await pool.query('DELETE FROM permission_restrictions WHERE role IS NOT NULL');
    await pool.query('DELETE FROM company_permission_configs');
    await cleanup();
    await closePool();
  });
  const find = async (user, q, extra = '') => (await api('get', `/search?q=${encodeURIComponent(q)}${extra}`, user)).body;
  const ids = (body, type) => (body.groups?.find((g) => g.type === type)?.results ?? []).map((r) => r.id);

  test('every registered record type has a query the database accepts', async () => {
    for (const user of [staff.admin, staff.engineer, staff.pm, staff.accountant, staff.buyer]) {
      const res = await api('get', '/search?q=zz', user);
      assert.equal(res.status, 200, `${user.role} ${JSON.stringify(res.body)}`);
    }
    assert.equal((await find(staff.admin, 'zz')).categories.length, SEARCH_ENTITIES.length);
  });

  test('record scope: an engineer only finds assigned projects', async () => {
    assert.deepEqual(ids(await find(staff.admin, word), 'project').sort(), [mine.id, other.id].sort());
    assert.deepEqual(ids(await find(staff.engineer, word), 'project'), [mine.id]);
  });

  test('clients and vendors are refused; wildcards and long input are handled', async () => {
    assert.equal((await api('get', '/search?q=ab', staff.client)).status, 403);
    assert.equal((await api('get', '/search?q=ab', staff.vendor)).status, 403);
    assert.deepEqual((await find(staff.admin, '%%')).groups.filter((g) => g.type === 'project'), []);
    assert.equal((await api('get', `/search?q=${'a'.repeat(81)}`, staff.admin)).status, 400);
    assert.deepEqual((await find(staff.admin, 'a')).groups, []);
    assert.equal((await api('get', "/search?q=';drop table users;--", staff.admin)).status, 200);
  });

  test('role restrictions remove the category from results, categories and history', async () => {
    assert.equal((await api('post', '/search/history', staff.accountant, { kind: 'record', type: 'project', id: mine.id })).status, 204);
    await api('put', '/permissions/restrictions', await createUser({ role: 'super_admin' }), { company_id: (await pool.query('SELECT id FROM companies WHERE data_access')).rows[0].id, role: 'accountant', refused: ['projects.view'] });
    const body = await find(staff.accountant, word);
    assert.ok(!body.categories.some((c) => c.type === 'project'));
    assert.deepEqual(ids(body, 'project'), []);
    assert.equal((await api('get', '/search/history', staff.accountant)).body.items.length, 0);
    await api('put', '/permissions/restrictions', await createUser({ role: 'super_admin' }), { company_id: (await pool.query('SELECT id FROM companies WHERE data_access')).rows[0].id, role: 'accountant', refused: [] });
    assert.equal((await api('get', '/search/history', staff.accountant)).body.items[0].record.id, mine.id);
  });

  test('history: private, de-duplicated, newest first, capped, deletable; unseen records are not saved', async () => {
    const u = await createUser({ role: 'project_manager' });
    for (let i = 0; i < 23; i += 1) await api('post', '/search/history', u, { kind: 'query', query: `term ${i}` });
    await api('post', '/search/history', u, { kind: 'query', query: 'TERM 5' });
    const { items } = (await api('get', '/search/history', u)).body;
    assert.equal(items.length, 20);
    assert.equal(items[0].query, 'TERM 5');
    assert.equal(items.filter((i) => i.query.toLowerCase() === 'term 5').length, 1);
    assert.equal((await api('delete', `/search/history/${items[0].id}`, staff.admin)).status, 404);
    assert.equal((await api('delete', `/search/history/${items[0].id}`, u)).status, 204);
    assert.equal((await api('delete', '/search/history', u)).status, 204);
    assert.equal((await api('get', '/search/history', u)).body.items.length, 0);
    assert.equal((await api('post', '/search/history', staff.engineer, { kind: 'record', type: 'project', id: other.id })).status, 404);
    assert.equal((await api('post', '/search/history', staff.engineer, { kind: 'record', type: 'user', id: staff.admin.id })).status, 404);
  });
});
