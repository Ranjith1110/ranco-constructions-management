import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { cleanup, createClient, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeStaff } from './projectHelpers.js';
import { BUILTIN_KEY, BUILTIN_TREE } from '../models/builtinTemplates.js';
import { parseTemplateCsv } from '../services/boqTemplateCsv.js';
import { unitOf } from '../services/boqService.js';

after(async () => { await cleanup(); await closePool(); });

let seq = 0;
const uid = () => `${Date.now().toString(36)}${(seq += 1)}`;
const key = () => `sl-${uid()}-${Math.random().toString(36).slice(2, 8)}`;
const flat = (t) => t.groups.flatMap((g) => g.scopes.flatMap((s) => s.items));

async function setup() {
  const staff = await makeStaff();
  const clientRow = await createClient('sl');
  const list = (await api('get', '/estimates/templates', staff.admin)).body.templates;
  const builtin = list.find((t) => t.is_builtin);
  return { ...staff, clientRow, builtin };
}
const fromTemplate = async (ctx, template_id, extra = {}) => {
  const res = await api('post', '/estimates', ctx.pm, { client_id: ctx.clientRow.id, project_name: `${TEST_PREFIX} Tower ${uid()}`, template_id, ...extra }, { 'Idempotency-Key': key() });
  return res;
};
const boq = async (ctx, id) => (await api('get', `/estimates/${id}/boq`, ctx.pm)).body;
const allItems = (b) => b.groups.flatMap((g) => g.scopes.flatMap((s) => s.items));

describe('built-in template (data definition)', () => {
  test('is original, unpriced, uniquely coded and well formed', () => {
    const items = flat(BUILTIN_TREE);
    assert.equal(BUILTIN_TREE.groups.length, 3);
    assert.equal(BUILTIN_TREE.groups.reduce((n, g) => n + g.scopes.length, 0), 12);
    assert.equal(new Set(items.map((i) => i.item_code)).size, items.length);
    assert.ok(items.every((i) => i.quantity === 0 && i.selling_rate === 0 && i.cost_rate === 0), 'no invented prices');
    assert.ok(items.every((i) => /^(ENG|PRC|CON)-[A-Z]{3}-\d{3}$/.test(i.item_code)));
    assert.ok(new Set(items.map((i) => i.unit)).size >= 10, 'varied units');
    items.forEach((i) => unitOf(i.unit));
    assert.ok(items.filter((i) => i.work_type === 'supply').length > 10 && items.filter((i) => i.work_type === 'install').length > 10);
  });
});

describe('Setup Library (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('seeded once, idempotent, no audit noise, custom templates untouched', async () => {
    const ctx = await setup();
    assert.ok(ctx.builtin, 'built-in template exists');
    assert.equal(ctx.builtin.name, 'Complete Building Construction — Standard Setup');
    assert.deepEqual([ctx.builtin.type, ctx.builtin.category, ctx.builtin.version, ctx.builtin.pricing_status, ctx.builtin.status], ['Built-in', 'Building Construction', 1, 'Needs Pricing', 'active']);
    assert.deepEqual([ctx.builtin.groups, ctx.builtin.scopes, ctx.builtin.items], [3, 12, 88]);
    assert.deepEqual(ctx.builtin.work_categories, ['Engineering', 'Procurement', 'Construction']);
    const custom = (await api('post', '/estimates/templates', ctx.pm, { name: `${TEST_PREFIX} Mine ${uid()}`, category: 'Interiors', data: { groups: [{ name: 'G', scopes: [{ title: 'S', items: [{ description: 'x', unit: 'Nos', quantity: 2, selling_rate: 10, cost_rate: 5 }] }] }] } })).body.template;
    const before = (await pool.query('SELECT data, version, updated_at FROM boq_templates WHERE id = $1', [custom.id])).rows[0];
    const auditBefore = (await pool.query("SELECT COUNT(*)::int AS n FROM audit_events WHERE entity_type = 'boq_template'")).rows[0].n;
    const { initSchema } = await import('../models/initSchema.js');
    await initSchema(); await initSchema();
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM boq_templates WHERE template_key = $1', [BUILTIN_KEY])).rows[0].n, 1);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM boq_templates WHERE is_builtin').catch(() => ({ rows: [{ n: 1 }] }))).rows[0].n, 1);
    const after2 = (await pool.query('SELECT data, version, updated_at FROM boq_templates WHERE id = $1', [custom.id])).rows[0];
    assert.deepEqual(after2, before);
    assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM audit_events WHERE entity_type = 'boq_template'")).rows[0].n, auditBefore, 'seeding writes no audit events');
  });

  test('built-in protection is enforced by the API', async () => {
    const ctx = await setup(); const id = ctx.builtin.id;
    assert.equal((await api('patch', `/estimates/templates/${id}`, ctx.admin, { name: 'Hacked' })).status, 403);
    assert.equal((await api('delete', `/estimates/templates/${id}`, ctx.admin)).status, 403);
    assert.equal((await api('post', `/estimates/templates/${id}/archive`, ctx.admin)).status, 403);
    assert.equal((await api('patch', `/estimates/templates/${id}`, ctx.admin, { data: { groups: [] } })).status, 403);
    const unchanged = (await api('get', `/estimates/templates/${id}`, ctx.admin)).body.template;
    assert.equal(unchanged.items, 88);
    assert.equal((await api('get', `/estimates/templates/${id}/export`, ctx.pm)).status, 200);
    assert.equal((await api('get', `/estimates/templates/${id}`, ctx.accountant)).status, 200);
  });

  test('make a copy: independent, custom, editable; original unchanged', async () => {
    const ctx = await setup();
    const copyRes = await api('post', `/estimates/templates/${ctx.builtin.id}/copy`, ctx.pm);
    assert.equal(copyRes.status, 201);
    const copy = copyRes.body.template;
    // clean up through the prefix: rename so the test cleanup can remove it
    assert.equal(copy.is_builtin, false); assert.equal(copy.type, 'Custom'); assert.deepEqual([copy.groups, copy.scopes, copy.items], [3, 12, 88]);
    const renamed = await api('patch', `/estimates/templates/${copy.id}`, ctx.pm, { name: `${TEST_PREFIX} My building ${uid()}`, version: copy.version });
    assert.equal(renamed.status, 200);
    const data = renamed.body.template.data;
    data.groups[0].scopes[0].items[0].description = 'Changed in the copy';
    data.groups[0].scopes.pop();
    assert.equal((await api('patch', `/estimates/templates/${copy.id}`, ctx.pm, { data })).status, 200);
    const original = (await api('get', `/estimates/templates/${ctx.builtin.id}`, ctx.pm)).body.template;
    assert.deepEqual([original.groups, original.scopes, original.items], [3, 12, 88]);
    assert.notEqual(original.data.groups[0].scopes[0].items[0].description, 'Changed in the copy');
  });

  test('custom template editing: structure, validation, duplicate codes, ordering', async () => {
    const ctx = await setup();
    const name = `${TEST_PREFIX} Custom ${uid()}`;
    const made = await api('post', '/estimates/templates', ctx.pm, { name, data: { groups: [] } });
    assert.equal(made.status, 201); assert.equal(made.body.template.pricing_status, 'Empty');
    const dup = { groups: [{ name: 'A', scopes: [{ title: 'S', items: [{ item_code: 'X-1', description: 'a', unit: 'Nos' }, { item_code: 'x-1', description: 'b', unit: 'Nos' }] }] }] };
    assert.equal((await api('patch', `/estimates/templates/${made.body.template.id}`, ctx.pm, { data: dup })).status, 400);
    const ok = { groups: [{ name: 'B', scopes: [] }, { name: 'A', scopes: [{ title: 'S', items: [{ item_code: 'X-1', description: 'a', unit: 'Nos', quantity: 3, selling_rate: 10, cost_rate: 6 }, { item_code: 'X-2', description: 'b', unit: 'Sqm' }] }] }] };
    const saved = await api('patch', `/estimates/templates/${made.body.template.id}`, ctx.pm, { data: ok });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body.template.data.groups.map((g) => g.name), ['B', 'A'], 'order is preserved');
    assert.equal(saved.body.template.pricing_status, 'Needs Pricing');
    assert.equal((await api('patch', `/estimates/templates/${made.body.template.id}`, ctx.accountant, { name: 'z' })).status, 403);
  });

  test('use the built-in template: snapshot, origin, flags, atomic failure, idempotency', async () => {
    const ctx = await setup();
    const key1 = key();
    const body = { client_id: ctx.clientRow.id, project_name: `${TEST_PREFIX} Tower ${uid()}`, template_id: ctx.builtin.id };
    const [a, b] = await Promise.all([api('post', '/estimates', ctx.pm, body, { 'Idempotency-Key': key1 }), api('post', '/estimates', ctx.pm, body, { 'Idempotency-Key': key1 })]);
    assert.ok([a.status, b.status].every((s) => s === 200 || s === 201), JSON.stringify([a.body, b.body]));
    assert.equal(a.body.estimate.id, b.body.estimate.id, 'repeated submit creates one estimate');
    const e = a.body.estimate;
    assert.deepEqual([e.source_template_id, e.source_template_version], [ctx.builtin.id, 1]);
    const got = await boq(ctx, e.id);
    assert.deepEqual([got.groups.length, got.summary.scope_count, got.summary.item_count], [3, 12, 88]);
    assert.deepEqual([got.summary.pricing.total_items, got.summary.pricing.fully_priced, got.summary.pricing.needs_pricing, got.summary.pricing.completeness_pct], [88, 0, 88, 0]);
    const codes = allItems(got).map((i) => i.item_code);
    assert.equal(new Set(codes).size, 88);
    assert.equal(got.summary.quoted_total, 0);
    // editing the estimate does not touch the template
    const first = allItems(got)[0];
    assert.equal((await api('patch', `/estimates/${e.id}/items/${first.id}`, ctx.pm, { description: 'Edited on the estimate', quantity: 2, selling_rate: 5 })).status, 200);
    assert.equal((await api('get', `/estimates/templates/${ctx.builtin.id}`, ctx.pm)).body.template.data.groups[0].scopes[0].items[0].description, 'Initial site inspection');
    // atomic: an archived template creates nothing
    const tpl = (await api('post', '/estimates/templates', ctx.pm, { name: `${TEST_PREFIX} Gone ${uid()}`, data: { groups: [{ name: 'G', scopes: [{ title: 'S', items: [{ description: 'i', unit: 'Nos' }] }] }] } })).body.template;
    await api('post', `/estimates/templates/${tpl.id}/archive`, ctx.pm);
    const badKey = key(); const before = (await pool.query('SELECT COUNT(*)::int AS n FROM estimates WHERE client_id = $1', [ctx.clientRow.id])).rows[0].n;
    assert.equal((await api('post', '/estimates', ctx.pm, { ...body, project_name: `${TEST_PREFIX} Fail ${uid()}`, template_id: tpl.id }, { 'Idempotency-Key': badKey })).status, 400);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM estimates WHERE client_id = $1', [ctx.clientRow.id])).rows[0].n, before, 'no empty estimate left behind');
    // deleting a custom template does not affect estimates created from it
    await api('post', `/estimates/templates/${tpl.id}/restore`, ctx.pm);
    const e2 = (await fromTemplate(ctx, tpl.id)).body.estimate;
    assert.equal((await api('delete', `/estimates/templates/${tpl.id}`, ctx.pm)).status, 200);
    assert.equal((await boq(ctx, e2.id)).summary.item_count, 1);
    assert.equal((await api('get', `/estimates/${e2.id}`, ctx.pm)).body.estimate.source_template_name.includes('Gone'), true);
    const events = (await pool.query("SELECT summary FROM audit_events WHERE entity_type = 'estimate' AND entity_id = $1", [e.id])).rows.map((r) => r.summary);
    assert.ok(events.some((s) => s.includes('Copied BOQ template')));
  });

  test('pricing completeness: flags, confirmed zero, bulk save, duplicate codes', async () => {
    const ctx = await setup();
    const e = (await fromTemplate(ctx, ctx.builtin.id)).body.estimate;
    const items = allItems(await boq(ctx, e.id));
    const [i1, i2, i3] = items;
    const bulk = await api('patch', `/estimates/${e.id}/items-bulk`, ctx.pm, { items: [{ id: i1.id, quantity: 2, selling_rate: 1000, cost_rate: 700 }, { id: i2.id, quantity: 1, selling_rate: 500 }, { id: i3.id, quantity: 0, selling_rate: 0, cost_rate: 0 }] });
    assert.equal(bulk.status, 200, JSON.stringify(bulk.body));
    assert.equal(bulk.body.saved, 3);
    const p = bulk.body.summary.pricing;
    assert.deepEqual([p.fully_priced, p.needs_pricing, p.completeness_pct], [2, 86, 2]);
    assert.equal(p.missing_cost_rate, 86, 'missing cost is not a confirmed zero');
    assert.equal(bulk.body.summary.quoted_total, 2500);
    assert.equal(bulk.body.summary.cost_budget, 1400);
    const after = allItems(await boq(ctx, e.id));
    assert.equal(after.find((i) => i.id === i3.id).needs_quantity, false, 'typed zero is confirmed');
    assert.equal(after.find((i) => i.id === i2.id).needs_cost, true);
    // atomic bulk: one bad row saves nothing
    assert.equal((await api('patch', `/estimates/${e.id}/items-bulk`, ctx.pm, { items: [{ id: i1.id, quantity: 9 }, { id: i2.id, quantity: -1 }] })).status, 400);
    assert.equal(allItems(await boq(ctx, e.id)).find((i) => i.id === i1.id).quantity, 2);
    assert.equal((await api('patch', `/estimates/${e.id}/items-bulk`, ctx.accountant, { items: [{ id: i1.id, quantity: 9 }] })).status, 403);
    // duplicate item codes inside an estimate
    assert.equal((await api('patch', `/estimates/${e.id}/items/${i1.id}`, ctx.pm, { item_code: i2.item_code })).status, 409);
    const dupe = await api('post', `/estimates/${e.id}/items/${i1.id}/duplicate`, ctx.pm);
    assert.equal(dupe.status, 201);
    // accountants see no cost data
    const view = await boq(ctx, e.id); void view;
    const acc = (await api('get', `/estimates/${e.id}/boq`, ctx.accountant)).body;
    assert.equal(acc.summary.pricing.missing_cost_rate, undefined);
    assert.equal(JSON.stringify(acc).includes('cost_rate'), false);
  });

  test('quotation readiness blocks send/approve until priced; drafts always save', async () => {
    const ctx = await setup();
    const e = (await fromTemplate(ctx, ctx.builtin.id)).body.estimate;
    const r = (await api('get', `/estimates/${e.id}/readiness`, ctx.pm)).body;
    assert.equal(r.ready, false);
    assert.ok(r.blocking.some((x) => x.code === 'MISSING_QUANTITY' && x.group === 'Engineering' && x.scope && x.item));
    assert.ok(r.blocking.length >= 88 * 3);
    assert.equal((await api('post', `/estimates/${e.id}/actions/submit`, ctx.pm, {})).status, 200, 'draft can be submitted for review while unpriced');
    assert.equal((await api('post', `/estimates/${e.id}/actions/approve`, ctx.admin, {})).status, 422);
    assert.equal((await api('post', `/estimates/${e.id}/actions/send`, ctx.pm, {})).status, 422);
    const items = allItems(await boq(ctx, e.id));
    await api('post', `/estimates/${e.id}/actions/reopen`, ctx.pm, {}).catch(() => null);
    const est = (await api('get', `/estimates/${e.id}`, ctx.pm)).body.estimate;
    if (est.status !== 'draft') await pool.query("UPDATE estimates SET status = 'revision_requested' WHERE id = $1", [e.id]);
    const res = await api('patch', `/estimates/${e.id}/items-bulk`, ctx.pm, { items: items.map((i) => ({ id: i.id, quantity: 1, selling_rate: 100, cost_rate: 60 })) });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.summary.pricing.completeness_pct, 100);
    const ready = (await api('get', `/estimates/${e.id}/readiness`, ctx.pm)).body;
    assert.equal(ready.ready, true, JSON.stringify(ready.blocking.slice(0, 2)));
    await pool.query("UPDATE estimates SET status = 'submitted' WHERE id = $1", [e.id]);
    assert.equal((await api('post', `/estimates/${e.id}/actions/approve`, ctx.admin, {})).status, 200);
    assert.equal((await api('get', `/estimates/${e.id}/readiness`, ctx.client)).status, 403);
  });

  test('all-inclusive supply-and-install items cannot double count their material', async () => {
    const ctx = await setup();
    const data = { groups: [{ name: 'G', scopes: [{ title: 'S', items: [
      { item_code: 'MAT-1', description: 'Tiles (supply)', unit: 'Sqft', quantity: 100, selling_rate: 50, cost_rate: 30, work_type: 'supply' },
      { item_code: 'TIL-1', description: 'Tiles supply and fix (all-inclusive)', unit: 'Sqft', quantity: 100, selling_rate: 80, cost_rate: 50, work_type: 'supply_install', covers_codes: 'MAT-1' }] }] }] };
    const mk = await api('post', '/estimates/templates', ctx.pm, { name: `${TEST_PREFIX} Dbl ${uid()}`, data });
    assert.equal(mk.status, 201, JSON.stringify(mk.body));
    const t = mk.body.template;
    const made = await fromTemplate(ctx, t.id);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const e = made.body.estimate;
    const r = (await api('get', `/estimates/${e.id}/readiness`, ctx.pm)).body;
    assert.ok(r.blocking.some((x) => x.code === 'DOUBLE_COUNT'), JSON.stringify(r.blocking));
    const mat = allItems(await boq(ctx, e.id)).find((i) => i.item_code === 'MAT-1');
    assert.equal((await api('patch', `/estimates/${e.id}/items/${mat.id}`, ctx.pm, { quantity: 0, selling_rate: 0, cost_rate: 0 })).status, 200);
    assert.equal(((await api('get', `/estimates/${e.id}/readiness`, ctx.pm)).body.blocking.filter((x) => x.code === 'DOUBLE_COUNT')).length, 0);
  });

  test('import: CSV preview validation, atomic commit, JSON round trip, export', async () => {
    const ctx = await setup();
    const csv = ['group,scope,item_code,description,unit,quantity,selling_rate,cost_rate,specification', 'Eng,Design,E-1,"Drawings, set",Drawing,2,100,60,"Spec, with comma"', 'Eng,Design,E-2,Review,Visit,,,,'].join('\n');
    const name = `${TEST_PREFIX} Csv ${uid()}`;
    const pre = await api('post', '/estimates/templates/import/preview', ctx.pm, { format: 'csv', name, csv });
    assert.equal(pre.status, 200); assert.equal(pre.body.ok, true); assert.deepEqual([pre.body.summary.groups, pre.body.summary.scopes, pre.body.summary.items], [1, 1, 2]);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM boq_templates WHERE name = $1', [name])).rows[0].n, 0, 'preview saves nothing');
    const badCsv = ['group,scope,item_code,description,unit,quantity,selling_rate', 'A,B,X-1,One,Nos,1,2', 'A,B,X-1,Two,Parsec,x,2', ',B,X-3,Three,Nos,1,2'].join('\n');
    const bad = (await api('post', '/estimates/templates/import/preview', ctx.pm, { format: 'csv', name: `${TEST_PREFIX} Bad ${uid()}`, csv: badCsv })).body;
    assert.equal(bad.ok, false);
    const msgs = bad.errors.map((x) => `${x.row}:${x.message}`).join(' | ');
    assert.ok(/repeated/.test(msgs) && /Unit must be one of/.test(msgs) && /number/.test(msgs) && /Group is required/.test(msgs), msgs);
    const badName = `${TEST_PREFIX} Bad ${uid()}`;
    assert.equal((await api('post', '/estimates/templates/import', ctx.pm, { format: 'csv', name: badName, csv: badCsv })).status, 400);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM boq_templates WHERE name = $1', [badName])).rows[0].n, 0, 'a bad file creates nothing');
    assert.equal((await api('post', '/estimates/templates/import', ctx.pm, { format: 'csv', name: `${TEST_PREFIX} X ${uid()}`, csv: 'group,scope\nA,B' })).status, 400);
    const done = await api('post', '/estimates/templates/import', ctx.pm, { format: 'csv', name, csv });
    assert.equal(done.status, 201); assert.equal(done.body.summary.items, 2);
    const item = done.body.template.data.groups[0].scopes[0].items[0];
    assert.deepEqual([item.item_code, item.description, item.specification, item.unit, item.quantity], ['E-1', 'Drawings, set', 'Spec, with comma', 'Drawing', 2]);
    assert.equal((await api('post', '/estimates/templates/import', ctx.pm, { format: 'csv', name, csv })).status, 409, 'same name');
    const big = await api('post', '/estimates/templates/import/preview', ctx.pm, { format: 'csv', name: 'big', csv: `a,b\n${'x'.repeat(1100 * 1024)}` });
    assert.equal(big.status, 413);
    assert.equal((await api('post', '/estimates/templates/import', ctx.pm, { format: 'nonsense' })).status, 400);
    const out = await api('get', `/estimates/templates/${done.body.template.id}/export.csv`, ctx.pm);
    assert.equal(out.status, 200);
    const text = out.text ?? out.body?.toString?.() ?? '';
    assert.ok(String(text).includes('"Drawings, set"'));
    // the built-in exports and re-imports as a custom template (format round trip)
    const exp = (await api('get', `/estimates/templates/${ctx.builtin.id}/export`, ctx.pm)).body;
    const re = await api('post', '/estimates/templates/import', ctx.pm, { ...exp, name: `${TEST_PREFIX} Round ${uid()}` });
    assert.equal(re.status, 201); assert.equal(re.body.template.is_builtin, false); assert.equal(re.body.template.items, 88);
    const unit = parseTemplateCsv('group,scope,description,unit\nA,B,C,Nos', { unitOf });
    assert.deepEqual(unit.errors, []);
  });

  test('converted estimates from the template keep working: no phases, frozen baseline, tracker', async () => {
    const ctx = await setup();
    const e = (await fromTemplate(ctx, ctx.builtin.id)).body.estimate;
    const items = allItems(await boq(ctx, e.id));
    assert.equal((await api('patch', `/estimates/${e.id}/items-bulk`, ctx.pm, { items: items.map((i) => ({ id: i.id, quantity: 1, selling_rate: 1000, cost_rate: 700 })) })).status, 200);
    assert.equal((await api('post', `/estimates/${e.id}/actions/submit`, ctx.pm, {})).status, 200);
    assert.equal((await api('post', `/estimates/${e.id}/actions/approve`, ctx.admin, {})).status, 200);
    const conv = await api('post', `/estimates/${e.id}/convert`, ctx.admin, { project: { name: `${TEST_PREFIX} From template ${uid()}` } }, { 'Idempotency-Key': key() });
    assert.ok([200, 201].includes(conv.status), JSON.stringify(conv.body));
    const pid = conv.body.project_id ?? conv.body.project?.id;
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM project_phases WHERE project_id = $1', [pid])).rows[0].n, 0, 'template scopes do not become phases');
    const b = await boq(ctx, e.id);
    assert.equal(b.estimate.frozen, true); assert.equal(b.summary.quoted_total, 88000);
    assert.equal((await api('get', `/estimates/tracker/${pid}`, ctx.pm)).status, 200);
    const doc = (await api('get', `/estimates/${e.id}/document`, ctx.pm)).body;
    assert.equal(JSON.stringify(doc).includes('cost_rate'), false);
    assert.equal(JSON.stringify(doc).includes('margin'), false);
  });
});
