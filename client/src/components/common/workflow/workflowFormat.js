import { tr } from '../../../i18n';
export const ACCESS_STYLE = {
    allowed: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
    limited: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
    empty: 'bg-sky-500/15 text-sky-700 dark:text-sky-400',
    refused: 'bg-rose-500/15 text-rose-700 dark:text-rose-400',
    not_implemented: 'bg-(--cms-neutral-bg) text-(--cms-neutral)',
    unverified: 'bg-violet-500/15 text-violet-700 dark:text-violet-400',
};
export const ACCESS_LABEL = { get allowed() { return tr('workflow:workflowFormat.allowed'); }, get limited() { return tr('workflow:workflowFormat.limited'); }, get empty() { return tr('workflow:workflowFormat.emptyResult'); }, get refused() { return tr('workflow:workflowFormat.refused'); }, get not_implemented() { return tr('common:shared.notImplemented'); }, get unverified() { return tr('workflow:workflowFormat.unverified'); } };
// Marks that do not rely on colour alone.
export const ACCESS_MARK = { allowed: '✓', limited: '◐', empty: '○', refused: '✕', not_implemented: '–', unverified: '?' };
export const ACCESS_KEYS = Object.keys(ACCESS_LABEL);

/** Rows of the journey step list that are reachable (allowed, limited or empty). */
export const isReachable = (counts) => counts.allowed + counts.limited + counts.empty > 0;
