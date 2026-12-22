import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { toPaise, priceLine, totalsOf } from '../utils/money.js';
import { today } from '../services/projectValidation.js';
import { cleanup, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';

after(async () => { await cleanup(); await closePool(); });

let seq = 0;
const uid = () => `${Date.now().toString(36)}${(seq += 1)}${Math.random().toString(36).slice(2, 6)}`;
const key = () => `key-${uid()}`.padEnd(12, '0');
const vendorBody = (extra = {}) => ({ name: `${TEST_PREFIX} Vendor ${uid()}`, vendor_type: 'supplier', trade: 'Cement', phone: '9000000001', email: 'sales@example.test', tax_id: '29ABCDE1234F1Z5', insurance_expiry: today(200), ...extra });
const setup = async () => {
  const staff = await makeStaff();
  const { project } = await makeProject(staff.admin, { budget: 1000000, site_engineer_id: staff.engineer.id });
  const vendor = (await api('post', '/vendors', staff.admin, vendorBody())).body.vendor;
  return { ...staff, project, vendor, base: `/procurement/${project.id}` };
};
const quote = (ctx, extra = {}, user = ctx.buyer) => api('post', `${ctx.base}/quotations`, user, {
  vendor_id: ctx.vendor.id, valid_until: today(30), items: [{ description: 'Cement bags', unit: 'Bag', quantity: 100, unit_price: 400, tax_rate: 18 }, { description: 'Steel', unit: 'Kg', quantity: 50, unit_price: 100, discount_pct: 10 }], ...extra,
}, { 'Idempotency-Key': key() });
const approved = async (ctx, extra) => {
  const q = (await quote(ctx, extra)).body.quotation;
  for (const a of ['submit', 'review']) assert.equal((await api('post', `${ctx.base}/quotations/${q.id}/${a}`, ctx.buyer, {})).status, 200);
  assert.equal((await api('post', `${ctx.base}/quotations/${q.id}/approve`, ctx.admin, {})).status, 200);
  return q;
};
const makePo = async (ctx, total = {}) => {
  const q = await approved(ctx, total.quote);
  const po = (await api('post', `${ctx.base}/quotations/${q.id}/convert`, ctx.buyer, { payment_terms: '30 days' })).body.purchase_order;
  return { q, po };
};
const pay = (ctx, user, id, body, k) => api('post', `${ctx.base}/purchase-orders/${id}/payments`, user, { payment_mode: 'Bank Transfer', ...body }, k ? { 'Idempotency-Key': k } : {});
const ledger = async (projectId) => (await pool.query("SELECT entry_type, category, amount, voucher_no FROM project_finance WHERE project_id = $1 AND source_module = 'po_payment' ORDER BY id", [projectId])).rows;

describe('money arithmetic', () => {
  test('exact paise maths', () => {
    assert.equal(toPaise(0.1 + 0.2), 30);
    assert.deepEqual(priceLine({ quantity: 3, unit_price: 99.99, discount_pct: 10, tax_rate: 18 }), { gross: 29997, discount: 3000, tax: 4859, total: 31856 });
    assert.deepEqual(totalsOf([priceLine({ quantity: 100, unit_price: 1200 })]), { subtotal: 120000, discount_total: 0, tax_total: 0, grand_total: 120000 });
  });
});

describe('vendors and product catalog (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('vendor directory: fields, validation, filters, pagination, status rules, safe delete', async () => {
    const { admin, pm, buyer, accountant, engineer, client } = await makeStaff();
    const body = vendorBody();
    const created = await api('post', '/vendors', buyer, body);
    assert.equal(created.status, 201);
    assert.equal(created.body.vendor.vendor_type, 'supplier');
    assert.equal(created.body.vendor.tax_id, '29ABCDE1234F1Z5');
    assert.equal(created.body.vendor.insurance_status, 'valid');
    for (const bad of [{ name: '' }, { ...body, name: `${body.name}x`, vendor_type: 'alien' }, { ...body, name: `${body.name}y`, email: 'nope' }, { ...body, name: `${body.name}z`, tax_id: '!!bad!!' }, { ...body, name: `${body.name}w`, phone: 'abc' }]) assert.equal((await api('post', '/vendors', admin, bad)).status, 400);
    assert.equal((await api('post', '/vendors', admin, { ...body, name: body.name.toUpperCase() })).status, 409);
    for (const u of [accountant, engineer, client]) assert.equal((await api('post', '/vendors', u, vendorBody())).status, 403);
    const id = created.body.vendor.id;
    const expiring = (await api('post', '/vendors', admin, vendorBody({ insurance_expiry: today(10), vendor_type: 'consultant' }))).body.vendor;
    assert.equal(expiring.insurance_status, 'expiring');
    assert.equal((await api('post', '/vendors', admin, vendorBody({ insurance_expiry: today(-1) }))).body.vendor.insurance_status, 'expired');
    assert.equal((await api('post', '/vendors', admin, vendorBody({ insurance_expiry: null }))).body.vendor.insurance_status, 'missing');
    const typed = await api('get', `/vendors?type=consultant&search=${encodeURIComponent(TEST_PREFIX)}&page=1&limit=2`, pm);
    assert.ok(typed.body.vendors.every((x) => x.vendor_type === 'consultant'));
    assert.equal(typed.body.pagination.page, 1);
    assert.equal((await api('get', '/vendors?type=bogus', pm)).status, 400);
    // deactivation (procurement) is allowed; blacklisting only by admin and needs a reason
    assert.equal((await api('patch', `/vendors/${id}/status`, buyer, { status: 'inactive' })).body.vendor.status, 'inactive');
    assert.equal((await api('get', `/vendors?status=inactive&search=${encodeURIComponent(body.name)}`, pm)).body.vendors.length, 1);
    assert.equal((await api('patch', `/vendors/${id}/status`, buyer, { status: 'blacklisted', reason: 'x' })).status, 403);
    assert.equal((await api('patch', `/vendors/${id}/status`, admin, { status: 'blacklisted' })).status, 400);
    assert.equal((await api('patch', `/vendors/${id}/status`, admin, { status: 'blacklisted', reason: 'Poor quality' })).body.vendor.status, 'blacklisted');
    assert.equal((await api('patch', `/vendors/${id}/status`, buyer, { status: 'active' })).status, 403);
    assert.equal((await api('patch', `/vendors/${id}`, buyer, { status: 'active' })).status, 403);
    assert.equal((await api('patch', `/vendors/${id}/status`, admin, { status: 'active' })).body.vendor.status, 'active');
    assert.equal((await api('patch', `/vendors/${id}`, admin, { notes: 'stale', version: 1 })).status, 409);
    const ov = await api('get', `/vendors/${id}/overview`, admin);
    assert.equal(ov.status, 200);
    assert.deepEqual(ov.body.dependencies, { quotations: 0, purchase_orders: 0, subcontracts: 0, bid_packages: 0 });
    assert.equal((await api('delete', `/vendors/${id}`, pm)).status, 403);
    assert.equal((await api('delete', `/vendors/${id}`, admin)).status, 200);
    assert.equal((await api('get', `/vendors/${id}/overview`, admin)).status, 404);
    const hist = (await api('get', `/audit-trail?entity_type=vendor&search=${encodeURIComponent(body.name)}&limit=50`, admin)).body.events.map((e) => e.action_type);
    for (const a of ['created', 'status_changed', 'blacklisted', 'deleted']) assert.ok(hist.includes(a), a);
  });

  test('a vendor with history cannot be deleted and a blacklisted vendor cannot receive quotations', async () => {
    const ctx = await setup();
    await quote(ctx);
    const refused = await api('delete', `/vendors/${ctx.vendor.id}`, ctx.admin);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'VENDOR_HAS_HISTORY');
    await api('patch', `/vendors/${ctx.vendor.id}/status`, ctx.admin, { status: 'blacklisted', reason: 'Test' });
    assert.equal((await quote(ctx)).status, 422);
    const ov = await api('get', `/vendors/${ctx.vendor.id}/overview`, ctx.accountant);
    assert.equal(ov.body.quotations.length, 1);
    const eng = await api('get', `/vendors/${ctx.vendor.id}/overview`, ctx.engineer);
    assert.equal(eng.body.quotations, undefined);
  });

  test('product catalog: CRUD, filters, duplicates, price history, safe delete', async () => {
    const ctx = await setup();
    const name = `${TEST_PREFIX} Cement ${uid()}`;
    const created = await api('post', '/products', ctx.buyer, { name, unit: 'Bag', category: 'Materials', default_price: 400, description: 'OPC 53' });
    assert.equal(created.status, 201);
    const pid = created.body.product.id;
    assert.equal((await api('post', '/products', ctx.admin, { name: name.toUpperCase(), unit: 'Bag' })).status, 409);
    assert.equal((await api('post', '/products', ctx.admin, { name: 'x', unit: '' })).status, 400);
    assert.equal((await api('post', '/products', ctx.admin, { name: `${name}2`, unit: 'Bag', default_price: -1 })).status, 400);
    assert.equal((await api('post', '/products', ctx.accountant, { name: `${name}3`, unit: 'Bag' })).status, 403);
    assert.equal((await api('get', `/products?category=Materials&search=${encodeURIComponent(name)}`, ctx.engineer)).body.products.length, 1);
    // quote with the product: price prefilled from the catalog, then the catalog changes
    const q = (await api('post', `${ctx.base}/quotations`, ctx.buyer, { vendor_id: ctx.vendor.id, items: [{ product_id: pid, quantity: 10 }] })).body;
    assert.equal(q.items[0].unit_price, '400.00');
    assert.equal(q.items[0].description, name);
    assert.equal((await api('patch', `/products/${pid}`, ctx.buyer, { default_price: 999 })).body.product.default_price, '999.00');
    assert.equal((await api('get', `${ctx.base}/quotations/${q.quotation.id}`, ctx.buyer)).body.items[0].unit_price, '400.00');
    assert.equal((await api('patch', `/products/${pid}`, ctx.buyer, { status: 'inactive' })).body.product.status, 'inactive');
    assert.equal((await api('delete', `/products/${pid}`, ctx.admin)).status, 409);
    const free = (await api('post', '/products', ctx.admin, { name: `${name} free`, unit: 'Nos' })).body.product;
    assert.equal((await api('delete', `/products/${free.id}`, ctx.admin)).status, 200);
  });
});

describe('quotations, purchase orders and payments (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('quotation totals are computed on the server and the lifecycle is enforced', async () => {
    const ctx = await setup();
    const res = await quote(ctx, { items: [{ description: 'A', unit: 'Nos', quantity: 3, unit_price: 99.99, discount_pct: 10, tax_rate: 18, line_total: 1 }], grand_total: 1 });
    assert.equal(res.status, 201);
    assert.match(res.body.quotation.quote_no, /^QTN-\d{4}-\d{4}$/);
    assert.equal(Number(res.body.quotation.subtotal), 299.97);
    assert.equal(Number(res.body.quotation.discount_total), 30);
    assert.equal(Number(res.body.quotation.tax_total), 48.59);
    assert.equal(Number(res.body.quotation.grand_total), 318.56);
    const id = res.body.quotation.id;
    // invalid input
    for (const items of [[], [{ description: 'x', unit: 'n', quantity: 0, unit_price: 1 }], [{ description: 'x', unit: 'n', quantity: 1, unit_price: -5 }], [{ description: 'x', unit: 'n', quantity: 1, unit_price: 1, tax_rate: 101 }], [{ description: 'x', unit: 'n', quantity: 1 }]]) assert.equal((await quote(ctx, { items })).status, 400);
    assert.equal((await quote(ctx, { valid_until: today(-5), quote_date: today() })).status, 400);
    // roles
    assert.equal((await quote(ctx, {}, ctx.accountant)).status, 403);
    assert.equal((await quote(ctx, {}, ctx.engineer)).status, 403);
    assert.equal((await quote(ctx, {}, ctx.client)).status, 403);
    // edit a draft recalculates totals
    const edited = await api('patch', `${ctx.base}/quotations/${id}`, ctx.buyer, { items: [{ description: 'B', unit: 'Nos', quantity: 2, unit_price: 50 }] });
    assert.equal(Number(edited.body.quotation.grand_total), 100);
    // transitions
    assert.equal((await api('post', `${ctx.base}/quotations/${id}/approve`, ctx.admin, {})).status, 422);
    assert.equal((await api('post', `${ctx.base}/quotations/${id}/submit`, ctx.buyer, {})).status, 200);
    assert.equal((await api('post', `${ctx.base}/quotations/${id}/submit`, ctx.buyer, {})).body.changed, false);
    assert.equal((await api('patch', `${ctx.base}/quotations/${id}`, ctx.buyer, { notes: 'late' })).status, 422);
    assert.equal((await api('post', `${ctx.base}/quotations/${id}/review`, ctx.buyer, {})).status, 200);
    for (const u of [ctx.buyer, ctx.pm, ctx.accountant, ctx.engineer]) assert.equal((await api('post', `${ctx.base}/quotations/${id}/approve`, u, {})).status, 403, u.role);
    assert.equal((await api('post', `${ctx.base}/quotations/${id}/reject`, ctx.admin, {})).status, 400);
    assert.equal((await api('post', `${ctx.base}/quotations/${id}/reject`, ctx.admin, { note: 'Too expensive' })).body.quotation.status, 'rejected');
    assert.equal((await api('post', `${ctx.base}/quotations/${id}/cancel`, ctx.buyer, {})).status, 422);
    assert.equal((await api('post', `${ctx.base}/quotations/${id}/convert`, ctx.buyer, {})).status, 422);
    assert.equal((await api('post', `${ctx.base}/quotations/${id}/teleport`, ctx.admin, {})).status, 404);
  });

  test('conversion is atomic, repeatable and concurrency safe; the quotation becomes converted', async () => {
    const ctx = await setup();
    const q = await approved(ctx);
    const results = await Promise.all(Array.from({ length: 6 }, () => api('post', `${ctx.base}/quotations/${q.id}/convert`, ctx.buyer, {})));
    assert.ok(results.every((r) => [200, 201].includes(r.status)), results.map((r) => r.status).join());
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(new Set(results.map((r) => r.body.purchase_order.id)).size, 1);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM purchase_orders WHERE quotation_id = $1', [q.id])).rows[0].n, 1);
    const after = await api('get', `${ctx.base}/quotations/${q.id}`, ctx.buyer);
    assert.equal(after.body.quotation.status, 'converted');
    assert.ok(after.body.quotation.purchase_order_id);
    const po = results[0].body.purchase_order;
    assert.equal(po.status, 'draft');
    assert.equal(po.po_no, null);
    assert.equal(Number(po.grand_total), Number(after.body.quotation.grand_total));
    // line snapshots survive later catalog changes; draft is editable, issue numbers it
    const items = (await api('get', `${ctx.base}/purchase-orders/${po.id}`, ctx.buyer)).body.items;
    assert.equal(items.length, 2);
    const edit = await api('patch', `${ctx.base}/purchase-orders/${po.id}`, ctx.buyer, { notes: 'Deliver to gate 2' });
    assert.equal(edit.body.purchase_order.notes, 'Deliver to gate 2');
    assert.equal((await api('post', `${ctx.base}/purchase-orders/${po.id}/issue`, ctx.accountant, {})).status, 403);
    const issued = await api('post', `${ctx.base}/purchase-orders/${po.id}/issue`, ctx.buyer, {});
    assert.match(issued.body.purchase_order.po_no, /^PO-\d{4}-\d{4}$/);
    assert.equal((await api('post', `${ctx.base}/purchase-orders/${po.id}/issue`, ctx.buyer, {})).body.issued, false);
    assert.equal((await api('patch', `${ctx.base}/purchase-orders/${po.id}`, ctx.buyer, { notes: 'x' })).status, 422);
    // an unapproved or cross-project quotation cannot be converted
    const draft = (await quote(ctx)).body.quotation;
    assert.equal((await api('post', `${ctx.base}/quotations/${draft.id}/convert`, ctx.buyer, {})).status, 422);
    const other = await makeProject(ctx.admin, { budget: 5000 });
    assert.equal((await api('post', `/procurement/${other.project.id}/quotations/${q.id}/convert`, ctx.admin, {})).status, 404);
  });

  test('vendor payments: advance, partial, full, excess, duplicates, outstanding and ledger reconciliation', async () => {
    const ctx = await setup();
    const { po } = await makePo(ctx, { quote: { items: [{ description: 'Lot', unit: 'Lot', quantity: 1, unit_price: 100000 }] } });
    assert.equal((await pay(ctx, ctx.admin, po.id, { payment_type: 'advance', amount: 1000 })).status, 422); // not issued yet
    await api('post', `${ctx.base}/purchase-orders/${po.id}/issue`, ctx.buyer, {});
    assert.equal((await pay(ctx, ctx.buyer, po.id, { payment_type: 'partial', amount: 1000 })).status, 403);
    assert.equal((await pay(ctx, ctx.pm, po.id, { payment_type: 'partial', amount: 1000 })).status, 403);
    assert.equal((await pay(ctx, ctx.engineer, po.id, { payment_type: 'partial', amount: 1000 })).status, 403);
    for (const bad of [{ payment_type: 'partial', amount: 0 }, { payment_type: 'partial', amount: -5 }, { payment_type: 'bogus', amount: 5 }, { payment_type: 'partial', amount: 10.005 }, { payment_type: 'partial' }]) assert.equal((await pay(ctx, ctx.accountant, po.id, bad)).status, 400);
    assert.equal((await pay(ctx, ctx.accountant, po.id, { payment_type: 'partial', amount: 1000, payment_mode: 'Barter' })).status, 400);
    assert.equal((await pay(ctx, ctx.accountant, po.id, { payment_type: 'partial', amount: 1000, paid_on: today(3) })).status, 400);
    const k1 = key();
    const first = await pay(ctx, ctx.accountant, po.id, { payment_type: 'advance', amount: 30000, reference: 'UTR1' }, k1);
    assert.equal(first.status, 201);
    assert.equal(first.body.purchase_order.paid_total, 30000);
    // the same request key must not pay twice
    const again = await pay(ctx, ctx.accountant, po.id, { payment_type: 'advance', amount: 30000, reference: 'UTR1' }, k1);
    assert.equal(again.status, 200);
    assert.equal(again.body.created, false);
    const second = await pay(ctx, ctx.admin, po.id, { payment_type: 'partial', amount: 40000 }, key());
    assert.equal(second.body.purchase_order.paid_total, 70000);
    assert.equal(second.body.purchase_order.outstanding, 30000);
    assert.equal(second.body.purchase_order.payment_status, 'partial');
    assert.equal((await pay(ctx, ctx.admin, po.id, { payment_type: 'partial', amount: 30000.01 })).status, 422);
    // concurrent payments can never exceed the order
    const race = await Promise.all(Array.from({ length: 4 }, () => pay(ctx, ctx.accountant, po.id, { payment_type: 'partial', amount: 20000 }, key())));
    assert.equal(race.filter((r) => r.status === 201).length, 1);
    const afterRace = await api('get', `${ctx.base}/purchase-orders/${po.id}`, ctx.accountant);
    assert.equal(afterRace.body.purchase_order.outstanding, 10000);
    const full = await pay(ctx, ctx.accountant, po.id, { payment_type: 'full' }, key());
    assert.equal(full.body.purchase_order.paid_total, 100000);
    assert.equal(full.body.purchase_order.outstanding, 0);
    assert.equal(full.body.purchase_order.payment_status, 'paid');
    assert.equal((await pay(ctx, ctx.accountant, po.id, { payment_type: 'partial', amount: 1 })).status, 422);
    // exactly one ledger debit per payment, same amounts, vendor category; PO issue itself posted nothing
    const rows = await ledger(ctx.project.id);
    assert.equal(rows.length, 4);
    assert.ok(rows.every((r) => r.entry_type === 'expense' && r.category === 'vendor'));
    assert.equal(rows.reduce((n, r) => n + Number(r.amount), 0), 100000);
    const sheet = await api('get', `/projects/${ctx.project.id}/balance-sheet`, ctx.admin);
    assert.equal(sheet.status, 200);
    assert.ok(JSON.stringify(sheet.body).includes('Vendor Payments'));
    // cancelling a paid order is refused; payments are append-only in the database
    assert.equal((await api('post', `${ctx.base}/purchase-orders/${po.id}/cancel`, ctx.buyer, { reason: 'x' })).status, 422);
    await assert.rejects(pool.query('DELETE FROM purchase_order_payments WHERE purchase_order_id = $1', [po.id]), /append-only/);
    await assert.rejects(pool.query('UPDATE purchase_order_payments SET amount = 1 WHERE purchase_order_id = $1', [po.id]), /append-only/);
    // visibility: procurement officers see the payments, site engineers do not
    assert.equal((await api('get', `${ctx.base}/purchase-orders/${po.id}/payments`, ctx.engineer)).status, 403);
    assert.equal((await api('get', `${ctx.base}/purchase-orders/${po.id}/payments`, ctx.buyer)).body.payments.length, 4);
  });

  test('KPIs separate commitments, payments and liabilities; a PO is not cash', async () => {
    const ctx = await setup();
    const { po } = await makePo(ctx, { quote: { items: [{ description: 'Lot', unit: 'Lot', quantity: 1, unit_price: 50000 }] } });
    let k = (await api('get', `${ctx.base}/summary`, ctx.admin)).body.kpis;
    assert.equal(k.total_committed, 0); // a draft is not a commitment
    assert.equal(k.pending_approvals, 0);
    await api('post', `${ctx.base}/purchase-orders/${po.id}/issue`, ctx.buyer, {});
    k = (await api('get', `${ctx.base}/summary`, ctx.admin)).body.kpis;
    assert.equal(k.total_committed, 50000);
    assert.equal(k.open_purchase_orders, 1);
    assert.equal(k.vendor_payments_due, 50000);
    assert.equal(k.vendor_payments_made, 0);
    assert.equal(k.budget_variance, 950000);
    assert.equal((await ledger(ctx.project.id)).length, 0); // issuing posted no cash
    await pay(ctx, ctx.accountant, po.id, { payment_type: 'partial', amount: 20000 });
    k = (await api('get', `${ctx.base}/summary`, ctx.admin)).body.kpis;
    assert.deepEqual([k.total_committed, k.vendor_payments_due, k.vendor_payments_made], [50000, 30000, 20000]);
    const q2 = (await quote(ctx)).body.quotation;
    await api('post', `${ctx.base}/quotations/${q2.id}/submit`, ctx.buyer, {});
    assert.equal((await api('get', `${ctx.base}/summary`, ctx.admin)).body.kpis.pending_approvals, 1);
    const eng = (await api('get', `${ctx.base}/summary`, ctx.engineer)).body.kpis;
    assert.equal(eng.total_committed, undefined);
    assert.equal(eng.pending_approvals, 1);
    // cancelling an unpaid issued order releases the commitment
    const second = await makePo(ctx, { quote: { items: [{ description: 'L2', unit: 'Lot', quantity: 1, unit_price: 1000 }] } });
    await api('post', `${ctx.base}/purchase-orders/${second.po.id}/issue`, ctx.buyer, {});
    assert.equal((await api('post', `${ctx.base}/purchase-orders/${second.po.id}/cancel`, ctx.buyer, {})).status, 400);
    assert.equal((await api('post', `${ctx.base}/purchase-orders/${second.po.id}/cancel`, ctx.buyer, { reason: 'Changed plan' })).body.purchase_order.status, 'cancelled');
    assert.equal((await api('get', `${ctx.base}/summary`, ctx.admin)).body.kpis.total_committed, 50000);
  });

  test('cross-project and role access', async () => {
    const ctx = await setup();
    const { project: unassigned } = await makeProject(ctx.admin, { budget: 100 });
    assert.equal((await api('get', `/procurement/${unassigned.id}/quotations`, ctx.engineer)).status, 404);
    assert.equal((await api('get', `${ctx.base}/quotations`, ctx.engineer)).status, 200);
    for (const u of [ctx.client]) for (const p of ['quotations', 'purchase-orders', 'bid-packages', 'summary']) assert.equal((await api('get', `${ctx.base}/${p}`, u)).status, 403, `${p}`);
    assert.equal((await api('get', '/products', ctx.client)).status, 403);
    assert.equal((await api('get', '/vendors', ctx.client)).status, 403);
    const q = (await quote(ctx)).body.quotation;
    assert.equal((await api('get', `/procurement/${unassigned.id}/quotations/${q.id}`, ctx.admin)).status, 404);
  });

  test('purchase order PDF, WhatsApp link and email confirmation', async () => {
    const ctx = await setup();
    const { po } = await makePo(ctx);
    const draftPdf = await api('get', `${ctx.base}/purchase-orders/${po.id}/pdf`, ctx.buyer).buffer().parse((r, cb) => { const c = []; r.on('data', (x) => c.push(x)); r.on('end', () => cb(null, Buffer.concat(c))); });
    assert.equal(draftPdf.status, 200);
    assert.equal(draftPdf.headers['content-type'], 'application/pdf');
    assert.equal(draftPdf.body.subarray(0, 4).toString(), '%PDF');
    assert.equal((await api('get', `${ctx.base}/purchase-orders/${po.id}/whatsapp`, ctx.buyer)).status, 409); // not issued
    await api('post', `${ctx.base}/purchase-orders/${po.id}/issue`, ctx.buyer, {});
    const wa = await api('get', `${ctx.base}/purchase-orders/${po.id}/whatsapp`, ctx.buyer);
    assert.match(wa.body.url, /^https:\/\/wa\.me\/91\d+/);
    assert.match(wa.body.note, /does not send anything/);
    const prev = await api('get', `${ctx.base}/purchase-orders/${po.id}/email`, ctx.buyer);
    assert.equal(prev.body.recipient, 'sales@example.test');
    assert.equal((await api('post', `${ctx.base}/purchase-orders/${po.id}/email`, ctx.buyer, {})).status, 400);
    assert.equal((await api('post', `${ctx.base}/purchase-orders/${po.id}/email`, ctx.buyer, { confirm_recipient: 'someone@else.test' })).status, 400);
    assert.equal((await api('post', `${ctx.base}/purchase-orders/${po.id}/email`, ctx.accountant, { confirm_recipient: 'sales@example.test' })).status, 403);
  });

  test('bid packages: comparison, no automatic award, admin-only award, conversion linkage', async () => {
    const ctx = await setup();
    const v2 = (await api('post', '/vendors', ctx.admin, vendorBody())).body.vendor;
    const v3 = (await api('post', '/vendors', ctx.admin, vendorBody())).body.vendor;
    const bidRes = await api('post', `${ctx.base}/bid-packages`, ctx.buyer, { title: 'Cement supply', scope: 'OPC 53', items: [{ description: 'Cement', unit: 'Bag', quantity: 100 }], vendor_ids: [ctx.vendor.id, v2.id], deadline: today(5) }, { 'Idempotency-Key': key() });
    assert.equal(bidRes.status, 201);
    assert.match(bidRes.body.bid_package.bid_no, /^BID-\d{4}-\d{4}$/);
    const bid = bidRes.body.bid_package;
    assert.equal((await api('post', `${ctx.base}/bid-packages`, ctx.accountant, { title: 'x', vendor_ids: [ctx.vendor.id] })).status, 403);
    assert.equal((await api('post', `${ctx.base}/bid-packages`, ctx.buyer, { title: 'x', vendor_ids: [] })).status, 400);
    const bidQuote = (vendor, price) => quote(ctx, { vendor_id: vendor.id, bid_package_id: bid.id, items: [{ description: 'Cement', unit: 'Bag', quantity: 100, unit_price: price }] });
    const a = (await bidQuote(ctx.vendor, 420)).body.quotation;
    const b = (await bidQuote(v2, 380)).body.quotation;
    assert.equal((await bidQuote(v3, 300)).status, 422); // not invited
    const cmp = (await api('get', `${ctx.base}/bid-packages/${bid.id}`, ctx.buyer)).body;
    assert.equal(cmp.comparison.length, 2);
    assert.equal(cmp.comparison.find((x) => x.is_lowest).id, b.id);
    assert.equal(cmp.bid_package.status, 'open'); // nothing awarded automatically
    // approving a quotation from the cheapest vendor is still a separate, authorised step
    assert.equal((await api('post', `${ctx.base}/bid-packages/${bid.id}/award`, ctx.buyer, { quotation_id: b.id, note: 'cheapest' })).status, 403);
    assert.equal((await api('post', `${ctx.base}/bid-packages/${bid.id}/award`, ctx.pm, { quotation_id: b.id, note: 'cheapest' })).status, 403);
    assert.equal((await api('post', `${ctx.base}/bid-packages/${bid.id}/award`, ctx.admin, { quotation_id: b.id })).status, 400);
    assert.equal((await api('post', `${ctx.base}/quotations/${a.id}/convert`, ctx.buyer, {})).status, 422);
    const award = await api('post', `${ctx.base}/bid-packages/${bid.id}/award`, ctx.admin, { quotation_id: a.id, note: 'Better delivery terms' });
    assert.equal(award.body.bid_package.status, 'awarded');
    assert.equal(award.body.bid_package.awarded_quotation_id, a.id);
    assert.equal((await api('post', `${ctx.base}/bid-packages/${bid.id}/award`, ctx.admin, { quotation_id: b.id, note: 'again' })).status, 409);
    assert.equal((await quote(ctx, { bid_package_id: bid.id })).status, 422); // closed to new quotations
    // only the awarded quotation converts, and it is already approved by the award
    assert.equal((await api('post', `${ctx.base}/quotations/${b.id}/convert`, ctx.buyer, {})).status, 422);
    const conv = await api('post', `${ctx.base}/quotations/${a.id}/convert`, ctx.buyer, {});
    assert.equal(conv.status, 201);
    assert.equal(conv.body.purchase_order.vendor_id, ctx.vendor.id);
  });

  test('audit events with correct actors, rollback leaves nothing, and no secrets', async () => {
    const ctx = await setup();
    const { q, po } = await makePo(ctx, { quote: { items: [{ description: 'Lot', unit: 'Lot', quantity: 1, unit_price: 1000 }] } });
    await api('post', `${ctx.base}/purchase-orders/${po.id}/issue`, ctx.buyer, {});
    await pay(ctx, ctx.accountant, po.id, { payment_type: 'partial', amount: 400, reference: 'UTR-77' });
    const events = (await api('get', `/audit-trail?project_id=${ctx.project.id}&module=procurement&limit=100`, ctx.admin)).body.events;
    const find = (action, type) => events.find((e) => e.action_type === action && e.entity_type === type);
    assert.equal(find('created', 'quotation').actor_role, 'procurement_officer');
    assert.equal(find('approved', 'quotation').actor_role, 'admin');
    assert.equal(find('converted', 'quotation').entity_label, q.quote_no);
    assert.equal(find('issued', 'purchase_order').actor_role, 'procurement_officer');
    const paid = find('paid', 'po_payment');
    assert.equal(paid.actor_role, 'accountant');
    assert.ok(paid.changes.some((c) => c.field === 'amount' && c.updated === '400'));
    // a failing payment (excess) leaves neither a payment row, a ledger row nor an audit event
    const before = events.length;
    assert.equal((await pay(ctx, ctx.accountant, po.id, { payment_type: 'partial', amount: 99999 })).status, 422);
    assert.equal((await ledger(ctx.project.id)).length, 1);
    assert.equal((await api('get', `/audit-trail?project_id=${ctx.project.id}&module=procurement&limit=100`, ctx.admin)).body.events.length, before);
    assert.equal(JSON.stringify(events).includes('password'), false);
  });
});
