import { formatINRCompact } from '../leads/leadFormat';
import { activeLocale } from '../../../i18n/format';

export { formatINRCompact };

const whole = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const cents = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ₹50,00,000 for whole rupees, ₹50,00,000.50 when there are paise (never a lone ".5"). */
export const formatINR = (amount) => {
    const value = Number(amount) || 0;
    return Number.isInteger(value) ? whole.format(value) : cents.format(value);
};

/** "2026-11-11" -> "11/11/2026" (no timezone maths: the value is a calendar date). */
export const formatDate = (value) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return '—';
    const [year, month, day] = value.slice(0, 10).split('-');
    return `${day}/${month}/${year}`;
};

/** 37.5 -> "37.5", 40 -> "40" (never "40.00"). */
export const formatPercent = (value) => `${Number(Number(value || 0).toFixed(2))}%`;

export const formatBytes = (bytes) => {
    if (!bytes) return '0 KB';
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

export const formatDateTime = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString(activeLocale('en-GB'), { dateStyle: 'short', timeStyle: 'short' });
};
