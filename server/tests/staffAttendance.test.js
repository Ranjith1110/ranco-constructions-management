import './setup.js';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { initSchema } from '../models/initSchema.js';
import { cleanup, createUser, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';
import { today as businessToday } from '../services/projectValidation.js';
import { addDays, classifyDay, eachDate, monthRange, summarise, weekday } from '../utils/attendanceCalendar.js';

// Office used by the geofence cases. Offsetting latitude by 0.0009 degrees is about 100 m; 0.0025 is about 278 m.
const OFFICE = { name: `${TEST_PREFIX} office`, latitude: 12.9716, longitude: 77.5946, radius_m: 150 };
const at = (dLat = 0, accuracy = 10) => ({ latitude: 12.9716 + dLat, longitude: 77.5946, accuracy_m: accuracy });
let counter = 0;
const key = () => `tk${Date.now()}${(counter += 1)}abcd`;
const sql = (text, params) => pool.query(text, params);

describe('staff attendance (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  let staff;
  let originalOffice;
  let originalPolicy;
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
    await sql("DELETE FROM staff_holidays WHERE name LIKE $1", [`${TEST_PREFIX}%`]);
    await cleanup();
    await closePool();
  });

  const officeOn = async (on) => {
    if (on) assert.equal((await api('put', '/company-settings/office-location', staff.admin, OFFICE)).status, 200);
    assert.equal((await api('patch', '/company-settings/office-location/status', staff.admin, { enabled: on })).status, 200);
  };
  // Accounts are created a year ago so that the dates these tests use are inside their attendance eligibility (see eligibility.test.js).
  const fresh = async (role = 'site_engineer') => { const u = await createUser({ role }); await sql("UPDATE users SET created_at = created_at - interval '400 days' WHERE id = $1", [u.id]); return u; };
  const audit = async (event, userId) => (await sql('SELECT detail FROM auth_audit_log WHERE event_type = $1 AND actor_id = $2', [event, userId])).rows;

  test('only company staff may use My Attendance', async () => {
    for (const u of [staff.client, staff.vendor, staff.admin]) assert.equal((await api('get', '/attendance/me/today', u)).status, 403, u.role);
    for (const u of [staff.engineer, staff.pm, staff.accountant, staff.buyer]) assert.equal((await api('get', '/attendance/me/today', u)).status, 200, u.role);
    assert.equal((await api('post', '/attendance/check-in', staff.client, {})).status, 403);
    const today = (await api('get', '/attendance/me/today', staff.engineer)).body;
    assert.equal(today.state, 'not_checked_in');
    assert.equal(today.can_check_in, true);
    assert.equal(today.can_check_out, false);
    assert.equal(today.session, null);
    assert.equal(today.business_date, businessToday());
  });

  test('check-in with no location restriction: saved on the server, repeats are refused, retries are idempotent', async () => {
    await officeOn(false);
    const u = await fresh();
    const k = key();
    // With no restriction the location is not checked, but the reading taken for this press is still recorded as reported.
    const first = await api('post', '/attendance/check-in', u, { ...at(0), user_id: staff.pm.id, check_in_at: '2001-01-01T00:00:00Z' }, { 'Idempotency-Key': k });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.session.location_type, 'not_required');
    assert.equal(first.body.session.verification, 'not_required');
    assert.equal(first.body.session.location_recorded, true);
    assert.ok(new Date(first.body.session.check_in_at).getFullYear() >= 2026, 'the trusted server clock is used, not the browser time');
    assert.equal((await sql('SELECT COUNT(*)::int AS n FROM staff_attendance_sessions WHERE user_id = $1', [staff.pm.id])).rows[0].n, 0, 'a user id sent by the browser is ignored');
    const replay = await api('post', '/attendance/check-in', u, {}, { 'Idempotency-Key': k });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.replayed, true);
    assert.equal(replay.body.session.id, first.body.session.id);
    const dup = await api('post', '/attendance/check-in', u, {}, { 'Idempotency-Key': key() });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, 'ALREADY_CHECKED_IN');
    assert.equal((await audit('staff_checked_in', u.id)).length, 1, 'repeated requests record one audit event');
    const today = (await api('get', '/attendance/me/today', u)).body;
    assert.equal(today.state, 'checked_in');
    assert.equal(today.can_check_in, false);
    assert.equal(today.can_check_out, true);
  });

  test('concurrent check-ins from several devices create exactly one session', async () => {
    const u = await fresh();
    const results = await Promise.all(Array.from({ length: 6 }, () => api('post', '/attendance/check-in', u, {}, { 'Idempotency-Key': key() })));
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(results.filter((r) => r.status === 409).length, 5);
    assert.equal((await sql('SELECT COUNT(*)::int AS n FROM staff_attendance_sessions WHERE user_id = $1', [u.id])).rows[0].n, 1);
    const same = key();
    const u2 = await fresh();
    const racers = await Promise.all(Array.from({ length: 4 }, () => api('post', '/attendance/check-in', u2, {}, { 'Idempotency-Key': same })));
    assert.ok(racers.every((r) => [200, 201].includes(r.status)));
    assert.equal(new Set(racers.map((r) => r.body.session.id)).size, 1);
    assert.equal((await audit('staff_checked_in', u2.id)).length, 1);
  });

  test('check-out: duration is computed on the server, duplicates and no-session requests are refused', async () => {
    const u = await fresh();
    assert.equal((await api('post', '/attendance/check-out', u, {})).body.code, 'NO_OPEN_SESSION');
    await api('post', '/attendance/check-in', u, {});
    await new Promise((r) => setTimeout(r, 1100));
    const k = key();
    const out = await api('post', '/attendance/check-out', u, { check_out_at: '1999-01-01T00:00:00Z', duration_seconds: 99999 }, { 'Idempotency-Key': k });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(out.body.session.open, false);
    assert.ok(out.body.session.duration_seconds >= 1 && out.body.session.duration_seconds < 60, `duration ${out.body.session.duration_seconds}`);
    const row = (await sql('SELECT check_in_at, check_out_at FROM staff_attendance_sessions WHERE user_id = $1', [u.id])).rows[0];
    assert.ok(row.check_out_at > row.check_in_at);
    const again = await api('post', '/attendance/check-out', u, {}, { 'Idempotency-Key': key() });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'ALREADY_CHECKED_OUT');
    assert.equal((await api('post', '/attendance/check-out', u, {}, { 'Idempotency-Key': k })).status, 200, 'the same retry returns the first result');
    assert.equal((await audit('staff_checked_out', u.id)).length, 1);
    const today = (await api('get', '/attendance/me/today', u)).body;
    assert.equal(today.state, 'checked_out');
    assert.equal(today.can_check_in, false);
    // The database itself refuses a check-out before the check-in.
    await assert.rejects(sql('UPDATE staff_attendance_sessions SET check_out_at = check_in_at - interval \'1 minute\' WHERE user_id = $1', [u.id]));
  });

  test('office geofence: verified on the server, never from browser-supplied distance or flags', async () => {
    await officeOn(true);
    try {
      const u = await fresh();
      const none = await api('post', '/attendance/check-in', u, {});
      assert.equal(none.status, 422);
      assert.equal(none.body.code, 'LOCATION_REQUIRED');
      assert.equal((await api('post', '/attendance/check-in', u, { latitude: 'abc', longitude: 77 })).body.code, 'LOCATION_INVALID');
      assert.equal((await api('post', '/attendance/check-in', u, { latitude: 123, longitude: 77, accuracy_m: 5 })).status, 400);
      assert.equal((await api('post', '/attendance/check-in', u, { ...at(0, 5000) })).body.code, 'LOCATION_POOR_ACCURACY');
      const outside = await api('post', '/attendance/check-in', u, { ...at(0.0025), distance_m: 1, within_radius: true, approved_project: true });
      assert.equal(outside.status, 403);
      assert.equal(outside.body.code, 'LOCATION_OUTSIDE');
      assert.match(outside.body.message, /allowed 150 m/);
      assert.equal((await sql('SELECT COUNT(*)::int AS n FROM staff_attendance_sessions WHERE user_id = $1', [u.id])).rows[0].n, 0, 'a refused check-in saves nothing');
      const need = (await api('get', '/attendance/me/today', u)).body.requirements;
      assert.equal(need.location_required, true);
      assert.equal(need.office_restricted, true);
      // Inside (about 100 m) and exactly at the office.
      const inside = await api('post', '/attendance/check-in', u, at(0.0009, 12));
      assert.equal(inside.status, 201, JSON.stringify(inside.body));
      assert.equal(inside.body.session.location_type, 'office');
      assert.equal(inside.body.session.verification, 'verified');
      assert.ok(inside.body.session.distance_m > 80 && inside.body.session.distance_m < 120, `distance ${inside.body.session.distance_m}`);
      // Sensitive coordinates are never in the audit trail.
      const events = await audit('staff_checked_in', u.id);
      assert.equal(events.length, 1);
      assert.equal(/12\.97|77\.59|latitude|longitude/.test(JSON.stringify(events[0].detail)), false);
      const central = (await api('get', '/audit-trail?limit=100&module=attendance', staff.admin)).body;
      assert.ok(JSON.stringify(central).includes('Checked in for work'), 'the event is in the central audit trail');
      assert.equal(/12\.97|77\.59/.test(JSON.stringify(central)), false);
      // Check-out does not need a location: the person may already have left.
      assert.equal((await api('post', '/attendance/check-out', u, {})).status, 200);
    } finally { await officeOn(false); }
  });

  test('turning the restriction off keeps the saved office and stops requiring a location', async () => {
    await officeOn(true);
    await officeOn(false);
    const saved = (await api('get', '/company-settings/office-location', staff.admin)).body.office;
    assert.equal(saved.latitude, OFFICE.latitude);
    const u = await fresh();
    assert.equal((await api('post', '/attendance/check-in', u, {})).status, 201);
  });

  test('assigned project site: only the site engineer assigned to that project can use it', async () => {
    const eng = await fresh();
    const other = await fresh();
    const { project } = await makeProject(staff.admin, { withPhases: false, site_engineer_id: eng.id });
    // Site at a different place from the office; the office restriction is on as well.
    assert.equal((await api('put', `/projects/${project.id}/site-location`, staff.admin, { latitude: 13.0827, longitude: 80.2707, radius_m: 200 })).status, 200);
    await officeOn(true);
    try {
      const site = { latitude: 13.0827, longitude: 80.2707, accuracy_m: 8 };
      const refused = await api('post', '/attendance/check-in', other, site);
      assert.equal(refused.status, 403, 'an unrelated project location cannot be used');
      assert.equal(refused.body.code, 'LOCATION_OUTSIDE');
      const need = (await api('get', '/attendance/me/today', eng)).body.requirements;
      assert.deepEqual(need.project_sites.map((s) => s.id), [project.id]);
      // Disabling the project restriction removes that fence for the engineer.
      assert.equal((await api('patch', `/projects/${project.id}/site-location/status`, staff.admin, { enabled: false })).status, 200);
      assert.equal((await api('post', '/attendance/check-in', eng, site)).status, 403);
      assert.equal((await api('patch', `/projects/${project.id}/site-location/status`, staff.admin, { enabled: true })).status, 200);
      const ok = await api('post', '/attendance/check-in', eng, site);
      assert.equal(ok.status, 201, JSON.stringify(ok.body));
      assert.equal(ok.body.session.location_type, 'project_site');
      assert.equal(ok.body.session.project_id, project.id);
    } finally { await officeOn(false); }
  });

  test('an approved site-visit exception for today allows check-in elsewhere; wrong user, other dates and rejected or cancelled requests do not', async () => {
    const u = await fresh();
    const stranger = await fresh();
    await officeOn(true);
    try {
      const body = (visit_date, extra = {}) => ({ visit_date, purpose: 'Client meeting', location_text: 'Client office, other city', reason: 'Meeting off-site', ...extra });
      const todayDate = businessToday();
      const made = await api('post', '/site-visit-requests', u, body(todayDate), { 'Idempotency-Key': key() });
      assert.equal(made.status, 201, JSON.stringify(made.body));
      assert.equal(made.body.request.status, 'pending');
      // Pending does nothing.
      assert.equal((await api('post', '/attendance/check-in', u, at(0.0025))).status, 403);
      assert.equal((await api('get', '/attendance/me/today', u)).body.requirements.pending_exception_today.id, made.body.request.id);
      // Staff cannot approve, not even their own.
      assert.equal((await api('post', `/site-visit-requests/${made.body.request.id}/review`, u, { decision: 'approve' })).status, 403);
      const approved = await api('post', `/site-visit-requests/${made.body.request.id}/review`, staff.admin, { decision: 'approve' });
      assert.equal(approved.status, 200);
      assert.equal(approved.body.request.status, 'approved');
      assert.equal((await api('post', `/site-visit-requests/${made.body.request.id}/review`, staff.admin, { decision: 'reject', notes: 'x' })).body.code, 'ALREADY_REVIEWED');
      // Someone else gets nothing from it.
      assert.equal((await api('post', '/attendance/check-in', stranger, at(0.0025))).status, 403);
      // The exception exists but creating it did not itself create attendance.
      assert.equal((await sql('SELECT COUNT(*)::int AS n FROM staff_attendance_sessions WHERE user_id = $1', [u.id])).rows[0].n, 0);
      const ok = await api('post', '/attendance/check-in', u, at(0.0025));
      assert.equal(ok.status, 201, JSON.stringify(ok.body));
      assert.equal(ok.body.session.location_type, 'site_visit_exception');
      assert.equal(ok.body.session.verification, 'exception');
      assert.equal(ok.body.session.exception_id, made.body.request.id);
      assert.equal((await api('post', `/site-visit-requests/${made.body.request.id}/cancel`, u, {})).body.code, 'EXCEPTION_USED');
      // An exception for another date, or one that expired, authorizes nothing today.
      const u2 = await fresh();
      await sql("INSERT INTO site_visit_requests (user_id, visit_date, purpose, location_text, reason, status, reviewed_by, reviewed_at) VALUES ($1, $2, 'p', 'l', 'r', 'approved', $3, now())", [u2.id, addDays(todayDate, -1), staff.admin.id]);
      await sql("INSERT INTO site_visit_requests (user_id, visit_date, purpose, location_text, reason, status, reviewed_by, reviewed_at) VALUES ($1, $2, 'p', 'l', 'r', 'approved', $3, now())", [u2.id, addDays(todayDate, 1), staff.admin.id]);
      assert.equal((await api('post', '/attendance/check-in', u2, at(0.0025))).status, 403);
      // Rejected and cancelled requests do not authorize either.
      const u3 = await fresh();
      const r = await api('post', '/site-visit-requests', u3, body(todayDate));
      assert.equal((await api('post', `/site-visit-requests/${r.body.request.id}/review`, staff.admin, { decision: 'reject' })).status, 400, 'a rejection needs a reason');
      assert.equal((await api('post', `/site-visit-requests/${r.body.request.id}/review`, staff.admin, { decision: 'reject', notes: 'Not needed' })).status, 200);
      assert.equal((await api('post', '/attendance/check-in', u3, at(0.0025))).status, 403);
      const c = await api('post', '/site-visit-requests', u3, body(todayDate));
      assert.equal(c.status, 201, 'a new request may follow a rejected one');
      await api('post', `/site-visit-requests/${c.body.request.id}/review`, staff.admin, { decision: 'approve' });
      assert.equal((await api('post', `/site-visit-requests/${c.body.request.id}/cancel`, u3, {})).status, 200);
      assert.equal((await api('post', '/attendance/check-in', u3, at(0.0025))).status, 403);
    } finally { await officeOn(false); }
  });

  test('a check-in with no check-out is reported, never given a made-up check-out, and does not block the next day', async () => {
    const u = await fresh();
    const yesterday = addDays(businessToday(), -1);
    await sql("INSERT INTO staff_attendance_sessions (user_id, work_date, check_in_at, location_type, verification) VALUES ($1, $2, now() - interval '20 hours', 'not_required', 'not_required')", [u.id, yesterday]);
    const t = (await api('get', '/attendance/me/today', u)).body;
    assert.equal(t.previous_open_session.work_date, yesterday);
    assert.equal(t.can_check_in, true);
    const out = await api('post', '/attendance/check-out', u, {});
    assert.equal(out.status, 409);
    assert.equal(out.body.code, 'MISSING_CHECKOUT');
    const month = (await api('get', `/attendance/me/calendar?month=${yesterday.slice(0, 7)}`, u)).body;
    const day = month.days.find((d) => d.date === yesterday);
    assert.equal(day.status, 'present');
    assert.ok(day.flags.includes('missing_checkout'));
    assert.equal(day.check_out_at, null);
    assert.equal(day.duration_seconds, null);
    assert.equal((await api('post', '/attendance/check-in', u, {})).status, 201);
    assert.equal((await api('post', '/attendance/check-out', u, {})).status, 200);
  });

  test('calendar, summary and history: real records, weekly offs, holidays, leave, corrections, joining date and isolation', async () => {
    const u = await fresh();
    const other = await fresh();
    const todayDate = businessToday();
    const prev = new Date(`${todayDate.slice(0, 7)}-01T00:00:00Z`);
    prev.setUTCMonth(prev.getUTCMonth() - 1);
    const month = prev.toISOString().slice(0, 7);
    const { from, to } = monthRange(month);
    const dates = eachDate(from, to);
    const sundays = dates.filter((d) => weekday(d) === 0);
    const weekdays = dates.filter((d) => weekday(d) !== 0);
    assert.equal((await api('put', '/staff-attendance/policy/weekly-offs', staff.admin, { weekly_off_days: [0] })).status, 200);
    const holiday = weekdays[2];
    assert.equal((await api('post', '/staff-attendance/holidays', staff.admin, { date: holiday, name: `${TEST_PREFIX} Founders day` })).status, 201);
    assert.equal((await api('post', '/staff-attendance/holidays', staff.admin, { date: holiday, name: 'again' })).body.code, 'DUPLICATE_HOLIDAY');
    const joined = weekdays[1];
    await sql('UPDATE users SET joining_date = $2 WHERE id = $1', [u.id, joined]);
    const ins = (userId, d, outH = 8) => sql("INSERT INTO staff_attendance_sessions (user_id, work_date, check_in_at, check_out_at, location_type, verification) VALUES ($1, $2, ($2::date + time '09:00') AT TIME ZONE 'Asia/Kolkata', ($2::date + time '09:00' + $3 * interval '1 hour') AT TIME ZONE 'Asia/Kolkata', 'not_required', 'not_required')", [userId, d, outH]);
    const worked = weekdays[4]; const absentDay = weekdays[5]; const halfDay = weekdays[6]; const leaveDay = weekdays[7]; const gap = weekdays[8];
    await ins(u.id, worked, 8);
    await ins(other.id, absentDay, 3); // another person's record must never appear in u's history
    // a correction by the administrator, with the original kept
    await ins(u.id, halfDay, 4);
    assert.equal((await api('post', '/staff-attendance/corrections', staff.admin, { user_id: u.id, date: halfDay, classification: 'half_day', reason: 'Left at noon' })).status, 201);
    assert.equal((await api('post', '/staff-attendance/corrections', staff.admin, { user_id: u.id, date: absentDay, classification: 'absent', reason: 'Not at work' })).status, 201);
    // approved leave
    await sql("INSERT INTO leave_requests (user_id, leave_type, from_date, to_date, days, reason, status, pay_class, reviewed_by, reviewed_at) VALUES ($1, 'casual', $2, $2, 1, 'r', 'approved', 'paid', $3, now())", [u.id, leaveDay, staff.admin.id]);
    await sql("INSERT INTO leave_requests (user_id, leave_type, from_date, to_date, days, reason, status) VALUES ($1, 'casual', $2, $2, 1, 'r', 'pending')", [u.id, gap]);

    const cal = (await api('get', `/attendance/me/calendar?month=${month}`, u)).body;
    const by = Object.fromEntries(cal.days.map((d) => [d.date, d]));
    assert.equal(by[sundays[0]].status, weekday(sundays[0]) === 0 && sundays[0] < joined ? 'not_joined' : 'weekly_off');
    assert.equal(by[weekdays[0]].status, 'not_joined');
    assert.equal(by[holiday].status, 'holiday');
    assert.equal(by[worked].status, 'present');
    assert.equal(by[worked].duration_seconds, 8 * 3600);
    assert.equal(by[halfDay].status, 'half_day');
    assert.ok(by[halfDay].flags.includes('corrected'));
    assert.equal(by[halfDay].correction.reason, 'Left at noon');
    assert.equal(by[absentDay].status, 'absent');
    assert.equal(by[leaveDay].status, 'leave');
    assert.equal(by[leaveDay].leave.pay_class, 'paid');
    assert.equal(by[gap].status, 'unmarked', 'pending leave does not become Leave, and a missing record is not absence');
    // Original record preserved
    assert.equal((await sql('SELECT COUNT(*)::int AS n FROM staff_attendance_sessions WHERE user_id = $1 AND work_date = $2 AND check_out_at IS NOT NULL', [u.id, halfDay])).rows[0].n, 1);
    const s = cal.summary;
    assert.equal(s.present_days, 1);
    assert.equal(s.half_days, 1);
    assert.equal(s.absent_days, 1);
    assert.equal(s.leave_days, 1);
    assert.equal(s.paid_leave_days, 1);
    assert.equal(s.holidays, 1);
    assert.equal(s.total_seconds, 8 * 3600 + 4 * 3600);
    const counted = cal.days.filter((d) => d.status !== 'not_joined').length;
    assert.equal(s.present_days + s.half_days + s.absent_days + s.leave_days + s.weekly_offs + s.holidays + s.unmarked_days, counted, 'every date is counted in exactly one class');
    assert.deepEqual((await api('get', `/attendance/me/summary?month=${month}`, u)).body.summary, s);

    // Future dates are not absent; the current month's future days are empty.
    const nextMonth = addDays(monthRange(todayDate.slice(0, 7)).to, 1).slice(0, 7);
    const future = (await api('get', `/attendance/me/calendar?month=${nextMonth}`, u)).body;
    assert.ok(future.days.every((d) => d.status === 'future'));
    assert.equal(future.summary.absent_days + future.summary.unmarked_days, 0);

    // History: filters, range, paging, sorting, isolation
    const hist = (await api('get', `/attendance/me/history?month=${month}&status=present`, u)).body;
    assert.deepEqual(hist.days.map((d) => d.date), [worked]);
    assert.equal((await api('get', `/attendance/me/history?month=${month}&status=bogus`, u)).status, 400);
    const range = (await api('get', `/attendance/me/history?from=${worked}&to=${halfDay}`, u)).body;
    assert.equal(range.days.length, eachDate(worked, halfDay).length);
    assert.equal(range.days[0].date, halfDay, 'newest first by default');
    const asc = (await api('get', `/attendance/me/history?from=${worked}&to=${halfDay}&order=asc&limit=2&page=2`, u)).body;
    assert.equal(asc.days.length, 2);
    assert.equal(asc.total, range.days.length);
    assert.equal((await api('get', `/attendance/me/history?from=${halfDay}&to=${worked}`, u)).status, 400);
    assert.equal((await api('get', '/attendance/me/history?from=2020-01-01&to=2026-12-01', u)).status, 400);
    const theirs = (await api('get', `/attendance/me/history?month=${month}`, other)).body;
    assert.notEqual(theirs.days.find((d) => d.date === worked).status, 'present', "another person's days never appear");
    assert.equal(theirs.days.find((d) => d.date === absentDay).status, 'present');
    const csv = await api('get', `/attendance/me/history/export?month=${month}`, u);
    assert.equal(csv.status, 200);
    assert.match(csv.headers['content-type'], /text\/csv/);
    assert.match(csv.text, /^Date,Check in,Check out,Duration,Location,Status/);
    assert.equal(csv.text.includes(other.email), false);

    // Admin grid uses the same records
    const grid = (await api('get', `/staff-attendance/overview?month=${month}`, staff.admin)).body;
    const row = grid.staff.find((r) => r.id === u.id);
    assert.deepEqual(row.summary, s);
    assert.equal((await api('get', `/staff-attendance/overview?month=${month}`, u)).status, 403);
    // Payroll inputs
    const inputs = (await api('get', `/staff-attendance/payroll-inputs?month=${month}`, staff.admin)).body.staff.find((r) => r.user_id === u.id);
    assert.equal(inputs.present_days, 1);
    assert.equal(inputs.half_days, 1);
    assert.equal(inputs.absent_days, 1);
    assert.equal(inputs.paid_leave_days, 1);
    assert.equal(inputs.unpaid_leave_days, 0);
    assert.equal(inputs.month_complete, true);
    assert.equal((await api('get', `/staff-attendance/payroll-inputs?month=${month}`, staff.accountant)).status, 403);
    await sql("DELETE FROM staff_holidays WHERE name LIKE $1", [`${TEST_PREFIX}%`]);
    await api('put', '/staff-attendance/policy/weekly-offs', staff.admin, { weekly_off_days: originalPolicy });
  });

  test('attendance corrections: admin only, never self, never the future, original check-out is kept', async () => {
    const u = await fresh();
    const todayDate = businessToday();
    const day = addDays(todayDate, -2);
    await sql("INSERT INTO staff_attendance_sessions (user_id, work_date, check_in_at, location_type, verification) VALUES ($1, $2, ($2::date + time '09:00') AT TIME ZONE 'Asia/Kolkata', 'not_required', 'not_required')", [u.id, day]);
    const body = (extra = {}) => ({ user_id: u.id, date: day, classification: 'present', reason: 'Forgot to check out', ...extra });
    assert.equal((await api('post', '/staff-attendance/corrections', u, body())).status, 403);
    assert.equal((await api('post', '/staff-attendance/corrections', staff.pm, body())).status, 403);
    assert.equal((await api('post', '/staff-attendance/corrections', staff.admin, body({ date: addDays(todayDate, 1) }))).status, 400);
    assert.equal((await api('post', '/staff-attendance/corrections', staff.admin, body({ reason: '' }))).status, 400);
    assert.equal((await api('post', '/staff-attendance/corrections', staff.admin, body({ classification: 'late' }))).status, 400);
    assert.equal((await api('post', '/staff-attendance/corrections', staff.admin, body({ user_id: staff.admin.id }))).status, 404, 'the administrator is not a staff attendance subject');
    assert.equal((await api('post', '/staff-attendance/corrections', staff.admin, body({ check_out_at: addDays(day, -3) + 'T05:00:00Z' }))).status, 400, 'check-out before check-in');
    const ok = await api('post', '/staff-attendance/corrections', staff.admin, body({ check_out_at: `${day}T12:30:00Z` }));
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.day.duration_seconds, 9 * 3600, 'calendar duration uses the corrected check-out');
    assert.equal((await sql('SELECT check_out_at FROM staff_attendance_sessions WHERE user_id = $1 AND work_date = $2', [u.id, day])).rows[0].check_out_at, null, 'the original session is never rewritten');
    const rows = (await sql('SELECT original FROM staff_attendance_corrections WHERE user_id = $1', [u.id])).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].original.check_out_at, null);
    assert.equal((await audit('staff_attendance_corrected', staff.admin.id)).length >= 1, true);
    const history = (await api('get', '/audit-trail?limit=100&module=attendance', staff.admin)).body;
    assert.ok(JSON.stringify(history).includes('Corrected the attendance'));
  });

  test('pure classification rules', () => {
    const base = { today: '2026-05-20', weeklyOffs: new Set([0]) };
    assert.equal(classifyDay({ ...base, date: '2026-05-21' }).status, 'future');
    assert.equal(classifyDay({ ...base, date: '2026-05-20' }).status, 'pending');
    assert.equal(classifyDay({ ...base, date: '2026-05-19' }).status, 'unmarked');
    assert.equal(classifyDay({ ...base, date: '2026-05-17' }).status, 'weekly_off');
    assert.equal(classifyDay({ ...base, date: '2026-05-18', holiday: 'X' }).status, 'holiday');
    assert.equal(classifyDay({ ...base, date: '2026-05-10', joiningDate: '2026-05-12' }).status, 'not_joined');
    const worked = classifyDay({ ...base, date: '2026-05-17', session: { check_in_at: '2026-05-17T03:30:00Z', check_out_at: null } });
    assert.equal(worked.status, 'present');
    assert.ok(worked.flags.includes('weekly_off_worked') && worked.flags.includes('missing_checkout'));
    assert.equal(classifyDay({ ...base, date: '2026-05-18', leave: { half_day: true, pay_class: 'unpaid' } }).status, 'half_leave');
    const s = summarise([{ status: 'half_leave', leave_fraction: 0.5, leave_pay_class: 'unpaid', flags: [], duration_seconds: null }, { status: 'unmarked', flags: [], duration_seconds: null }]);
    assert.equal(s.leave_days, 0.5);
    assert.equal(s.unpaid_leave_days, 0.5);
    assert.equal(s.unmarked_days, 1.5);
  });

  test('payroll sees verified attendance inputs as information only: no deduction, processed snapshots untouched', async () => {
    const u = await fresh('accountant');
    const month = businessToday().slice(0, 7);
    assert.equal((await api('put', `/payroll/staff/${u.id}/salary`, staff.admin, { monthly_salary: 30000, effective_from: '2020-01-01' })).status, 200);
    const pre = (await api('get', '/payroll/prerequisites', staff.admin)).body;
    assert.equal(pre.items.find((i) => i.key === 'attendance').state, 'available');
    assert.equal(pre.items.find((i) => i.key === 'leave').state, 'available');
    assert.equal(pre.items.find((i) => i.key === 'policy').state, 'missing', 'no deduction policy has been approved');
    await api('post', '/attendance/check-in', u, {});
    const run = (await api('post', '/payroll/runs', staff.admin, { pay_month: month }, { 'Idempotency-Key': key() })).body.run;
    try {
      const calc = await api('post', `/payroll/runs/${run.id}/calculate`, staff.admin, {});
      assert.equal(calc.status, 200, JSON.stringify(calc.body));
      const line = (await sql('SELECT base_salary, net_salary, snapshot FROM payroll_lines WHERE run_id = $1 AND user_id = $2', [run.id, u.id])).rows[0];
      assert.equal(Number(line.net_salary), Number(line.base_salary), 'attendance never changes the salary');
      assert.equal(line.snapshot.attendance_used, false);
      assert.equal(line.snapshot.attendance_inputs.present_days, 1);
      assert.equal(line.snapshot.attendance_inputs.month, month);
    } finally {
      await api('post', `/payroll/runs/${run.id}/cancel`, staff.admin, { reason: 'test cleanup' });
    }
  });
});
