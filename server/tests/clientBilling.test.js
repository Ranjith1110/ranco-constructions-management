import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { cleanup, SKIP_NO_DATABASE } from './helpers.js';
import { api } from './projectHelpers.js';
import { draft, financeSetup, income, issued } from './financeHelpers.js';

after(async () => { await cleanup(); const { closePool } = await import('../config/db.js'); await closePool(); });

describe('client billing summary (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('separates contract values from invoiced / received / outstanding and ignores drafts and cancelled invoices', async () => {
    const ctx = await financeSetup();
    const cid = ctx.clientRecord.id;
    const one = (await issued(ctx, { amount: 118000 })).body.invoice;          // issued 118000
    const two = (await issued(ctx, { amount: 59000 })).body.invoice;           // will be cancelled
    await draft(ctx, { amount: 500000 });                                       // draft: never counted
    assert.equal((await api('post', `/invoices/${two.id}/cancel`, ctx.accountant, { reason: 'mistake' })).status, 200);
    assert.equal((await income(ctx, { payment_type: 'partial', invoice_id: one.id, amount: 50000 })).status, 201);
    assert.equal((await income(ctx, { payment_type: 'advance', amount: 7000 })).status, 201);

    const detail = (await api('get', `/clients/${cid}`, ctx.admin)).body;
    const b = detail.billing;
    assert.equal(b.original_contract, 1000000);
    assert.equal(b.approved_variations, 0);
    assert.equal(b.revised_contract, 1000000);
    assert.equal(b.invoiced, 118000, 'only the issued invoice');
    assert.equal(b.invoice_received, 50000);
    assert.equal(b.outstanding, 68000);
    assert.equal(b.total_received, 57000, 'every receipt once: 50000 allocated + 7000 advance');
    assert.equal(b.active_project_count, 1);

    const row = (await api('get', `/clients?search=${encodeURIComponent(ctx.clientRecord.name)}`, ctx.admin)).body.clients.find((c) => c.id === cid);
    assert.equal(row.billing.invoiced, 118000);
    assert.equal(row.active_project_count, 1);
    assert.equal(row.project_count, 1);
  });

  test('approved change orders (only) move the revised contract', async () => {
    const ctx = await financeSetup();
    const base = `/projects/${ctx.project.id}/change-orders`;
    const made = await api('post', base, ctx.admin, { title: 'Premium flooring', category: 'Client Modification', estimated_cost: 15000, time_impact_days: 2 });
    assert.equal(made.status, 201);
    const id = made.body.change_order.id;
    const billing = async () => (await api('get', `/clients/${ctx.clientRecord.id}`, ctx.admin)).body.billing;
    assert.equal((await billing()).revised_contract, 1000000, 'draft does not count');
    await api('post', `${base}/${id}/submit`, ctx.admin);
    assert.equal((await billing()).revised_contract, 1000000, 'pending does not count');
    assert.equal((await api('post', `${base}/${id}/approve`, ctx.admin, { confirm: true, approval_note: 'ok' })).status, 200);
    const b = await billing();
    assert.equal(b.approved_variations, 15000);
    assert.equal(b.revised_contract, 1015000);
    assert.equal(b.original_contract, 1000000, 'original contract stays as agreed');
    await api('post', `${base}/${id}/approve`, ctx.admin, { confirm: true });
    assert.equal((await billing()).revised_contract, 1015000, 'approval is idempotent');
  });

  test('budget and billing are hidden from roles that may not see money', async () => {
    const ctx = await financeSetup();
    const asEng = (await api('get', `/clients/${ctx.clientRecord.id}`, ctx.engineer)).body;
    assert.equal(asEng.billing, null);
    const list = (await api('get', `/clients?search=${encodeURIComponent(ctx.clientRecord.name)}`, ctx.engineer)).body.clients;
    assert.ok(list.every((c) => c.billing === null));
    const asAcc = (await api('get', `/clients/${ctx.clientRecord.id}`, ctx.accountant)).body;
    assert.ok(asAcc.billing);
  });
});
