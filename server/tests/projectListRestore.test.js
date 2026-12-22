import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { cleanup, createClient, SKIP_NO_DATABASE } from './helpers.js';
import { api, makeProject, makeStaff, projectName } from './projectHelpers.js';

after(async () => { await cleanup(); await closePool(); });

describe('project list sorting, deleted view and restore (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('sort and order are whitelisted and applied', async () => {
    const { admin } = await makeStaff();
    const client = await createClient('sort');
    const a = await makeProject(admin, { client_id: client.id, name: projectName('b-sort'), budget: 300, withPhases: false });
    const b = await makeProject(admin, { client_id: client.id, name: projectName('a-sort'), budget: 100, withPhases: false });
    const c = await makeProject(admin, { client_id: client.id, name: projectName('c-sort'), budget: 200, withPhases: false });
    const ids = async (qs) => (await api('get', `/projects?client_id=${client.id}&${qs}`, admin)).body.projects.map((p) => p.id);
    assert.deepEqual(await ids('sort=budget&order=asc'), [b.project.id, c.project.id, a.project.id]);
    assert.deepEqual(await ids('sort=budget&order=desc'), [a.project.id, c.project.id, b.project.id]);
    assert.deepEqual(await ids('sort=name&order=asc'), [b.project.id, a.project.id, c.project.id]);
    assert.equal((await api('get', '/projects?sort=password', admin)).status, 400);
    assert.equal((await api('get', '/projects?sort=name&order=sideways', admin)).status, 400);
  });

  test('delete -> deleted view -> restore; deleted projects stay out of stats and normal lists', async () => {
    const { admin, engineer } = await makeStaff();
    const { project } = await makeProject(admin, { budget: 5000 });
    const before = (await api('get', '/projects/statistics', admin)).body.statistics;
    assert.equal((await api('delete', `/projects/${project.id}`, admin)).status, 200);
    const after = (await api('get', '/projects/statistics', admin)).body.statistics;
    assert.equal(after.total, before.total - 1);
    assert.equal((await api('get', `/projects/${project.id}`, admin)).status, 404);
    const deleted = (await api('get', '/projects?deleted=true&limit=200', admin)).body.projects;
    assert.ok(deleted.some((p) => p.id === project.id));
    assert.equal((await api('get', '/projects?limit=200', admin)).body.projects.some((p) => p.id === project.id), false);
    assert.equal((await api('get', '/projects?deleted=true', engineer)).status, 403);
    assert.equal((await api('post', `/projects/${project.id}/restore`, engineer)).status, 403);

    const restored = await api('post', `/projects/${project.id}/restore`, admin);
    assert.equal(restored.status, 200);
    assert.equal(restored.body.project.id, project.id);
    assert.equal((await api('get', `/projects/${project.id}`, admin)).status, 200);
    assert.equal((await api('post', `/projects/${project.id}/restore`, admin)).status, 409, 'not deleted any more');
    assert.equal((await api('post', '/projects/999999999/restore', admin)).status, 404);
  });

  test('a project whose client is deleted cannot be restored until the client is', async () => {
    const { admin } = await makeStaff();
    const { project } = await makeProject(admin);
    await api('delete', `/projects/${project.id}`, admin);
    await pool.query('UPDATE clients SET deleted_at = now() WHERE id = $1', [project.client_id]);
    const blocked = await api('post', `/projects/${project.id}/restore`, admin);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, 'CLIENT_DELETED');
    await pool.query('UPDATE clients SET deleted_at = NULL WHERE id = $1', [project.client_id]);
    assert.equal((await api('post', `/projects/${project.id}/restore`, admin)).status, 200);
  });
});
