import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import request from 'supertest';
import app from '../app.js';
import { bearer, cleanup, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';
import { today } from '../services/projectValidation.js';

after(async () => {
  await cleanup();
  await closePool();
});

let seq = 0;
const vendorBody = (extra = {}) => ({ name: `${TEST_PREFIX} Electricals ${(seq += 1)}`, trade: 'Electrical', phone: '9000000001', insurance_provider: 'Acme Insurance', insurance_policy_no: 'POL-1', insurance_expiry: today(200), ...extra });
const setup = async () => {
  const staff = await makeStaff();
  const { project, phases } = await makeProject(staff.admin, { budget: 1000000, site_engineer_id: staff.engineer.id });
  const vendor = (await api('post', '/vendors', staff.admin, vendorBody())).body.vendor;
  return { ...staff, project, phases, vendor, base: `/projects/${project.id}/subcontractors` };
};
const contract = (ctx, extra = {}, user = ctx.pm) => api('post', ctx.base, user, { vendor_id: ctx.vendor.id, scope: 'Wiring and fixtures', contract_value: 50000, ...extra });
const pay = (ctx, user, id, body, key) => api('post', `${ctx.base}/${id}/payments`, user, { payment_mode: 'Bank Transfer', ...body }, key ? { 'Idempotency-Key': key } : {});
const ledger = async (projectId) => (await pool.query("SELECT entry_type, category, amount, voucher_no FROM project_finance WHERE project_id = $1 AND source_module = 'subcontract_payment' ORDER BY id", [projectId])).rows;

describe('subcontractors (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('vendor master: create, duplicate, lookup, inactive hidden, insurance status, role limits', async () => {
    const { admin, pm, engineer, accountant, client } = await makeStaff();
    const body = vendorBody();
    const created = await api('post', '/vendors', pm, body);
    assert.equal(created.status, 201);
    assert.equal(created.body.vendor.insurance_status, 'valid');
    assert.equal((await api('post', '/vendors', admin, { ...body, name: body.name.toUpperCase() })).status, 409);
    assert.equal((await api('post', '/vendors', admin, { name: '' })).status, 400);
    assert.equal((await api('post', '/vendors', admin, vendorBody({ email: 'nope' }))).status, 400);
    assert.equal((await api('post', '/vendors', engineer, vendorBody())).status, 403);
    assert.equal((await api('post', '/vendors', accountant, vendorBody())).status, 403);
    assert.equal((await api('post', '/vendors', client, vendorBody())).status, 403);
    assert.equal((await api('get', `/vendors?search=${encodeURIComponent(body.name.slice(0, 12))}`, accountant)).body.vendors.some((x) => x.id === created.body.vendor.id), true);
    const noIns = (await api('post', '/vendors', admin, vendorBody({ insurance_expiry: '' }))).body.vendor;
    assert.equal(noIns.insurance_status, 'missing');
    const old = (await api('post', '/vendors', admin, vendorBody({ insurance_expiry: today(-5) }))).body.vendor;
    assert.equal(old.insurance_status, 'expired');
    const off = await api('patch', `/vendors/${created.body.vendor.id}`, admin, { status: 'inactive' });
    assert.equal(off.body.vendor.status, 'inactive');
    assert.equal((await api('get', '/vendors', admin)).body.vendors.some((x) => x.id === created.body.vendor.id), false, 'inactive vendors are not offered');
    assert.equal((await api('patch', `/vendors/${noIns.id}`, admin, { name: 'x', version: 99 })).status, 409);
  });

  test('draft contract: reference, no commitment, no payments; validation; roles; idempotent', async () => {
    const ctx = await setup();
    const res = await contract(ctx);
    assert.equal(res.status, 201);
    const sc = res.body.subcontract;
    assert.equal(sc.ref, `SC-${ctx.project.id}-001`);
    assert.deepEqual([sc.status, sc.committed_value, sc.due, sc.payment_status], ['draft', 0, 0, 'not_applicable']);
    assert.equal((await contract(ctx)).body.subcontract.ref, `SC-${ctx.project.id}-002`);
    const list = (await api('get', ctx.base, ctx.admin)).body;
    assert.deepEqual([list.summary.commitments, list.summary.paid, list.summary.outstanding], [0, 0, 0], 'drafts are not commitments');
    assert.equal((await pay(ctx, ctx.accountant, sc.id, { payment_type: 'advance', amount: 100 })).status, 422);
    for (const bad of [{ contract_value: 0 }, { contract_value: -1 }, { contract_value: 'x' }, { contract_value: '' }, { vendor_id: 99999999 }, { vendor_id: 'x' }, { planned_start: '2026-05-10', planned_end: '2026-05-01' }, { phase_id: 99999999 }]) {
      assert.equal((await contract(ctx, bad)).status, 400, JSON.stringify(bad));
    }
    assert.equal((await contract(ctx, {}, ctx.engineer)).status, 403);
    assert.equal((await contract(ctx, {}, ctx.accountant)).status, 403);
    assert.equal((await api('get', ctx.base, ctx.engineer)).status, 403, 'engineers see no contract values');
    assert.equal((await api('get', ctx.base, ctx.client)).status, 403);
    const key = { 'Idempotency-Key': 'sub-create-key-1' };
    assert.equal((await api('post', ctx.base, ctx.pm, { vendor_id: ctx.vendor.id, contract_value: 10, scope: 's' }, key)).status, 201);
    assert.equal((await api('post', ctx.base, ctx.pm, { vendor_id: ctx.vendor.id, contract_value: 10, scope: 's' }, key)).status, 200);
    assert.equal((await api('get', ctx.base, ctx.admin)).body.subcontracts.length, 3);
    const linked = await contract(ctx, { phase_id: ctx.phases[0].id });
    assert.equal(linked.body.subcontract.phase_name, ctx.phases[0].name);
    const other = await makeProject(ctx.admin, { budget: 1 });
    assert.equal((await contract(ctx, { phase_id: other.phases[0].id })).status, 400, 'phase of another project');
    // edit draft: value editable; edits are traced
    const up = await api('patch', `${ctx.base}/${sc.id}`, ctx.pm, { contract_value: 60000, scope: 'Wiring, fixtures and DB panel', version: sc.version });
    assert.equal(up.body.subcontract.contract_value, 60000);
    assert.equal((await api('patch', `${ctx.base}/${sc.id}`, ctx.pm, { scope: 'x', version: sc.version })).status, 409, 'stale version');
    const detail = (await api('get', `${ctx.base}/${sc.id}`, ctx.admin)).body;
    assert.ok(detail.history.some((h) => h.event === 'updated' && h.detail.contract_value.from === 50000 && h.detail.contract_value.to === 60000));
  });

  test('execution gate: insurance missing/expired blocks with a clear reason; valid insurance executes with who/when', async () => {
    const ctx = await setup();
    const noIns = (await api('post', '/vendors', ctx.admin, vendorBody({ insurance_expiry: '' }))).body.vendor;
    const expired = (await api('post', '/vendors', ctx.admin, vendorBody({ insurance_expiry: today(-1) }))).body.vendor;
    let res = await contract(ctx, { vendor_id: noIns.id, execute_now: true });
    assert.equal(res.status, 422);
    assert.equal(res.body.code, 'INSURANCE_MISSING');
    assert.match(res.body.message, /insurance/i);
    res = await contract(ctx, { vendor_id: expired.id, execute_now: true });
    assert.equal(res.body.code, 'INSURANCE_EXPIRED');
    assert.equal((await api('get', ctx.base, ctx.admin)).body.subcontracts.length, 0, 'a failed execute-now creates nothing');
    const draft = (await contract(ctx, { vendor_id: expired.id })).body.subcontract;
    assert.equal((await api('post', `${ctx.base}/${draft.id}/execute`, ctx.pm)).status, 422);
    await api('patch', `/vendors/${expired.id}`, ctx.admin, { insurance_expiry: today(90) });
    const ok = await api('post', `${ctx.base}/${draft.id}/execute`, ctx.pm);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.subcontract.status, 'executed');
    assert.equal(ok.body.subcontract.executed_by_name !== null, true);
    assert.ok(ok.body.subcontract.executed_at);
    assert.equal(ok.body.subcontract.insurance_expiry_at_execution, today(90));
    assert.equal((await api('post', `${ctx.base}/${draft.id}/execute`, ctx.pm)).status, 409, 'already executed');
    assert.equal((await api('post', `${ctx.base}/${draft.id}/execute`, ctx.engineer)).status, 403);
    // inactive vendor cannot be executed
    const d2 = (await contract(ctx)).body.subcontract;
    await api('patch', `/vendors/${ctx.vendor.id}`, ctx.admin, { status: 'inactive' });
    assert.equal((await api('post', `${ctx.base}/${d2.id}/execute`, ctx.pm)).body.code, 'VENDOR_INACTIVE');
    // executed contracts are locked on value and vendor but keep schedule edits, traced
    const e = ok.body.subcontract;
    assert.equal((await api('patch', `${ctx.base}/${e.id}`, ctx.pm, { contract_value: 1 })).body.code, 'CONTRACT_LOCKED');
    assert.equal((await api('patch', `${ctx.base}/${e.id}`, ctx.pm, { vendor_id: noIns.id })).status, 422);
    assert.equal((await api('patch', `${ctx.base}/${e.id}`, ctx.pm, { planned_end: today(40), planned_start: today(1) })).status, 200);
    assert.ok((await api('get', `${ctx.base}/${e.id}`, ctx.admin)).body.history.some((h) => h.event === 'executed'));
  });

  test('Workflow 7: 50,000 contract, 10,000 advance, 20,000 partial, due 20,000, final -> 0; exactly one ledger entry each', async () => {
    const ctx = await setup();
    const sc = (await contract(ctx, { execute_now: true })).body.subcontract;
    assert.equal(sc.status, 'executed');
    assert.deepEqual([sc.committed_value, sc.due, sc.payment_status], [50000, 50000, 'unpaid']);
    assert.equal((await pay(ctx, ctx.pm, sc.id, { payment_type: 'advance', amount: 100 })).status, 403, 'managers do not pay');
    assert.equal((await pay(ctx, ctx.engineer, sc.id, { payment_type: 'advance', amount: 100 })).status, 403);
    assert.equal((await pay(ctx, ctx.accountant, sc.id, { payment_type: 'advance', amount: 0 })).status, 400);
    assert.equal((await pay(ctx, ctx.accountant, sc.id, { payment_type: 'advance', amount: 50000.01 })).status, 422, 'above the contract');
    assert.equal((await pay(ctx, ctx.accountant, sc.id, { payment_type: 'advance', amount: 10, paid_on: today(3) })).status, 400);
    assert.equal((await pay(ctx, ctx.accountant, sc.id, { payment_type: 'advance', amount: 10, payment_mode: 'Gold' })).status, 400);
    const a = await pay(ctx, ctx.accountant, sc.id, { payment_type: 'advance', amount: 10000, reference: 'ADV-1' }, 'sc-pay-key-0001');
    assert.equal(a.status, 201);
    assert.equal((await pay(ctx, ctx.accountant, sc.id, { payment_type: 'advance', amount: 10000, reference: 'ADV-1' }, 'sc-pay-key-0001')).status, 200, 'double click');
    const p = await pay(ctx, ctx.admin, sc.id, { payment_type: 'partial', amount: 20000 });
    assert.deepEqual([p.body.subcontract.paid_total, p.body.subcontract.due, p.body.subcontract.payment_status], [30000, 20000, 'partial']);
    assert.equal((await pay(ctx, ctx.admin, sc.id, { payment_type: 'partial', amount: 20000.01 })).status, 422);
    const f = await pay(ctx, ctx.accountant, sc.id, { payment_type: 'final', amount: 1 });
    assert.deepEqual([f.body.subcontract.paid_total, f.body.subcontract.due, f.body.subcontract.payment_status], [50000, 0, 'paid']);
    assert.equal((await pay(ctx, ctx.accountant, sc.id, { payment_type: 'final' })).status, 422);
    assert.equal((await pay(ctx, ctx.accountant, sc.id, { payment_type: 'partial', amount: 1 })).status, 422);
    const rows = await ledger(ctx.project.id);
    assert.deepEqual(rows.map((r) => [r.entry_type, r.category, r.amount]), [['expense', 'subcontractor', '10000.00'], ['expense', 'subcontractor', '20000.00'], ['expense', 'subcontractor', '20000.00']]);
    assert.equal(new Set(rows.map((r) => r.voucher_no)).size, 3);
    const list = (await api('get', ctx.base, ctx.accountant)).body;
    assert.deepEqual([list.summary.commitments, list.summary.paid, list.summary.outstanding], [50000, 50000, 0], 'commitment and payment are not counted twice');
    const history = (await api('get', `${ctx.base}/${sc.id}/payments`, ctx.accountant)).body;
    assert.equal(history.payments.length, 3);
    // concurrent payments cannot exceed the contract
    const c2 = (await contract(ctx, { execute_now: true, contract_value: 1000 })).body.subcontract;
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => pay(ctx, ctx.accountant, c2.id, { payment_type: 'partial', amount: 400 })));
    assert.equal(results.filter((r) => r.status === 201).length, 2);
    assert.equal((await api('get', `${ctx.base}/${c2.id}`, ctx.admin)).body.subcontract.due, 200);
  });

  test('lifecycle: separate from payment status; closing needs zero due; closed is final; nothing is deletable', async () => {
    const ctx = await setup();
    const sc = (await contract(ctx, { execute_now: true, contract_value: 1000 })).body.subcontract;
    const move = (to, user = ctx.pm) => api('post', `${ctx.base}/${sc.id}/status`, user, { status: to });
    assert.equal((await move('completed')).status, 409, 'cannot skip In Progress');
    assert.equal((await move('draft')).status, 409);
    assert.equal((await move('bogus')).status, 400);
    assert.equal((await move('in_progress', ctx.engineer)).status, 403);
    assert.equal((await move('in_progress')).body.subcontract.status, 'in_progress');
    await pay(ctx, ctx.accountant, sc.id, { payment_type: 'advance', amount: 1000 });
    assert.equal((await api('get', `${ctx.base}/${sc.id}`, ctx.admin)).body.subcontract.status, 'in_progress', 'fully paid is not completed');
    const done = await move('completed');
    assert.deepEqual([done.body.subcontract.status, done.body.subcontract.payment_status], ['completed', 'paid']);
    const sc2 = (await contract(ctx, { execute_now: true, contract_value: 1000 })).body.subcontract;
    await api('post', `${ctx.base}/${sc2.id}/status`, ctx.pm, { status: 'in_progress' });
    await api('post', `${ctx.base}/${sc2.id}/status`, ctx.pm, { status: 'completed' });
    await pay(ctx, ctx.accountant, sc2.id, { payment_type: 'partial', amount: 400 });
    const blocked = await api('post', `${ctx.base}/${sc2.id}/status`, ctx.pm, { status: 'closed' });
    assert.equal(blocked.status, 422, 'completed contract may still owe money, and cannot close with a due');
    assert.equal(blocked.body.code, 'DUE_OUTSTANDING');
    await pay(ctx, ctx.accountant, sc2.id, { payment_type: 'final' }, 'sc-final-key-001');
    assert.equal((await api('post', `${ctx.base}/${sc2.id}/status`, ctx.pm, { status: 'closed' })).body.subcontract.status, 'closed');
    assert.equal((await pay(ctx, ctx.accountant, sc2.id, { payment_type: 'advance', amount: 1 })).status, 422);
    assert.equal((await api('patch', `${ctx.base}/${sc2.id}`, ctx.pm, { scope: 'x' })).status, 409);
    assert.equal((await api('delete', `${ctx.base}/${sc2.id}`, ctx.admin)).status, 404, 'there is no delete');
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM subcontract_payments WHERE subcontract_id = $1', [sc2.id])).rows[0].n, 2);
  });

  test('contract document: private, validated, served through the API only', async () => {
    const ctx = await setup();
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
    const form = (user, buf) => request(app).post(`/api${ctx.base}`).set(bearer(user)).field('vendor_id', String(ctx.vendor.id)).field('contract_value', '5000').field('scope', 'Docs').attach('files', buf, 'contract.pdf');
    const ok = await form(ctx.pm, pdf);
    assert.equal(ok.status, 201);
    assert.equal(ok.body.subcontract.document.name, 'contract.pdf');
    assert.equal(/storage|key|\/tmp|uploads/i.test(JSON.stringify(ok.body)), false, 'no storage path in responses');
    assert.equal((await api('get', `${ctx.base}/${ok.body.subcontract.id}/document`, ctx.accountant)).status, 200);
    assert.equal((await api('get', `${ctx.base}/${ok.body.subcontract.id}/document`, ctx.engineer)).status, 403);
    assert.equal((await request(app).get(`/api${ctx.base}/${ok.body.subcontract.id}/document`)).status, 401);
    assert.equal((await form(ctx.pm, Buffer.from('MZ not a pdf'))).status, 400, 'content is checked, not just the extension');
  });
});
