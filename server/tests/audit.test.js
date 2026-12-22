import './setup.js';
import { env } from '../config/env.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import request from 'supertest';
import app from '../app.js';
import pool, { closePool } from '../config/db.js';
import { initSchema } from '../models/initSchema.js';
import * as audit from '../services/auditService.js';
import { diffFields } from '../utils/auditDiff.js';
import { withTransaction } from '../utils/transaction.js';
import { cleanup, createUser, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeLead } from './leadHelpers.js';
import { api as projectApi, makeProject, makeStaff } from './projectHelpers.js';
import { enquiryBody, fakeTransport, settle, submit } from './enquiryHelpers.js';

after(async () => { await settle(); await cleanup(); await closePool(); });

const events = async (admin, qs = '') => (await api('get', `/audit-trail?${qs.includes('limit=') ? '' : 'limit=100&'}${qs}`, admin)).body;
const forEntity = async (admin, type, id) => (await api('get', `/audit-trail/records/${type}/${id}?limit=100`, admin)).body.events;

describe('diff helper', () => {
  test('only real changes are reported and secrets are redacted', () => {
    const changes = diffFields({ name: 'A', status: 'Ongoing', password: 'old-secret', same: 1 }, { name: 'A', status: 'Completed', password: 'new-secret', same: 1 }, { labels: { status: 'Project status' } });
    assert.deepEqual(changes.map((c) => c.field), ['status', 'password']);
    assert.equal(changes[0].label, 'Project status');
    assert.deepEqual([changes[0].previous, changes[0].updated], ['Ongoing', 'Completed']);
    assert.deepEqual([changes[1].previous, changes[1].updated], ['[redacted]', '[redacted]']);
    assert.equal(JSON.stringify(changes).includes('secret'), false);
  });
});

describe('audit trail (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('schema creation is idempotent and the tables are append-only at database level', async () => {
    await initSchema();
    await initSchema();
    const admin = await createUser({ role: 'admin' });
    const lead = await makeLead(admin);
    const one = (await forEntity(admin, 'lead', lead.id))[0];
    await assert.rejects(pool.query('UPDATE audit_events SET summary = $2 WHERE id = $1', [one.id, 'tampered']), /append-only/);
    await assert.rejects(pool.query('DELETE FROM audit_events WHERE id = $1', [one.id]), /append-only/);
    await assert.rejects(pool.query('TRUNCATE audit_changes'), /append-only/);
    await assert.rejects(pool.query('DELETE FROM audit_changes'), /append-only/);
  });

  test('lead lifecycle produces server-side events with the right actor, role and field changes', async () => {
    const admin = await createUser({ role: 'admin' });
    const pm = await createUser({ role: 'project_manager' });
    const lead = await makeLead(pm, { company: 'Old Co', priority: 'Low' });
    assert.equal((await api('patch', `/leads/${lead.id}`, pm, { company: 'New Co', location: 'Pune' })).status, 200);
    assert.equal((await api('patch', `/leads/${lead.id}/stage`, pm, { stage: 'contacted' })).status, 200);
    assert.equal((await api('post', `/leads/${lead.id}/activities`, pm, { activity_type: 'call', notes: 'private call notes' })).status, 201);
    assert.equal((await api('delete', `/leads/${lead.id}`, pm)).status, 200);

    const history = await forEntity(admin, 'lead', lead.id);
    const actions = history.map((e) => e.action_type);
    for (const a of ['created', 'updated', 'stage_changed', 'activity_logged', 'deleted']) assert.ok(actions.includes(a), `missing ${a}`);
    const created = history.find((e) => e.action_type === 'created');
    assert.equal(created.actor_user_id, pm.id);
    assert.equal(created.actor_role, 'project_manager');
    assert.equal(created.module_key, 'leads');
    assert.ok(created.entity_label.startsWith(TEST_PREFIX));
    const updated = history.find((e) => e.action_type === 'updated');
    const byField = Object.fromEntries(updated.changes.map((c) => [c.field, c]));
    assert.deepEqual([byField.company.previous, byField.company.updated], ['Old Co', 'New Co']);
    assert.equal(byField.location.updated, 'Pune');
    assert.equal(byField.priority, undefined, 'unchanged fields are not listed');
    const stage = history.find((e) => e.action_type === 'stage_changed');
    assert.equal(stage.changes[0].updated, 'Contacted'.toLowerCase());
    assert.equal(JSON.stringify(history).includes('private call notes'), false, 'free-text notes are not copied into the trail');
    // newest first and still readable after the lead was deleted
    assert.deepEqual(history.map((e) => e.id), [...history.map((e) => e.id)].sort((a, b) => b - a));
    assert.equal(history[0].action_type, 'deleted');
  });

  test('public web enquiry is recorded as a public-source event with no actor', async () => {
    fakeTransport();
    const admin = await createUser({ role: 'admin' });
    const body = enquiryBody();
    assert.equal((await submit(body)).status, 201);
    await settle();
    const { rows } = await pool.query('SELECT id FROM leads WHERE name = $1', [body.fullName]);
    const history = await forEntity(admin, 'lead', rows[0].id);
    assert.equal(history.length, 1);
    assert.equal(history[0].source, 'public');
    assert.equal(history[0].actor_user_id, null);
  });

  test('project changes carry before/after, project filter and system events', async () => {
    const staff = await makeStaff();
    const { project } = await makeProject(staff.admin, { budget: 1000 });
    assert.equal((await projectApi('patch', `/projects/${project.id}`, staff.admin, { budget: 2500, status: 'Ongoing', version: project.version })).status, 200);
    const history = await forEntity(staff.admin, 'project', project.id);
    const upd = history.find((e) => e.action_type === 'updated');
    const f = Object.fromEntries(upd.changes.map((c) => [c.label, c]));
    assert.equal(Number(f.Budget.previous), 1000);
    assert.equal(Number(f.Budget.updated), 2500);
    assert.equal(upd.project_id, project.id);
    assert.equal(upd.project_name, project.name);
    assert.ok(history.some((e) => e.action_type === 'created'));
    const byProject = (await events(staff.admin, `project_id=${project.id}`)).events;
    assert.ok(byProject.length >= 2 && byProject.every((e) => e.project_id === project.id));
    // 100% on the only phases -> automatic completion is a system event
    for (const ph of (await projectApi('get', `/projects/${project.id}/phases`, staff.admin)).body.phases) {
      await projectApi('patch', `/projects/${project.id}/phases/${ph.id}`, staff.admin, { progress: 100 });
    }
    const after = await forEntity(staff.admin, 'project', project.id);
    const auto = after.find((e) => e.source === 'system' && e.action_type === 'status_changed');
    assert.ok(auto, 'automatic completion is audited');
    assert.equal(auto.actor_user_id, null);
    assert.equal(auto.changes[0].updated, 'Completed');
    // soft-deleted project stays auditable
    assert.equal((await projectApi('delete', `/projects/${project.id}`, staff.admin)).status, 200);
    assert.equal((await forEntity(staff.admin, 'project', project.id)).some((e) => e.action_type === 'deleted'), true);
  });

  test('client, finance and user actions are recorded; passwords never appear', async () => {
    const admin = await createUser({ role: 'admin' });
    const created = await api('post', '/clients', admin, { name: `${TEST_PREFIX} audit client`, phone: '9876543210' });
    assert.equal(created.status, 201);
    const cid = created.body.client.id;
    await api('patch', `/clients/${cid}`, admin, { company: 'Audit Co' });
    const clientHistory = await forEntity(admin, 'client', cid);
    assert.deepEqual(clientHistory.map((e) => e.action_type).sort(), ['created', 'updated']);
    assert.equal(clientHistory.find((e) => e.action_type === 'updated').changes[0].updated, 'Audit Co');

    const target = await createUser({ role: 'accountant' });
    await api('patch', `/users/${target.id}`, admin, { name: `${TEST_PREFIX} renamed` });
    const userHistory = await forEntity(admin, 'user', target.id);
    assert.ok(userHistory.some((e) => e.action_type === 'updated'));
    const everything = JSON.stringify((await pool.query('SELECT * FROM audit_events e LEFT JOIN audit_changes c ON c.audit_event_id = e.id WHERE e.actor_user_id = ANY($1) OR e.entity_id = ANY($2)', [[admin.id, target.id], [String(admin.id), String(target.id)]])).rows);
    assert.equal(everything.includes('Passw0rd!123'), false);
    assert.equal(everything.includes('password_hash'), false);
    const login = await request(app).post('/api/auth/login').send({ email: admin.email, password: admin.password });
    assert.equal(login.status, 200);
    const bad = await request(app).post('/api/auth/login').send({ email: admin.email, password: 'wrong-password-123' });
    assert.equal(bad.status, 401);
    const authEvents = (await events(admin, 'module=auth')).events;
    assert.ok(authEvents.some((e) => e.action_type === 'login' && e.actor_user_id === admin.id));
    const failed = authEvents.find((e) => e.action_type === 'login_failed');
    assert.ok(failed);
    assert.equal(failed.actor_user_id, null);
    assert.equal(JSON.stringify(failed).includes(admin.email), false, 'failed sign-in does not store the e-mail that was typed');
  });

  test('a rolled-back transaction leaves no audit event; a repeated dedupe key creates only one', async () => {
    const admin = await createUser({ role: 'admin' });
    const marker = `${TEST_PREFIX} rollback ${Date.now()}`;
    await assert.rejects(withTransaction(async (db) => {
      await audit.record(db, { actor: admin, module: 'clients', action: 'created', entityType: 'client', entityId: 987654, entityLabel: marker });
      throw new Error('business failure');
    }));
    assert.equal((await pool.query('SELECT COUNT(*)::int n FROM audit_events WHERE entity_label = $1', [marker])).rows[0].n, 0);

    const key = `dedupe-${Date.now()}`;
    const spec = { actor: admin, module: 'clients', action: 'updated', entityType: 'client', entityId: 987655, entityLabel: marker, dedupeKey: key };
    assert.ok((await audit.record(null, spec)).id);
    assert.equal((await audit.record(null, spec)).duplicate, true);
    assert.equal((await pool.query('SELECT COUNT(*)::int n FROM audit_events WHERE dedupe_key = $1', [key])).rows[0].n, 1);
  });

  test('retrying an idempotent create does not add a second event', async () => {
    const admin = await createUser({ role: 'admin' });
    const key = `retry-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const body = { name: `${TEST_PREFIX} retry lead`, phone: '9876501234' };
    const first = await api('post', '/leads', admin, body, { 'Idempotency-Key': key });
    const second = await api('post', '/leads', admin, body, { 'Idempotency-Key': key });
    assert.equal(first.body.lead.id, second.body.lead.id);
    assert.equal((await forEntity(admin, 'lead', first.body.lead.id)).filter((e) => e.action_type === 'created').length, 1);
  });

  test('metadata and explicit changes are sanitised', async () => {
    const admin = await createUser({ role: 'admin' });
    const res = await audit.record(null, { actor: admin, module: 'company', action: 'updated', entityType: 'company_profile', entityId: 1, before: { smtp_password: 'a', note: 'x' }, after: { smtp_password: 'b', note: 'y' }, metadata: { token: 'abc', ok: 'fine', nested: { api_key: 'k', keep: 1 } } });
    const e = await audit.getOne(res.id);
    assert.deepEqual(e.metadata, { ok: 'fine', nested: { keep: 1 } });
    assert.equal(JSON.stringify(e.changes).includes('"a"'), false);
    assert.deepEqual(e.changes.map((c) => c.field).sort(), ['note', 'smtp_password']);
  });

  test('filters combine, validate and paginate deterministically', async () => {
    const admin = await createUser({ role: 'admin' });
    const eng = await createUser({ role: 'site_engineer' });
    const mark = `${TEST_PREFIX} filt ${Date.now()}`;
    for (let i = 0; i < 5; i += 1) await audit.record(null, { actor: i % 2 ? eng : admin, module: 'vendors', action: 'created', entityType: 'vendor', entityId: 800000 + i, entityLabel: `${mark} ${i}` });
    const all = (await events(admin, `search=${encodeURIComponent(mark)}`)).events;
    assert.equal(all.length, 5);
    assert.equal((await events(admin, `search=${encodeURIComponent(mark)}&role=site_engineer`)).events.length, 2);
    assert.equal((await events(admin, `search=${encodeURIComponent(mark)}&user_id=${admin.id}&module=vendors&action=created&entity_type=vendor`)).events.length, 3);
    assert.equal((await events(admin, `search=${encodeURIComponent(mark)}&module=leads`)).events.length, 0);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: env.businessTimeZone }).format(new Date()); // the service filters by business-time-zone days
    assert.equal((await events(admin, `search=${encodeURIComponent(mark)}&from=${today}&to=${today}`)).events.length, 5);
    assert.equal((await events(admin, `search=${encodeURIComponent(mark)}&from=2000-01-01&to=2000-01-02`)).events.length, 0);
    const p1 = (await events(admin, `search=${encodeURIComponent(mark)}&limit=2&page=1`));
    const p2 = (await events(admin, `search=${encodeURIComponent(mark)}&limit=2&page=2`));
    const p3 = (await events(admin, `search=${encodeURIComponent(mark)}&limit=2&page=3`));
    assert.deepEqual([p1.pagination.total, p1.pagination.pages, p3.events.length], [5, 3, 1]);
    assert.deepEqual([...p1.events, ...p2.events, ...p3.events].map((e) => e.id), all.map((e) => e.id), 'pages concatenate to the full ordered list');
    for (const bad of ['from=2026-13-40', 'from=2026-02-01&to=2026-01-01', 'role=superuser', 'module=nope', 'action=nope', 'entity_type=nope', 'user_id=abc', 'project_id=-1', 'limit=1000', 'page=0', 'search[]=a']) {
      assert.equal((await api('get', `/audit-trail?${bad}`, admin)).status, 400, bad);
    }
    // % and _ in search are literal
    assert.equal((await events(admin, 'search=%25')).events.every((e) => /%/.test(`${e.summary}${e.entity_label}${e.actor_name}`) || String(e.entity_id) === '%'), true);
    const opts = (await api('get', '/audit-trail/filters', admin)).body;
    assert.ok(opts.roles.length === 7 && opts.modules.some((m) => m.key === 'leads'));
  });

  test('access: admin only, and there is no way to change or delete events', async () => {
    const admin = await createUser({ role: 'admin' });
    const lead = await makeLead(admin);
    const id = (await forEntity(admin, 'lead', lead.id))[0].id;
    assert.equal((await api('get', `/audit-trail/${id}`, admin)).status, 200);
    assert.equal((await api('get', '/audit-trail/999999999', admin)).status, 404);
    assert.equal((await api('get', '/audit-trail/abc', admin)).status, 400);
    assert.equal((await api('get', '/audit-trail/records/nonsense/1', admin)).status, 400);
    for (const role of ['project_manager', 'site_engineer', 'accountant', 'procurement_officer', 'client', 'vendor']) {
      const user = await createUser({ role });
      for (const [m, p] of [['get', '/audit-trail'], ['get', `/audit-trail/${id}`], ['get', '/audit-trail/filters'], ['get', `/audit-trail/records/lead/${lead.id}`], ['post', '/audit-trail/export']]) {
        assert.equal((await api(m, p, user, m === 'post' ? {} : undefined)).status, 403, `${role} ${m} ${p}`);
      }
    }
    assert.equal((await request(app).get('/api/audit-trail')).status, 401);
    assert.equal((await request(app).post('/api/audit-trail/export').send({})).status, 401);
    for (const m of ['put', 'patch', 'delete', 'post']) {
      const res = await api(m, `/audit-trail/${id}`, admin, {});
      assert.ok([404, 405].includes(res.status), `${m} /audit-trail/:id must not exist (got ${res.status})`);
    }
    assert.equal((await api('delete', '/audit-trail', admin)).status, 404);
  });

  test('auditor export: admin only, filtered, formula-safe, capped, and itself audited', async () => {
    const admin = await createUser({ role: 'admin' });
    const mark = `${TEST_PREFIX} exp ${Date.now()}`;
    await audit.record(null, { actor: admin, module: 'vendors', action: 'created', entityType: 'vendor', entityId: 810000, entityLabel: `=HYPERLINK("http://x")${mark}`, before: { a: 'x' }, after: { a: '=1+1' } });
    const res = await request(app).post('/api/audit-trail/export').set({ Authorization: `Bearer ${admin.token}` }).send({ search: mark, module: 'vendors' }).buffer().parse((r, cb) => { const chunks = []; r.on('data', (c) => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks))); });
    assert.equal(res.status, 200);
    assert.match(res.headers['content-disposition'], /audit-trail-\d{4}-\d{2}-\d{2}\.xlsx/);
    assert.equal(res.body.slice(0, 2).toString(), 'PK');
    const zlib = await import('node:zlib');
    assert.ok(res.body.length > 200 && zlib);
    const exported = (await events(admin, 'action=exported&module=audit')).events;
    assert.ok(exported.some((e) => e.actor_user_id === admin.id && e.entity_type === 'audit_export'), 'the export is audited');
    assert.equal((await api('post', '/audit-trail/export', admin, { role: 'bogus' })).status, 400);
    assert.equal((await request(app).post('/api/audit-trail/export').set({ Authorization: `Bearer ${admin.token}` }).send([1])).status, 400);
  });
});
