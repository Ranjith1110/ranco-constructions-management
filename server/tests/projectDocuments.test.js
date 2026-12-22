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

const file = (name, buffer = PDF) => [{ field: 'file', buffer, name }];
const get = (user, url) => request(app).get(`/api${url}`).set(bearer(user));

describe('project documents (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('upload, list, search, filter by category, preview inline, download as attachment', async () => {
    const { admin, accountant } = await makeStaff();
    const { project, phases } = await makeProject(admin);
    const up = await post(admin, `/projects/${project.id}/documents`, { category: 'drawing', phase_id: phases[0].id }, file('Floor Plan v1.pdf'));
    assert.equal(up.status, 201, JSON.stringify(up.body));
    const doc = up.body.document;
    assert.deepEqual([doc.file_name, doc.category, doc.mime_type, doc.phase_name], ['Floor Plan v1.pdf', 'drawing', 'application/pdf', 'Foundation']);
    assert.doesNotMatch(JSON.stringify(up.body), /storage_key|uploads|\/tmp|projects\/\d+\/documents/);
    await post(admin, `/projects/${project.id}/documents`, { category: 'contract' }, file('Contract.pdf'));
    const base = `/projects/${project.id}/documents`;
    assert.equal((await api('get', base, accountant)).body.documents.length, 2);
    assert.deepEqual((await api('get', `${base}?search=floor`, admin)).body.documents.map((d) => d.file_name), ['Floor Plan v1.pdf']);
    assert.deepEqual((await api('get', `${base}?category=contract`, admin)).body.documents.map((d) => d.file_name), ['Contract.pdf']);
    assert.equal((await api('get', `${base}?search=%25`, admin)).body.documents.length, 0, 'wildcards are literal');
    assert.equal((await api('get', `${base}?category=bogus`, admin)).status, 400);
    const inline = await get(accountant, `${base}/${doc.id}/file`);
    assert.equal(inline.status, 200);
    assert.match(inline.headers['content-disposition'], /^inline/);
    assert.equal(inline.headers['content-type'], 'application/pdf');
    assert.match(inline.headers['content-security-policy'], /sandbox/);
    const download = await get(accountant, `${base}/${doc.id}/file?download=1`);
    assert.match(download.headers['content-disposition'], /^attachment; filename="download"; filename\*=UTF-8''Floor%20Plan%20v1\.pdf/);
  });

  test('unsafe uploads are refused: type, spoofed content, empty, oversize, odd names; nothing is stored', async () => {
    const { admin } = await makeStaff();
    const { project } = await makeProject(admin);
    const url = `/projects/${project.id}/documents`;
    const cases = [
      [file('run.exe', Buffer.from('MZ....')), 400],
      [file('page.html', Buffer.from('<html>')), 400],
      [file('image.svg', Buffer.from('<svg onload=alert(1)>')), 400],
      [file('fake.pdf', Buffer.from('<html>not a pdf</html>')), 400],
      [file('fake.png', PDF), 400],
      [file('empty.pdf', Buffer.alloc(0)), 400],
      [file('noext', PDF), 400],
      [file('big.pdf', Buffer.concat([PDF, Buffer.alloc(21 * 1024 * 1024)])), 413],
    ];
    for (const [files, status] of cases) assert.equal((await post(admin, url, { category: 'other' }, files)).status, status, files[0].name);
    assert.equal((await post(admin, url, { category: 'nope' }, file('a.pdf'))).status, 400);
    assert.equal((await post(admin, url, {}, [])).status, 400);
    assert.equal((await api('get', url, admin)).body.documents.length, 0);
    const dir = path.join(process.env.UPLOAD_DIR, 'projects', String(project.id), 'documents');
    assert.deepEqual(fs.existsSync(dir) ? fs.readdirSync(dir) : [], []);
  });

  test('path traversal in the file name never reaches the filesystem; the stored name is generated', async () => {
    const { admin } = await makeStaff();
    const { project } = await makeProject(admin);
    const res = await post(admin, `/projects/${project.id}/documents`, {}, file('../../../etc/passwd.pdf'));
    assert.equal(res.status, 201);
    assert.equal(res.body.document.file_name, 'passwd.pdf');
    const key = (await pool.query('SELECT storage_key FROM project_documents WHERE id = $1', [res.body.document.id])).rows[0].storage_key;
    assert.match(key, new RegExp(`^projects/${project.id}/documents/[0-9a-f-]{36}\\.pdf$`));
    assert.ok(fs.existsSync(path.join(process.env.UPLOAD_DIR, key)));
  });

  test('files are never served statically and a project id cannot reach another project’s file', async () => {
    const { admin, engineer, otherEngineer } = await makeStaff();
    const a = await makeProject(admin, { site_engineer_id: engineer.id });
    const b = await makeProject(admin, { site_engineer_id: otherEngineer.id });
    const doc = (await post(admin, `/projects/${b.project.id}/documents`, {}, file('secret.pdf'))).body.document;
    const key = (await pool.query('SELECT storage_key FROM project_documents WHERE id = $1', [doc.id])).rows[0].storage_key;
    for (const probe of [`/${key}`, `/uploads/${key}`, `/assets/uploads/${key}`, `/api/${key}`]) assert.equal((await request(app).get(probe).set(bearer(admin))).status, 404, probe);
    assert.equal((await get(engineer, `/projects/${a.project.id}/documents/${doc.id}/file`)).status, 404, 'document id from another project');
    assert.equal((await get(engineer, `/projects/${b.project.id}/documents/${doc.id}/file`)).status, 404, 'unassigned engineer');
    assert.equal((await get(otherEngineer, `/projects/${b.project.id}/documents/${doc.id}/file`)).status, 200);
    assert.equal((await request(app).get(`/api/projects/${b.project.id}/documents/${doc.id}/file`)).status, 401);
  });

  test('delete is a soft delete: gone from list and downloads, record and file kept; deleted project hides documents', async () => {
    const { admin, engineer, otherEngineer, accountant, pm } = await makeStaff();
    const { project } = await makeProject(admin, { site_engineer_id: engineer.id });
    const base = `/projects/${project.id}/documents`;
    const mine = (await post(engineer, base, {}, file('mine.pdf'))).body.document;
    const adminsDoc = (await post(admin, base, {}, file('admins.pdf'))).body.document;
    assert.equal((await api('delete', `${base}/${adminsDoc.id}`, engineer)).status, 403);
    assert.equal((await api('delete', `${base}/${mine.id}`, accountant)).status, 403);
    assert.equal((await api('delete', `${base}/${mine.id}`, otherEngineer)).status, 404);
    assert.equal((await api('delete', `${base}/${mine.id}`, engineer)).status, 200);
    assert.equal((await api('delete', `${base}/${mine.id}`, engineer)).status, 404);
    assert.equal((await get(admin, `${base}/${mine.id}/file`)).status, 404);
    const row = (await pool.query('SELECT deleted_at, deleted_by, storage_key FROM project_documents WHERE id = $1', [mine.id])).rows[0];
    assert.equal(row.deleted_by, engineer.id);
    assert.ok(fs.existsSync(path.join(process.env.UPLOAD_DIR, row.storage_key)), 'file retained for recovery');
    assert.equal((await api('delete', `${base}/${adminsDoc.id}`, pm)).status, 200);
    await api('delete', `/projects/${project.id}`, admin);
    assert.equal((await api('get', base, admin)).status, 404);
  });

  test('read-only roles and external roles cannot upload; Idempotency-Key prevents duplicates', async () => {
    const { admin, accountant, buyer, client, vendor } = await makeStaff();
    const { project } = await makeProject(admin);
    const base = `/projects/${project.id}/documents`;
    for (const user of [accountant, buyer, client, vendor]) assert.equal((await post(user, base, {}, file('x.pdf'))).status, 403, user.role);
    const send = () => post(admin, base, {}, file('once.pdf')).set('Idempotency-Key', `doc-${project.id}-abcdefgh`);
    const [first, second] = [await send(), await send()];
    assert.deepEqual([first.status, second.status], [201, 200]);
    assert.equal(second.body.document.id, first.body.document.id);
    assert.equal((await api('get', base, admin)).body.documents.length, 1);
    assert.equal(fs.readdirSync(path.join(process.env.UPLOAD_DIR, 'projects', String(project.id), 'documents')).length, 1);
  });

  test('a document can reference only a phase of its own project; images are previewed inline, office files download', async () => {
    const { admin } = await makeStaff();
    const a = await makeProject(admin);
    const b = await makeProject(admin);
    assert.equal((await post(admin, `/projects/${a.project.id}/documents`, { phase_id: b.phases[0].id }, file('x.pdf'))).status, 400);
    const img = (await post(admin, `/projects/${a.project.id}/documents`, { category: 'photo' }, file('site.png', PNG))).body.document;
    assert.match((await get(admin, `/projects/${a.project.id}/documents/${img.id}/file`)).headers['content-disposition'], /^inline/);
    const docx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40)]);
    const word = (await post(admin, `/projects/${a.project.id}/documents`, {}, file('spec.docx', docx))).body.document;
    assert.match((await get(admin, `/projects/${a.project.id}/documents/${word.id}/file`)).headers['content-disposition'], /^attachment/);
  });
});
