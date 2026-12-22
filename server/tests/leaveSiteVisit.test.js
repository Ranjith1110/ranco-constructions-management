import './setup.js';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import pool, { closePool } from '../config/db.js';
import { initSchema } from '../models/initSchema.js';
import { cleanup, createUser, SKIP_NO_DATABASE, TEST_PREFIX } from './helpers.js';
import { api, makeProject, makeStaff } from './projectHelpers.js';
import { today as businessToday } from '../services/projectValidation.js';
import { addDays, weekday } from '../utils/attendanceCalendar.js';

let n = 0;
const key = () => `lk${Date.now()}${(n += 1)}wxyz`;
const sql = (text, params) => pool.query(text, params);

describe('leave requests and site-visit requests (real PostgreSQL)', { skip: SKIP_NO_DATABASE }, () => {
  let staff; let originalPolicy; let originalOffice;
  before(async () => {
    await initSchema();
    staff = await makeStaff();
    originalPolicy = (await sql('SELECT weekly_off_days FROM staff_attendance_policy WHERE id = 1')).rows[0].weekly_off_days;
    originalOffice = (await sql('SELECT office_restriction_enabled FROM company_settings WHERE id = 1')).rows[0].office_restriction_enabled;
    await sql('UPDATE company_settings SET office_restriction_enabled = false WHERE id = 1');
  });
  after(async () => {
    await sql('UPDATE company_settings SET office_restriction_enabled = $1 WHERE id = 1', [originalOffice]);
    await sql('UPDATE staff_attendance_policy SET weekly_off_days = $1 WHERE id = 1', [originalPolicy]);
    await sql('DELETE FROM staff_holidays WHERE name LIKE $1', [`${TEST_PREFIX}%`]);
    await cleanup();
    await closePool();
  });
  // Accounts are created a year ago so that the dates these tests use are inside their attendance eligibility (see eligibility.test.js).
  const fresh = async (role = 'site_engineer') => { const u = await createUser({ role }); await sql("UPDATE users SET created_at = created_at - interval '400 days' WHERE id = $1", [u.id]); return u; };
  const todayDate = () => businessToday();
  const leaveBody = (extra = {}) => ({ leave_type: 'casual', from_date: addDays(todayDate(), 30), to_date: addDays(todayDate(), 30), reason: 'Family event', ...extra });
  const notes = async (u) => (await sql('SELECT title, message, entity_type FROM notifications WHERE recipient_user_id = $1 ORDER BY id', [u.id])).rows;

  test('leave: create, validation, overlap, idempotency, eligibility', async () => {
    const u = await fresh();
    const start = addDays(todayDate(), 40);
    const k = key();
    const made = await api('post', '/leave-requests', u, leaveBody({ from_date: start, to_date: addDays(start, 2) }), { 'Idempotency-Key': k });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal(made.body.leave.status, 'pending');
    assert.equal(made.body.leave.user_id, u.id);
    assert.equal(made.body.leave.days, 3, 'with no weekly offs or holidays configured every calendar day counts');
    assert.equal((await api('post', '/leave-requests', u, leaveBody({ from_date: start, to_date: addDays(start, 2) }), { 'Idempotency-Key': k })).status, 200, 'a retry returns the first request');
    assert.equal((await sql('SELECT COUNT(*)::int AS n FROM leave_requests WHERE user_id = $1', [u.id])).rows[0].n, 1);
    // validation
    for (const bad of [{ leave_type: 'vacation' }, { reason: '' }, { from_date: 'x' }, { from_date: addDays(start, 5), to_date: start }, { half_day: true, to_date: addDays(start, 1) }, { half_day: 'yes' }, { from_date: start, to_date: addDays(start, 200) }]) {
      assert.equal((await api('post', '/leave-requests', u, leaveBody(bad))).status, 400, JSON.stringify(bad));
    }
    const overlap = await api('post', '/leave-requests', u, leaveBody({ from_date: addDays(start, 2), to_date: addDays(start, 4) }));
    assert.equal(overlap.status, 409);
    assert.equal(overlap.body.code, 'LEAVE_OVERLAP');
    for (const x of [staff.client, staff.vendor, staff.admin]) assert.equal((await api('post', '/leave-requests', x, leaveBody())).status, 403, x.role);
    assert.equal((await api('post', '/leave-requests', u, { ...leaveBody({ from_date: addDays(start, 10), to_date: addDays(start, 10) }), user_id: staff.pm.id })).body.leave.user_id, u.id, 'the person is always the signed-in user');
    const mine = (await api('get', '/leave-requests/me', u)).body;
    assert.equal(mine.leaves.length, 2);
    assert.equal(mine.balances, null, 'no invented leave allowance');
    assert.equal((await api('get', '/leave-requests/me', staff.pm)).body.leaves.length, 0, 'only my own requests');
    assert.equal((await api('get', '/leave-requests/me?status=bogus', u)).status, 400);
    // the audit trail and the administrators' notification
    assert.equal((await sql("SELECT COUNT(*)::int AS n FROM auth_audit_log WHERE event_type = 'leave_request_created' AND actor_id = $1", [u.id])).rows[0].n, 2);
    assert.ok((await notes(staff.admin)).some((x) => x.title === 'Leave request awaiting review' && /requested 3 day\(s\) of leave/.test(x.message)));
    assert.equal((await notes(staff.pm)).some((x) => x.title === 'Leave request awaiting review'), false, 'only authorized reviewers are told');
    assert.equal((await notes(u)).length, 0);
  });

  test('leave days follow the configured weekly offs and holidays', async () => {
    const u = await fresh();
    let day = addDays(todayDate(), 60);
    while (weekday(day) !== 1) day = addDays(day, 1); // a Monday
    assert.equal((await api('put', '/staff-attendance/policy/weekly-offs', staff.admin, { weekly_off_days: [0, 6] })).status, 200);
    assert.equal((await api('post', '/staff-attendance/holidays', staff.admin, { date: addDays(day, 1), name: `${TEST_PREFIX} holiday` })).status, 201);
    const r = await api('post', '/leave-requests', u, leaveBody({ from_date: day, to_date: addDays(day, 6) }));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.leave.days, 4, 'Mon, Wed, Thu, Fri: the Tuesday holiday and the weekend are not leave days');
    const off = await api('post', '/leave-requests', u, leaveBody({ from_date: addDays(day, 5), to_date: addDays(day, 6), reason: 'weekend' }));
    assert.equal(off.status, 400, 'a weekend-only request has no working days');
    const u2 = await fresh();
    const weekend = await api('post', '/leave-requests', u2, leaveBody({ from_date: addDays(day, 5), to_date: addDays(day, 6) }));
    assert.equal(weekend.body.code, 'NO_WORKING_DAYS');
    const half = await api('post', '/leave-requests', u2, leaveBody({ from_date: day, to_date: day, half_day: true }));
    assert.equal(half.body.leave.days, 0.5);
    await sql("DELETE FROM staff_holidays WHERE name LIKE $1", [`${TEST_PREFIX}%`]);
    await api('put', '/staff-attendance/policy/weekly-offs', staff.admin, { weekly_off_days: originalPolicy });
  });

  test('leave review: administrators only, Paid/Unpaid is required, no duplicate or conflicting decisions', async () => {
    const u = await fresh();
    const create = async (extra) => (await api('post', '/leave-requests', u, leaveBody(extra))).body.leave;
    const a = await create({ from_date: addDays(todayDate(), 100), to_date: addDays(todayDate(), 100) });
    for (const x of [u, staff.pm, staff.accountant, staff.client]) assert.equal((await api('post', `/leave-requests/${a.id}/review`, x, { decision: 'approve', pay_class: 'paid' })).status, 403, x.role);
    assert.equal((await api('get', '/leave-requests', staff.pm)).status, 403);
    const list = (await api('get', '/leave-requests?status=pending', staff.admin)).body;
    assert.ok(list.leaves.some((l) => l.id === a.id));
    assert.ok(list.counts.pending >= 1);
    assert.equal((await api('post', `/leave-requests/${a.id}/review`, staff.admin, { decision: 'approve' })).status, 400, 'a Paid/Unpaid classification is required');
    assert.equal((await api('post', `/leave-requests/${a.id}/review`, staff.admin, { decision: 'approve', pay_class: 'maybe' })).status, 400);
    assert.equal((await api('post', `/leave-requests/${a.id}/review`, staff.admin, { decision: 'reject' })).status, 400, 'a rejection needs a reason');
    assert.equal((await api('post', `/leave-requests/${a.id}/review`, staff.admin, { decision: 'delete' })).status, 400);
    const ok = await api('post', `/leave-requests/${a.id}/review`, staff.admin, { decision: 'approve', pay_class: 'paid', notes: 'Fine' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.leave.status, 'approved');
    assert.equal(ok.body.leave.pay_class, 'paid');
    assert.ok(ok.body.leave.reviewed_by_name);
    assert.ok(ok.body.leave.reviewed_at);
    const dup = await api('post', `/leave-requests/${a.id}/review`, staff.admin, { decision: 'reject', notes: 'changed my mind' });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, 'ALREADY_REVIEWED');
    assert.equal((await sql("SELECT COUNT(*)::int AS n FROM auth_audit_log WHERE event_type = 'leave_request_approved' AND actor_id = $1", [staff.admin.id])).rows[0].n >= 1, true);
    assert.ok((await notes(u)).some((x) => x.title === 'Leave approved'));
    // approving a request that is unpaid by type as paid is refused
    const unpaid = await create({ leave_type: 'unpaid', from_date: addDays(todayDate(), 110), to_date: addDays(todayDate(), 110) });
    assert.equal((await api('post', `/leave-requests/${unpaid.id}/review`, staff.admin, { decision: 'approve', pay_class: 'paid' })).status, 400);
    assert.equal((await api('post', `/leave-requests/${unpaid.id}/review`, staff.admin, { decision: 'approve', pay_class: 'unpaid' })).status, 200);
    const rej = await create({ from_date: addDays(todayDate(), 120), to_date: addDays(todayDate(), 120) });
    assert.equal((await api('post', `/leave-requests/${rej.id}/review`, staff.admin, { decision: 'reject', notes: 'Busy period' })).status, 200);
    assert.ok((await notes(u)).some((x) => x.title === 'Leave rejected'));
    // a rejected request frees the dates again
    assert.equal((await api('post', '/leave-requests', u, leaveBody({ from_date: addDays(todayDate(), 120), to_date: addDays(todayDate(), 120) }))).status, 201);
    assert.equal((await api('post', '/leave-requests/999999999/review', staff.admin, { decision: 'approve', pay_class: 'paid' })).status, 404);
  });

  test('approved leave reaches the calendar, pending/rejected/cancelled do not; cancellation rules; paid and unpaid are separated for payroll', async () => {
    const u = await fresh();
    const d1 = addDays(todayDate(), -3); const d2 = addDays(todayDate(), -2); const d3 = addDays(todayDate(), -1);
    const ins = (d, status, pay) => sql("INSERT INTO leave_requests (user_id, leave_type, from_date, to_date, days, reason, status, pay_class, reviewed_at) VALUES ($1, 'casual', $2, $2, 1, 'r', $3::varchar, $4, CASE WHEN $3::varchar = 'approved' THEN now() END)", [u.id, d, status, pay]);
    await ins(d1, 'approved', 'paid'); await ins(d2, 'rejected', null); await ins(d3, 'cancelled', null);
    const month = d1.slice(0, 7) === d3.slice(0, 7) ? d1.slice(0, 7) : null;
    const days = (await api('get', `/attendance/me/history?from=${d1}&to=${d3}`, u)).body.days;
    const by = Object.fromEntries(days.map((d) => [d.date, d.status]));
    assert.equal(by[d1], 'leave');
    assert.equal(by[d2], 'unmarked');
    assert.equal(by[d3], 'unmarked');
    if (month) assert.equal((await api('get', `/attendance/me/summary?month=${month}`, u)).body.summary.paid_leave_days >= 1, true);
    // a real check-in on a leave day is kept, flagged, never erased
    await sql("INSERT INTO staff_attendance_sessions (user_id, work_date, check_in_at, location_type, verification) VALUES ($1, $2, now() - interval '3 days', 'not_required', 'not_required')", [u.id, d1]);
    const clash = (await api('get', `/attendance/me/history?from=${d1}&to=${d1}`, u)).body.days[0];
    assert.equal(clash.status, 'present');
    assert.ok(clash.flags.includes('leave_conflict'));
    // cancellation: pending is cancellable by the owner only; started leave is not
    const future = (await api('post', '/leave-requests', u, leaveBody({ from_date: addDays(todayDate(), 200), to_date: addDays(todayDate(), 200) }))).body.leave;
    assert.equal((await api('post', `/leave-requests/${future.id}/cancel`, staff.pm, {})).status, 404, 'not someone else\'s request');
    const c = await api('post', `/leave-requests/${future.id}/cancel`, u, {});
    assert.equal(c.status, 200);
    assert.equal(c.body.leave.status, 'cancelled');
    assert.equal((await api('post', `/leave-requests/${future.id}/cancel`, u, {})).body.code, 'ALREADY_CANCELLED');
    const rows = (await sql("SELECT id FROM leave_requests WHERE user_id = $1 AND status = 'approved'", [u.id])).rows;
    assert.equal((await api('post', `/leave-requests/${rows[0].id}/cancel`, u, {})).body.code, 'LEAVE_STARTED');
    const rejected = (await sql("SELECT id FROM leave_requests WHERE user_id = $1 AND status = 'rejected'", [u.id])).rows[0];
    assert.equal((await api('post', `/leave-requests/${rejected.id}/cancel`, u, {})).status, 409);
    // a future approved leave can be withdrawn by its owner; an unpaid one is counted as unpaid
    const later = (await api('post', '/leave-requests', u, leaveBody({ leave_type: 'unpaid', from_date: addDays(todayDate(), 210), to_date: addDays(todayDate(), 210) }))).body.leave;
    await api('post', `/leave-requests/${later.id}/review`, staff.admin, { decision: 'approve', pay_class: 'unpaid' });
    assert.equal((await api('post', `/leave-requests/${later.id}/cancel`, u, {})).status, 200);
    assert.equal((await sql('SELECT COUNT(*)::int AS n FROM auth_audit_log WHERE event_type = $1 AND actor_id = $2', ['leave_request_cancelled', u.id])).rows[0].n, 2);
  });

  test('site-visit requests: create, validation, one active request a day, review, cancel, notifications', async () => {
    const u = await fresh();
    const { project: mine } = await makeProject(staff.admin, { withPhases: false, site_engineer_id: u.id });
    const { project: theirs } = await makeProject(staff.admin, { withPhases: false });
    const day = addDays(todayDate(), 5);
    const body = (extra = {}) => ({ visit_date: day, purpose: 'Survey', location_text: 'Plot 12, Another City', reason: 'Site survey', notes: 'Back by evening', ...extra });
    const k = key();
    const made = await api('post', '/site-visit-requests', u, body({ project_id: mine.id, latitude: 13.08, longitude: 80.27 }), { 'Idempotency-Key': k });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal(made.body.request.status, 'pending');
    assert.equal(made.body.request.project_name, mine.name);
    assert.equal((await api('post', '/site-visit-requests', u, body({ project_id: mine.id }), { 'Idempotency-Key': k })).status, 200);
    assert.equal((await api('post', '/site-visit-requests', u, body({ visit_date: addDays(day, 1) }))).status, 201);
    const dup = await api('post', '/site-visit-requests', u, body());
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, 'REQUEST_EXISTS');
    for (const bad of [{ visit_date: addDays(todayDate(), -1) }, { visit_date: addDays(todayDate(), 400) }, { purpose: '' }, { location_text: '' }, { reason: '' }, { latitude: 13.1 }, { latitude: 99, longitude: 10 }, { visit_date: 'tomorrow' }]) {
      assert.equal((await api('post', '/site-visit-requests', await fresh(), body(bad))).status, 400, JSON.stringify(bad));
    }
    assert.equal((await api('post', '/site-visit-requests', await fresh(), body({ project_id: 99999999 }))).status, 404);
    assert.equal((await api('post', '/site-visit-requests', u, body({ visit_date: addDays(day, 2), project_id: theirs.id }))).status, 403, 'an engineer cannot refer to a project that is not assigned');
    for (const x of [staff.client, staff.vendor, staff.admin]) assert.equal((await api('post', '/site-visit-requests', x, body())).status, 403, x.role);
    const mineList = (await api('get', '/site-visit-requests/me', u)).body;
    assert.equal(mineList.requests.length, 2);
    assert.equal((await api('get', '/site-visit-requests/me', staff.pm)).body.requests.length, 0);
    assert.ok((await notes(staff.admin)).some((x) => x.title === 'Site-visit exception awaiting review'));
    // review
    const id = made.body.request.id;
    assert.equal((await api('get', '/site-visit-requests', staff.accountant)).status, 403);
    assert.ok((await api('get', '/site-visit-requests?status=pending', staff.admin)).body.requests.some((r) => r.id === id));
    const ok = await api('post', `/site-visit-requests/${id}/review`, staff.admin, { decision: 'approve', notes: 'Go ahead' });
    assert.equal(ok.status, 200);
    assert.ok(ok.body.request.reviewed_by_name);
    assert.ok(ok.body.request.reviewed_at);
    assert.ok((await notes(u)).some((x) => x.title === 'Site-visit exception approved'));
    assert.equal((await api('post', `/site-visit-requests/${id}/review`, staff.admin, { decision: 'approve' })).body.code, 'ALREADY_REVIEWED');
    // a visit date that has passed can no longer be approved
    const old = (await sql("INSERT INTO site_visit_requests (user_id, visit_date, purpose, location_text, reason) VALUES ($1, $2, 'p', 'l', 'r') RETURNING id", [u.id, addDays(todayDate(), -2)])).rows[0].id;
    assert.equal((await api('post', `/site-visit-requests/${old}/review`, staff.admin, { decision: 'approve' })).body.code, 'EXPIRED');
    // cancel
    assert.equal((await api('post', `/site-visit-requests/${id}/cancel`, staff.pm, {})).status, 404);
    assert.equal((await api('post', `/site-visit-requests/${id}/cancel`, u, {})).status, 200);
    assert.equal((await api('post', `/site-visit-requests/${id}/cancel`, u, {})).body.code, 'ALREADY_CANCELLED');
    assert.equal((await api('post', '/site-visit-requests', u, body())).status, 201, 'a cancelled request frees the date');
    assert.equal((await sql("SELECT COUNT(*)::int AS n FROM auth_audit_log WHERE event_type LIKE 'site_visit_request_%' AND (actor_id = $1 OR actor_id = $2)", [u.id, staff.admin.id])).rows[0].n >= 4, true);
    const trail = JSON.stringify((await api('get', '/audit-trail?limit=100&module=attendance', staff.admin)).body);
    assert.ok(trail.includes('Requested a site-visit exception') && trail.includes('Approved a site-visit exception'));
  });

  test('self-service routes never accept someone else\'s identity, and the migration is idempotent', async () => {
    await initSchema();
    await initSchema();
    const u = await fresh();
    const other = await fresh();
    await api('post', '/attendance/check-in', other, {});
    const mine = (await api('get', `/attendance/me/today?user_id=${other.id}`, u)).body;
    assert.equal(mine.state, 'not_checked_in');
    assert.equal((await api('get', `/attendance/me/history?user_id=${other.id}`, u)).body.days.every((d) => d.status !== 'present'), true);
    assert.equal((await api('get', `/staff-attendance/users/${other.id}/days/${todayDate()}`, u)).status, 403);
    const asAdmin = await api('get', `/staff-attendance/users/${other.id}/days/${todayDate()}`, staff.admin);
    assert.equal(asAdmin.status, 200);
    assert.equal(asAdmin.body.day.status, 'present');
    const noAuth = await api('get', '/attendance/me/today', { token: 'invalid' });
    assert.equal(noAuth.status, 401);
  });
});
