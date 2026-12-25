import { FiCalendar, FiDollarSign, FiUser } from 'react-icons/fi';
import { formatDate, formatINR } from '../projectFormat';
import { tr, useLanguage } from '../../../../i18n';
import { tv } from '../../../../i18n/values';

const Card = ({ icon: Icon, label, children }) => {
    useLanguage();
    return (
    <div className="cms-panel p-3">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-(--cms-muted)"><Icon size={14} /> {tv(label)}</p>
        <h2 className="mt-3 break-words text-xl font-bold tracking-tight text-(--cms-ink)">{children}</h2>
    </div>
);
};

const ProjectOverviewCom = ({ project }) => {
    useLanguage();
    return (
    <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
            <Card icon={FiDollarSign} label={tr('common:shared.budget')}><span className="cms-stat-value text-2xl tabular-nums">{formatINR(project.budget)}</span></Card>
            <Card icon={FiUser} label={tr('common:shared.client')}>{project.client_name || '—'}</Card>
            <Card icon={FiUser} label={tr('common:shared.siteEngineer')}>{project.site_engineer_name || tr('common:shared.unassigned')}</Card>
            <Card icon={FiCalendar} label={tr('common:shared.plannedStart')}>{formatDate(project.planned_start)}</Card>
            <Card icon={FiCalendar} label={tr('common:shared.plannedEnd')}>{formatDate(project.planned_end)}</Card>
            <Card icon={FiCalendar} label={tr('projects:ProjectOverviewCom.actualStart')}>{formatDate(project.actual_start)}</Card>
        </div>

        {project.description && (
            <div className="cms-panel p-4">
                <p className="text-xs font-semibold text-(--cms-muted)">{tr('common:shared.description')}</p>
                <p className="mt-2 whitespace-pre-wrap break-words text-[13px] text-(--cms-ink-2)">{project.description}</p>
            </div>
        )}

        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
            <div className="cms-panel p-3">
                <p className="text-xs font-semibold text-(--cms-muted)">{tr('projects:ProjectOverviewCom.phases')}</p>
                <h3 className="mt-2 text-lg font-bold text-(--cms-ink)">{tr('projects:ProjectOverviewCom.ofCompleted', { completed_phases: project.completed_phases, phase_count: project.phase_count })}</h3>
            </div>
            <div className="cms-panel p-3">
                <p className="text-xs font-semibold text-(--cms-muted)">{tr('projects:ProjectOverviewCom.documents')}</p>
                <h3 className="mt-2 text-lg font-bold text-(--cms-ink)">{tr('projects:ProjectOverviewCom.uploaded', { document_count: project.document_count })}</h3>
            </div>
            <div className="cms-panel col-span-2 flex flex-col p-3 lg:col-span-1">
                <p className="text-xs font-semibold text-(--cms-muted)">{tr('common:shared.subcontractors')}</p>
                <p className="mt-2 text-[13px] font-medium text-(--cms-muted)">{tr('projects:ProjectOverviewCom.managedInALaterPhase')}</p>
            </div>
        </div>
    </div>
);
};

export default ProjectOverviewCom;
