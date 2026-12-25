import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { FiArrowLeft, FiMapPin } from 'react-icons/fi';
import Button from '../Button';
import { PersonaInline } from '../RolePersona';
import { useRole, useRolePath } from '../roleContext';
import { useLeadToast } from '../leads/leadHooks';
import LeadToast from '../leads/LeadToast';
import ProjectChangeOrdersCom from './details/ProjectChangeOrdersCom';
import ProjectBalanceSheetCom from './details/ProjectBalanceSheetCom';
import ProjectDeferredCom from './details/ProjectDeferredCom';
import ProjectEmployeesCom from './details/ProjectEmployeesCom';
import ProjectSubcontractorsCom from './details/ProjectSubcontractorsCom';
import ProjectEquipmentCom from './details/ProjectEquipmentCom';
import ProjectOverviewCom from './details/ProjectOverviewCom';
import ProjectPhasesCom from './details/ProjectPhasesCom';
import ProjectTrackingCom from './details/ProjectTrackingCom';
import { projectStatusClass } from './projectConstants';
import { formatPercent } from './projectFormat';
import { projectApi } from './projectApi';
import { messageOf } from './projectHooks';
import { ErrorNotice, ProgressBar } from './projectUi';
import { toLabel } from '../formatLabel';
import { usePermissions } from '../permissions/permissionContext';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const TABS = ['OVERVIEW', 'PHASES', 'TRACKING', 'CHANGE ORDERS', 'EMPLOYEES', 'SUBCONTRACTORS', 'EQUIPMENT', 'BALANCE SHEET'];

const ProjectDetailsCom = () => {
    useLanguage();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { id } = useParams();
    const { projectPersona } = useRole();
    const { toast, notify } = useLeadToast();
    const [activeTab, setActiveTab] = useState('OVERVIEW');
    const [detail, setDetail] = useState(null);
    const [phases, setPhases] = useState([]);
    const [error, setError] = useState('');
    const [tick, setTick] = useState(0);
    const refresh = useCallback(() => setTick((t) => t + 1), []);
    const { can } = usePermissions();

    useEffect(() => {
        const controller = new AbortController();
        Promise.all([projectApi.get(id, controller.signal), projectApi.phases(id, controller.signal)]).then(
            ([project, list]) => { setDetail(project); setPhases(list.phases); setError(''); },
            (err) => { if (err.name !== 'AbortError') setError(messageOf(err)); },
        );
        return () => controller.abort();
    }, [id, tick]);

    const back = (
        <button onClick={() => navigate(rolePath('/projects'))} className="mb-4 flex w-max items-center gap-2 text-xs font-semibold text-(--cms-muted) transition-colors hover:text-(--cms-accent-text)">
            <FiArrowLeft size={12} className="rtl:-scale-x-100" /> {tr('common:shared.allProjects')}
        </button>
    );

    if (error) return <div className="cms-page flex w-full flex-col">{back}<ErrorNotice message={error} onRetry={refresh} /></div>;
    if (!detail) return <div className="cms-page flex w-full flex-col">{back}<p className="text-[13px] font-medium text-(--cms-muted)" role="status">{tr('projects:ProjectDetailsCom.loadingProject')}</p></div>;

    const { project, can_manage: canManage, can_track: canTrack } = detail;
    const caps = { can_manage: canManage, can_track: canTrack, can_view_finance: Boolean(detail.can_view_finance), can_pay: Boolean(detail.can_pay), can_approve: Boolean(detail.can_approve) };
    const shared = { project, phases, canManage, canTrack, caps, onChanged: refresh, notify };
    // Actions an administrator turned off are removed from the tab that offers them; the server refuses them as well.
    const narrowed = (changes) => ({ ...shared, caps: { ...caps, ...changes } });
    const changeOrderProps = narrowed({ can_manage: canManage && can('change_orders.manage'), can_pay: caps.can_pay && can('change_orders.record_payment') });
    const subcontractorProps = narrowed({ can_manage: canManage && can('subcontractors.manage'), can_pay: caps.can_pay && can('subcontractors.record_payment') });
    const crewProps = narrowed({ can_manage: canManage && can('labour.manage'), can_track: canTrack && can('labour.mark_attendance'), can_pay: caps.can_pay && can('labour.record_payment') });
    const tabs = TABS.filter((tab) => ({ 'CHANGE ORDERS': can('change_orders.view'), EMPLOYEES: can('labour.view'), SUBCONTRACTORS: can('subcontractors.view'), EQUIPMENT: can('assets.view'), 'BALANCE SHEET': can('finance.view') })[tab] ?? true);

    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />
            <div className="cms-feature-header flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
                <div className="min-w-0">
                    {back}
                    <div className="flex flex-wrap items-center gap-3">
                        <h1 className="min-w-0 break-words text-(--cms-ink)">{project.name}</h1>
                        <span className={projectStatusClass(project.status)}>{tv(project.status)}</span>
                    </div>
                    <p className={`mt-2 flex ${projectPersona ? 'flex-wrap ' : ''}items-center gap-1.5 text-xs font-medium text-(--cms-muted)`}>
                        <FiMapPin size={12} /> {project.location || tr('projects:ProjectDetailsCom.locationNotSet')} {tr('projects:ProjectDetailsCom.client')} {project.client_name || '—'}<PersonaInline scope="project" />
                    </p>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-3 xl:mt-0">
                    {can('finance.view') && <Button text={tr('common:shared.finance')} variant="secondary" onClick={() => navigate(rolePath(`/projects/${id}/finance`))} />}
                    {can('procurement.view') && <Button text={tr('common:shared.procurement')} variant="secondary" onClick={() => navigate(rolePath(`/projects/${id}/procurement`))} />}
                    <Button text={tr('projects:ProjectDetailsCom.3dDrawings')} variant="secondary" onClick={() => navigate(rolePath(`/projects/${id}/3d-viewer`))} />
                    {canManage && <Button text={tr('projects:ProjectDetailsCom.editProject')} variant="secondary" icon="FiEdit2" onClick={() => navigate(rolePath(`/projects/${id}/edit`))} />}
                </div>
            </div>

            <div className="cms-panel flex flex-col gap-2 p-3">
                <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-(--cms-muted)">{tr('projects:ProjectDetailsCom.overallCompletion')}</span>
                    <span className="cms-stat-value text-2xl font-bold tabular-nums text-(--cms-ink)">{formatPercent(project.overall_progress)}</span>
                </div>
                <ProgressBar value={project.overall_progress} className="h-2" label={tr('projects:ProjectDetailsCom.overallCompletion')} />
            </div>

            <div className="custom-scrollbar flex overflow-x-auto border-b border-(--cms-line)" role="tablist">
                {tabs.map((tab) => (
                    <button key={tab} role="tab" aria-selected={activeTab === tab} onClick={() => { setActiveTab(tab); if (tab !== activeTab) refresh(); }} className={`cms-tab shrink-0 border-b-2 px-5 py-3.5 text-xs font-semibold transition-colors ${activeTab === tab ? 'border-primary text-(--cms-ink) dark:border-(--cms-accent)' : 'border-transparent text-(--cms-muted) hover:text-(--cms-ink)'}`}>
                        {toLabel(tab)}
                    </button>
                ))}
            </div>

            {activeTab === 'OVERVIEW' && <ProjectOverviewCom project={project} />}
            {activeTab === 'PHASES' && <ProjectPhasesCom {...shared} />}
            {activeTab === 'TRACKING' && <ProjectTrackingCom {...shared} />}
            {activeTab === 'CHANGE ORDERS' && (caps.can_view_finance ? <ProjectChangeOrdersCom {...changeOrderProps} /> : <ProjectDeferredCom title={tr('projects:ProjectDetailsCom.changeOrders')} restricted />)}
            {activeTab === 'EMPLOYEES' && <ProjectEmployeesCom {...crewProps} />}
            {activeTab === 'EQUIPMENT' && <ProjectEquipmentCom {...shared} />}
            {activeTab === 'SUBCONTRACTORS' && (caps.can_view_finance ? <ProjectSubcontractorsCom {...subcontractorProps} /> : <ProjectDeferredCom title={tr('common:shared.subcontractors')} restricted />)}
            {activeTab === 'BALANCE SHEET' && (caps.can_view_finance ? <ProjectBalanceSheetCom {...shared} onOpenTab={setActiveTab} /> : <ProjectDeferredCom title={tr('projects:ProjectDetailsCom.balanceSheet')} restricted />)}
        </div>
    );
};

export default ProjectDetailsCom;
