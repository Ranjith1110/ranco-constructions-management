import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { usageCost } from '../services/assetCost.js';
import { cleanup, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';
import { today } from '../services/projectValidation.js';

after(async () => {
  await cleanup();
  await closePool();
});

test('cost rules are deterministic: owned, hourly rental with overtime, day rental, fixed, fuel included', () => {
  assert.deepEqual(usageCost({ ownership: 'owned' }, { hours: 10, fuelCost: 1000 }), { overtime_hours: 0, rental_cost: 0, fuel_charge: 1000, total_cost: 1000 });
  const hourly = { ownership: 'rented', rental_unit: 'hour', rental_rate: 500, included_hours: 8, overtime_rate: 700, fuel_included: false };
  assert.deepEqual(usageCost(hourly, { hours: 10, fuelCost: 300 }), { overtime_hours: 2, rental_cost: 5400, fuel_charge: 300, total_cost: 5700 });
  assert.equal(usageCost({ ...hourly, overtime_rate: null }, { hours: 10, fuelCost: 0 }).rental_cost, 5000, 'overtime defaults to the normal rate');
  assert.equal(usageCost({ ...hourly, included_hours: null }, { hours: 9.5, fuelCost: 0 }).rental_cost, 4750);
  assert.equal(usageCost({ ...hourly, fuel_included: true }, { hours: 8, fuelCost: 999 }).fuel_charge, 0, 'included fuel is not charged twice');
  assert.equal(usageCost(hourly, { hours: 0, fuelCost: 0 }).total_cost, 0);
  const daily = { ownership: 'rented', rental_unit: 'day', rental_rate: 4000, included_hours: 8, overtime_rate: 300 };
  assert.equal(usageCost(daily, { hours: 8, fuelCost: 0 }).rental_cost, 4000);
  assert.equal(usageCost(daily, { hours: 10, fuelCost: 0 }).rental_cost, 4600);
  assert.equal(usageCost(daily, { hours: 0, fuelCost: 0 }).rental_cost, 0, 'no work, no day charge');
  assert.equal(usageCost({ ownership: 'leased', rental_unit: 'fixed', rental_rate: 90000 }, { hours: 8, fuelCost: 0 }).rental_cost, 0, 'fixed rentals are not charged per usage');
  assert.equal(usageCost({ ownership: 'rented', rental_unit: 'hour', rental_rate: 0.1 }, { hours: 0.07, fuelCost: 0 }).rental_cost, 0.01, 'integer paise, no float drift');
});

let seq = 0;
const assetBody = (extra = {}) => ({ name: `${TEST_PREFIX} Excavator ${(seq += 1)}`, ownership: 'owned', make: 'JCB', model: '3DX', registration_no: `TN-${Date.now()}-${seq}`, purchase_value: 2500000, hour_meter: 1200, ...extra });
const setup = async (extra = {}) => {
  const staff = await makeStaff();
  const { project, phases } = await makeProject(staff.admin, { budget: 1000000, site_engineer_id: staff.engineer.id, ...extra });
  return { ...staff, project, phases };
};
const mkAsset = async (ctx, extra) => (await api('post', '/assets', ctx.pm, assetBody(extra))).body.asset;
const deploy = (ctx, asset, extra = {}, user = ctx.pm) => api('post', `/assets/${asset.id}/deploy`, user, { project_id: ctx.project.id, deployed_on: today(-10), ...extra });
const logUsage = (ctx, asset, extra = {}, user = ctx.engineer) => api('post', '/assets/usage', user, { project_id: ctx.project.id, asset_id: asset.id, usage_date: today(-1), operator_name: 'Ramesh', hours_worked: 8, ...extra });
const ledger = async (projectId) => (await pool.query("SELECT entry_type, category, amount FROM project_finance WHERE project_id = $1 AND source_module = 'asset_posting' ORDER BY id", [projectId])).rows;

describe('assets (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('register: unique generated code, validation, duplicate registration, roles, search/filter, no delete', async () => {
    const ctx = await setup();
    const body = assetBody();
    const created = await api('post', '/assets', ctx.pm, body);
    assert.equal(created.status, 201);
    assert.match(created.body.asset.asset_code, /^AST-\d{4,}$/);
    assert.equal(created.body.asset.status, 'available');
    assert.notEqual((await mkAsset(ctx)).asset_code, created.body.asset.asset_code);
    assert.equal((await api('post', '/assets', ctx.admin, { ...body, registration_no: body.registration_no.toLowerCase() })).status, 409, 'duplicate registration');
    for (const bad of [{ name: '' }, { ownership: 'stolen' }, { purchase_value: -1 }, { purchase_value: 'x' }, { ownership: 'rented' }, { ownership: 'rented', rental_rate: 100 }, { included_hours: 30 }, { hour_meter: -4 }]) {
      assert.equal((await api('post', '/assets', ctx.admin, assetBody(bad))).status, 400, JSON.stringify(bad));
    }
    assert.equal((await api('post', '/assets', ctx.engineer, assetBody())).status, 403);
    assert.equal((await api('post', '/assets', ctx.accountant, assetBody())).status, 403);
    assert.equal((await api('post', '/assets', ctx.client, assetBody())).status, 403);
    const eng = await api('get', '/assets', ctx.engineer);
    assert.equal(eng.status, 200);
    assert.equal(eng.body.assets.find((a) => a.id === created.body.asset.id).purchase_value, undefined, 'engineers do not see purchase values');
    assert.equal((await api('get', `/assets?search=${encodeURIComponent(body.registration_no)}`, ctx.admin)).body.assets.length, 1);
    assert.equal((await api('get', '/assets?status=bogus', ctx.admin)).status, 400);
    const rented = await api('post', '/assets', ctx.pm, assetBody({ ownership: 'rented', rental_rate: 500, rental_unit: 'hour', included_hours: 8, overtime_rate: 700, registration_no: '' }));
    assert.equal(rented.status, 201);
    assert.equal((await api('get', '/assets?ownership=rented', ctx.admin)).body.assets.every((a) => a.ownership === 'rented'), true);
    assert.equal((await api('delete', `/assets/${created.body.asset.id}`, ctx.admin)).status, 404, 'there is no hard delete');
    assert.equal((await api('patch', `/assets/${created.body.asset.id}`, ctx.pm, { hour_meter: 10 })).status, 422, 'meter cannot be reduced');
    assert.equal((await api('patch', `/assets/${created.body.asset.id}`, ctx.pm, { status: 'inactive' })).body.asset.status, 'inactive');
    assert.equal((await deploy(ctx, created.body.asset)).status, 409, 'inactive assets cannot be deployed');
    assert.equal((await api('patch', `/assets/${created.body.asset.id}`, ctx.pm, { status: 'retired' })).status, 200);
    assert.equal((await api('patch', `/assets/${created.body.asset.id}`, ctx.pm, { name: 'x' })).status, 409, 'retired is final');
  });

  test('deployment: one active deployment per asset, history kept, project equipment mirrors it, return closes it', async () => {
    const ctx = await setup();
    const other = await makeProject(ctx.admin, { budget: 1 });
    const asset = await mkAsset(ctx);
    assert.equal((await deploy(ctx, asset, {}, ctx.engineer)).status, 403);
    assert.equal((await deploy(ctx, asset, { initial_meter: 5 })).status, 422, 'below the latest reading');
    assert.equal((await deploy(ctx, asset, { expected_return: today(-20) })).status, 400);
    assert.equal((await api('post', `/assets/${asset.id}/deploy`, ctx.pm, { project_id: 99999999 })).status, 404);
    const dep = await deploy(ctx, asset, { initial_meter: 1200, expected_return: today(30) });
    assert.equal(dep.status, 201);
    assert.equal((await api('get', `/assets/${asset.id}`, ctx.admin)).body.asset.status, 'deployed');
    const again = await api('post', `/assets/${asset.id}/deploy`, ctx.admin, { project_id: other.project.id });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'ALREADY_DEPLOYED');
    const racer = await mkAsset(ctx);
    const results = await Promise.all([ctx.project.id, other.project.id, ctx.project.id].map((project_id) => api('post', `/assets/${racer.id}/deploy`, ctx.admin, { project_id, deployed_on: today(-1) })));
    assert.equal(results.filter((r) => r.status === 201).length, 1, 'concurrent deploys: exactly one wins');
    const eq = (await api('get', `/projects/${ctx.project.id}/equipment`, ctx.engineer)).body;
    assert.equal(eq.equipment.some((e) => e.asset_id === asset.id), true);
    assert.equal(eq.summary, null, 'engineers see no money');
    assert.equal((await api('get', `/projects/${other.project.id}/equipment`, ctx.admin)).body.equipment.some((e) => e.asset_id === asset.id), false, 'unrelated equipment is not listed');
    // usage logged, then return before that date is refused; a proper return closes the deployment
    await logUsage(ctx, asset, { usage_date: today(-1) });
    assert.equal((await api('post', `/assets/${asset.id}/return`, ctx.pm, { returned_on: today(-3) })).body.code, 'USAGE_AFTER_RETURN');
    assert.equal((await api('post', `/assets/${asset.id}/return`, ctx.pm, { returned_on: today(0), return_meter: 1100 })).status, 422);
    const ret = await api('post', `/assets/${asset.id}/return`, ctx.pm, { returned_on: today(0), return_meter: 1230.5 });
    assert.equal(ret.status, 200);
    assert.equal(ret.body.asset.status, 'available');
    assert.equal(ret.body.asset.hour_meter, 1230.5);
    assert.equal((await api('post', `/assets/${asset.id}/return`, ctx.pm, {})).status, 409);
    const detail = (await api('get', `/assets/${asset.id}`, ctx.admin)).body;
    assert.equal(detail.deployments[0].status, 'returned');
    assert.equal((await api('get', `/projects/${ctx.project.id}/equipment`, ctx.admin)).body.returned.length >= 1, true);
    assert.equal((await api('get', '/assets/usage?asset_id=' + asset.id, ctx.admin)).body.usage.length, 1, 'usage survives the return');
    assert.equal((await deploy({ ...ctx, project: other.project }, asset, { deployed_on: today(1) }, ctx.admin)).status, 201, 'available again');
  });

  test('usage: validation, deployment window, duplicates, meter hours, variance reason, phase ownership, roles', async () => {
    const ctx = await setup();
    const asset = await mkAsset(ctx);
    assert.equal((await logUsage(ctx, asset)).status, 422, 'not deployed yet');
    await deploy(ctx, asset, { deployed_on: today(-5) });
    assert.equal((await logUsage(ctx, asset, { usage_date: today(-8) })).status, 422, 'before the deployment');
    assert.equal((await logUsage(ctx, asset, { usage_date: today(2) })).status, 400, 'future');
    for (const bad of [{ hours_worked: -1 }, { hours_worked: 25 }, { idle_hours: -1 }, { breakdown_hours: 'x' }, { fuel_litres: -2 }, { fuel_cost: -5 }, { meter_start: 10 }, { meter_start: 20, meter_end: 10 }, { hours_worked: '' }, { usage_date: 'soon' }]) {
      assert.equal((await logUsage(ctx, asset, bad)).status, 400, JSON.stringify(bad));
    }
    assert.equal((await logUsage(ctx, asset, { phase_id: 99999999 })).status, 400);
    const foreign = await makeProject(ctx.admin, { budget: 1 });
    assert.equal((await logUsage(ctx, asset, { phase_id: foreign.phases[0].id })).status, 400, 'phase of another project');
    const meter = await logUsage(ctx, asset, { usage_date: today(-2), meter_start: 1250.5, meter_end: 1258.5, hours_worked: '' });
    assert.equal(meter.status, 201);
    assert.deepEqual([meter.body.usage.hours_worked, meter.body.usage.meter_hours, meter.body.usage.status], [8, 8, 'pending']);
    const diff = await logUsage(ctx, asset, { usage_date: today(-3), meter_start: 1000, meter_end: 1008, hours_worked: 6 });
    assert.equal(diff.status, 400);
    assert.equal(diff.body.code, 'VARIANCE_REASON');
    assert.equal((await logUsage(ctx, asset, { usage_date: today(-3), meter_start: 1000, meter_end: 1008, hours_worked: 6, variance_reason: 'Two hours on a bucket-only job', idle_hours: 2 })).status, 201);
    const ok = await logUsage(ctx, asset, { phase_id: ctx.phases[0].id });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.usage.phase_name, ctx.phases[0].name);
    assert.equal(ok.body.usage.total_cost, undefined, 'engineers do not see costs');
    assert.equal((await logUsage(ctx, asset)).body.code, 'DUPLICATE_USAGE');
    const key = { 'Idempotency-Key': 'usage-key-0001' };
    const a = await api('post', '/assets/usage', ctx.pm, { project_id: ctx.project.id, asset_id: asset.id, usage_date: today(-4), hours_worked: 5 }, key);
    const b = await api('post', '/assets/usage', ctx.pm, { project_id: ctx.project.id, asset_id: asset.id, usage_date: today(-4), hours_worked: 5 }, key);
    assert.deepEqual([a.status, b.status], [201, 200]);
    assert.equal((await logUsage(ctx, asset, { usage_date: today(-6) }, ctx.otherEngineer)).status, 404, 'engineer of another project');
    assert.equal((await logUsage(ctx, asset, { usage_date: today(-6) }, ctx.accountant)).status, 403);
    // shared record: visible centrally and in the project
    assert.equal((await api('get', `/assets/usage?project_id=${ctx.project.id}`, ctx.engineer)).body.usage.length >= 4, true);
    assert.equal((await api('get', `/assets/usage?asset_id=${asset.id}&status=pending`, ctx.admin)).body.usage.length >= 4, true);
    assert.equal((await api('get', `/assets/usage?project_id=${foreign.project.id}`, ctx.engineer)).status, 404);
    // pending edit goes back to pending; engineers cannot edit others' logs
    const edit = await api('patch', `/assets/usage/${ok.body.usage.id}`, ctx.engineer, { hours_worked: 7, fuel_litres: 40 });
    assert.deepEqual([edit.status, edit.body.usage.hours_worked, edit.body.usage.status], [200, 7, 'pending']);
    assert.equal((await api('patch', `/assets/usage/${a.body.usage.id}`, ctx.engineer, { hours_worked: 7.5 })).status, 403);
  });

  test('approval: only admin/PM; reject needs a reason; approve once; cost only from approved; meter never goes backwards', async () => {
    const ctx = await setup();
    const asset = await mkAsset(ctx, { hour_meter: 100 });
    await deploy(ctx, asset, { initial_meter: 100 });
    const u1 = (await logUsage(ctx, asset, { usage_date: today(-1), meter_start: 100, meter_end: 108, hours_worked: 8, fuel_litres: 80, fuel_cost: 7000 })).body.usage;
    const u2 = (await logUsage(ctx, asset, { usage_date: today(-3), meter_start: 50, meter_end: 58, hours_worked: 8, fuel_cost: 1000 })).body.usage;
    assert.equal((await api('post', `/assets/usage/${u1.id}/approve`, ctx.engineer)).status, 403);
    assert.equal((await api('post', `/assets/usage/${u1.id}/approve`, ctx.accountant)).status, 403);
    assert.equal((await api('post', `/assets/usage/${u1.id}/reject`, ctx.pm, {})).status, 400, 'reason required');
    let costs = (await api('get', `/assets/costs?project_id=${ctx.project.id}`, ctx.accountant)).body;
    assert.equal(costs.totals.total_cost, 0, 'pending usage is not cost');
    const rej = await api('post', `/assets/usage/${u2.id}/reject`, ctx.pm, { reason: 'Wrong date' });
    assert.deepEqual([rej.body.usage.status, rej.body.usage.rejection_reason], ['rejected', 'Wrong date']);
    assert.equal((await api('post', `/assets/usage/${u2.id}/approve`, ctx.pm)).status, 409, 'already reviewed');
    const ok = await api('post', `/assets/usage/${u1.id}/approve`, ctx.pm);
    assert.equal(ok.status, 200);
    assert.deepEqual([ok.body.usage.status, ok.body.usage.total_cost, ok.body.usage.fuel_charge, ok.body.usage.rental_cost], ['approved', 7000, 7000, 0]);
    assert.equal((await api('post', `/assets/usage/${u1.id}/approve`, ctx.admin)).status, 409, 'no double approval');
    assert.equal((await api('patch', `/assets/usage/${u1.id}`, ctx.pm, { hours_worked: 1 })).status, 409, 'approved logs are final');
    assert.equal((await api('get', `/assets/${asset.id}`, ctx.admin)).body.asset.hour_meter, 108);
    // a back-dated approved log never lowers the authoritative meter
    const u3 = (await logUsage(ctx, asset, { usage_date: today(-5), meter_start: 20, meter_end: 28, hours_worked: 8 })).body.usage;
    await api('post', `/assets/usage/${u3.id}/approve`, ctx.pm);
    assert.equal((await api('get', `/assets/${asset.id}`, ctx.admin)).body.asset.hour_meter, 108);
    // a rejected day can be logged again
    assert.equal((await logUsage(ctx, asset, { usage_date: today(-3), hours_worked: 8, fuel_cost: 1000 })).status, 201);
    costs = (await api('get', `/assets/costs?project_id=${ctx.project.id}`, ctx.accountant)).body;
    assert.deepEqual([costs.totals.total_cost, costs.totals.unposted_amount, costs.totals.posted_amount], [7000, 7000, 0]);
    assert.equal((await api('get', `/assets/costs?project_id=${ctx.project.id}`, ctx.engineer)).status, 403);
  });

  test('rented equipment: hourly rate, included hours, overtime and included fuel are applied from the deployment snapshot', async () => {
    const ctx = await setup();
    const asset = await mkAsset(ctx, { ownership: 'rented', rental_rate: 500, rental_unit: 'hour', included_hours: 8, overtime_rate: 700, fuel_included: true, registration_no: '' });
    await deploy(ctx, asset);
    const u = (await logUsage(ctx, asset, { hours_worked: 10, fuel_litres: 60, fuel_cost: 6000 })).body.usage;
    const done = (await api('post', `/assets/usage/${u.id}/approve`, ctx.pm)).body.usage;
    assert.deepEqual([done.overtime_hours, done.rental_cost, done.fuel_charge, done.total_cost, done.fuel_included], [2, 5400, 0, 5400, true]);
    assert.equal(done.fuel_litres, 60, 'fuel consumption is still kept');
    // changing the asset's terms later does not change the past or the deployment
    await api('patch', `/assets/${asset.id}`, ctx.pm, { rental_rate: 9999 });
    const again = (await api('get', `/assets/usage?asset_id=${asset.id}`, ctx.admin)).body.usage[0];
    assert.equal(again.total_cost, 5400);
  });

  test('maintenance: linked to usage breakdown once, status drives availability, cost only when completed, no automatic expense', async () => {
    const ctx = await setup();
    const asset = await mkAsset(ctx);
    await deploy(ctx, asset);
    const clean = (await logUsage(ctx, asset, { usage_date: today(-2) })).body.usage;
    const broke = (await logUsage(ctx, asset, { usage_date: today(-1), breakdown_hours: 3, remarks: 'Hydraulic leak' })).body.usage;
    assert.equal((await api('post', '/assets/maintenance', ctx.engineer, { usage_id: clean.id })).status, 400, 'no breakdown time');
    const m = await api('post', '/assets/maintenance', ctx.engineer, { usage_id: broke.id, issue: 'Hydraulic leak', service_provider: 'Hydro Works', estimated_cost: 8000 });
    assert.equal(m.status, 201);
    assert.deepEqual([m.body.maintenance.project_id, m.body.maintenance.asset_id, m.body.maintenance.maintenance_type, m.body.maintenance.status], [ctx.project.id, asset.id, 'breakdown', 'scheduled']);
    assert.equal(m.body.maintenance.estimated_cost, undefined, 'engineers do not see costs');
    assert.equal((await api('post', '/assets/maintenance', ctx.pm, { usage_id: broke.id })).body.code, 'DUPLICATE_MAINTENANCE');
    assert.equal((await api('post', '/assets/maintenance', ctx.engineer, { asset_id: asset.id, maintenance_type: 'service' })).status, 403, 'engineers only report usage breakdowns');
    assert.equal((await api('post', '/assets/maintenance', ctx.pm, { asset_id: asset.id, maintenance_type: 'warp' })).status, 400);
    assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM project_finance WHERE project_id = $1", [ctx.project.id])).rows[0].n, 0, 'reporting a breakdown creates no expense');
    const id = m.body.maintenance.id;
    assert.equal((await api('patch', `/assets/maintenance/${id}`, ctx.engineer, { status: 'in_progress' })).status, 403);
    assert.equal((await api('patch', `/assets/maintenance/${id}`, ctx.pm, { status: 'in_progress' })).body.maintenance.status, 'in_progress');
    assert.equal((await api('get', `/assets/${asset.id}`, ctx.admin)).body.asset.status, 'maintenance');
    const other = await makeProject(ctx.admin, { budget: 1 });
    await api('post', `/assets/${asset.id}/return`, ctx.pm, { returned_on: today(0) });
    assert.equal((await api('post', `/assets/${asset.id}/deploy`, ctx.admin, { project_id: other.project.id })).body.code, 'NOT_AVAILABLE', 'under maintenance cannot be deployed');
    assert.equal((await api('patch', `/assets/maintenance/${id}`, ctx.pm, { status: 'completed' })).status, 400, 'actual cost needed');
    assert.equal((await api('patch', `/assets/maintenance/${id}`, ctx.pm, { status: 'scheduled' })).status, 409, 'cannot go backwards');
    const done = await api('patch', `/assets/maintenance/${id}`, ctx.pm, { status: 'completed', actual_cost: 9500, meter_reading: 1300 });
    assert.deepEqual([done.body.maintenance.status, done.body.maintenance.actual_cost], ['completed', 9500]);
    const detail = (await api('get', `/assets/${asset.id}`, ctx.admin)).body;
    assert.deepEqual([detail.asset.status, detail.asset.hour_meter], ['available', 1300]);
    assert.equal(detail.maintenance.length, 1, 'visible in the asset history');
    assert.equal((await api('get', `/assets/maintenance?project_id=${ctx.project.id}`, ctx.engineer)).body.maintenance.length, 1, 'visible in the project context');
    assert.equal((await api('patch', `/assets/maintenance/${id}`, ctx.pm, { notes: 'x' })).status, 409, 'completed is final');
    const costs = (await api('get', `/assets/costs?project_id=${ctx.project.id}`, ctx.admin)).body;
    assert.equal(costs.totals.total_cost, 9500);
  });

  test('posting: approved unposted cost becomes exactly one finance DEBIT; no double posting; projects balance sheet source stays unique', async () => {
    const ctx = await setup();
    const asset = await mkAsset(ctx);
    await deploy(ctx, asset);
    const u1 = (await logUsage(ctx, asset, { usage_date: today(-2), fuel_cost: 4000 })).body.usage;
    const u2 = (await logUsage(ctx, asset, { usage_date: today(-1), fuel_cost: 3000 })).body.usage;
    await api('post', `/assets/usage/${u1.id}/approve`, ctx.pm);
    const post = (body = {}, user = ctx.accountant, key) => api('post', `/projects/${ctx.project.id}/equipment/post-costs`, user, { payment_mode: 'Bank Transfer', ...body }, key ? { 'Idempotency-Key': key } : {});
    assert.equal((await post({}, ctx.pm)).status, 403, 'managers do not pay');
    assert.equal((await post({}, ctx.engineer)).status, 403);
    assert.equal((await post({ payment_mode: 'Gold' })).status, 400);
    assert.equal((await post({ paid_on: today(3) })).status, 400);
    const r = await post({ reference: 'EQ-1' }, ctx.accountant, 'eq-post-key-0001');
    assert.equal(r.status, 201);
    assert.equal(r.body.amount, 4000);
    assert.equal((await post({ reference: 'EQ-1' }, ctx.accountant, 'eq-post-key-0001')).status, 200, 'retry');
    assert.equal((await post()).body.code, 'NOTHING_TO_POST', 'pending usage is not postable, already-posted is not postable twice');
    assert.deepEqual(await ledger(ctx.project.id), [{ entry_type: 'expense', category: 'equipment', amount: '4000.00' }]);
    await api('post', `/assets/usage/${u2.id}/approve`, ctx.pm);
    let costs = (await api('get', `/assets/costs?project_id=${ctx.project.id}`, ctx.admin)).body.totals;
    assert.deepEqual([costs.total_cost, costs.posted_amount, costs.unposted_amount], [7000, 4000, 3000]);
    const results = await Promise.all([1, 2, 3].map(() => post({}, ctx.accountant)));
    assert.equal(results.filter((x) => x.status === 201).length, 1, 'concurrent posts: only one wins');
    assert.deepEqual((await ledger(ctx.project.id)).map((x) => x.amount), ['4000.00', '3000.00']);
    costs = (await api('get', `/assets/costs?project_id=${ctx.project.id}`, ctx.admin)).body.totals;
    assert.deepEqual([costs.posted_amount, costs.unposted_amount], [7000, 0]);
    const eq = (await api('get', `/projects/${ctx.project.id}/equipment`, ctx.admin)).body;
    assert.deepEqual([eq.summary.total_cost, eq.summary.posted_amount, eq.summary.unposted_amount], [7000, 7000, 0]);
    // returning the asset never removes historical equipment cost from the project
    await api('post', `/assets/${asset.id}/return`, ctx.pm, { returned_on: today(0) });
    assert.equal((await api('get', `/projects/${ctx.project.id}/equipment`, ctx.admin)).body.summary.total_cost, 7000);
  });
});
