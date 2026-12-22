// Small input validators shared by controllers. They only check; they never rewrite request data.

const MAX_INT4 = 2147483647;
// NUMERIC(14, 2) holds up to 999,999,999,999.99.
const MAX_MONEY = 999999999999.99;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** router.param callback: rejects non-integer ids before they reach PostgreSQL. */
export const validateIdParam = (req, res, next, value, name) => {
    if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > MAX_INT4) {
        return res.status(400).json({ message: `Invalid ${name}` });
    }
    return next();
};

export const isAbsent = (value) => value === undefined || value === null || value === '';

export const isText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
export const isOptionalText = (value, max) => isAbsent(value) || (typeof value === 'string' && value.length <= max);
export const isEmail = (value, max = 150) => typeof value === 'string' && value.length <= max && EMAIL_PATTERN.test(value.trim());

/** True for a real calendar date written as YYYY-MM-DD. */
export const isDateString = (value) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
export const isOptionalDate = (value) => isAbsent(value) || isDateString(value);

/** Parses a finite number (or numeric string) that fits NUMERIC(14,2). Returns null when invalid. */
export const toMoney = (value, { min = 0 } = {}) => {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    if (typeof value === 'string' && value.trim() === '') return null;
    const number = Number(value);
    if (!Number.isFinite(number) || number < min || Math.abs(number) > MAX_MONEY) return null;
    return number;
};

/** Sends the 400 response and returns true when `condition` is a validation failure. */
export const rejectIf = (res, condition, message) => {
    if (!condition) return false;
    res.status(400).json({ message });
    return true;
};
