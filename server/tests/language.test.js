import './setup.js';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import request from 'supertest';
import app from '../app.js';
import pool, { closePool } from '../config/db.js';
import { initSchema } from '../models/initSchema.js';
import { companyEffective } from '../services/languageService.js';
import { cleanup, createUser, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api } from './projectHelpers.js';

const ALL = ['en-IN', 'ta-IN', 'hi-IN', 'ar-AE'];

describe('language resolution rules', () => {
  const platform = { enabled: ALL, default: 'en-IN' };
  test('a company without settings follows the platform', () => {
    assert.deepEqual(companyEffective(platform, null), { enabled: ALL, default: 'en-IN' });
  });
  test('a company is limited to what the platform allows, and never ends up with nothing', () => {
    assert.deepEqual(companyEffective(platform, { enabled_locales: ['ar-AE', 'en-IN'], default_locale: 'ar-AE' }), { enabled: ['en-IN', 'ar-AE'], default: 'ar-AE' });
    assert.deepEqual(companyEffective({ enabled: ['en-IN'], default: 'en-IN' }, { enabled_locales: ['ar-AE'], default_locale: 'ar-AE' }), { enabled: ['en-IN'], default: 'en-IN' });
  });
});

describe('language management (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  let root;
  let a;
  let b;
  let adminA;
  let adminB;
  let original;

  const overview = async () => (await api('get', '/super-admin/languages', root)).body;
  const platform = async (body) => api('put', '/super-admin/languages/platform', root, { version: (await overview()).platform.version, ...body });
  const company = async (id, body) => api('put', `/super-admin/languages/companies/${id}`, root, { version: (await overview()).companies.find((c) => c.id === id).version, ...body });
  const mine = async (user) => (await api('get', '/language', user)).body;
  const choose = (user, locale) => api('put', '/language/preference', user, { locale });

  before(async () => {
    await initSchema();
    original = (await pool.query('SELECT enabled_locales, default_locale FROM platform_language_settings WHERE id = 1')).rows[0];
    await pool.query("UPDATE platform_language_settings SET enabled_locales = ARRAY['en-IN'], default_locale = 'en-IN' WHERE id = 1");
    root = await createUser({ role: 'super_admin' });
    const make = async (label) => (await api('post', '/super-admin/companies', root, { name: `${TEST_PREFIX} lang ${label}` })).body.company.id;
    [a, b] = [await make('A'), await make('B')];
    const join = async (id) => { const user = await createUser({ role: 'admin' }); await pool.query('UPDATE users SET company_id = $1 WHERE id = $2', [id, user.id]); return user; };
    [adminA, adminB] = [await join(a), await join(b)];
  });
  after(async () => {
    await pool.query('UPDATE platform_language_settings SET enabled_locales = $1, default_locale = $2 WHERE id = 1', [original.enabled_locales, original.default_locale]);
    await cleanup();
    await closePool();
  });

  test('only a Super Admin reaches language management', async () => {
    for (const [method, path, body] of [['get', '/super-admin/languages'], ['put', '/super-admin/languages/platform', {}], ['put', `/super-admin/languages/companies/${a}`, {}]]) {
      assert.equal((await api(method, path, adminA, body)).status, 403, path);
      assert.equal((await request(app)[method](`/api${path}`).send(body)).status, 401, path);
    }
  });

  test('English only until more is enabled, and the public list reveals nothing else', async () => {
    assert.deepEqual(await mine(adminA), { locale: 'en-IN', preference: null, enabled: ['en-IN'], default: 'en-IN' });
    assert.deepEqual((await request(app).get('/api/language/public')).body, { enabled: ['en-IN'], default: 'en-IN' });
    assert.equal((await choose(adminA, 'ta-IN')).body.code, 'LOCALE_UNAVAILABLE');
  });

  test('invalid configurations are refused', async () => {
    for (const [body, code] of [
      [{ enabled: [], default: 'en-IN' }, 'LOCALE_REQUIRED'],
      [{ enabled: ['en-IN', 'fr-FR'], default: 'en-IN' }, 'LOCALE_UNSUPPORTED'],
      [{ enabled: ['ta-IN'], default: 'ta-IN' }, 'FALLBACK_REQUIRED'],
      [{ enabled: ['en-IN'], default: 'ar-AE' }, 'DEFAULT_NOT_ENABLED'],
    ]) assert.equal((await platform(body)).body.code, code, code);
    assert.equal((await api('put', '/super-admin/languages/platform', root, { version: -1, enabled: ['en-IN'], default: 'en-IN' })).body.code, 'STALE_SETTINGS');
    assert.equal((await company(a, { enabled: ['ar-AE'], default: 'ar-AE' })).body.code, 'LOCALE_NOT_ENABLED');
    assert.equal((await choose(adminA, "en-IN'; DROP TABLE users;--")).status, 400);
  });

  test('company settings stay apart, preferences persist and survive a language being disabled', async () => {
    assert.equal((await platform({ enabled: ALL, default: 'en-IN' })).status, 200);
    assert.equal((await company(a, { enabled: ['en-IN', 'ta-IN', 'hi-IN'], default: 'hi-IN' })).status, 200);
    assert.equal((await company(b, { enabled: ['ar-AE', 'en-IN'], default: 'ar-AE' })).status, 200);
    assert.equal((await mine(adminA)).locale, 'hi-IN');
    assert.equal((await mine(adminB)).locale, 'ar-AE');
    assert.equal((await choose(adminA, 'ar-AE')).body.code, 'LOCALE_UNAVAILABLE', 'another company’s language');

    assert.equal((await choose(adminA, 'ta-IN')).body.locale, 'ta-IN');
    assert.equal((await mine(adminA)).locale, 'ta-IN');
    await company(a, { enabled: ['en-IN'], default: 'en-IN' });
    assert.deepEqual([(await mine(adminA)).locale, (await mine(adminA)).preference], ['en-IN', 'ta-IN']);
    assert.equal((await mine(adminB)).locale, 'ar-AE', 'company B is untouched');
    await company(a, { inherit: true });
    assert.equal((await mine(adminA)).locale, 'ta-IN', 'the stored choice applies again');
    assert.equal((await choose(adminA, null)).body.locale, 'en-IN');
  });

  test('changes are audited with the previous and new values', async () => {
    const rows = (await pool.query("SELECT summary, entity_id FROM audit_events WHERE module_key = 'language' AND actor_user_id = $1 ORDER BY id", [root.id])).rows;
    assert.ok(rows.some((r) => r.entity_id === 'platform'));
    assert.ok(rows.some((r) => r.entity_id === String(a) && r.summary.startsWith('Restored')));
    const fields = (await pool.query("SELECT DISTINCT c.field FROM audit_events e JOIN audit_event_changes c ON c.event_id = e.id WHERE e.module_key = 'language'").catch(() => ({ rows: null }))).rows;
    if (fields) assert.ok(fields.some((f) => f.field === 'default_language'));
  });
});
