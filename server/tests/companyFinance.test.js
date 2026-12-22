import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { initSchema } from '../models/initSchema.js';
import { cleanup, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';
import { draft as dr, financeSetup, income, issued, ledgerRows } from './financeHelpers.js';
import { today } from '../services/projectValidation.js';

after(async () => {
  await cleanup();
  await closePool();
});

let seq = 0;
const uid = () => `${Date.now()}${(seq += 1)}`;
const key = () => `key-${uid()}`.padEnd(12, '0');
const cat = async (ctx) => (await api('post', '/finance/expense-categories', ctx.accountant, { name: `${TEST_PREFIX} FinCat ${uid()}` })).body.category;
const bs = (ctx, user, extra = '') => api('get', `/finance/balance-sheet?project_id=${ctx.project.id}${extra}`, user);
const overviewNow = async (user) => (await api('get', '/finance/overview', user)).body;

describe('Company Finance (aggregates the existing project ledger)', { skip: SKIP_NO_DATABASE }, () => {
  test('client income: one ledger credit; company, project and invoice figures agree', async () => {
    const ctx = await financeSetup();
    const before = (await overviewNow(ctx.admin)).cards;
    const rec = await income(ctx, { payment_type: 'advance', amount: 50000, description: 'Advance' }, ctx.accountant, key());
    assert.equal(rec.status, 201);
    const rows = await ledgerRows(ctx.project.id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].entry_type, 'income');
    const after = (await overviewNow(ctx.admin)).cards;
    assert.equal(Math.round((after.income_to_date - before.income_to_date) * 100), 5000000);
    assert.equal(Math.round((after.net_cash - before.net_cash) * 100), 5000000);
    const company = (await bs(ctx, ctx.admin)).body;
    assert.equal(company.ledger.rows.length, 1);
    assert.equal(company.ledger.rows[0].credit, 50000);
    assert.equal(company.ledger.closing_balance, 50000);
    assert.equal(company.reconciled, true);
    const project = (await api('get', `/projects/${ctx.project.id}/balance-sheet`, ctx.admin)).body;
    assert.equal(project.ledger.closing_balance, company.ledger.closing_balance);
    // an advance is cash received but it is not an invoice: outstanding invoices must not change
    assert.equal(after.outstanding_invoices, before.outstanding_invoices);
  });

  test('invoices: outstanding and overdue use allocations, due dates and exclude cancelled documents', async () => {
    const ctx = await financeSetup();
    const base = (await overviewNow(ctx.admin)).cards;
    const inv = (await issued(ctx, { amount: 118000, invoice_date: '2020-01-01', due_date: '2020-02-01' })).body.invoice;
    const future = (await issued(ctx, { amount: 11800, due_date: '2999-01-01' })).body.invoice;
    const cancelled = (await issued(ctx, { amount: 5000, invoice_date: '2020-01-01', due_date: '2020-02-01' })).body.invoice;
    assert.equal((await api('post', `/invoices/${cancelled.id}/cancel`, ctx.admin, { reason: 'test' })).status, 200);
    const draft = (await dr(ctx, { amount: 7000, invoice_date: '2020-01-01', due_date: '2020-02-01' })).body.invoice;
    assert.ok(draft);
    let over = (await api('get', `/finance/overdue-invoices?project_id=${ctx.project.id}`, ctx.admin)).body;
    assert.deepEqual(over.invoices.map((r) => r.id), [inv.id]);
    assert.equal(over.invoices[0].outstanding_amount, 118000);
    assert.ok(over.invoices[0].days_overdue > 1000);
    assert.equal((await api('post', `/invoices/${inv.id}/payments`, ctx.accountant, { payment_type: 'partial', amount: 18000, payment_mode: 'UPI' })).status, 201);
    over = (await api('get', `/finance/overdue-invoices?project_id=${ctx.project.id}`, ctx.admin)).body;
    assert.equal(over.invoices[0].outstanding_amount, 100000);
    assert.equal(over.invoices[0].paid_amount, 18000);
    const cards = (await overviewNow(ctx.admin)).cards;
    assert.equal(Math.round((cards.outstanding_invoices - base.outstanding_invoices) * 100), (100000 + 11800) * 100);
    assert.equal(future.id !== inv.id, true);
    // payment through the invoice posts exactly one receipt/ledger credit
    assert.equal((await ledgerRows(ctx.project.id)).filter((r) => r.entry_type === 'income').length, 1);
    const sheet = (await bs(ctx, ctx.admin)).body;
    assert.equal(sheet.cards.outstanding_invoices, 111800);
  });

  test('vendor purchase order payment: one debit, shown once in the ledger, PO tax counted once in GST', async () => {
    const staff = await makeStaff();
    const { project } = await makeProject(staff.admin, { budget: 1000000, site_engineer_id: staff.engineer.id });
    const vendor = (await api('post', '/vendors', staff.admin, { name: `${TEST_PREFIX} FinVendor ${uid()}`, vendor_type: 'supplier', trade: 'Cement', phone: '9000000001', email: 'v@example.test', tax_id: '29ABCDE1234F1Z5', insurance_expiry: today(200) })).body.vendor;
    const pbase = `/procurement/${project.id}`;
    const q = (await api('post', `${pbase}/quotations`, staff.buyer, { vendor_id: vendor.id, valid_until: today(30), items: [{ description: 'Cement', unit: 'Bag', quantity: 100, unit_price: 400, tax_rate: 18 }, { description: 'Sand', unit: 'Ton', quantity: 10, unit_price: 1000, tax_rate: 0 }] }, { 'Idempotency-Key': key() })).body.quotation;
    for (const a of ['submit', 'review']) await api('post', `${pbase}/quotations/${q.id}/${a}`, staff.buyer, {});
    await api('post', `${pbase}/quotations/${q.id}/approve`, staff.admin, {});
    const po = (await api('post', `${pbase}/quotations/${q.id}/convert`, staff.buyer, {})).body.purchase_order;
    await api('post', `${pbase}/purchase-orders/${po.id}/issue`, staff.buyer, {});
    const pay = await api('post', `${pbase}/purchase-orders/${po.id}/payments`, staff.admin, { payment_type: 'partial', amount: 10000, payment_mode: 'Bank Transfer' }, { 'Idempotency-Key': key() });
    assert.equal(pay.status, 201);
    const ctx = { project, admin: staff.admin };
    const sheet = (await bs(ctx, staff.admin)).body;
    assert.equal(sheet.ledger.rows.length, 1);
    assert.equal(sheet.ledger.rows[0].debit, 10000);
    assert.equal(sheet.ledger.closing_balance, -10000);
    assert.equal(sheet.cards.outstanding_vendor_obligations, 47200); // grand total 57200 (40000 + 7200 tax + 10000) less 10000 paid
    const gst = (await api('get', `/finance/gst-report?project_id=${project.id}`, staff.admin)).body;
    const purchases = gst.summary.find((s) => s.type === 'purchases');
    assert.equal(purchases.count, 2); // two tax-rate groups of ONE purchase order
    assert.equal(purchases.taxable, 40000);
    assert.equal(purchases.gst, 7200);
    assert.equal(purchases.non_gst, 10000);
    assert.equal(gst.kpis.recorded_input_gst, 7200);
    assert.equal(gst.kpis.output_gst, 0);
    assert.equal(gst.kpis.net_gst_estimate, -7200);
    assert.deepEqual(gst.by_rate.map((r) => [r.type, r.rate, r.gst]), [['purchases', 18, 7200]]);
    // the PO payment itself never adds tax
    assert.equal(gst.transactions.filter((t) => t.type === 'expenses').length, 0);
  });

  test('direct expense with GST, reversal, and sales GST from invoices; cancelled documents are excluded', async () => {
    const ctx = await financeSetup();
    const c = await cat(ctx);
    const exp = await api('post', `${ctx.base}/expenses`, ctx.accountant, { source: 'other', category_id: c.id, description: 'Pipes', amount: 11800, tax_treatment: 'gst', gst_rate: 18, payment_mode: 'Cash', payment_type: 'full' }, { 'Idempotency-Key': key() });
    assert.equal(exp.status, 201);
    const inv = (await issued(ctx, { amount: 118000, due_date: '2999-01-01' })).body.invoice;
    const other = (await issued(ctx, { amount: 5900, due_date: '2999-01-01' })).body.invoice;
    await api('post', `/invoices/${other.id}/cancel`, ctx.admin, { reason: 'wrong' });
    const nonGst = (await issued(ctx, { amount: 2000, tax_treatment: 'non_gst', due_date: '2999-01-01' })).body.invoice;
    assert.ok(inv && nonGst);
    let gst = (await api('get', `/finance/gst-report?project_id=${ctx.project.id}`, ctx.admin)).body;
    assert.equal(gst.kpis.gst_sales_taxable, 100000);
    assert.equal(gst.kpis.output_gst, 18000);
    assert.equal(gst.kpis.recorded_input_gst, 1800);
    assert.equal(gst.kpis.net_gst_estimate, 16200);
    assert.equal(gst.kpis.non_gst_total, 2000);
    const cancelledRow = gst.transactions.find((t) => t.doc_id === other.id && t.type === 'sales');
    assert.equal(cancelledRow.status, 'Cancelled');
    assert.equal(cancelledRow.counted, false);
    // filters
    assert.equal((await api('get', `/finance/gst-report?project_id=${ctx.project.id}&taxability=non_gst`, ctx.admin)).body.transactions.every((t) => !t.is_gst), true);
    assert.equal((await api('get', `/finance/gst-report?project_id=${ctx.project.id}&type=expenses`, ctx.admin)).body.transactions.length, 1);
    assert.equal((await api('get', `/finance/gst-report?project_id=${ctx.project.id}&rate=18&type=sales`, ctx.admin)).body.transactions.every((t) => t.rate === 18), true);
    assert.equal((await api('get', `/finance/gst-report?project_id=${ctx.project.id}&from=2999-01-01`, ctx.admin)).body.transactions.length, 0);
    // reversing the expense removes it from GST totals and from outgoing cash
    const row = (await pool.query("SELECT id FROM project_finance WHERE project_id = $1 AND entry_type = 'expense'", [ctx.project.id])).rows[0];
    assert.ok(row);
    assert.equal((await api('post', `${ctx.base}/expenses/${row.id}/reverse`, ctx.admin, { reason: 'Entered twice' })).status, 200);
    gst = (await api('get', `/finance/gst-report?project_id=${ctx.project.id}`, ctx.admin)).body;
    assert.equal(gst.kpis.recorded_input_gst, 0);
    const sheet = (await bs(ctx, ctx.admin)).body;
    assert.equal(sheet.ledger.closing_balance, 0);
    assert.equal(sheet.cards.total_outgoing, 0);
  });

  test('GST and ledger: validation, cancelled filters, exports match the screen and record audit events', async () => {
    const ctx = await financeSetup();
    await issued(ctx, { amount: 118000, due_date: '2999-01-01' });
    assert.equal((await api('get', '/finance/gst-report?from=bad', ctx.admin)).status, 400);
    assert.equal((await api('get', '/finance/gst-report?type=nope', ctx.admin)).status, 400);
    assert.equal((await api('get', '/finance/balance-sheet?range=nope', ctx.admin)).status, 400);
    assert.equal((await api('get', '/finance/balance-sheet?project_id=999999999', ctx.admin)).status, 404);
    assert.equal((await api('get', '/finance/balance-sheet?range=custom&from=2026-02-01&to=2026-01-01', ctx.admin)).status, 400);
    const x = await api('get', `/finance/gst-report/export.xlsx?project_id=${ctx.project.id}`, ctx.admin);
    assert.equal(x.status, 200);
    assert.match(x.headers['content-type'], /spreadsheetml/);
    const p = await api('get', `/finance/gst-report/export.pdf?project_id=${ctx.project.id}`, ctx.admin);
    assert.equal(p.status, 200);
    assert.equal(p.body.subarray(0, 4).toString(), '%PDF');
    const b = await api('get', `/finance/balance-sheet/export.xlsx?project_id=${ctx.project.id}`, ctx.accountant);
    assert.equal(b.status, 200);
    assert.equal((await api('get', `/finance/balance-sheet/export.pdf?project_id=${ctx.project.id}`, ctx.pm)).status, 200);
    const events = (await pool.query("SELECT action_type, entity_type FROM audit_events WHERE actor_user_id = $1 AND entity_type = 'finance_report' ORDER BY id", [ctx.admin.id])).rows;
    assert.equal(events.length, 2);
    assert.ok(events.every((e) => e.action_type === 'exported'));
    // nothing is recorded for plain reads
    await api('get', `/finance/overview`, ctx.admin);
    assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM audit_events WHERE actor_user_id = $1 AND entity_type = 'finance_report'", [ctx.admin.id])).rows[0].n, 2);
  });

  test('balance sheet: opening/closing balances, filters, pagination and stable running balance', async () => {
    const ctx = await financeSetup();
    const c = await cat(ctx);
    const exp = (amount, date) => api('post', `${ctx.base}/expenses`, ctx.accountant, { source: 'other', category_id: c.id, description: `Item ${amount}`, amount, payment_mode: 'Cash', payment_type: 'full', paid_on: date }, { 'Idempotency-Key': key() });
    assert.equal((await income(ctx, { payment_type: 'advance', amount: 100000, paid_on: today(-40) }, ctx.accountant, key())).status, 201);
    assert.equal((await exp(30000, today(-10))).status, 201);
    assert.equal((await exp(5000, today(-2))).status, 201);
    assert.equal((await exp(1000, today(-2))).status, 201);
    const all = (await bs(ctx, ctx.admin, '&limit=2&page=1')).body;
    assert.equal(all.ledger.total, 4);
    assert.equal(all.ledger.pages, 2);
    assert.equal(all.ledger.rows.length, 2);
    const page2 = (await bs(ctx, ctx.admin, '&limit=2&page=2')).body;
    assert.equal(page2.ledger.rows[1].running_balance, 64000);
    assert.equal(page2.ledger.closing_balance, 64000);
    const last7 = (await bs(ctx, ctx.admin, '&range=last_7_days')).body;
    assert.equal(last7.ledger.opening_balance, 70000);
    assert.equal(last7.ledger.total_debits, 6000);
    assert.equal(last7.ledger.closing_balance, 64000);
    assert.equal(last7.ledger.rows[0].running_balance, 65000);
    assert.equal(last7.reconciled, true);
    const yesterday = (await bs(ctx, ctx.admin, '&range=yesterday')).body;
    assert.equal(yesterday.ledger.rows.length, 0);
    assert.equal(yesterday.ledger.opening_balance, yesterday.ledger.closing_balance);
    const search = (await bs(ctx, ctx.admin, '&search=Item%205000')).body;
    assert.equal(search.ledger.rows.length, 1);
    assert.equal(search.ledger.rows[0].running_balance, 65000); // running balance is not distorted by filtering
    assert.equal((await bs(ctx, ctx.admin, '&direction=CREDIT')).body.ledger.rows.length, 1);
    assert.equal((await bs(ctx, ctx.admin, '&category=site_expense')).status, 200);
    assert.equal((await bs(ctx, ctx.admin, '&category=bogus')).status, 400);
    // trends reconcile with the table and cover empty periods with zeros
    const t = (await api('get', `/finance/trends?project_id=${ctx.project.id}&granularity=month&periods=6`, ctx.admin)).body;
    assert.equal(t.series.length, 6);
    assert.equal(t.totals.income, t.series.reduce((s, r) => s + r.income, 0));
    assert.equal(t.totals.income, 100000);
    assert.equal(t.totals.expenses, 36000);
    assert.equal(t.totals.net_cash, Math.round((t.totals.income - t.totals.expenses) * 100) / 100);
    for (const g of ['quarter', 'year']) assert.equal((await api('get', `/finance/trends?granularity=${g}`, ctx.admin)).status, 200);
    assert.equal((await api('get', '/finance/trends?granularity=week', ctx.admin)).status, 400);
    assert.equal((await api('get', '/finance/trends?periods=99', ctx.admin)).status, 400);
  });

  test('authorization: finance viewers only; engineers, buyers, clients and vendors are refused', async () => {
    const ctx = await financeSetup();
    const paths = ['/finance/overview', '/finance/trends', '/finance/overdue-invoices', '/finance/balance-sheet', '/finance/gst-report', '/finance/reconciliation', '/finance/balance-sheet/export.xlsx', '/finance/gst-report/export.pdf'];
    for (const p of paths) {
      for (const user of [ctx.admin, ctx.pm, ctx.accountant]) assert.equal((await api('get', p, user)).status, 200, `${p} ${user.role}`);
      for (const user of [ctx.engineer, ctx.buyer]) assert.equal((await api('get', p, user)).status, 403, `${p} ${user.role}`);
      for (const user of [ctx.client, ctx.vendor]) assert.equal((await api('get', p, user)).status, 403, `${p} ${user.role}`);
    }
    // the payroll panel on the overview is admin-only
    assert.equal((await api('get', '/finance/overview', ctx.accountant)).body.payroll.visible, false);
    assert.equal((await api('get', '/finance/overview', ctx.admin)).body.payroll.visible, true);
    // a project-scoped route still behaves as before
    assert.equal((await api('get', ctx.base, ctx.engineer)).status, 403);
  });

  test('reconciliation diagnostics are read-only and clean for consistent data', async () => {
    const ctx = await financeSetup();
    await income(ctx, { payment_type: 'advance', amount: 1000 }, ctx.accountant, key());
    const before = (await pool.query('SELECT COUNT(*)::int AS n FROM project_finance')).rows[0].n;
    const r = (await api('get', '/finance/reconciliation', ctx.admin)).body;
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM project_finance')).rows[0].n, before);
    assert.ok(Array.isArray(r.checks) && r.checks.length > 10);
    const mine = r.checks.filter((c) => c.status === 'error');
    assert.deepEqual(mine.map((c) => c.key), []);
    // an orphaned ledger entry is detected, and nothing is rewritten
    const client = await pool.query('SELECT id FROM project_finance WHERE project_id = $1', [ctx.project.id]);
    assert.equal(client.rowCount, 1);
    await pool.query("UPDATE project_finance SET source_module = 'direct_expense', source_id = 2147483000 WHERE project_id = $1", [ctx.project.id]);
    const r2 = (await api('get', '/finance/reconciliation', ctx.admin)).body;
    assert.equal(r2.healthy, false);
    assert.ok(r2.checks.find((c) => c.key === 'orphan_direct_expense').count >= 1);
    await pool.query("UPDATE project_finance SET source_module = 'client_receipt', source_id = (SELECT id FROM client_receipts WHERE project_id = $1) WHERE project_id = $1", [ctx.project.id]);
  });
});

describe('Payroll (admin-only; no attendance-based deductions)', { skip: SKIP_NO_DATABASE }, () => {
  const month = today().slice(0, 7);
  const setupPayroll = async () => {
    const staff = await makeStaff();
    await pool.query("UPDATE users SET joining_date = $2 WHERE id = ANY($1)", [[staff.pm.id, staff.accountant.id], '2020-01-01']);
    // only the test users are eligible: every other user in the shared test database has no salary profile
    return staff;
  };
  const clearMonth = async () => { await pool.query("DELETE FROM payroll_lines l USING payroll_runs r WHERE l.run_id = r.id AND r.pay_month = $1 AND NOT EXISTS (SELECT 1 FROM payroll_payments p WHERE p.line_id = l.id)", [`${month}-01`]); await pool.query("DELETE FROM payroll_runs WHERE pay_month = $1 AND NOT EXISTS (SELECT 1 FROM payroll_lines l WHERE l.run_id = payroll_runs.id)", [`${month}-01`]); };

  test('prerequisites report the deduction policy as missing, and processing is blocked until salaries exist', async () => {
    const staff = await setupPayroll();
    await clearMonth();
    const pre = (await api('get', '/payroll/prerequisites', staff.admin)).body;
    assert.equal(pre.items.find((i) => i.key === 'attendance').state, 'available', 'staff attendance now exists (information only)');
    assert.equal(pre.items.find((i) => i.key === 'half_day').state, 'missing');
    assert.equal(pre.items.find((i) => i.key === 'policy').state, 'missing');
    const run = (await api('post', '/payroll/runs', staff.admin, { pay_month: month }, { 'Idempotency-Key': key() })).body.run;
    // no staff has a salary in this isolated state for this admin's month except those set below
    const calc0 = await api('post', `/payroll/runs/${run.id}/calculate`, staff.admin, {});
    assert.equal(calc0.status, 409);
    assert.equal(calc0.body.code, 'NO_ELIGIBLE_STAFF');
    assert.equal((await api('post', `/payroll/runs/${run.id}/process`, staff.admin, {})).status, 409); // must be reviewed first
    assert.equal((await api('post', `/payroll/runs/${run.id}/cancel`, staff.admin, { reason: 'cleanup' })).status, 200);
  });

  test('full lifecycle: calculate, deduct with reason, advance recovery, process, partial and full payment, single ledger debit, snapshot frozen', async () => {
    const staff = await setupPayroll();
    await clearMonth();
    assert.equal((await api('put', `/payroll/staff/${staff.pm.id}/salary`, staff.admin, { monthly_salary: 40000, effective_from: '2020-01-01' })).status, 200);
    assert.equal((await api('put', `/payroll/staff/${staff.accountant.id}/salary`, staff.admin, { monthly_salary: 30000, effective_from: '2020-01-01' })).status, 200);
    assert.equal((await api('put', `/payroll/staff/${staff.client.id}/salary`, staff.admin, { monthly_salary: 1000 })).status, 404); // not staff
    const k = key();
    const created = await api('post', '/payroll/runs', staff.admin, { pay_month: month }, { 'Idempotency-Key': k });
    assert.equal(created.status, 201);
    assert.equal((await api('post', '/payroll/runs', staff.admin, { pay_month: month }, { 'Idempotency-Key': k })).status, 200); // same key: no second run
    assert.equal((await api('post', '/payroll/runs', staff.admin, { pay_month: month }, { 'Idempotency-Key': key() })).body.code, 'RUN_EXISTS');
    assert.equal((await api('post', '/payroll/runs', staff.admin, { pay_month: '2999-01' })).status, 400);
    const id = created.body.run.id;
    const calc = (await api('post', `/payroll/runs/${id}/calculate`, staff.admin, {})).body;
    const line = (u) => calc.lines.find((l) => l.user_id === u.id);
    assert.equal(line(staff.pm).base_salary, 40000);
    assert.equal(line(staff.pm).snapshot.attendance_used, false);
    // deduction needs a reason; recovery cannot exceed the advance balance
    assert.equal((await api('patch', `/payroll/lines/${line(staff.pm).id}`, staff.admin, { manual_deduction: 2000 })).status, 400);
    assert.equal((await api('patch', `/payroll/lines/${line(staff.pm).id}`, staff.admin, { advance_recovery: 500 })).body.code, 'OVER_RECOVERY');
    const adv = await api('post', '/payroll/advances', staff.admin, { user_id: staff.pm.id, amount: 5000, payment_mode: 'Cash', advance_date: today() }, { 'Idempotency-Key': key() });
    assert.equal(adv.status, 201);
    const advKey = key();
    assert.equal((await api('post', '/payroll/advances', staff.admin, { user_id: staff.pm.id, amount: 100, payment_mode: 'Cash' }, { 'Idempotency-Key': advKey })).status, 201);
    assert.equal((await api('post', '/payroll/advances', staff.admin, { user_id: staff.pm.id, amount: 100, payment_mode: 'Cash' }, { 'Idempotency-Key': advKey })).status, 200);
    assert.equal((await api('post', '/payroll/advances', staff.admin, { user_id: staff.client.id, amount: 100, payment_mode: 'Cash' })).status, 404);
    const adj = await api('patch', `/payroll/lines/${line(staff.pm).id}`, staff.admin, { manual_deduction: 2000, deduction_reason: 'Approved unpaid day', advance_recovery: 1000 });
    assert.equal(adj.body.net_salary, 37000);
    assert.equal((await api('patch', `/payroll/lines/${line(staff.pm).id}`, staff.admin, { manual_deduction: 99999999, deduction_reason: 'x' })).status, 400);
    // pay before processing is refused
    assert.equal((await api('post', `/payroll/lines/${line(staff.pm).id}/pay`, staff.admin, { amount: 100, payment_mode: 'Cash' })).body.code, 'BAD_STATE');
    assert.equal((await api('post', `/payroll/runs/${id}/process`, staff.admin, {})).status, 409);
    assert.equal((await api('post', `/payroll/runs/${id}/review`, staff.admin, {})).status, 200);
    const proc = (await api('post', `/payroll/runs/${id}/process`, staff.admin, {})).body;
    assert.equal(proc.run.status, 'processed');
    assert.equal(proc.run.paid, 0);
    // processing alone creates no cash movement
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM payroll_payments WHERE run_id = $1', [id])).rows[0].n, 0);
    // frozen after processing
    assert.equal((await api('patch', `/payroll/lines/${line(staff.pm).id}`, staff.admin, { manual_deduction: 1, deduction_reason: 'x' })).body.code, 'RUN_LOCKED');
    assert.equal((await api('post', `/payroll/runs/${id}/calculate`, staff.admin, {})).body.code, 'RUN_LOCKED');
    // partial then full payment; overpayment and duplicate keys
    const pk = key();
    const p1 = await api('post', `/payroll/lines/${line(staff.pm).id}/pay`, staff.admin, { amount: 10000, payment_mode: 'Bank Transfer' }, { 'Idempotency-Key': pk });
    assert.equal(p1.status, 201);
    assert.equal(p1.body.run_status, 'partially_paid');
    assert.equal((await api('post', `/payroll/lines/${line(staff.pm).id}/pay`, staff.admin, { amount: 10000, payment_mode: 'Bank Transfer' }, { 'Idempotency-Key': pk })).status, 200);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM payroll_payments WHERE run_id = $1', [id])).rows[0].n, 1);
    assert.equal((await api('post', `/payroll/lines/${line(staff.pm).id}/pay`, staff.admin, { amount: 27001, payment_mode: 'Cash' })).body.code, 'OVERPAYMENT');
    assert.equal((await api('post', `/payroll/lines/${line(staff.pm).id}/pay`, staff.admin, { amount: 27000, payment_mode: 'Cash' })).status, 201);
    const last = await api('post', `/payroll/lines/${line(staff.accountant).id}/pay`, staff.admin, { amount: 30000, payment_mode: 'UPI' });
    assert.equal(last.body.run_status, 'paid');
    // exactly one company ledger debit per payment, with the same voucher; no second ledger table
    const ledger = (await api('get', '/finance/balance-sheet?category=staff_payroll&limit=200', staff.admin)).body.ledger.rows;
    const mine = (await pool.query('SELECT voucher_no, amount::float8 AS amount FROM payroll_payments WHERE run_id = $1 ORDER BY id', [id])).rows;
    assert.equal(mine.length, 3);
    for (const p of mine) assert.equal(ledger.filter((r) => r.voucher_no === p.voucher_no && r.debit === p.amount).length, 1);
    assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM project_finance WHERE source_module = 'payroll_payment'")).rows[0].n, 0);
    // advance balance: 5100 advanced, 1000 recovered by the processed run
    const adv2 = (await api('get', '/payroll/advances', staff.admin)).body;
    assert.equal(adv2.balances.find((b) => b.user_id === staff.pm.id).outstanding, 4100);
    // a paid run cannot be cancelled
    assert.equal((await api('post', `/payroll/runs/${id}/cancel`, staff.admin, { reason: 'try' })).body.code, 'HAS_PAYMENTS');
    // snapshots survive a later salary change
    await api('put', `/payroll/staff/${staff.pm.id}/salary`, staff.admin, { monthly_salary: 99999, effective_from: '2020-01-01' });
    const reread = (await api('get', `/payroll/runs/${id}`, staff.admin)).body;
    assert.equal(reread.lines.find((l) => l.user_id === staff.pm.id).base_salary, 40000);
    // reconciliation: payroll totals agree
    const rec = (await api('get', '/finance/reconciliation', staff.admin)).body;
    assert.equal(rec.checks.find((c) => c.key === 'payroll_line_mismatch').status, 'ok');
    // audit: salary amounts never appear in the trail
    const ev = (await pool.query("SELECT summary, metadata::text AS metadata FROM audit_events WHERE actor_user_id = $1 AND module_key = 'finance' ORDER BY id", [staff.admin.id])).rows;
    assert.ok(ev.length >= 8);
    assert.equal(ev.some((e) => /99999|40000/.test(`${e.summary}${e.metadata}`)), false);
  });

  test('authorization: only an administrator can see or change payroll', async () => {
    const staff = await setupPayroll();
    const reads = ['/payroll/prerequisites', '/payroll/staff', '/payroll/runs', '/payroll/advances'];
    for (const p of reads) {
      assert.equal((await api('get', p, staff.admin)).status, 200, p);
      for (const user of [staff.pm, staff.accountant, staff.engineer, staff.buyer]) assert.equal((await api('get', p, user)).status, 403, `${p} ${user.role}`);
      for (const user of [staff.client, staff.vendor]) assert.equal((await api('get', p, user)).status, 403, `${p} ${user.role}`);
    }
    assert.equal((await api('post', '/payroll/runs', staff.accountant, { pay_month: month })).status, 403);
    assert.equal((await api('post', '/payroll/advances', staff.accountant, { user_id: staff.pm.id, amount: 1, payment_mode: 'Cash' })).status, 403);
    assert.equal((await api('put', `/payroll/staff/${staff.pm.id}/salary`, staff.pm, { monthly_salary: 1 })).status, 403);
  });

  test('migrations are idempotent and add no rows', async () => {
    const count = async () => (await pool.query('SELECT (SELECT COUNT(*) FROM payroll_runs) AS a, (SELECT COUNT(*) FROM staff_advances) AS b, (SELECT COUNT(*) FROM project_finance) AS c, (SELECT COUNT(*) FROM expense_categories) AS d')).rows[0];
    const before = await count();
    await initSchema();
    await initSchema();
    assert.deepEqual(await count(), before);
  });
});
