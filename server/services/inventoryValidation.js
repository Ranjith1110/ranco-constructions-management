import { HttpError } from '../utils/httpError.js';

// Quantity and cost parsers for inventory: exact decimals (quantity 3 dp, cost 4 dp), never floating-point arithmetic.
const decimals = (value, max) => { const s = String(value); const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1 > max ? max + 1 : s.length - i - 1; };
function num(value, label) {
    const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (typeof n !== 'number' || !Number.isFinite(n)) throw new HttpError(400, `${label} must be a number`);
    return n;
}
export function qty(value, label = 'Quantity') {
    const n = num(value, label);
    if (n <= 0) throw new HttpError(400, `${label} must be greater than zero`);
    if (n > 99999999999) throw new HttpError(400, `${label} is too large`);
    if (decimals(n, 3) > 3) throw new HttpError(400, `${label} can have at most three decimal places`);
    return n;
}
export function qtyOrZero(value, label) {
    const n = num(value, label);
    if (n < 0) throw new HttpError(400, `${label} cannot be negative`);
    if (decimals(n, 3) > 3) throw new HttpError(400, `${label} can have at most three decimal places`);
    return n;
}
export function cost(value, label = 'Unit cost') {
    const n = num(value, label);
    if (n < 0) throw new HttpError(400, `${label} cannot be negative`);
    if (n > 9999999999) throw new HttpError(400, `${label} is too large`);
    if (decimals(n, 4) > 4) throw new HttpError(400, `${label} can have at most four decimal places`);
    return n;
}
export function page(query) {
    const p = Math.max(1, Math.floor(Number(query.page) || 1));
    const l = Math.min(100, Math.max(1, Math.floor(Number(query.limit) || 25)));
    return { page: p, limit: l, offset: (p - 1) * l };
}
export function lines(value, label = 'Lines', max = 100) {
    if (!Array.isArray(value) || value.length === 0) throw new HttpError(400, `Add at least one ${label.toLowerCase().replace(/s$/, '')}`);
    if (value.length > max) throw new HttpError(400, `At most ${max} lines are allowed`);
    return value;
}
/** The same material twice in one request would be validated against the same stock separately; refuse it. */
export function uniqueMaterials(items) {
    const seen = new Set();
    for (const it of items) { if (seen.has(it.material_id)) throw new HttpError(400, 'Each material can appear only once per document; combine the quantities'); seen.add(it.material_id); }
}
