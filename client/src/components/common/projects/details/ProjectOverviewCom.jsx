import { FiCalendar, FiDollarSign, FiUser } from 'react-icons/fi';
import { formatDate, formatINR } from '../projectFormat';

const Card = ({ icon: Icon, label, children }) => (
    <div className="cms-panel p-3">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-(--cms-muted)"><Icon size={14} /> {label}</p>
        <h2 className="mt-3 break-words text-xl font-bold tracking-tight text-(--cms-ink)">{children}</h2>
    </div>
);

const ProjectOverviewCom = ({ project }) => (
    <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
            <Card icon={FiDollarSign} label="Budget"><span className="cms-stat-value text-2xl tabular-nums">{formatINR(project.budget)}</span></Card>
            <Card icon={FiUser} label="Client">{project.client_name || '—'}</Card>
            <Card icon={FiUser} label="Site Engineer">{project.site_engineer_name || 'Unassigned'}</Card>
            <Card icon={FiCalendar} label="Planned start">{formatDate(project.planned_start)}</Card>
            <Card icon={FiCalendar} label="Planned end">{formatDate(project.planned_end)}</Card>
            <Card icon={FiCalendar} label="Actual start">{formatDate(project.actual_start)}</Card>
        </div>

        {project.description && (
            <div className="cms-panel p-4">
                <p className="text-xs font-semibold text-(--cms-muted)">Description</p>
                <p className="mt-2 whitespace-pre-wrap break-words text-[13px] text-(--cms-ink-2)">{project.description}</p>
            </div>
        )}

        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
            <div className="cms-panel p-3">
                <p className="text-xs font-semibold text-(--cms-muted)">Phases</p>
                <h3 className="mt-2 text-lg font-bold text-(--cms-ink)">{project.completed_phases} of {project.phase_count} completed</h3>
            </div>
            <div className="cms-panel p-3">
                <p className="text-xs font-semibold text-(--cms-muted)">Documents</p>
                <h3 className="mt-2 text-lg font-bold text-(--cms-ink)">{project.document_count} uploaded</h3>
            </div>
            <div className="cms-panel col-span-2 flex flex-col p-3 lg:col-span-1">
                <p className="text-xs font-semibold text-(--cms-muted)">Subcontractors</p>
                <p className="mt-2 text-[13px] font-medium text-(--cms-muted)">Managed in a later phase.</p>
            </div>
        </div>
    </div>
);

export default ProjectOverviewCom;
