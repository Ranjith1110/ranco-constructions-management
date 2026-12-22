import './setup.js';
import supertest from 'supertest';
import app from '../app.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { cleanup, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';
import { resolveRange } from '../services/balanceSheetService.js';
import { today } from '../services/projectValidation.js';

after(async () => {
  await cleanup();
  await closePool();
});

let seq = 0;
const bs = (ctx, user, query = '') => api('get', `/projects/${ctx.project.id}/balance-sheet${query}`, user);
const entry = (ctx, body) => api('post', `/finance/${ctx.project.id}`, ctx.admin, { payment_type: 'Recorded', ...body });
const setup = async () => {
  const staff = await makeStaff();
  const { project } = await makeProject(staff.admin, { budget: 5000000, site_engineer_id: staff.engineer.id });
  return { ...staff, project };
};

describe('balance sheet range resolution', () => {
  test('named ranges use the business calendar; custom validates', () => {
    const now = today();
    assert.deepEqual([resolveRange('today').from, resolveRange('today').to], [now, now]);
    assert.equal(resolveRange('all').from, null);
    assert.equal(resolveRange('last_7_days').to, now);
    assert.equal(resolveRange('this_month').from, `${now.slice(0, 7)}-01`);
    assert.equal(new Date(`${resolveRange('this_week').from}T00:00:00Z`).getUTCDay(), 1, 'week starts on Monday');
    assert.throws(() => resolveRange('custom'), /start or end/);
    assert.throws(() => resolveRange('custom', '2026-02-02', '2026-01-01'), /before/);
    assert.throws(() => resolveRange('forever'), /not valid/);
  });
});

describe('balance sheet (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('cash reconciles: opening + credits - debits = closing; approvals are not cash; breakdown equals totals', async () => {
    const ctx = await setup();
    const empty = (await bs(ctx, ctx.admin)).body;
    assert.equal(empty.ledger.rows.length, 0);
    assert.equal(empty.cards.cash_balance, 0);
    assert.equal(empty.reconciled, true);

    // Change order approval must not touch cash
    const co = await api('post', `/projects/${ctx.project.id}/change-orders`, ctx.admin, { title: `${TEST_PREFIX} extra ${(seq += 1)}`, category: 'Client Modification', estimated_cost: 200000, time_impact_days: 0, send_for_review: true });
    assert.equal(co.status, 201);
    assert.equal((await api('post', `/projects/${ctx.project.id}/change-orders/${co.body.change_order.id}/approve`, ctx.admin, { confirm: true, approval_note: 'ok' })).status, 200);
    const afterApproval = (await bs(ctx, ctx.admin)).body;
    assert.equal(afterApproval.cards.revised_contract, 5200000);
    assert.equal(afterApproval.cards.cash_balance, 0, 'approved variation does not increase cash');
    assert.equal(afterApproval.variations.length, 1);
    assert.equal(afterApproval.variations[0].cash, false);

    assert.equal((await entry(ctx, { entry_type: 'income', amount: 50000, entry_date: today(-20) })).status, 201);
    assert.equal((await entry(ctx, { entry_type: 'expense', amount: 15000, entry_date: today(-10) })).status, 201);
    assert.equal((await entry(ctx, { entry_type: 'income', amount: 20000, entry_date: today(-2) })).status, 201);
    assert.equal((await api('post', `/projects/${ctx.project.id}/change-orders/${co.body.change_order.id}/payments`, ctx.admin, { amount: 10000, payment_mode: 'Cash', paid_on: today(-1) })).status, 201);

    const all = (await bs(ctx, ctx.admin)).body;
    assert.equal(all.ledger.opening_balance, 0);
    assert.equal(all.ledger.total_credits, 80000);
    assert.equal(all.ledger.total_debits, 15000);
    assert.equal(all.ledger.closing_balance, 65000);
    assert.equal(all.cards.cash_balance, 65000);
    assert.equal(all.cards.outstanding_from_client, 5200000 - 50000 - 20000 - 10000);
    assert.equal(all.breakdown.total_out, all.ledger.total_debits);
    assert.equal(all.breakdown.total_in, all.ledger.total_credits);
    assert.equal(all.reconciled, true);
    assert.deepEqual(all.ledger.rows.map((r) => r.running_balance), [50000, 35000, 55000, 65000]);
    assert.ok(all.ledger.rows.every((r) => /^VCH-\d{6}$/.test(r.voucher_no)));
    assert.equal(new Set(all.ledger.rows.map((r) => r.voucher_no)).size, 4, 'voucher numbers are unique');
    assert.ok(all.ledger.rows.find((r) => r.category === 'change_order_receipt'));

    // Filtered period keeps the true opening balance
    const period = (await bs(ctx, ctx.admin, `?range=custom&from=${today(-5)}&to=${today(0)}`)).body;
    assert.equal(period.ledger.opening_balance, 35000);
    assert.equal(period.ledger.total_credits, 30000);
    assert.equal(period.ledger.total_debits, 0);
    assert.equal(period.ledger.closing_balance, 65000);
    assert.equal(period.cards.cash_balance, 65000);
    assert.equal(period.cards.money_in, 30000);
    assert.equal(period.reconciled, true);

    const none = (await bs(ctx, ctx.admin, `?range=custom&from=${today(-9)}&to=${today(-8)}`)).body;
    assert.equal(none.ledger.rows.length, 0);
    assert.equal(none.ledger.opening_balance, 35000);
    assert.equal(none.ledger.closing_balance, 35000, 'quiet period carries the balance forward');
  });

  test('payments from labour, subcontract and equipment appear exactly once in their own category', async () => {
    const ctx = await setup();
    const day = today(-3);
    const mk = async (category, amount, sourceModule, id, direction = 'DEBIT') => pool.query(
      `INSERT INTO project_finance (project_id, entry_type, category, source, source_module, source_id, amount, balance, entry_date, voucher_no, recorded_by)
       VALUES ($1, $2, $3, $4, $4, $5, $6, 0, $7, 'VCH-' || lpad(nextval('finance_voucher_seq')::text, 6, '0'), $8)`,
      [ctx.project.id, direction === 'CREDIT' ? 'income' : 'expense', category, sourceModule, id, amount, day, ctx.admin.id]);
    await mk('labour', 1000, 'labour_payment', 9000001);
    await mk('subcontractor', 20000, 'subcontract_payment', 9000002);
    await mk('equipment', 7500, 'asset_posting', 9000003);
    await mk('client_receipt', 100000, 'manual', null, 'CREDIT');
    const d = (await bs(ctx, ctx.admin)).body;
    const out = Object.fromEntries(d.breakdown.out.map((r) => [r.key, r.amount]));
    assert.equal(out.labour, 1000);
    assert.equal(out.subcontractor, 20000);
    assert.equal(out.equipment, 7500);
    assert.equal(out.procurement, 0, 'unimplemented sources show zero');
    assert.equal(d.breakdown.total_out, 28500);
    assert.equal(d.ledger.closing_balance, 71500);
    assert.equal(d.reconciled, true);
  });

  test('roles, project scope, validation and exports', async () => {
    const ctx = await setup();
    const other = await setup();
    await entry(ctx, { entry_type: 'income', amount: 1000, entry_date: today(-1), description: '=HYPERLINK("http://evil")' });
    assert.equal((await bs(ctx, ctx.engineer)).status, 403, 'site engineers cannot see finance');
    assert.equal((await bs(ctx, ctx.accountant)).status, 200);
    assert.equal((await bs(ctx, ctx.pm)).status, 200);
    assert.equal((await supertest(app).get(`/api/projects/${ctx.project.id}/balance-sheet`)).status, 401);
    assert.equal((await bs({ project: { id: 99999999 } }, ctx.admin)).status, 404);
    assert.equal((await bs(ctx, ctx.admin, '?range=bogus')).status, 400);
    assert.equal((await bs(ctx, ctx.admin, '?range=custom&from=2026-02-02&to=2026-01-01')).status, 400);
    assert.equal((await bs(ctx, ctx.admin, '?range=custom&from=nope')).status, 400);
    assert.equal((await bs(other, ctx.admin)).body.ledger.rows.length, 0, 'other project ledger is separate');

    const xlsx = await api('get', `/projects/${ctx.project.id}/balance-sheet/export.xlsx`, ctx.admin);
    assert.equal(xlsx.status, 200);
    assert.match(xlsx.headers['content-type'], /spreadsheetml/);
    const pdf = await api('get', `/projects/${ctx.project.id}/balance-sheet/export.pdf`, ctx.admin);
    assert.equal(pdf.status, 200);
    assert.match(pdf.headers['content-type'], /application\/pdf/);
    assert.equal((await api('get', `/projects/${ctx.project.id}/balance-sheet/export.pdf`, ctx.engineer)).status, 403);
  });
});
