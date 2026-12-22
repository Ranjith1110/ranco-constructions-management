import './setup.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import request from 'supertest';
import app from '../app.js';
import pool, { closePool } from '../config/db.js';
import { bearer, cleanup, PDF, PNG, SKIP_NO_DATABASE } from './helpers.js';
import { api, makeProject, makeStaff, post } from './projectHelpers.js';

after(async () => {
  await cleanup();
  await closePool();
});

const overall = async (admin, id) => (await api('get', `/projects/${id}`, admin)).body.project.overall_progress;
const phaseOf = async (admin, projectId, phaseId) => (await api('get', `/projects/${projectId}/phases`, admin)).body.phases.find((p) => p.id === phaseId);
const photo = (name = 'site.png', buffer = PNG) => ({ field: 'photos', buffer, name });

describe('progress tracking (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('a submitted percentage REPLACES phase progress and the overall figure follows (25% then 37.5%)', async () => {
    const { admin, engineer } = await makeStaff();
    const { project, phases } = await makeProject(admin, { site_engineer_id: engineer.id });
    const url = `/projects/${project.id}/tracking`;
    const first = await api('post', url, engineer, { phase_id: phases[0].id, description: 'Foundation poured', reported_progress: 100, tracking_status: 'on_track' });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.project.overall_progress, 25);
    assert.equal(first.body.phases[0].status, 'completed');
    const second = await api('post', url, engineer, { phase_id: phases[1].id, description: 'Drawings half done', reported_progress: 50 });
    assert.equal(second.body.project.overall_progress, 37.5);
    await api('post', url, engineer, { phase_id: phases[1].id, description: 'Revised drawings', reported_progress: 30 });
    assert.equal((await phaseOf(admin, project.id, phases[1].id)).progress, 30, 'replaced, not accumulated');
    assert.equal(await overall(admin, project.id), 32.5);
  });

  test('edit reconciles: latest update wins; editing an older update does not override a newer one', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin);
    const url = `/projects/${project.id}/tracking`;
    const older = (await api('post', url, admin, { phase_id: phases[0].id, description: 'a', reported_progress: 20 })).body.update;
    const newer = (await api('post', url, admin, { phase_id: phases[0].id, description: 'b', reported_progress: 60 })).body.update;
    await api('patch', `${url}/${older.id}`, admin, { reported_progress: 90 });
    assert.equal((await phaseOf(admin, project.id, phases[0].id)).progress, 60);
    await api('patch', `${url}/${newer.id}`, admin, { reported_progress: 70, description: 'b2', tracking_status: 'delayed' });
    const phase = await phaseOf(admin, project.id, phases[0].id);
    assert.deepEqual([phase.progress, phase.health], [70, 'delayed']);
    assert.equal(await overall(admin, project.id), 17.5);
  });

  test('delete reconciles to the previous update, and to the initial value when none is left', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin);
    await api('patch', `/projects/${project.id}/phases/${phases[0].id}`, admin, { progress: 10 });
    const url = `/projects/${project.id}/tracking`;
    const one = (await api('post', url, admin, { phase_id: phases[0].id, description: 'a', reported_progress: 40 })).body.update;
    const two = (await api('post', url, admin, { phase_id: phases[0].id, description: 'b', reported_progress: 80, tracking_status: 'blocked' })).body.update;
    assert.equal((await api('delete', `${url}/${two.id}`, admin)).body.project.overall_progress, 10);
    assert.equal((await phaseOf(admin, project.id, phases[0].id)).health, 'on_track');
    await api('delete', `${url}/${one.id}`, admin);
    const phase = await phaseOf(admin, project.id, phases[0].id);
    assert.deepEqual([phase.progress, phase.health], [10, 'on_track'], 'the manual 10% event is what remains');
    assert.equal((await api('delete', `${url}/${two.id}`, admin)).status, 404);
  });

  test('moving an update to another phase reconciles both phases', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin);
    const url = `/projects/${project.id}/tracking`;
    const update = (await api('post', url, admin, { phase_id: phases[0].id, description: 'misfiled', reported_progress: 80 })).body.update;
    const moved = await api('patch', `${url}/${update.id}`, admin, { phase_id: phases[1].id });
    assert.equal(moved.status, 200);
    assert.equal((await phaseOf(admin, project.id, phases[0].id)).progress, 0);
    assert.equal((await phaseOf(admin, project.id, phases[1].id)).progress, 80);
  });

  test('delayed or blocked health shows as an issue until a later on_track update or completion', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin);
    const url = `/projects/${project.id}/tracking`;
    await api('post', url, admin, { phase_id: phases[0].id, description: 'rain', reported_progress: 10, tracking_status: 'delayed' });
    assert.equal((await api('get', `/projects/${project.id}`, admin)).body.project.has_issues, true);
    await api('post', url, admin, { phase_id: phases[0].id, description: 'resumed', reported_progress: 20, tracking_status: 'on_track' });
    assert.equal((await api('get', `/projects/${project.id}`, admin)).body.project.has_issues, false);
  });

  test('validation: phase of another project, progress range, status, description, future date', async () => {
    const { admin } = await makeStaff();
    const a = await makeProject(admin);
    const b = await makeProject(admin);
    const url = `/projects/${a.project.id}/tracking`;
    const good = { phase_id: a.phases[0].id, description: 'ok', reported_progress: 10 };
    const bad = [{ phase_id: b.phases[0].id }, { phase_id: 'x' }, { phase_id: undefined }, { reported_progress: 101 }, { reported_progress: -1 }, { reported_progress: 'abc' }, { reported_progress: undefined }, { tracking_status: 'fine' }, { description: '' }, { description: 'x'.repeat(5001) }, { update_date: '2999-01-01' }, { update_date: '2026-02-30' }];
    for (const extra of bad) assert.equal((await api('post', url, admin, { ...good, ...extra })).status, 400, JSON.stringify(extra));
    assert.equal((await api('post', url, admin, good)).status, 201);
    assert.equal((await api('post', url, admin, { ...good, phase_id: 2147483647 })).status, 400);
  });

  test('feed lists newest first with author and phase, pages, and filters by phase', async () => {
    const { admin, engineer } = await makeStaff();
    const { project, phases } = await makeProject(admin, { site_engineer_id: engineer.id });
    const url = `/projects/${project.id}/tracking`;
    await api('post', url, engineer, { phase_id: phases[0].id, description: 'first', reported_progress: 10 });
    await api('post', url, admin, { phase_id: phases[1].id, description: 'second', reported_progress: 20 });
    const feed = (await api('get', url, admin)).body;
    assert.deepEqual(feed.updates.map((u) => u.description), ['second', 'first']);
    assert.equal(feed.updates[1].author_name.endsWith('site_engineer'), true);
    assert.equal(feed.updates[0].phase_name, 'Engineering');
    assert.equal((await api('get', `${url}?limit=1&page=2`, admin)).body.updates[0].description, 'first');
    assert.equal((await api('get', `${url}?phase_id=${phases[1].id}`, admin)).body.total, 1);
  });

  test('photos: JPEG and WebP are stored and served with their own content type and exact bytes', async () => {
    const { admin, engineer } = await makeStaff();
    const { project, phases } = await makeProject(admin, { site_engineer_id: engineer.id });
    const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
    const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([40, 0, 0, 0]), Buffer.from('WEBP'), Buffer.alloc(40, 2)]);
    const created = await post(engineer, `/projects/${project.id}/tracking`, { phase_id: phases[0].id, description: 'formats', reported_progress: 10 }, [photo('a.jpg', JPEG), photo('b.webp', WEBP)]);
    assert.equal(created.status, 201);
    const [a, b] = created.body.update.photos;
    const get = (id) => request(app).get(`/api/projects/${project.id}/tracking/${created.body.update.id}/photos/${id}`).set(bearer(admin)).buffer(true).parse((res, done) => { const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => done(null, Buffer.concat(chunks))); });
    const [ra, rb] = [await get(a.id), await get(b.id)];
    assert.equal(ra.headers['content-type'], 'image/jpeg');
    assert.equal(rb.headers['content-type'], 'image/webp');
    assert.ok(ra.body.equals(JPEG) && rb.body.equals(WEBP), 'files are served byte for byte');
  });

  test('photos: stored privately, listed as metadata only, served through the authorised endpoint, removable', async () => {
    const { admin, engineer, otherEngineer, accountant } = await makeStaff();
    const { project, phases } = await makeProject(admin, { site_engineer_id: engineer.id });
    const created = await post(engineer, `/projects/${project.id}/tracking`, { phase_id: phases[0].id, description: 'with photos', reported_progress: 15 }, [photo('a.png'), photo('b.png')]);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const update = created.body.update;
    assert.equal(update.photos.length, 2);
    assert.deepEqual(Object.keys(update.photos[0]).sort(), ['file_name', 'id', 'mime_type', 'size']);
    assert.doesNotMatch(JSON.stringify(created.body), /storage_key|projects\/\d+\/tracking|uploads|\/tmp/);
    const stored = (await pool.query('SELECT storage_key FROM project_tracking_attachments WHERE update_id = $1', [update.id])).rows;
    for (const row of stored) assert.ok(fs.existsSync(path.join(process.env.UPLOAD_DIR, row.storage_key)));
    const fileUrl = `/api/projects/${project.id}/tracking/${update.id}/photos/${update.photos[0].id}`;
    const served = await request(app).get(fileUrl).set(bearer(accountant));
    assert.equal(served.status, 200);
    assert.equal(served.headers['content-type'], 'image/png');
    assert.equal(served.headers['x-content-type-options'], 'nosniff');
    assert.equal((await request(app).get(fileUrl)).status, 401, 'anonymous');
    assert.equal((await request(app).get(fileUrl).set(bearer(otherEngineer))).status, 404, 'unassigned engineer');
    assert.equal((await request(app).get(fileUrl.replace(`/${project.id}/`, '/2147483647/')).set(bearer(admin))).status, 404);
    const removed = await api('delete', `/projects/${project.id}/tracking/${update.id}/photos/${update.photos[0].id}`, engineer);
    assert.equal(removed.body.update.photos.length, 1);
    assert.equal((await request(app).get(fileUrl).set(bearer(admin))).status, 404);
    const added = await post(engineer, `/projects/${project.id}/tracking/${update.id}/photos`, {}, [photo('c.png')]);
    assert.equal(added.status, 201);
    assert.equal(added.body.update.photos.length, 2);
  });

  test('upload rejection: wrong type, spoofed content, empty, too many, too large; nothing is saved', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin);
    const fields = { phase_id: phases[0].id, description: 'bad upload', reported_progress: 5 };
    const url = `/projects/${project.id}/tracking`;
    const cases = [
      [[{ field: 'photos', buffer: Buffer.from('<?php echo 1;'), name: 'shell.php' }], 400],
      [[{ field: 'photos', buffer: Buffer.from('<script>alert(1)</script>'), name: 'x.png' }], 400],
      [[{ field: 'photos', buffer: PDF, name: 'doc.pdf' }], 400],
      [[{ field: 'photos', buffer: Buffer.alloc(0), name: 'empty.png' }], 400],
      [Array.from({ length: 7 }, (_, i) => photo(`p${i}.png`)), 400],
      [[{ field: 'photos', buffer: Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]), name: 'huge.png' }], 413],
      [[{ field: 'other', buffer: PNG, name: 'x.png' }], 400],
    ];
    for (const [files, status] of cases) assert.equal((await post(admin, url, fields, files)).status, status, files[0].name);
    assert.equal((await api('get', url, admin)).body.total, 0, 'no update was created');
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM project_tracking_attachments WHERE project_id = $1', [project.id])).rows[0].n, 0);
    const dir = path.join(process.env.UPLOAD_DIR, 'projects', String(project.id), 'tracking');
    assert.deepEqual(fs.existsSync(dir) ? fs.readdirSync(dir) : [], [], 'no orphan files');
  });

  test('a failed database write after the upload removes the saved file', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin);
    await pool.query(`ALTER TABLE project_tracking_updates ADD CONSTRAINT zz_fail_${process.pid} CHECK (description <> 'explode') NOT VALID`);
    try {
      const res = await post(admin, `/projects/${project.id}/tracking`, { phase_id: phases[0].id, description: 'explode', reported_progress: 5 }, [photo()]);
      assert.ok(res.status >= 400, `status ${res.status}`);
      const dir = path.join(process.env.UPLOAD_DIR, 'projects', String(project.id), 'tracking');
      assert.deepEqual(fs.existsSync(dir) ? fs.readdirSync(dir) : [], []);
    } finally {
      await pool.query(`ALTER TABLE project_tracking_updates DROP CONSTRAINT zz_fail_${process.pid}`);
    }
  });

  test('Idempotency-Key: a retried post creates one update and one set of photos', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin);
    const send = () => post(admin, `/projects/${project.id}/tracking`, { phase_id: phases[0].id, description: 'once', reported_progress: 33 }, [photo()]).set('Idempotency-Key', `track-${project.id}-abcdef`);
    const [first, second] = [await send(), await send()];
    assert.deepEqual([first.status, second.status], [201, 200]);
    assert.equal(second.body.update.id, first.body.update.id);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM project_tracking_attachments WHERE project_id = $1', [project.id])).rows[0].n, 1);
    const dir = path.join(process.env.UPLOAD_DIR, 'projects', String(project.id), 'tracking');
    assert.equal(fs.readdirSync(dir).length, 1);
  });

  test('concurrent posts to one phase never corrupt it: the newest event decides and the average is consistent', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin);
    const url = `/projects/${project.id}/tracking`;
    await Promise.all([20, 40, 60, 80].map((p) => api('post', url, admin, { phase_id: phases[0].id, description: `p${p}`, reported_progress: p })));
    const newest = (await pool.query('SELECT reported_progress::float8 AS p FROM project_tracking_updates WHERE phase_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1', [phases[0].id])).rows[0].p;
    assert.equal((await phaseOf(admin, project.id, phases[0].id)).progress, newest);
    assert.equal(await overall(admin, project.id), newest / 4);
  });

  test('permissions: engineers edit only their own updates; unassigned engineers, read-only roles and external roles are refused', async () => {
    const { admin, engineer, otherEngineer, accountant, client } = await makeStaff();
    const { project, phases } = await makeProject(admin, { site_engineer_id: engineer.id });
    const url = `/projects/${project.id}/tracking`;
    const body = { phase_id: phases[0].id, description: 'x', reported_progress: 10 };
    const mine = (await api('post', url, engineer, body)).body.update;
    const adminsUpdate = (await api('post', url, admin, body)).body.update;
    assert.equal((await api('patch', `${url}/${mine.id}`, engineer, { description: 'mine edited' })).status, 200);
    assert.equal((await api('patch', `${url}/${adminsUpdate.id}`, engineer, { description: 'nope' })).status, 403);
    assert.equal((await api('delete', `${url}/${adminsUpdate.id}`, engineer)).status, 403);
    assert.equal((await api('patch', `${url}/${mine.id}`, admin, { description: 'admin edited' })).status, 200);
    for (const user of [otherEngineer]) assert.equal((await api('post', url, user, body)).status, 404);
    for (const user of [accountant, client]) assert.equal((await api('post', url, user, body)).status, 403);
  });

  test('a phase edit that changes progress is recorded as a manual event and appears in the feed', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin);
    await api('patch', `/projects/${project.id}/phases/${phases[0].id}`, admin, { progress: 45 });
    const feed = (await api('get', `/projects/${project.id}/tracking`, admin)).body.updates;
    assert.deepEqual([feed[0].event_type, feed[0].reported_progress], ['manual', 45]);
    assert.equal((await api('patch', `/projects/${project.id}/tracking/${feed[0].id}`, admin, { description: 'x' })).status, 400);
  });

  test('deleting a phase archives its updates; the history is kept in the database', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin);
    await api('post', `/projects/${project.id}/tracking`, admin, { phase_id: phases[0].id, description: 'gone with phase', reported_progress: 50 });
    await api('delete', `/projects/${project.id}/phases/${phases[0].id}`, admin);
    assert.equal((await api('get', `/projects/${project.id}/tracking`, admin)).body.total, 0);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM project_tracking_updates WHERE phase_id = $1', [phases[0].id])).rows[0].n, 1);
    assert.equal(await overall(admin, project.id), 0);
  });
});
