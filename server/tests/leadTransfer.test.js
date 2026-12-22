import './setup.js';
import assert from 'node:assert/strict';
import { after, afterEach, describe, test } from 'node:test';
import request from 'supertest';
import app from '../app.js';
import { setTransport } from '../config/email.js';
import pool, { closePool } from '../config/db.js';
import { bearer, cleanup, createUser, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeLead } from './leadHelpers.js';
import { enquiryBody, fakeTransport, settle, submit } from './enquiryHelpers.js';
import { safeCell, parseCsv } from '../services/leadTransferService.js';

const reset = () => pool.query('UPDATE web_enquiry_settings SET enabled = TRUE, heading = NULL, link_key = NULL, link_key_generated_at = NULL WHERE id = 1');
after(async () => { await settle(); await reset(); await cleanup(); await closePool(); });
afterEach(async () => { await settle(); setTransport(null); await reset(); });

const upload = (user, csv, { commit = false, name = 'leads.csv' } = {}) =>
  request(app).post('/api/leads/import').set(bearer(user)).field('commit', String(commit)).attach('file', Buffer.from(csv), name);

let n = 0;
const uniq = () => `${TEST_PREFIX} imp ${process.pid}-${(n += 1)}`;
const phone = () => `9${String(Date.now()).slice(-6)}${String((n += 1) % 1000).padStart(3, '0')}`;

describe('CSV helpers', () => {
  test('safeCell neutralises formulas and quotes specials', () => {
    assert.equal(safeCell('=1+1'), "'=1+1");
    assert.equal(safeCell('+cmd'), "'+cmd");
    assert.equal(safeCell('@x'), "'@x");
    assert.equal(safeCell('-5'), "'-5");
    assert.equal(safeCell('a,b'), '"a,b"');
    assert.equal(safeCell('say "hi"'), '"say ""hi"""');
    assert.equal(safeCell(null), '');
  });
  test('parseCsv handles quotes, newlines in fields, CRLF and BOM', () => {
    const rows = parseCsv('\uFEFFa,b\r\n"x,1","line1\nline2"\r\n\r\n');
    assert.deepEqual(rows, [['a', 'b'], ['x,1', 'line1\nline2']]);
  });
});

describe('lead CSV import / export (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('template downloads; unauthenticated and external roles are refused', async () => {
    const admin = await createUser({ role: 'admin' });
    const res = await api('get', '/leads/import/template', admin);
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/csv/);
    assert.match(res.text, /Name,Phone,Email/);
    assert.equal((await request(app).get('/api/leads/import/template')).status, 401);
    const client = await createUser({ role: 'client' });
    assert.equal((await api('get', '/leads/export', client)).status, 403);
    assert.equal((await upload(client, 'Name,Phone\nA,9876543210')).status, 403);
  });

  test('preview writes nothing; commit imports valid rows, skips duplicates and invalid rows, never overwrites', async () => {
    const admin = await createUser({ role: 'admin' });
    const existing = await makeLead(admin, { phone: '9123456780', budget: 111 });
    const a = uniq(); const b = uniq(); const p1 = phone(); const p2 = phone();
    const csv = ['Name,Phone,Email,Budget,Source,Priority',
      `${a},${p1},,500000,Referral,High`,
      `${b},${p2},,abc,Referral,High`,
      `${uniq()},9123456780,,100,Walk-in,Low`,
      `${uniq()},,,100,Walk-in,Low`,
      `${a} dup,${p1},,10,Walk-in,Low`,
      `${uniq()},${phone()},,0,Nowhere,Low`].join('\n');
    const before = (await pool.query("SELECT COUNT(*)::int n FROM leads WHERE name LIKE $1", [`${TEST_PREFIX}%`])).rows[0].n;
    const prev = await upload(admin, csv);
    assert.equal(prev.status, 200);
    assert.equal(prev.body.dry_run, true);
    assert.deepEqual(prev.body.summary, { total: 6, valid: 1, duplicates: 2, invalid: 3 });
    assert.equal((await pool.query("SELECT COUNT(*)::int n FROM leads WHERE name LIKE $1", [`${TEST_PREFIX}%`])).rows[0].n, before, 'preview is a dry run');

    const done = await upload(admin, csv, { commit: true });
    assert.equal(done.status, 201);
    assert.equal(done.body.summary.imported, 1);
    const rows = (await pool.query('SELECT * FROM leads WHERE name = $1', [a])).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].stage, 'new'); assert.equal(rows[0].source, 'Referral'); assert.equal(rows[0].priority, 'High');
    assert.equal(Number(rows[0].budget), 500000);
    const act = (await api('get', `/leads/${rows[0].id}/activities`, admin)).body.activities;
    assert.equal(act[0].event_type, 'created');
    assert.match(act[0].notes, /imported from CSV/);
    const again = (await pool.query('SELECT budget FROM leads WHERE id = $1', [existing.id])).rows[0];
    assert.equal(Number(again.budget), 111, 'existing lead untouched');

    const rerun = await upload(admin, csv, { commit: true });
    assert.equal(rerun.body.summary.imported, 0, 're-importing the same file creates nothing');
  });

  test('rejects wrong file type, missing columns, too many rows and unclosed quotes', async () => {
    const admin = await createUser({ role: 'admin' });
    assert.equal((await upload(admin, 'Name,Phone\nA,9876543210', { name: 'x.txt' })).status, 400);
    assert.equal((await upload(admin, 'Company\nA')).status, 400);
    assert.equal((await upload(admin, 'Name,Phone\n"A,9876543210')).status, 400);
    assert.equal((await upload(admin, 'Name,Phone')).status, 400);
    const big = `Name,Phone\n${Array.from({ length: 2001 }, (_, i) => `x${i},9${String(10000000 + i)}`).join('\n')}`;
    assert.equal((await upload(admin, big)).status, 400);
    assert.equal((await request(app).post('/api/leads/import').set(bearer(admin)).field('commit', 'true')).status, 400);
  });

  test('export honours filters and neutralises formulas', async () => {
    const admin = await createUser({ role: 'admin' });
    const evil = await makeLead(admin, { company: '=HYPERLINK("x")', priority: 'Low' });
    await makeLead(admin, { priority: 'High' });
    const res = await api('get', `/leads/export?priority=Low&search=${encodeURIComponent(evil.name)}`, admin);
    assert.equal(res.status, 200);
    assert.match(res.headers['content-disposition'], /attachment; filename="leads-/);
    const lines = parseCsv(res.text);
    assert.equal(lines.length, 2, 'header + the one filtered lead');
    assert.ok(lines[1][2].startsWith("'="), 'formula prefixed with an apostrophe');
    assert.equal(res.headers['x-export-count'], '1');
    // a bad filter is rejected like the list endpoint
    assert.equal((await api('get', '/leads/export?stage=bogus', admin)).status, 400);
  });
});

describe('web enquiry form settings (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  test('default is open, existing link works, public config exposes only heading/state', async () => {
    const res = await request(app).get('/api/public/enquiries/config');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { valid: true, enabled: true, heading: null });
    fakeTransport();
    assert.equal((await submit(enquiryBody())).status, 201);
  });

  test('disable blocks submissions without creating leads; re-enable restores', async () => {
    const admin = await createUser({ role: 'admin' });
    const off = await api('patch', '/leads/web-enquiry-settings', admin, { enabled: false });
    assert.equal(off.status, 200);
    const body = enquiryBody();
    const blocked = await submit(body);
    assert.equal(blocked.status, 403);
    assert.equal((await pool.query('SELECT COUNT(*)::int n FROM leads WHERE name = $1', [body.fullName])).rows[0].n, 0);
    assert.equal((await request(app).get('/api/public/enquiries/config')).body.enabled, false);
    await api('patch', '/leads/web-enquiry-settings', admin, { enabled: true });
    fakeTransport();
    assert.equal((await submit(body)).status, 201);
  });

  test('heading is validated and shown on the public config', async () => {
    const admin = await createUser({ role: 'admin' });
    assert.equal((await api('patch', '/leads/web-enquiry-settings', admin, { heading: 'x'.repeat(121) })).status, 400);
    assert.equal((await api('patch', '/leads/web-enquiry-settings', admin, { heading: 5 })).status, 400);
    assert.equal((await api('patch', '/leads/web-enquiry-settings', admin, {})).status, 400);
    assert.equal((await api('patch', '/leads/web-enquiry-settings', admin, { heading: '  Build with us  ' })).status, 200);
    assert.equal((await request(app).get('/api/public/enquiries/config')).body.heading, 'Build with us');
  });

  test('regenerating the link invalidates the old link and the key-less form', async () => {
    const admin = await createUser({ role: 'admin' });
    const res = await api('post', '/leads/web-enquiry-settings/regenerate-link', admin);
    assert.equal(res.status, 200);
    const key = res.body.settings.link_key;
    assert.ok(key && key.length >= 30);
    assert.equal((await submit(enquiryBody())).status, 403, 'old (key-less) link no longer works');
    assert.equal((await request(app).get('/api/public/enquiries/config?k=wrong')).body.valid, false);
    assert.equal((await request(app).get(`/api/public/enquiries/config?k=${key}`)).body.valid, true);
    fakeTransport();
    const ok = await request(app).post(`/api/public/enquiries?k=${key}`).send(enquiryBody());
    assert.equal(ok.status, 201);
    const second = (await api('post', '/leads/web-enquiry-settings/regenerate-link', admin)).body.settings.link_key;
    assert.notEqual(second, key);
    assert.equal((await request(app).post(`/api/public/enquiries?k=${key}`).send(enquiryBody())).status, 403);
  });

  test('only admin / project manager may change; other staff may read; external roles refused', async () => {
    const eng = await createUser({ role: 'site_engineer' });
    const pm = await createUser({ role: 'project_manager' });
    const client = await createUser({ role: 'client' });
    assert.equal((await api('get', '/leads/web-enquiry-settings', eng)).status, 200);
    assert.equal((await api('patch', '/leads/web-enquiry-settings', eng, { enabled: false })).status, 403);
    assert.equal((await api('post', '/leads/web-enquiry-settings/regenerate-link', eng)).status, 403);
    assert.equal((await api('patch', '/leads/web-enquiry-settings', pm, { heading: 'PM' })).status, 200);
    assert.equal((await api('get', '/leads/web-enquiry-settings', client)).status, 403);
    assert.equal((await request(app).patch('/api/leads/web-enquiry-settings').send({ enabled: false })).status, 401);
  });
});
