import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FiAlertTriangle, FiBriefcase, FiCheckCircle, FiDollarSign, FiPlayCircle, FiRefreshCw } from 'react-icons/fi';
import Button from '../Button';
import { useAuth } from '../auth/useAuth';
import { useRolePath } from '../roleContext';
import StatCard from '../DashboardStatCard';
import { ErrorNotice } from '../projects/projectUi';
import { formatINR } from '../projects/projectFormat';
import { useResource } from '../projects/projectHooks';
import { AlertsCard } from './AlertsCard';
import { PortfolioProgressCard, RecentProjectsCard, ScheduleVarianceCard, StageChartCard, StatusChartCard, TimelineCard } from './DashboardCards';
import { dashboardApi } from './dashboardApi';
import { useNotificationFeed } from './notificationFeed';
import { usePermissions } from '../permissions/permissionContext';
import StaffMonitor from '../attendance/monitor/StaffMonitor';
import { tr, useLanguage } from '../../../i18n';
import { activeLocale } from '../../../i18n/format';

const KpiLink = ({ to, label, children }) => {
    useLanguage();
    return (
    <Link to={to} aria-label={label} className="block min-w-0 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary [&_.cms-panel]:transition-colors hover:[&_.cms-panel]:border-primary">{children}</Link>
);
};

const Skeleton = () => {
    useLanguage();
    return (
    <div className="grid gap-4" aria-busy="true" aria-label={tr('dashboard:DashboardCom.loadingDashboard')}>
        <div className="cms-kpi-grid">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="cms-panel h-24 animate-pulse" />)}</div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="cms-panel h-64 animate-pulse" />)}</div>
    </div>
);
};

const DashboardCom = ({ title = tr('dashboard:DashboardCom.dashboard') }) => {
    useLanguage();
    const { user } = useAuth();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { can } = usePermissions();
    const summary = useResource((signal) => dashboardApi.summary(signal), []);
    const feed = useNotificationFeed({ limit: 10, enabled: Boolean(summary.data && !summary.data.restricted) });
    const { reload } = summary;

    // Data is refreshed on return to the tab (no sockets); a project changed elsewhere shows on the next visit or refresh.
    useEffect(() => {
        const onVisible = () => { if (document.visibilityState === 'visible') reload(); };
        document.addEventListener('visibilitychange', onVisible);
        return () => document.removeEventListener('visibilitychange', onVisible);
    }, [reload]);

    const d = summary.data;
    const first = user?.name?.trim().split(/\s+/)[0] ?? '';
    const go = (query = '') => navigate(`${rolePath('/projects')}${query}`);
    const restricted = d?.restricted;
    const showBudget = !restricted;

    return (
        <div className="cms-page">
            <div className="cms-page-header">
                <div>
                    <h1>{title}</h1>
                    <p>{user?.name ? tr('dashboard:DashboardCom.welcomeBack', { name: user.name }) : tr('dashboard:DashboardCom.welcomeBack2')}{d?.metadata?.scope === 'assigned_projects' ? tr('common:more.t549ee821') : ''}</p>
                </div>
                <div className="flex items-center gap-2">
                    {d?.metadata?.generated_at && <span className="hidden text-xs text-(--cms-muted) sm:inline">{tr('dashboard:DashboardCom.updated', { value: new Date(d.metadata.generated_at).toLocaleTimeString(activeLocale('en-IN'), { hour: '2-digit', minute: '2-digit' }) })}</span>}
                    <Button text={summary.loading && d ? tr('dashboard:DashboardCom.refreshing') : tr('dashboard:DashboardCom.refresh')} variant="secondary" icon={FiRefreshCw} onClick={reload} />
                </div>
            </div>

            {summary.error && !d ? <ErrorNotice message={summary.error} onRetry={reload} /> : null}
            {summary.loading && !d && !summary.error ? <Skeleton /> : null}

            {restricted && (
                <div className="cms-panel p-6 text-sm text-(--cms-muted)" role="status">
                    <p className="font-semibold text-(--cms-ink)">{first ? tr('dashboard:DashboardCom.hello', { first }) : tr('dashboard:DashboardCom.hello2')}</p>
                    <p className="mt-1">{d.reason}</p>
                </div>
            )}

            {d && !restricted && (
                <>
                    {summary.error && <ErrorNotice message={tr('dashboard:DashboardCom.couldNotRefresh', { error: summary.error })} onRetry={reload} />}
                    <section aria-label={tr('dashboard:DashboardCom.keyFigures')} className="cms-kpi-grid">
                        <KpiLink to={rolePath('/projects')} label={tr('dashboard:DashboardCom.totalProjectsOpenAllProjects', { total_projects: d.kpis.total_projects })}><StatCard label={tr('dashboard:DashboardCom.totalProjects')} value={d.kpis.total_projects} icon={FiBriefcase} /></KpiLink>
                        <KpiLink to={rolePath('/projects?status=Ongoing')} label={tr('dashboard:DashboardCom.ongoingOpenOngoingProjects', { ongoing_projects: d.kpis.ongoing_projects })}><StatCard label={tr('dashboard:DashboardCom.ongoing')} value={d.kpis.ongoing_projects} icon={FiPlayCircle} /></KpiLink>
                        <KpiLink to={rolePath('/projects?status=Completed')} label={tr('dashboard:DashboardCom.completedOpenCompletedProjects', { completed_projects: d.kpis.completed_projects })}><StatCard label={tr('common:shared.completed')} value={d.kpis.completed_projects} icon={FiCheckCircle} /></KpiLink>
                        <KpiLink to={rolePath('/projects?issues=true')} label={tr('dashboard:DashboardCom.projectsWithIssuesOpenThe', { projects_with_issues: d.kpis.projects_with_issues })}><StatCard label={tr('dashboard:DashboardCom.projectsWithIssues')} value={d.kpis.projects_with_issues} icon={FiAlertTriangle} tone={d.kpis.projects_with_issues ? 'negative' : undefined} trend={d.kpis.projects_with_issues ? tr('common:more.te8fa238d') : tr('common:more.t021e935e')} /></KpiLink>
                        {showBudget && <KpiLink to={rolePath('/projects')} label={tr('dashboard:DashboardCom.totalBudgetOpenAllProjects')}><StatCard label={tr('dashboard:DashboardCom.totalBudget')} value={formatINR(d.kpis.total_budget)} icon={FiDollarSign} trend={tr('common:more.tc9f49ad7')} /></KpiLink>}
                    </section>

                    {(user?.role === 'admin' || user?.role === 'project_manager') && can('attendance.monitor') && <div className="cms-panel p-4"><StaffMonitor compact summaryOnly={user?.role === 'admin'} viewAllTo={rolePath('/staff-attendance')} /></div>}

                    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                        <PortfolioProgressCard data={d.portfolioProgress} />
                        <StatusChartCard data={d.projectsByStatus} onOpen={(status) => go(`?status=${encodeURIComponent(status)}`)} />
                        <StageChartCard data={d.projectsByStage} />
                    </div>
                    <TimelineCard data={d.timeline} rolePath={rolePath} />
                    <div className="grid gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                        <ScheduleVarianceCard data={d.scheduleVariance} rolePath={rolePath} />
                        <AlertsCard feed={feed} />
                    </div>
                    <RecentProjectsCard items={d.recentProjects} showBudget={showBudget} rolePath={rolePath} onViewAll={() => go()} onOpen={(id) => navigate(rolePath(`/projects/${id}`))} />
                </>
            )}
        </div>
    );
};

export default DashboardCom;
