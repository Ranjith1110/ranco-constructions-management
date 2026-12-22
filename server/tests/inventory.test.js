import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { initSchema } from '../models/initSchema.js';
import { today } from '../services/projectValidation.js';
import { cleanup, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';

after(async () => { await cleanup(); await closePool(); });

const U = TEST_PREFIX.toUpperCase();
let seq = 0;
const uid = () => `${Date.now().toString(36)}${(seq += 1)}${Math.random().toString(36).slice(2, 6)}`;
const key = () => `key-${uid()}`.padEnd(12, '0');
const inv = (method, path, user, body, k) => api(method, `/inventory${path}`, user, body, k ? { 'Idempotency-Key': k } : {});
const level = async (materialId, locationId) => (await pool.query('SELECT on_hand::float8 AS on_hand, reserved::float8 AS reserved, stock_value::float8 AS value FROM stock_levels WHERE material_id = $1 AND location_id = $2', [materialId, locationId])).rows[0] ?? { on_hand: 0, reserved: 0, value: 0 };
const cashRows = async (projectId) => Number((await pool.query('SELECT COUNT(*)::int AS n FROM project_finance WHERE project_id = $1', [projectId])).rows[0].n);

const setup = async () => {
  const staff = await makeStaff();
  const { project, phases } = await makeProject(staff.admin, { budget: 1000000, site_engineer_id: staff.engineer.id });
  const vendorRec = (await api('post', '/vendors', staff.admin, { name: `${TEST_PREFIX} Vendor ${uid()}`, vendor_type: 'supplier', trade: 'Cement', phone: '9000000001', email: 'v@example.test', tax_id: '29ABCDE1234F1Z5', insurance_expiry: today(200) })).body.vendor;
  const base = `/procurement/${project.id}`;
  const q = (await api('post', `${base}/quotations`, staff.buyer, { vendor_id: vendorRec.id, valid_until: today(30), items: [{ description: 'Test Cement', unit: 'Bag', quantity: 150, unit_price: 400, tax_rate: 18 }] }, { 'Idempotency-Key': key() })).body.quotation;
  for (const a of ['submit', 'review']) await api('post', `${base}/quotations/${q.id}/${a}`, staff.buyer, {});
  await api('post', `${base}/quotations/${q.id}/approve`, staff.admin, {});
  const po = (await api('post', `${base}/quotations/${q.id}/convert`, staff.buyer, {})).body.purchase_order;
  const issuedPo = (await api('post', `${base}/purchase-orders/${po.id}/issue`, staff.buyer, {})).body.purchase_order;
  const material = (await inv('post', '/materials', staff.buyer, { code: `${U}-CEM-${uid()}`, name: `${TEST_PREFIX} Test Cement`, unit: 'Bag' })).body.material;
  const warehouse = (await inv('post', '/locations', staff.buyer, { code: `${U}-WH-${uid()}`, name: `${TEST_PREFIX} Central Warehouse` })).body.location;
  const poItem = (await inv('get', `/purchase-orders/${issuedPo.id}`, staff.buyer)).body.items[0];
  return { ...staff, project, phases, vendorRec, po: issuedPo, poItem, material, warehouse };
};
const grn = (ctx, items, extra = {}, user = ctx.buyer, k = key()) => inv('post', '/receipts', user, { location_id: ctx.warehouse.id, purchase_order_id: ctx.po.id, items, ...extra }, k);
const receive = (ctx, qty, unit_cost, extra = {}) => grn(ctx, [{ material_id: ctx.material.id, po_item_id: ctx.poItem.po_item_id, qty_received: qty, unit_cost }], extra);
const siteStore = async (ctx) => (await pool.query("SELECT id FROM inventory_locations WHERE kind = 'site_store' AND project_id = $1", [ctx.project.id])).rows[0]?.id;
const transfer = (ctx, body, user = ctx.admin, k = key()) => inv('post', '/transfers', user, { from_location_id: ctx.warehouse.id, to_project_id: ctx.project.id, items: [{ material_id: ctx.material.id, qty: 10 }], ...body }, k);
const act = (id, action, user, body = {}) => inv('post', `/transfers/${id}/${action}`, user, body);
const issueReq = (ctx, body = {}, user = ctx.admin, k = key()) => inv('post', '/issues', user, { location_id: body.location_id, project_id: ctx.project.id, items: [{ material_id: ctx.material.id, qty: 1 }], ...body }, k);
// Stock the warehouse, then move `qty` to the project's site store (dispatched and received).
const stockSite = async (ctx, qty, unit = 400) => {
  assert.equal((await receive(ctx, qty, unit)).status, 201);
  const t = (await transfer(ctx, { items: [{ material_id: ctx.material.id, qty }] })).body.transfer;
  assert.equal((await act(t.id, 'dispatch', ctx.admin)).status, 200);
  assert.equal((await act(t.id, 'receive', ctx.admin)).status, 200);
  return siteStore(ctx);
};

describe('inventory (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('migration is idempotent and seeds only reference data', async () => {
    await initSchema(); await initSchema();
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM units_of_measure')).rows[0].n, 12);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM material_categories WHERE name_key IN (\'consumables\', \'steel and reinforcement\')')).rows[0].n, 2);
  });

  test('material master: registration, duplicates, linking, history protection, deactivation, deletion', async () => {
    const ctx = await setup();
    const code = `${U}-M-${uid()}`;
    assert.equal((await inv('post', '/materials', ctx.engineer, { code, name: 'x', unit: 'Bag' })).status, 403);
    assert.equal((await inv('post', '/materials', ctx.client, { code, name: 'x', unit: 'Bag' })).status, 403);
    const product = (await api('post', '/products', ctx.admin, { name: `${TEST_PREFIX} Cement ${uid()}`, unit: 'Bag', default_price: 380 })).body.product;
    const stockBefore = (await pool.query('SELECT COUNT(*)::int AS n FROM stock_levels')).rows[0].n;
    const made = await inv('post', '/materials', ctx.buyer, { code: code.toLowerCase(), name: `${TEST_PREFIX} Steel`, unit: 'Kg', reorder_level: 5, product_id: product.id });
    assert.equal(made.status, 201);
    assert.equal(made.body.material.code, code.toUpperCase());
    assert.equal(made.body.material.product_id, product.id);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM stock_levels')).rows[0].n, stockBefore, 'creating a material or product creates no stock');
    assert.equal((await inv('post', '/materials', ctx.buyer, { code, name: 'dup', unit: 'Kg' })).status, 409);
    assert.equal((await inv('post', '/materials', ctx.buyer, { code: `${U}-Z-${uid()}`, name: 'bad unit', unit: 'Furlong' })).status, 400);
    const id = made.body.material.id;
    assert.equal((await inv('patch', `/materials/${id}`, ctx.pm, { name: `${TEST_PREFIX} Steel Bar`, version: 1 })).status, 200);
    assert.equal((await inv('patch', `/materials/${id}`, ctx.pm, { name: 'stale', version: 1 })).status, 409);
    const sr = await inv('get', `/materials?search=${encodeURIComponent('Steel Bar')}`, ctx.engineer);
    assert.equal(sr.body.materials.some((m) => m.id === id), true);
    // history protection: stock exists for the cement material, so its unit/code are locked and it cannot be deleted
    assert.equal((await receive(ctx, 10, 400)).status, 201);
    assert.equal((await inv('patch', `/materials/${ctx.material.id}`, ctx.admin, { unit: 'Kg' })).status, 409);
    assert.equal((await inv('delete', `/materials/${ctx.material.id}`, ctx.admin)).status, 409);
    assert.equal((await inv('patch', `/materials/${ctx.material.id}`, ctx.admin, { status: 'inactive' })).status, 200);
    assert.equal((await receive(ctx, 1, 400)).status, 409, 'an inactive material cannot be received');
    assert.equal((await inv('patch', `/materials/${ctx.material.id}`, ctx.admin, { status: 'active' })).status, 200);
    assert.equal((await inv('delete', `/materials/${id}`, ctx.buyer)).status, 200);
    const cat = await inv('post', '/categories', ctx.buyer, { name: `${TEST_PREFIX} Custom ${uid()}` });
    assert.equal(cat.status, 201);
    assert.equal((await inv('post', '/categories', ctx.buyer, { name: cat.body.category.name.toUpperCase() })).status, 409);
  });

  test('warehouses and site stores: registration, deactivation and deletion rules, automatic single site store', async () => {
    const ctx = await setup();
    assert.equal((await inv('post', '/locations', ctx.accountant, { code: `${U}-X-${uid()}`, name: 'nope' })).status, 403);
    const code = `${U}-W-${uid()}`;
    const w = await inv('post', '/locations', ctx.pm, { code, name: `${TEST_PREFIX} Yard`, address: 'Plot 4', responsible_user_id: ctx.buyer.id });
    assert.equal(w.status, 201);
    assert.equal((await inv('post', '/locations', ctx.pm, { code, name: 'dup' })).status, 409);
    assert.equal((await inv('delete', `/locations/${w.body.location.id}`, ctx.pm)).status, 200, 'an unused warehouse can be deleted');
    // no store before the first transfer, and nothing is created with it
    assert.equal(await siteStore(ctx), undefined);
    assert.equal((await receive(ctx, 100, 400)).status, 201);
    const t = await transfer(ctx, { items: [{ material_id: ctx.material.id, qty: 10 }] });
    assert.equal(t.status, 201);
    const sid = await siteStore(ctx);
    assert.ok(sid);
    assert.deepEqual(await level(ctx.material.id, sid), { on_hand: 0, reserved: 0, value: 0 }, 'a new site store holds zero stock');
    const locs = (await inv('get', '/locations', ctx.admin)).body.locations;
    assert.equal(locs.find((l) => l.id === sid).name, `${ctx.project.name} — Site Store`);
    assert.equal((await inv('delete', `/locations/${sid}`, ctx.admin)).status, 409);
    // a warehouse that holds stock cannot be deactivated or deleted
    assert.equal((await inv('patch', `/locations/${ctx.warehouse.id}`, ctx.admin, { status: 'inactive' })).status, 409);
    assert.equal((await inv('delete', `/locations/${ctx.warehouse.id}`, ctx.admin)).status, 409);
  });

  test('concurrent first transfers to one project create exactly one site store', async () => {
    const ctx = await setup();
    assert.equal((await receive(ctx, 100, 400)).status, 201);
    const results = await Promise.all(Array.from({ length: 6 }, () => transfer(ctx, { items: [{ material_id: ctx.material.id, qty: 1 }] })));
    assert.deepEqual(results.map((r) => r.status), Array(6).fill(201));
    assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM inventory_locations WHERE kind = 'site_store' AND project_id = $1", [ctx.project.id])).rows[0].n, 1);
    const audit = await pool.query("SELECT COUNT(*)::int AS n FROM audit_events WHERE action_type = 'created' AND entity_type = 'inventory_location' AND project_id = $1", [ctx.project.id]);
    assert.equal(audit.rows[0].n, 1, 'one site-store creation event');
  });

  test('complete scenario: receive, weighted average, transfer, issue, return, reconcile, no cash', async () => {
    const ctx = await setup();
    const cashBefore = await cashRows(ctx.project.id);
    assert.equal((await receive(ctx, 100, 400)).status, 201);
    let w = await level(ctx.material.id, ctx.warehouse.id);
    assert.deepEqual([w.on_hand, w.value], [100, 40000]);
    assert.equal((await receive(ctx, 50, 460)).status, 201);
    w = await level(ctx.material.id, ctx.warehouse.id);
    assert.deepEqual([w.on_hand, w.value], [150, 63000]);
    const stock = (await inv('get', `/stock?location_id=${ctx.warehouse.id}&material_id=${ctx.material.id}`, ctx.admin)).body.rows[0];
    assert.deepEqual([stock.on_hand, stock.avg_cost, stock.stock_value], [150, 420, 63000]);

    const t = (await transfer(ctx, { items: [{ material_id: ctx.material.id, qty: 50 }] })).body.transfer;
    assert.equal(t.status, 'approved');
    const reserved = await level(ctx.material.id, ctx.warehouse.id);
    assert.equal(reserved.reserved, 50, 'the quantity stays on hand but is reserved before dispatch');
    assert.equal((await act(t.id, 'dispatch', ctx.admin)).status, 200);
    w = await level(ctx.material.id, ctx.warehouse.id);
    const site = await siteStore(ctx);
    assert.deepEqual([w.on_hand, w.reserved, (await level(ctx.material.id, site)).on_hand], [100, 0, 0]);
    let s = (await inv('get', `/stock?material_id=${ctx.material.id}`, ctx.admin)).body.rows.find((r) => r.location_id === ctx.warehouse.id);
    assert.equal(s.in_transit, 50);
    assert.equal((await act(t.id, 'receive', ctx.admin)).status, 200);
    const atSite = await level(ctx.material.id, site);
    assert.deepEqual([atSite.on_hand, atSite.value], [50, 21000], 'the cost basis (420) travels with the stock');
    s = (await inv('get', `/stock?material_id=${ctx.material.id}`, ctx.admin)).body.rows.find((r) => r.location_id === ctx.warehouse.id);
    assert.equal(s.in_transit, 0);
    assert.equal(await cashRows(ctx.project.id), cashBefore, 'a transfer creates no cash entry and no project cost');
    assert.equal((await inv('get', `/consumption?project_id=${ctx.project.id}`, ctx.admin)).body.rows.length, 0);

    const issue = await issueReq(ctx, { location_id: site, phase_id: ctx.phases[0].id, items: [{ material_id: ctx.material.id, qty: 20 }] });
    assert.equal(issue.status, 201);
    assert.equal(issue.body.issue.status, 'posted');
    assert.equal(issue.body.issue.self_approved, true);
    assert.equal(issue.body.issue.total_value, 8400);
    assert.deepEqual([(await level(ctx.material.id, site)).on_hand], [30]);
    const item = issue.body.items[0];
    assert.deepEqual([item.unit_cost, item.value], [420, 8400]);

    const ret = await inv('post', `/issues/${issue.body.issue.id}/return`, ctx.admin, { reason: 'Surplus', items: [{ issue_item_id: item.id, qty: 5 }] }, key());
    assert.equal(ret.status, 201);
    assert.equal((await level(ctx.material.id, site)).on_hand, 35);
    const cons = (await inv('get', `/consumption?project_id=${ctx.project.id}`, ctx.admin)).body;
    assert.deepEqual([cons.rows[0].net_qty, cons.rows[0].net_value, cons.totals.net_value], [15, 6300, 6300]);
    assert.equal((await inv('get', `/issues/${issue.body.issue.id}`, ctx.admin)).body.issue.net_value, 6300);

    // 100 in the warehouse + 35 at the site + 15 consumed = 150 received
    const wh = (await level(ctx.material.id, ctx.warehouse.id)).on_hand; const st = (await level(ctx.material.id, site)).on_hand;
    assert.equal(wh + st + cons.rows[0].net_qty, 150);
    const rec = (await inv('get', '/reconciliation', ctx.admin)).body;
    assert.equal(rec.ok, true, JSON.stringify(rec.checks.filter((c) => c.status === 'issue')));
    assert.equal(await cashRows(ctx.project.id), cashBefore, 'inventory created no cash ledger entries');
    const tracker = await api('get', `/estimates/tracker/${ctx.project.id}`, ctx.admin);
    assert.equal(tracker.status, 200);
    assert.equal(tracker.body.material_consumption.net_cost, 6300);
    assert.equal(tracker.body.material_consumption.is_cash, false);
    // the company cash overview does not count consumption as a payment
    const company = (await api('get', `/finance/balance-sheet?project_id=${ctx.project.id}`, ctx.admin)).body;
    assert.equal(company.ledger.total_debits, 0);
  });

  test('goods receipts and purchase orders: partial receipts, over-receipt, ineligible orders, duplicates, costing', async () => {
    const ctx = await setup();
    const pay = await pool.query('SELECT COUNT(*)::int AS n FROM purchase_order_payments WHERE purchase_order_id = $1', [ctx.po.id]);
    const lines = (await inv('get', `/purchase-orders/${ctx.po.id}`, ctx.buyer)).body;
    assert.deepEqual([lines.items[0].ordered, lines.items[0].received, lines.items[0].remaining, lines.items[0].suggested_cost], [150, 0, 150, 400]);
    assert.equal(lines.items[0].materials.some((m) => m.id === ctx.material.id), true);
    const k1 = key();
    const first = await grn(ctx, [{ material_id: ctx.material.id, po_item_id: ctx.poItem.po_item_id, qty_received: 100 }], {}, ctx.buyer, k1);
    assert.equal(first.status, 201);
    assert.match(first.body.receipt.grn_no, /^GRN-\d{4}-\d{4}$/);
    assert.equal(first.body.receipt.items[0].unit_cost, 400, 'the net PO price is the default cost');
    const again = await grn(ctx, [{ material_id: ctx.material.id, po_item_id: ctx.poItem.po_item_id, qty_received: 100 }], {}, ctx.buyer, k1);
    assert.equal(again.status, 200);
    assert.equal(again.body.created, false);
    assert.equal((await level(ctx.material.id, ctx.warehouse.id)).on_hand, 100, 'a repeated submission receives once');
    // accepted + rejected, remaining quantity, over-receipt
    assert.equal((await receive(ctx, 60, 400)).status, 409, 'only 50 remain');
    const partial = await grn(ctx, [{ material_id: ctx.material.id, po_item_id: ctx.poItem.po_item_id, qty_received: 50, qty_accepted: 45, qty_rejected: 5 }]);
    assert.equal(partial.status, 201);
    assert.equal((await level(ctx.material.id, ctx.warehouse.id)).on_hand, 145);
    assert.equal((await inv('get', `/purchase-orders/${ctx.po.id}`, ctx.buyer)).body.items[0].remaining, 5, 'rejected goods do not count as received');
    assert.equal((await receive(ctx, 6, 400)).status, 409);
    assert.equal((await receive(ctx, 5, 400)).status, 201);
    assert.equal((await inv('get', '/purchase-orders', ctx.buyer)).body.orders.some((o) => o.id === ctx.po.id), false, 'a fully received order drops off the list');
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM purchase_order_payments WHERE purchase_order_id = $1', [ctx.po.id])).rows[0].n, pay.rows[0].n, 'receiving creates no vendor payment');
    // validation
    assert.equal((await grn(ctx, [{ material_id: ctx.material.id, po_item_id: ctx.poItem.po_item_id, qty_received: 1, qty_accepted: 2 }])).status, 400);
    assert.equal((await inv('post', '/receipts', ctx.buyer, { location_id: ctx.warehouse.id, items: [{ material_id: ctx.material.id, qty_received: 1 }] }, key())).status, 400, 'a direct receipt needs references and a cost');
    assert.equal((await inv('post', '/receipts', ctx.engineer, { location_id: ctx.warehouse.id, items: [] }, key())).status, 403);
    assert.equal((await inv('post', '/receipts', ctx.accountant, { location_id: ctx.warehouse.id, items: [] }, key())).status, 403);
    // ineligible orders
    await pool.query("UPDATE purchase_orders SET status = 'cancelled', cancelled_at = now() WHERE id = $1", [ctx.po.id]);
    assert.equal((await receive(ctx, 1, 400)).status, 409);
    assert.equal((await inv('get', `/purchase-orders/${ctx.po.id}`, ctx.buyer)).body.eligible, false);
  });

  test('direct receipts: reference and cost rules, opening stock is admin only, unknown cost is flagged not zeroed', async () => {
    const ctx = await setup();
    const direct = (extra) => inv('post', '/receipts', ctx.buyer, { location_id: ctx.warehouse.id, source: 'direct', delivery_ref: 'DC-77', items: [{ material_id: ctx.material.id, qty_received: 10, unit_cost: 410 }], ...extra }, key());
    assert.equal((await direct({})).status, 201);
    assert.equal((await direct({ delivery_ref: undefined })).status, 400);
    assert.equal((await direct({ items: [{ material_id: ctx.material.id, qty_received: 10 }] })).status, 400);
    assert.equal((await inv('post', '/receipts', ctx.buyer, { location_id: ctx.warehouse.id, source: 'opening_stock', notes: 'Counted', items: [{ material_id: ctx.material.id, qty_received: 5, unit_cost: 400 }] }, key())).status, 403);
    assert.equal((await inv('post', '/receipts', ctx.admin, { location_id: ctx.warehouse.id, source: 'opening_stock', notes: 'Counted', items: [{ material_id: ctx.material.id, qty_received: 5, unit_cost: 400 }] }, key())).status, 201);
    const unknown = await direct({ items: [{ material_id: ctx.material.id, qty_received: 10, cost_unknown: true }] });
    assert.equal(unknown.status, 201);
    assert.equal(unknown.body.receipt.items[0].cost_unknown, true);
    const row = (await inv('get', `/stock?material_id=${ctx.material.id}&cost_review=true`, ctx.admin)).body.rows;
    assert.equal(row.length, 1);
    assert.equal(row[0].cost_review, true);
    assert.equal((await inv('get', '/stock/summary', ctx.admin)).body.cost_review >= 1, true);
    const rec = (await inv('get', '/reconciliation', ctx.admin)).body;
    assert.equal(rec.checks.find((c) => c.key === 'cost_review').status, 'info');
  });

  test('stock adjustments: admin only, traceable, never negative or below reservations', async () => {
    const ctx = await setup();
    assert.equal((await receive(ctx, 100, 400)).status, 201);
    const body = (extra) => ({ location_id: ctx.warehouse.id, material_id: ctx.material.id, reason: 'damaged', ...extra });
    assert.equal((await inv('post', '/adjustments', ctx.buyer, body({ direction: 'decrease', qty: 1 }), key())).status, 403);
    const dec = await inv('post', '/adjustments', ctx.admin, body({ direction: 'decrease', qty: 4, notes: 'Wet bags' }), key());
    assert.equal(dec.status, 201);
    assert.equal(dec.body.adjustment.value, 1600);
    assert.equal((await level(ctx.material.id, ctx.warehouse.id)).on_hand, 96);
    assert.equal((await inv('post', '/adjustments', ctx.admin, body({ direction: 'decrease', qty: 500 }), key())).status, 409);
    const counted = await inv('post', '/adjustments', ctx.admin, body({ reason: 'physical_verification', counted_qty: 100 }), key());
    assert.equal(counted.body.adjustment.direction, 'increase');
    assert.equal(counted.body.adjustment.qty, 4);
    assert.equal(counted.body.adjustment.unit_cost, 400, 'an increase uses the current average cost by default');
    assert.equal((await inv('post', '/adjustments', ctx.admin, body({ counted_qty: 100 }), key())).status, 400);
    assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM stock_movements WHERE movement_type IN ('adjust_in', 'adjust_out') AND adjustment_id IS NOT NULL AND material_id = $1", [ctx.material.id])).rows[0].n, 2);
    // reserved stock cannot be adjusted away
    assert.equal((await transfer(ctx, { items: [{ material_id: ctx.material.id, qty: 90 }] })).status, 201);
    assert.equal((await inv('post', '/adjustments', ctx.admin, body({ direction: 'decrease', qty: 20 }), key())).status, 409);
    assert.equal((await inv('post', '/adjustments', ctx.admin, body({ direction: 'increase', qty: 10 }), key())).status, 201);
    assert.equal((await inv('get', '/adjustments', ctx.admin)).status, 200);
    assert.equal((await inv('get', '/adjustments', ctx.pm)).status, 403);
  });

  test('issues: immediate admin posting, engineer approval flow, reservation, repeated approval, rejection, withdrawal', async () => {
    const ctx = await setup();
    const site = await stockSite(ctx, 100);
    const open = (k = key()) => issueReq(ctx, { location_id: site, items: [{ material_id: ctx.material.id, qty: 30 }] }, ctx.engineer, k);
    const r = await open();
    assert.equal(r.status, 201);
    assert.equal(r.body.issue.status, 'pending_approval');
    assert.equal(r.body.issue.total_value, undefined, 'costs are hidden from the engineer who requested it');
    assert.deepEqual(await level(ctx.material.id, site), { on_hand: 100, reserved: 30, value: 40000 });
    assert.equal((await inv('post', `/approvals/issue/${r.body.issue.id}/approve`, ctx.engineer, {})).status, 403);
    assert.equal((await inv('post', `/approvals/issue/${r.body.issue.id}/approve`, ctx.pm, {})).status, 403);
    const queue = (await inv('get', '/approvals', ctx.admin)).body;
    const queued = queue.rows.find((x) => x.request_no === r.body.issue.issue_no);
    assert.deepEqual([queued.request_type, queued.estimated_value, queued.actions.includes('approve')], ['issue', 12000, true]);
    // concurrent approvals deduct exactly once
    const approvals = await Promise.all(Array.from({ length: 4 }, () => inv('post', `/approvals/issue/${r.body.issue.id}/approve`, ctx.admin, {})));
    assert.equal(approvals.filter((x) => x.status === 200).length, 1);
    assert.equal(approvals.filter((x) => x.status === 409).length, 3);
    assert.deepEqual(await level(ctx.material.id, site), { on_hand: 70, reserved: 0, value: 28000 });
    const posted = (await inv('get', `/issues/${r.body.issue.id}`, ctx.admin)).body;
    assert.deepEqual([posted.issue.status, posted.issue.value ?? posted.issue.total_value, Boolean(posted.issue.approved_by ?? posted.issue.decided_by_name), posted.issue.self_approved], ['posted', 12000, true, false]);
    // rejection and withdrawal release the reservation
    const a = (await open()).body.issue; const b = (await open()).body.issue;
    assert.equal((await level(ctx.material.id, site)).reserved, 60);
    assert.equal((await inv('post', `/approvals/issue/${a.id}/reject`, ctx.admin, {})).status, 400, 'a rejection reason is required');
    assert.equal((await inv('post', `/approvals/issue/${a.id}/reject`, ctx.admin, { notes: 'Not needed' })).status, 200);
    assert.equal((await inv('post', `/approvals/issue/${b.id}/withdraw`, ctx.otherEngineer, {})).status, 404);
    assert.equal((await inv('post', `/approvals/issue/${b.id}/withdraw`, ctx.engineer, {})).status, 200);
    assert.equal((await level(ctx.material.id, site)).reserved, 0);
    assert.equal((await inv('post', `/approvals/issue/${a.id}/approve`, ctx.admin, {})).status, 409);
    assert.deepEqual((await inv('get', `/issues/${a.id}`, ctx.admin)).body.events.map((e) => e.to_status), ['pending_approval', 'rejected']);
    // a request cannot exceed what is available (the reserved stock is not available twice)
    assert.equal((await issueReq(ctx, { location_id: site, items: [{ material_id: ctx.material.id, qty: 71 }] }, ctx.engineer)).status, 409);
    assert.equal((await open()).status, 201);
    assert.equal((await issueReq(ctx, { location_id: site, items: [{ material_id: ctx.material.id, qty: 41 }] }, ctx.engineer)).status, 409);
    // rules
    assert.equal((await issueReq(ctx, { location_id: ctx.warehouse.id }, ctx.engineer)).status, 403, 'engineers issue from their own site store');
    assert.equal((await issueReq(ctx, { location_id: site }, ctx.otherEngineer)).status, 404);
    assert.equal((await issueReq(ctx, { location_id: site }, ctx.accountant)).status, 403);
    assert.equal((await issueReq(ctx, { location_id: site, phase_id: 999999999 })).status, 400);
    assert.equal((await issueReq(ctx, { location_id: site, items: [{ material_id: ctx.material.id, qty: 0 }] })).status, 400);
    assert.equal((await issueReq(ctx, { location_id: site, items: [{ material_id: ctx.material.id, qty: 1 }, { material_id: ctx.material.id, qty: 1 }] })).status, 400);
    const other = (await makeProject(ctx.admin, { budget: 100000 })).project;
    assert.equal((await issueReq(ctx, { location_id: site, project_id: other.id })).status, 400, 'a site store can only be issued to its own project');
  });

  test('concurrent issues never drive stock negative', async () => {
    const ctx = await setup();
    const site = await stockSite(ctx, 10);
    const results = await Promise.all(Array.from({ length: 5 }, () => issueReq(ctx, { location_id: site, items: [{ material_id: ctx.material.id, qty: 4 }] })));
    assert.equal(results.filter((x) => x.status === 201).length, 2);
    assert.equal(results.filter((x) => x.status === 409).length, 3);
    assert.deepEqual(await level(ctx.material.id, site), { on_hand: 2, reserved: 0, value: 800 });
    assert.equal((await inv('get', '/reconciliation', ctx.admin)).body.ok, true);
  });

  test('transfers: approval, dispatch, receipt once, decline stays in transit until returned, overdue, authorization', async () => {
    const ctx = await setup();
    assert.equal((await receive(ctx, 100, 400)).status, 201);
    const mine = await transfer(ctx, { items: [{ material_id: ctx.material.id, qty: 20 }] }, ctx.engineer);
    assert.equal(mine.status, 201);
    assert.equal(mine.body.transfer.status, 'awaiting_approval');
    assert.equal(mine.body.transfer.direction, 'warehouse_to_site');
    assert.equal((await act(mine.body.transfer.id, 'approve', ctx.pm)).status, 403);
    assert.equal((await act(mine.body.transfer.id, 'dispatch', ctx.admin)).status, 409, 'cannot dispatch before approval');
    assert.equal((await act(mine.body.transfer.id, 'approve', ctx.admin)).status, 200);
    assert.equal((await act(mine.body.transfer.id, 'approve', ctx.admin)).status, 409);
    assert.equal((await act(mine.body.transfer.id, 'dispatch', ctx.engineer)).status, 403, 'the engineer does not own the source warehouse');
    assert.equal((await act(mine.body.transfer.id, 'dispatch', ctx.buyer)).status, 200);
    const sid = await siteStore(ctx);
    assert.equal((await level(ctx.material.id, ctx.warehouse.id)).on_hand, 80);
    assert.equal((await act(mine.body.transfer.id, 'receive', ctx.otherEngineer)).status, 404);
    assert.equal((await act(mine.body.transfer.id, 'withdraw', ctx.engineer)).status, 409, 'cannot withdraw after dispatch');
    const both = await Promise.all([act(mine.body.transfer.id, 'receive', ctx.engineer), act(mine.body.transfer.id, 'receive', ctx.admin)]);
    assert.deepEqual(both.map((x) => x.status).sort(), [200, 409]);
    assert.equal((await level(ctx.material.id, sid)).on_hand, 20, 'received exactly once');
    // decline after dispatch keeps the stock in transit
    const t2 = (await transfer(ctx, { items: [{ material_id: ctx.material.id, qty: 15 }] })).body.transfer;
    assert.equal((await act(t2.id, 'dispatch', ctx.admin)).status, 200);
    assert.equal((await act(t2.id, 'decline', ctx.admin, {})).status, 400, 'a reason is required');
    assert.equal((await act(t2.id, 'decline', ctx.admin, { notes: 'Wrong material' })).status, 200);
    let detail = (await inv('get', `/transfers/${t2.id}`, ctx.admin)).body.transfer;
    assert.equal(detail.status, 'declined');
    assert.equal((await level(ctx.material.id, ctx.warehouse.id)).on_hand, 65, 'not restored to the source yet');
    const summary = (await inv('get', '/stock/summary', ctx.admin)).body;
    assert.equal(summary.in_transit.transfers >= 1, true);
    assert.equal((await inv('get', '/reconciliation', ctx.admin)).body.ok, true);
    assert.equal((await act(t2.id, 'return', ctx.admin)).status, 200);
    assert.equal((await level(ctx.material.id, ctx.warehouse.id)).on_hand, 80);
    // reject / withdraw before dispatch release the reservation
    const t3 = (await transfer(ctx, { items: [{ material_id: ctx.material.id, qty: 10 }] }, ctx.engineer)).body.transfer;
    assert.equal((await level(ctx.material.id, ctx.warehouse.id)).reserved, 10);
    assert.equal((await act(t3.id, 'reject', ctx.admin, { notes: 'No' })).status, 200);
    assert.equal((await level(ctx.material.id, ctx.warehouse.id)).reserved, 0);
    // validation
    assert.equal((await transfer(ctx, { to_project_id: undefined, to_location_id: ctx.warehouse.id })).status, 400, 'source and destination must differ');
    assert.equal((await transfer(ctx, { items: [{ material_id: ctx.material.id, qty: 9999 }] })).status, 409);
    // overdue: more than three days in transit
    const t4 = (await transfer(ctx, { items: [{ material_id: ctx.material.id, qty: 5 }] })).body.transfer;
    await act(t4.id, 'dispatch', ctx.admin);
    assert.equal((await inv('get', `/transfers/${t4.id}`, ctx.admin)).body.transfer.overdue, false);
    await pool.query("UPDATE inventory_transfers SET dispatched_at = now() - interval '5 days' WHERE id = $1", [t4.id]);
    detail = (await inv('get', `/transfers/${t4.id}`, ctx.admin)).body.transfer;
    assert.deepEqual([detail.overdue, detail.days_in_transit], [true, 5]);
    assert.equal((await inv('get', '/transfers?overdue=true', ctx.admin)).body.rows.some((x) => x.id === t4.id), true);
    await act(t4.id, 'receive', ctx.admin);
    assert.equal((await inv('get', `/transfers/${t4.id}`, ctx.admin)).body.transfer.overdue, false, 'a completed transfer is never overdue');
    const hist = (await inv('get', `/transfers/${t2.id}`, ctx.admin)).body.events.map((e) => e.to_status);
    assert.deepEqual(hist, ['awaiting_approval', 'approved', 'in_transit', 'declined', 'returned']);
  });

  test('transfers between sites and warehouses, in every direction', async () => {
    const ctx = await setup();
    const other = (await makeProject(ctx.admin, { budget: 100000 })).project;
    const w2 = (await inv('post', '/locations', ctx.admin, { code: `${U}-W2-${uid()}`, name: `${TEST_PREFIX} Second` })).body.location;
    const site = await stockSite(ctx, 40);
    const run = async (body) => { const t = (await inv('post', '/transfers', ctx.admin, { items: [{ material_id: ctx.material.id, qty: 10 }], ...body }, key())).body.transfer; await act(t.id, 'dispatch', ctx.admin); await act(t.id, 'receive', ctx.admin); return t; };
    assert.equal((await run({ from_location_id: site, to_location_id: ctx.warehouse.id })).direction, 'site_to_warehouse');
    assert.equal((await run({ from_location_id: site, to_project_id: other.id })).direction, 'site_to_site');
    assert.equal((await run({ from_location_id: ctx.warehouse.id, to_location_id: w2.id })).direction, 'warehouse_to_warehouse');
    assert.equal((await inv('get', '/transfers?direction=site_to_site', ctx.admin)).body.rows.length >= 1, true);
    const otherSite = (await pool.query("SELECT id FROM inventory_locations WHERE kind = 'site_store' AND project_id = $1", [other.id])).rows[0].id;
    assert.deepEqual([(await level(ctx.material.id, site)).on_hand, (await level(ctx.material.id, otherSite)).on_hand, (await level(ctx.material.id, w2.id)).on_hand], [20, 10, 10]);
    assert.equal((await inv('get', '/reconciliation', ctx.admin)).body.ok, true);
    // an engineer cannot move stock out of a site store that is not theirs
    assert.equal((await inv('post', '/transfers', ctx.engineer, { from_location_id: otherSite, to_location_id: ctx.warehouse.id, items: [{ material_id: ctx.material.id, qty: 1 }] }, key())).status, 403);
  });

  test('returns to store: partial, excessive, duplicate, historical cost preserved', async () => {
    const ctx = await setup();
    const site = await stockSite(ctx, 50, 400);
    const issue = (await issueReq(ctx, { location_id: site, items: [{ material_id: ctx.material.id, qty: 20 }] })).body;
    const item = issue.items[0];
    assert.equal(item.value, 8000);
    // a dearer receipt later changes the warehouse average but not the cost of the original issue
    assert.equal((await receive(ctx, 100, 600)).status, 201);
    const rk = key();
    const r1 = await inv('post', `/issues/${issue.issue.id}/return`, ctx.admin, { reason: 'Surplus', items: [{ issue_item_id: item.id, qty: 5 }] }, rk);
    assert.equal(r1.status, 201);
    assert.equal((await inv('post', `/issues/${issue.issue.id}/return`, ctx.admin, { reason: 'Surplus', items: [{ issue_item_id: item.id, qty: 5 }] }, rk)).status, 200);
    let it = (await inv('get', `/issues/${issue.issue.id}`, ctx.admin)).body.items[0];
    assert.deepEqual([it.returned_qty, it.returned_value, it.net_value, it.value], [5, 2000, 6000, 8000], 'the original issue amount is untouched and the duplicate key returned once');
    assert.equal((await inv('post', `/issues/${issue.issue.id}/return`, ctx.admin, { reason: 'More', items: [{ issue_item_id: item.id, qty: 16 }] }, key())).status, 409);
    assert.equal((await inv('post', `/issues/${issue.issue.id}/return`, ctx.admin, { items: [{ issue_item_id: item.id, qty: 1 }] }, key())).status, 400);
    assert.equal((await inv('post', `/issues/${issue.issue.id}/return`, ctx.accountant, { reason: 'x', items: [{ issue_item_id: item.id, qty: 1 }] }, key())).status, 403);
    assert.equal((await inv('post', `/issues/${issue.issue.id}/return`, ctx.admin, { reason: 'Rest', items: [{ issue_item_id: item.id, qty: 15 }] }, key())).status, 201);
    it = (await inv('get', `/issues/${issue.issue.id}`, ctx.admin)).body;
    assert.deepEqual([it.issue.status, it.items[0].returned_value, it.returns.length], ['returned', 8000, 2]);
    assert.equal((await inv('post', `/issues/${issue.issue.id}/return`, ctx.admin, { reason: 'x', items: [{ issue_item_id: item.id, qty: 1 }] }, key())).status, 409);
    assert.deepEqual(await level(ctx.material.id, site), { on_hand: 50, reserved: 0, value: 20000 }, 'everything returned at the historical cost');
    assert.equal((await inv('get', '/reconciliation', ctx.admin)).body.ok, true);
  });

  test('visibility: engineers see only their projects; costs hidden from engineers; client and vendor refused', async () => {
    const ctx = await setup();
    const site = await stockSite(ctx, 20);
    const issue = (await issueReq(ctx, { location_id: site, items: [{ material_id: ctx.material.id, qty: 2 }] })).body.issue;
    for (const u of [ctx.client, ctx.vendor]) { assert.equal((await inv('get', '/stock', u)).status, 403); assert.equal((await inv('get', '/materials', u)).status, 403); }
    const mine = await inv('get', '/stock', ctx.engineer);
    assert.equal(mine.status, 200);
    assert.equal(mine.body.show_cost, false);
    assert.equal(mine.body.rows.every((r) => r.stock_value === undefined && r.avg_cost === undefined), true);
    assert.equal(mine.body.rows.some((r) => r.location_id === site), true);
    const theirs = await inv('get', '/stock', ctx.otherEngineer);
    assert.equal(theirs.body.rows.some((r) => r.location_id === site), false);
    assert.equal((await inv('get', `/issues/${issue.id}`, ctx.otherEngineer)).status, 404);
    const own = await inv('get', `/issues/${issue.id}`, ctx.engineer);
    assert.equal(own.status, 200);
    assert.equal(own.body.issue.total_value, undefined);
    assert.equal((await inv('get', '/issues', ctx.otherEngineer)).body.rows.length, 0);
    assert.equal((await inv('get', '/transfers', ctx.otherEngineer)).body.rows.length, 0);
    assert.equal((await inv('get', '/receipts', ctx.engineer)).status, 403);
    assert.equal((await inv('get', '/reconciliation', ctx.engineer)).status, 403);
    assert.equal((await inv('get', '/stock', ctx.accountant)).body.show_cost, true);
    assert.equal((await inv('post', '/adjustments', ctx.accountant, { location_id: site, material_id: ctx.material.id, direction: 'decrease', qty: 1, reason: 'loss' }, key())).status, 403);
    const proj = (await inv('get', '/project-options', ctx.engineer)).body.projects;
    assert.deepEqual(proj.map((p) => p.id), [ctx.project.id]);
  });

  test('issue log filters, summary and exports respect filters and are audited', async () => {
    const ctx = await setup();
    const site = await stockSite(ctx, 30);
    const a = (await issueReq(ctx, { location_id: site, items: [{ material_id: ctx.material.id, qty: 3 }] })).body.issue;
    await issueReq(ctx, { location_id: site, items: [{ material_id: ctx.material.id, qty: 2 }] }, ctx.engineer);
    const log = (await inv('get', `/issues?project_id=${ctx.project.id}`, ctx.admin)).body;
    assert.equal(log.total, 2);
    assert.deepEqual([log.summary.issues, log.summary.pending, log.summary.self_approved, log.summary.posted_value], [2, 1, 1, 1200]);
    assert.equal((await inv('get', `/issues?project_id=${ctx.project.id}&status=pending_approval`, ctx.admin)).body.rows.length, 1);
    assert.equal((await inv('get', `/issues?project_id=${ctx.project.id}&approval_type=self_approved`, ctx.admin)).body.rows[0].issue_id, a.id);
    assert.equal((await inv('get', `/issues?project_id=${ctx.project.id}&from=2999-01-01`, ctx.admin)).body.rows.length, 0);
    const before = (await pool.query("SELECT COUNT(*)::int AS n FROM audit_events WHERE entity_type = 'inventory_report'")).rows[0].n;
    const x = await api('get', `/inventory/export/issues/xlsx?project_id=${ctx.project.id}&status=posted`, ctx.admin).buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    assert.equal(x.status, 200);
    assert.match(x.headers['content-type'], /spreadsheetml/);
    assert.equal(x.body.subarray(0, 2).toString(), 'PK');
    const pdf = await api('get', `/inventory/export/transfers/pdf`, ctx.admin).buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    assert.equal(pdf.body.subarray(0, 4).toString(), '%PDF');
    assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM audit_events WHERE entity_type = 'inventory_report'")).rows[0].n, before + 2);
    assert.equal((await api('get', '/inventory/export/nothing/xlsx', ctx.admin)).status, 400);
    assert.equal((await api('get', '/inventory/export/stock/xlsx', ctx.client)).status, 403);
  });

  test('audit trail records committed actions only', async () => {
    const ctx = await setup();
    const count = async (type, action) => (await pool.query('SELECT COUNT(*)::int AS n FROM audit_events WHERE entity_type = $1 AND action_type = $2 AND actor_user_id = ANY($3)', [type, action, [ctx.admin.id, ctx.buyer.id, ctx.engineer.id]])).rows[0].n;
    assert.equal(await count('material', 'created'), 1);
    assert.equal(await count('inventory_location', 'created'), 1);
    assert.equal((await receive(ctx, 20, 400)).status, 201);
    assert.equal(await count('goods_receipt', 'created'), 1);
    const failed = await grn(ctx, [{ material_id: ctx.material.id, po_item_id: ctx.poItem.po_item_id, qty_received: 9999, unit_cost: 400 }]);
    assert.equal(failed.status, 409);
    assert.equal(await count('goods_receipt', 'created'), 1, 'a refused receipt leaves no audit event');
    const t = (await transfer(ctx, { items: [{ material_id: ctx.material.id, qty: 10 }] })).body.transfer;
    await act(t.id, 'dispatch', ctx.admin); await act(t.id, 'receive', ctx.admin);
    assert.equal(await count('inventory_transfer', 'issued'), 1, 'dispatch');
    assert.equal(await count('inventory_transfer', 'approved'), 1, 'receipt');
    const site = await siteStore(ctx);
    const rejectedIssue = await issueReq(ctx, { location_id: site, items: [{ material_id: ctx.material.id, qty: 99 }] });
    assert.equal(rejectedIssue.status, 409);
    assert.equal(await count('inventory_issue', 'issued'), 0, 'a failed issue is not audited as posted');
    assert.equal((await issueReq(ctx, { location_id: site, items: [{ material_id: ctx.material.id, qty: 4 }] })).status, 201);
    assert.equal(await count('inventory_issue', 'issued'), 1);
    const ev = (await pool.query("SELECT summary, project_id, metadata FROM audit_events WHERE entity_type = 'inventory_issue' AND action_type = 'issued' AND actor_user_id = $1", [ctx.admin.id])).rows[0];
    assert.equal(ev.project_id, ctx.project.id);
    assert.equal(ev.metadata.total_value, 1600);
  });

  test('append-only movements, reconciliation detects tampering without repairing it', async () => {
    const ctx = await setup();
    assert.equal((await receive(ctx, 10, 400)).status, 201);
    await assert.rejects(() => pool.query('UPDATE stock_movements SET qty = 1 WHERE material_id = $1', [ctx.material.id]), /append-only/);
    await assert.rejects(() => pool.query('DELETE FROM stock_movements WHERE material_id = $1', [ctx.material.id]), /append-only/);
    await assert.rejects(() => pool.query('UPDATE stock_levels SET on_hand = -1 WHERE material_id = $1', [ctx.material.id]), /check/i);
    assert.equal((await inv('get', '/reconciliation', ctx.admin)).body.ok, true);
    await pool.query('UPDATE stock_levels SET on_hand = on_hand + 3 WHERE material_id = $1', [ctx.material.id]);
    const bad = (await inv('get', '/reconciliation', ctx.admin)).body;
    assert.equal(bad.ok, false);
    assert.equal(bad.checks.find((c) => c.key === 'balances_vs_movements').details.some((d) => d.material_id === ctx.material.id), true);
    assert.equal((await level(ctx.material.id, ctx.warehouse.id)).on_hand, 13, 'the check reports; it does not repair');
    await pool.query('UPDATE stock_levels SET on_hand = on_hand - 3 WHERE material_id = $1', [ctx.material.id]);
    assert.equal((await inv('get', '/reconciliation', ctx.engineer)).status, 403);
  });
});
