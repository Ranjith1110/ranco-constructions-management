// Field-level differences for the audit trail. Pure functions, no database access.

const SENSITIVE = /pass(word)?|hash|secret|token|cookie|session|api[_-]?key|credential|smtp|authorization|private[_-]?key|storage_key/i;
const MAX_VALUE = 500;
export const REDACTED = '[redacted]';

export const isSensitiveField = (name) => SENSITIVE.test(String(name));

/** Human label for a field: "planned_end" -> "Planned end". */
export function humanize(name) {
    const text = String(name).replace(/_id$/, '').replace(/[_-]+/g, ' ').trim();
    return text ? text[0].toUpperCase() + text.slice(1) : String(name);
}

/** Turns any value into a short, safe string (or null). Never throws. */
export function display(value) {
    if (value === null || value === undefined || value === '') return null;
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    let text;
    if (typeof value === 'object') {
        try { text = JSON.stringify(value); } catch { text = '[unreadable]'; }
    } else text = String(value);
    return text.length > MAX_VALUE ? `${text.slice(0, MAX_VALUE)}…` : text;
}

const same = (a, b) => display(a) === display(b);

/**
 * Compares `before` and `after` (plain objects) and returns the fields that really changed.
 * `labels` maps field names to labels and doubles as an allowlist when `onlyLabelled` is true.
 * Sensitive field names are kept as a change but their values are replaced by a redaction marker.
 */
export function diffFields(before, after, { labels = {}, onlyLabelled = false, ignore = [] } = {}) {
    const b = before && typeof before === 'object' ? before : {};
    const a = after && typeof after === 'object' ? after : {};
    const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => !ignore.includes(k) && (!onlyLabelled || Object.hasOwn(labels, k)));
    const changes = [];
    for (const key of keys) {
        const hasBefore = Object.hasOwn(b, key);
        const hasAfter = Object.hasOwn(a, key);
        // A field that is only present on one side counts as changed only for create / delete style comparisons.
        if (hasBefore && hasAfter && same(b[key], a[key])) continue;
        if (!hasBefore && !hasAfter) continue;
        const sensitive = isSensitiveField(key);
        const previous = sensitive ? (display(b[key]) === null ? null : REDACTED) : display(b[key]);
        const updated = sensitive ? (display(a[key]) === null ? null : REDACTED) : display(a[key]);
        if (previous === null && updated === null) continue;
        changes.push({ field: key, label: labels[key] ?? humanize(key), previous, updated });
    }
    return changes;
}

/** Strips sensitive keys (deeply) from metadata before it is stored. */
export function cleanMetadata(value, depth = 0) {
    if (value === null || value === undefined) return value;
    if (Array.isArray(value)) return depth > 3 ? [] : value.slice(0, 50).map((v) => cleanMetadata(v, depth + 1));
    if (typeof value === 'object') {
        if (depth > 3) return {};
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            if (isSensitiveField(k)) continue;
            out[k] = cleanMetadata(v, depth + 1);
        }
        return out;
    }
    if (typeof value === 'string') return value.length > MAX_VALUE ? `${value.slice(0, MAX_VALUE)}…` : value;
    return value;
}
