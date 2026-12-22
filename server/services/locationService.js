import pool from '../config/db.js';
import { HttpError } from '../utils/httpError.js';
import { ACCURACY_LIMIT_M, PRECISION_DECIMALS, RADIUS_DEFAULT_M, RADIUS_MAX_M, RADIUS_MIN_M, distanceMetres, evaluateFence, isLatitude, isLongitude, isRadius } from '../utils/geofence.js';
import { withTransaction } from '../utils/transaction.js';
import { canApprove } from './projectAccess.js';
import * as v from './projectValidation.js';
import * as authModel from '../models/authModel.js';

// Office and project-site geofences for staff check-in. Configuration only: staff check-in/check-out itself is a separate
// module that does not exist yet, so nothing here refuses a real check-in today. evaluateCheckIn() is the reusable server-side
// decision that module will call. Coordinates are sensitive: they are never written to logs or audit details.

const LIMITS = Object.freeze({ radius_min_m: RADIUS_MIN_M, radius_max_m: RADIUS_MAX_M, radius_default_m: RADIUS_DEFAULT_M, accuracy_limit_m: ACCURACY_LIMIT_M });
const adminOnly = (user) => { if (!canApprove(user)) throw new HttpError(403, 'Only an admin can manage check-in locations'); };

const round = (n) => Number(n.toFixed(PRECISION_DECIMALS));
function coordinate(value, label, valid, range) {
  if (value === undefined || value === null || value === '') throw new HttpError(400, `${label} is required`);
  const number = typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isFinite(number)) throw new HttpError(400, `${label} must be a number`);
  if (!valid(number)) throw new HttpError(400, `${label} must be between ${range}`);
  return round(number);
}
const latitude = (value) => coordinate(value, 'Latitude', isLatitude, '-90 and 90');
const longitude = (value) => coordinate(value, 'Longitude', isLongitude, '-180 and 180');
function radius(value) {
  const number = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  if (!isRadius(number)) throw new HttpError(400, `Allowed radius must be a whole number of metres between ${RADIUS_MIN_M} and ${RADIUS_MAX_M}`);
  return number;
}

/** Stale-form guard: the form sends back the updated_at it loaded; a different value means someone else saved since. */
const staleCheck = (sent, current) => {
  if (sent === undefined) return;
  const a = sent === null ? null : new Date(sent).getTime();
  const b = current ? new Date(current).getTime() : null;
  if (a !== b) throw v.stale();
};

// ---- office ----------------------------------------------------------------------------------------------------

const presentOffice = (row) => ({
  name: row.office_name, latitude: row.office_latitude, longitude: row.office_longitude, radius_m: row.office_radius_m,
  restriction_enabled: row.office_restriction_enabled, configured: row.office_latitude !== null && row.office_radius_m !== null,
  updated_at: row.office_updated_at, updated_by: row.office_updated_by_name ?? null, version: row.version,
});
const OFFICE_SQL = `SELECT c.office_name, c.office_latitude::float8 AS office_latitude, c.office_longitude::float8 AS office_longitude, c.office_radius_m, c.office_restriction_enabled,
    c.office_updated_at, u.name AS office_updated_by_name, c.version FROM company_settings c LEFT JOIN users u ON u.id = c.office_updated_by WHERE c.id = 1`;

export async function getOffice(user, db = pool) {
  adminOnly(user);
  return { office: presentOffice((await db.query(OFFICE_SQL)).rows[0]), limits: LIMITS };
}

export async function saveOffice(actor, body, ip) {
  adminOnly(actor);
  v.requireBody(body);
  const next = { name: v.text(body.name, 'Office name', { max: 150 }), latitude: latitude(body.latitude), longitude: longitude(body.longitude), radius_m: radius(body.radius_m) };
  await withTransaction(async (db) => {
    const prev = (await db.query('SELECT office_name, office_latitude::float8 AS lat, office_longitude::float8 AS lon, office_radius_m, office_restriction_enabled, office_updated_at FROM company_settings WHERE id = 1 FOR UPDATE')).rows[0];
    staleCheck(body.updated_at, prev.office_updated_at);
    const created = prev.lat === null;
    const changed = [];
    if ((prev.office_name ?? null) !== next.name) changed.push('name');
    if (prev.lat !== next.latitude || prev.lon !== next.longitude) changed.push('coordinates');
    if (prev.office_radius_m !== next.radius_m) changed.push('radius');
    if (!changed.length) return;
    // The restriction state is deliberately left as it is: saving a location never switches enforcement on or off.
    await db.query('UPDATE company_settings SET office_name = $2, office_latitude = $3, office_longitude = $4, office_radius_m = $5, office_updated_by = $1, office_updated_at = clock_timestamp(), version = version + 1 WHERE id = 1',
      [actor.id, next.name, next.latitude, next.longitude, next.radius_m]);
    await authModel.recordAudit(db, { event: created ? 'office_location_created' : 'office_location_updated', actorId: actor.id, ip,
      detail: { fields: changed, ...(changed.includes('radius') ? { previous_radius_m: prev.office_radius_m, radius_m: next.radius_m } : {}), restriction_enabled: prev.office_restriction_enabled } });
    if (changed.includes('radius') && !created) await authModel.recordAudit(db, { event: 'office_radius_changed', actorId: actor.id, ip, detail: { previous_radius_m: prev.office_radius_m, radius_m: next.radius_m } });
  });
  return getOffice(actor);
}

export async function setOfficeStatus(actor, body, ip) {
  adminOnly(actor);
  v.requireBody(body);
  if (typeof body.enabled !== 'boolean') throw new HttpError(400, 'enabled must be true or false');
  await withTransaction(async (db) => {
    const prev = (await db.query('SELECT office_latitude, office_radius_m, office_restriction_enabled, office_updated_at FROM company_settings WHERE id = 1 FOR UPDATE')).rows[0];
    staleCheck(body.updated_at, prev.office_updated_at);
    if (body.enabled && (prev.office_latitude === null || prev.office_radius_m === null)) throw new HttpError(400, 'Save the office coordinates and radius before turning location restriction on');
    if (prev.office_restriction_enabled === body.enabled) return;
    await db.query('UPDATE company_settings SET office_restriction_enabled = $2, office_updated_by = $1, office_updated_at = clock_timestamp(), version = version + 1 WHERE id = 1', [actor.id, body.enabled]);
    await authModel.recordAudit(db, { event: body.enabled ? 'office_restriction_enabled' : 'office_restriction_disabled', actorId: actor.id, ip, detail: {} });
  });
  return getOffice(actor);
}

// ---- project sites ---------------------------------------------------------------------------------------------

function siteStatus(row) {
  if (row.deleted_at) return 'archived';
  if (row.site_latitude === null) return 'not_set';
  return row.restriction_enabled ? 'configured' : 'disabled';
}
const presentSite = (row) => ({
  project_id: row.id, project_name: row.name, address: row.location, project_status: row.status, site_engineer: row.engineer_name, archived: Boolean(row.deleted_at),
  site_status: siteStatus(row), latitude: row.site_latitude, longitude: row.site_longitude, radius_m: row.radius_m, restriction_enabled: row.restriction_enabled ?? null,
  notes: row.notes ?? null, updated_at: row.site_updated_at ?? null,
  // The project's own map pin (Projects module). Offered as a starting point only; it is never copied or overwritten silently.
  project_pin: row.latitude !== null && row.longitude !== null ? { latitude: row.latitude, longitude: row.longitude } : null,
});
const SITE_SELECT = `SELECT p.id, p.name, p.location, p.status, p.deleted_at, p.latitude::float8 AS latitude, p.longitude::float8 AS longitude, e.name AS engineer_name,
    s.latitude::float8 AS site_latitude, s.longitude::float8 AS site_longitude, s.radius_m, s.restriction_enabled, s.notes, s.updated_at AS site_updated_at
    FROM projects p LEFT JOIN project_site_locations s ON s.project_id = p.id LEFT JOIN users e ON e.id = p.site_engineer_id`;

export async function listSites(user, { search, status, page = 1, limit = 25 } = {}) {
  adminOnly(user);
  const take = Math.min(Math.max(Number.parseInt(limit, 10) || 25, 1), 100);
  const current = Math.max(Number.parseInt(page, 10) || 1, 1);
  const filters = ['(p.deleted_at IS NULL OR s.project_id IS NOT NULL)'];
  const params = [];
  if (search) { params.push(`%${String(search).slice(0, 80)}%`); filters.push(`(p.name ILIKE $${params.length} OR p.location ILIKE $${params.length})`); }
  const statusSql = { not_set: 's.project_id IS NULL AND p.deleted_at IS NULL', configured: 's.project_id IS NOT NULL AND s.restriction_enabled AND p.deleted_at IS NULL', disabled: 's.project_id IS NOT NULL AND NOT s.restriction_enabled AND p.deleted_at IS NULL', archived: 'p.deleted_at IS NOT NULL' }[status];
  if (status && !statusSql) throw new HttpError(400, 'Status must be not_set, configured, disabled or archived');
  if (statusSql) filters.push(statusSql);
  const where = `WHERE ${filters.join(' AND ')}`;
  const [rows, total, counts] = await Promise.all([
    pool.query(`${SITE_SELECT} ${where} ORDER BY lower(p.name), p.id LIMIT ${take} OFFSET ${(current - 1) * take}`, params),
    pool.query(`SELECT COUNT(*)::int AS n FROM projects p LEFT JOIN project_site_locations s ON s.project_id = p.id ${where}`, params),
    pool.query(`SELECT COUNT(*) FILTER (WHERE p.deleted_at IS NULL)::int AS projects, COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND s.project_id IS NULL)::int AS not_set,
        COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND s.restriction_enabled)::int AS configured, COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND s.project_id IS NOT NULL AND NOT s.restriction_enabled)::int AS disabled
        FROM projects p LEFT JOIN project_site_locations s ON s.project_id = p.id`),
  ]);
  return { sites: rows.rows.map(presentSite), total: total.rows[0].n, page: current, limit: take, counts: counts.rows[0], limits: LIMITS };
}

async function loadSite(db, projectId) {
  const row = (await db.query(`${SITE_SELECT} WHERE p.id = $1`, [projectId])).rows[0];
  if (!row) throw new HttpError(404, 'Project not found');
  return row;
}

export async function getSite(user, projectId) {
  adminOnly(user);
  return { site: presentSite(await loadSite(pool, projectId)), limits: LIMITS };
}

export async function saveSite(actor, projectId, body, ip) {
  adminOnly(actor);
  v.requireBody(body);
  const next = { latitude: latitude(body.latitude), longitude: longitude(body.longitude), radius_m: radius(body.radius_m), notes: v.text(body.notes, 'Notes', { max: 500 }) };
  if (body.restriction_enabled !== undefined && typeof body.restriction_enabled !== 'boolean') throw new HttpError(400, 'restriction_enabled must be true or false');
  await withTransaction(async (db) => {
    const project = (await db.query('SELECT id, deleted_at FROM projects WHERE id = $1 FOR UPDATE', [projectId])).rows[0];
    if (!project) throw new HttpError(404, 'Project not found');
    if (project.deleted_at) throw new HttpError(409, 'This project is archived; its location cannot be changed');
    const prev = (await db.query('SELECT latitude::float8 AS lat, longitude::float8 AS lon, radius_m, restriction_enabled, notes, updated_at FROM project_site_locations WHERE project_id = $1 FOR UPDATE', [projectId])).rows[0];
    if (prev) staleCheck(body.updated_at, prev.updated_at);
    const enabled = body.restriction_enabled ?? prev?.restriction_enabled ?? true;
    const changed = [];
    if (!prev || prev.lat !== next.latitude || prev.lon !== next.longitude) changed.push('coordinates');
    if (!prev || prev.radius_m !== next.radius_m) changed.push('radius');
    if (prev && (prev.notes ?? null) !== next.notes) changed.push('notes');
    if (prev && prev.restriction_enabled !== enabled) changed.push('restriction');
    if (!changed.length) return;
    await db.query(`INSERT INTO project_site_locations (project_id, latitude, longitude, radius_m, restriction_enabled, notes, created_by, updated_by)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
        ON CONFLICT (project_id) DO UPDATE SET latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude, radius_m = EXCLUDED.radius_m, restriction_enabled = EXCLUDED.restriction_enabled,
            notes = EXCLUDED.notes, updated_by = EXCLUDED.updated_by, updated_at = clock_timestamp()`,
      [projectId, next.latitude, next.longitude, next.radius_m, enabled, next.notes, actor.id]);
    await authModel.recordAudit(db, { event: prev ? 'project_site_location_updated' : 'project_site_location_configured', actorId: actor.id, targetId: null, ip,
      detail: { project_id: projectId, fields: changed, ...(changed.includes('radius') ? { radius_m: next.radius_m } : {}), restriction_enabled: enabled } });
  });
  return getSite(actor, projectId);
}

export async function setSiteStatus(actor, projectId, body, ip) {
  adminOnly(actor);
  v.requireBody(body);
  if (typeof body.enabled !== 'boolean') throw new HttpError(400, 'enabled must be true or false');
  await withTransaction(async (db) => {
    const project = (await db.query('SELECT id, deleted_at FROM projects WHERE id = $1 FOR UPDATE', [projectId])).rows[0];
    if (!project) throw new HttpError(404, 'Project not found');
    if (project.deleted_at) throw new HttpError(409, 'This project is archived; its location cannot be changed');
    const prev = (await db.query('SELECT restriction_enabled FROM project_site_locations WHERE project_id = $1 FOR UPDATE', [projectId])).rows[0];
    if (!prev) throw new HttpError(400, 'Save the site coordinates and radius before changing the restriction');
    if (prev.restriction_enabled === body.enabled) return;
    await db.query('UPDATE project_site_locations SET restriction_enabled = $2, updated_by = $3, updated_at = clock_timestamp() WHERE project_id = $1', [projectId, body.enabled, actor.id]);
    await authModel.recordAudit(db, { event: body.enabled ? 'project_site_restriction_enabled' : 'project_site_restriction_disabled', actorId: actor.id, ip, detail: { project_id: projectId } });
  });
  return getSite(actor, projectId);
}

/** Removes a site's geofence. Safe today because no attendance record references it; once staff attendance stores site references this should become "disable". */
export async function clearSite(actor, projectId, ip) {
  adminOnly(actor);
  await withTransaction(async (db) => {
    const project = (await db.query('SELECT id, deleted_at FROM projects WHERE id = $1 FOR UPDATE', [projectId])).rows[0];
    if (!project) throw new HttpError(404, 'Project not found');
    if (project.deleted_at) throw new HttpError(409, 'This project is archived; its location cannot be changed');
    const removed = await db.query('DELETE FROM project_site_locations WHERE project_id = $1', [projectId]);
    if (!removed.rowCount) return;
    await authModel.recordAudit(db, { event: 'project_site_location_cleared', actorId: actor.id, ip, detail: { project_id: projectId } });
  });
  return getSite(actor, projectId);
}

// ---- check-in decision (for the future staff attendance module) --------------------------------------------------

/**
 * Decides whether a staff member's reported position is acceptable for check-in. NOT exposed as an endpoint: staff attendance
 * calls it from its own authorised service. The server computes every distance; the caller supplies only the coordinates and
 * the reported accuracy. Authorised fences are the company office plus the sites of projects the user is assigned to as site
 * engineer; no other project's location is ever considered. Approved one-day site-visit exceptions are not supported yet (no
 * leave/exception module exists), so nothing here bypasses a configured restriction.
 * `projectId` (optional) asks specifically about one site; a project the user is not assigned to is refused.
 */
export async function evaluateCheckIn(user, reported, { projectId = null } = {}) {
  const fences = [];
  if (projectId !== null) {
    const row = (await pool.query(`SELECT p.id, p.site_engineer_id, p.deleted_at, s.latitude::float8 AS lat, s.longitude::float8 AS lon, s.radius_m, s.restriction_enabled
        FROM projects p LEFT JOIN project_site_locations s ON s.project_id = p.id WHERE p.id = $1`, [projectId])).rows[0];
    if (!row || row.deleted_at || row.site_engineer_id !== user.id) return { allowed: false, status: 'unauthorized_site', within_radius: false, matched: null, reason: 'This project site is not assigned to you' };
    fences.push({ kind: 'project', project_id: row.id, fence: { latitude: row.lat, longitude: row.lon, radius_m: row.radius_m, enabled: row.restriction_enabled === true } });
  } else {
    const office = (await pool.query('SELECT office_latitude::float8 AS lat, office_longitude::float8 AS lon, office_radius_m, office_restriction_enabled FROM company_settings WHERE id = 1')).rows[0];
    fences.push({ kind: 'office', fence: { latitude: office.lat, longitude: office.lon, radius_m: office.office_radius_m, enabled: office.office_restriction_enabled } });
    const sites = (await pool.query(`SELECT p.id, s.latitude::float8 AS lat, s.longitude::float8 AS lon, s.radius_m, s.restriction_enabled FROM projects p JOIN project_site_locations s ON s.project_id = p.id
        WHERE p.site_engineer_id = $1 AND p.deleted_at IS NULL AND p.status NOT IN ('Completed', 'Cancelled')`, [user.id])).rows;
    for (const s of sites) fences.push({ kind: 'project', project_id: s.id, fence: { latitude: s.lat, longitude: s.lon, radius_m: s.radius_m, enabled: s.restriction_enabled } });
  }
  const active = fences.filter((f) => f.fence.enabled);
  if (!active.length) return { allowed: true, status: 'not_required', within_radius: true, matched: null, reason: 'Location restriction is off' };
  const results = active.map((f) => ({ ...evaluateFence(f.fence, reported), kind: f.kind, project_id: f.project_id ?? null }));
  const inside = results.filter((r) => r.status === 'inside').sort((a, b) => a.distance_m - b.distance_m)[0];
  if (inside) return { allowed: true, ...pick(inside) };
  const order = ['invalid_location', 'poor_accuracy', 'not_configured', 'outside'];
  const worst = [...results].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status))[0];
  return { allowed: false, ...pick(worst) };
}
const pick = (r) => ({ status: r.status, within_radius: r.within_radius, distance_m: r.distance_m, radius_m: r.radius_m, accuracy_m: r.accuracy_m, reason: r.reason, matched: { kind: r.kind, project_id: r.project_id } });

/**
 * What a check-in needs right now for this user: whether any enabled fence applies (the office, plus the live projects the user
 * is the site engineer of). Used by My Attendance to decide whether to ask for the device location; the verdict itself is always
 * recomputed by evaluateCheckIn on the server.
 */
export async function checkInRequirement(user) {
  const office = (await pool.query('SELECT office_latitude IS NOT NULL AND office_radius_m IS NOT NULL AS configured, office_restriction_enabled AS enabled FROM company_settings WHERE id = 1')).rows[0];
  const sites = (await pool.query(`SELECT p.id, p.name FROM projects p JOIN project_site_locations s ON s.project_id = p.id
      WHERE p.site_engineer_id = $1 AND p.deleted_at IS NULL AND p.status NOT IN ('Completed', 'Cancelled') AND s.restriction_enabled ORDER BY p.name`, [user.id])).rows;
  return { location_required: Boolean(office.enabled) || sites.length > 0, office: Boolean(office.enabled), office_configured: Boolean(office.configured), sites };
}

/**
 * Describes a reported position against the saved office and the live sites the user is assigned to, for display only. Unlike
 * evaluateCheckIn it ignores whether a restriction is switched on and it never refuses anything: check-out has no geofence rule.
 * The label is the NAME of the matching saved place (no external reverse-geocoding service is used), so it cannot be wrong
 * about a street; when the position is outside every saved place there is no label and the coordinates are all that is known.
 */
export async function describeLocation(userId, reported, db = pool) {
  if (!reported) return null;
  const office = (await db.query('SELECT office_name, office_latitude::float8 AS lat, office_longitude::float8 AS lon, office_radius_m FROM company_settings WHERE id = 1')).rows[0];
  const sites = (await db.query(`SELECT p.id, p.name, s.latitude::float8 AS lat, s.longitude::float8 AS lon, s.radius_m FROM projects p JOIN project_site_locations s ON s.project_id = p.id
      WHERE p.site_engineer_id = $1 AND p.deleted_at IS NULL AND p.status NOT IN ('Completed', 'Cancelled')`, [userId])).rows;
  const places = [];
  if (office && office.lat !== null && office.lon !== null && office.office_radius_m) places.push({ kind: 'office', label: office.office_name || 'Company office', project_id: null, lat: office.lat, lon: office.lon, radius: office.office_radius_m });
  for (const s of sites) places.push({ kind: 'project', label: `${s.name} site`, project_id: s.id, lat: s.lat, lon: s.lon, radius: s.radius_m });
  if (!places.length) return { geofence: 'not_configured', label: null, kind: null, project_id: null, distance_m: null };
  const scored = places.map((p) => ({ ...p, distance: distanceMetres(p.lat, p.lon, reported.latitude, reported.longitude) })).sort((a, b) => a.distance - b.distance);
  const inside = scored.find((p) => p.distance <= p.radius);
  const near = inside ?? scored[0];
  return { geofence: inside ? 'inside' : 'outside', label: inside ? inside.label : null, kind: inside?.kind ?? null, project_id: inside?.project_id ?? null, distance_m: Math.round(near.distance * 10) / 10 };
}

// ---- validation snapshot -----------------------------------------------------------------------------------------

const RESULT_OF = { inside: 'within', outside: 'outside', poor_accuracy: 'accuracy_insufficient', not_configured: 'configuration_missing', invalid_location: 'location_unavailable' };

/** Saved places this person can be compared against: the office and the live sites they are the site engineer of. */
async function savedPlaces(userId, db) {
  const office = (await db.query('SELECT office_name, office_latitude::float8 AS lat, office_longitude::float8 AS lon, office_radius_m, office_restriction_enabled FROM company_settings WHERE id = 1')).rows[0];
  const sites = (await db.query(`SELECT p.id, p.name, s.latitude::float8 AS lat, s.longitude::float8 AS lon, s.radius_m, s.restriction_enabled FROM projects p JOIN project_site_locations s ON s.project_id = p.id
      WHERE p.site_engineer_id = $1 AND p.deleted_at IS NULL AND p.status NOT IN ('Completed', 'Cancelled')`, [userId])).rows;
  const places = [];
  if (office && office.lat !== null && office.lon !== null && office.office_radius_m) places.push({ kind: 'office', id: null, name: office.office_name || 'Company office', latitude: office.lat, longitude: office.lon, radius_m: office.office_radius_m, enforced: Boolean(office.office_restriction_enabled) });
  for (const x of sites) places.push({ kind: 'project', id: x.id, name: `${x.name} site`, latitude: x.lat, longitude: x.lon, radius_m: x.radius_m, enforced: Boolean(x.restriction_enabled) });
  return { places };
}

/**
 * The record of what was checked for one press, stored with the session so that later changes to the office, a site or an
 * assignment never alter an old result. It only describes: acceptance is still decided by evaluateCheckIn.
 * `required` = a restriction applied to this press (check-out has none).
 */
export async function fenceSnapshot(userId, reported, { required = false, exception = false, db = pool } = {}) {
  const { places } = await savedPlaces(userId, db);
  const comparable = required ? places.filter((p) => p.enforced) : places;
  const base = { required, expected: null, radius_m: null, distance_m: null, accuracy_m: reported?.accuracy_m ?? null, saved_locations: places.length, validated_at: new Date().toISOString() };
  let expected = null; let distance = null;
  if (comparable.length) {
    const scored = comparable.map((p) => ({ p, d: reported ? distanceMetres(p.latitude, p.longitude, reported.latitude, reported.longitude) : null }));
    if (reported) scored.sort((a, b) => (a.d <= a.p.radius_m ? 0 : 1) - (b.d <= b.p.radius_m ? 0 : 1) || a.d - b.d);
    expected = scored[0].p; distance = scored[0].d === null ? null : Math.round(scored[0].d * 10) / 10;
  }
  if (expected) {
    Object.assign(base, { expected: { kind: expected.kind, id: expected.id, name: expected.name, latitude: expected.latitude, longitude: expected.longitude }, radius_m: expected.radius_m, distance_m: distance });
  }
  let result;
  if (exception) result = 'exception_approved';
  else if (!required) result = 'not_required';
  else if (!expected) result = 'configuration_missing';
  if (!result) result = reported ? RESULT_OF[evaluateFence({ ...expected, enabled: true }, reported).status] : 'location_unavailable';
  return { ...base, result };
}
