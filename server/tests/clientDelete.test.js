import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import request from 'supertest';
import app from '../app.js';
import pool, { closePool } from '../config/db.js';
import { cleanup, createClient, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api as leadApi, makeLead } from './leadHelpers.js';
import { api, makeProject, makeStaff, projectName } from './projectHelpers.js';
import { financeSetup, income, issued, payInvoice } from './financeHelpers.js';

after(async () => {
  await cleanup();
  await closePool();
});

const del = (user, id) => api('delete', `/clients/${id}`, user);
const row = async (id) => (await pool.query('SELECT id, name, deleted_at, deleted_by, status, version FROM clients WHERE id = $1', [id])).rows[0];
const stats = async (user) => (await api('get', '/clients/statistics', user)).body;
const listed = async (user, search) => (await api('get', `/clients?limit=100&search=${encodeURIComponent(search)}`, user)).body.clients;

describe('delete client (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('admin soft-deletes an eligible direct client: hidden everywhere, row and id kept, repeat is a 404', async () => {
    const staff = await makeStaff();
    const c = await createClient('del');
    const before = await stats(staff.admin);
    const res = await del(staff.admin, c.id);
    assert.equal(res.status, 200);
    assert.match(res.body.message, /deleted successfully/);
    const after_ = await row(c.id);
    assert.ok(after_.deleted_at, 'row is kept with deleted_at');
    assert.equal(after_.deleted_by, staff.admin.id);
    assert.equal((await listed(staff.admin, c.name)).length, 0, 'gone from All Clients');
    assert.equal((await stats(staff.admin)).total, before.total - 1, 'statistics exclude it');
    assert.equal((await api('get', `/clients/${c.id}`, staff.admin)).status, 404);
    assert.equal((await del(staff.admin, c.id)).status, 404, 'a repeated delete is a safe 404');
    assert.equal((await api('patch', `/clients/${c.id}`, staff.admin, { notes: 'x' })).status, 404, 'a deleted client cannot be edited');
    const options = (await api('get', '/projects/options', staff.admin)).body.clients;
    assert.ok(!options.some((o) => o.id === c.id), 'not offered for a new project');
    const create = await api('post', '/projects', staff.admin, { name: projectName(), client_id: c.id });
    assert.equal(create.status, 400, 'a new project cannot use it');
  });

  test('only an admin may delete; ids are validated; unauthenticated is refused', async () => {
    const staff = await makeStaff();
    const c = await createClient('auth');
    for (const who of ['pm', 'accountant', 'engineer', 'buyer', 'client', 'vendor']) {
      assert.equal((await del(staff[who], c.id)).status, 403, `${who} refused`);
    }
    assert.equal((await request(app).delete(`/api/clients/${c.id}`)).status, 401);
    assert.equal((await del(staff.admin, 'abc')).status, 400);
    assert.equal((await del(staff.admin, 0)).status, 400);
    assert.equal((await del(staff.admin, 2147483000)).status, 404);
    assert.equal((await row(c.id)).deleted_at, null, 'nothing changed');
  });

  test('a lead-converted client: lead, stage, history and link are preserved; the pipeline copes; reconversion needs an admin restore', async () => {
    const staff = await makeStaff();
    const lead = await makeLead(staff.admin, { email: `cd${process.pid}${Date.now()}@example.test` });
    const converted = await leadApi('post', `/leads/${lead.id}/convert`, staff.admin, { confirm: true });
    assert.equal(converted.status, 200);
    const clientId = converted.body.client_id;
    const activitiesBefore = (await pool.query('SELECT COUNT(*)::int n FROM lead_activities WHERE lead_id = $1', [lead.id])).rows[0].n;
    assert.equal((await del(staff.admin, clientId)).status, 200);

    const l = (await pool.query('SELECT stage, converted_client_id FROM leads WHERE id = $1', [lead.id])).rows[0];
    assert.deepEqual([l.stage, l.converted_client_id], ['won', clientId], 'lead stays Won and keeps its link');
    assert.equal((await pool.query('SELECT COUNT(*)::int n FROM lead_activities WHERE lead_id = $1', [lead.id])).rows[0].n, activitiesBefore, 'history untouched');
    assert.equal((await pool.query('SELECT COUNT(*)::int n FROM clients WHERE source_lead_id = $1', [lead.id])).rows[0].n, 1, 'no second client');

    const life = (await api('get', `/clients/lifecycle?search=${encodeURIComponent(lead.name)}`, staff.admin));
    assert.equal(life.status, 200, 'the pipeline still loads');
    const rec = life.body.records.find((r) => r.lead_id === lead.id);
    assert.equal(rec.stage, 'won');
    assert.equal(rec.client_deleted, true);

    // reopen then convert again: blocked until an admin restores the client
    assert.equal((await leadApi('post', `/leads/${lead.id}/reopen`, staff.admin, { stage: 'qualified', confirm: true, reason: 'back again' })).status, 200);
    const again = await leadApi('post', `/leads/${lead.id}/convert`, staff.admin, { confirm: true });
    assert.equal(again.status, 409);
    assert.equal(again.body.code ?? again.body.errorCode, 'CLIENT_DELETED');
    assert.equal((await pool.query('SELECT COUNT(*)::int n FROM clients WHERE source_lead_id = $1', [lead.id])).rows[0].n, 1, 'no silent recreation');
    assert.equal((await api('post', `/clients/${clientId}/restore`, staff.pm)).status, 403, 'only an admin can resolve it');
    assert.equal((await api('post', `/clients/${clientId}/restore`, staff.admin)).status, 200);
    assert.equal((await api('post', `/clients/${clientId}/restore`, staff.admin)).status, 409, 'restoring twice is refused');
    const third = await leadApi('post', `/leads/${lead.id}/convert`, staff.admin, { confirm: true });
    assert.equal(third.status, 200);
    assert.equal(third.body.client_id, clientId, 'the restored client is reused');
  });

  test('an ongoing project blocks deletion; a closed project does not and stays linked to its client', async () => {
    const staff = await makeStaff();
    const c = await createClient('proj');
    const { project } = await makeProject(staff.admin, { client_id: c.id, status: 'Ongoing' });
    const blocked = await del(staff.admin, c.id);
    assert.equal(blocked.status, 409);
    assert.match(blocked.body.message, /ongoing projects or outstanding financial obligations/);
    assert.equal((await row(c.id)).deleted_at, null);

    await pool.query("UPDATE projects SET status = 'Completed' WHERE id = $1", [project.id]);
    assert.equal((await del(staff.admin, c.id)).status, 200);
    const p = (await api('get', `/projects/${project.id}`, staff.admin)).body.project;
    assert.equal(p.client_id, c.id, 'the project keeps its client');
    assert.equal(p.client_name, c.name, 'and still shows the name');
  });

  test('outstanding invoices and unsettled advances block; once settled the client can be deleted and finance is untouched', async () => {
    const ctx = await financeSetup();
    const staff = ctx;
    const cid = ctx.clientRecord.id;
    const inv = (await issued(ctx)).body.invoice;
    assert.equal((await del(staff.admin, cid)).status, 409);
    await pool.query("UPDATE projects SET status = 'Completed' WHERE id = $1", [ctx.project.id]);
    const unpaid = await del(staff.admin, cid);
    assert.equal(unpaid.status, 409, 'completed project but an unpaid invoice');
    assert.match(unpaid.body.message, /balance due/);

    assert.equal((await payInvoice(inv.id, ctx.accountant, { payment_type: 'full' })).status, 201);
    const adv = await income(ctx, { payment_type: 'advance', amount: 5000 });
    assert.equal(adv.status, 201);
    const advance = await del(staff.admin, cid);
    assert.equal(advance.status, 409, 'an unallocated advance blocks');
    assert.match(advance.body.message, /advance/);

    // settle the advance against a second invoice
    const inv2 = (await issued(ctx, { amount: 5000, tax_treatment: 'non_gst', gst_rate: undefined })).body.invoice;
    assert.equal((await api('post', `/invoices/${inv2.id}/allocate-advance`, ctx.accountant, { receipt_id: adv.body.receipt.id })).status, 200);

    const snapshot = async () => ({
      ledger: (await pool.query('SELECT entry_type, category, amount::float8 a, voucher_no FROM project_finance WHERE project_id = $1 ORDER BY id', [ctx.project.id])).rows,
      invoices: (await pool.query('SELECT invoice_no, status, gross_amount::float8 g FROM invoices WHERE project_id = $1 ORDER BY id', [ctx.project.id])).rows,
      receipts: (await pool.query('SELECT receipt_no, amount::float8 a FROM client_receipts WHERE project_id = $1 ORDER BY id', [ctx.project.id])).rows,
      alloc: (await pool.query('SELECT COUNT(*)::int n FROM receipt_allocations')).rows[0].n,
    });
    const before = await snapshot();
    assert.equal((await del(staff.admin, cid)).status, 200);
    assert.deepEqual(await snapshot(), before, 'invoices, receipts, allocations and the ledger are unchanged');
    const sheet = await api('get', `/projects/${ctx.project.id}/balance-sheet`, staff.admin);
    assert.equal(sheet.status, 200, 'balance sheet still works');
    const invs = (await api('get', `${ctx.base}/invoices`, staff.admin)).body.invoices;
    assert.equal(invs.length, 2);
    assert.equal(invs[0].client_name.length > 0, true, 'invoice still shows the client');

    const newInvoice = await issued(ctx);
    assert.equal(newInvoice.status, 422, 'no new invoice for a deleted client');
    assert.equal(newInvoice.body.code ?? newInvoice.body.errorCode, 'CLIENT_DELETED');
    assert.equal((await income(ctx, { payment_type: 'advance', amount: 100 })).status, 422, 'no new receipt either');
  });

  test('a draft invoice blocks deletion until it is issued or discarded', async () => {
    const ctx = await financeSetup();
    const draft = await api('post', `${ctx.base}/invoices`, ctx.accountant, { description: 'd', amount: 1000, tax_treatment: 'non_gst' });
    assert.equal(draft.status, 201);
    await pool.query("UPDATE projects SET status = 'Completed' WHERE id = $1", [ctx.project.id]);
    const res = await del(ctx.admin, ctx.clientRecord.id);
    assert.equal(res.status, 409);
    assert.match(res.body.message, /draft invoice/);
    assert.equal((await api('post', `/invoices/${draft.body.invoice.id}/cancel`, ctx.accountant, { reason: 'x' })).status, 200);
    assert.equal((await del(ctx.admin, ctx.clientRecord.id)).status, 200);
  });

  test('concurrent delete and project creation can never both succeed', async () => {
    const staff = await makeStaff();
    for (let i = 0; i < 6; i += 1) {
      const c = await createClient('race');
      const [d, p] = await Promise.all([del(staff.admin, c.id), api('post', '/projects', staff.admin, { name: projectName('race'), client_id: c.id })]);
      const deleted = Boolean((await row(c.id)).deleted_at);
      const projects = (await pool.query('SELECT COUNT(*)::int n FROM projects WHERE client_id = $1 AND deleted_at IS NULL', [c.id])).rows[0].n;
      if (d.status === 200) { assert.equal(p.status, 400, 'delete won: creation refused'); assert.equal(projects, 0); assert.ok(deleted); } else { assert.equal(d.status, 409, 'creation won: delete blocked'); assert.equal(p.status, 201); assert.equal(projects, 1); assert.ok(!deleted); }
    }
  });

  test('the migration is additive and the soft-delete columns exist', async () => {
    const { rows } = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'clients' AND column_name IN ('deleted_at', 'deleted_by')");
    assert.equal(rows.length, 2);
    assert.ok(TEST_PREFIX);
  });
});
