import './setup.js';
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { ACCURACY_LIMIT_M, distanceMetres, evaluateFence, isLatitude, isLongitude, isRadius } from '../utils/geofence.js';
import { evaluateCheckIn } from '../services/locationService.js';
import { cleanup, SKIP_NO_DATABASE } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';

after(async () => {
  await pool.query("UPDATE company_settings SET office_latitude = NULL, office_longitude = NULL, office_radius_m = NULL, office_restriction_enabled = false, office_name = NULL WHERE id = 1").catch(() => {});
  await cleanup();
  await closePool();
});

// Deterministic fixtures: 0.001 degrees of latitude is 111.195 m on the sphere used by the service.
const OFFICE = { latitude: 13.0827, longitude: 80.2707 };
const north = (metres) => ({ latitude: OFFICE.latitude + metres / 111194.9266, longitude: OFFICE.longitude });
const fence = { ...OFFICE, radius_m: 150, enabled: true };
const at = (p, accuracy_m = 10) => ({ ...p, accuracy_m });

describe('geofence maths and policy (pure)', () => {
  test('Haversine distance is accurate and symmetric', () => {
    assert.equal(distanceMetres(10, 20, 10, 20), 0);
    assert.ok(Math.abs(distanceMetres(0, 0, 0, 1) - 111195.08) < 0.5);
    assert.ok(Math.abs(distanceMetres(0, 179.5, 0, -179.5) - 111195.08) < 0.5, 'across the antimeridian');
    assert.equal(distanceMetres(13.0827, 80.2707, 13.0900, 80.2800), distanceMetres(13.0900, 80.2800, 13.0827, 80.2707));
  });

  test('inside, outside and exactly on the boundary (inclusive)', () => {
    const inside = evaluateFence(fence, at(north(90)));
    assert.deepEqual([inside.status, inside.within_radius, inside.reliable], ['inside', true, true]);
    assert.ok(Math.abs(inside.distance_m - 90) < 0.5, `distance ${inside.distance_m}`);
    assert.equal(evaluateFence(fence, at(north(151))).status, 'outside');
    // The boundary is inclusive: a radius that just covers the distance accepts it, one metre less refuses it.
    const d = distanceMetres(OFFICE.latitude, OFFICE.longitude, north(150).latitude, OFFICE.longitude);
    assert.equal(evaluateFence({ ...fence, radius_m: Math.ceil(d) }, at(north(150))).status, 'inside');
    assert.equal(evaluateFence({ ...fence, radius_m: Math.floor(d) - 1 }, at(north(150))).status, 'outside');
    assert.equal(evaluateFence({ ...fence, radius_m: 100 }, at({ latitude: OFFICE.latitude, longitude: OFFICE.longitude })).distance_m, 0);
  });

  test('invalid coordinates, missing and poor accuracy are never accepted as evidence', () => {
    for (const bad of [{ latitude: 91, longitude: 0 }, { latitude: 0, longitude: 181 }, { latitude: NaN, longitude: 0 }, { latitude: '13', longitude: '80' }, { latitude: null, longitude: null }, {}]) {
      assert.equal(evaluateFence(fence, { ...bad, accuracy_m: 5 }).status, 'invalid_location', JSON.stringify(bad));
    }
    assert.equal(evaluateFence(fence, { ...OFFICE }).status, 'poor_accuracy', 'accuracy missing');
    assert.equal(evaluateFence(fence, { ...OFFICE, accuracy_m: -1 }).status, 'poor_accuracy');
    const poor = evaluateFence(fence, at(OFFICE, ACCURACY_LIMIT_M + 1));
    assert.deepEqual([poor.status, poor.within_radius, poor.reliable], ['poor_accuracy', false, false]);
    assert.equal(evaluateFence(fence, at(OFFICE, ACCURACY_LIMIT_M)).status, 'inside', 'the limit itself is acceptable');
  });

  test('disabled and unconfigured fences', () => {
    assert.equal(evaluateFence({ ...fence, enabled: false }, at(north(5000))).status, 'not_required');
    assert.equal(evaluateFence(null, at(OFFICE)).status, 'not_required');
    assert.equal(evaluateFence({ latitude: null, longitude: null, radius_m: null, enabled: true }, at(OFFICE)).status, 'not_configured');
    assert.equal(evaluateFence({ ...fence, radius_m: 0 }, at(OFFICE)).status, 'not_configured');
  });

  test('range helpers', () => {
    assert.deepEqual([isLatitude(90), isLatitude(-90.0001), isLongitude(-180), isLongitude(180.1), isRadius(10), isRadius(9), isRadius(5000), isRadius(5001), isRadius(150.5)], [true, false, true, false, true, false, true, false, false]);
  });
});

describe('check-in decision with real configuration (database)', { skip: SKIP_NO_DATABASE }, () => {
  const setOffice = (staff, body = {}) => api('put', '/company-settings/office-location', staff.admin, { name: 'Head office', ...OFFICE, radius_m: 150, ...body });

  test('office fence: restriction off allows; on enforces the radius; saved coordinates survive turning it off', async () => {
    const staff = await makeStaff();
    await pool.query('UPDATE company_settings SET office_restriction_enabled = false WHERE id = 1');
    assert.equal((await evaluateCheckIn(staff.accountant, at(north(9000)))).allowed, true, 'off = not required');
    assert.equal((await setOffice(staff)).status, 200);
    assert.equal((await api('patch', '/company-settings/office-location/status', staff.admin, { enabled: true })).status, 200);
    const near = await evaluateCheckIn(staff.accountant, at(north(90)));
    assert.deepEqual([near.allowed, near.status, near.matched.kind], [true, 'inside', 'office']);
    const far = await evaluateCheckIn(staff.accountant, at(north(400)));
    assert.deepEqual([far.allowed, far.status], [false, 'outside']);
    assert.equal((await evaluateCheckIn(staff.accountant, at(north(10), 500))).status, 'poor_accuracy');
    assert.equal((await api('patch', '/company-settings/office-location/status', staff.admin, { enabled: false })).status, 200);
    assert.equal((await evaluateCheckIn(staff.accountant, at(north(9000)))).allowed, true);
    const kept = (await api('get', '/company-settings/office-location', staff.admin)).body.office;
    assert.deepEqual([kept.latitude, kept.longitude, kept.radius_m, kept.restriction_enabled], [OFFICE.latitude, OFFICE.longitude, 150, false]);
    assert.equal((await api('patch', '/company-settings/office-location/status', staff.admin, { enabled: true })).body.office.restriction_enabled, true, 're-enabled from saved values');
    await pool.query('UPDATE company_settings SET office_restriction_enabled = false WHERE id = 1');
  });

  test('assigned project site is authorised; another engineer\'s site and unassigned projects are not', async () => {
    const staff = await makeStaff();
    await pool.query('UPDATE company_settings SET office_restriction_enabled = false WHERE id = 1');
    const { project } = await makeProject(staff.admin, { withPhases: false, site_engineer_id: staff.engineer.id });
    const other = (await makeProject(staff.admin, { withPhases: false, site_engineer_id: staff.otherEngineer.id })).project;
    const site = { latitude: 12.9716, longitude: 77.5946 };
    for (const p of [project, other]) assert.equal((await api('put', `/projects/${p.id}/site-location`, staff.admin, { ...site, radius_m: 200 })).status, 200);
    const here = at({ latitude: site.latitude + 0.0005, longitude: site.longitude }); // about 55 m away
    const mine = await evaluateCheckIn(staff.engineer, here, { projectId: project.id });
    assert.deepEqual([mine.allowed, mine.status, mine.matched.project_id], [true, 'inside', project.id]);
    const notMine = await evaluateCheckIn(staff.engineer, here, { projectId: other.id });
    assert.deepEqual([notMine.allowed, notMine.status], [false, 'unauthorized_site']);
    assert.equal((await evaluateCheckIn(staff.accountant, here, { projectId: project.id })).status, 'unauthorized_site', 'other roles are not widened');
    // without naming a site, the engineer's own assigned site counts; the other engineer's does not
    assert.equal((await evaluateCheckIn(staff.engineer, here)).allowed, true);
    assert.equal((await evaluateCheckIn(staff.otherEngineer, here)).allowed, true, 'their own site is enabled');
    assert.equal((await evaluateCheckIn(staff.accountant, here)).allowed, true, 'no enabled fence applies to an accountant, so nothing is required');
    await api('patch', `/projects/${project.id}/site-location/status`, staff.admin, { enabled: false });
    assert.equal((await evaluateCheckIn(staff.engineer, at({ latitude: 0, longitude: 0 }), { projectId: project.id })).status, 'not_required');
    assert.equal((await evaluateCheckIn(staff.engineer, at(site), { projectId: 987654321 })).status, 'unauthorized_site');
  });
});
