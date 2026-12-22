import { env } from '../config/env.js';
import { isDateString } from '../middleware/validateMiddleware.js';
import { HttpError } from '../utils/httpError.js';

// Field parsers shared by the project services. They throw HttpError(400) with a message that names the field.

export const text = (value, label, { max, required = false } = {}) => {
    if (value === undefined || value === null || value === '') {
        if (required) throw new HttpError(400, `${label} is required`);
        return null;
    }
    if (typeof value !== 'string') throw new HttpError(400, `${label} must be text`);
    const trimmed = value.trim();
    if (!trimmed) {
        if (required) throw new HttpError(400, `${label} is required`);
        return null;
    }
    if (trimmed.length > max) throw new HttpError(400, `${label} must be at most ${max} characters`);
    return trimmed;
};

export const date = (value, label) => {
    if (value === undefined || value === null || value === '') return null;
    if (!isDateString(value)) throw new HttpError(400, `${label} must be a valid date (YYYY-MM-DD)`);
    return value;
};

export const oneOf = (value, label, options) => {
    if (!options.includes(value)) throw new HttpError(400, `${label} must be one of: ${options.join(', ')}`);
    return value;
};

export const id = (value, label) => {
    const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    if (!Number.isInteger(number) || number < 1 || number > 2147483647) throw new HttpError(400, `${label} is not valid`);
    return number;
};

/** A percentage 0-100 with at most two decimals. */
export const percent = (value, label) => {
    const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (typeof number !== 'number' || !Number.isFinite(number) || number < 0 || number > 100) throw new HttpError(400, `${label} must be a number from 0 to 100`);
    if (Math.round(number * 100) / 100 !== number) throw new HttpError(400, `${label} can have at most two decimal places`);
    return number;
};

export const money = (value, label) => {
    const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (typeof number !== 'number' || !Number.isFinite(number) || number < 0 || number > 999999999999.99) throw new HttpError(400, `${label} must be a non-negative amount`);
    if (Math.round(number * 100) / 100 !== number) throw new HttpError(400, `${label} can have at most two decimal places`);
    return number;
};

export const dateRange = (start, end, label = 'End date') => {
    if (start && end && end < start) throw new HttpError(400, `${label} cannot be before the start date`);
};

export const requestKey = (value) => {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(value)) throw new HttpError(400, 'Idempotency-Key must be 8-64 letters, digits, - or _');
    return value;
};

export const version = (body) => {
    if (body.version === undefined) return undefined;
    if (!Number.isInteger(body.version) || body.version < 1) throw new HttpError(400, 'version is not valid');
    return body.version;
};

export const stale = () => new HttpError(409, 'This record was changed by someone else. Reload and try again.', 'STALE_VERSION');

/** Today's calendar date (YYYY-MM-DD) in the configured business time zone. */
export const today = (offsetDays = 0) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: env.businessTimeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offsetDays * 86400000));

export const requireBody = (body) => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'A JSON body is required');
    return body;
};
