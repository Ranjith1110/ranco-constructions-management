import { worksOnBusinessData } from '../utils/companyScope.js';
import pool from '../config/db.js';
import { CORRECTION_CLASSES, MAX_RANGE_DAYS, STAFF_ATTENDANCE_ROLES } from '../config/attendanceConfig.js';
import { env } from '../config/env.js';
import * as authModel from '../models/authModel.js';
import { HttpError } from '../utils/httpError.js';
import { ACCURACY_LIMIT_M, isLatitude, isLongitude } from '../utils/geofence.js';
import { STATUS, classifyDay, eachDate, monthRange, summarise } from '../utils/attendanceCalendar.js';
import { withTransaction } from '../utils/transaction.js';
import { attendanceStartDate, startDateSql } from '../utils/attendanceEligibility.js';
import { canApprove } from './projectAccess.js';
import { checkInRequirement, describeLocation, evaluateCheckIn, fenceSnapshot } from './locationService.js';
import { describeDevice } from '../utils/deviceInfo.js';
import { reverseGeocode } from './geocodingService.js';
import * as v from './projectValidation.js';

// Staff (registered user) attendance. Separate from construction-labour attendance: no labour table is read or written.
// The server clock and the server-side distance check are authoritative; nothing the browser says about time, distance or
// "within radius" is trusted. Precise coordinates are stored on the session for the person's own record and are never written
// to the audit trail or notifications.

const bad = (status, message, code) => new HttpError(status, message, code);
export const requireStaff = (user) => { if (!STAFF_ATTENDANCE_ROLES.includes(user.role)) throw bad(403, 'My Attendance is available to company staff only'); };
const requireAdmin = (user) => { if (!canApprove(user)) throw bad(403, 'Only an administrator can manage staff attendance'); };
const TZ = env.businessTimeZone;
const NOW_SQL = "SELECT clock_timestamp() AS now, (clock_timestamp() AT TIME ZONE $1)::date::text AS today";
export async function clock(db = pool) {
  const r = (await db.query(NOW_SQL, [TZ])).rows[0];
  return { now: r.now, today: r.today };
}

export const SESSION_COLS = `s.id, s.user_id, s.work_date::text AS work_date, s.check_in_at, s.check_out_at, s.location_type, s.verification, s.distance_m::float8 AS distance_m,
    s.check_in_accuracy_m::float8 AS accuracy_m, s.project_id, p.name AS project_name, s.exception_id, s.client_request_id, s.check_out_request_id,
    (s.check_in_latitude IS NOT NULL) AS location_recorded, (s.check_out_latitude IS NOT NULL) AS check_out_location_recorded,
    s.check_in_address, s.check_out_address, s.check_in_geofence, s.check_out_geofence, s.check_in_captured_at, s.check_out_captured_at,
    s.check_in_latitude::float8 AS in_lat, s.check_in_longitude::float8 AS in_lon, s.check_out_latitude::float8 AS out_lat, s.check_out_longitude::float8 AS out_lon,
    s.check_out_accuracy_m::float8 AS out_accuracy_m, s.check_in_device, s.check_out_device, s.check_in_geocode, s.check_out_geocode, s.check_in_fence, s.check_out_fence`;
export const SESSION_SQL = `SELECT ${SESSION_COLS}
  FROM staff_attendance_sessions s LEFT JOIN projects p ON p.id = s.project_id`;
const presentSession = (row, now) => row && ({
  id: Number(row.id), work_date: row.work_date, check_in_at: row.check_in_at, check_out_at: row.check_out_at,
  duration_seconds: Math.max(0, Math.round(((row.check_out_at ?? now) - row.check_in_at) / 1000)), open: !row.check_out_at,
  location_type: row.location_type, verification: row.verification, distance_m: row.distance_m, accuracy_m: row.accuracy_m,
  project_id: row.project_id, project_name: row.project_name, exception_id: row.exception_id, location_recorded: row.location_recorded,
  check_out_location_recorded: row.check_out_location_recorded, check_in_address: row.check_in_address, check_out_address: row.check_out_address,
  check_in_geofence: row.check_in_geofence, check_out_geofence: row.check_out_geofence,
});
/** One press (check-in or check-out) with its own coordinates, address, device and geofence record. Nothing is shared between the two. */
const presentPress = (row, prefix, lat, lon, accuracy) => ({
  ...(lat === null ? {} : { latitude: lat, longitude: lon, accuracy_m: accuracy }), captured_at: row[`${prefix}_captured_at`], address: row[`${prefix}_address`], geofence: row[`${prefix}_geofence`],
  location_recorded: lat !== null, device: row[`${prefix}_device`] ?? null, geocode: row[`${prefix}_geocode`] ?? null, fence: row[`${prefix}_fence`] ?? null,
});
/** Coordinates and capture details for authorised views only (never part of a person's list or calendar response). */
export const presentLocations = (row) => row && ({
  check_in: presentPress(row, 'check_in', row.in_lat, row.in_lon, row.accuracy_m),
  check_out: row.check_out_at ? presentPress(row, 'check_out', row.out_lat, row.out_lon, row.out_accuracy_m) : null,
});

const COLUMN = { in: ['check_in_geocode', 'check_in_latitude', 'check_in_longitude'], out: ['check_out_geocode', 'check_out_latitude', 'check_out_longitude'] };
const RETRY_AFTER_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;

/**
 * Looks up the estimated address of one stored press and saves it beside the original coordinates, which are never changed.
 * Called after the attendance transaction has committed, so a slow or failing provider cannot affect the record; a failed
 * lookup is retried the next time the details are opened.
 */
export async function resolveAddress(sessionId, side) {
  const [column, latCol, lonCol] = COLUMN[side];
  try {
    const row = (await pool.query(`SELECT ${column} AS geocode, ${latCol}::float8 AS lat, ${lonCol}::float8 AS lon FROM staff_attendance_sessions WHERE id = $1`, [sessionId])).rows[0];
    if (!row || row.lat === null) return;
    const before = row.geocode;
    if (before?.status === 'resolved') return;
    if (before?.status === 'failed' && (before.attempts >= MAX_ATTEMPTS || Date.now() - Date.parse(before.resolved_at) < RETRY_AFTER_MS)) return;
    const result = await reverseGeocode(row.lat, row.lon);
    if (result.status === 'disabled') return;
    await pool.query(`UPDATE staff_attendance_sessions SET ${column} = $2 WHERE id = $1`, [sessionId, JSON.stringify({ resolved_at: new Date().toISOString(), ...result, attempts: (before?.attempts ?? 0) + 1 })]);
  } catch (error) {
    console.error('[geocode] could not store the address', error.code ?? error.message);
  }
}

// The press is already saved; wait only briefly for the address. A slower lookup still completes and is stored.
const ADDRESS_WAIT_MS = 4500;
function addressSoon(sessionId, side) {
  let timer;
  return Promise.race([resolveAddress(sessionId, side), new Promise((r) => { timer = setTimeout(r, ADDRESS_WAIT_MS); })]).finally(() => clearTimeout(timer));
}

// ---- location --------------------------------------------------------------------------------------------------------

function parseReported(body) {
  const { latitude, longitude, accuracy_m: accuracy, location_captured_at: capturedRaw } = body;
  if ([latitude, longitude, accuracy].every((x) => x === undefined || x === null || x === '')) return null;
  const num = (x) => (typeof x === 'string' && x.trim() !== '' ? Number(x) : x);
  const lat = num(latitude); const lon = num(longitude); const acc = num(accuracy);
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon) || !isLatitude(lat) || !isLongitude(lon)) {
    throw bad(400, 'The location sent is not valid. Retry the location and try again.', 'LOCATION_INVALID');
  }
  if (acc !== undefined && acc !== null && (typeof acc !== 'number' || !Number.isFinite(acc) || acc < 0)) throw bad(400, 'The location accuracy is not valid', 'LOCATION_INVALID');
  // The device's own timestamp of the reading. It is stored as "reported", and only a reading that is clearly not fresh is refused;
  // the check-in/out time itself is always the server's.
  let capturedAt = null;
  if (capturedRaw !== undefined && capturedRaw !== null && capturedRaw !== '') {
    const t = new Date(typeof capturedRaw === 'string' && /^\d+$/.test(capturedRaw) ? Number(capturedRaw) : capturedRaw);
    if (Number.isNaN(t.getTime())) throw bad(400, 'The location time is not valid. Retry the location and try again.', 'LOCATION_INVALID');
    const drift = Date.now() - t.getTime();
    if (drift > LOCATION_MAX_AGE_MS || drift < -LOCATION_MAX_FUTURE_MS) throw bad(400, 'The device location is out of date. Retry the location and try again.', 'LOCATION_STALE');
    capturedAt = t.toISOString();
  }
  return { latitude: lat, longitude: lon, accuracy_m: acc ?? null, captured_at: capturedAt };
}
const LOCATION_MAX_AGE_MS = 10 * 60 * 1000;
const LOCATION_MAX_FUTURE_MS = 5 * 60 * 1000;

const REFUSALS = {
  outside: ['LOCATION_OUTSIDE', 'You are outside the allowed check-in area'],
  poor_accuracy: ['LOCATION_POOR_ACCURACY', `The device location is not accurate enough (needs ${ACCURACY_LIMIT_M} m or better). Move to an open area and retry the location`],
  invalid_location: ['LOCATION_INVALID', 'The location sent is not valid. Retry the location and try again'],
  not_configured: ['LOCATION_NOT_CONFIGURED', 'Location restriction is on but the check-in location is not completely set up. Ask an administrator to check Company Settings'],
};

/** The server's decision for one check-in: where it counts as being, and what to store. Throws a refusal when it is not allowed. */
async function decideLocation(db, user, reported, today) {
  const need = await checkInRequirement(user);
  const exception = (await db.query("SELECT id FROM site_visit_requests WHERE user_id = $1 AND visit_date = $2 AND status = 'approved' ORDER BY id LIMIT 1", [user.id, today])).rows[0] ?? null;
  const policy = { location_required: need.location_required, office_restricted: need.office, project_sites: need.sites.length, exception_available: Boolean(exception), accuracy_limit_m: ACCURACY_LIMIT_M };
  if (!need.location_required) return { location_type: 'not_required', verification: 'not_required', policy, store: reported };
  if (reported) {
    const verdict = await evaluateCheckIn(user, reported);
    if (verdict.allowed && verdict.matched) {
      return { location_type: verdict.matched.kind === 'office' ? 'office' : 'project_site', verification: 'verified', project_id: verdict.matched.project_id, distance_m: verdict.distance_m, accuracy_m: reported.accuracy_m, policy, store: reported };
    }
    if (!exception) {
      const [code, message] = REFUSALS[verdict.status] ?? ['LOCATION_OUTSIDE', 'Your location could not be verified'];
      const extra = verdict.status === 'outside' && verdict.distance_m !== null && verdict.distance_m !== undefined ? ` (about ${Math.round(verdict.distance_m)} m away; allowed ${verdict.radius_m} m)` : '';
      throw bad(403, `${message}${extra}. You can request a site-visit exception if you are working elsewhere today.`, code);
    }
  } else if (!exception) {
    throw bad(422, 'Your location is needed to check in. Allow location access and try again.', 'LOCATION_REQUIRED');
  }
  return { location_type: 'site_visit_exception', verification: 'exception', exception_id: exception.id, accuracy_m: reported?.accuracy_m ?? null, policy, store: reported };
}

// ---- today / check-in / check-out ---------------------------------------------------------------------------------

async function userRow(db, id) {
  return (await db.query(`SELECT u.id, u.name, ${startDateSql('u')}::text AS start_date FROM users u WHERE u.id = $1 AND u.deleted_at IS NULL AND u.status = 'active'`, [id])).rows[0];
}

export async function today(user) {
  requireStaff(user);
  const { now, today: date } = await clock();
  const session = (await pool.query(`${SESSION_SQL} WHERE s.user_id = $1 AND s.work_date = $2`, [user.id, date])).rows[0] ?? null;
  const previous = (await pool.query(`${SESSION_SQL} WHERE s.user_id = $1 AND s.work_date < $2 AND s.check_out_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM staff_attendance_corrections c WHERE c.user_id = s.user_id AND c.work_date = s.work_date) ORDER BY s.work_date DESC LIMIT 1`, [user.id, date])).rows[0] ?? null;
  const need = await checkInRequirement(user);
  const exception = (await pool.query("SELECT id, purpose, location_text FROM site_visit_requests WHERE user_id = $1 AND visit_date = $2 AND status = 'approved' LIMIT 1", [user.id, date])).rows[0] ?? null;
  const pending = (await pool.query("SELECT id FROM site_visit_requests WHERE user_id = $1 AND visit_date = $2 AND status = 'pending' LIMIT 1", [user.id, date])).rows[0] ?? null;
  const state = !session ? 'not_checked_in' : session.check_out_at ? 'checked_out' : 'checked_in';
  const profile = await userRow(pool, user.id);
  return {
    business_date: date, timezone: TZ, server_time: now, state,
    session: presentSession(session, now), previous_open_session: previous && { work_date: previous.work_date, check_in_at: previous.check_in_at },
    can_check_in: state === 'not_checked_in' && !(profile?.start_date && profile.start_date > date),
    can_check_out: state === 'checked_in',
    requirements: { location_required: need.location_required, office_restricted: need.office, project_sites: need.sites, accuracy_limit_m: ACCURACY_LIMIT_M, exception_today: exception, pending_exception_today: pending },
    attendance_start_date: profile?.start_date ?? null,
    joining_date: profile?.start_date ?? null,
  };
}

export async function checkIn(user, body, ip, userAgent) {
  requireStaff(user);
  v.requireBody(body);
  const key = v.requestKey(body.client_request_id);
  const reported = parseReported(body);
  const device = describeDevice(userAgent, body.device);
  const done = await withTransaction(async (db) => {
    // Serialise this person's check-ins: a double click, retry or second device waits here and then sees the first result.
    const profile = (await db.query(`SELECT u.id, ${startDateSql('u')}::text AS start_date FROM users u WHERE u.id = $1 AND u.deleted_at IS NULL AND u.status = 'active' FOR UPDATE OF u`, [user.id])).rows[0];
    if (!profile) throw bad(403, 'Your account is not active');
    const { now, today: date } = await clock(db);
    if (profile.start_date > date) throw bad(403, `Attendance starts on ${profile.start_date}`, 'BEFORE_JOINING');
    const existing = (await db.query(`${SESSION_SQL} WHERE s.user_id = $1 AND s.work_date = $2`, [user.id, date])).rows[0];
    if (existing) {
      if (key && existing.client_request_id === key) return { session: presentSession(existing, now), replayed: true };
      throw bad(409, 'You have already checked in today', 'ALREADY_CHECKED_IN');
    }
    const decision = await decideLocation(db, user, reported, date);
    const store = decision.store;
    const place = await describeLocation(user.id, store, db); // a name for display only; the coordinates stay the authoritative record
    const fence = await fenceSnapshot(user.id, store, { required: decision.policy.location_required, exception: decision.verification === 'exception', db });
    const row = (await db.query(
      `INSERT INTO staff_attendance_sessions (user_id, work_date, check_in_at, check_in_latitude, check_in_longitude, check_in_accuracy_m, check_in_captured_at, check_in_address, check_in_geofence,
          location_type, project_id, exception_id, distance_m, verification, policy, client_request_id, check_in_device, check_in_fence)
       VALUES ($1, $2, clock_timestamp(), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING id`,
      [user.id, date, store?.latitude ?? null, store?.longitude ?? null, store?.accuracy_m ?? null, store?.captured_at ?? null, place?.label ?? null, place?.geofence ?? null,
        decision.location_type, decision.project_id ?? null, decision.exception_id ?? null,
        decision.distance_m ?? null, decision.verification, JSON.stringify(decision.policy), key ?? null, device && JSON.stringify(device), JSON.stringify(fence)])).rows[0];
    await authModel.recordAudit(db, { event: 'staff_checked_in', actorId: user.id, targetId: user.id, ip, detail: { work_date: date, location_type: decision.location_type, verification: decision.verification, project_id: decision.project_id ?? null } });
    const saved = (await db.query(`${SESSION_SQL} WHERE s.id = $1`, [row.id])).rows[0];
    return { session: presentSession(saved, now), replayed: false };
  });
  if (!done.replayed) await addressSoon(done.session.id, 'in');
  return done;
}

export async function checkOut(user, body, ip, userAgent) {
  requireStaff(user);
  v.requireBody(body ?? {});
  const key = v.requestKey(body?.client_request_id);
  const reported = parseReported(body ?? {}); // a fresh reading taken for this press; never the check-in position. No geofence rule applies at check-out.
  const device = describeDevice(userAgent, body?.device);
  const done = await withTransaction(async (db) => {
    await db.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    const { now, today: date } = await clock(db);
    const row = (await db.query(`${SESSION_SQL} WHERE s.user_id = $1 AND s.work_date = $2 FOR UPDATE OF s`, [user.id, date])).rows[0];
    if (!row) {
      const stale = (await db.query('SELECT work_date::text AS d FROM staff_attendance_sessions WHERE user_id = $1 AND check_out_at IS NULL AND work_date < $2 ORDER BY work_date DESC LIMIT 1', [user.id, date])).rows[0];
      if (stale) throw bad(409, `Your check-in on ${stale.d} has no check-out. It cannot be closed from here; ask an administrator to correct it.`, 'MISSING_CHECKOUT');
      throw bad(409, 'You have not checked in today', 'NO_OPEN_SESSION');
    }
    if (row.check_out_at) {
      if (key && row.check_out_request_id === key) return { session: presentSession(row, now), replayed: true };
      throw bad(409, 'You have already checked out today', 'ALREADY_CHECKED_OUT');
    }
    const place = await describeLocation(user.id, reported, db);
    await db.query(`UPDATE staff_attendance_sessions SET check_out_at = clock_timestamp(), check_out_request_id = $2, check_out_latitude = $3, check_out_longitude = $4, check_out_accuracy_m = $5,
        check_out_captured_at = $6, check_out_address = $7, check_out_geofence = $8, check_out_device = $9, check_out_fence = $10 WHERE id = $1`,
    [row.id, key ?? null, reported?.latitude ?? null, reported?.longitude ?? null, reported?.accuracy_m ?? null, reported?.captured_at ?? null, place?.label ?? null, place?.geofence ?? null,
      device && JSON.stringify(device), JSON.stringify(await fenceSnapshot(user.id, reported, { required: false, db }))]);
    const saved = (await db.query(`${SESSION_SQL} WHERE s.id = $1`, [row.id])).rows[0];
    await authModel.recordAudit(db, { event: 'staff_checked_out', actorId: user.id, targetId: user.id, ip, detail: { work_date: date, duration_seconds: presentSession(saved, now).duration_seconds } });
    return { session: presentSession(saved, now), replayed: false };
  });
  if (!done.replayed) await addressSoon(done.session.id, 'out');
  return done;
}

// ---- calendar, history, summaries -----------------------------------------------------------------------------------

/** Classified days for one person over [from, to]. All sources come from PostgreSQL. */
export async function buildDays(db, userId, from, to, todayDate) {
  const [profile, policy, holidays, sessions, corrections, leaves] = await Promise.all([
    attendanceStartDate(db, userId),
    db.query('SELECT weekly_off_days FROM staff_attendance_policy WHERE id = 1'),
    db.query('SELECT holiday_date::text AS d, name FROM staff_holidays WHERE holiday_date BETWEEN $1 AND $2', [from, to]),
    db.query(`${SESSION_SQL} WHERE s.user_id = $1 AND s.work_date BETWEEN $2 AND $3`, [userId, from, to]),
    db.query(`SELECT DISTINCT ON (c.work_date) c.work_date::text AS d, c.classification, c.corrected_check_out_at, c.reason, c.created_at, u.name AS by_name
        FROM staff_attendance_corrections c LEFT JOIN users u ON u.id = c.corrected_by WHERE c.user_id = $1 AND c.work_date BETWEEN $2 AND $3 ORDER BY c.work_date, c.id DESC`, [userId, from, to]),
    db.query("SELECT id, leave_type, from_date::text AS f, to_date::text AS t, half_day, pay_class FROM leave_requests WHERE user_id = $1 AND status = 'approved' AND from_date <= $3 AND to_date >= $2", [userId, from, to]),
  ]);
  const offs = new Set((policy.rows[0]?.weekly_off_days ?? []).map(Number));
  const hol = new Map(holidays.rows.map((h) => [h.d, h.name]));
  const ses = new Map(sessions.rows.map((s) => [s.work_date, s]));
  const cor = new Map(corrections.rows.map((c) => [c.d, c]));
  const lv = new Map();
  for (const l of leaves.rows) for (const d of eachDate(l.f < from ? from : l.f, l.t > to ? to : l.t)) if (!lv.has(d)) lv.set(d, l);
  const { now } = await clock(db);
  const joining = profile ?? null;
  return eachDate(from, to).map((date) => {
    const session = ses.get(date) ?? null;
    const correction = cor.get(date) ?? null;
    const leave = lv.get(date) ?? null;
    const day = classifyDay({ date, today: todayDate, joiningDate: joining, weeklyOffs: offs, holiday: hol.get(date) ?? null, session, correction, leave });
    const info = STATUS[day.status];
    return {
      ...day, code: info.code, label: info.label,
      check_in_at: session?.check_in_at ?? null, check_out_at: session?.check_out_at ?? correction?.corrected_check_out_at ?? null,
      session: session ? presentSession(session, now) : null,
      correction: correction && { classification: correction.classification, reason: correction.reason, corrected_by: correction.by_name, corrected_at: correction.created_at },
      leave: leave && { id: leave.id, leave_type: leave.leave_type, half_day: leave.half_day, pay_class: leave.pay_class },
    };
  });
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const monthOrCurrent = (value, todayDate) => {
  if (value === undefined || value === '') return todayDate.slice(0, 7);
  if (typeof value !== 'string' || !MONTH.test(value)) throw bad(400, 'Month must look like 2026-12');
  return value;
};

export async function calendar(user, query = {}) {
  requireStaff(user);
  const { today: date } = await clock();
  const month = monthOrCurrent(query.month, date);
  const { from, to } = monthRange(month);
  const days = await buildDays(pool, user.id, from, to, date);
  return { month, today: date, timezone: TZ, days: days.map(publicDay), summary: summarise(days), weekly_off_days: (await pool.query('SELECT weekly_off_days FROM staff_attendance_policy WHERE id = 1')).rows[0].weekly_off_days };
}
export async function summary(user, query = {}) {
  requireStaff(user);
  const { today: date } = await clock();
  const month = monthOrCurrent(query.month, date);
  const { from, to } = monthRange(month);
  return { month, summary: summarise(await buildDays(pool, user.id, from, to, date)) };
}

/** What a person is shown about a day: never other people's data, and no raw coordinates (the session keeps them privately). */
const publicDay = (d) => ({ date: d.date, status: d.status, code: d.code, label: d.label, flags: d.flags, source: d.source, holiday: d.holiday, check_in_at: d.check_in_at, check_out_at: d.check_out_at, duration_seconds: d.duration_seconds,
  location_type: d.session?.location_type ?? null, check_in_address: d.session?.check_in_address ?? null, check_out_address: d.session?.check_out_address ?? null, check_in_location_recorded: d.session?.location_recorded ?? false, verification: d.session?.verification ?? null, distance_m: d.session?.distance_m ?? null, project_name: d.session?.project_name ?? null, exception_id: d.session?.exception_id ?? null, correction: d.correction, leave: d.leave, leave_fraction: d.leave_fraction });

const SORTS = new Set(['date', 'status', 'duration']);
export async function history(user, query = {}) {
  requireStaff(user);
  const { today: date } = await clock();
  let from; let to;
  if (query.from || query.to) {
    from = v.date(query.from, 'From date'); to = v.date(query.to, 'To date');
    if (!from || !to) throw bad(400, 'Give both a from and a to date');
    if (from > to) throw bad(400, 'The to date cannot be before the from date');
    if (Date.parse(to) - Date.parse(from) > MAX_RANGE_DAYS * 86400000) throw bad(400, `Choose a range of at most ${MAX_RANGE_DAYS} days`);
  } else {
    ({ from, to } = monthRange(monthOrCurrent(query.month, date)));
  }
  let days = (await buildDays(pool, user.id, from, to, date)).filter((d) => d.status !== 'future' && d.status !== 'not_joined');
  const status = query.status;
  if (status) { if (!STATUS[status] || status === 'future') throw bad(400, 'Unknown status filter'); days = days.filter((d) => d.status === status); }
  const sort = SORTS.has(query.sort) ? query.sort : 'date';
  const dir = query.order === 'asc' ? 1 : -1;
  days.sort((a, b) => dir * (sort === 'date' ? a.date.localeCompare(b.date) : sort === 'status' ? a.status.localeCompare(b.status) : (a.duration_seconds ?? -1) - (b.duration_seconds ?? -1)));
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 31));
  const page = Math.max(1, Number(query.page) || 1);
  return { from, to, timezone: TZ, total: days.length, page, limit, days: days.slice((page - 1) * limit, page * limit).map(publicDay), summary: summarise(await buildDays(pool, user.id, from, to, date)) };
}

const csvCell = (value) => { const s = value === null || value === undefined ? '' : String(value); return /^[=+\-@\t\r]/.test(s) || /[",\n]/.test(s) ? `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s; };
/** The person's own history as CSV (filters respected, no coordinates). */
export async function exportHistory(user, query = {}) {
  const data = await history(user, { ...query, page: 1, limit: 100 });
  const all = [...data.days];
  for (let p = 2; p <= Math.ceil(data.total / 100); p += 1) all.push(...(await history(user, { ...query, page: p, limit: 100 })).days);
  const fmt = (t) => (t ? new Date(t).toLocaleString('en-GB', { timeZone: TZ, hour12: false }) : '');
  const dur = (s) => (s === null || s === undefined ? '' : `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`);
  const rows = [['Date', 'Check in', 'Check out', 'Duration', 'Location', 'Status'], ...all.map((d) => [d.date, fmt(d.check_in_at), fmt(d.check_out_at), dur(d.duration_seconds), d.location_type ? d.location_type.replace(/_/g, ' ') : '', d.label])];
  return { name: `my-attendance-${data.from}-to-${data.to}.csv`, csv: rows.map((r) => r.map(csvCell).join(',')).join('\r\n') };
}

// ---- administrator: grid, corrections, weekly offs, holidays, payroll inputs ------------------------------------------

async function staffList(db) {
  return (await db.query(`SELECT id, name, role, designation, employee_id FROM users WHERE deleted_at IS NULL AND status = 'active' AND role = ANY($1) AND ${worksOnBusinessData()} ORDER BY name`, [STAFF_ATTENDANCE_ROLES])).rows;
}

export async function overview(user, query = {}) {
  requireAdmin(user);
  const { today: date } = await clock();
  const month = monthOrCurrent(query.month, date);
  const { from, to } = monthRange(month);
  const staff = [];
  for (const s of await staffList(pool)) {
    const days = await buildDays(pool, s.id, from, to, date);
    staff.push({ ...s, days: days.map((d) => ({ date: d.date, status: d.status, code: d.code, flags: d.flags })), summary: summarise(days) });
  }
  return { month, today: date, from, to, staff, weekly_off_days: (await pool.query('SELECT weekly_off_days FROM staff_attendance_policy WHERE id = 1')).rows[0].weekly_off_days };
}

export async function staffDay(user, userId, dateText) {
  requireAdmin(user);
  const d = v.date(dateText, 'Date');
  const { today: date } = await clock();
  const target = (await pool.query(`SELECT id, name FROM users WHERE id = $1 AND deleted_at IS NULL AND role = ANY($2) AND ${worksOnBusinessData()}`, [userId, STAFF_ATTENDANCE_ROLES])).rows[0];
  if (!target) throw bad(404, 'Staff member not found');
  const [day] = await buildDays(pool, userId, d, d, date);
  return { user: target, timezone: TZ, day: { ...publicDay(day), session: day.session } };
}

export async function correct(user, body, ip) {
  requireAdmin(user);
  v.requireBody(body);
  const userId = v.id(body.user_id, 'Staff member');
  const workDate = v.date(body.date, 'Date');
  if (!workDate) throw bad(400, 'Date is required');
  const classification = v.oneOf(body.classification, 'Attendance', Object.keys(CORRECTION_CLASSES));
  const reason = v.text(body.reason, 'Reason', { max: 300, required: true });
  const outRaw = body.check_out_at;
  return withTransaction(async (db) => {
    const { now, today: date } = await clock(db);
    if (workDate > date) throw bad(400, 'Attendance cannot be corrected for a future date');
    const target = (await db.query(`SELECT u.id, u.name, ${startDateSql('u')}::text AS start_date FROM users u WHERE u.id = $1 AND u.deleted_at IS NULL AND u.role = ANY($2) AND ${worksOnBusinessData('u')} FOR UPDATE OF u`, [userId, STAFF_ATTENDANCE_ROLES])).rows[0];
    if (!target) throw bad(404, 'Staff member not found');
    if (target.id === user.id) throw bad(403, 'You cannot correct your own attendance');
    if (workDate < target.start_date) throw bad(400, `${target.name}'s attendance starts on ${target.start_date}; earlier dates cannot be recorded or corrected`, 'BEFORE_JOINING');
    const session = (await db.query(`${SESSION_SQL} WHERE s.user_id = $1 AND s.work_date = $2 FOR UPDATE OF s`, [userId, workDate])).rows[0] ?? null;
    let checkOut = null;
    if (outRaw !== undefined && outRaw !== null && outRaw !== '') {
      if (!session) throw bad(400, 'There is no check-in on that date to attach a check-out to');
      const t = new Date(outRaw);
      if (Number.isNaN(t.getTime())) throw bad(400, 'Check-out time is not valid');
      if (t < session.check_in_at) throw bad(400, 'Check-out cannot be before check-in');
      if (t > now) throw bad(400, 'Check-out cannot be in the future');
      if (session.check_out_at) throw bad(409, 'This day already has a check-out; the original is kept and cannot be replaced');
      checkOut = t.toISOString();
    }
    const [before] = await buildDays(db, userId, workDate, workDate, date);
    await db.query('INSERT INTO staff_attendance_corrections (user_id, work_date, classification, corrected_check_out_at, reason, original, corrected_by) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [userId, workDate, classification, checkOut, reason, JSON.stringify({ status: before.status, check_in_at: session?.check_in_at ?? null, check_out_at: session?.check_out_at ?? null }), user.id]);
    await authModel.recordAudit(db, { event: 'staff_attendance_corrected', actorId: user.id, targetId: userId, ip, detail: { work_date: workDate, from: before.status, to: classification, reason } });
    const [after] = await buildDays(db, userId, workDate, workDate, date);
    return { day: publicDay(after) };
  });
}

export async function getPolicy(user) {
  requireAdmin(user);
  const policy = (await pool.query('SELECT weekly_off_days, updated_at FROM staff_attendance_policy WHERE id = 1')).rows[0];
  const holidays = (await pool.query('SELECT id, holiday_date::text AS date, name FROM staff_holidays ORDER BY holiday_date')).rows;
  return { weekly_off_days: policy.weekly_off_days, updated_at: policy.updated_at, holidays };
}
export async function setWeeklyOffs(user, body, ip) {
  requireAdmin(user);
  v.requireBody(body);
  if (!Array.isArray(body.weekly_off_days)) throw bad(400, 'weekly_off_days must be a list of weekday numbers (0 = Sunday ... 6 = Saturday)');
  const days = [...new Set(body.weekly_off_days)];
  if (!days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) || days.length > 3) throw bad(400, 'Choose up to three weekdays between 0 (Sunday) and 6 (Saturday)');
  days.sort((a, b) => a - b);
  await withTransaction(async (db) => {
    const prev = (await db.query('SELECT weekly_off_days FROM staff_attendance_policy WHERE id = 1 FOR UPDATE')).rows[0].weekly_off_days;
    if (JSON.stringify(prev) === JSON.stringify(days)) return;
    await db.query('UPDATE staff_attendance_policy SET weekly_off_days = $1, updated_by = $2, updated_at = clock_timestamp() WHERE id = 1', [days, user.id]);
    await authModel.recordAudit(db, { event: 'staff_weekly_offs_changed', actorId: user.id, ip, detail: { weekly_off_days: days, previous: prev } });
  });
  return getPolicy(user);
}
export async function addHoliday(user, body, ip) {
  requireAdmin(user);
  v.requireBody(body);
  const d = v.date(body.date, 'Date');
  if (!d) throw bad(400, 'Date is required');
  const name = v.text(body.name, 'Holiday name', { max: 120, required: true });
  await withTransaction(async (db) => {
    const r = await db.query('INSERT INTO staff_holidays (holiday_date, name, created_by) VALUES ($1, $2, $3) ON CONFLICT (holiday_date) DO NOTHING RETURNING id', [d, name, user.id]);
    if (!r.rows[0]) throw bad(409, 'A holiday is already set for that date', 'DUPLICATE_HOLIDAY');
    await authModel.recordAudit(db, { event: 'staff_holiday_added', actorId: user.id, ip, detail: { id: r.rows[0].id, date: d, name } });
  });
  return getPolicy(user);
}
export async function removeHoliday(user, id, ip) {
  requireAdmin(user);
  await withTransaction(async (db) => {
    const r = await db.query('DELETE FROM staff_holidays WHERE id = $1 RETURNING holiday_date::text AS d, name', [id]);
    if (!r.rows[0]) throw bad(404, 'Holiday not found');
    await authModel.recordAudit(db, { event: 'staff_holiday_removed', actorId: user.id, ip, detail: { id, date: r.rows[0].d, name: r.rows[0].name } });
  });
  return getPolicy(user);
}

/** Verified monthly inputs for payroll. Read-only: it changes no salary, and unmarked days are reported, never deducted. */
export async function payrollInputs(db, userIds, month) {
  const { today: date } = await clock(db);
  const { from, to } = monthRange(month);
  const out = new Map();
  for (const id of userIds) {
    const days = await buildDays(db, id, from, to, date);
    const s = summarise(days);
    out.set(id, { month, period_from: from, period_to: to, present_days: s.present_days, absent_days: s.absent_days, half_days: s.half_days, paid_leave_days: s.paid_leave_days, unpaid_leave_days: s.unpaid_leave_days,
      unmarked_days: s.unmarked_days, weekly_offs: s.weekly_offs, holidays: s.holidays, missing_checkouts: s.missing_checkouts, month_complete: date > to, as_of: date,
      note: 'Informational. No deduction is calculated from these figures until a payroll policy is approved; unmarked days are never treated as absence.' });
  }
  return out;
}
export async function payrollInputsFor(user, query = {}) {
  requireAdmin(user);
  const { today: date } = await clock();
  const month = monthOrCurrent(query.month, date);
  const staff = await staffList(pool);
  const inputs = await payrollInputs(pool, staff.map((s) => s.id), month);
  return { month, staff: staff.map((s) => ({ user_id: s.id, name: s.name, employee_id: s.employee_id, ...inputs.get(s.id) })) };
}
