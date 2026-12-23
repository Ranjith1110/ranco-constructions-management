import './setup.js';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import zlib from 'node:zlib';
import request from 'supertest';
import app from '../app.js';
import pool, { closePool } from '../config/db.js';
import { initSchema } from '../models/initSchema.js';
import { cleanup, createUser, SKIP_NO_DATABASE, TEST_PREFIX, uniqueEmail } from './helpers.js';
import { api } from './projectHelpers.js';

const login = (email, password) => request(app).post('/api/auth/login').send({ email, password });
let primaryId;
const newAdmin = (extra = {}) => ({ company_id: primaryId, name: `${TEST_PREFIX} New Admin`, email: uniqueEmail('adm'), password: 'Initial-Passw0rd-7', ...extra });
const resetBranding = () => pool.query('DELETE FROM company_branding');
const dropTestCompanies = () => pool.query('DELETE FROM companies WHERE NOT data_access AND name LIKE $1', [`${TEST_PREFIX}%`]);
// A real 32x32 RGB PNG built here, with valid checksums.
const chunk = (type, body) => {
  const data = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  const out = Buffer.alloc(data.length + 8);
  out.writeUInt32BE(body.length);
  data.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(data) >>> 0, data.length + 4);
  return out;
};
const header = Buffer.alloc(13);
header.writeUInt32BE(32, 0);
header.writeUInt32BE(32, 4);
header.set([8, 2], 8);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(Buffer.alloc(32 * 97))), chunk('IEND', Buffer.alloc(0))]);

describe('super admin (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  let root;
  let admin;
  let engineer;
  before(async () => {
    await initSchema();
    await initSchema(); // the additive schema changes are safe to run again
    await resetBranding();
    primaryId = (await pool.query('SELECT id FROM companies WHERE data_access')).rows[0].id;
    root = await createUser({ role: 'super_admin' });
    admin = await createUser({ role: 'admin' });
    engineer = await createUser({ role: 'site_engineer' });
  });
  after(async () => {
    await resetBranding();
    await pool.query('DELETE FROM permission_restrictions WHERE role IS NOT NULL');
    await pool.query('DELETE FROM company_permission_configs');
    await cleanup();
    await dropTestCompanies();
    await closePool();
  });

  test('signs in, and its session reaches no business API', async () => {
    assert.equal((await login(root.email, root.password)).body.user.role, 'super_admin');
    for (const path of ['/dashboard', '/projects', '/leads', '/clients', '/finance/overview', '/inventory/materials', '/users', '/payroll/runs', '/audit-trail', '/company-settings', '/notifications', '/search?q=ab']) {
      assert.equal((await api('get', path, root)).status, 403, path);
    }
    assert.equal((await api('get', '/auth/me', root)).status, 200);
  });

  test('super admin APIs refuse everyone else, and the refusal is audited', async () => {
    const calls = [['get', '/super-admin/admins'], ['post', '/super-admin/admins'], ['get', '/super-admin/companies'], ['post', '/super-admin/companies'], ['get', '/super-admin/companies/1/branding'], ['put', '/super-admin/companies/1/branding'], ['post', '/super-admin/companies/1/branding/reset'], ['get', '/super-admin/companies/1/logo'], ['get', '/permissions/matrix'], ['put', '/permissions/matrix']];
    for (const [method, path] of calls) {
      assert.equal((await request(app)[method](`/api${path}`)).status, 401, `anonymous ${path}`);
      for (const user of [admin, engineer]) assert.equal((await api(method, path, user, {})).status, 403, `${user.role} ${method} ${path}`);
    }
    const audited = await pool.query("SELECT count(*)::int AS n FROM auth_audit_log WHERE event_type = 'unauthorized_privileged_attempt' AND actor_id = $1", [admin.id]);
    assert.ok(audited.rows[0].n >= 5);
  });

  test('creates an admin with a forced password change; the role in the request is ignored and no credential comes back', async () => {
    const body = newAdmin({ role: 'super_admin', must_change_password: false });
    const res = await api('post', '/super-admin/admins', root, body);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.user.role, 'admin');
    assert.equal(res.body.user.must_change_password, true);
    assert.ok(!JSON.stringify(res.body).includes(body.password) && !/password_hash/.test(JSON.stringify(res.body)));
    assert.equal((await api('post', '/super-admin/admins', root, { ...body, email: body.email.toUpperCase() })).body.code, 'EMAIL_EXISTS');
    assert.equal((await api('post', '/super-admin/admins', root, newAdmin({ email: 'not-an-email' }))).status, 400);
    assert.equal((await api('post', '/super-admin/admins', root, newAdmin({ password: 'short' }))).status, 400);
    const audit = await pool.query("SELECT actor_id FROM auth_audit_log WHERE event_type = 'user_created' AND target_id = $1", [res.body.user.id]);
    assert.equal(audit.rows[0].actor_id, root.id);
  });

  test('lists, edits, resets and deactivates admins only; sessions end with deactivation and reset', async () => {
    const target = await createUser({ role: 'admin' });
    const listed = await api('get', `/super-admin/admins?search=${encodeURIComponent(target.email)}&status=active`, root);
    assert.equal(listed.body.pagination.total, 1);
    assert.equal((await api('get', `/super-admin/admins?search=${encodeURIComponent(engineer.email)}`, root)).body.pagination.total, 0);
    for (const other of [engineer, await createUser({ role: 'super_admin' })]) {
      assert.equal((await api('get', `/super-admin/admins/${other.id}`, root)).status, 404);
      assert.equal((await api('patch', `/super-admin/admins/${other.id}/status`, root, { status: 'inactive' })).status, 404);
      assert.equal((await api('post', `/super-admin/admins/${other.id}/reset-password`, root, { password: 'Another-Passw0rd-1' })).status, 404);
    }
    assert.equal((await api('patch', `/super-admin/admins/${target.id}`, root, { name: `${TEST_PREFIX} Renamed`, role: 'super_admin' })).body.user.role, 'admin');

    assert.equal((await api('post', `/super-admin/admins/${target.id}/reset-password`, root, {})).status, 400, 'a password has to be chosen');
    const reset = await api('post', `/super-admin/admins/${target.id}/reset-password`, root, { password: 'Another-Passw0rd-1' });
    assert.equal(reset.status, 200);
    assert.ok(!('temporary_password' in reset.body) && !JSON.stringify(reset.body).includes('Another-Passw0rd-1'));
    assert.equal((await api('get', '/auth/me', target)).status, 401);
    const again = await login(target.email, 'Another-Passw0rd-1');
    assert.equal(again.status, 200);

    assert.equal((await api('patch', `/super-admin/admins/${target.id}/status`, root, { status: 'inactive' })).status, 200);
    assert.equal((await api('get', '/auth/me', { token: again.body.token })).status, 401);
    assert.equal((await login(target.email, 'Another-Passw0rd-1')).status, 403);
    assert.equal((await api('patch', `/super-admin/admins/${target.id}/status`, root, { status: 'active' })).status, 200);
  });

  test('matrix: saves atomically, applies at once, audits before and after, refuses stale and unknown input', async () => {
    const read = async () => (await api('get', `/permissions/matrix?company_id=${primaryId}`, root)).body;
    const matrix = await read();
    assert.deepEqual(matrix.roles.map((r) => r.value), ['admin', 'project_manager', 'site_engineer', 'accountant', 'procurement_officer', 'client', 'vendor']);
    const previous = matrix.refused.accountant;
    const save = (changes) => api('put', '/permissions/matrix', root, { company_id: primaryId, changes });
    const bad = await save({ accountant: { refused: ['finance.view'], previous }, project_manager: { refused: ['no.such'], previous: [] } });
    assert.equal(bad.status, 400);
    assert.deepEqual((await read()).refused.accountant, previous, 'nothing was saved');
    assert.equal((await save({ client: { refused: [], previous: [] } })).status, 400);
    assert.equal((await save({ super_admin: { refused: [], previous: [] } })).status, 400);

    const accountant = await createUser({ role: 'accountant' });
    assert.equal((await api('get', '/finance/overview', accountant)).status, 200);
    assert.equal((await save({ accountant: { refused: ['finance.view'], previous: [] } })).status, 200);
    assert.equal((await api('get', '/finance/overview', accountant)).status, 403);
    assert.equal((await save({ accountant: { refused: [], previous: [] } })).body.code, 'STALE_PERMISSIONS');
    assert.equal((await save({ accountant: { refused: [], previous: ['finance.view'] } })).status, 200);
    assert.equal((await api('get', '/finance/overview', accountant)).status, 200);
    const audit = await pool.query("SELECT detail FROM auth_audit_log WHERE event_type = 'role_access_changed' AND actor_id = $1 ORDER BY id", [root.id]);
    assert.deepEqual(audit.rows[0].detail.updated_refused, ['finance.view']);
    assert.deepEqual(audit.rows[0].detail.previous_refused, []);
  });

  test('branding: validated, versioned, audited, scoped to one company, resettable', async () => {
    assert.equal((await request(app).get('/api/theme')).status, 401);
    const company = async (label) => (await api('post', '/super-admin/companies', root, { name: `${TEST_PREFIX} ${label} ${Date.now()}` })).body.company;
    const [a, b] = [await company('Alpha'), await company('Beta')];
    assert.equal(a.data_access, false);
    assert.equal((await api('post', '/super-admin/companies', root, { name: a.name.toUpperCase() })).body.code, 'COMPANY_EXISTS');
    const adminOf = async (c) => {
      const body = newAdmin({ company_id: c.id });
      const created = await api('post', '/super-admin/admins', root, body);
      assert.equal(created.body.user.company_name, c.name, JSON.stringify(created.body));
      await pool.query('UPDATE users SET must_change_password = false WHERE id = $1', [created.body.user.id]);
      return { id: created.body.user.id, role: 'admin', email: body.email, token: (await login(body.email, body.password)).body.token };
    };
    const [adminA, adminB] = [await adminOf(a), await adminOf(b)];
    assert.equal((await api('post', '/super-admin/admins', root, newAdmin({ company_id: undefined }))).status, 400);
    assert.equal((await api('post', '/super-admin/admins', root, newAdmin({ company_id: 999999 }))).status, 404);

    const url = `/super-admin/companies/${a.id}/branding`;
    const start = (await api('get', url, root)).body;
    assert.equal(start.tokens.length, 41);
    const put = (body) => api('put', url, root, { version: start.version, light: {}, dark: {}, ...body });
    for (const light of [{ header: 'red' }, { header: '#123' }, { header: '#000000;}body{display:none' }, { nope: '#000000' }, { header: ['#000000'] }, []]) {
      assert.equal((await put({ light })).status, 400, JSON.stringify(light));
    }
    assert.equal((await put({ css: 'body{}' })).status, 400);
    assert.equal((await put({ light: { text: '#FFFFFF' } })).body.code, 'LOW_CONTRAST');
    assert.equal((await api('put', '/super-admin/companies/999999/branding', root, { version: 0, light: {}, dark: {} })).status, 404);

    const send = (file, name, version) => request(app).put(`/api${url}`).set('Authorization', `Bearer ${root.token}`)
      .field('config', JSON.stringify({ version, light: { header: '#102A50' }, dark: { marker: '#FFAA00' } })).attach('file', file, name);
    for (const [file, name] of [[Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'), 'x.svg'], [Buffer.from('MZ not an image'), 'x.png'], [PNG, 'x.jpg']]) {
      assert.equal((await send(file, name, start.version)).body.code, 'LOGO_INVALID', name);
    }
    const saved = await send(PNG, 'logo.png', start.version);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.has_logo, true);
    assert.equal((await put({ light: {} })).body.code, 'STALE_BRANDING');

    const seen = (await api('get', '/theme', adminA)).body;
    assert.match(seen.css, /:root:root:not\(\.dark\)\{[^}]*--cms-chrome:#102A50/);
    assert.match(seen.css, /:root:root\.dark\{[^}]*--cms-accent:#FFAA00/);
    assert.deepEqual(Object.keys(seen).sort(), ['changed', 'css', 'has_logo', 'tag', 'values'], 'no editor details for ordinary users');
    assert.deepEqual((await api('get', `/theme?since=${seen.tag}`, adminA)).body, { tag: seen.tag, changed: false });
    assert.equal((await api('get', '/theme/logo', adminA)).status, 200);
    for (const other of [adminB, engineer, root]) {
      const theirs = (await api('get', `/theme?company_id=${a.id}&since=${seen.tag}`, other)).body;
      assert.deepEqual([theirs.css, theirs.has_logo], ['', false], `${other.role} never receives another company's branding`);
      assert.equal((await api('get', '/theme/logo', other)).status, 404);
    }
    assert.equal((await api('put', url, adminA, { version: 1, light: {}, dark: {} })).status, 403);

    // A company without the business data reaches its sign-in, branding and own users only.
    for (const path of ['/dashboard', '/projects', '/leads', '/clients', '/finance/overview', '/payroll/runs', '/audit-trail', '/company-settings', '/notifications', '/search?q=ab']) {
      assert.equal((await api('get', path, adminA)).body.code, 'COMPANY_DATA_UNAVAILABLE', path);
    }
    const listed = (await api('get', '/users?limit=100', adminA)).body.users.map((u) => u.id);
    assert.deepEqual(listed, [adminA.id]);
    for (const [method, path, body] of [['get', `/users/${engineer.id}`], ['patch', `/users/${adminB.id}`, { name: 'x y' }], ['delete', `/users/${engineer.id}`]]) {
      assert.equal((await api(method, path, adminA, body)).status, 404, `${method} ${path}`);
    }
    // New staff inherit the creator's company whatever the request says.
    const staff = await api('post', '/users', adminA, { name: `${TEST_PREFIX} Staff`, email: uniqueEmail('staff'), password: 'Initial-Passw0rd-7', role: 'site_engineer', status: 'active', company_id: b.id });
    assert.equal(staff.body.user.company_id, a.id, JSON.stringify(staff.body));
    const primaryList = (await api('get', `/users?search=${encodeURIComponent(staff.body.user.email)}`, admin)).body.users;
    assert.deepEqual(primaryList, [], 'the primary company does not see them either');
    const events = (await api('get', '/audit-trail?module=theme&limit=100', admin)).body.events;
    assert.ok(events.every((e) => e.metadata.company_id !== a.id));
    const audit = await pool.query("SELECT count(*)::int AS n FROM audit_events WHERE module_key = 'theme' AND metadata->>'company_id' = $1", [String(a.id)]);
    assert.equal(audit.rows[0].n, 2, 'company added and branding published');

    const reset = await api('post', `${url}/reset`, root, { mode: 'light', version: saved.body.version });
    assert.deepEqual(reset.body.light, {});
    assert.deepEqual(reset.body.dark, { marker: '#FFAA00' }, 'the other theme is untouched');
    assert.equal(reset.body.has_logo, true);
    const all = await api('post', `${url}/reset`, root, { mode: 'all', version: reset.body.version });
    assert.deepEqual([all.body.light, all.body.dark, all.body.has_logo], [{}, {}, false]);
    assert.equal((await api('post', `${url}/reset`, root, { mode: 'sepia', version: all.body.version })).status, 400);
    assert.equal((await api('get', `/super-admin/companies/${b.id}/branding`, root)).body.version, 0);
  });
});
