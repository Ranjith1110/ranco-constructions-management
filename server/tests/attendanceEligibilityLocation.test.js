import './setup.js';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { initSchema } from '../models/initSchema.js';
import { cleanup, createUser, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';
import { today as businessToday } from '../services/projectValidation.js';
import { addDays, eachDate, weekday } from '../utils/attendanceCalendar.js';
import { attendanceStartDate, startDateSql } from '../utils/attendanceEligibility.js';

const sql = (text, params) => pool.query(text, params);
const OFFICE = { name: `${TEST_PREFIX} Main Office`, latitude: 12.9716, longitude: 77.5946, radius_m: 150 };
const at = (dLat = 0, dLon = 0, accuracy = 10) => ({ latitude: 12.9716 + dLat, longitude: 77.5946 + dLon, accuracy_m: accuracy, location_captured_at: new Date().toISOString() });
let counter = 0;
const key = () => `ek${Date.now()}${(counter += 1)}abcd`;

describe('attendance eligibility and check-in/out locations (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  let staff; let originalOffice; let originalPolicy;
  before(async () => {
    await initSchema();
    staff = await makeStaff();
    originalOffice = (await sql('SELECT office_name, office_latitude, office_longitude, office_radius_m, office_restriction_enabled FROM company_settings WHERE id = 1')).rows[0];
    originalPolicy = (await sql('SELECT weekly_off_days FROM staff_attendance_policy WHERE id = 1')).rows[0].weekly_off_days;
  });
  after(async () => {
    await sql('UPDATE company_settings SET office_name = $1, office_latitude = $2, office_longitude = $3, office_radius_m = $4, office_restriction_enabled = $5 WHERE id = 1',
      [originalOffice.office_name, originalOffice.office_latitude, originalOffice.office_longitude, originalOffice.office_radius_m, originalOffice.office_restriction_enabled]);
    await sql('UPDATE staff_attendance_policy SET weekly_off_days = $1 WHERE id = 1', [originalPolicy]);
    await sql('DELETE FROM staff_holidays WHERE name LIKE $1', [`${TEST_PREFIX}%`]);
    await cleanup();
    await closePool();
  });
  const officeOn = async (on) => {
    if (on) assert.equal((await api('put', '/company-settings/office-location', staff.admin, OFFICE)).status, 200);
    assert.equal((await api('patch', '/company-settings/office-location/status', staff.admin, { enabled: on })).status, 200);
  };
  const made = async (role, createdAt) => { // createdAt: naive local timestamp text, or null for "just now"
    const u = await createUser({ role });
    if (createdAt) await sql('UPDATE users SET created_at = $2 WHERE id = $1', [u.id, createdAt]);
    return u;
  };
  const old = (role = 'site_engineer') => made(role, '2025-01-01 09:00:00');
  const today = () => businessToday();

  // ---- Requirement 1: eligibility -------------------------------------------------------------------------------

  test('a user created mid-month: earlier days are not applicable and are counted nowhere', async () => {
    await sql('UPDATE staff_attendance_policy SET weekly_off_days = $1 WHERE id = 1', [[0]]);
    const u = await made('site_engineer', '2026-10-11 10:00:00');
    assert.equal(await attendanceStartDate(pool, u.id), '2026-10-11');
    const cal = (await api('get', '/attendance/me/calendar?month=2026-10', u)).body;
    const before = cal.days.filter((d) => d.date < '2026-10-11');
    assert.equal(before.length, 10);
    assert.ok(before.every((d) => d.status === 'not_joined' && d.label === 'Before joining'), 'neutral, never absent');
    const s = cal.summary;
    assert.equal(s.not_applicable_days, 10);
    assert.equal(s.eligible_days, 21, '31 days minus the 10 before the account existed');
    const sundays = eachDate('2026-10-11', '2026-10-31').filter((d) => weekday(d) === 0).length;
    assert.equal(s.working_days, 21 - sundays, 'working days come from the eligible period only, minus weekly offs');
    assert.equal(s.absent_days, 0);
    assert.equal(s.unmarked_days, 21 - sundays, 'nothing was marked, so nothing is absent; unmarked is not absence');
    assert.equal(s.attendance_percentage, 0);
    // The percentage uses only applicable days: two real days out of the working days in the period.
    await sql("INSERT INTO staff_attendance_sessions (user_id, work_date, check_in_at, check_out_at, location_type, verification) VALUES ($1, '2026-10-12', '2026-10-12 09:00+05:30', '2026-10-12 17:00+05:30', 'not_required', 'not_required'), ($1, '2026-10-13', '2026-10-13 09:00+05:30', '2026-10-13 17:00+05:30', 'not_required', 'not_required')", [u.id]);
    const s2 = (await api('get', '/attendance/me/calendar?month=2026-10', u)).body.summary;
    assert.equal(s2.present_days, 2);
    assert.equal(s2.attendance_percentage, Math.round((2 / (21 - sundays)) * 1000) / 10);
    // Sessions that somehow exist before the start date (bad historical data) are not counted either.
    await sql("INSERT INTO staff_attendance_sessions (user_id, work_date, check_in_at, location_type, verification) VALUES ($1, '2026-10-05', '2026-10-05 09:00+05:30', 'not_required', 'not_required')", [u.id]);
    const s3 = (await api('get', '/attendance/me/calendar?month=2026-10', u)).body.summary;
    assert.equal(s3.present_days, 2, 'a record dated before the start date is ignored, not counted as Present');
    assert.equal((await api('get', '/attendance/me/history?month=2026-10', u)).body.days.some((d) => d.date < '2026-10-11'), false, 'history does not list days before the start');
    // the previous month: the user did not exist at all
    const prev = (await api('get', '/attendance/me/calendar?month=2026-09', u)).body;
    assert.equal(prev.summary.eligible_days, 0);
    assert.equal(prev.summary.attendance_percentage, null);
    await sql('UPDATE staff_attendance_policy SET weekly_off_days = $1 WHERE id = 1', [originalPolicy]);
  });

  test('nothing can be recorded, corrected or requested before the start date; the start day itself is allowed', async () => {
    const u = await made('site_engineer', '2026-10-11 10:00:00');
    const refused = await api('post', '/staff-attendance/corrections', staff.admin, { user_id: u.id, date: '2026-10-10', classification: 'present', reason: 'backdating attempt' });
    assert.equal(refused.status, 400);
    assert.equal(refused.body.code, 'BEFORE_JOINING');
    assert.equal((await api('post', '/staff-attendance/corrections', staff.admin, { user_id: u.id, date: '2026-10-11', classification: 'present', reason: 'start day' })).status, 201);
    const leave = await api('post', '/leave-requests', u, { leave_type: 'casual', from_date: addDays(today(), 30), to_date: addDays(today(), 30), reason: 'fine' });
    assert.equal(leave.status, 201);
    const early = await sql("UPDATE users SET created_at = $2 WHERE id = $1", [u.id, `${addDays(today(), 10)} 09:00:00`]);
    assert.equal(early.rowCount, 1);
    const tooEarly = await api('post', '/leave-requests', u, { leave_type: 'casual', from_date: addDays(today(), 5), to_date: addDays(today(), 5), reason: 'before I existed' });
    assert.equal(tooEarly.status, 400);
    assert.equal(tooEarly.body.code, 'BEFORE_JOINING');
  });

  test('check-in is allowed from the creation day; a future joining date delays eligibility; an earlier joining date does not backdate it', async () => {
    await officeOn(false);
    const fresh = await createUser({ role: 'accountant' }); // created now
    assert.equal(await attendanceStartDate(pool, fresh.id), today());
    assert.equal((await api('get', '/attendance/me/today', fresh)).body.can_check_in, true);
    assert.equal((await api('post', '/attendance/check-in', fresh, {})).status, 201, 'a new account can check in on the day it was created');
    assert.equal((await sql('SELECT COUNT(*)::int AS n FROM staff_attendance_sessions WHERE user_id = $1', [fresh.id])).rows[0].n, 1, 'and creating an account made no records by itself');
    const later = await createUser({ role: 'accountant' });
    await sql('UPDATE users SET joining_date = $2 WHERE id = $1', [later.id, addDays(today(), 7)]);
    assert.equal(await attendanceStartDate(pool, later.id), addDays(today(), 7));
    const t = (await api('get', '/attendance/me/today', later)).body;
    assert.equal(t.can_check_in, false);
    const refused = await api('post', '/attendance/check-in', later, {});
    assert.equal(refused.status, 403);
    assert.equal(refused.body.code, 'BEFORE_JOINING');
    const backdated = await made('accountant', '2026-10-11 10:00:00');
    await sql("UPDATE users SET joining_date = '2024-01-01' WHERE id = $1", [backdated.id]);
    assert.equal(await attendanceStartDate(pool, backdated.id), '2026-10-11', 'a joining date before the account existed does not backdate attendance');
  });

  test('profile, role and password changes never move the start date', async () => {
    const u = await made('site_engineer', '2026-10-11 10:00:00');
    const before = await attendanceStartDate(pool, u.id);
    await sql("UPDATE users SET name = 'Renamed', role = 'accountant', designation = 'Lead', password_hash = password_hash, updated_at = now() WHERE id = $1", [u.id]);
    assert.equal(await attendanceStartDate(pool, u.id), before);
  });

  test('the business time zone decides the date around midnight, whatever time zone the database server uses', async () => {
    const derive = async (dbZone, naive) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SET LOCAL TIME ZONE '${dbZone}'`);
        const r = await client.query(`SELECT ${startDateSql('u')}::text AS d FROM (SELECT $1::timestamp AS created_at, NULL::date AS joining_date) u`, [naive]);
        await client.query('ROLLBACK');
        return r.rows[0].d;
      } finally { client.release(); }
    };
    // Business zone is Asia/Kolkata (UTC+05:30).
    assert.equal(await derive('Asia/Kolkata', '2026-12-14 23:30:00'), '2026-12-14');
    assert.equal(await derive('Asia/Kolkata', '2026-12-15 00:30:00'), '2026-12-15');
    assert.equal(await derive('UTC', '2026-12-14 18:00:00'), '2026-12-14', '18:00 UTC is 23:30 in Kolkata, still the 14th');
    assert.equal(await derive('UTC', '2026-12-14 19:00:00'), '2026-12-15', '19:00 UTC is 00:30 in Kolkata, already the 15th');
    assert.equal(await derive('America/New_York', '2026-12-14 14:00:00'), '2026-12-15', '14:00 New York is 00:30 next day in Kolkata');
  });

  test('payroll only considers staff whose attendance had started by the end of the month, and changes no amounts', async () => {
    const month = today().slice(0, 7);
    const paid = await old('accountant');
    const notYet = await old('procurement_officer');
    await sql("UPDATE users SET joining_date = '2020-01-01' WHERE id = ANY($1)", [[paid.id, notYet.id]]);
    for (const u of [paid, notYet]) assert.equal((await api('put', `/payroll/staff/${u.id}/salary`, staff.admin, { monthly_salary: 30000, effective_from: '2020-01-01' })).status, 200);
    await sql("UPDATE users SET created_at = $2 WHERE id = $1", [notYet.id, `${addDays(today(), 60)} 09:00:00`]);
    await sql("DELETE FROM payroll_lines l USING payroll_runs r WHERE l.run_id = r.id AND r.pay_month = $1 AND NOT EXISTS (SELECT 1 FROM payroll_payments p WHERE p.line_id = l.id)", [`${month}-01`]);
    await sql("DELETE FROM payroll_runs WHERE pay_month = $1 AND NOT EXISTS (SELECT 1 FROM payroll_lines l WHERE l.run_id = payroll_runs.id)", [`${month}-01`]);
    const run = (await api('post', '/payroll/runs', staff.admin, { pay_month: month }, { 'Idempotency-Key': key() })).body.run;
    const calc = (await api('post', `/payroll/runs/${run.id}/calculate`, staff.admin, {})).body;
    const ids = calc.lines.map((l) => l.user_id);
    assert.ok(ids.includes(paid.id));
    assert.ok(!ids.includes(notYet.id), 'an account that did not yet exist this month gets no salary line');
    const line = calc.lines.find((l) => l.user_id === paid.id);
    assert.equal(Number(line.base_salary), 30000);
    assert.equal(Number(line.net_salary), 30000, 'no attendance deduction is applied');
    assert.equal(line.snapshot.attendance_used, false);
    assert.equal((await api('post', `/payroll/runs/${run.id}/cancel`, staff.admin, { reason: 'cleanup' })).status, 200);
  });

  // ---- Requirement 3: locations ------------------------------------------------------------------------------------

  test('check-in and check-out store separate, fresh readings; refresh keeps them; both are visible to the administrator', async () => {
    await officeOn(true);
    const u = await old();
    const ci = await api('post', '/attendance/check-in', u, at(0.0003), { 'Idempotency-Key': key() });
    assert.equal(ci.status, 201, JSON.stringify(ci.body));
    assert.equal(ci.body.session.check_in_address, OFFICE.name, 'the saved office names the place; no external geocoder');
    assert.equal(ci.body.session.check_in_geofence, 'inside');
    const t0 = await api('get', '/attendance/me/today', u);
    assert.equal(t0.body.session.location_recorded, true);
    assert.equal(t0.body.session.check_out_location_recorded, false);
    const outReading = at(0.02, 0.02, 25); // far from the office: checking out elsewhere is legitimate
    const co = await api('post', '/attendance/check-out', u, outReading, { 'Idempotency-Key': key() });
    assert.equal(co.status, 200, JSON.stringify(co.body));
    const row = (await sql('SELECT check_in_latitude::float8 AS ilat, check_in_longitude::float8 AS ilon, check_in_accuracy_m::float8 AS iacc, check_in_captured_at, check_in_geofence, check_out_latitude::float8 AS olat, check_out_longitude::float8 AS olon, check_out_accuracy_m::float8 AS oacc, check_out_captured_at, check_out_address, check_out_geofence FROM staff_attendance_sessions WHERE user_id = $1', [u.id])).rows[0];
    assert.ok(Math.abs(row.ilat - 12.9719) < 1e-6 && Math.abs(row.olat - 12.9916) < 1e-6, 'two different coordinates, stored separately');
    assert.equal(row.iacc, 10); assert.equal(row.oacc, 25);
    assert.ok(row.check_in_captured_at && row.check_out_captured_at);
    assert.equal(row.check_out_geofence, 'outside');
    assert.equal(row.check_out_address, null, 'no label is invented for an unknown place');
    // persistence after "refresh": a new request reads it back from the database
    const again = (await api('get', '/attendance/me/today', u)).body.session;
    assert.equal(again.check_out_location_recorded, true);
    // administrator monitoring
    const date = today();
    const detail = (await api('get', `/staff-attendance/monitor/${u.id}/${date}`, staff.admin)).body;
    assert.equal(detail.employee.user_id, u.id);
    assert.ok(Math.abs(detail.check_in.latitude - 12.9719) < 1e-6);
    assert.ok(Math.abs(detail.check_out.latitude - 12.9916) < 1e-6);
    assert.equal(detail.check_in.address, OFFICE.name);
    assert.equal(detail.check_out.geofence, 'outside');
    assert.equal(detail.status.state, 'checked_out');
    assert.ok(detail.duration_seconds >= 0);
    // The audit trail never carries coordinates.
    const audit = (await sql("SELECT detail::text AS d FROM auth_audit_log WHERE actor_id = $1 AND event_type IN ('staff_checked_in', 'staff_checked_out')", [u.id])).rows.map((r) => r.d).join(' ');
    assert.ok(audit.length > 0);
    assert.ok(!/12\.97|12\.99|77\.59|77\.61|latitude|longitude/.test(audit), audit);
    await officeOn(false);
  });

  test('bad readings are refused clearly and never recorded as a success; a check-out without a location is still allowed', async () => {
    await officeOn(true);
    const u = await old();
    const bad = async (body, status, code) => { const r = await api('post', '/attendance/check-in', u, body); assert.equal(r.status, status, JSON.stringify(r.body)); assert.equal(r.body.code, code); };
    await bad({}, 422, 'LOCATION_REQUIRED');
    await bad({ latitude: 91, longitude: 77, accuracy_m: 10 }, 400, 'LOCATION_INVALID');
    await bad({ latitude: 'x', longitude: 77, accuracy_m: 10 }, 400, 'LOCATION_INVALID');
    await bad({ latitude: 12.97, longitude: 77.59, accuracy_m: -1 }, 400, 'LOCATION_INVALID');
    await bad({ ...at(), location_captured_at: new Date(Date.now() - 3600_000).toISOString() }, 400, 'LOCATION_STALE');
    await bad({ ...at(), location_captured_at: 'not a time' }, 400, 'LOCATION_INVALID');
    await bad(at(0, 0, 400), 403, 'LOCATION_POOR_ACCURACY');
    await bad(at(0.02), 403, 'LOCATION_OUTSIDE');
    assert.equal((await sql('SELECT COUNT(*)::int AS n FROM staff_attendance_sessions WHERE user_id = $1', [u.id])).rows[0].n, 0, 'nothing was stored by any refused attempt');
    assert.equal((await api('post', '/attendance/check-in', u, at(0.0002))).status, 201);
    assert.equal((await api('post', '/attendance/check-in', u, at(0.0002))).status, 409, 'duplicate check-in');
    const badOut = await api('post', '/attendance/check-out', u, { latitude: 200, longitude: 77, accuracy_m: 5 });
    assert.equal(badOut.status, 400);
    assert.equal((await api('get', '/attendance/me/today', u)).body.state, 'checked_in', 'a refused check-out leaves the session open');
    const out = await api('post', '/attendance/check-out', u, {});
    assert.equal(out.status, 200);
    assert.equal(out.body.session.check_out_location_recorded, false, 'no location was sent, so none is invented, and the check-in position is not reused');
    assert.equal((await api('post', '/attendance/check-out', u, {})).status, 409, 'duplicate check-out');
    const detail = (await api('get', `/staff-attendance/monitor/${u.id}/${today()}`, staff.admin)).body;
    assert.equal(detail.check_out.location_recorded, false);
    assert.equal(detail.check_out.latitude, undefined);
    await officeOn(false);
  });

  // ---- Requirements 4, 5, 6: monitoring and scope -------------------------------------------------------------------

  test('the monitor is read from the same records, scoped on the server, with correct counts, filters and legacy rows', async () => {
    await officeOn(false);
    const pm = staff.pm;
    const engA = await old(); const engB = await old(); const acct = await old('accountant'); const engOther = await old();
    const projA = (await makeProject(staff.admin, { withPhases: false, name: `${TEST_PREFIX} Alpha`, budget: 100000, site_engineer_id: engA.id })).project;
    await makeProject(staff.admin, { withPhases: false, name: `${TEST_PREFIX} Beta`, budget: 100000, site_engineer_id: engB.id });
    const projC = (await makeProject(staff.admin, { withPhases: false, name: `${TEST_PREFIX} Gamma`, budget: 100000, site_engineer_id: engOther.id })).project;
    // A checks in and out; B checks in and stays; the accountant has no project; engOther has approved leave today.
    assert.equal((await api('post', '/attendance/check-in', engA, at())).status, 201);
    assert.equal((await api('post', '/attendance/check-out', engA, at(0.0002))).status, 200);
    assert.equal((await api('post', '/attendance/check-in', engB, at())).status, 201);
    await sql("INSERT INTO leave_requests (user_id, leave_type, from_date, to_date, half_day, days, reason, status, pay_class, reviewed_by, reviewed_at) VALUES ($1, 'casual', $2, $2, false, 1, 'x', 'approved', 'paid', $3, now())", [engOther.id, today(), staff.admin.id]);
    const adm = (await api('get', `/staff-attendance/monitor?project_id=${projA.id}`, staff.admin)).body;
    assert.deepEqual([adm.summary.total_eligible, adm.summary.checked_in, adm.summary.checked_out, adm.summary.currently_working, adm.summary.not_checked_in, adm.summary.on_leave], [1, 1, 1, 0, 0, 0]);
    assert.equal(adm.rows[0].user_id, engA.id);
    assert.equal(adm.rows[0].project_name, `${TEST_PREFIX} Alpha`);
    assert.equal(adm.rows[0].check_in_location.text, OFFICE.name, 'the saved office names the place');
    const all = (await api('get', '/staff-attendance/monitor?limit=100', staff.admin)).body;
    const nameOf = async (u) => (await sql('SELECT name FROM users WHERE id = $1', [u.id])).rows[0].name;
    const one = async (viewer, u) => (await api('get', `/staff-attendance/monitor?search=${encodeURIComponent(await nameOf(u))}&limit=100`, viewer)).body.rows.find((x) => x.user_id === u.id);
    assert.equal((await one(staff.admin, engA)).state, 'checked_out');
    assert.equal((await one(staff.admin, engB)).state, 'working');
    assert.equal((await one(staff.admin, engOther)).state, 'on_leave');
    assert.equal((await one(staff.admin, acct)).state, 'not_checked_in');
    assert.equal((await one(staff.admin, engA)).duration_seconds >= 0, true);
    assert.equal((await one(staff.admin, engB)).duration_seconds, null, 'an open session has no fixed duration');
    assert.ok(all.summary.checked_in >= 2 && all.summary.currently_working >= 1 && all.summary.on_leave >= 1);
    // filters and pagination
    const filtered = (await api('get', '/staff-attendance/monitor?state=working&limit=100', staff.admin)).body;
    assert.ok(filtered.rows.every((r) => r.state === 'working') && filtered.rows.some((r) => r.user_id === engB.id));
    const searched = (await api('get', `/staff-attendance/monitor?search=${encodeURIComponent(await nameOf(engB))}`, staff.admin)).body;
    assert.ok(searched.rows.some((r) => r.user_id === engB.id));
    const page1 = (await api('get', '/staff-attendance/monitor?limit=1&page=1', staff.admin)).body;
    const page2 = (await api('get', '/staff-attendance/monitor?limit=1&page=2', staff.admin)).body;
    assert.equal(page1.rows.length, 1); assert.notEqual(page1.rows[0].user_id, page2.rows[0].user_id); assert.equal(page1.total, all.total);
    assert.equal((await api('get', '/staff-attendance/monitor?role=accountant&limit=100', staff.admin)).body.rows.every((r) => r.role === 'accountant'), true);
    assert.equal((await api('get', '/staff-attendance/monitor?state=bogus', staff.admin)).status, 400);
    assert.equal((await api('get', `/staff-attendance/monitor?date=${addDays(today(), 1)}`, staff.admin)).status, 400, 'future dates are refused');
    // No coordinates in the list.
    assert.ok(!JSON.stringify(all).match(/latitude|longitude/));

    // Project manager: only staff on live projects; no private data by guessing ids.
    const pmView = (await api('get', '/staff-attendance/monitor?limit=100', pm)).body;
    assert.equal(pmView.scope, 'assigned_projects');
    assert.ok(await one(pm, engA) && await one(pm, engB) && await one(pm, engOther));
    assert.equal(await one(pm, acct), undefined, 'staff with no project are administrator-only');
    assert.ok(pmView.projects.some((p) => p.id === projA.id) && pmView.projects.some((p) => p.id === projC.id));
    assert.equal((await api('get', `/staff-attendance/monitor/${acct.id}/${today()}`, pm)).status, 404, 'guessing the id of out-of-scope staff reveals nothing');
    assert.equal((await api('get', `/staff-attendance/monitor/${engA.id}/${today()}`, pm)).status, 200);
    assert.equal((await api('get', '/staff-attendance/monitor?project_id=999999999', pm)).status, 404);
    await sql("UPDATE projects SET deleted_at = now() WHERE id = $1", [projA.id]);
    assert.equal(await one(pm, engA), undefined, 'staff of an archived project leave the manager scope');
    assert.equal((await api('get', `/staff-attendance/monitor/${engA.id}/${today()}`, pm)).status, 404);
    assert.equal((await api('post', '/staff-attendance/corrections', pm, { user_id: engB.id, date: today(), classification: 'absent', reason: 'x' })).status, 403, 'managers cannot change attendance');
    // everyone else is refused
    for (const user of [staff.accountant, staff.buyer, staff.engineer, staff.client, staff.vendor]) {
      assert.equal((await api('get', '/staff-attendance/monitor', user)).status, 403, user.role);
      assert.equal((await api('get', `/staff-attendance/monitor/${engB.id}/${today()}`, user)).status, 403, user.role);
    }
    assert.equal((await api('get', '/staff-attendance/monitor', { token: 'bad' })).status, 401);
  });

  test('older days: an open session is "No check-out", legacy rows without coordinates say so, and accounts created later are not counted', async () => {
    const u = await old();
    const lateAccount = await made('site_engineer', `${addDays(today(), 3)} 09:00:00`);
    const d = addDays(today(), -3);
    await sql("INSERT INTO staff_attendance_sessions (user_id, work_date, check_in_at, location_type, verification) VALUES ($1, $2, $3, 'not_required', 'not_required')", [u.id, d, `${d} 09:00+05:30`]);
    const view = (await api('get', `/staff-attendance/monitor?date=${d}&limit=100`, staff.admin)).body;
    const row = view.rows.find((r) => r.user_id === u.id);
    assert.equal(row.state, 'missing_checkout');
    assert.equal(row.check_in_location.text, 'Location not recorded');
    assert.equal(row.check_out_location.text, null);
    assert.equal(view.summary.currently_working >= 0, true);
    assert.equal(view.rows.some((r) => r.user_id === lateAccount.id), false, 'not eligible yet');
    const detail = (await api('get', `/staff-attendance/monitor/${u.id}/${d}`, staff.admin)).body;
    assert.equal(detail.check_in.location_recorded, false);
    assert.equal(detail.check_in.latitude, undefined);
    assert.equal((await api('get', `/staff-attendance/monitor/${lateAccount.id}/${today()}`, staff.admin)).status, 404);
  });

  test('migration adds the location columns once, keeps existing rows, and enforces valid ranges', async () => {
    await initSchema(); await initSchema();
    const cols = (await sql("SELECT column_name FROM information_schema.columns WHERE table_name = 'staff_attendance_sessions'")).rows.map((r) => r.column_name);
    for (const c of ['check_in_latitude', 'check_in_longitude', 'check_in_accuracy_m', 'check_in_address', 'check_in_captured_at', 'check_out_latitude', 'check_out_longitude', 'check_out_accuracy_m', 'check_out_address', 'check_out_captured_at']) assert.ok(cols.includes(c), c);
    const u = await old();
    await assert.rejects(sql("INSERT INTO staff_attendance_sessions (user_id, work_date, check_in_at, location_type, verification, check_out_latitude, check_out_longitude) VALUES ($1, '2026-01-02', now(), 'not_required', 'not_required', 95, 10)", [u.id]));
    await assert.rejects(sql("INSERT INTO staff_attendance_sessions (user_id, work_date, check_in_at, location_type, verification, check_out_latitude, check_out_longitude, check_out_accuracy_m) VALUES ($1, '2026-01-03', now(), 'not_required', 'not_required', 10, 10, -5)", [u.id]));
    assert.equal((await sql('SELECT COUNT(*)::int AS n FROM staff_attendance_sessions WHERE user_id = $1', [u.id])).rows[0].n, 0);
  });
});
