import { activeLocale } from '../../../i18n/format';
// Pure helpers for the audit screens (kept free of React so they are easy to test).

const dayFormat = { format: (value) => new Intl.DateTimeFormat(activeLocale('en-GB'), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(value) };
const timeFormat = { format: (value) => new Intl.DateTimeFormat(activeLocale('en-GB'), { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }).format(value) };
const fullFormat = { format: (value) => new Intl.DateTimeFormat(activeLocale('en-GB'), { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(value) };
const dayKey = { format: (value) => new Intl.DateTimeFormat(activeLocale('en-CA'), { timeZone: 'Asia/Kolkata' }).format(value) };

export const formatTime = (iso) => timeFormat.format(new Date(iso));
export const formatFull = (iso) => fullFormat.format(new Date(iso));

/** Groups newest-first events by calendar day, keeping the server order. */
export function groupByDay(events) {
    const groups = [];
    for (const event of events) {
        const key = dayKey.format(new Date(event.created_at));
        let group = groups[groups.length - 1];
        if (!group || group.key !== key) {
            group = { key, label: dayFormat.format(new Date(event.created_at)), events: [] };
            groups.push(group);
        }
        group.events.push(event);
    }
    return groups;
}

export const roleLabel = (role) => (role ? role.split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') : '');

export const actorLabel = (event) => event.actor_name ?? (event.source === 'system' ? 'System' : event.source === 'public' ? 'Public visitor' : 'Unknown user');

export const showValue = (value) => (value === null || value === undefined || value === '' ? '—' : String(value));

/** Maps the filter state to the query the server expects, dropping empty values. */
export function toQuery(filters, extra = {}) {
    const out = { ...extra };
    for (const [key, value] of Object.entries(filters)) if (value !== '' && value !== null && value !== undefined) out[key] = value;
    return out;
}

export const EMPTY_FILTERS = { search: '', user_id: '', role: '', action: '', entity_type: '', module: '', project_id: '', from: '', to: '' };
