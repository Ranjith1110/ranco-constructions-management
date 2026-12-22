export const ACCESS_STYLE = {
    allowed: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
    limited: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
    empty: 'bg-sky-500/15 text-sky-700 dark:text-sky-400',
    refused: 'bg-rose-500/15 text-rose-700 dark:text-rose-400',
    not_implemented: 'bg-slate-500/15 text-slate-600 dark:text-slate-300',
    unverified: 'bg-violet-500/15 text-violet-700 dark:text-violet-400',
};
export const ACCESS_LABEL = { allowed: 'Allowed', limited: 'Limited', empty: 'Empty result', refused: 'Refused', not_implemented: 'Not implemented', unverified: 'Unverified' };
// Marks that do not rely on colour alone.
export const ACCESS_MARK = { allowed: '✓', limited: '◐', empty: '○', refused: '✕', not_implemented: '–', unverified: '?' };
export const ACCESS_KEYS = Object.keys(ACCESS_LABEL);

/** Rows of the journey step list that are reachable (allowed, limited or empty). */
export const isReachable = (counts) => counts.allowed + counts.limited + counts.empty > 0;
