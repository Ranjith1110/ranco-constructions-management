import { ModuleIcon } from './moduleIcons';
import AccessBadge from './AccessBadge';
import { ACCESS_KEYS, ACCESS_LABEL } from './workflowFormat';

const StepDetailPanel = ({ step, role }) => {
    if (!step) return <aside className="cms-surface rounded-lg border border-(--cms-line) p-4 text-sm text-(--cms-muted)" aria-label="Step details">Select a step on the journey to see its actions and access.</aside>;
    return (
        <aside className="cms-surface flex flex-col gap-3 rounded-lg border border-(--cms-line) p-4" aria-label="Step details" data-testid="step-detail">
            <div className="flex items-start gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden="true"><ModuleIcon name={step.key} size={18} /></span>
                <div className="min-w-0">
                    <p className="text-xs font-semibold text-(--cms-muted)">{step.number ? `Step ${step.number}` : step.title} · {role.label}</p>
                    <h2 className="text-base font-semibold text-(--cms-ink)">{step.title}</h2>
                    <p className="mt-1 text-xs text-(--cms-ink-2)">{step.description}</p>
                    {step.route && <p className="mt-1 text-xs text-(--cms-muted)">Screen: <code>{step.route}</code></p>}
                </div>
            </div>
            <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-(--cms-ink-2)">{ACCESS_KEYS.filter((k) => step.counts[k] > 0).map((k) => <span key={k}>{ACCESS_LABEL[k]}: <strong>{step.counts[k]}</strong></span>)}</p>
            {step.actions.length === 0 ? <p className="text-xs text-(--cms-muted)">No individual actions are defined for this step.</p> : (
                <ul className="flex max-h-[46vh] flex-col gap-2 overflow-y-auto pr-1" data-testid="journey-actions">
                    {step.actions.map((a) => (
                        <li key={a.id} className="rounded-md border border-(--cms-line) p-2 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium text-(--cms-ink)">{a.label}</span><AccessBadge access={a.access} /></div>
                            <p className="mt-1 text-(--cms-ink-2)">{a.reason}</p>
                            {a.scope && <p className="mt-1 text-(--cms-ink-2)"><strong>Scope:</strong> {a.scope}</p>}
                            <p className="mt-1 text-(--cms-muted)">{a.api ? `${a.method} ${a.api}` : 'No server API'} · {a.implementation === 'implemented' ? 'Implemented' : 'Not implemented'}</p>
                        </li>
                    ))}
                </ul>
            )}
        </aside>
    );
};

export default StepDetailPanel;
