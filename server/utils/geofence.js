// Reusable server-side geofence maths and policy. The server always computes the distance itself; a distance sent by a
// browser is never read. Pure functions, no database, so they are tested with fixed coordinates.

export const EARTH_RADIUS_M = 6371008.8;
export const RADIUS_MIN_M = 10;
export const RADIUS_MAX_M = 5000;
export const RADIUS_DEFAULT_M = 150; // a suggested starting value only; the administrator chooses the real radius
// Proposed policy (not an approved company rule): a reading whose reported accuracy is worse than this is not reliable
// evidence of presence. Staff attendance must decide whether to refuse it or route it for review.
export const ACCURACY_LIMIT_M = 100;
export const PRECISION_DECIMALS = 6; // about 0.1 m

const finite = (n) => typeof n === 'number' && Number.isFinite(n);
export const isLatitude = (n) => finite(n) && n >= -90 && n <= 90;
export const isLongitude = (n) => finite(n) && n >= -180 && n <= 180;
export const isRadius = (n) => Number.isInteger(n) && n >= RADIUS_MIN_M && n <= RADIUS_MAX_M;

const rad = (deg) => (deg * Math.PI) / 180;

/** Great-circle distance in metres (Haversine). */
export function distanceMetres(lat1, lon1, lat2, lon2) {
    const dLat = rad(lat2 - lat1);
    const dLon = rad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Decides whether a reported position is inside a configured fence.
 * fence:    { latitude, longitude, radius_m, enabled }
 * reported: { latitude, longitude, accuracy_m }
 * Result:   { status, within_radius, distance_m, radius_m, accuracy_m, reliable, reason }
 * status is one of: not_required (restriction off), not_configured, invalid_location, poor_accuracy, inside, outside.
 * The boundary is inclusive (distance === radius is inside). Distances are rounded to 0.1 m for reporting only.
 */
export function evaluateFence(fence, reported, { accuracyLimit = ACCURACY_LIMIT_M } = {}) {
    const result = (status, extra = {}) => ({ status, within_radius: status === 'inside' || status === 'not_required', distance_m: null, radius_m: fence?.radius_m ?? null, accuracy_m: null, reliable: false, reason: '', ...extra });
    if (!fence || !fence.enabled) return result('not_required', { reason: 'Location restriction is off' });
    const lat = Number(fence.latitude); const lon = Number(fence.longitude); const radius = Number(fence.radius_m);
    if (fence.latitude === null || fence.latitude === undefined || !isLatitude(lat) || !isLongitude(lon) || !isRadius(radius)) return result('not_configured', { reason: 'The location is not configured' });
    const rlat = reported?.latitude; const rlon = reported?.longitude;
    if (typeof rlat !== 'number' || typeof rlon !== 'number' || !isLatitude(rlat) || !isLongitude(rlon)) return result('invalid_location', { reason: 'The reported coordinates are not valid' });
    const accuracy = reported.accuracy_m;
    if (!finite(accuracy) || accuracy < 0) return result('poor_accuracy', { reason: 'The device did not report a location accuracy' });
    if (accuracy > accuracyLimit) return result('poor_accuracy', { accuracy_m: accuracy, reason: `The location accuracy (${Math.round(accuracy)} m) is worse than ${accuracyLimit} m` });
    const distance = distanceMetres(lat, lon, rlat, rlon);
    const inside = distance <= radius;
    return result(inside ? 'inside' : 'outside', { within_radius: inside, distance_m: Math.round(distance * 10) / 10, accuracy_m: accuracy, reliable: true, reason: inside ? 'Within the configured radius' : 'Outside the configured radius' });
}
