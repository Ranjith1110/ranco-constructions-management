import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import request from 'supertest';
import app from '../app.js';
import pool, { closePool } from '../config/db.js';
import { cleanup, SKIP_NO_DATABASE } from './helpers.js';
import { api, makeStaff } from './projectHelpers.js';
import { compute, fromGross, fromTaxable, splitGst } from '../utils/tax.js';
import { draft, financeSetup, income, issued, ledgerRows, overview, payInvoice, company } from './financeHelpers.js';

after(async () => {
  await cleanup();
  await closePool();
});

describe('GST arithmetic (integer paise)', () => {
  test('inclusive and exclusive calculations, rounding and the taxable + GST = gross invariant', () => {
    assert.deepEqual(compute({ amount: 118000, treatment: 'gst', rate: 18 }), { treatment: 'gst', rate: 18, taxable: 100000, gst: 18000, gross: 118000, paise: { taxable: 10000000, gst: 1800000, gross: 11800000 } });
    const ex = compute({ mode: 'exclusive', amount: 10000, treatment: 'gst', rate: 18 });
    assert.deepEqual([ex.taxable, ex.gst, ex.gross], [10000, 1800, 11800]);
    const non = compute({ amount: 5000.55, treatment: 'non_gst' });
    assert.deepEqual([non.taxable, non.gst, non.gross], [5000.55, 0, 5000.55]);
    for (const gross of [0.01, 0.99, 1, 99.99, 1234.57, 99999999.99]) for (const rate of [5, 12, 18, 28, 7.5]) {
      const r = fromGross(Math.round(gross * 100), rate);
      assert.equal(r.taxable + r.gst, r.gross);
      const e = fromTaxable(Math.round(gross * 100), rate);
      assert.equal(e.taxable + e.gst, e.gross);
    }
    assert.equal(fromGross(10000, 18).taxable, 8475, 'half-up rounding on the taxable part');
    assert.throws(() => compute({ amount: 100, treatment: 'gst', rate: 0 }));
    assert.throws(() => compute({ amount: 100, treatment: 'gst', rate: 101 }));
    assert.throws(() => compute({ amount: 100, treatment: 'bogus' }));
    assert.deepEqual(splitGst(18000, 'Tamil Nadu', 'tamil nadu '), { type: 'CGST_SGST', cgst: 9000, sgst: 9000 });
    assert.deepEqual(splitGst(18000, 'Tamil Nadu', 'Kerala'), { type: 'IGST', igst: 18000 });
    assert.equal(splitGst(18000, '', 'Kerala'), null, 'no split is claimed without both states');
  });
});

describe('invoices and income (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('Workflow 2: an invoice is a receivable, not cash; GST is calculated by the server', async () => {
    const ctx = await financeSetup();
    const res = await issued(ctx);
    assert.equal(res.status, 201);
    const inv = res.body.invoice;
    assert.match(inv.invoice_no, /^INV-\d{4}-\d{4}$/);
    assert.deepEqual([inv.taxable_amount, inv.gst_amount, inv.gross_amount, inv.outstanding_amount, inv.paid_amount], [100000, 18000, 118000, 118000, 0]);
    assert.equal(inv.display_status, 'unpaid');
    assert.equal(inv.tax_split.type, 'CGST_SGST', 'same state: CGST + SGST');
    assert.equal(inv.document_kind, 'tax_invoice');
    assert.equal((await ledgerRows(ctx.project.id)).length, 0, 'no ledger entry');
    const o = await overview(ctx);
    assert.deepEqual([o.kpis.revenue, o.kpis.net_cash, o.kpis.invoice_outstanding, o.invoices.invoiced], [0, 0, 118000, 118000]);
    assert.equal(o.contract.remaining_contract_amount, 1000000, 'remaining contract is separate from invoice outstanding');
  });

  test('draft invoices are editable, unnumbered and excluded from outstanding; issued invoices are immutable', async () => {
    const ctx = await financeSetup();
    const d = (await draft(ctx)).body.invoice;
    assert.equal(d.status, 'draft');
    assert.equal(d.invoice_no, null);
    assert.equal((await overview(ctx)).kpis.invoice_outstanding, 0);
    const edited = await api('patch', `/invoices/${d.id}`, ctx.accountant, { amount: 59000, gst_rate: 18, tax_treatment: 'gst' });
    assert.equal(edited.body.invoice.gross_amount, 59000);
    assert.equal(edited.body.invoice.taxable_amount, 50000);
    assert.equal((await api('post', `/invoices/${d.id}/issue`, ctx.accountant)).status, 200);
    assert.equal((await api('patch', `/invoices/${d.id}`, ctx.accountant, { amount: 1 })).status, 409);
    assert.equal((await api('post', `/invoices/${d.id}/issue`, ctx.accountant)).status, 409);
  });

  test('multi-line invoice, exclusive GST and per-line rounding', async () => {
    const ctx = await financeSetup();
    const res = await issued(ctx, { amount: undefined, items: [{ description: 'Excavation', quantity: 2.5, unit_rate: 1000.1 }, { description: 'Concrete', quantity: 1, unit_rate: 7500 }], tax_treatment: 'gst', gst_rate: 12 });
    const inv = (await api('get', `/invoices/${res.body.invoice.id}`, ctx.admin)).body.invoice;
    assert.equal(inv.items.length, 2);
    assert.equal(inv.taxable_amount, 10000.25);
    assert.equal(inv.gst_amount, 1200.03);
    assert.equal(inv.gross_amount, 11200.28);
  });

  test('Workflow 3: partial then full payment; one ledger credit per receipt', async () => {
    const ctx = await financeSetup();
    const inv = (await issued(ctx)).body.invoice;
    const part = await income(ctx, { payment_type: 'partial', invoice_id: inv.id, amount: 50000 });
    assert.equal(part.status, 201);
    assert.equal(part.body.invoice.display_status, 'partially_paid');
    assert.equal(part.body.invoice.outstanding_amount, 68000);
    const full = await payInvoice(inv.id, ctx.accountant, { payment_type: 'full' });
    assert.equal(full.status, 201);
    assert.equal(full.body.invoice.display_status, 'paid');
    assert.equal(full.body.invoice.outstanding_amount, 0);
    const credits = await ledgerRows(ctx.project.id, "AND entry_type = 'income'");
    assert.deepEqual(credits.map((c) => c.amount), [50000, 68000]);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM client_receipts WHERE project_id = $1', [ctx.project.id])).rows[0].n, credits.length, 'exactly one credit per receipt');
    assert.ok(credits.every((c) => c.source_module === 'client_receipt'));
    const o = await overview(ctx);
    assert.deepEqual([o.kpis.revenue, o.kpis.invoice_outstanding, o.invoices.allocated], [118000, 0, 118000]);
    const detail = (await api('get', `/invoices/${inv.id}`, ctx.admin)).body.invoice;
    assert.equal(detail.allocations.length, 2);
    assert.ok(detail.allocations.every((a) => a.receipt_no && a.voucher_no));
    assert.equal((await payInvoice(inv.id, ctx.accountant, { payment_type: 'partial', amount: 1 })).status, 422, 'a paid invoice takes no more money');
  });

  test('payment validation: over-payment, stale full amount, advance with an invoice, wrong project, drafts', async () => {
    const ctx = await financeSetup();
    const other = await financeSetup();
    const inv = (await issued(ctx)).body.invoice;
    assert.equal((await income(ctx, { payment_type: 'partial', invoice_id: inv.id, amount: 118000.01 })).body.code, 'EXCEEDS_OUTSTANDING');
    assert.equal((await income(ctx, { payment_type: 'full', invoice_id: inv.id, amount: 100 })).body.code, 'STALE_BALANCE');
    assert.equal((await income(ctx, { payment_type: 'advance', invoice_id: inv.id, amount: 100 })).status, 400);
    assert.equal((await income(ctx, { payment_type: 'partial', amount: 100 })).status, 400, 'partial needs an invoice');
    assert.equal((await income(ctx, { payment_type: 'partial', invoice_id: inv.id, amount: 0 })).status, 400);
    assert.equal((await income(ctx, { payment_type: 'partial', invoice_id: inv.id, amount: -5 })).status, 400);
    assert.equal((await income(ctx, { payment_type: 'partial', invoice_id: inv.id, amount: 100, paid_on: '2999-01-01' })).status, 400);
    assert.equal((await income(ctx, { payment_type: 'partial', invoice_id: inv.id, amount: 100, payment_mode: 'Bitcoin' })).status, 400);
    assert.equal((await income(other, { payment_type: 'partial', invoice_id: inv.id, amount: 100 })).status, 404, 'cross-project invoice');
    const d = (await draft(ctx)).body.invoice;
    assert.equal((await income(ctx, { payment_type: 'partial', invoice_id: d.id, amount: 100 })).body.code, 'INVOICE_NOT_PAYABLE');
    assert.equal((await ledgerRows(ctx.project.id)).length, 0, 'rejected payments leave no trace');
  });

  test('Workflow 4: advance without an invoice, then allocate to an invoice with no second ledger credit', async () => {
    const ctx = await financeSetup();
    const adv = await income(ctx, { payment_type: 'advance', amount: 25000, description: 'Booking advance' });
    assert.equal(adv.status, 201);
    assert.equal(adv.body.invoice, null);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM invoices WHERE project_id = $1', [ctx.project.id])).rows[0].n, 0, 'no fake invoice');
    let o = await overview(ctx);
    assert.deepEqual([o.kpis.revenue, o.unallocated_advances, o.kpis.invoice_outstanding], [25000, 25000, 0]);
    const inv = (await issued(ctx)).body.invoice;
    const alloc = await api('post', `/invoices/${inv.id}/allocate-advance`, ctx.accountant, { receipt_id: adv.body.receipt.id });
    assert.equal(alloc.status, 200);
    assert.equal(alloc.body.allocated, 25000);
    assert.equal(alloc.body.invoice.outstanding_amount, 93000);
    o = await overview(ctx);
    assert.deepEqual([o.kpis.revenue, o.unallocated_advances, o.kpis.invoice_outstanding], [25000, 0, 93000]);
    assert.equal((await ledgerRows(ctx.project.id, "AND entry_type = 'income'")).length, 1, 'no duplicate ledger credit');
    assert.equal((await api('post', `/invoices/${inv.id}/allocate-advance`, ctx.accountant, { receipt_id: adv.body.receipt.id })).body.code, 'RECEIPT_ALLOCATED');
    const adv2 = await income(ctx, { payment_type: 'advance', amount: 200000 });
    assert.equal((await api('post', `/invoices/${inv.id}/allocate-advance`, ctx.accountant, { receipt_id: adv2.body.receipt.id, amount: 93000.01 })).body.code, 'EXCEEDS_OUTSTANDING');
    const wrong = await financeSetup();
    assert.equal((await api('post', `/invoices/${(await issued(wrong)).body.invoice.id}/allocate-advance`, ctx.accountant, { receipt_id: adv2.body.receipt.id })).status, 404, 'a receipt from another project cannot be used');
  });

  test('create invoice and record payment in one transaction; rolls back together on failure', async () => {
    const ctx = await financeSetup();
    const ok = await income(ctx, { payment_type: 'full', amount: 118000, description: 'Client payment', create_invoice: { tax_treatment: 'gst', gst_rate: 18, description: 'Client payment - Full Payment' } });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.invoice.display_status, 'paid');
    assert.equal(ok.body.invoice.gross_amount, 118000);
    assert.equal((await ledgerRows(ctx.project.id, "AND entry_type = 'income'")).length, 1);
    const part = await income(ctx, { payment_type: 'partial', amount: 40000, create_invoice: { amount: 100000, description: 'Stage 2' } });
    assert.equal(part.body.invoice.outstanding_amount, 60000);
    const countBefore = (await pool.query('SELECT COUNT(*)::int AS n FROM invoices WHERE project_id = $1', [ctx.project.id])).rows[0].n;
    const bad = await income(ctx, { payment_type: 'partial', amount: 150000, create_invoice: { amount: 100000, description: 'Too big' } });
    assert.equal(bad.status, 400);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM invoices WHERE project_id = $1', [ctx.project.id])).rows[0].n, countBefore, 'the invoice was rolled back with the failed payment');
  });

  test('full payment settling the contract is explicit; paying the contract does not complete the project', async () => {
    const ctx = await financeSetup({ budget: 500000 });
    assert.equal((await income(ctx, { payment_type: 'full', amount: 500000 })).status, 400, 'full needs an invoice or an explicit contract settlement');
    const res = await income(ctx, { payment_type: 'full', settle_contract: true });
    assert.equal(res.status, 201);
    assert.equal(res.body.receipt.amount, 500000);
    const o = await overview(ctx);
    assert.equal(o.contract.remaining_contract_amount, 0);
    assert.equal(o.unallocated_advances, 500000, 'unallocated until applied to an invoice');
    assert.equal(o.project.status, 'Planning', 'financial settlement is independent of construction progress');
    assert.equal((await income(ctx, { payment_type: 'full', settle_contract: true })).body.code, 'NOTHING_DUE');
  });

  test('idempotency: a repeated request returns the same receipt and posts once', async () => {
    const ctx = await financeSetup();
    const inv = (await issued(ctx)).body.invoice;
    const a = await income(ctx, { payment_type: 'partial', invoice_id: inv.id, amount: 1000 }, ctx.accountant, 'idem-key-0001');
    const b = await income(ctx, { payment_type: 'partial', invoice_id: inv.id, amount: 1000 }, ctx.accountant, 'idem-key-0001');
    assert.equal(a.status, 201);
    assert.equal(b.status, 200);
    assert.equal(b.body.created, false);
    assert.equal(a.body.receipt.id, b.body.receipt.id);
    assert.equal((await ledgerRows(ctx.project.id)).length, 1);
    const i1 = await issued(ctx, {}, ctx.accountant, 'inv-key-00001');
    const i2 = await issued(ctx, {}, ctx.accountant, 'inv-key-00001');
    assert.equal(i2.body.invoice.id, i1.body.invoice.id);
  });

  test('concurrent payments cannot overpay an invoice', async () => {
    const ctx = await financeSetup();
    const inv = (await issued(ctx)).body.invoice;
    const results = await Promise.all(Array.from({ length: 5 }, () => income(ctx, { payment_type: 'partial', invoice_id: inv.id, amount: 40000 })));
    const ok = results.filter((r) => r.status === 201).length;
    assert.equal(ok, 2, 'only two 40,000 payments fit in 118,000');
    assert.ok(results.filter((r) => r.status !== 201).every((r) => r.status === 422));
    const detail = (await api('get', `/invoices/${inv.id}`, ctx.admin)).body.invoice;
    assert.equal(detail.paid_amount, 80000);
    assert.equal(detail.outstanding_amount, 38000);
    assert.equal((await ledgerRows(ctx.project.id, "AND entry_type = 'income'")).length, 2);
  });

  test('invoice numbers are unique under concurrency and never reused after cancellation', async () => {
    const ctx = await financeSetup();
    const made = await Promise.all(Array.from({ length: 6 }, () => issued(ctx)));
    const numbers = made.map((r) => r.body.invoice.invoice_no);
    assert.equal(new Set(numbers).size, 6);
    const first = made[0].body.invoice;
    const cancelled = await api('post', `/invoices/${first.id}/cancel`, ctx.accountant, { reason: 'Issued by mistake' });
    assert.equal(cancelled.body.invoice.status, 'cancelled');
    assert.equal(cancelled.body.invoice.invoice_no, first.invoice_no, 'the number stays on the cancelled invoice');
    assert.equal((await api('post', `/invoices/${first.id}/cancel`, ctx.accountant, { reason: 'again' })).status, 409);
    const next = (await issued(ctx)).body.invoice.invoice_no;
    assert.ok(!numbers.includes(next), 'a cancelled number is never reissued');
    assert.equal((await overview(ctx)).kpis.invoice_outstanding, 118000 * 6, 'cancelled invoices leave outstanding (5 live from the batch + 1 new)');
    assert.equal((await api('post', `/invoices/${first.id}/cancel`, ctx.accountant, {})).status, 400, 'a reason is required');
  });

  test('cancellation is blocked while payments are allocated', async () => {
    const ctx = await financeSetup();
    const inv = (await issued(ctx)).body.invoice;
    await income(ctx, { payment_type: 'partial', invoice_id: inv.id, amount: 100 });
    const res = await api('post', `/invoices/${inv.id}/cancel`, ctx.accountant, { reason: 'Wrong' });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'HAS_PAYMENTS');
    assert.equal((await api('get', `/invoices/${inv.id}`, ctx.admin)).body.invoice.status, 'issued');
  });

  test('overdue is derived from the due date and the outstanding amount', async () => {
    const ctx = await financeSetup();
    const past = (await issued(ctx, { invoice_date: '2020-01-01', due_date: '2020-02-01' })).body.invoice;
    assert.equal(past.overdue, true);
    const future = (await issued(ctx, { due_date: '2999-01-01' })).body.invoice;
    assert.equal(future.overdue, false);
    const list = (await api('get', `${ctx.base}/invoices?status=overdue`, ctx.admin)).body;
    assert.deepEqual(list.invoices.map((i) => i.id), [past.id]);
    assert.equal(list.summary.overdue, 118000);
    await income(ctx, { payment_type: 'full', invoice_id: past.id });
    assert.equal((await api('get', `${ctx.base}/invoices?status=overdue`, ctx.admin)).body.invoices.length, 0, 'a paid invoice is not overdue');
    assert.equal((await api('get', `${ctx.base}/invoices?payment=paid`, ctx.admin)).body.invoices.length, 1);
    assert.equal((await api('get', `${ctx.base}/invoices?search=Milestone`, ctx.admin)).body.invoices.length, 2);
  });

  test('tax rules: GST needs the company GSTIN; issued invoices keep their tax values and snapshots', async () => {
    const ctx = await financeSetup();
    const inv = (await issued(ctx)).body.invoice;
    await api('put', '/company-settings', ctx.admin, { gst_rates: [5, 18], legal_name: 'Renamed Constructions' });
    const same = (await api('get', `/invoices/${inv.id}`, ctx.admin)).body.invoice;
    assert.deepEqual([same.gst_rate, same.gst_amount, same.gross_amount], [18, 18000, 118000], 'historic tax values never change');
    const stored = (await pool.query('SELECT company_snapshot->>\'legal_name\' AS n FROM invoices WHERE id = $1', [inv.id])).rows[0].n;
    assert.equal(stored, company.legal_name, 'the company snapshot is immutable');
    await pool.query('UPDATE company_settings SET gstin = NULL WHERE id = 1');
    const refused = await issued(ctx);
    assert.equal(refused.status, 422);
    assert.equal(refused.body.code, 'GSTIN_REQUIRED');
    assert.equal((await issued(ctx, { tax_treatment: 'non_gst' })).status, 201, 'non-GST invoices do not need a GSTIN');
    assert.equal((await draft(ctx)).status, 201, 'drafts are allowed');
    await api('put', '/company-settings', ctx.admin, company);
  });

  test('role boundaries: view vs record, cross-project, client and vendor accounts', async () => {
    const ctx = await financeSetup();
    const inv = (await issued(ctx)).body.invoice;
    assert.equal((await draft(ctx, {}, ctx.pm)).status, 403, 'project managers can view but not create invoices');
    assert.equal((await api('get', `${ctx.base}/invoices`, ctx.pm)).status, 200);
    assert.equal((await api('get', `${ctx.base}/invoices`, ctx.engineer)).status, 403);
    assert.equal((await api('get', `${ctx.base}`, ctx.engineer)).status, 403);
    assert.equal((await api('get', `${ctx.base}/invoices`, ctx.buyer)).status, 403);
    for (const who of [ctx.client, ctx.vendor]) {
      assert.equal((await api('get', `/invoices/${inv.id}`, who)).status, 403);
      assert.equal((await api('get', `/invoices/${inv.id}/pdf`, who)).status, 403);
      assert.equal((await api('post', `/invoices/${inv.id}/email`, who, {})).status, 403);
      assert.equal((await api('get', `${ctx.base}`, who)).status, 403);
    }
    assert.equal((await api('get', `/invoices/${inv.id}/pdf`, ctx.engineer)).status, 403);
    assert.equal((await api('post', `/invoices/${inv.id}/cancel`, ctx.pm, { reason: 'x' })).status, 403);
    assert.equal((await payInvoice(inv.id, ctx.pm, { payment_type: 'partial', amount: 1 })).status, 403);
    assert.equal((await income(ctx, { payment_type: 'advance', amount: 10 }, ctx.pm)).status, 403);
    assert.equal((await request(app).get(`/api/invoices/${inv.id}`)).status, 401);
    assert.equal((await request(app).get(`/api/invoices/${inv.id}/pdf`)).status, 401);
    const stranger = await makeStaff();
    assert.equal((await api('get', `/invoices/${inv.id}`, stranger.accountant)).status, 200, 'accountants see every project');
    await pool.query("UPDATE projects SET deleted_at = clock_timestamp() WHERE id = $1", [ctx.project.id]);
    assert.equal((await api('get', `/invoices/${inv.id}`, ctx.admin)).status, 404, 'archived projects are protected');
    assert.equal((await income(ctx, { payment_type: 'advance', amount: 10 })).status, 404);
    await pool.query("UPDATE projects SET deleted_at = NULL WHERE id = $1", [ctx.project.id]);
  });

  test('company settings: admin only, GSTIN format validated, nothing invented', async () => {
    const ctx = await financeSetup();
    assert.equal((await api('put', '/company-settings', ctx.accountant, { legal_name: 'x' })).status, 403);
    assert.equal((await api('put', '/company-settings', ctx.admin, { gstin: '12345' })).status, 400);
    assert.equal((await api('put', '/company-settings', ctx.admin, { gst_rates: [0] })).status, 400);
    const read = await api('get', '/company-settings', ctx.accountant);
    assert.equal(read.status, 200);
    assert.equal(read.body.can_edit, false);
    assert.equal((await api('get', '/company-settings', ctx.engineer)).status, 403);
  });
});
