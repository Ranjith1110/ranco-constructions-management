import { startDateSql } from '../utils/attendanceEligibility.js';
import pool from '../config/db.js';
import { LEAVE_TYPES } from '../config/attendanceConfig.js';
import * as authModel from '../models/authModel.js';
import { HttpError } from '../utils/httpError.js';
import { eachDate, weekday } from '../utils/attendanceCalendar.js';
import { withTransaction } from '../utils/transaction.js';
import { canApprove } from './projectAccess.js';
import { clock, requireStaff } from './staffAttendanceService.js';
import * as v from './projectValidation.js';

// Staff leave requests. A request is only a request: pending leave never changes attendance, and approval is by an administrator
// who also classifies the leave Paid or Unpaid (nothing assumes a leave policy or allowance; no balances are shown).
const bad = (status, message, code) => new HttpError(status, message, code);
const SQL = `SELECT l.id, l.user_id, u.name AS user_name, u.employee_id, l.leave_type, l.from_date::text AS from_date, l.to_date::text AS to_date, l.half_day, l.days::float8 AS days, l.reason, l.status, l.pay_class,
    l.reviewed_at, r.name AS reviewed_by_name, l.review_notes, l.cancelled_at, l.created_at FROM leave_requests l JOIN users u ON u.id = l.user_id LEFT JOIN users r ON r.id = l.reviewed_by`;
const MAX_SPAN_DAYS = 90;
const MAX_AHEAD_DAYS = 366;

/** Deductible leave days: calendar days minus weekly offs and holidays (half day = 0.5). */
async function countDays(db, from, to, half) {
  const offs = new Set(((await db.query('SELECT weekly_off_days FROM staff_attendance_policy WHERE id = 1')).rows[0]?.weekly_off_days ?? []).map(Number));
  const hol = new Set((await db.query('SELECT holiday_date::text AS d FROM staff_holidays WHERE holiday_date BETWEEN $1 AND $2', [from, to])).rows.map((r) => r.d));
  const working = eachDate(from, to).filter((d) => !offs.has(weekday(d)) && !hol.has(d)).length;
  return half ? (working ? 0.5 : 0) : working;
}

export async function create(user, body, ip) {
  requireStaff(user);
  v.requireBody(body);
  const key = v.requestKey(body.client_request_id);
  const leaveType = v.oneOf(body.leave_type, 'Leave type', Object.keys(LEAVE_TYPES));
  const from = v.date(body.from_date, 'From date'); const to = v.date(body.to_date ?? body.from_date, 'To date');
  if (!from || !to) throw bad(400, 'From date and to date are required');
  v.dateRange(from, to, 'To date');
  const half = body.half_day === true;
  if (body.half_day !== undefined && typeof body.half_day !== 'boolean') throw bad(400, 'half_day must be true or false');
  if (half && from !== to) throw bad(400, 'A half-day leave must be a single date');
  const reason = v.text(body.reason, 'Reason', { max: 500, required: true });
  if ((Date.parse(to) - Date.parse(from)) / 86400000 + 1 > MAX_SPAN_DAYS) throw bad(400, `A single request can cover at most ${MAX_SPAN_DAYS} days`);
  return withTransaction(async (db) => {
    const profile = (await db.query(`SELECT u.id, u.name, ${startDateSql('u')}::text AS start_date FROM users u WHERE u.id = $1 AND u.deleted_at IS NULL AND u.status = 'active' FOR UPDATE OF u`, [user.id])).rows[0];
    if (!profile) throw bad(403, 'Your account is not active');
    const { today } = await clock(db);
    if (key) { const dup = (await db.query(`${SQL} WHERE l.user_id = $1 AND l.client_request_id = $2`, [user.id, key])).rows[0]; if (dup) return { leave: dup, replayed: true }; }
    if (from < profile.start_date) throw bad(400, `Leave cannot start before your attendance start date (${profile.start_date})`, 'BEFORE_JOINING');
    if (Date.parse(to) - Date.parse(today) > MAX_AHEAD_DAYS * 86400000) throw bad(400, 'That date is too far ahead');
    const days = await countDays(db, from, to, half);
    if (days <= 0) throw bad(400, 'Those dates are all weekly offs or holidays, so there is nothing to apply for', 'NO_WORKING_DAYS');
    const overlap = (await db.query("SELECT id FROM leave_requests WHERE user_id = $1 AND status IN ('pending', 'approved') AND from_date <= $3 AND to_date >= $2 LIMIT 1", [user.id, from, to])).rows[0];
    if (overlap) throw bad(409, 'You already have a pending or approved leave request that overlaps these dates', 'LEAVE_OVERLAP');
    const row = (await db.query('INSERT INTO leave_requests (user_id, leave_type, from_date, to_date, half_day, days, reason, client_request_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id',
      [user.id, leaveType, from, to, half, days, reason, key ?? null])).rows[0];
    await authModel.recordAudit(db, { event: 'leave_request_created', actorId: user.id, ip, detail: { id: row.id, requester_id: user.id, requester_name: profile.name, leave_type: leaveType, from_date: from, to_date: to, days } });
    return { leave: (await db.query(`${SQL} WHERE l.id = $1`, [row.id])).rows[0], replayed: false };
  });
}

function paging(q) {
  return { limit: Math.min(100, Math.max(1, Number(q.limit) || 20)), page: Math.max(1, Number(q.page) || 1) };
}
const STATUSES = ['pending', 'approved', 'rejected', 'cancelled'];

export async function mine(user, query = {}) {
  requireStaff(user);
  const { limit, page } = paging(query);
  const params = [user.id]; let where = 'l.user_id = $1';
  if (query.status) { v.oneOf(query.status, 'Status', STATUSES); params.push(query.status); where += ` AND l.status = $${params.length}`; }
  const total = (await pool.query(`SELECT COUNT(*)::int AS n FROM leave_requests l WHERE ${where}`, params)).rows[0].n;
  const rows = (await pool.query(`${SQL} WHERE ${where} ORDER BY l.created_at DESC, l.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, params)).rows;
  return { total, page, limit, leaves: rows, leave_types: LEAVE_TYPES, balances: null, balances_note: 'No leave allowance policy has been approved, so no balances are shown.' };
}

export async function cancel(user, id, ip) {
  requireStaff(user);
  return withTransaction(async (db) => {
    const row = (await db.query('SELECT id, status, from_date::text AS from_text FROM leave_requests WHERE id = $1 AND user_id = $2 FOR UPDATE', [id, user.id])).rows[0];
    if (!row) throw bad(404, 'Leave request not found');
    const { today } = await clock(db);
    if (row.status === 'cancelled') throw bad(409, 'This request is already cancelled', 'ALREADY_CANCELLED');
    if (row.status === 'rejected') throw bad(409, 'A rejected request cannot be cancelled');
    if (row.status === 'approved') {
      if (row.from_text <= today) throw bad(409, 'Approved leave that has started cannot be cancelled here; ask an administrator', 'LEAVE_STARTED');
    }
    await db.query("UPDATE leave_requests SET status = 'cancelled', cancelled_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = $1", [id]);
    await authModel.recordAudit(db, { event: 'leave_request_cancelled', actorId: user.id, ip, detail: { id, requester_id: user.id, was: row.status, from_date: row.from_text } });
    return { leave: (await db.query(`${SQL} WHERE l.id = $1`, [id])).rows[0] };
  });
}

export async function list(admin, query = {}) {
  if (!canApprove(admin)) throw bad(403, 'Only an administrator can review leave requests');
  const { limit, page } = paging(query);
  const params = []; const where = [];
  if (query.status) { v.oneOf(query.status, 'Status', STATUSES); params.push(query.status); where.push(`l.status = $${params.length}`); }
  if (query.user_id) { params.push(v.id(Number(query.user_id), 'Staff member')); where.push(`l.user_id = $${params.length}`); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await pool.query(`SELECT COUNT(*)::int AS n FROM leave_requests l ${w}`, params)).rows[0].n;
  const counts = (await pool.query('SELECT status, COUNT(*)::int AS n FROM leave_requests GROUP BY status')).rows;
  const rows = (await pool.query(`${SQL} ${w} ORDER BY (l.status = 'pending') DESC, l.created_at DESC, l.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, params)).rows;
  return { total, page, limit, leaves: rows, counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) };
}

export async function review(admin, id, body, ip) {
  if (!canApprove(admin)) throw bad(403, 'Only an administrator can review leave requests');
  v.requireBody(body);
  const decision = v.oneOf(body.decision, 'Decision', ['approve', 'reject']);
  const notes = v.text(body.notes, 'Notes', { max: 300 });
  return withTransaction(async (db) => {
    const row = (await db.query('SELECT * FROM leave_requests WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!row) throw bad(404, 'Leave request not found');
    if (row.user_id === admin.id) throw bad(403, 'You cannot review your own request');
    if (row.status !== 'pending') throw bad(409, `This request is already ${row.status}`, 'ALREADY_REVIEWED');
    const dates = (await db.query('SELECT from_date::text AS f, to_date::text AS t FROM leave_requests WHERE id = $1', [id])).rows[0];
    const who = (await db.query('SELECT name FROM users WHERE id = $1', [row.user_id])).rows[0];
    if (decision === 'reject') {
      if (!notes) throw bad(400, 'Give a reason for rejecting the request');
      await db.query("UPDATE leave_requests SET status = 'rejected', reviewed_by = $2, reviewed_at = clock_timestamp(), review_notes = $3, updated_at = clock_timestamp() WHERE id = $1", [id, admin.id, notes]);
    } else {
      const pay = v.oneOf(body.pay_class, 'Paid or unpaid', ['paid', 'unpaid']);
      if (row.leave_type === 'unpaid' && pay === 'paid') throw bad(400, 'Unpaid leave cannot be approved as paid');
      const days = await countDays(db, dates.f, dates.t, row.half_day);
      if (days <= 0) throw bad(409, 'These dates are now weekly offs or holidays, so there is no leave to approve', 'NO_WORKING_DAYS');
      await db.query("UPDATE leave_requests SET status = 'approved', pay_class = $2, days = $3, reviewed_by = $4, reviewed_at = clock_timestamp(), review_notes = $5, updated_at = clock_timestamp() WHERE id = $1", [id, pay, days, admin.id, notes ?? null]);
    }
    await authModel.recordAudit(db, { event: decision === 'approve' ? 'leave_request_approved' : 'leave_request_rejected', actorId: admin.id, ip,
      detail: { id, requester_id: row.user_id, requester_name: who.name, from_date: dates.f, to_date: dates.t, ...(decision === 'approve' ? { pay_class: body.pay_class } : {}) } });
    return { leave: (await db.query(`${SQL} WHERE l.id = $1`, [id])).rows[0] };
  });
}
