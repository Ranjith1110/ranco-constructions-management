import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import request from 'supertest';
import app from '../app.js';
import pool, { closePool } from '../config/db.js';
import { bearer, cleanup, PDF, SKIP_NO_DATABASE } from './helpers.js';
import { api, makeProject, makeStaff, post } from './projectHelpers.js';

after(async () => {
  await cleanup();
  await closePool();
});

const file = (name, buffer = PDF) => [{ field: 'file', buffer, name }];
const get = (user, url) => request(app).get(`/api${url}`).set(bearer(user));

describe('client overview tabs (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('projects tab: real client_id relationship, role scope, budget visibility', async () => {
    const staff = await makeStaff();
    const { project } = await makeProject(staff.admin, { budget: 750000, site_engineer_id: staff.engineer.id });
    const other = await makeProject(staff.admin, { budget: 100 });
    const clientId = project.client_id;
    const asAdmin = (await api('get', `/clients/${clientId}/projects`, staff.admin)).body.projects;
    assert.deepEqual(asAdmin.map((p) => p.id), [project.id]);
    assert.equal(Number(asAdmin[0].budget), 750000);
    assert.equal((await api('get', `/clients/${clientId}/projects`, staff.engineer)).body.projects.length, 1, 'assigned engineer sees it');
    const unassigned = (await api('get', `/clients/${other.project.client_id}/projects`, staff.engineer)).body.projects;
    assert.equal(unassigned.length, 0, 'engineer sees only assigned projects');
    assert.equal((await api('get', `/clients/${clientId}/projects`, staff.procurement ?? staff.pm)).status, 200);
    assert.equal((await api('get', '/clients/99999999/projects', staff.admin)).status, 404);
  });

  test('invoices tab: no invoices are fabricated from receipts; invoices are financial so engineers are refused', async () => {
    const staff = await makeStaff();
    const { project } = await makeProject(staff.admin, { budget: 1000 });
    await pool.query("INSERT INTO project_finance (project_id, entry_type, category, source, source_module, amount, balance, entry_date, voucher_no) VALUES ($1, 'income', 'client_receipt', 'manual', 'manual', 500, 0, CURRENT_DATE, 'VCH-' || lpad(nextval('finance_voucher_seq')::text, 6, '0'))", [project.id]);
    const res = await api('get', `/clients/${project.client_id}/invoices`, staff.admin);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.invoices, []);
    assert.equal(res.body.invoicing_available, true);
    assert.equal(res.body.summary.invoiced, 0);
    assert.equal((await api('get', `/clients/${project.client_id}/invoices`, staff.engineer)).status, 403);
    assert.equal((await api('get', `/clients/${project.client_id}/invoices`, staff.pm)).status, 200);
  });

  test('documents tab: client-level upload, project documents are linked not copied, filters, scope, permissions, private storage', async () => {
    const staff = await makeStaff();
    const { project } = await makeProject(staff.admin, { budget: 1000, site_engineer_id: staff.engineer.id });
    const unassigned = await makeProject(staff.admin, { budget: 1000 });
    const cid = project.client_id;
    assert.equal((await post(staff.admin, `/projects/${project.id}/documents`, { category: 'drawing' }, file('Plan.pdf'))).status, 201);
    assert.equal((await post(staff.admin, `/projects/${unassigned.project.id}/documents`, { category: 'drawing' }, file('Hidden.pdf'))).status, 201);
    const before = (await pool.query('SELECT COUNT(*)::int AS n FROM project_documents')).rows[0].n;

    const up = await post(staff.pm, `/clients/${cid}/documents`, { category: 'contract' }, file('Agreement.pdf'));
    assert.equal(up.status, 201, JSON.stringify(up.body));
    assert.equal(up.body.document.source, 'client');
    assert.doesNotMatch(JSON.stringify(up.body), /storage_key|uploads|\/tmp|clients\/\d+\/documents/);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM project_documents')).rows[0].n, before, 'no copy into project documents');

    const list = (await api('get', `/clients/${cid}/documents`, staff.admin)).body;
    assert.deepEqual(list.documents.map((d) => `${d.source}:${d.file_name}`).sort(), ['client:Agreement.pdf', 'project:Plan.pdf']);
    assert.equal(list.documents.find((d) => d.source === 'project').project_name, project.name);
    assert.deepEqual((await api('get', `/clients/${cid}/documents?search=agree`, staff.admin)).body.documents.map((d) => d.file_name), ['Agreement.pdf']);
    assert.deepEqual((await api('get', `/clients/${cid}/documents?category=drawing`, staff.admin)).body.documents.map((d) => d.file_name), ['Plan.pdf']);
    assert.equal((await api('get', `/clients/${cid}/documents?search=%25`, staff.admin)).body.documents.length, 0, 'wildcards are literal');
    assert.equal((await api('get', `/clients/${cid}/documents?category=bogus`, staff.admin)).status, 400);
    assert.equal((await api('get', `/clients/${cid}/documents?project_id=${project.id}`, staff.admin)).body.documents.map((d) => d.file_name).join(), 'Plan.pdf');

    // engineer: assigned project docs + client-level docs, never unassigned projects
    const eng = (await api('get', `/clients/${unassigned.project.client_id}/documents`, staff.engineer)).body.documents;
    assert.equal(eng.length, 0, 'unassigned project documents are hidden');
    assert.equal((await api('get', `/clients/${cid}/documents`, staff.engineer)).body.can_upload, false);
    assert.equal((await post(staff.engineer, `/clients/${cid}/documents`, { category: 'other' }, file('x.pdf'))).status, 403);
    assert.equal((await post(staff.accountant, `/clients/${cid}/documents`, { category: 'other' }, file('x.pdf'))).status, 403);

    // validation
    assert.equal((await post(staff.admin, `/clients/${cid}/documents`, { category: 'other' }, file('fake.pdf', Buffer.from('<html>nope</html>')))).status, 400);
    assert.equal((await post(staff.admin, `/clients/${cid}/documents`, { category: 'zzz' }, file('x.pdf'))).status, 400);
    assert.equal((await post(staff.admin, '/clients/99999999/documents', { category: 'other' }, file('x.pdf'))).status, 404);

    // download + delete
    const docId = up.body.document.id;
    const inline = await get(staff.engineer, `/clients/${cid}/documents/${docId}/file`);
    assert.equal(inline.status, 200);
    assert.match(inline.headers['content-disposition'], /^inline/);
    assert.match((await get(staff.admin, `/clients/${cid}/documents/${docId}/file?download=1`)).headers['content-disposition'], /^attachment/);
    assert.equal((await get(staff.admin, `/clients/${unassigned.project.client_id}/documents/${docId}/file`)).status, 404, 'document belongs to its own client only');
    assert.equal((await api('delete', `/clients/${cid}/documents/${docId}`, staff.engineer)).status, 403);
    assert.equal((await api('delete', `/clients/${cid}/documents/${docId}`, staff.pm)).status, 200);
    assert.equal((await get(staff.admin, `/clients/${cid}/documents/${docId}/file`)).status, 404);
    assert.equal((await api('get', `/clients/${cid}/documents`, staff.admin)).body.documents.length, 1);
  });

  test('upload is idempotent with an Idempotency-Key', async () => {
    const staff = await makeStaff();
    const { project } = await makeProject(staff.admin, { budget: 1000 });
    const send = () => request(app).post(`/api/clients/${project.client_id}/documents`).set(bearer(staff.admin)).set('Idempotency-Key', 'client-doc-key-0001').field('category', 'other').attach('file', PDF, 'Once.pdf');
    assert.equal((await send()).status, 201);
    assert.equal((await send()).status, 200);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM client_documents WHERE client_id = $1', [project.client_id])).rows[0].n, 1);
  });
});
