import pool from '../config/db.js';
import * as authModel from '../models/authModel.js';
import { HttpError } from '../utils/httpError.js';
import { isLatitude, isLongitude } from '../utils/geofence.js';
import { withTransaction } from '../utils/transaction.js';
import { canApprove } from './projectAccess.js';
import { clock, requireStaff } from './staffAttendanceService.js';
import * as v from './projectValidation.js';

// Site-visit exceptions. A request does nothing by itself: only an administrator's approval makes it valid, and only for its own
// date. An exception never creates attendance - the person still has to check in - and it is checked again at check-in.
const bad = (status, message, code) => new HttpError(status, message, code);
const SQL = `SELECT q.id, q.user_id, u.name AS user_name, u.employee_id, q.visit_date::text AS visit_date, q.purpose, q.project_id, p.name AS project_name, q.location_text,
    q.latitude::float8 AS latitude, q.longitude::float8 AS longitude, q.reason, q.notes, q.status, q.reviewed_at, r.name AS reviewed_by_name, q.review_notes, q.cancelled_at, q.created_at,
    EXISTS (SELECT 1 FROM staff_attendance_sessions s WHERE s.exception_id = q.id) AS used
  FROM site_visit_requests q JOIN users u ON u.id = q.user_id LEFT JOIN users r ON r.id = q.reviewed_by LEFT JOIN projects p ON p.id = q.project_id`;
const STATUSES = ['pending', 'approved', 'rejected', 'cancelled'];
const MAX_AHEAD_DAYS = 90;

function coords(body) {
  const { latitude, longitude } = body;
  const none = (x) => x === undefined || x === null || x === '';
  if (none(latitude) && none(longitude)) return [null, null];
  if (none(latitude) || none(longitude)) throw bad(400, 'Give both latitude and longitude, or neither');
  const lat = Number(latitude); const lon = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !isLatitude(lat) || !isLongitude(lon)) throw bad(400, 'The coordinates are not valid');
  return [Number(lat.toFixed(6)), Number(lon.toFixed(6))];
}

export async function create(user, body, ip) {
  requireStaff(user);
  v.requireBody(body);
  const key = v.requestKey(body.client_request_id);
  const visitDate = v.date(body.visit_date, 'Visit date');
  if (!visitDate) throw bad(400, 'Visit date is required');
  const purpose = v.text(body.purpose, 'Visit purpose', { max: 200, required: true });
  const locationText = v.text(body.location_text, 'Visit location or address', { max: 300, required: true });
  const reason = v.text(body.reason, 'Reason', { max: 500, required: true });
  const notes = v.text(body.notes, 'Notes', { max: 500 }) || null;
  const [lat, lon] = coords(body);
  const projectId = body.project_id === undefined || body.project_id === null || body.project_id === '' ? null : v.id(body.project_id, 'Project');
  return withTransaction(async (db) => {
    const profile = (await db.query("SELECT id, name FROM users WHERE id = $1 AND deleted_at IS NULL AND status = 'active' FOR UPDATE", [user.id])).rows[0];
    if (!profile) throw bad(403, 'Your account is not active');
    const { today } = await clock(db);
    if (key) { const dup = (await db.query(`${SQL} WHERE q.user_id = $1 AND q.client_request_id = $2`, [user.id, key])).rows[0]; if (dup) return { request: dup, replayed: true }; }
    if (visitDate < today) throw bad(400, 'The visit date cannot be in the past', 'DATE_IN_PAST');
    if ((Date.parse(visitDate) - Date.parse(today)) / 86400000 > MAX_AHEAD_DAYS) throw bad(400, `Request a visit at most ${MAX_AHEAD_DAYS} days ahead`);
    if (projectId) {
      const project = (await db.query('SELECT id, site_engineer_id FROM projects WHERE id = $1 AND deleted_at IS NULL', [projectId])).rows[0];
      if (!project) throw bad(404, 'Project not found');
      if (user.role === 'site_engineer' && project.site_engineer_id !== user.id) throw bad(403, 'You can only refer to projects assigned to you');
    }
    const active = (await db.query("SELECT id FROM site_visit_requests WHERE user_id = $1 AND visit_date = $2 AND status IN ('pending', 'approved')", [user.id, visitDate])).rows[0];
    if (active) throw bad(409, 'You already have a pending or approved site-visit request for that date', 'REQUEST_EXISTS');
    const row = (await db.query(`INSERT INTO site_visit_requests (user_id, visit_date, purpose, project_id, location_text, latitude, longitude, reason, notes, client_request_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`, [user.id, visitDate, purpose, projectId, locationText, lat, lon, reason, notes, key ?? null])).rows[0];
    await authModel.recordAudit(db, { event: 'site_visit_request_created', actorId: user.id, ip, detail: { id: row.id, requester_id: user.id, requester_name: profile.name, visit_date: visitDate } });
    return { request: (await db.query(`${SQL} WHERE q.id = $1`, [row.id])).rows[0], replayed: false };
  });
}

const paging = (q) => ({ limit: Math.min(100, Math.max(1, Number(q.limit) || 20)), page: Math.max(1, Number(q.page) || 1) });

export async function mine(user, query = {}) {
  requireStaff(user);
  const { limit, page } = paging(query);
  const params = [user.id]; let where = 'q.user_id = $1';
  if (query.status) { v.oneOf(query.status, 'Status', STATUSES); params.push(query.status); where += ` AND q.status = $${params.length}`; }
  const total = (await pool.query(`SELECT COUNT(*)::int AS n FROM site_visit_requests q WHERE ${where}`, params)).rows[0].n;
  const rows = (await pool.query(`${SQL} WHERE ${where} ORDER BY q.created_at DESC, q.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, params)).rows;
  return { total, page, limit, requests: rows };
}

export async function cancel(user, id, ip) {
  requireStaff(user);
  return withTransaction(async (db) => {
    const row = (await db.query('SELECT id, status, visit_date::text AS d FROM site_visit_requests WHERE id = $1 AND user_id = $2 FOR UPDATE', [id, user.id])).rows[0];
    if (!row) throw bad(404, 'Request not found');
    const { today } = await clock(db);
    if (row.status === 'cancelled') throw bad(409, 'This request is already cancelled', 'ALREADY_CANCELLED');
    if (row.status === 'rejected') throw bad(409, 'A rejected request cannot be cancelled');
    if (row.status === 'approved') {
      if (row.d < today) throw bad(409, 'This exception has expired');
      const used = (await db.query('SELECT 1 FROM staff_attendance_sessions WHERE exception_id = $1', [id])).rows[0];
      if (used) throw bad(409, 'You have already checked in using this exception', 'EXCEPTION_USED');
    }
    await db.query("UPDATE site_visit_requests SET status = 'cancelled', cancelled_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = $1", [id]);
    await authModel.recordAudit(db, { event: 'site_visit_request_cancelled', actorId: user.id, ip, detail: { id, requester_id: user.id, was: row.status, visit_date: row.d } });
    return { request: (await db.query(`${SQL} WHERE q.id = $1`, [id])).rows[0] };
  });
}

export async function list(admin, query = {}) {
  if (!canApprove(admin)) throw bad(403, 'Only an administrator can review site-visit requests');
  const { limit, page } = paging(query);
  const params = []; const where = [];
  if (query.status) { v.oneOf(query.status, 'Status', STATUSES); params.push(query.status); where.push(`q.status = $${params.length}`); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await pool.query(`SELECT COUNT(*)::int AS n FROM site_visit_requests q ${w}`, params)).rows[0].n;
  const counts = (await pool.query('SELECT status, COUNT(*)::int AS n FROM site_visit_requests GROUP BY status')).rows;
  const rows = (await pool.query(`${SQL} ${w} ORDER BY (q.status = 'pending') DESC, q.created_at DESC, q.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, params)).rows;
  return { total, page, limit, requests: rows, counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) };
}

export async function review(admin, id, body, ip) {
  if (!canApprove(admin)) throw bad(403, 'Only an administrator can review site-visit requests');
  v.requireBody(body);
  const decision = v.oneOf(body.decision, 'Decision', ['approve', 'reject']);
  const notes = v.text(body.notes, 'Notes', { max: 300 });
  return withTransaction(async (db) => {
    const row = (await db.query('SELECT id, user_id, status, visit_date::text AS d FROM site_visit_requests WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!row) throw bad(404, 'Request not found');
    if (row.user_id === admin.id) throw bad(403, 'You cannot review your own request');
    if (row.status !== 'pending') throw bad(409, `This request is already ${row.status}`, 'ALREADY_REVIEWED');
    const { today } = await clock(db);
    if (decision === 'reject' && !notes) throw bad(400, 'Give a reason for rejecting the request');
    if (decision === 'approve' && row.d < today) throw bad(409, 'The visit date has passed, so it can no longer be approved', 'EXPIRED');
    const who = (await db.query('SELECT name FROM users WHERE id = $1', [row.user_id])).rows[0];
    await db.query('UPDATE site_visit_requests SET status = $2, reviewed_by = $3, reviewed_at = clock_timestamp(), review_notes = $4, updated_at = clock_timestamp() WHERE id = $1', [id, decision === 'approve' ? 'approved' : 'rejected', admin.id, notes ?? null]);
    await authModel.recordAudit(db, { event: decision === 'approve' ? 'site_visit_request_approved' : 'site_visit_request_rejected', actorId: admin.id, ip, detail: { id, requester_id: row.user_id, requester_name: who.name, visit_date: row.d } });
    return { request: (await db.query(`${SQL} WHERE q.id = $1`, [id])).rows[0] };
  });
}
