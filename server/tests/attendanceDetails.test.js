// Attendance details: per-press address, device and geofence records. Positions are simulated, and the geocoder is replaced by
// a stub, so nothing here proves real GPS behaviour or the public provider's availability.
import './setup.js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { initSchema } from '../models/initSchema.js';
import { reverseGeocode, setGeocoderForTests } from '../services/geocodingService.js';
import { describeDevice } from '../utils/deviceInfo.js';
import { today as businessToday } from '../services/projectValidation.js';
import { cleanup, createUser, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeStaff } from './projectHelpers.js';

const OFFICE = { name: `${TEST_PREFIX} office`, latitude: 12.9716, longitude: 77.5946, radius_m: 150 };
const at = (dLat = 0, accuracy = 10) => ({ latitude: 12.9716 + dLat, longitude: 77.5946, accuracy_m: accuracy, location_captured_at: new Date().toISOString() });
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0';

describe('device description', () => {
  test('reads type, system and browser without inventing a model', () => {
    assert.deepEqual(describeDevice(ANDROID), { type: 'Mobile', os: 'Android', os_version: null, browser: 'Chrome', browser_version: '141.0.0.0', model: null, source: 'browser' });
    assert.equal(describeDevice(WINDOWS).browser, 'Edge');
    assert.equal(describeDevice(WINDOWS).type, 'Desktop');
    assert.equal(describeDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', { max_touch_points: 5 }).type, 'Tablet');
    assert.equal(describeDevice(ANDROID, { model: 'Pixel 9<script>' }).model, 'Pixel 9script');
    assert.equal(describeDevice('curl/8.0'), null);
  });
});

describe('reverse geocoding', () => {
  const calls = [];
  after(() => { delete process.env.GEOCODER_PROVIDER; setGeocoderForTests(null); });
  beforeEach(() => { calls.length = 0; process.env.GEOCODER_PROVIDER = 'nominatim'; });

  test('sends only coordinates, keeps only returned parts, caches', async () => {
    setGeocoderForTests(async (url, options) => { calls.push({ url, options }); return { ok: true, status: 200, json: async () => ({ display_name: '1, Test Road, Testville', address: { road: 'Test Road', city: 'Testville', country: 'India' } }) }; });
    const first = await reverseGeocode(12.5, 77.5);
    assert.equal(first.status, 'resolved');
    assert.deepEqual(first.components, { road: 'Test Road', city: 'Testville', country: 'India' });
    await reverseGeocode(12.5, 77.5);
    assert.equal(calls.length, 1);
    assert.deepEqual([...new URL(calls[0].url).searchParams.keys()].sort(), ['addressdetails', 'format', 'lat', 'lon', 'zoom']);
    assert.ok(!/@example|name=/.test(calls[0].url));
  });

  test('failures are reported, never thrown', async () => {
    setGeocoderForTests(async () => { throw new Error('offline'); });
    assert.equal((await reverseGeocode(10, 10)).reason, 'unreachable');
    setGeocoderForTests(async () => ({ ok: false, status: 429 }));
    assert.equal((await reverseGeocode(10, 11)).reason, 'rate_limited');
    assert.equal((await reverseGeocode(200, 11)).reason, 'invalid_coordinates');
    process.env.GEOCODER_PROVIDER = 'off';
    assert.equal((await reverseGeocode(10, 12)).status, 'disabled');
  });
});

describe('attendance details (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  let staff;
  let original;
  before(async () => {
    await initSchema();
    staff = await makeStaff();
    original = (await pool.query('SELECT office_name, office_latitude, office_longitude, office_radius_m, office_restriction_enabled FROM company_settings WHERE id = 1')).rows[0];
    process.env.GEOCODER_PROVIDER = 'nominatim';
  });
  after(async () => {
    await pool.query('UPDATE company_settings SET office_name = $1, office_latitude = $2, office_longitude = $3, office_radius_m = $4, office_restriction_enabled = $5 WHERE id = 1',
      [original.office_name, original.office_latitude, original.office_longitude, original.office_radius_m, original.office_restriction_enabled]);
    delete process.env.GEOCODER_PROVIDER;
    setGeocoderForTests(null);
    await cleanup();
    await closePool();
  });

  const fresh = async (role = 'site_engineer') => { const u = await createUser({ role }); await pool.query("UPDATE users SET created_at = created_at - interval '40 days' WHERE id = $1", [u.id]); return u; };
  const office = async (on) => {
    if (on) assert.equal((await api('put', '/company-settings/office-location', staff.admin, OFFICE)).status, 200);
    assert.equal((await api('patch', '/company-settings/office-location/status', staff.admin, { enabled: on })).status, 200);
  };
  const stub = () => setGeocoderForTests(async (url) => ({ ok: true, status: 200, json: async () => ({ display_name: `Stub address for ${new URL(url).searchParams.get('lat')}`, address: { city: 'Testville' } }) }));

  test('check-in and check-out keep separate address, device and geofence records, and history does not change', async () => {
    stub();
    await office(true);
    const u = await fresh();
    assert.equal((await api('post', '/attendance/check-in', u, at(0.0001), { 'User-Agent': ANDROID })).status, 201);
    assert.equal((await api('post', '/attendance/check-out', u, at(0.01), { 'User-Agent': WINDOWS })).status, 200);
    const day = businessToday();
    const mine = await api('get', `/attendance/me/days/${day}`, u);
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    const { check_in: a, check_out: b } = mine.body;
    assert.equal(a.device.type, 'Mobile');
    assert.equal(b.device.browser, 'Edge');
    assert.notEqual(a.latitude, b.latitude);
    assert.match(a.geocode.address, /^Stub address/);
    assert.notEqual(a.geocode.address, b.geocode.address);
    assert.equal(a.fence.result, 'within');
    assert.equal(a.fence.radius_m, 150);
    assert.equal(b.fence.result, 'not_required');
    assert.ok(b.fence.distance_m > 1000);
    // Later configuration changes leave the old result alone.
    assert.equal((await api('put', '/company-settings/office-location', staff.admin, { ...OFFICE, radius_m: 20, latitude: 13.5, updated_at: (await api('get', '/company-settings', staff.admin)).body.company?.updated_at })).status < 500, true);
    const again = await api('get', `/staff-attendance/monitor/${u.id}/${day}`, staff.admin);
    assert.equal(again.body.check_in.fence.radius_m, 150);
    assert.equal(again.body.check_in.fence.result, 'within');
  });

  test('a provider failure never fails attendance, and coordinates are kept', async () => {
    setGeocoderForTests(async () => { throw new Error('offline'); });
    await office(false);
    const u = await fresh();
    assert.equal((await api('post', '/attendance/check-in', u, at(0.02), {})).status, 201);
    const res = await api('get', `/attendance/me/days/${businessToday()}`, u);
    assert.equal(res.body.check_in.geocode.status, 'failed');
    assert.equal(res.body.check_in.latitude, 12.9916);
    assert.equal(res.body.check_in.device, null);
    assert.equal(res.body.check_in.fence.result, 'not_required');
  });

  test('records from before these fields show no invented values', async () => {
    const u = await fresh();
    await pool.query("INSERT INTO staff_attendance_sessions (user_id, work_date, check_in_at, location_type, verification) VALUES ($1, $2, now(), 'not_required', 'not_required')", [u.id, businessToday()]);
    const res = await api('get', `/attendance/me/days/${businessToday()}`, u);
    assert.equal(res.body.check_in.location_recorded, false);
    assert.equal(res.body.check_in.device, null);
    assert.equal(res.body.check_in.fence, null);
  });

  test('only the owner, an admin or a project manager in scope can read location and device details', async () => {
    const owner = await fresh();
    const day = businessToday();
    for (const other of [staff.accountant, staff.buyer, staff.engineer, staff.client, staff.vendor]) {
      assert.equal((await api('get', `/staff-attendance/monitor/${owner.id}/${day}`, other)).status, 403, other.role);
    }
    assert.equal((await api('get', `/staff-attendance/monitor/${owner.id}/${day}`, staff.pm)).status, 404);
    assert.equal((await api('get', `/attendance/me/days/${day}`, staff.client)).status, 403);
    const own = await api('get', `/attendance/me/days/${day}`, staff.accountant);
    assert.equal(own.body.employee.user_id, staff.accountant.id);
  });
});
