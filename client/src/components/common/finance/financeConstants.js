export const RANGES = [['all', 'All time'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['this_week', 'This week'], ['last_7_days', 'Last 7 days'], ['this_month', 'This month'], ['custom', 'Custom range']];
export const pill = 'flex items-center gap-1.5 rounded-md border border-(--cms-line) bg-(--cms-surface) px-3 py-1.5 text-xs font-bold text-(--cms-ink-2) transition-colors hover:bg-(--cms-hover) disabled:opacity-60';
export const th = 'px-3 py-2 text-start text-xs font-semibold text-(--cms-muted)';
export const td = 'px-3 py-2 text-[13px] text-(--cms-ink-2)';
export const periodNote = (period) => (period.from || period.to ? `${period.label}: ${period.from ?? 'start'} to ${period.to ?? 'today'}` : 'All time');
