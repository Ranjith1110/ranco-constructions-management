import { worksOnBusinessData } from '../utils/companyScope.js';
import pool from '../config/db.js';
import { STAFF_ATTENDANCE_ROLES } from '../config/attendanceConfig.js';
import { env } from '../config/env.js';
import { HttpError } from '../utils/httpError.js';
import { STATUS, classifyDay } from '../utils/attendanceCalendar.js';
import { startDateSql } from '../utils/attendanceEligibility.js';
import { SESSION_COLS, clock, monthOrCurrent, presentLocations, requireStaff, resolveAddress } from './staffAttendanceService.js';
import * as v from './projectValidation.js';

// Attendance monitoring for the Admin and Project Manager dashboards. Reads the SAME records My Attendance writes
// (staff_attendance_sessions, corrections, approved leave, weekly offs, holidays); nothing is copied or recalculated elsewhere.
//
// Scope, enforced here and not in the browser:
//   admin            every active staff member who is eligible on the date (Project Managers, Site Engineers, Accountants, Procurement)
//   project_manager  only staff assigned to a live project (the project's site engineer). The data model has no per-manager project
//                    ownership - the existing policy lets every Project Manager manage every project - so the project is the boundary.
//                    Accountants, Procurement Officers, other Project Managers and unassigned staff stay Admin-only.
// Coordinates are returned only by the detail call, never in the list.

const bad = (status, message, code) => new HttpError(status, message, code);
const TZ = env.businessTimeZone;
const ROLES = ['admin', 'project_manager'];
const ACTIVE_PROJECT = "p.deleted_at IS NULL AND p.status NOT IN ('Completed', 'Cancelled')";

function requireMonitor(user) { if (!ROLES.includes(user.role)) throw bad(403, 'Only an administrator or project manager can monitor staff attendance'); }
const scopeSql = (user) => (user.role === 'admin' ? '' : `AND EXISTS (SELECT 1 FROM projects p WHERE p.site_engineer_id = u.id AND ${ACTIVE_PROJECT})`);

// Plain-language definitions, returned with the figures so the screen and the numbers cannot drift apart.
export const DEFINITIONS = {
  total_eligible: 'Active staff in your scope whose attendance had started on the date (accounts created later are not counted).',
  checked_in: 'Staff with a check-in on the date, whether or not they have checked out since.',
  checked_out: 'Staff with both a check-in and a check-out on the date.',
  currently_working: 'Staff checked in today with no check-out yet (only for today; earlier open days are shown as "No check-out").',
  not_checked_in: 'No check-in yet and not on leave, holiday or weekly off. Not the same as absent: nobody is marked absent automatically.',
  on_leave: 'Approved leave covering the whole day.',
};

const STATE_LABEL = {
  working: 'Working', checked_out: 'Checked out', missing_checkout: 'No check-out', not_checked_in: 'Not checked in', on_leave: 'On leave', half_leave: 'Half-day leave',
  day_off: 'Day off', absent: 'Absent', half_day: 'Half day', corrected_present: 'Present (corrected)',
};
const STATES = Object.keys(STATE_LABEL);

function stateOf(day, session, todayDate) {
  if (day.status === 'absent') return 'absent';
  if (day.status === 'half_day') return 'half_day';
  if (session) {
    if (!session.check_out_at && !day.flags.includes('corrected')) return day.date === todayDate ? 'working' : 'missing_checkout';
    return session.check_out_at ? 'checked_out' : 'corrected_present';
  }
  if (day.status === 'present') return 'corrected_present';
  if (day.status === 'leave') return 'on_leave';
  if (day.status === 'half_leave') return 'half_leave';
  if (day.status === 'holiday' || day.status === 'weekly_off') return 'day_off';
  return 'not_checked_in';
}

const place = (session, which, label) => {
  const recorded = Boolean(session) && (which === 'check_in' ? session.location_recorded : session.check_out_location_recorded) === true;
  if (!session || (which === 'check_out' && !session.check_out_at)) return { recorded: false, text: null };
  if (!recorded) return { recorded: false, text: 'Location not recorded' };
  return { recorded: true, text: session[`${which}_address`] || label || 'Location recorded' };
};

const initials = (name) => String(name ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';

async function loadDay(user, date, { userId = null } = {}) {
  const { now, today: todayDate } = await clock();
  if (date > todayDate) throw bad(400, 'Choose today or an earlier date');
  const rows = (await pool.query(
    `SELECT u.id, u.name, u.role, u.employee_id, ${startDateSql('u')}::text AS start_date,
            ap.id AS assigned_project_id, ap.name AS assigned_project_name,
            ${SESSION_COLS.replace('s.id,', 's.id AS session_id,')}
       FROM users u
       LEFT JOIN LATERAL (SELECT p.id, p.name FROM projects p WHERE p.site_engineer_id = u.id AND ${ACTIVE_PROJECT} ORDER BY p.id LIMIT 1) ap ON true
       LEFT JOIN staff_attendance_sessions s ON s.user_id = u.id AND s.work_date = $1
       LEFT JOIN projects p ON p.id = s.project_id
      WHERE u.deleted_at IS NULL AND u.status = 'active' AND u.role = ANY($2) AND ${worksOnBusinessData('u')} AND ${startDateSql('u')} <= $1 ${scopeSql(user)} ${userId ? 'AND u.id = $3' : ''}
      ORDER BY u.name, u.id`, userId ? [date, STAFF_ATTENDANCE_ROLES, userId] : [date, STAFF_ATTENDANCE_ROLES])).rows;
  const ids = rows.map((r) => r.id);
  const [policy, holiday, corrections, leaves] = await Promise.all([
    pool.query('SELECT weekly_off_days FROM staff_attendance_policy WHERE id = 1'),
    pool.query('SELECT name FROM staff_holidays WHERE holiday_date = $1', [date]),
    pool.query(`SELECT DISTINCT ON (c.user_id) c.user_id, c.classification, c.corrected_check_out_at, c.reason, c.created_at, a.name AS by_name
                  FROM staff_attendance_corrections c LEFT JOIN users a ON a.id = c.corrected_by WHERE c.work_date = $1 AND c.user_id = ANY($2) ORDER BY c.user_id, c.id DESC`, [date, ids]),
    pool.query("SELECT DISTINCT ON (user_id) user_id, leave_type, half_day, pay_class FROM leave_requests WHERE status = 'approved' AND from_date <= $1 AND to_date >= $1 AND user_id = ANY($2) ORDER BY user_id, id", [date, ids]),
  ]);
  const offs = new Set((policy.rows[0]?.weekly_off_days ?? []).map(Number));
  const holName = holiday.rows[0]?.name ?? null;
  const cor = new Map(corrections.rows.map((c) => [c.user_id, c]));
  const lv = new Map(leaves.rows.map((l) => [l.user_id, l]));
  return { now, todayDate, rows: rows.map((r) => {
    const session = r.session_id ? r : null;
    const correction = cor.get(r.id) ?? null;
    const day = classifyDay({ date, today: todayDate, joiningDate: r.start_date, weeklyOffs: offs, holiday: holName, session, correction, leave: lv.get(r.id) ?? null });
    return { r, session, correction, day, state: stateOf(day, session, todayDate) };
  }) };
}

const duration = (session, correction) => {
  const end = session?.check_out_at ?? correction?.corrected_check_out_at ?? null;
  return session && end ? Math.max(0, Math.round((new Date(end) - new Date(session.check_in_at)) / 1000)) : null;
};

export async function monitor(user, query = {}) {
  requireMonitor(user);
  const { today } = await clock();
  const date = v.date(query.date, 'Date') || today;
  const data = await loadDay(user, date);
  const projectId = query.project_id ? v.id(query.project_id, 'Project') : null;
  const role = query.role ? v.oneOf(query.role, 'Role', STAFF_ATTENDANCE_ROLES) : null;
  const state = query.state ? v.oneOf(query.state, 'Status', STATES) : null;
  const search = typeof query.search === 'string' ? query.search.trim().toLowerCase().slice(0, 80) : '';

  // The project switcher lists only projects that have staff in this user's scope.
  const projectMap = new Map();
  for (const x of data.rows) if (x.r.assigned_project_id) projectMap.set(x.r.assigned_project_id, x.r.assigned_project_name);
  if (projectId !== null && !projectMap.has(projectId)) throw bad(404, 'Project not found');

  const scoped = data.rows.filter((x) => (projectId === null || x.r.assigned_project_id === projectId) && (!role || x.r.role === role));
  const count = (fn) => scoped.filter(fn).length;
  const isToday = date === data.todayDate;
  const summary = {
    total_eligible: scoped.length,
    checked_in: count((x) => x.session),
    checked_out: count((x) => x.state === 'checked_out'),
    currently_working: count((x) => x.state === 'working'),
    not_checked_in: count((x) => x.state === 'not_checked_in'),
    on_leave: count((x) => x.state === 'on_leave'),
    half_day_leave: count((x) => x.state === 'half_leave'),
    day_off: count((x) => x.state === 'day_off'),
    missing_checkout: count((x) => x.state === 'missing_checkout'),
    absent_marked: count((x) => x.state === 'absent'),
  };
  const filtered = scoped.filter((x) => (!state || x.state === state) && (!search || x.r.name.toLowerCase().includes(search) || (x.r.employee_id ?? '').toLowerCase().includes(search)));
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 10));
  const page = Math.max(1, Number(query.page) || 1);
  const rows = filtered.slice((page - 1) * limit, page * limit).map((x) => {
    const s = x.session;
    return {
      user_id: x.r.id, name: x.r.name, initials: initials(x.r.name), role: x.r.role, employee_id: x.r.employee_id,
      project_id: s?.project_id ?? x.r.assigned_project_id, project_name: s?.project_name ?? x.r.assigned_project_name ?? null,
      check_in_at: s?.check_in_at ?? null, check_out_at: s?.check_out_at ?? null,
      check_in_location: place(s, 'check_in'), check_out_location: place(s, 'check_out'),
      duration_seconds: duration(s, x.correction), state: x.state, state_label: STATE_LABEL[x.state], status_label: STATUS[x.day.status].label, flags: x.day.flags,
    };
  });
  return {
    date, today: data.todayDate, is_today: isToday, timezone: TZ, scope: user.role === 'admin' ? 'organisation' : 'assigned_projects', as_of: data.now, summary, definitions: DEFINITIONS,
    projects: [...projectMap].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    roles: STAFF_ATTENDANCE_ROLES, states: STATES.map((k) => ({ value: k, label: STATE_LABEL[k] })),
    total: filtered.length, page, limit, rows,
  };
}

/** Loads one person's day, retrying a missing address first. */
async function detailOf(user, id, date) {
  let data = await loadDay(user, date, { userId: id });
  const s = data.rows[0]?.session;
  if (s) {
    const due = [['in', s.in_lat, s.check_in_geocode], ['out', s.out_lat, s.check_out_geocode]].filter(([, lat, geo]) => lat !== null && geo?.status !== 'resolved');
    if (due.length) {
      for (const [side] of due) await resolveAddress(s.session_id, side);
      data = await loadDay(user, date, { userId: id });
    }
  }
  const x = data.rows[0];
  if (!x) throw bad(404, 'Staff member not found');
  const session = x.session;
  const exception = session?.exception_id ? (await pool.query('SELECT purpose, location_text FROM site_visit_requests WHERE id = $1', [session.exception_id])).rows[0] ?? null : null;
  const loc = presentLocations(session) ?? { check_in: null, check_out: null };
  return {
    date, timezone: TZ, as_of: data.now,
    employee: { user_id: x.r.id, name: x.r.name, initials: initials(x.r.name), role: x.r.role, employee_id: x.r.employee_id, project_id: session?.project_id ?? x.r.assigned_project_id, project_name: session?.project_name ?? x.r.assigned_project_name ?? null },
    status: { state: x.state, label: STATE_LABEL[x.state], day_status: STATUS[x.day.status].label, flags: x.day.flags },
    check_in: session ? { at: session.check_in_at, ...loc.check_in, location_type: session.location_type, verification: session.verification, distance_m: session.distance_m } : null,
    check_out: session?.check_out_at ? { at: session.check_out_at, ...loc.check_out } : null,
    duration_seconds: duration(session, x.correction),
    exception, correction: x.correction && { classification: x.correction.classification, reason: x.correction.reason, corrected_by: x.correction.by_name, corrected_at: x.correction.created_at },
    notes: 'Location, address and device details are what the person\'s browser reported when they pressed Check In / Check Out. The address is estimated from GPS. None of it is proof of physical presence, and no movement between those moments is recorded.',
  };
}

/** One person's day with where they were. Out-of-scope people are reported as not found so their existence is not revealed. */
export async function monitorDetail(user, userId, dateText) {
  requireMonitor(user);
  const date = v.date(dateText, 'Date');
  if (!date) throw bad(400, 'Date is required');
  return detailOf(user, v.id(userId, 'Staff member'), date);
}

/** The signed-in person's own day. The scope is forced to their own id, whatever their role. */
export async function ownDetail(user, dateText) {
  requireStaff(user);
  const date = v.date(dateText, 'Date');
  if (!date) throw bad(400, 'Date is required');
  return detailOf({ ...user, role: 'admin' }, user.id, date);
}

export { monthOrCurrent };
