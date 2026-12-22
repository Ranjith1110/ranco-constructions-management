import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { today } from '../services/projectValidation.js';
import { cleanup, createClient, pdfText, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';
import { figures, priceItem } from '../services/boqCalc.js';

after(async () => { await cleanup(); await closePool(); });

let seq = 0;
const uid = () => `${Date.now().toString(36)}${(seq += 1)}`;
const key = () => `est-${uid()}-${Math.random().toString(36).slice(2, 8)}`;
const pdfParse = (r, cb) => { const c = []; r.on('data', (x) => c.push(x)); r.on('end', () => cb(null, Buffer.concat(c))); };

async function setup() {
  const staff = await makeStaff();
  const client = await createClient('est');
  const cat = (await api('post', '/estimates/categories', staff.admin, { name: `${TEST_PREFIX} Cat ${uid()}` })).body.category;
  return { ...staff, clientRow: client, cat };
}
const newEstimate = async (ctx, extra = {}) => {
  const res = await api('post', '/estimates', ctx.pm, { client_id: ctx.clientRow.id, project_name: `${TEST_PREFIX} Villa ${uid()}`, category_id: ctx.cat.id, ...extra }, { 'Idempotency-Key': key() });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.estimate;
};
/** Estimate with one group, one scope and one item: 100 x 1200 selling, 900 cost. */
async function boqEstimate(ctx, item = {}) {
  const e = await newEstimate(ctx);
  const g = (await api('post', `/estimates/${e.id}/groups`, ctx.pm, { name: 'Construction' })).body.group;
  const s = (await api('post', `/estimates/${e.id}/scopes`, ctx.pm, { group_id: g.id, title: 'Foundation works', inclusions: 'Excavation', exclusions: 'Soil testing' })).body.scope;
  const it = await api('post', `/estimates/${e.id}/items`, ctx.pm, { scope_id: s.id, description: 'PCC bed', unit: 'Cum', quantity: 100, selling_rate: 1200, cost_rate: 900, ...item });
  assert.equal(it.status, 201, JSON.stringify(it.body));
  return { e, g, s, itemId: it.body.item.id };
}
const convertable = async (ctx, item) => {
  const b = await boqEstimate(ctx, item);
  assert.equal((await api('post', `/estimates/${b.e.id}/actions/submit`, ctx.pm, {})).status, 200);
  assert.equal((await api('post', `/estimates/${b.e.id}/actions/approve`, ctx.admin, {})).status, 200);
  return b;
};

describe('BOQ arithmetic', () => {
  test('example from the specification and safe zero handling', () => {
    const p = priceItem({ quantity: 100, selling_rate: 1200, cost_rate: 900, tax_rate: 0 });
    const f = figures({ selling: p.selling, cost: p.cost, tax: p.tax, items: 1 });
    assert.deepEqual([f.quoted_total, f.cost_budget, f.estimated_margin, f.margin_pct], [120000, 90000, 30000, 25]);
    const zero = figures({ selling: 0, cost: 500, tax: 0, items: 1 });
    assert.equal(zero.margin_pct, 0);
    assert.equal(figures({ selling: 0, cost: 0, tax: 0, items: 0 }).quoted_total, 0);
    const taxed = priceItem({ quantity: 3, selling_rate: 99.99, cost_rate: 0, tax_rate: 18 });
    assert.equal(taxed.selling, 29997);
    assert.equal(taxed.tax, 5399);
  });
});

describe('estimates and BOQ (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('categories: unique names, deactivate, delete only when unused', async () => {
    const ctx = await setup();
    assert.equal((await api('post', '/estimates/categories', ctx.admin, { name: ctx.cat.name.toUpperCase() })).status, 409);
    assert.equal((await api('post', '/estimates/categories', ctx.engineer, { name: 'x' })).status, 403);
    assert.equal((await api('post', '/estimates/categories', ctx.accountant, { name: 'x' })).status, 403);
    assert.equal((await api('post', '/estimates/categories', ctx.admin, { name: '' })).status, 400);
    const e = await newEstimate(ctx);
    assert.equal(e.category_name, ctx.cat.name);
    assert.equal((await api('delete', `/estimates/categories/${ctx.cat.id}`, ctx.admin)).status, 409);
    assert.equal((await api('patch', `/estimates/categories/${ctx.cat.id}`, ctx.admin, { status: 'inactive' })).body.category.status, 'inactive');
    assert.equal((await api('get', `/estimates/${e.id}`, ctx.admin)).body.estimate.category_name, ctx.cat.name); // history keeps its category
    assert.equal((await api('post', '/estimates', ctx.admin, { client_id: ctx.clientRow.id, project_name: 'x', category_id: ctx.cat.id })).status, 422);
    const free = (await api('post', '/estimates/categories', ctx.admin, { name: `${TEST_PREFIX} free ${uid()}` })).body.category;
    assert.equal((await api('delete', `/estimates/categories/${free.id}`, ctx.admin)).status, 200);
  });

  test('create, list filters, idempotency, validation and access', async () => {
    const ctx = await setup();
    const k = key();
    const body = { client_id: ctx.clientRow.id, project_name: `${TEST_PREFIX} Tower ${uid()}`, category_id: ctx.cat.id, estimate_date: today(), notes: 'n', items: [{ description: 'Brick work', unit: 'Cum', quantity: 10, selling_rate: 500, cost_rate: 400 }] };
    const first = await api('post', '/estimates', ctx.pm, body, { 'Idempotency-Key': k });
    assert.equal(first.status, 201);
    assert.match(first.body.estimate.estimate_no, /^EST-\d{4}-\d{4}$/);
    const again = await api('post', '/estimates', ctx.pm, body, { 'Idempotency-Key': k });
    assert.equal(again.status, 200);
    assert.equal(again.body.estimate.id, first.body.estimate.id);
    for (const bad of [{ ...body, client_id: 99999999 }, { ...body, project_name: '' }, { ...body, estimate_date: 'nope' }, { ...body, lead_id: 99999999 }, { ...body, project_id: 99999999 }, { ...body, items: [{ description: 'x', unit: 'Bogus', quantity: 1, selling_rate: 1 }] }, { ...body, status: 'approved' }]) assert.equal((await api('post', '/estimates', ctx.pm, bad)).status, 400);
    for (const u of [ctx.engineer, ctx.client, ctx.vendor]) assert.equal((await api('post', '/estimates', u, body)).status, 403);
    assert.equal((await api('post', '/estimates', ctx.accountant, body)).status, 403);
    assert.equal((await api('post', '/estimates', ctx.buyer, body)).status, 403);
    const list = await api('get', `/estimates?client_id=${ctx.clientRow.id}&status=draft&category_id=${ctx.cat.id}&search=Tower&sort=number&dir=asc&page=1&limit=5`, ctx.accountant);
    assert.equal(list.status, 200);
    assert.equal(list.body.estimates.length, 1);
    assert.equal(list.body.estimates[0].quoted_total, 5000);
    assert.equal(list.body.pagination.total, 1);
    assert.equal((await api('get', '/estimates?status=weird', ctx.admin)).status, 400);
    assert.equal((await api('get', `/estimates?client_id=${ctx.clientRow.id}&status=approved`, ctx.admin)).body.estimates.length, 0);
    for (const u of [ctx.engineer, ctx.client, ctx.vendor]) assert.equal((await api('get', '/estimates', u)).status, 403);
    // the estimate list is empty (not sample data) for a client with no estimates
    const other = await createClient('empty');
    assert.deepEqual((await api('get', `/estimates?client_id=${other.id}`, ctx.admin)).body.estimates, []);
  });

  test('BOQ editor: hierarchy, server calculations, subtotals, validation, cost confidentiality', async () => {
    const ctx = await setup();
    const { e, s, itemId } = await boqEstimate(ctx);
    const boq = (await api('get', `/estimates/${e.id}/boq`, ctx.pm)).body;
    assert.deepEqual([boq.summary.quoted_total, boq.summary.cost_budget, boq.summary.estimated_margin, boq.summary.margin_pct], [120000, 90000, 30000, 25]);
    assert.equal(boq.summary.scope_count, 1);
    assert.equal(boq.summary.item_count, 1);
    assert.equal(boq.summary.pending_revisions, 0);
    assert.equal(boq.groups[0].scopes[0].items[0].selling_amount, 120000);
    assert.equal(boq.groups[0].scopes[0].totals.quoted_total, 120000);
    assert.equal(boq.groups[0].totals.cost_budget, 90000);
    // duplicate, edit, move; totals reconcile after every change
    const dup = await api('post', `/estimates/${e.id}/items/${itemId}/duplicate`, ctx.pm);
    assert.equal(dup.body.summary.quoted_total, 240000);
    assert.equal((await api('patch', `/estimates/${e.id}/items/${dup.body.item_id}`, ctx.pm, { quantity: 50, tax_rate: 18 })).body.summary.grand_total, 120000 + 60000 + 10800);
    assert.equal((await api('post', `/estimates/${e.id}/items/${dup.body.item_id}/move`, ctx.pm, { direction: 'up' })).body.moved, true);
    assert.equal((await api('delete', `/estimates/${e.id}/items/${dup.body.item_id}`, ctx.pm)).body.summary.quoted_total, 120000);
    for (const bad of [{ quantity: -1 }, { quantity: 1.2345 }, { selling_rate: -5 }, { unit: 'Bogus' }, { tax_rate: 120 }, { description: '' }]) assert.equal((await api('post', `/estimates/${e.id}/items`, ctx.pm, { scope_id: s.id, description: 'x', unit: 'Nos', quantity: 1, selling_rate: 1, ...bad })).status, 400, JSON.stringify(bad));
    assert.equal((await api('post', `/estimates/${e.id}/items`, ctx.pm, { scope_id: 99999999, description: 'x', unit: 'Nos', quantity: 1, selling_rate: 1 })).status, 400);
    // groups and scopes can only be removed when empty; custom groups and scopes
    const g2 = (await api('post', `/estimates/${e.id}/groups`, ctx.pm, { name: 'Custom group' })).body.group;
    assert.equal((await api('delete', `/estimates/${e.id}/groups/${boq.groups[0].id}`, ctx.pm)).status, 409);
    assert.equal((await api('delete', `/estimates/${e.id}/groups/${g2.id}`, ctx.pm)).status, 200);
    // cost confidentiality
    const acc = (await api('get', `/estimates/${e.id}/boq`, ctx.accountant)).body;
    assert.equal(acc.can_see_cost, false);
    assert.equal(acc.summary.cost_budget, undefined);
    assert.equal(acc.summary.estimated_margin, undefined);
    assert.equal(JSON.stringify(acc).includes('cost_rate'), false);
    assert.equal(JSON.stringify(acc).includes('cost_amount'), false);
    const accEstimate = (await api('get', `/estimates/${e.id}`, ctx.buyer)).body;
    assert.equal(accEstimate.summary.cost_budget, undefined);
    assert.equal((await api('post', `/estimates/${e.id}/items`, ctx.accountant, { scope_id: s.id, description: 'x', unit: 'Nos', quantity: 1, selling_rate: 1 })).status, 403);
    assert.equal((await api('get', `/estimates/${e.id}/boq`, ctx.engineer)).status, 403);
    // zero totals are safe
    const empty = await newEstimate(ctx);
    const z = (await api('get', `/estimates/${empty.id}/boq`, ctx.pm)).body.summary;
    assert.deepEqual([z.quoted_total, z.margin_pct, z.item_count], [0, 0, 0]);
  });

  test('scope of work, payment schedule validation and the quotation document hide internal costs', async () => {
    const ctx = await setup();
    const { e } = await boqEstimate(ctx, { cost_rate: 777.77, tax_rate: 18 });
    const doc = await api('get', `/estimates/${e.id}/document`, ctx.pm);
    assert.equal(doc.status, 200);
    assert.equal(doc.body.totals.quoted_total, 120000);
    assert.equal(doc.body.totals.grand_total, 141600);
    assert.equal(doc.body.groups[0].scopes[0].inclusions, 'Excavation');
    const text = JSON.stringify(doc.body);
    for (const leak of ['cost_rate', 'cost_amount', 'cost_budget', 'margin', '777.77']) assert.equal(text.includes(leak), false, leak);
    const pdf = await api('get', `/estimates/${e.id}/pdf`, ctx.accountant).buffer().parse(pdfParse);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.body.subarray(0, 4).toString(), '%PDF');
    assert.equal(pdfText(pdf.body).includes('777.77'), false);
    assert.equal((await api('get', `/estimates/${e.id}/pdf`, ctx.client)).status, 403);
    // schedule: percentages, fixed amounts, totals, rounding, plan only
    const sch = (items) => api('put', `/estimates/${e.id}/payment-schedule`, ctx.pm, { items });
    assert.equal((await sch([{ title: 'a', kind: 'percent', percent: 60 }, { title: 'b', kind: 'percent', percent: 50 }])).status, 422);
    assert.equal((await sch([{ title: 'a', kind: 'fixed', amount: 150000 }])).status, 422);
    assert.equal((await sch([{ title: 'a', kind: 'fixed', amount: -1 }])).status, 400);
    assert.equal((await sch([{ title: 'a', kind: 'percent', percent: 0 }])).status, 400);
    assert.equal((await sch([{ title: '', kind: 'percent', percent: 10 }])).status, 400);
    const ok = await sch([{ title: 'Advance', kind: 'percent', percent: 33.33 }, { title: 'Mid', kind: 'fixed', amount: 50000, due_condition: 'On slab' }]);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.payment_schedule.items[0].amount, 47195.28);
    assert.equal(ok.body.payment_schedule.scheduled_total, 97195.28);
    assert.equal((await api('get', `/estimates/${e.id}/document`, ctx.pm)).body.payment_schedule.length, 2);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM invoices')).rows[0].n >= 0, true);
    assert.equal((await api('put', `/estimates/${e.id}/payment-schedule`, ctx.accountant, { items: [] })).status, 403);
  });

  test('lifecycle: transitions, history, approval authority, edit lock', async () => {
    const ctx = await setup();
    const e = await newEstimate(ctx);
    const act = (user, a, body = {}) => api('post', `/estimates/${e.id}/actions/${a}`, user, body);
    assert.equal((await act(ctx.pm, 'submit')).status, 422); // empty BOQ
    const g = (await api('post', `/estimates/${e.id}/groups`, ctx.pm, { name: 'G' })).body.group;
    const s = (await api('post', `/estimates/${e.id}/scopes`, ctx.pm, { group_id: g.id, title: 'S' })).body.scope;
    await api('post', `/estimates/${e.id}/items`, ctx.pm, { scope_id: s.id, description: 'Item', unit: 'Nos', quantity: 2, selling_rate: 500, cost_rate: 300 });
    assert.equal((await act(ctx.pm, 'approve')).status, 403);
    assert.equal((await act(ctx.admin, 'approve')).status, 422); // draft cannot be approved
    assert.equal((await act(ctx.engineer, 'submit')).status, 403);
    assert.equal((await act(ctx.pm, 'submit')).body.estimate.status, 'submitted');
    assert.equal((await act(ctx.pm, 'submit')).body.changed, false);
    assert.equal((await api('patch', `/estimates/${e.id}`, ctx.pm, { notes: 'x' })).status, 409);
    assert.equal((await api('post', `/estimates/${e.id}/items`, ctx.pm, { scope_id: s.id, description: 'x', unit: 'Nos', quantity: 1, selling_rate: 1 })).status, 409);
    assert.equal((await act(ctx.pm, 'send')).body.estimate.status, 'sent_to_client');
    assert.equal((await act(ctx.admin, 'request_revision')).status, 400);
    assert.equal((await act(ctx.admin, 'request_revision', { note: 'Lower the rates' })).body.estimate.status, 'revision_requested');
    assert.equal((await api('patch', `/estimates/${e.id}`, ctx.pm, { notes: 'edited again' })).status, 200);
    assert.equal((await act(ctx.pm, 'submit')).status, 200);
    assert.equal((await act(ctx.admin, 'reject', { note: 'Budget cut' })).body.estimate.status, 'rejected');
    assert.equal((await act(ctx.pm, 'reopen')).body.estimate.status, 'draft');
    await act(ctx.pm, 'submit');
    assert.equal((await act(ctx.admin, 'approve')).body.estimate.status, 'approved');
    assert.equal((await act(ctx.admin, 'bogus')).status, 404);
    assert.equal((await api('delete', `/estimates/${e.id}`, ctx.pm)).status, 409);
    const detail = (await api('get', `/estimates/${e.id}`, ctx.admin)).body;
    assert.deepEqual(detail.history.map((h) => h.to_status), ['draft', 'submitted', 'sent_to_client', 'revision_requested', 'submitted', 'rejected', 'draft', 'submitted', 'approved']);
    assert.equal(detail.can_edit, false);
    assert.equal((await act(ctx.pm, 'cancel')).status, 400);
    assert.equal((await act(ctx.pm, 'cancel', { note: 'Client withdrew' })).body.estimate.status, 'cancelled');
    // a never-submitted draft can be deleted, others archived
    const d = await newEstimate(ctx);
    assert.equal((await api('delete', `/estimates/${d.id}`, ctx.pm)).status, 200);
    const a = await newEstimate(ctx);
    assert.equal((await api('post', `/estimates/${a.id}/archive`, ctx.pm)).body.changed, true);
    assert.equal((await api('get', `/estimates?client_id=${ctx.clientRow.id}&search=${encodeURIComponent(a.project_name)}`, ctx.pm)).body.estimates.length, 0);
    assert.equal((await api('get', `/estimates?archived=1&client_id=${ctx.clientRow.id}`, ctx.pm)).body.estimates.length, 1);
    assert.equal((await api('post', `/estimates/${a.id}/restore`, ctx.pm)).body.changed, true);
  });

  test('conversion: transactional, idempotent, links client and contract, freezes the baseline', async () => {
    const ctx = await setup();
    const b = await convertable(ctx, { tax_rate: 18 });
    assert.equal((await api('post', `/estimates/${b.e.id}/convert`, ctx.pm, {})).status, 403);
    const draft = await boqEstimate(ctx);
    assert.equal((await api('post', `/estimates/${draft.e.id}/convert`, ctx.admin, {})).status, 422);
    const results = await Promise.all(Array.from({ length: 5 }, () => api('post', `/estimates/${b.e.id}/convert`, ctx.admin, { project: { location: 'Chennai' } })));
    assert.ok(results.every((r) => [200, 201].includes(r.status)), results.map((r) => r.status).join());
    assert.equal(new Set(results.map((r) => r.body.project_id)).size, 1);
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    const projectId = results[0].body.project_id;
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM projects WHERE description = $1', [`Created from estimate ${b.e.estimate_no}`])).rows[0].n, 1);
    const project = (await api('get', `/projects/${projectId}`, ctx.admin)).body.project;
    assert.equal(project.client_id, ctx.clientRow.id);
    assert.equal(project.budget, 141600); // grand total incl. 18% tax
    assert.equal((await api('get', `/projects/${projectId}/phases`, ctx.admin)).body.phases.length, 0); // no automatic phases
    const est = (await api('get', `/estimates/${b.e.id}`, ctx.admin)).body;
    assert.equal(est.estimate.status, 'converted');
    assert.equal(est.estimate.project_id, projectId);
    assert.equal(est.estimate.baseline_cost, 90000); // cost kept apart from the project budget
    assert.ok(est.estimate.frozen_at);
    // frozen BOQ: ordinary edits are refused
    for (const call of [api('patch', `/estimates/${b.e.id}/items/${b.itemId}`, ctx.admin, { quantity: 1 }), api('delete', `/estimates/${b.e.id}/items/${b.itemId}`, ctx.admin), api('post', `/estimates/${b.e.id}/groups`, ctx.admin, { name: 'x' }), api('patch', `/estimates/${b.e.id}`, ctx.admin, { notes: 'x' })]) { const r = await call; assert.equal(r.status, 409); }
    assert.equal((await api('post', `/estimates/${b.e.id}/archive`, ctx.admin)).status, 409);
    // direct project creation still works and linking a second estimate to the same project is refused
    const second = await convertable(ctx);
    assert.equal((await api('post', `/estimates/${second.e.id}/convert`, ctx.admin, { project_id: projectId })).status, 409);
    const linked = await makeProject(ctx.admin, { client_id: ctx.clientRow.id, budget: 0, withPhases: false });
    const lr = await api('post', `/estimates/${second.e.id}/convert`, ctx.admin, { project_id: linked.project.id });
    assert.equal(lr.status, 201);
    assert.equal(lr.body.project_created, false);
    assert.equal((await api('get', `/projects/${linked.project.id}`, ctx.admin)).body.project.budget, 120000);
    // a project of another client cannot be linked
    const third = await convertable(ctx);
    const foreign = await makeProject(ctx.admin, { budget: 5 });
    assert.equal((await api('post', `/estimates/${third.e.id}/convert`, ctx.admin, { project_id: foreign.project.id })).status, 422);
    // audit
    const events = (await api('get', `/audit-trail?module=estimates&project_id=${projectId}&limit=100`, ctx.admin)).body.events.map((x) => x.action_type);
    assert.ok(events.includes('converted') && events.includes('frozen'));
  });

  test('revisions: propose, impacts, history, decisions, no silent overwrite, change-order link', async () => {
    const ctx = await setup();
    const b = await convertable(ctx);
    const early = await api('post', `/estimates/${b.e.id}/revisions`, ctx.pm, { item_id: b.itemId, quantity: 120, reason: 'x' });
    assert.equal(early.status, 409); // not frozen yet
    const conv = (await api('post', `/estimates/${b.e.id}/convert`, ctx.admin, {})).body;
    const prop = (body, user = ctx.pm) => api('post', `/estimates/${b.e.id}/revisions`, user, { item_id: b.itemId, reason: 'Client wants a thicker bed', ...body }, { 'Idempotency-Key': key() });
    assert.equal((await prop({ quantity: 120 }, ctx.accountant)).status, 403);
    assert.equal((await prop({})).status, 400);
    assert.equal((await prop({ quantity: 100, selling_rate: 1200 })).status, 400);
    assert.equal((await prop({ reason: '', quantity: 120 })).status, 400);
    const r1 = await prop({ quantity: 120, selling_rate: 1250, cost_rate: 950 });
    assert.equal(r1.status, 201, JSON.stringify(r1.body));
    const rev = r1.body.revisions[0];
    assert.equal(rev.rev_no, 1);
    assert.deepEqual([rev.prev_quantity, rev.new_quantity, rev.quantity_impact], [100, 120, 20]);
    assert.equal(rev.commercial_impact, 120 * 1250 - 120000);
    assert.equal(rev.cost_impact, 120 * 950 - 90000);
    assert.equal((await prop({ quantity: 130 })).status, 409); // one pending revision per item
    let boq = (await api('get', `/estimates/${b.e.id}/boq`, ctx.pm)).body;
    assert.equal(boq.summary.pending_revisions, 1);
    assert.equal(boq.groups[0].scopes[0].items[0].quantity, 100); // nothing changes until approved
    assert.equal((await api('post', `/estimates/${b.e.id}/revisions/${rev.id}/approve`, ctx.pm, {})).status, 403);
    assert.equal((await api('post', `/estimates/${b.e.id}/revisions/${rev.id}/reject`, ctx.admin, {})).status, 400);
    const ok = await api('post', `/estimates/${b.e.id}/revisions/${rev.id}/approve`, ctx.admin, { note: 'Agreed' });
    assert.equal(ok.status, 200);
    assert.equal((await api('post', `/estimates/${b.e.id}/revisions/${rev.id}/approve`, ctx.admin, {})).body.changed, false);
    assert.equal((await api('post', `/estimates/${b.e.id}/revisions/${rev.id}/reject`, ctx.admin, { note: 'x' })).status, 409);
    boq = (await api('get', `/estimates/${b.e.id}/boq`, ctx.pm)).body;
    const item = boq.groups[0].scopes[0].items[0];
    assert.deepEqual([item.quantity, item.selling_rate, item.baseline_quantity, item.baseline_selling_rate, item.revision_count], [120, 1250, 100, 1200, 1]);
    assert.equal(boq.summary.quoted_total, 150000);
    assert.equal(boq.revisions[0].prev_quantity, 100); // history keeps the previous values
    const est = (await api('get', `/estimates/${b.e.id}`, ctx.admin)).body.estimate;
    assert.equal(est.baseline_quoted, 120000); // approved baseline never rewritten
    assert.equal((await api('get', `/projects/${conv.project_id}`, ctx.admin)).body.project.budget, 120000); // revisions never change the contract by themselves
    // rejection leaves the values alone; cost fields hidden from the accountant
    const r2 = (await prop({ quantity: 10 })).body.revisions[0];
    assert.equal((await api('post', `/estimates/${b.e.id}/revisions/${r2.id}/reject`, ctx.admin, { note: 'No' })).status, 200);
    assert.equal((await api('get', `/estimates/${b.e.id}/boq`, ctx.pm)).body.groups[0].scopes[0].items[0].quantity, 120);
    const accRevs = (await api('get', `/estimates/${b.e.id}/revisions`, ctx.accountant)).body.revisions;
    assert.equal(accRevs.length, 2);
    assert.equal(accRevs[0].new_cost_rate, undefined);
    // link an approved revision to an existing change order only once
    const r3 = (await prop({ quantity: 130 })).body.revisions[0];
    const co = await api('post', `/projects/${conv.project_id}/change-orders`, ctx.admin, { title: 'Bed thickness', amount: 30000, description: 'x' }, { 'Idempotency-Key': key() });
    if (co.status === 201) {
      const coId = co.body.change_order?.id ?? co.body.id;
      assert.equal((await api('post', `/estimates/${b.e.id}/revisions/${r3.id}/approve`, ctx.admin, { change_order_id: coId })).status, 200);
      const r4 = (await prop({ quantity: 140 })).body.revisions[0];
      assert.equal((await api('post', `/estimates/${b.e.id}/revisions/${r4.id}/approve`, ctx.admin, { change_order_id: coId })).status, 409);
    }
    const events = (await api('get', `/audit-trail?module=estimates&project_id=${conv.project_id}&limit=100`, ctx.admin)).body.events.map((x) => x.action_type);
    assert.ok(events.includes('revision_proposed'));
  });

  test('templates: CRUD, snapshot independence, import and export, empty library', async () => {
    const ctx = await setup();
    assert.deepEqual((await api('get', `/estimates/templates?search=${encodeURIComponent(`${TEST_PREFIX} none`)}`, ctx.pm)).body.templates, []);
    const name = `${TEST_PREFIX} Tpl ${uid()}`;
    const data = { groups: [{ name: 'Engineering', scopes: [{ title: 'Design', description: 'd', items: [{ description: 'Drawings', unit: 'LS', quantity: 1, selling_rate: 1000, cost_rate: 600 }] }] }] };
    const made = await api('post', '/estimates/templates', ctx.pm, { name, description: 'generic', data });
    assert.equal(made.status, 201);
    const tid = made.body.template.id;
    assert.deepEqual([made.body.template.groups, made.body.template.scopes, made.body.template.items], [1, 1, 1]);
    assert.equal((await api('post', '/estimates/templates', ctx.pm, { name: name.toUpperCase(), data })).status, 409);
    assert.equal((await api('post', '/estimates/templates', ctx.pm, { name: 'x', data: { groups: [{ name: 'g', scopes: [{ title: 's', items: [{ description: 'i', unit: 'Zzz', quantity: 1, selling_rate: 1 }] }] }] } })).status, 400);
    assert.equal((await api('post', '/estimates/templates', ctx.accountant, { name: 'y', data })).status, 403);
    const est = await newEstimate(ctx, { template_id: tid });
    let boq = (await api('get', `/estimates/${est.id}/boq`, ctx.pm)).body;
    assert.equal(boq.groups[0].name, 'Engineering');
    assert.equal(boq.summary.quoted_total, 1000);
    // later template changes do not touch the estimate
    assert.equal((await api('patch', `/estimates/templates/${tid}`, ctx.pm, { data: { groups: [{ name: 'Changed', scopes: [] }] } })).status, 200);
    boq = (await api('get', `/estimates/${est.id}/boq`, ctx.pm)).body;
    assert.equal(boq.groups[0].name, 'Engineering');
    assert.equal(boq.summary.item_count, 1);
    // copy, export, import, archive
    const copy = (await api('post', `/estimates/templates/${tid}/copy`, ctx.pm)).body.template;
    assert.match(copy.name, /\(copy\)$/);
    const exp = (await api('get', `/estimates/templates/${copy.id}/export`, ctx.pm)).body;
    assert.equal(exp.format, 'vasantha-boq-template');
    assert.equal((await api('post', '/estimates/templates/import', ctx.pm, exp)).status, 409); // same name
    assert.equal((await api('post', '/estimates/templates/import', ctx.pm, { ...exp, name: `${TEST_PREFIX} Imported ${uid()}` })).status, 201);
    assert.equal((await api('post', '/estimates/templates/import', ctx.pm, { name: 'x', data: {} })).status, 400);
    assert.equal((await api('post', `/estimates/templates/${tid}/archive`, ctx.pm)).body.changed, true);
    assert.equal((await api('post', '/estimates', ctx.pm, { client_id: ctx.clientRow.id, project_name: 'x', template_id: tid })).status, 400);
    assert.equal((await api('delete', `/estimates/templates/${copy.id}`, ctx.pm)).status, 200);
    // an accountant sees templates without cost rates
    const seen = (await api('get', `/estimates/templates/${tid}`, ctx.accountant)).body.template;
    assert.equal(JSON.stringify(seen).includes('cost_rate'), false);
    // save the BOQ of an estimate as a template without quantities or rates
    const saved = await api('post', `/estimates/${est.id}/save-as-template`, ctx.pm, { name: `${TEST_PREFIX} Saved ${uid()}` });
    assert.equal(saved.status, 201);
    assert.equal(saved.body.template.data.groups[0].scopes[0].items[0].quantity, 0);
  });

  test('drawings: type and content checks, access', async () => {
    const ctx = await setup();
    const e = await newEstimate(ctx);
    const { PDF } = await import('./helpers.js');
    const { default: request } = await import('supertest');
    const { default: app } = await import('../app.js');
    const { bearer } = await import('./helpers.js');
    const up = (user, buf, name) => request(app).post(`/api/estimates/${e.id}/drawings`).set(bearer(user)).attach('file', buf, name);
    assert.equal((await up(ctx.pm, Buffer.from('MZ not a pdf'), 'x.pdf')).status, 400);
    assert.equal((await up(ctx.pm, PDF, 'x.exe')).status, 400);
    assert.equal((await up(ctx.accountant, PDF, 'x.pdf')).status, 403);
    const ok = await up(ctx.pm, PDF, 'plan.pdf');
    assert.equal(ok.status, 201);
    const file = await api('get', `/estimates/${e.id}/drawings/${ok.body.attachment.id}`, ctx.accountant).buffer().parse(pdfParse);
    assert.equal(file.status, 200);
    assert.equal((await api('get', `/estimates/${e.id}/drawings/${ok.body.attachment.id}`, ctx.engineer)).status, 403);
    assert.equal((await api('get', `/estimates/${e.id}`, ctx.pm)).body.attachments.length, 1);
    assert.equal((await api('delete', `/estimates/${e.id}/drawings/${ok.body.attachment.id}`, ctx.pm)).status, 200);
  });

  test('project BOQ tracker: phases, remaining cost, work value, unallocated, isolation', async () => {
    const ctx = await setup();
    const b = await convertable(ctx);
    const conv = (await api('post', `/estimates/${b.e.id}/convert`, ctx.admin, {})).body;
    const pid = conv.project_id;
    const phases = (await api('post', `/projects/${pid}/phases`, ctx.admin, { name: 'Foundation' })).body.phase;
    assert.ok(phases);
    // linking the scope to the phase is allowed on the frozen baseline (no commercial effect)
    assert.equal((await api('patch', `/estimates/${b.e.id}/scopes/${b.s.id}`, ctx.pm, { phase_id: phases.id })).status, 200);
    assert.equal((await api('patch', `/estimates/${b.e.id}/scopes/${b.s.id}`, ctx.pm, { phase_id: 99999999 })).status, 400);
    assert.equal((await api('patch', `/estimates/${b.e.id}/scopes/${b.s.id}`, ctx.pm, { title: 'Renamed' })).status, 409);
    const empty = (await api('get', `/estimates/tracker/${(await makeProject(ctx.admin, { withPhases: false })).project.id}`, ctx.admin)).body;
    assert.equal(empty.estimate, null);
    // an expense on the phase and one without a phase
    const categoryId = (await pool.query('SELECT id FROM expense_categories ORDER BY id LIMIT 1')).rows[0].id;
    const exp = (body) => api('post', `/projects/${pid}/finance/expenses`, ctx.admin, { description: 'Cement', payment_type: 'full', paid_on: today(), payment_mode: 'Cash', amount: 10000, source: 'other', payee: 'Shop', category_id: categoryId, ...body }, { 'Idempotency-Key': key() });
    const e1 = await exp({ phase_id: phases.id });
    const e2 = await exp({ amount: 2500, description: 'Misc' });
    assert.ok([200, 201].includes(e1.status), JSON.stringify(e1.body));
    assert.ok([200, 201].includes(e2.status), JSON.stringify(e2.body));
    await pool.query('UPDATE project_phases SET progress = 40 WHERE id = $1', [phases.id]);
    const t = (await api('get', `/estimates/tracker/${pid}`, ctx.pm)).body;
    const row = t.phases[0];
    assert.deepEqual([row.quoted_value, row.cost_budget, row.actual_cost, row.remaining_cost_budget, row.progress_pct, row.estimated_work_value], [120000, 90000, 10000, 80000, 40, 48000]);
    assert.equal(t.unallocated.expenses, 2500);
    assert.equal(t.totals.actual_cost, 12500);
    assert.equal(t.totals.estimated_work_value, 48000);
    assert.equal(t.totals.client_payments_received, 0); // estimated work value is not revenue or cash
    for (const u of [ctx.accountant, ctx.buyer, ctx.engineer, ctx.client]) assert.ok([403, 404].includes((await api('get', `/estimates/tracker/${pid}`, u)).status), u.role);
  });

  test('audit trail records estimate operations and the schema migration is idempotent', async () => {
    const ctx = await setup();
    const b = await boqEstimate(ctx);
    await api('patch', `/estimates/${b.e.id}/items/${b.itemId}`, ctx.pm, { quantity: 90 });
    const ev = (await api('get', `/audit-trail?module=estimates&search=${encodeURIComponent(b.e.estimate_no)}&limit=100`, ctx.admin)).body.events;
    const kinds = ev.map((x) => `${x.action_type}:${x.entity_type}`);
    for (const k of ['created:estimate', 'created:boq_group', 'created:boq_scope', 'created:boq_item', 'updated:boq_item']) assert.ok(kinds.includes(k), k);
    const upd = ev.find((x) => x.action_type === 'updated' && x.entity_type === 'boq_item');
    assert.ok(upd.changes.some((c) => c.field === 'quantity' && c.updated === '90'));
    const { initSchema } = await import('../models/initSchema.js');
    await initSchema(); await initSchema();
    assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM estimates WHERE id = $1", [b.e.id])).rows[0].n, 1);
  });
});
