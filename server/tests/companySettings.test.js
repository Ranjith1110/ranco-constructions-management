import './setup.js';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import request from 'supertest';
import { after, describe, test } from 'node:test';
import app from '../app.js';
import pool, { closePool } from '../config/db.js';
import { initSchema } from '../models/initSchema.js';
import { bearer, cleanup, pdfText, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';
import { company as COMPANY, financeSetup, issued } from './financeHelpers.js';

const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAwADADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDEooru/DXh7Sb7Qba5urTzJn3bm8xxnDEDgH0FerUqKmrs4YQcnZHCUV6f/wAInoX/AD4/+RX/APiqP+ET0L/nx/8AIr//ABVY/WodmaewkeYUV3fiXw9pNjoNzc2tp5cybdreY5xlgDwT6GuEranUVRXRnODi7MK9P8Hf8ivZ/wDA/wD0Nq8wr0/wd/yK9n/wP/0NqxxXwL1NKHxG1RRRXAdRi+Mf+RXvP+Af+hrXmFen+Mf+RXvP+Af+hrXmFd+F+B+py1/iCu78NeIdJsdBtra6u/LmTduXy3OMsSOQPQ1wlFbVKaqKzM4TcXdHp/8Awlmhf8/3/kJ//iaP+Es0L/n+/wDIT/8AxNeYUVj9Vh3Zp7eR3fiXxDpN9oNzbWt35kz7dq+W4zhgTyR6CuEooranTVNWRnObk7s//9k=', 'base64');
const pdfParse = (r, cb) => { const c = []; r.on('data', (x) => c.push(x)); r.on('end', () => cb(null, Buffer.concat(c))); };

/** A real PNG built in the test: colorType 6 is RGBA, 2 RGB, 0 grey. */
function png({ width = 64, height = 40, colorType = 6, interlace = 0, depth = 8, corruptCrc = false, truncate = false } = {}) {
  const channels = { 0: 1, 2: 3, 6: 4 }[colorType];
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * channels);
    for (let x = 0; x < width * channels; x += 1) row[1 + x] = (x * 7 + y * 3) & 0xff;
    rows.push(row);
  }
  const chunk = (type, body) => {
    const t = Buffer.from(type, 'latin1');
    const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE((zlib.crc32(Buffer.concat([t, body])) ^ (corruptCrc && type === 'IDAT' ? 1 : 0)) >>> 0);
    return Buffer.concat([len, t, body, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = depth; ihdr[9] = colorType; ihdr[12] = interlace;
  const file = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
  return truncate ? file.subarray(0, file.length - 30) : file;
}

const upload = (user, buffer, name = 'logo.png', type = 'image/png') => request(app).post('/api/company-settings/logo').set(bearer(user)).attach('file', buffer, { filename: name, contentType: type });
const company = (user) => api('get', '/company-settings', user);
const authEvents = async (event) => (await pool.query('SELECT COUNT(*)::int AS n FROM auth_audit_log WHERE event_type = $1', [event])).rows[0].n;

after(async () => {
  await pool.query('UPDATE company_settings SET logo_key = NULL, logo_mime = NULL, company_name = NULL, country = NULL, phone_country_code = NULL, office_latitude = NULL, office_longitude = NULL, office_radius_m = NULL, office_restriction_enabled = false, office_name = NULL WHERE id = 1').catch(() => {});
  await cleanup();
  await closePool();
});

describe('Company Settings - profile', { skip: SKIP_NO_DATABASE }, () => {
  test('read, partial update, required name, validation and stale-form protection', async () => {
    const staff = await makeStaff();
    assert.equal((await api('put', '/company-settings', staff.admin, COMPANY)).status, 200);
    const before = (await company(staff.admin)).body;
    assert.equal(before.can_edit, true);
    assert.ok(before.calling_codes.includes('+91'));
    const ok = await api('patch', '/company-settings', staff.admin, { company_name: 'Ranco Construction Management', country: 'India', phone_country_code: '+91', phone: '98765 43210', website: 'example.com', version: before.company.version });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const c = ok.body.company;
    assert.deepEqual([c.company_name, c.country, c.phone_country_code, c.website], ['Ranco Construction Management', 'India', '+91', 'https://example.com']);
    assert.equal(c.gstin, COMPANY.gstin, 'unrelated financial fields are untouched by a partial update');
    assert.equal(c.address, COMPANY.address);
    assert.equal(c.version, before.company.version + 1);
    // validation
    for (const [body, fragment] of [[{ company_name: '  ' }, 'Company name is required'], [{ email: 'not-an-email' }, 'mail'], [{ website: 'not a url' }, 'website'], [{ website: 'ftp://x.example.com' }, 'website'], [{ phone: '12' }, 'Phone'], [{ phone_country_code: '+999' }, 'calling code'], [{ gstin: 'BAD' }, 'GSTIN'], [{ legal_name: 'x'.repeat(201) }, 'at most 200']]) {
      const res = await api('patch', '/company-settings', staff.admin, body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.match(res.body.message, new RegExp(fragment, 'i'), JSON.stringify(body));
    }
    // a stale form is refused, a fresh one accepted
    const stale = await api('patch', '/company-settings', staff.admin, { city: 'Other', version: before.company.version });
    assert.deepEqual([stale.status, stale.body.code], [409, 'STALE_VERSION']);
    assert.equal((await company(staff.admin)).body.company.city, COMPANY.city);
    // optional fields may be emptied; the required name may not
    assert.equal((await api('patch', '/company-settings', staff.admin, { website: '', country: '' })).body.company.website, null);
  });

  test('only an admin writes; finance viewers read; others are refused', async () => {
    const staff = await makeStaff();
    for (const who of [staff.pm, staff.accountant, staff.engineer, staff.buyer]) assert.equal((await api('patch', '/company-settings', who, { city: 'x' })).status, 403);
    assert.equal((await company(staff.accountant)).status, 200);
    assert.equal((await company(staff.engineer)).status, 403);
    for (const who of [staff.client, staff.vendor]) assert.equal((await company(who)).status, 403);
    assert.equal((await request(app).get('/api/company-settings')).status, 401);
  });

  test('audit: a real change is recorded once, an identical save records nothing', async () => {
    const staff = await makeStaff();
    await api('patch', '/company-settings', staff.admin, { company_name: `${TEST_PREFIX} Audit Co` });
    const base = await authEvents('company_settings_updated');
    await api('patch', '/company-settings', staff.admin, { company_name: `${TEST_PREFIX} Audit Co` });
    assert.equal(await authEvents('company_settings_updated'), base, 'no change, no event');
    await api('patch', '/company-settings', staff.admin, { company_name: `${TEST_PREFIX} Audit Co 2` });
    assert.equal(await authEvents('company_settings_updated'), base + 1);
  });

  test('migration is additive and idempotent, and keeps the existing single profile row', async () => {
    const before = (await pool.query('SELECT COUNT(*)::int AS n FROM company_settings')).rows[0].n;
    await initSchema(); await initSchema();
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM company_settings')).rows[0].n, before);
    assert.equal(before, 1);
    const tables = (await pool.query("SELECT table_name FROM information_schema.tables WHERE table_name IN ('company_profile', 'office_locations')")).rows;
    assert.deepEqual(tables, [], 'no second company table was created');
  });
});

describe('Company Settings - logo', { skip: SKIP_NO_DATABASE }, () => {
  test('upload, preview, replace, remove; the real image is validated, not the extension', async () => {
    const staff = await makeStaff();
    await api('patch', '/company-settings', staff.admin, { company_name: 'Logo Test Co' });
    assert.equal((await api('get', '/company-settings/logo', staff.admin)).status, 404, 'no logo yet');
    const first = await upload(staff.admin, png());
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.company.has_logo, true);
    const view = await request(app).get('/api/company-settings/logo').set(bearer(staff.accountant)).buffer().parse(pdfParse);
    assert.deepEqual([view.status, view.headers['content-type'], view.headers['cache-control']], [200, 'image/png', 'private, no-store']);
    assert.equal(view.body.subarray(1, 4).toString(), 'PNG');
    const oldKey = (await pool.query('SELECT logo_key FROM company_settings WHERE id = 1')).rows[0].logo_key;
    const second = await upload(staff.admin, JPEG, 'new.jpg', 'image/jpeg');
    assert.equal(second.status, 201, JSON.stringify(second.body));
    const newKey = (await pool.query('SELECT logo_key, logo_mime FROM company_settings WHERE id = 1')).rows[0];
    assert.notEqual(newKey.logo_key, oldKey);
    assert.equal(newKey.logo_mime, 'image/jpeg');
    assert.equal((await request(app).get('/api/company-settings/logo').set(bearer(staff.admin))).headers['content-type'], 'image/jpeg');
    assert.equal((await api('delete', '/company-settings/logo', staff.admin)).body.company.has_logo, false);
    assert.equal((await api('get', '/company-settings/logo', staff.admin)).status, 404);
    // replaced and removed files are kept for documents already issued with them
    for (const key of [oldKey, newKey.logo_key]) assert.ok((await import('node:fs')).existsSync((await import('../utils/fileStorage.js')).resolveKey(key)), `${key} kept`);
  });

  test('invalid, corrupt, oversized, disguised and unsupported files are refused', async () => {
    const staff = await makeStaff();
    const cases = [
      ['empty', Buffer.alloc(0), 'a.png'],
      ['text renamed .png', Buffer.from('this is not an image at all'), 'a.png'],
      ['truncated png', png({ truncate: true }), 'a.png'],
      ['corrupt crc', png({ corruptCrc: true }), 'a.png'],
      ['png named .jpg', png(), 'a.jpg'],
      ['jpeg named .png', JPEG, 'a.png'],
      ['interlaced png', png({ interlace: 1 }), 'a.png'],
      ['16 bit png', png({ depth: 16 }), 'a.png'],
      ['tiny image', png({ width: 8, height: 8 }), 'a.png'],
      ['huge dimensions', png({ width: 4100, height: 40 }), 'a.png'],
      ['webp', Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(40)]), 'a.webp'],
      ['svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"></svg>'), 'a.svg'],
      ['pdf', Buffer.from('%PDF-1.4 ' + 'x'.repeat(100)), 'a.pdf'],
    ];
    for (const [label, buffer, name] of cases) {
      const res = await upload(staff.admin, buffer, name);
      assert.ok([400, 413].includes(res.status), `${label}: ${res.status} ${JSON.stringify(res.body)}`);
    }
    const big = Buffer.concat([png(), Buffer.alloc(2 * 1024 * 1024 + 10)]);
    assert.equal((await upload(staff.admin, big)).status, 413);
    const unsafe = await upload(staff.admin, png(), '../../etc/passwd.png');
    assert.equal(unsafe.status, 201, 'a hostile file name is harmless: the stored name is generated');
    const key = (await pool.query('SELECT logo_key FROM company_settings WHERE id = 1')).rows[0].logo_key;
    assert.match(key, /^company\/logo\/[0-9a-f-]{36}\.png$/);
    await api('delete', '/company-settings/logo', staff.admin);
  });

  test('only an admin may upload or remove; audit records each change once', async () => {
    const staff = await makeStaff();
    for (const who of [staff.pm, staff.accountant, staff.engineer, staff.buyer, staff.client, staff.vendor]) {
      assert.equal((await upload(who, png())).status, 403);
      assert.equal((await api('delete', '/company-settings/logo', who)).status, 403);
    }
    assert.equal((await request(app).post('/api/company-settings/logo').attach('file', png(), 'a.png')).status, 401);
    const up = await authEvents('company_logo_uploaded');
    const rep = await authEvents('company_logo_replaced');
    const rem = await authEvents('company_logo_removed');
    await api('delete', '/company-settings/logo', staff.admin); // make sure none is set
    const base = { up: await authEvents('company_logo_uploaded'), rep: await authEvents('company_logo_replaced'), rem: await authEvents('company_logo_removed') };
    await upload(staff.admin, png());
    await upload(staff.admin, png({ width: 80 }));
    await api('delete', '/company-settings/logo', staff.admin);
    await api('delete', '/company-settings/logo', staff.admin); // nothing to remove: no event
    assert.deepEqual([await authEvents('company_logo_uploaded') - base.up, await authEvents('company_logo_replaced') - base.rep, await authEvents('company_logo_removed') - base.rem], [1, 1, 1]);
    assert.ok(up >= 0 && rep >= 0 && rem >= 0);
  });
});

describe('Company Settings - documents use the one profile and the logo', { skip: SKIP_NO_DATABASE }, () => {
  test('invoice PDFs carry the current logo; issued invoices keep the identity they were issued with', async () => {
    const ctx = await financeSetup();
    await api('delete', '/company-settings/logo', ctx.admin);
    const plain = await issued(ctx, {}, ctx.accountant, `inv-${Date.now()}-1`);
    assert.equal(plain.status, 201, JSON.stringify(plain.body));
    const pdfBuf = async (id, user = ctx.accountant) => (await api('get', `/invoices/${id}/pdf`, user).buffer().parse(pdfParse)).body;
    const pdfOf = async (id, user = ctx.accountant) => (await pdfBuf(id, user)).toString('latin1');
    assert.equal((await pdfOf(plain.body.invoice.id)).includes('/Subtype /Image'), false, 'no logo configured, none printed');
    assert.equal((await upload(ctx.admin, png({ width: 120, height: 40 }))).status, 201);
    await api('patch', '/company-settings', ctx.admin, { company_name: 'Rebranded Co', legal_name: 'Rebranded Legal Pvt Ltd' });
    const branded = await issued(ctx, {}, ctx.accountant, `inv-${Date.now()}-2`);
    const text = await pdfOf(branded.body.invoice.id);
    assert.ok(text.includes('/Subtype /Image') && text.includes('/SMask'), 'transparent PNG is embedded with its alpha');
    assert.ok(pdfText(await pdfBuf(branded.body.invoice.id)).includes('Rebranded Legal Pvt Ltd'));
    // the earlier invoice still prints its own history: old name, no logo
    const old = await pdfOf(plain.body.invoice.id);
    assert.equal(old.includes('/Subtype /Image'), false);
    const oldText = pdfText(await pdfBuf(plain.body.invoice.id));
    assert.ok(oldText.includes(COMPANY.legal_name) && !oldText.includes('Rebranded Legal'));
    // removing the logo does not strip it from the invoice issued with it
    await api('delete', '/company-settings/logo', ctx.admin);
    assert.ok((await pdfOf(branded.body.invoice.id)).includes('/Subtype /Image'));
    // the invoice number counter is untouched
    const next = await issued(ctx, {}, ctx.accountant, `inv-${Date.now()}-3`);
    assert.notEqual(next.body.invoice.invoice_no, branded.body.invoice.invoice_no);
    await api('put', '/company-settings', ctx.admin, COMPANY);
  });

  test('JPEG logo, quotation and purchase order PDFs use the same logo and company name', async () => {
    const ctx = await financeSetup();
    assert.equal((await upload(ctx.admin, JPEG, 'l.jpg', 'image/jpeg')).status, 201);
    await api('patch', '/company-settings', ctx.admin, { legal_name: 'Brand Check Pvt Ltd', phone_country_code: '+91', phone: '9876543210' });
    // quotation
    const cat = (await api('post', '/estimates/categories', ctx.admin, { name: `${TEST_PREFIX} Cat ${Date.now()}` })).body.category;
    const est = (await api('post', '/estimates', ctx.pm, { client_id: ctx.clientRecord.id, project_name: `${TEST_PREFIX} Villa`, category_id: cat.id }, { 'Idempotency-Key': `est-${Date.now()}-key` })).body.estimate;
    const qBody = (await api('get', `/estimates/${est.id}/pdf`, ctx.pm).buffer().parse(pdfParse)).body;
    const q = qBody.toString('latin1');
    assert.ok(q.includes('/DCTDecode') && pdfText(qBody).includes('Brand Check Pvt Ltd') && pdfText(qBody).includes('+91 9876543210'), 'quotation');
    // purchase order (draft prints the live profile)
    const vendor = (await api('post', '/vendors', ctx.admin, { name: `${TEST_PREFIX} Vendor ${Date.now()}`, vendor_type: 'supplier', trade: 'Cement', phone: '9000000001', email: 'v@example.test', tax_id: '29ABCDE1234F1Z5' })).body.vendor;
    const pb = `/procurement/${ctx.project.id}`;
    const qt = await api('post', `${pb}/quotations`, ctx.admin, { vendor_id: vendor.id, valid_until: '2099-01-01', items: [{ description: 'Cement', unit: 'Bag', quantity: 10, unit_price: 400, tax_rate: 18 }] }, { 'Idempotency-Key': `qt-${Date.now()}-key` });
    for (const a of ['submit', 'review', 'approve']) await api('post', `${pb}/quotations/${qt.body.quotation.id}/${a}`, ctx.admin, {});
    const po = (await api('post', `${pb}/quotations/${qt.body.quotation.id}/convert`, ctx.admin, {})).body.purchase_order;
    const poBody = (await api('get', `${pb}/purchase-orders/${po.id}/pdf`, ctx.admin).buffer().parse(pdfParse)).body;
    assert.ok(poBody.toString('latin1').includes('/DCTDecode') && pdfText(poBody).includes('Brand Check Pvt Ltd'), 'purchase order');
    await api('delete', '/company-settings/logo', ctx.admin);
    await api('put', '/company-settings', ctx.admin, COMPANY);
  });
});

describe('Company Settings - office location', { skip: SKIP_NO_DATABASE }, () => {
  const body = (extra = {}) => ({ name: 'Head office', latitude: 13.0827, longitude: 80.2707, radius_m: 150, ...extra });

  test('save, validate, enable, disable, re-enable; one record only; restriction state kept on save', async () => {
    const staff = await makeStaff();
    const saved = await api('put', '/company-settings/office-location', staff.admin, body());
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual([saved.body.office.latitude, saved.body.office.radius_m, saved.body.office.restriction_enabled, saved.body.office.configured], [13.0827, 150, false, true]);
    assert.deepEqual([saved.body.limits.radius_min_m, saved.body.limits.radius_max_m, saved.body.limits.radius_default_m], [10, 5000, 150]);
    for (const bad of [{ latitude: 91 }, { latitude: -90.5 }, { longitude: 181 }, { longitude: 'abc' }, { latitude: null }, { radius_m: 0 }, { radius_m: 9 }, { radius_m: 5001 }, { radius_m: 150.5 }, { radius_m: 'x' }, { radius_m: Infinity }]) {
      assert.equal((await api('put', '/company-settings/office-location', staff.admin, body(bad))).status, 400, JSON.stringify(bad));
    }
    assert.equal((await api('patch', '/company-settings/office-location/status', staff.admin, { enabled: 'yes' })).status, 400);
    assert.equal((await api('patch', '/company-settings/office-location/status', staff.admin, { enabled: true })).body.office.restriction_enabled, true);
    const again = await api('put', '/company-settings/office-location', staff.admin, body({ radius_m: 200, latitude: '13.0830' }));
    assert.deepEqual([again.body.office.restriction_enabled, again.body.office.radius_m, again.body.office.latitude], [true, 200, 13.083], 'saving a location does not change the restriction');
    assert.equal((await api('patch', '/company-settings/office-location/status', staff.admin, { enabled: false })).body.office.restriction_enabled, false);
    assert.equal((await api('get', '/company-settings/office-location', staff.admin)).body.office.radius_m, 200, 'saved values remain while off');
    assert.equal((await api('patch', '/company-settings/office-location/status', staff.admin, { enabled: true })).body.office.restriction_enabled, true, 're-enabled');
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM company_settings')).rows[0].n, 1);
    await api('patch', '/company-settings/office-location/status', staff.admin, { enabled: false });
  });

  test('cannot turn restriction on before coordinates exist; stale forms are refused', async () => {
    const staff = await makeStaff();
    await pool.query('UPDATE company_settings SET office_latitude = NULL, office_longitude = NULL, office_radius_m = NULL, office_restriction_enabled = false, office_updated_at = NULL WHERE id = 1');
    const early = await api('patch', '/company-settings/office-location/status', staff.admin, { enabled: true });
    assert.equal(early.status, 400);
    const first = await api('put', '/company-settings/office-location', staff.admin, body());
    const stale = await api('put', '/company-settings/office-location', staff.admin, body({ radius_m: 300, updated_at: '2000-01-01T00:00:00Z' }));
    assert.equal(stale.status, 409);
    const fresh = await api('put', '/company-settings/office-location', staff.admin, body({ radius_m: 300, updated_at: first.body.office.updated_at }));
    assert.equal(fresh.status, 200);
  });

  test('access: admin only for both reading and writing; coordinates never appear in the audit detail', async () => {
    const staff = await makeStaff();
    for (const who of [staff.pm, staff.accountant, staff.engineer, staff.buyer, staff.client, staff.vendor]) {
      assert.equal((await api('get', '/company-settings/office-location', who)).status, 403);
      assert.equal((await api('put', '/company-settings/office-location', who, body())).status, 403);
      assert.equal((await api('patch', '/company-settings/office-location/status', who, { enabled: true })).status, 403);
    }
    await pool.query('UPDATE company_settings SET office_latitude = NULL, office_longitude = NULL, office_radius_m = NULL, office_restriction_enabled = false WHERE id = 1');
    const created = await authEvents('office_location_created');
    await api('put', '/company-settings/office-location', staff.admin, body({ latitude: 11.123456, longitude: 79.654321 }));
    assert.equal(await authEvents('office_location_created'), created + 1);
    const updated = await authEvents('office_location_updated');
    await api('put', '/company-settings/office-location', staff.admin, body({ latitude: 11.123456, longitude: 79.654321 })); // identical
    assert.equal(await authEvents('office_location_updated'), updated, 'no change, no event');
    const radiusEvents = await authEvents('office_radius_changed');
    await api('put', '/company-settings/office-location', staff.admin, body({ latitude: 11.123456, longitude: 79.654321, radius_m: 250 }));
    assert.equal(await authEvents('office_radius_changed'), radiusEvents + 1);
    const en = await authEvents('office_restriction_enabled'); const dis = await authEvents('office_restriction_disabled');
    await api('patch', '/company-settings/office-location/status', staff.admin, { enabled: true });
    await api('patch', '/company-settings/office-location/status', staff.admin, { enabled: true });
    await api('patch', '/company-settings/office-location/status', staff.admin, { enabled: false });
    assert.deepEqual([await authEvents('office_restriction_enabled') - en, await authEvents('office_restriction_disabled') - dis], [1, 1]);
    const leak = (await pool.query("SELECT detail::text AS d FROM auth_audit_log WHERE event_type LIKE 'office_%' ORDER BY id DESC LIMIT 20")).rows.map((r) => r.d).join(' ');
    assert.equal(leak.includes('11.123456') || leak.includes('79.654321'), false, 'coordinates are not stored in audit details');
  });
});

describe('Company Settings - project sites', { skip: SKIP_NO_DATABASE }, () => {
  const loc = (extra = {}) => ({ latitude: 12.9716, longitude: 77.5946, radius_m: 200, ...extra });
  const listFor = async (staff, query = '') => (await api('get', `/company-settings/project-sites?limit=100${query}`, staff.admin)).body;

  test('real projects are listed, a new one appears, configure, update, disable, clear; never duplicated', async () => {
    const staff = await makeStaff();
    const { project } = await makeProject(staff.admin, { withPhases: false, site_engineer_id: staff.engineer.id, location: '12 Site Road' });
    const row = (await listFor(staff, `&search=${encodeURIComponent(project.name)}`)).sites.find((s) => s.project_id === project.id);
    assert.deepEqual([row.site_status, row.address, row.site_engineer === null, row.latitude], ['not_set', '12 Site Road', false, null]);
    const put = await api('put', `/projects/${project.id}/site-location`, staff.admin, loc({ notes: 'Main gate' }));
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.deepEqual([put.body.site.site_status, put.body.site.radius_m, put.body.site.restriction_enabled, put.body.site.notes], ['configured', 200, true, 'Main gate']);
    await api('put', `/projects/${project.id}/site-location`, staff.admin, loc({ radius_m: 350, latitude: 12.972 }));
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM project_site_locations WHERE project_id = $1', [project.id])).rows[0].n, 1, 'updating never creates a second record');
    const off = await api('patch', `/projects/${project.id}/site-location/status`, staff.admin, { enabled: false });
    assert.deepEqual([off.body.site.site_status, off.body.site.radius_m], ['disabled', 350]);
    assert.equal((await listFor(staff, '&status=disabled')).sites.some((s) => s.project_id === project.id), true);
    assert.equal((await api('patch', `/projects/${project.id}/site-location/status`, staff.admin, { enabled: true })).body.site.site_status, 'configured');
    const cleared = await api('delete', `/projects/${project.id}/site-location`, staff.admin);
    assert.equal(cleared.body.site.site_status, 'not_set');
    assert.equal((await api('patch', `/projects/${project.id}/site-location/status`, staff.admin, { enabled: true })).status, 400, 'nothing saved to enable');
  });

  test('validation, address is not a location, project pin is offered but never overwritten', async () => {
    const staff = await makeStaff();
    const { project } = await makeProject(staff.admin, { withPhases: false, location: 'Only a text address', latitude: 10.5, longitude: 76.25 });
    const before = (await api('get', `/projects/${project.id}/site-location`, staff.admin)).body.site;
    assert.deepEqual([before.site_status, before.project_pin], ['not_set', { latitude: 10.5, longitude: 76.25 }]);
    for (const bad of [{ latitude: 100 }, { longitude: -181 }, { radius_m: 5 }, { radius_m: 6000 }, { latitude: undefined }, { restriction_enabled: 'on' }]) {
      assert.equal((await api('put', `/projects/${project.id}/site-location`, staff.admin, loc(bad))).status, 400, JSON.stringify(bad));
    }
    await api('put', `/projects/${project.id}/site-location`, staff.admin, loc());
    const pin = (await pool.query('SELECT latitude::float8 AS lat, longitude::float8 AS lon, location, status, progress FROM projects WHERE id = $1', [project.id])).rows[0];
    assert.deepEqual([pin.lat, pin.lon, pin.location], [10.5, 76.25, 'Only a text address'], 'the project record is untouched');
  });

  test('archived and completed projects: no new location for archived, history kept', async () => {
    const staff = await makeStaff();
    const { project } = await makeProject(staff.admin, { withPhases: false, site_engineer_id: staff.engineer.id });
    const done = (await makeProject(staff.admin, { withPhases: false })).project;
    await api('put', `/projects/${project.id}/site-location`, staff.admin, loc());
    await api('put', `/projects/${done.id}/site-location`, staff.admin, loc());
    await pool.query("UPDATE projects SET status = 'Completed' WHERE id = $1", [done.id]);
    assert.equal((await api('get', `/projects/${done.id}/site-location`, staff.admin)).body.site.site_status, 'configured', 'completed projects retain their location');
    assert.equal((await api('delete', `/projects/${project.id}`, staff.admin)).status, 200);
    const archived = (await api('get', `/projects/${project.id}/site-location`, staff.admin)).body.site;
    assert.deepEqual([archived.site_status, archived.latitude, archived.archived], ['archived', 12.9716, true]);
    assert.equal((await api('put', `/projects/${project.id}/site-location`, staff.admin, loc({ radius_m: 500 }))).status, 409);
    assert.equal((await api('delete', `/projects/${project.id}/site-location`, staff.admin)).status, 409);
    const fresh = (await makeProject(staff.admin, { withPhases: false })).project;
    await api('delete', `/projects/${fresh.id}`, staff.admin);
    assert.equal((await api('put', `/projects/${fresh.id}/site-location`, staff.admin, loc())).status, 409, 'deleted projects cannot receive a location');
    assert.equal((await listFor(staff, '&status=archived')).sites.some((s) => s.project_id === project.id), true);
    assert.equal((await listFor(staff)).sites.some((s) => s.project_id === fresh.id), false, 'an archived project without a location is not listed');
    assert.equal((await api('get', '/projects/99999999/site-location', staff.admin)).status, 404);
    assert.equal((await api('get', '/projects/abc/site-location', staff.admin)).status, 400);
  });

  test('access is admin only and project, phase and finance records are unchanged by site edits', async () => {
    const staff = await makeStaff();
    const { project } = await makeProject(staff.admin, { site_engineer_id: staff.engineer.id });
    const snap = async () => JSON.stringify((await pool.query('SELECT p.progress, p.stage, p.status, p.budget::text, (SELECT COUNT(*) FROM project_phases WHERE project_id = p.id) AS phases FROM projects p WHERE p.id = $1', [project.id])).rows[0]);
    const before = await snap();
    for (const who of [staff.pm, staff.accountant, staff.engineer, staff.buyer, staff.client, staff.vendor]) {
      assert.equal((await api('get', `/projects/${project.id}/site-location`, who)).status, 403);
      assert.equal((await api('put', `/projects/${project.id}/site-location`, who, loc())).status, 403);
      assert.equal((await api('get', '/company-settings/project-sites', who)).status, 403);
    }
    assert.equal((await request(app).get(`/api/projects/${project.id}/site-location`)).status, 401);
    await api('put', `/projects/${project.id}/site-location`, staff.admin, loc());
    await api('patch', `/projects/${project.id}/site-location/status`, staff.admin, { enabled: false });
    assert.equal(await snap(), before);
    assert.equal((await api('get', '/company-settings/project-sites?status=bogus', staff.admin)).status, 400);
  });

  test('audit records configure, update, restriction changes and clear once each, without coordinates', async () => {
    const staff = await makeStaff();
    const { project } = await makeProject(staff.admin, { withPhases: false });
    const count = async () => ({ c: await authEvents('project_site_location_configured'), u: await authEvents('project_site_location_updated'), d: await authEvents('project_site_restriction_disabled'), e: await authEvents('project_site_restriction_enabled'), x: await authEvents('project_site_location_cleared') });
    const b = await count();
    await api('put', `/projects/${project.id}/site-location`, staff.admin, loc({ latitude: 9.876543 }));
    await api('put', `/projects/${project.id}/site-location`, staff.admin, loc({ latitude: 9.876543 })); // identical
    await api('put', `/projects/${project.id}/site-location`, staff.admin, loc({ latitude: 9.876543, radius_m: 260 }));
    await api('patch', `/projects/${project.id}/site-location/status`, staff.admin, { enabled: false });
    await api('patch', `/projects/${project.id}/site-location/status`, staff.admin, { enabled: true });
    await api('delete', `/projects/${project.id}/site-location`, staff.admin);
    const a = await count();
    assert.deepEqual([a.c - b.c, a.u - b.u, a.d - b.d, a.e - b.e, a.x - b.x], [1, 1, 1, 1, 1]);
    const leak = (await pool.query("SELECT detail::text AS d FROM auth_audit_log WHERE event_type LIKE 'project_site_%' ORDER BY id DESC LIMIT 20")).rows.map((r) => r.d).join(' ');
    assert.equal(leak.includes('9.876543'), false);
  });
});
