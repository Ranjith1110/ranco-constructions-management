import { BUSINESS_TIME_ZONE, BUSINESS_UTC_OFFSET, DEFAULT_FOLLOW_UP_TIME } from './leadConstants';
import { tr } from '../../../i18n';

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 });

/** ₹12,30,000 (Indian digit grouping). */
export const formatINR = (amount) => rupees.format(Number(amount) || 0);

/** ₹1.23 Cr, ₹12.3 L, ₹45,000: compact form for cards and column headers. */
export function formatINRCompact(amount) {
    const value = Number(amount) || 0;
    const trim = (number, digits) => String(Number(number.toFixed(digits)));
    if (value >= 1e7) return `₹${trim(value / 1e7, 2)} Cr`;
    if (value >= 1e5) return `₹${trim(value / 1e5, 1)} L`;
    return formatINR(value);
}

const parts = (date, options) => {
    const map = {};
    for (const part of new Intl.DateTimeFormat('en-GB', { timeZone: BUSINESS_TIME_ZONE, hourCycle: 'h23', ...options }).formatToParts(date)) map[part.type] = part.value;
    return map;
};

/** Calendar date (YYYY-MM-DD) in the business timezone. */
export function businessDate(value = new Date()) {
    const p = parts(new Date(value), { year: 'numeric', month: '2-digit', day: '2-digit' });
    return `${p.year}-${p.month}-${p.day}`;
}

/** Adds whole calendar days to a YYYY-MM-DD string (pure calendar maths, no timezone involved). */
export function addDays(dateString, days) {
    const [year, month, day] = dateString.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

const dayNumber = (dateString) => {
    const [year, month, day] = dateString.split('-').map(Number);
    return Date.UTC(year, month - 1, day) / 86400000;
};

/** "08/12/2026, 12:15 pm" in the business timezone. */
export function formatDateTime(value) {
    if (!value) return '—';
    const date = new Date(value);
    const p = parts(date, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const hour24 = Number(p.hour);
    const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
    return `${p.day}/${p.month}/${p.year}, ${hour12}:${p.minute} ${hour24 < 12 ? 'am' : 'pm'}`;
}

export function formatDate(value) {
    if (!value) return '—';
    const p = parts(new Date(value), { day: '2-digit', month: '2-digit', year: 'numeric' });
    return `${p.day}/${p.month}/${p.year}`;
}

/** { date: '2027-02-14', time: '09:00' } in the business timezone, for <input type="date"> and <input type="time">. */
export function toInputParts(value) {
    if (!value) return { date: '', time: '' };
    const p = parts(new Date(value), { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** Builds the exact instant the server expects. The offset is written explicitly: no browser date parsing is involved. */
export function fromInputParts(date, time) {
    if (!date) return null;
    return `${date}T${time || DEFAULT_FOLLOW_UP_TIME}:00${BUSINESS_UTC_OFFSET}`;
}

/** Tomorrow / In 3 days / Next week, keeping the follow-up's current time when it has one. */
export function quickFollowUp(daysAhead, currentValue, now = new Date()) {
    const time = currentValue ? toInputParts(currentValue).time : DEFAULT_FOLLOW_UP_TIME;
    return fromInputParts(addDays(businessDate(now), daysAhead), time);
}

/** Relative wording for a follow-up: due today, overdue, upcoming. */
export function followUpInfo(lead, now = new Date()) {
    const status = lead.follow_up_status ?? 'none';
    if (!lead.next_follow_up_at || status === 'none') return { status: 'none', label: tr('leads:leadFormat.noFollowUp') };
    const days = dayNumber(businessDate(lead.next_follow_up_at)) - dayNumber(businessDate(now));
    if (status === 'inactive') return { status, label: tr('leads:leadFormat.leadIsClosed') };
    if (status === 'due_today') return { status, label: 'today' };
    if (status === 'overdue') return { status, label: days === 0 ? 'earlier today' : `${-days}d ago` };
    return { status, label: days === 1 ? 'tomorrow' : `in ${days}d` };
}

/** "9:00 am" for a stored instant. */
export function formatTime(value) {
    if (!value) return '';
    const { time } = toInputParts(value);
    const [h, m] = time.split(':').map(Number);
    return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/** tel: target, or null when there is no usable number. */
export const telHref = (phone) => {
    const cleaned = (phone ?? '').replace(/[^\d+]/g, '');
    return cleaned.replace(/\D/g, '').length >= 7 ? `tel:${cleaned}` : null;
};

/**
 * WhatsApp wa.me link. The regional convention is India: a 10-digit mobile number (starting 6-9) gets +91,
 * a number written with a leading + keeps its own country code, and anything else is ambiguous, so no link is offered.
 */
export function whatsAppHref(phone) {
    const raw = (phone ?? '').trim();
    const digits = raw.replace(/\D/g, '');
    let international = null;
    if (raw.startsWith('+') && digits.length >= 8 && digits.length <= 15) international = digits;
    else if (digits.length === 10 && /^[6-9]/.test(digits)) international = `91${digits}`;
    else if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits.slice(2))) international = digits;
    return international ? `https://wa.me/${international}` : null;
}

export const mailHref = (email) => (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? `mailto:${email}` : null);
