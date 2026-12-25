import { useEffect, useState } from 'react';
import { workflowApi } from './workflowApi';
import RoleJourney from './RoleJourney';
import RoleMatrix from './RoleMatrix';
import { ACCESS_KEYS, ACCESS_LABEL } from './workflowFormat';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const VIEWS = [['journey', 'Role journey'], ['matrix', 'All roles matrix']];

// Read-only explorer of what each role can do today. It describes access; it never changes it.
const WorkflowCom = ({ embedded = false, companyId }) => {
    useLanguage();
    const [roles, setRoles] = useState([]);
    const [modules, setModules] = useState([]);
    const [role, setRole] = useState('admin');
    const [view, setView] = useState('journey');
    const [journey, setJourney] = useState(null);
    const [error, setError] = useState('');

    useEffect(() => {
        const controller = new AbortController();
        workflowApi.roles({ company_id: companyId }, controller.signal).then((d) => setRoles(d.roles)).catch((e) => { if (e.name !== 'AbortError') setError(e.message); });
        workflowApi.matrix({ company_id: companyId }, controller.signal).then((d) => setModules(d.groups.map((g) => ({ key: g.module, name: g.name })))).catch(() => {});
        return () => controller.abort();
    }, [companyId]);

    useEffect(() => {
        const controller = new AbortController();
        workflowApi.journey(role, { company_id: companyId }, controller.signal).then((d) => { setJourney(d); setError(''); }).catch((e) => { if (e.name !== 'AbortError') setError(e.message); });
        return () => controller.abort();
    }, [role, companyId]);

    const current = roles.find((r) => r.key === role);

    return (
        <div className={`flex w-full min-w-0 flex-col gap-4 ${embedded ? '' : 'cms-page'}`}>
            <div className="flex shrink-0 flex-col gap-1">
                {!embedded && <h1 className="text-(--cms-ink)">{tr('workflow:WorkflowCom.workflow')}</h1>}
                <p className="text-[13px] text-(--cms-ink-2)">{tr('workflow:WorkflowCom.whatEachRoleCanDo')}</p>
            </div>
            {error && <p role="alert" className="text-sm text-(--cms-danger)">{error}</p>}

            <div role="tablist" aria-label={tr('common:shared.view')} className="flex gap-2">
                {VIEWS.map(([key, label]) => <button key={key} role="tab" type="button" aria-selected={view === key} className="cms-button" data-variant={view === key ? 'primary' : 'secondary'} onClick={() => setView(key)}>{tv(label)}</button>)}
            </div>

            <div role="tablist" aria-label={tr('common:shared.role')} className="flex flex-wrap gap-2">
                {roles.map((r) => <button key={r.key} role="tab" type="button" aria-selected={role === r.key} className="rounded-full border border-(--cms-line) px-3 py-1.5 text-xs font-semibold aria-selected:border-primary aria-selected:bg-primary/10 aria-selected:text-primary" onClick={() => setRole(r.key)}>{tv(r.label)}</button>)}
            </div>

            {current && (
                <section className="cms-surface rounded-lg border border-(--cms-line) p-3" aria-label={tr('workflow:WorkflowCom.roleSummary')}>
                    <h2 className="text-sm font-semibold text-(--cms-ink)">{tv(current.label)}</h2>
                    <p className="mt-1 text-xs text-(--cms-ink-2)">{current.description}</p>
                    <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-(--cms-ink-2)">{ACCESS_KEYS.map((k) => <span key={k}>{ACCESS_LABEL[k]}: <strong data-testid={`count-${k}`}>{current.counts[k]}</strong></span>)}</p>
                </section>
            )}

            {view === 'journey' && (journey && journey.role.key === role ? <RoleJourney key={role} journey={journey} /> : !error && <p className="text-sm text-(--cms-muted)">{tr('workflow:WorkflowCom.loadingJourney')}</p>)}
            {view === 'matrix' && <RoleMatrix roles={roles} modules={modules} focusRole={role} companyId={companyId} />}
        </div>
    );
};

export default WorkflowCom;
