import { tr } from '../../../i18n';
import { activeLocale } from '../../../i18n/format';
// Pure helpers for the Command Center (no React, so the component files only export components).
export const day = (value) => (value ? String(value).slice(0, 10) : '');
const MS = 86400000;
export const dayNumber = (value) => {
    const [y, m, d] = day(value).split('-').map(Number);
    return Number.isFinite(y) && y && m && d ? Date.UTC(y, m - 1, d) / MS : NaN;
};
export const shortDate = (value) => {
    const n = dayNumber(value);
    return Number.isNaN(n) ? '—' : new Date(n * MS).toLocaleDateString(activeLocale('en-IN'), { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
};
export const monthLabel = (n) => new Date(n * MS).toLocaleDateString(activeLocale('en-IN'), { month: 'short', year: '2-digit', timeZone: 'UTC' });

/** Lays the timeline rows out on one shared axis. Returns percentages, so it scales to any width. */
export function timelineLayout(items, today) {
    const starts = items.map((i) => dayNumber(i.planned_start)).filter(Number.isFinite);
    const ends = items.map((i) => dayNumber(i.planned_end)).filter(Number.isFinite);
    if (!starts.length || !ends.length) return null;
    const t = dayNumber(today);
    const min = Math.min(...starts, Number.isFinite(t) ? t : Infinity) - 3;
    const max = Math.max(...ends, Number.isFinite(t) ? t : -Infinity) + 3;
    const span = Math.max(max - min, 1);
    const pos = (n) => ((n - min) / span) * 100;
    const ticks = [];
    const first = new Date(min * MS);
    let cursor = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1) / MS;
    const step = span > 900 ? 6 : span > 400 ? 3 : span > 180 ? 2 : 1;
    while (cursor < max) {
        ticks.push({ at: pos(cursor), label: monthLabel(cursor) });
        const d = new Date(cursor * MS);
        cursor = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + step, 1) / MS;
    }
    const rows = items.map((i) => {
        const a = dayNumber(i.planned_start); const b = dayNumber(i.planned_end);
        const left = pos(a);
        const width = Math.max(pos(b + 1) - left, 1.2);
        return { ...i, left, width, done: Math.min(Math.max(Number(i.progress) || 0, 0), 100) };
    });
    return { rows, ticks, today: Number.isFinite(t) ? pos(t) : null };
}

export const VARIANCE_LABEL = { get behind() { return tr('dashboard:dashboardFormat.behind'); }, get on_track() { return tr('dashboard:dashboardFormat.onTrack'); }, get ahead() { return tr('dashboard:dashboardFormat.ahead'); } };
export const signed = (n) => `${n > 0 ? '+' : ''}${Number(n).toFixed(Number.isInteger(n) ? 0 : 1)} pts`;
export const pct = (n) => (Number.isFinite(Number(n)) ? `${Number(n).toFixed(Number.isInteger(Number(n)) ? 0 : 1)}%` : '—');
