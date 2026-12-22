import './setup.js';
import assert from 'node:assert/strict';
import { after, afterEach, describe, test } from 'node:test';
import request from 'supertest';
import app from '../app.js';
import pool, { closePool } from '../config/db.js';
import { setTransport } from '../config/email.js';
import { cleanup, pdfText, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api } from './projectHelpers.js';
import { today } from '../services/projectValidation.js';
import { fakeTransport } from './enquiryHelpers.js';
import { financeSetup, income, issued, ledgerRows, overview, payInvoice } from './financeHelpers.js';

after(async () => {
  await cleanup();
  await closePool();
});
afterEach(() => setTransport(null));

let seq = 0;
const expense = (ctx, body, user = ctx.accountant, key) => api('post', `${ctx.base}/expenses`, user, { payment_mode: 'Cash', ...body }, key ? { 'Idempotency-Key': key } : {});
const category = async (ctx, name = `${TEST_PREFIX} Cat ${(seq += 1)}`) => (await api('post', '/finance/expense-categories', ctx.accountant, { name })).body.category;
const balanceSheet = async (ctx) => (await api('get', `/projects/${ctx.project.id}/balance-sheet`, ctx.admin)).body;

async function addWorker(ctx, wage = 1000) {
  const cat = (await api('post', '/labour/categories', ctx.admin, { name: `${TEST_PREFIX} Mason ${(seq += 1)}` })).body.category;
  const w = await api('post', `/projects/${ctx.project.id}/labour`, ctx.admin, { name: `${TEST_PREFIX} Worker ${(seq += 1)}`, phone: `9${String(Date.now()).slice(-6)}${String(seq).padStart(3, '0')}`, category_id: cat.id, joining_date: today(-10), daily_wage: wage });
  return w.body.worker;
}
async function addSubcontract(ctx, value = 50000) {
  const vendor = (await api('post', '/vendors', ctx.admin, { name: `${TEST_PREFIX} Vendor ${(seq += 1)}`, trade: 'Electrical', phone: '9000000001', insurance_provider: 'Acme', insurance_policy_no: 'P1', insurance_expiry: today(200) })).body.vendor;
  const sc = (await api('post', `/projects/${ctx.project.id}/subcontractors`, ctx.pm, { vendor_id: vendor.id, scope: 'Wiring', contract_value: value })).body.subcontract;
  return { vendor, sc };
}

describe('Add Expense and the ledger (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('categories: duplicates ignore case and spacing, archive only when unused, system names are protected', async () => {
    const ctx = await financeSetup();
    const name = `${TEST_PREFIX} Scaffolding ${(seq += 1)}`;
    const made = await api('post', '/finance/expense-categories', ctx.accountant, { name });
    assert.equal(made.status, 201);
    assert.equal((await api('post', '/finance/expense-categories', ctx.admin, { name: `  ${name.toUpperCase()} ` })).status, 409);
    assert.equal((await api('post', '/finance/expense-categories', ctx.admin, { name: name.replace(' ', '    ') })).status, 409);
    assert.equal((await api('post', '/finance/expense-categories', ctx.pm, { name: 'x' })).status, 403);
    assert.equal((await api('post', '/finance/expense-categories', ctx.admin, { name: '' })).status, 400);
    assert.ok((await api('get', '/finance/expense-categories', ctx.pm)).body.categories.some((c) => c.id === made.body.category.id));
    const system = (await api('get', '/finance/expense-categories', ctx.admin)).body.categories.find((c) => c.is_system);
    assert.equal((await api('patch', `/finance/expense-categories/${system.id}`, ctx.admin, { name: 'Renamed' })).status, 409);
    assert.equal((await api('patch', `/finance/expense-categories/${made.body.category.id}`, ctx.admin, { name: `${name} v2` })).status, 200);
    const used = await expense(ctx, { source: 'other', category_id: made.body.category.id, description: 'Poles', amount: 1000 });
    assert.equal(used.status, 201);
    assert.equal((await api('patch', `/finance/expense-categories/${made.body.category.id}`, ctx.admin, { archived: true })).body.code, 'IN_USE');
    const spare = await category(ctx);
    assert.equal((await api('patch', `/finance/expense-categories/${spare.id}`, ctx.admin, { archived: true })).status, 200);
    assert.ok(!(await api('get', '/finance/expense-categories', ctx.admin)).body.categories.some((c) => c.id === spare.id), 'archived categories leave the dropdown');
    assert.equal((await expense(ctx, { source: 'other', category_id: spare.id, description: 'x', amount: 5 })).status, 400);
  });

  test('direct expense with GST: gross is the money released, one ledger debit, tax fields stored', async () => {
    const ctx = await financeSetup();
    const cat = await category(ctx);
    const res = await expense(ctx, { source: 'other', category_id: cat.id, description: 'Cement bags', amount: 10000, amount_mode: 'exclusive', tax_treatment: 'gst', gst_rate: 18, bill_ref: 'SB-77', payment_type: 'full' }, ctx.accountant, 'exp-key-0001');
    assert.equal(res.status, 201);
    assert.equal(res.body.amount, 11800);
    const row = (await pool.query('SELECT taxable_amount::float8 AS t, gst_amount::float8 AS g, amount::float8 AS a, gst_rate::float8 AS r FROM direct_expenses WHERE id = $1', [res.body.payment_id])).rows[0];
    assert.deepEqual([row.t, row.g, row.a, row.r], [10000, 1800, 11800, 18]);
    const debits = await ledgerRows(ctx.project.id, "AND entry_type = 'expense'");
    assert.deepEqual(debits.map((d) => d.amount), [11800]);
    const again = await expense(ctx, { source: 'other', category_id: cat.id, description: 'Cement bags', amount: 10000, amount_mode: 'exclusive', tax_treatment: 'gst', gst_rate: 18 }, ctx.accountant, 'exp-key-0001');
    assert.equal(again.body.created, false);
    assert.equal((await ledgerRows(ctx.project.id, "AND entry_type = 'expense'")).length, 1);
    const log = (await api('get', `${ctx.base}/expenses`, ctx.admin)).body;
    assert.equal(log.expenses.length, 1);
    assert.equal(log.expenses[0].category_name, cat.name);
    assert.equal(log.expenses[0].gst_amount, 1800);
    assert.equal((await expense(ctx, { source: 'other', description: 'no category', amount: 5 })).status, 400);
    assert.equal((await expense(ctx, { source: 'other', category_id: cat.id, description: 'bad', amount: -1 })).status, 400);
    assert.equal((await expense(ctx, { source: 'other', category_id: cat.id, description: 'bad', amount: 5, phase_id: 999999999 })).status, 400);
    assert.equal((await expense(ctx, { source: 'other', category_id: cat.id, description: 'x', amount: 5 }, ctx.pm)).status, 403);
    assert.equal((await expense(ctx, { source: 'other', category_id: cat.id, description: 'x', amount: 5 }, ctx.engineer)).status, 403);
  });

  test('vendor payment: needs a real active vendor; recorded as a vendor debit', async () => {
    const ctx = await financeSetup();
    const { vendor } = await addSubcontract(ctx);
    assert.equal((await expense(ctx, { source: 'vendor', description: 'Hardware', amount: 100 })).status, 400);
    assert.equal((await expense(ctx, { source: 'vendor', vendor_id: 999999999, description: 'Hardware', amount: 100 })).status, 400);
    const ok = await expense(ctx, { source: 'vendor', vendor_id: vendor.id, description: 'Hardware', amount: 2500, payment_type: 'advance' });
    assert.equal(ok.status, 201);
    const row = (await ledgerRows(ctx.project.id, "AND source_module = 'direct_expense'"))[0];
    assert.deepEqual([row.category, row.amount], ['vendor', 2500]);
  });

  test('Workflow 5: labour payment from Finance uses the Labour service: one debit, history, balances', async () => {
    const ctx = await financeSetup();
    const worker = await addWorker(ctx);
    const assignment = worker.assignment_id ?? worker.id;
    const opts = (await api('get', `${ctx.base}/expense-options`, ctx.accountant)).body;
    assert.ok(opts.workers.some((w) => w.assignment_id === assignment), 'assigned workers are offered');
    const res = await expense(ctx, { source: 'labour', assignment_id: assignment, payment_type: 'advance', amount: 1000 });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.amount, 1000);
    const history = (await api('get', `/projects/${ctx.project.id}/labour/${assignment}/payments`, ctx.admin)).body;
    assert.equal(history.payments.length, 1);
    assert.equal(history.balance.advance, 1000);
    const rows = await ledgerRows(ctx.project.id, "AND entry_type = 'expense'");
    assert.deepEqual(rows.map((r) => [r.source_module, r.amount]), [['labour_payment', 1000]], 'exactly one ledger debit, no second finance expense');
    assert.equal((await ledgerRows(ctx.project.id)).filter((r) => r.source_module === 'direct_expense').length, 0);
    const sheet = await balanceSheet(ctx);
    assert.equal(sheet.ledger.rows.filter((r) => r.debit === 1000).length, 1);
    assert.equal((await overview(ctx)).kpis.expense, 1000);
    assert.equal((await expense(ctx, { source: 'labour', assignment_id: assignment, payment_type: 'partial', amount: 5 })).status, 422, 'partial without a due is refused by Labour rules');
    const dup = await expense(ctx, { source: 'labour', assignment_id: assignment, payment_type: 'advance', amount: 500 }, ctx.accountant, 'lab-key-00001');
    const dup2 = await expense(ctx, { source: 'labour', assignment_id: assignment, payment_type: 'advance', amount: 500 }, ctx.accountant, 'lab-key-00001');
    assert.equal(dup.status, 201);
    assert.equal(dup2.body.created, false);
    assert.equal((await ledgerRows(ctx.project.id, "AND source_module = 'labour_payment'")).length, 2);
  });

  test('Workflow 6: subcontractor payment through Finance; draft refused; exceeding the contract refused', async () => {
    const ctx = await financeSetup();
    const { sc } = await addSubcontract(ctx, 50000);
    assert.equal((await expense(ctx, { source: 'subcontractor', subcontract_id: sc.id, payment_type: 'advance', amount: 1000 })).body.code, 'NOT_EXECUTED', 'draft contracts take no payments');
    await api('post', `/projects/${ctx.project.id}/subcontractors/${sc.id}/execute`, ctx.pm);
    const opts = (await api('get', `${ctx.base}/expense-options`, ctx.accountant)).body;
    assert.equal(opts.subcontracts.find((s) => s.id === sc.id).remaining, 50000);
    const adv = await expense(ctx, { source: 'subcontractor', subcontract_id: sc.id, payment_type: 'advance', amount: 20000 });
    assert.equal(adv.status, 201);
    assert.equal(adv.body.subcontract.paid_total, 20000);
    assert.equal((await expense(ctx, { source: 'subcontractor', subcontract_id: sc.id, payment_type: 'partial', amount: 40000 })).body.code, 'EXCEEDS_CONTRACT');
    const full = await expense(ctx, { source: 'subcontractor', subcontract_id: sc.id, payment_type: 'full' });
    assert.equal(full.body.subcontract.paid_total, 50000);
    assert.deepEqual((await ledgerRows(ctx.project.id, "AND entry_type = 'expense'")).map((r) => [r.source_module, r.amount]), [['subcontract_payment', 20000], ['subcontract_payment', 30000]]);
    assert.equal((await expense(ctx, { source: 'subcontractor', subcontract_id: sc.id, payment_type: 'full' })).body.code, 'NOTHING_DUE');
  });

  test('Workflow 7: equipment cost is posted once through Finance; duplicates are rejected', async () => {
    const ctx = await financeSetup();
    const asset = (await api('post', '/assets', ctx.pm, { name: `${TEST_PREFIX} Excavator ${(seq += 1)}`, ownership: 'owned', registration_no: `TN-${Date.now()}-${seq}`, hour_meter: 10 })).body.asset;
    await api('post', `/assets/${asset.id}/deploy`, ctx.pm, { project_id: ctx.project.id, deployed_on: today(-10) });
    const usage = (await api('post', '/assets/usage', ctx.engineer, { project_id: ctx.project.id, asset_id: asset.id, usage_date: today(-1), operator_name: 'Ramesh', hours_worked: 8, fuel_cost: 15000 })).body.usage;
    assert.equal((await expense(ctx, { source: 'equipment', asset_id: asset.id })).body.code, 'NOTHING_TO_POST', 'unapproved usage is not payable');
    await api('post', `/assets/usage/${usage.id}/approve`, ctx.pm);
    const opts = (await api('get', `${ctx.base}/expense-options`, ctx.accountant)).body;
    assert.equal(opts.equipment.find((e) => e.asset_id === asset.id).unposted, 15000);
    assert.equal((await overview(ctx)).kpis.expense, 0, 'calculated cost is not cash');
    const res = await expense(ctx, { source: 'equipment', asset_id: asset.id });
    assert.equal(res.status, 201);
    assert.equal(res.body.amount, 15000);
    assert.equal((await expense(ctx, { source: 'equipment', asset_id: asset.id })).body.code, 'NOTHING_TO_POST', 'duplicate posting rejected');
    assert.deepEqual((await ledgerRows(ctx.project.id, "AND entry_type = 'expense'")).map((r) => [r.source_module, r.amount]), [['asset_posting', 15000]]);
    assert.equal((await api('get', `/projects/${ctx.project.id}/equipment`, ctx.admin)).status, 200);
    assert.equal((await overview(ctx)).kpis.expense, 15000);
  });

  test('reversal: admin only, once, traceable, nets the KPI; module-owned payments cannot be reversed', async () => {
    const ctx = await financeSetup();
    const cat = await category(ctx);
    const e = await expense(ctx, { source: 'other', category_id: cat.id, description: 'Wrong entry', amount: 3000 });
    const ledgerId = (await ledgerRows(ctx.project.id, "AND source_module = 'direct_expense'"))[0];
    const row = (await pool.query("SELECT id FROM project_finance WHERE project_id = $1 AND source_module = 'direct_expense'", [ctx.project.id])).rows[0];
    assert.equal(e.status, 201);
    assert.ok(ledgerId);
    const url = `${ctx.base}/expenses/${row.id}/reverse`;
    assert.equal((await api('post', url, ctx.accountant, { reason: 'x' })).status, 403, 'accountants record but do not reverse');
    assert.equal((await api('post', url, ctx.admin, {})).status, 400, 'a reason is required');
    const done = await api('post', url, ctx.admin, { reason: 'Entered twice' });
    assert.equal(done.status, 200);
    assert.equal((await api('post', url, ctx.admin, { reason: 'again' })).body.code, 'ALREADY_REVERSED');
    const all = await ledgerRows(ctx.project.id);
    assert.equal(all.length, 2, 'the original is preserved and a reversing entry is added');
    assert.equal(all[1].category, 'reversal');
    const o = await overview(ctx);
    assert.deepEqual([o.kpis.expense, o.kpis.revenue, o.kpis.net_cash], [0, 0, 0]);
    const sheet = await balanceSheet(ctx);
    assert.equal(sheet.cards.cash_balance, 0);
    assert.equal(sheet.reconciled, true);
    const log = (await api('get', `${ctx.base}/expenses`, ctx.admin)).body.expenses[0];
    assert.ok(log.reversed_at);
    assert.equal(log.reversible, false);
    const worker = await addWorker(ctx);
    await expense(ctx, { source: 'labour', assignment_id: worker.assignment_id ?? worker.id, payment_type: 'advance', amount: 100 });
    const lab = (await pool.query("SELECT id FROM project_finance WHERE project_id = $1 AND source_module = 'labour_payment'", [ctx.project.id])).rows[0];
    assert.equal((await api('post', `${ctx.base}/expenses/${lab.id}/reverse`, ctx.admin, { reason: 'x' })).body.code, 'REVERSAL_UNSUPPORTED');
    assert.equal((await overview(ctx)).kpis.expense, 100, 'the labour payment was left untouched');
  });

  test('Workflow 10: complete reconciliation across Finance, invoices, source modules, balance sheet and ledger', async () => {
    const ctx = await financeSetup({ budget: 1000000 });
    const co = await api('post', `/projects/${ctx.project.id}/change-orders`, ctx.admin, { title: `${TEST_PREFIX} variation ${(seq += 1)}`, category: 'Client Modification', estimated_cost: 50000, time_impact_days: 0, send_for_review: true });
    await api('post', `/projects/${ctx.project.id}/change-orders/${co.body.change_order.id}/approve`, ctx.admin, { confirm: true, approval_note: 'ok' });
    const pending = await api('post', `/projects/${ctx.project.id}/change-orders`, ctx.admin, { title: `${TEST_PREFIX} pending ${(seq += 1)}`, category: 'Other', estimated_cost: 75000, time_impact_days: 0, send_for_review: true });
    assert.equal(pending.status, 201);
    let o = await overview(ctx);
    assert.deepEqual([o.contract.original_contract, o.contract.approved_variations, o.contract.revised_contract, o.contract.pending_review_amount, o.contract.approved_count], [1000000, 50000, 1050000, 75000, 1]);
    assert.equal(o.kpis.revenue, 0, 'approval is not cash');

    const inv = (await issued(ctx, { amount: 300000, tax_treatment: 'gst', gst_rate: 18 })).body.invoice;
    assert.equal((await payInvoice(inv.id, ctx.accountant, { payment_type: 'partial', amount: 200000 })).status, 201);

    const worker = await addWorker(ctx);
    assert.equal((await expense(ctx, { source: 'labour', assignment_id: worker.assignment_id ?? worker.id, payment_type: 'advance', amount: 10000 })).status, 201);
    const { sc } = await addSubcontract(ctx, 60000);
    await api('post', `/projects/${ctx.project.id}/subcontractors/${sc.id}/execute`, ctx.pm);
    assert.equal((await expense(ctx, { source: 'subcontractor', subcontract_id: sc.id, payment_type: 'advance', amount: 40000 })).status, 201);
    const asset = (await api('post', '/assets', ctx.pm, { name: `${TEST_PREFIX} Loader ${(seq += 1)}`, ownership: 'owned', registration_no: `TN-${Date.now()}-${seq}`, hour_meter: 1 })).body.asset;
    await api('post', `/assets/${asset.id}/deploy`, ctx.pm, { project_id: ctx.project.id, deployed_on: today(-10) });
    const u = (await api('post', '/assets/usage', ctx.engineer, { project_id: ctx.project.id, asset_id: asset.id, usage_date: today(-1), operator_name: 'R', hours_worked: 8, fuel_cost: 15000 })).body.usage;
    await api('post', `/assets/usage/${u.id}/approve`, ctx.pm);
    assert.equal((await expense(ctx, { source: 'equipment', asset_id: asset.id })).status, 201);
    const cat = await category(ctx);
    assert.equal((await expense(ctx, { source: 'other', category_id: cat.id, description: 'Site office', amount: 10000 })).status, 201);

    o = await overview(ctx);
    assert.equal(o.kpis.revenue, 200000);
    assert.equal(o.kpis.expense, 75000);
    assert.equal(o.kpis.net_cash, 125000);
    assert.equal(o.kpis.invoice_outstanding, 300000 - 200000);
    assert.equal(o.contract.remaining_contract_amount, 1050000 - 200000);
    assert.equal(o.budget.remaining_spending_budget, 1000000 - 75000);
    assert.equal(o.budget.over_budget, false);
    const sheet = await balanceSheet(ctx);
    assert.equal(sheet.cards.money_in, 200000);
    assert.equal(sheet.cards.money_out, 75000);
    assert.equal(sheet.cards.cash_balance, 125000);
    assert.equal(sheet.reconciled, true);
    const tx = (await api('get', `${ctx.base}/transactions`, ctx.admin)).body;
    assert.deepEqual([tx.total_credits, tx.total_debits, tx.net_cash, tx.closing_balance], [200000, 75000, 125000, 125000]);
    assert.equal(tx.rows.length, 5);
    assert.equal(tx.rows.at(-1).running_balance, 125000);
    const bySource = (s) => tx.rows.filter((r) => r.source_module === s).reduce((t, r) => t + r.debit, 0);
    assert.deepEqual(['labour_payment', 'subcontract_payment', 'asset_posting', 'direct_expense'].map(bySource), [10000, 40000, 15000, 10000]);
    const log = (await api('get', `${ctx.base}/expenses`, ctx.admin)).body;
    assert.equal(log.expenses.reduce((t, r) => t + r.amount, 0), 75000, 'the expense log lists each payment exactly once');
    const filtered = (await api('get', `${ctx.base}/transactions?source=labour_payment`, ctx.admin)).body;
    assert.equal(filtered.rows.length, 1);
    const dated = (await api('get', `${ctx.base}/transactions?range=custom&from=${today(1)}&to=${today(2)}`, ctx.admin)).body;
    assert.equal(dated.opening_balance, 125000, 'opening balance carries into a later period');
    assert.equal(dated.rows.length, 0);
    const search = (await api('get', `${ctx.base}/transactions?search=site%20office`, ctx.admin)).body;
    assert.equal(search.rows.length, 1);
  });

  test('over-budget spending is flagged but never blocked', async () => {
    const ctx = await financeSetup({ budget: 1000 });
    const cat = await category(ctx);
    assert.equal((await expense(ctx, { source: 'other', category_id: cat.id, description: 'Big', amount: 5000 })).status, 201);
    const o = await overview(ctx);
    assert.equal(o.budget.over_budget, true);
    assert.equal(o.budget.remaining_spending_budget, -4000);
  });
});

describe('invoice documents and sharing (mocked mail transport)', { skip: SKIP_NO_DATABASE }, () => {
  test('Workflow 8: PDF is valid, correct and access-controlled; email goes to the recorded client address with the PDF', async () => {
    const ctx = await financeSetup();
    const inv = (await issued(ctx)).body.invoice;
    const pdf = await api('get', `/invoices/${inv.id}/pdf`, ctx.pm).buffer(true).parse((res, cb) => { const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); });
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers['content-type'], 'application/pdf');
    assert.ok(pdf.body.toString('latin1').startsWith('%PDF-1.4'));
    const text = pdfText(pdf.body);
    for (const expected of [inv.invoice_no, 'TAX INVOICE', 'Vasantha Test Constructions Pvt Ltd', '33AAAAA0000A1Z5', 'CGST @ 9%', 'SGST @ 9%', '1,18,000.00', '1,00,000.00', '9,000.00']) {
      assert.ok(text.includes(expected), `PDF should contain ${expected}`);
    }
    assert.ok(text.includes(ctx.clientRecord.name), 'actual client name');
    assert.ok(text.includes(ctx.project.name), 'actual project name');
    assert.equal((await api('get', `/invoices/${inv.id}/pdf`, ctx.engineer)).status, 403);

    const preview = await api('get', `/invoices/${inv.id}/email`, ctx.accountant);
    assert.equal(preview.body.recipient, `fin${ctx.clientRecord.id}@example.test`);
    assert.equal(preview.body.subject, `Invoice ${inv.invoice_no} | Vasantha Test Constructions Pvt Ltd`);
    assert.equal((await api('post', `/invoices/${inv.id}/email`, ctx.accountant, {})).body.code, 'CONFIRM_REQUIRED');
    assert.equal((await api('post', `/invoices/${inv.id}/email`, ctx.accountant, { confirm_recipient: 'someone@else.test' })).body.code, 'CONFIRM_REQUIRED');
    assert.equal((await api('post', `/invoices/${inv.id}/email`, ctx.pm, { confirm_recipient: preview.body.recipient })).status, 403);
    const transport = fakeTransport();
    const sent = await api('post', `/invoices/${inv.id}/email`, ctx.accountant, { confirm_recipient: preview.body.recipient });
    assert.equal(sent.status, 200);
    assert.equal(transport.sent.length, 1);
    const mail = transport.sent[0];
    assert.equal(mail.to, preview.body.recipient);
    assert.equal(mail.attachments[0].filename, `${inv.invoice_no}.pdf`);
    assert.ok(mail.attachments[0].content.toString('latin1').startsWith('%PDF'));
    assert.ok(mail.html.includes(inv.invoice_no) && mail.text.includes('1,18,000.00'));
    assert.ok(!JSON.stringify(mail).includes('pass'), 'no credentials in the message');
    assert.equal((await pool.query("SELECT outcome FROM invoice_email_log WHERE invoice_id = $1", [inv.id])).rows[0].outcome, 'accepted');
  });

  test('email failure is reported honestly and logged; HTML is escaped; unissued invoices cannot be emailed', async () => {
    const ctx = await financeSetup();
    await pool.query('UPDATE clients SET name = $2 WHERE id = $1', [ctx.clientRecord.id, `${TEST_PREFIX} <script>alert(1)</script> & Co`]);
    const inv = (await issued(ctx)).body.invoice;
    const recipient = (await api('get', `/invoices/${inv.id}/email`, ctx.accountant)).body.recipient;
    const transport = fakeTransport({ fail: true });
    const res = await api('post', `/invoices/${inv.id}/email`, ctx.accountant, { confirm_recipient: recipient });
    assert.equal(res.status, 424);
    assert.ok(!JSON.stringify(res.body).includes('secret'), 'transport errors are not leaked');
    assert.equal(transport.sent.length, 0);
    assert.equal((await pool.query("SELECT outcome FROM invoice_email_log WHERE invoice_id = $1", [inv.id])).rows[0].outcome, 'failed');
    const ok = fakeTransport();
    await api('post', `/invoices/${inv.id}/email`, ctx.accountant, { confirm_recipient: recipient });
    assert.ok(!ok.sent[0].html.includes('<script>'), 'markup is escaped');
    assert.ok(ok.sent[0].html.includes('&lt;script&gt;'));
    const d = (await api('post', `${ctx.base}/invoices`, ctx.accountant, { description: 'd', amount: 100 })).body.invoice;
    assert.equal((await api('get', `/invoices/${d.id}/email`, ctx.accountant)).status, 409);
    assert.equal((await api('get', `/invoices/${d.id}/whatsapp`, ctx.accountant)).status, 409);
  });

  test('WhatsApp link uses the client phone, carries the amounts and creates no public URL', async () => {
    const ctx = await financeSetup();
    const inv = (await issued(ctx)).body.invoice;
    const res = await api('get', `/invoices/${inv.id}/whatsapp`, ctx.accountant);
    assert.equal(res.status, 200);
    assert.ok(res.body.url.startsWith('https://wa.me/919876543210?text='));
    for (const piece of [inv.invoice_no, '1,18,000.00']) assert.ok(res.body.message.includes(piece));
    assert.ok(!res.body.url.includes('/api/'), 'no link to the private PDF');
    await pool.query("UPDATE clients SET phone = '12' WHERE id = $1", [ctx.clientRecord.id]);
    assert.equal((await api('get', `/invoices/${inv.id}/whatsapp`, ctx.accountant)).body.code, 'NO_PHONE');
  });

  test('Workflow 9: Client invoices list real invoices across projects with accurate totals and protected downloads', async () => {
    const ctx = await financeSetup();
    const second = await api('post', '/projects', ctx.admin, { name: `${TEST_PREFIX} second ${(seq += 1)}`, client_id: ctx.clientRecord.id, budget: 100 });
    const secondBase = `/projects/${second.body.project.id}/finance`;
    const a = (await issued(ctx)).body.invoice;
    const b = (await api('post', `${secondBase}/invoices`, ctx.accountant, { description: 'Other project', amount: 50000, issue: true })).body.invoice;
    await income(ctx, { payment_type: 'partial', invoice_id: a.id, amount: 18000 });
    await api('post', `${secondBase}/income`, ctx.accountant, { payment_type: 'advance', amount: 7000, payment_mode: 'Cash' });
    const res = await api('get', `/clients/${ctx.clientRecord.id}/invoices`, ctx.admin);
    assert.equal(res.status, 200);
    assert.equal(res.body.invoicing_available, true);
    assert.deepEqual(res.body.invoices.map((i) => i.invoice_no).sort(), [a.invoice_no, b.invoice_no].sort());
    assert.equal(res.body.invoices.find((i) => i.id === a.id).project_name, ctx.project.name);
    assert.deepEqual([res.body.summary.invoiced, res.body.summary.received, res.body.summary.outstanding, res.body.summary.unallocated_advances], [168000, 18000, 150000, 7000]);
    await api('post', `/invoices/${b.id}/cancel`, ctx.accountant, { reason: 'dup' });
    const after = (await api('get', `/clients/${ctx.clientRecord.id}/invoices`, ctx.admin)).body;
    assert.equal(after.invoices.find((i) => i.id === b.id).display_status, 'cancelled');
    assert.equal(after.summary.invoiced, 118000, 'cancelled invoices are excluded from totals');
    assert.equal((await api('get', `/clients/${ctx.clientRecord.id}/invoices`, ctx.client)).status, 403);
    assert.equal((await request(app).get(`/api/clients/${ctx.clientRecord.id}/invoices`)).status, 401);
    assert.equal((await api('get', `/clients/${ctx.clientRecord.id}/projects`, ctx.admin)).status, 200, 'existing Projects tab untouched');
    assert.equal((await api('get', `/clients/${ctx.clientRecord.id}/documents`, ctx.admin)).status, 200, 'existing Documents tab untouched');
  });
});
