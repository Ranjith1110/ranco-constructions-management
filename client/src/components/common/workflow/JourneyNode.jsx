import { ModuleIcon } from './moduleIcons';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const Chip = ({ n, tone, mark, label }) => {
    useLanguage();
    return (n > 0 ? <span className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${tone}`} title={`${label}: ${n}`}><span aria-hidden="true">{mark}</span>{n}<span className="sr-only"> {tv(label)}</span></span> : null);
};

/** One step of the journey. Counts come straight from the server response. */
const JourneyNode = ({ step, selected, onSelect, style, nodeRef }) => {
    useLanguage();
    const terminal = step.kind === 'start' || step.kind === 'end';
    const c = step.counts;
    if (terminal) {
        return <div ref={nodeRef} style={style} className="absolute flex items-center justify-center" data-testid="journey-node" data-kind={step.kind}><span className="inline-flex items-center gap-2 rounded-full border-2 border-primary bg-primary/10 px-5 py-2 text-xs font-bold uppercase tracking-wide text-primary"><ModuleIcon name={step.key} size={14} aria-hidden="true" />{step.title}</span></div>;
    }
    return (
        <button ref={nodeRef} type="button" style={style} data-testid="journey-node" data-kind="step" data-selected={selected} aria-pressed={selected} onClick={onSelect}
            className={`cms-surface absolute flex flex-col justify-between rounded-xl border-2 p-3 text-start shadow-sm outline-none transition focus-visible:ring-2 focus-visible:ring-primary ${selected ? 'border-primary shadow-md ring-2 ring-primary/20' : 'border-(--cms-line) hover:border-primary/50'}`}>
            <span className="flex items-center gap-2">
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-(--cms-on-primary)" aria-hidden="true">{step.number}</span>
                <ModuleIcon name={step.key} size={15} className="shrink-0 text-primary" aria-hidden="true" />
                <span className="min-w-0 truncate text-[13px] font-semibold text-(--cms-ink)">{step.title}</span>
            </span>
            <span className="flex flex-wrap gap-1">
                <Chip n={c.allowed} mark="✓" label={tr('workflow:JourneyNode.allowed')} tone="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" />
                <Chip n={c.limited} mark="◐" label={tr('workflow:JourneyNode.limited')} tone="bg-amber-500/15 text-amber-700 dark:text-amber-400" />
                <Chip n={c.refused} mark="✕" label={tr('workflow:JourneyNode.refused')} tone="bg-rose-500/15 text-rose-700 dark:text-rose-400" />
                <Chip n={c.not_implemented} mark="–" label={tr('common:shared.notImplemented')} tone="bg-(--cms-neutral-bg) text-(--cms-neutral)" />
                <Chip n={c.unverified} mark="?" label={tr('workflow:JourneyNode.unverified')} tone="bg-violet-500/15 text-violet-700 dark:text-violet-400" />
                <Chip n={c.empty} mark="○" label={tr('workflow:JourneyNode.empty')} tone="bg-sky-500/15 text-sky-700 dark:text-sky-400" />
            </span>
        </button>
    );
};

export default JourneyNode;
