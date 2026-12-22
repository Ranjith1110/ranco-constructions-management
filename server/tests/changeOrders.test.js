import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import request from 'supertest';
import app from '../app.js';
import pool, { closePool } from '../config/db.js';
import { bearer, cleanup, PNG, SKIP_NO_DATABASE } from './helpers.js';
import { api, makeProject, makeStaff, post } from './projectHelpers.js';

after(async () => {
  await cleanup();
  await closePool();
});

const co = (admin, projectId, extra = {}) => api('post', `/projects/${projectId}/change-orders`, admin, { title: 'Premium flooring', category: 'Client Modification', estimated_cost: 15000, time_impact_days: 3, ...extra });
const summary = async (user, projectId) => (await api('get', `/projects/${projectId}/change-orders`, user)).body.summary;
const ledger = async (projectId) => (await pool.query('SELECT entry_type, category, amount, voucher_no, source_module, source_id FROM project_finance WHERE project_id = $1 ORDER BY id', [projectId])).rows;

describe('change orders (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('draft is saved without touching the contract; submit sets Pending; references follow CO-<project>-<n>', async () => {
    const { admin, pm } = await makeStaff();
    const { project, phases } = await makeProject(admin, { budget: 5000000 });
    const draft = await co(pm, project.id, { phase_id: phases[0].id });
    assert.equal(draft.status, 201);
    assert.equal(draft.body.change_order.status, 'draft');
    assert.equal(draft.body.change_order.ref, `CO-${project.id}-001`);
    assert.equal((await co(pm, project.id)).body.change_order.ref, `CO-${project.id}-002`);
    let s = await summary(admin, project.id);
    assert.deepEqual([s.original_contract, s.approved_variations, s.revised_contract, s.pending_review_amount], [5000000, 0, 5000000, 0]);
    const sub = await api('post', `/projects/${project.id}/change-orders/${draft.body.change_order.id}/submit`, pm);
    assert.equal(sub.body.change_order.status, 'pending_review');
    s = await summary(admin, project.id);
    assert.equal(s.pending_review_amount, 15000, 'pending is shown but not part of the revised contract');
    assert.equal(s.revised_contract, 5000000);
    const direct = await co(pm, project.id, { send_for_review: true });
    assert.equal(direct.body.change_order.status, 'pending_review');
    assert.equal((await api('get', `/projects/${project.id}/change-orders/${direct.body.change_order.id}`, admin)).body.change_order.estimates.length, 1);
  });

  test('draft edit works; a submitted change order cannot be edited; invalid input is rejected', async () => {
    const { admin } = await makeStaff();
    const { project, phases } = await makeProject(admin, { budget: 100000 });
    const other = await makeProject(admin);
    const id = (await co(admin, project.id)).body.change_order.id;
    const base = `/projects/${project.id}/change-orders/${id}`;
    const edited = await api('patch', base, admin, { title: 'Better flooring', estimated_cost: '16000.50', phase_id: phases[1].id });
    assert.equal(edited.body.change_order.current_amount, 16000.5);
    assert.equal((await api('get', base, admin)).body.change_order.estimates[0].amount, 16000.5);
    assert.equal((await api('patch', base, admin, { title: 'x', version: 99 })).status, 409);
    assert.equal((await co(admin, project.id, { title: '' })).status, 400);
    assert.equal((await co(admin, project.id, { estimated_cost: 'abc' })).status, 400);
    assert.equal((await co(admin, project.id, { estimated_cost: 10.123 })).status, 400, 'three decimals');
    assert.equal((await co(admin, project.id, { estimated_cost: -5 })).status, 400, 'negative only for scope reduction');
    assert.equal((await co(admin, project.id, { category: 'Scope Reduction', estimated_cost: 5 })).status, 400);
    assert.equal((await co(admin, project.id, { category: 'Nonsense' })).status, 400);
    assert.equal((await co(admin, project.id, { phase_id: other.phases[0].id })).status, 400, 'phase of another project');
    await api('post', `${base}/submit`, admin);
    assert.equal((await api('patch', base, admin, { title: 'again' })).status, 409);
  });

  test('full lifecycle: revision keeps every estimate version, approval changes only the contract, payment is the only cash', async () => {
    const { admin, pm, accountant } = await makeStaff();
    const { project } = await makeProject(admin, { budget: 5000000 });
    const id = (await co(pm, project.id, { send_for_review: true })).body.change_order.id;
    const base = `/projects/${project.id}/change-orders/${id}`;
    assert.equal((await api('post', `${base}/request-revision`, pm, {})).status, 400, 'comment required');
    const rev = await api('post', `${base}/request-revision`, pm, { comment: 'Too high' });
    assert.equal(rev.body.change_order.status, 'revision_requested');
    assert.equal((await api('post', `${base}/approve`, admin, { confirm: true, approval_note: 'ok' })).status, 409, 'cannot approve while revision is requested');
    const v2 = await api('post', `${base}/revise`, pm, { estimated_cost: 18000, time_impact_days: 4, reason: 'Additional material cost' });
    assert.equal(v2.body.change_order.status, 'pending_review');
    assert.equal(v2.body.change_order.current_version, 2);
    await api('post', `${base}/request-revision`, pm, { comment: 'Negotiated' });
    await api('post', `${base}/revise`, pm, { estimated_cost: 17500, reason: 'Revised client agreement', resubmit: false });
    assert.equal((await api('get', base, admin)).body.change_order.status, 'revision_requested');
    assert.equal((await api('post', `${base}/submit`, pm)).body.change_order.status, 'pending_review', 'resubmit');
    const detail = (await api('get', base, admin)).body.change_order;
    assert.deepEqual(detail.estimates.map((e) => [e.version_no, e.amount]), [[1, 15000], [2, 18000], [3, 17500]]);
    assert.equal((await summary(admin, project.id)).approved_variations, 0);

    assert.equal((await api('post', `${base}/approve`, pm, { confirm: true, approval_note: 'x' })).status, 403, 'only an admin approves');
    assert.equal((await api('post', `${base}/approve`, admin, { approval_note: 'x' })).status, 400, 'explicit confirmation');
    assert.equal((await api('post', `${base}/approve`, admin, { confirm: true })).status, 400, 'evidence note');
    const ok = await api('post', `${base}/approve`, admin, { confirm: true, approval_note: 'Client signed the revised quote on 12 Dec' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.change_order.approved_amount, 17500);
    assert.equal(ok.body.change_order.approved_version, 3);
    assert.equal(ok.body.change_order.approved_by_name !== null, true);
    assert.equal((await api('post', `${base}/approve`, admin, { confirm: true, approval_note: 'again' })).status, 409, 'duplicate approval');
    const s = await summary(admin, project.id);
    assert.deepEqual([s.original_contract, s.approved_variations, s.revised_contract, s.pending_review_amount], [5000000, 17500, 5017500, 0]);
    assert.equal((await pool.query('SELECT budget FROM projects WHERE id = $1', [project.id])).rows[0].budget, '5000000.00', 'baseline budget is never overwritten');
    assert.equal((await ledger(project.id)).length, 0, 'approval creates no cash entry');
    assert.equal((await api('patch', base, admin, { title: 'x' })).status, 409, 'approved is not editable');
    assert.equal((await api('post', `${base}/revise`, pm, { reason: 'x' })).status, 409);

    // payments: admin/accountant only, never above the approved amount
    const pay = (user, body, key) => api('post', `${base}/payments`, user, body, key ? { 'Idempotency-Key': key } : {});
    assert.equal((await pay(pm, { amount: 100, payment_mode: 'Cash' })).status, 403);
    assert.equal((await pay(accountant, { amount: 20000, payment_mode: 'Cash' })).status, 422, 'overpayment');
    assert.equal((await pay(accountant, { amount: 0, payment_mode: 'Cash' })).status, 400);
    assert.equal((await pay(accountant, { amount: 100, payment_mode: 'Barter' })).status, 400);
    assert.equal((await pay(accountant, { amount: 100, payment_mode: 'Cash', paid_on: '2999-01-01' })).status, 400, 'future date');
    const p1 = await pay(accountant, { amount: 10000, payment_mode: 'Bank Transfer', reference: 'UTR1', paid_on: '2026-01-05' }, 'co-pay-key-0001');
    assert.equal(p1.status, 201);
    assert.equal(p1.body.change_order.received_amount, 10000);
    assert.equal(p1.body.change_order.remaining_receivable, 7500);
    assert.equal((await pay(accountant, { amount: 10000, payment_mode: 'Bank Transfer', reference: 'UTR1', paid_on: '2026-01-05' }, 'co-pay-key-0001')).status, 200, 'retry is idempotent');
    const rows = await ledger(project.id);
    assert.equal(rows.length, 1, 'exactly one ledger entry for the receipt');
    assert.deepEqual([rows[0].entry_type, rows[0].category, rows[0].amount, rows[0].source_module], ['income', 'change_order_receipt', '10000.00', 'change_order_receipt']);
    assert.match(rows[0].voucher_no, /^VCH-\d{6}$/);
    assert.equal((await pay(accountant, { amount: 7500.01, payment_mode: 'Cash' })).status, 422);
    assert.equal((await pay(accountant, { amount: 7500, payment_mode: 'Cash' })).status, 201);
    assert.equal((await ledger(project.id)).length, 2);
    assert.equal((await api('get', base, admin)).body.change_order.remaining_receivable, 0);
    const timeline = (await api('get', base, admin)).body.change_order.activities.map((a) => a.action);
    assert.deepEqual(timeline.slice(0, 2), ['created', 'submitted']);
    assert.ok(timeline.includes('approved') && timeline.filter((a) => a === 'payment_recorded').length === 2);
  });

  test('concurrent payments cannot overpay and concurrent approvals approve once', async () => {
    const { admin, accountant } = await makeStaff();
    const { project } = await makeProject(admin, { budget: 100000 });
    const id = (await co(admin, project.id, { send_for_review: true, estimated_cost: 1000 })).body.change_order.id;
    const base = `/projects/${project.id}/change-orders/${id}`;
    const approvals = await Promise.all([1, 2, 3].map(() => api('post', `${base}/approve`, admin, { confirm: true, approval_note: 'race' })));
    assert.deepEqual(approvals.map((r) => r.status).sort(), [200, 409, 409]);
    const pays = await Promise.all([1, 2, 3].map(() => api('post', `${base}/payments`, accountant, { amount: 600, payment_mode: 'Cash' })));
    assert.deepEqual(pays.map((r) => r.status).sort(), [201, 422, 422], 'only one 600 fits into 1000');
    assert.equal((await ledger(project.id)).length, 1);
  });

  test('reject keeps the record and history and excludes it from the contract; scope reduction is negative and cannot make the contract negative', async () => {
    const { admin } = await makeStaff();
    const { project } = await makeProject(admin, { budget: 10000 });
    const id = (await co(admin, project.id, { send_for_review: true })).body.change_order.id;
    const base = `/projects/${project.id}/change-orders/${id}`;
    assert.equal((await api('post', `${base}/reject`, admin, {})).status, 400, 'reason required');
    const rej = await api('post', `${base}/reject`, admin, { reason: 'Not agreed' });
    assert.equal(rej.body.change_order.status, 'rejected');
    assert.equal((await api('post', `${base}/submit`, admin)).status, 409, 'rejected is final');
    assert.equal((await summary(admin, project.id)).revised_contract, 10000);
    assert.equal((await api('get', `/projects/${project.id}/change-orders`, admin)).body.change_orders.length, 1);

    const cut = await co(admin, project.id, { category: 'Scope Reduction', estimated_cost: -4000, send_for_review: true });
    assert.equal(cut.status, 201);
    assert.equal((await api('post', `/projects/${project.id}/change-orders/${cut.body.change_order.id}/approve`, admin, { confirm: true, approval_note: 'agreed' })).status, 200);
    assert.equal((await summary(admin, project.id)).revised_contract, 6000);
    const tooBig = await co(admin, project.id, { category: 'Scope Reduction', estimated_cost: -7000, send_for_review: true });
    const refused = await api('post', `/projects/${project.id}/change-orders/${tooBig.body.change_order.id}/approve`, admin, { confirm: true, approval_note: 'agreed' });
    assert.equal(refused.status, 422);
    assert.equal(refused.body.code, 'NEGATIVE_CONTRACT');
    const pay = await api('post', `/projects/${project.id}/change-orders/${cut.body.change_order.id}/payments`, admin, { amount: 1, payment_mode: 'Cash' });
    assert.equal(pay.status, 409, 'a reduction has no receivable');
  });

  test('attachments: stored privately, validated by content, served only to authorised users; filters and exports match', async () => {
    const { admin, pm, engineer, client, accountant } = await makeStaff();
    const { project, phases } = await makeProject(admin, { budget: 100000, site_engineer_id: engineer.id });
    const created = await post(pm, `/projects/${project.id}/change-orders`, { title: 'With drawing', estimated_cost: 500, category: 'Design Change', phase_id: phases[0].id }, [{ field: 'files', buffer: PNG, name: 'site.png' }]);
    assert.equal(created.status, 201);
    assert.equal(created.body.change_order.attachment_count, 1);
    const detail = (await api('get', `/projects/${project.id}/change-orders/${created.body.change_order.id}`, admin)).body.change_order;
    const url = `/api/projects/${project.id}/change-orders/${created.body.change_order.id}/attachments/${detail.attachments[0].id}`;
    assert.equal((await request(app).get(url).set(bearer(accountant))).status, 200);
    assert.equal((await request(app).get(url)).status, 401);
    assert.equal((await request(app).get(url).set(bearer(client))).status, 403);
    assert.equal((await request(app).get(url).set(bearer(engineer))).status, 403, 'engineers do not see contract money');
    const bad = await post(pm, `/projects/${project.id}/change-orders`, { title: 'Bad', estimated_cost: 1 }, [{ field: 'files', buffer: Buffer.from('<script>x</script>'), name: 'x.png' }]);
    assert.equal(bad.status, 400);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM change_orders WHERE project_id = $1', [project.id])).rows[0].n, 1, 'failed request leaves no record');

    await co(admin, project.id, { title: 'Roof', category: 'Additional Work', estimated_cost: 2500.25, send_for_review: true });
    const list = (query) => api('get', `/projects/${project.id}/change-orders${query}`, admin);
    assert.equal((await list('?search=roof')).body.change_orders.length, 1);
    assert.equal((await list(`?search=CO-${project.id}-001`)).body.change_orders.length, 1);
    assert.equal((await list('?status=draft')).body.change_orders.length, 1);
    assert.equal((await list(`?phase_id=${phases[0].id}`)).body.change_orders.length, 1);
    assert.equal((await list('?category=Additional%20Work')).body.change_orders.length, 1);
    assert.equal((await list('?status=nope')).status, 400);
    const xlsx = await request(app).get(`/api/projects/${project.id}/change-orders/export/excel?category=Additional%20Work`).set(bearer(accountant)).buffer(true).parse((res, done) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => done(null, Buffer.concat(c))); });
    assert.equal(xlsx.status, 200);
    assert.equal(xlsx.body.subarray(0, 2).toString(), 'PK');
    const pdf = await request(app).get(`/api/projects/${project.id}/change-orders/export/pdf`).set(bearer(admin)).buffer(true).parse((res, done) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => done(null, Buffer.concat(c))); });
    assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
    assert.equal((await request(app).get(`/api/projects/${project.id}/change-orders/export/pdf`).set(bearer(engineer))).status, 403);
  });

  test('access: only finance viewers read, managers write, other projects are not reachable', async () => {
    const { admin, pm, engineer, buyer, client, vendor, accountant } = await makeStaff();
    const a = await makeProject(admin, { budget: 1000, site_engineer_id: engineer.id });
    const b = await makeProject(admin, { budget: 1000 });
    const coB = (await co(admin, b.project.id)).body.change_order;
    for (const user of [client, vendor]) assert.equal((await api('get', `/projects/${a.project.id}/change-orders`, user)).status, 403);
    for (const user of [engineer, buyer]) assert.equal((await api('get', `/projects/${a.project.id}/change-orders`, user)).status, 403);
    assert.equal((await api('get', `/projects/${a.project.id}/change-orders`, accountant)).status, 200);
    assert.equal((await co(accountant, a.project.id)).status, 403);
    assert.equal((await api('get', `/projects/${a.project.id}/change-orders/${coB.id}`, admin)).status, 404, 'change order of another project');
    assert.equal((await api('post', `/projects/${a.project.id}/change-orders/${coB.id}/submit`, pm)).status, 404);
    assert.equal((await api('get', `/projects/${a.project.id}/change-orders/abc`, admin)).status, 400);
    await api('delete', `/projects/${a.project.id}`, admin);
    assert.equal((await api('get', `/projects/${a.project.id}/change-orders`, admin)).status, 404, 'archived project');
  });
});
