import { useEffect, useState } from 'react';
import AccessBadge from './AccessBadge';
import AccessLegend from './AccessLegend';
import JourneyCanvas from './JourneyCanvas';
import JourneyNode from './JourneyNode';
import StepDetailPanel from './StepDetailPanel';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const useIsNarrow = () => {
    const query = '(max-width: 767px)';
    const [narrow, setNarrow] = useState(() => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false));
    useEffect(() => {
        if (!window.matchMedia) return undefined;
        const mq = window.matchMedia(query);
        const on = () => setNarrow(mq.matches);
        mq.addEventListener('change', on);
        return () => mq.removeEventListener('change', on);
    }, []);
    return narrow;
};

/** Compact vertical journey for phones: same nodes, stacked and connected, details open under the chosen step. */
const VerticalJourney = ({ journey, selectedKey, onSelect }) => {
    useLanguage();
    return (
    <ol className="flex flex-col" aria-label={tr('workflow:RoleJourney.journeyFor', { label: journey.role.label })}>
        {journey.steps.map((s, i) => {
            const terminal = s.kind === 'start' || s.kind === 'end';
            const open = s.key === selectedKey;
            return (
                <li key={s.key} className="relative flex flex-col items-stretch ps-6" data-testid="journey-step">
                    {i < journey.steps.length - 1 && <span className="absolute bottom-0 start-2.5 top-8 w-0.5 bg-(--cms-line-strong)" aria-hidden="true" />}
                    <span className="absolute start-0 top-3 h-5 w-5 rounded-full border-2 border-primary bg-(--cms-surface)" aria-hidden="true" />
                    <div className="relative my-1.5 h-[104px]" style={{ height: terminal ? 44 : 104 }}>
                        <JourneyNode step={s} selected={open} onSelect={() => onSelect(open ? null : s.key)} style={{ position: 'absolute', left: 0, top: 0, right: 0, width: 'auto', height: terminal ? 44 : 104 }} />
                    </div>
                    {open && !terminal && (
                        <ul className="mb-2 flex flex-col gap-2" data-testid="journey-actions">
                            {s.actions.map((a) => <li key={a.id} className="rounded-md border border-(--cms-line) p-2 text-xs"><div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium text-(--cms-ink)">{tv(a.label)}</span><AccessBadge access={a.access} /></div><p className="mt-1 text-(--cms-ink-2)">{a.reason}</p>{a.scope && <p className="mt-1"><strong>{tr('workflow:RoleJourney.scope')}</strong> {a.scope}</p>}</li>)}
                        </ul>
                    )}
                </li>
            );
        })}
    </ol>
);
};

const RoleJourney = ({ journey }) => {
    useLanguage();
    const narrow = useIsNarrow();
    const [selectedKey, setSelectedKey] = useState(() => journey.steps.find((s) => s.kind === 'dashboard')?.key ?? null);
    const selected = journey.steps.find((s) => s.key === selectedKey) ?? null;
    return (
        <div className="flex flex-col gap-3">
            <AccessLegend />
            {narrow ? <VerticalJourney journey={journey} selectedKey={selectedKey} onSelect={setSelectedKey} /> : (
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
                    <div className="min-w-0"><JourneyCanvas steps={journey.steps} selectedKey={selectedKey} onSelect={setSelectedKey} /></div>
                    <StepDetailPanel step={selected} role={journey.role} />
                </div>
            )}
        </div>
    );
};

export default RoleJourney;
