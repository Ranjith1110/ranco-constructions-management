import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FiActivity, FiAlertTriangle, FiBriefcase, FiCheckCircle, FiDollarSign, FiMapPin, FiSearch, FiTrash2 } from 'react-icons/fi';
import Button from '../Button';
import Input from '../Input';
import { PersonaLine, PersonaSuffix } from '../RolePersona';
import { useRole, useRolePath } from '../roleContext';
import { useDebounced, useLeadToast } from '../leads/leadHooks';
import LeadToast from '../leads/LeadToast';
import { PROJECT_STATUSES, projectStatusClass } from './projectConstants';
import { formatINR, formatINRCompact, formatPercent } from './projectFormat';
import { projectApi } from './projectApi';
import { messageOf } from './projectHooks';
import { ConfirmDialog, ErrorNotice, FilterSelect, ProgressBar } from './projectUi';
import { usePermissions } from '../permissions/permissionContext';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const PAGE_SIZE = 25;
const EMPTY = { search: '', client: '', engineer: '', status: '', issues: false, sort: 'created_at', order: 'desc', deleted: false };

const StatCard = ({ label, value, icon: Icon, tone = 'neutral', active, onClick, hint }) => {
    useLanguage();
    const Tag = onClick ? 'button' : 'div';
    return (
        <Tag
            type={onClick ? 'button' : undefined}
            onClick={onClick}
            aria-pressed={onClick ? Boolean(active) : undefined}
            className={`group relative flex flex-col justify-between overflow-hidden rounded-lg border p-4 text-start shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition-all duration-200 ${active ? 'border-primary/40 bg-(--cms-selection) dark:border-(--cms-accent)/40 dark:bg-(--cms-selection)' : 'border-(--cms-line) bg-(--cms-surface)'} ${onClick ? 'cursor-pointer hover:border-(--cms-line-strong)' : ''}`}
        >
            <div className="flex items-start justify-between">
                <p className={`flex items-center gap-1.5 text-xs font-semibold ${tone === 'negative' ? 'text-(--cms-danger)' : tone === 'positive' ? 'text-(--cms-success)' : 'text-(--cms-muted)'}`}>{tv(label)}</p>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-(--cms-subtle) text-(--cms-muted)"><Icon size={16} /></div>
            </div>
            <div className="mt-3">
                <h2 className="cms-stat-value text-2xl font-bold tracking-tight text-(--cms-ink) tabular-nums">{value}</h2>
                <p className={`mt-0.5 min-h-[16px] text-xs font-semibold ${active ? 'text-(--cms-warning)' : 'text-(--cms-muted)'}`}>{hint}</p>
            </div>
        </Tag>
    );
};

const ProjectsCom = () => {
    useLanguage();
    const { can } = usePermissions();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { capabilities } = useRole();
    const { toast, notify } = useLeadToast();

    // Search, status, issues, client, engineer and page live in the address bar, so a Dashboard drill-down link
    // (/projects?status=Ongoing) applies on first load, survives a refresh, works with Back and can be cleared.
    const [params, setParams] = useSearchParams();
    const [local, setLocal] = useState({ sort: EMPTY.sort, order: EMPTY.order, deleted: false });
    const urlStatus = params.get('status');
    const filters = {
        search: params.get('q') ?? '', client: params.get('client') ?? '', engineer: params.get('engineer') ?? '',
        status: PROJECT_STATUSES.includes(urlStatus) ? urlStatus : '', issues: params.get('issues') === 'true', ...local,
    };
    const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
    const setPage = (value) => setParams((current) => { const next = new URLSearchParams(current); if (value <= 1) next.delete('page'); else next.set('page', String(value)); return next; });
    const search = useDebounced(filters.search.trim(), 300);

    const [options, setOptions] = useState({ clients: [], engineers: [] });
    const [stats, setStats] = useState(null);
    const [data, setData] = useState({ projects: [], total: 0 });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [reloadTick, setReloadTick] = useState(0);
    const [toDelete, setToDelete] = useState(null);
    const [deleting, setDeleting] = useState(false);
    const [deleteError, setDeleteError] = useState('');

    const reload = useCallback(() => setReloadTick((tick) => tick + 1), []);

    useEffect(() => {
        const controller = new AbortController();
        projectApi.options(controller.signal).then(setOptions, () => {});
        return () => controller.abort();
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        projectApi.statistics(controller.signal).then((r) => setStats(r.statistics), () => {});
        return () => controller.abort();
    }, [reloadTick]);

    useEffect(() => {
        const controller = new AbortController();
        projectApi.list({ search, client_id: filters.client, engineer_id: filters.engineer, status: filters.status, issues: filters.issues ? 'true' : undefined, deleted: filters.deleted ? 'true' : undefined, sort: filters.sort, order: filters.order, page, limit: PAGE_SIZE }, controller.signal).then(
            (result) => {
                setData(result);
                setError('');
                setLoading(false);
            },
            (err) => {
                if (err.name === 'AbortError') return;
                setError(messageOf(err));
                setLoading(false);
            },
        );
        return () => controller.abort();
    }, [search, filters.client, filters.engineer, filters.status, filters.issues, filters.deleted, filters.sort, filters.order, page, reloadTick]);

    const URL_KEYS = { search: 'q', client: 'client', engineer: 'engineer', status: 'status', issues: 'issues' };
    const setFilter = (patch) => {
        const own = Object.fromEntries(Object.entries(patch).filter(([key]) => !(key in URL_KEYS)));
        if (Object.keys(own).length) setLocal((current) => ({ ...current, ...own }));
        setParams((current) => {
            const next = new URLSearchParams(current);
            for (const [key, value] of Object.entries(patch)) {
                if (!(key in URL_KEYS)) continue;
                if (value === '' || value === false || value === undefined || value === null) next.delete(URL_KEYS[key]); else next.set(URL_KEYS[key], value === true ? 'true' : String(value));
            }
            next.delete('page');
            return next;
        }, { replace: 'search' in patch });
    };
    const sortBy = (key) => setFilter(filters.sort === key ? { order: filters.order === 'asc' ? 'desc' : 'asc' } : { sort: key, order: key === 'name' ? 'asc' : 'desc' });
    const sortHeader = (key, label, align = '') => (
        <th className={`px-4 py-4 ${align}`} aria-sort={filters.sort === key ? (filters.order === 'asc' ? 'ascending' : 'descending') : 'none'}>
            <button type="button" onClick={() => sortBy(key)} className="inline-flex items-center gap-1 font-semibold hover:text-(--cms-ink)">{tv(label)}<span aria-hidden="true">{filters.sort === key ? (filters.order === 'asc' ? '▲' : '▼') : ''}</span></button>
        </th>
    );
    const restore = async (row) => {
        try {
            await projectApi.restore(row.id);
            notify(tr('projects:ProjectsCom.restored', { name: row.name }));
            reload();
        } catch (err) {
            notify(messageOf(err), 'error');
        }
    };
    const kpiFilter = (patch) => setFilter({ status: '', issues: false, ...patch });
    const isKpi = (status, issues = false) => filters.status === status && filters.issues === issues;
    const filtered = Boolean(filters.search || filters.client || filters.engineer || filters.status || filters.issues);

    const clientOptions = useMemo(() => [{ value: '', label: tr('projects:ProjectsCom.allClients') }, ...options.clients.map((c) => ({ value: String(c.id), label: c.name }))], [options.clients]);
    const engineerOptions = useMemo(() => [{ value: '', label: tr('projects:ProjectsCom.allEngineers') }, ...options.engineers.map((e) => ({ value: String(e.id), label: e.name }))], [options.engineers]);
    const statusOptions = useMemo(() => [{ value: '', label: tr('common:shared.allStatuses') }, ...PROJECT_STATUSES.map((s) => ({ value: s, label: s }))], []);
    const canManage = capabilities.editProject && can('projects.delete');

    const confirmDelete = async () => {
        setDeleting(true);
        setDeleteError('');
        try {
            await projectApi.remove(toDelete.id);
            notify(tr('projects:ProjectsCom.deleted', { name: toDelete.name }));
            setToDelete(null);
            reload();
        } catch (err) {
            setDeleteError(messageOf(err));
        } finally {
            setDeleting(false);
        }
    };

    const totalPages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));

    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />

            <div className="cms-feature-header flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                    <p className="text-xs font-semibold text-(--cms-muted)">{tr('projects:ProjectsCom.projectPlanning')}<PersonaSuffix scope="project" /></p>
                    <h1 className="mt-1 text-(--cms-ink)">{tr('common:shared.projects')}</h1>
                    <PersonaLine scope="project" className="mt-1 text-xs font-medium text-(--cms-muted)" />
                </div>
                {capabilities.createProject && (
                    <div className="mt-2 sm:mt-0"><Button text={tr('projects:ProjectsCom.newProject')} variant="primary" onClick={() => navigate(rolePath('/projects/add'))} /></div>
                )}
            </div>

            <div className="grid grid-cols-2 gap-4 lg:grid-cols-5" aria-label={tr('projects:ProjectsCom.projectStatistics')}>
                <StatCard label={tr('projects:ProjectsCom.totalProjects')} icon={FiBriefcase} value={stats?.total ?? '—'} active={!filtered} onClick={() => { setParams({}); setLocal({ sort: EMPTY.sort, order: EMPTY.order, deleted: false }); }} hint={filtered ? tr('projects:ProjectsCom.clickToClearFilters') : tr('projects:ProjectsCom.showingAll')} />
                <StatCard label={tr('projects:ProjectsCom.ongoing')} icon={FiActivity} tone="positive" value={stats?.ongoing ?? '—'} active={isKpi('Ongoing')} onClick={() => kpiFilter(isKpi('Ongoing') ? {} : { status: 'Ongoing' })} />
                <StatCard label={tr('common:shared.completed')} icon={FiCheckCircle} value={stats?.completed ?? '—'} active={isKpi('Completed')} onClick={() => kpiFilter(isKpi('Completed') ? {} : { status: 'Completed' })} />
                <StatCard label={tr('projects:ProjectsCom.withIssues')} icon={FiAlertTriangle} tone="negative" value={stats?.with_issues ?? '—'} active={isKpi('', true)} onClick={() => kpiFilter(isKpi('', true) ? {} : { issues: true })} />
                <StatCard label={tr('projects:ProjectsCom.totalBudget')} icon={FiDollarSign} value={stats ? formatINRCompact(stats.total_budget) : '—'} hint={stats ? formatINR(stats.total_budget) : ''} />
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="w-full sm:w-72">
                    <Input aria-label={tr('projects:ProjectsCom.searchProjects')} placeholder={tr('projects:ProjectsCom.searchProjects2')} value={filters.search} onChange={(e) => setFilter({ search: e.target.value })} icon={FiSearch} maxLength={100} />
                </div>
                <div className="flex flex-1 flex-wrap items-center gap-3 max-sm:grid max-sm:grid-cols-2">
                    <FilterSelect ariaLabel={tr('common:more.t15da022e')} className="w-full sm:w-44" value={filters.client} onChange={(client) => setFilter({ client })} options={clientOptions} />
                    <FilterSelect ariaLabel={tr('common:more.tf43653d7')} className="w-full sm:w-40" value={filters.status} onChange={(status) => setFilter({ status })} options={statusOptions} />
                    {canManage && <label className="flex items-center gap-2 text-xs font-semibold text-(--cms-ink-2)"><input type="checkbox" className="h-4 w-4 accent-(--cms-brand-fill)" checked={filters.deleted} onChange={(e) => setFilter({ deleted: e.target.checked, status: '', issues: false })} /> {tr('projects:ProjectsCom.showDeleted')}</label>}
                    <FilterSelect ariaLabel={tr('common:more.t36194f4c')} className="w-full sm:w-44" value={filters.engineer} onChange={(engineer) => setFilter({ engineer })} options={engineerOptions} />
                </div>
            </div>

            {error && <ErrorNotice message={error} onRetry={reload} />}

            <div className="cms-panel overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="cms-table-cards w-full min-w-[900px] text-start text-sm">
                        <thead>
                            <tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)">
                                {sortHeader('name', 'Project')}
                                <th className="px-4 py-4">{tr('common:shared.client')}</th>
                                <th className="px-4 py-4">{tr('projects:ProjectsCom.engineer')}</th>
                                {sortHeader('budget', 'Budget', 'text-end')}
                                {sortHeader('progress', 'Progress')}
                                {sortHeader('status', 'Status')}
                                {canManage && <th className="relative px-4 py-4"><span className="sr-only">{tr('common:shared.actions')}</span></th>}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-(--cms-line)">
                            {data.projects.map((row) => (
                                <tr key={row.id} onClick={() => !filters.deleted && navigate(rolePath(`/projects/${row.id}`))} className={`${filters.deleted ? 'opacity-70' : 'cursor-pointer'} transition-colors duration-200 hover:bg-(--cms-subtle)`}>
                                    <td data-label={tr('common:more.tf6f4da8d')} className="px-4 py-4">
                                        <a href={rolePath(`/projects/${row.id}`)} onClick={(e) => { e.preventDefault(); e.stopPropagation(); navigate(rolePath(`/projects/${row.id}`)); }} className="font-bold text-(--cms-ink) hover:text-(--cms-accent-text)">{row.name}</a>
                                        <p className="mt-0.5 flex items-center gap-1 text-xs font-medium text-(--cms-muted)"><FiMapPin size={10} /> {row.location || '—'}</p>
                                    </td>
                                    <td data-label={tr('common:more.t1bdd79b1')} className="px-4 py-4 font-medium text-(--cms-ink-2)">{row.client_name || '—'}</td>
                                    <td data-label={tr('common:more.t05fc94b0')} className="px-4 py-4 font-medium text-(--cms-ink-2)">{row.site_engineer_name || '—'}</td>
                                    <td data-label={tr('common:more.t7aeba4cd')} className="px-4 py-4 text-end font-bold tabular-nums text-(--cms-ink)">{formatINR(row.budget)}</td>
                                    <td data-label={tr('common:more.t1b90271d')} className="px-4 py-4">
                                        <div className="flex items-center gap-3">
                                            <ProgressBar value={row.overall_progress} className="w-24" />
                                            <span className="text-xs font-bold tabular-nums text-(--cms-muted)">{formatPercent(row.overall_progress)}</span>
                                        </div>
                                    </td>
                                    <td data-label={tr('common:more.tbae7d5be')} className="px-4 py-4">
                                        <span className={projectStatusClass(row.status)}>{tv(row.status)}</span>
                                        {row.has_issues && <span className="ms-2 text-xs font-semibold text-(--cms-danger)">{tr('projects:ProjectsCom.issues')}</span>}
                                    </td>
                                    {canManage && (
                                        <td data-label={tr('common:more.tc3cd636a')} className="px-4 py-4">
                                            {filters.deleted ? <button type="button" onClick={(e) => { e.stopPropagation(); restore(row); }} className="text-xs font-semibold text-(--cms-accent-text) hover:underline">{tr('projects:ProjectsCom.restore')}</button> : <button type="button" aria-label={tr('common:shared.delete2', { name: row.name })} onClick={(e) => { e.stopPropagation(); setDeleteError(''); setToDelete(row); }} className="flex h-8 w-8 items-center justify-center rounded border border-(--cms-line) text-(--cms-muted) hover:text-(--cms-danger)"><FiTrash2 size={14} /></button>}
                                        </td>
                                    )}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                {loading && <p className="px-4 py-6 text-center text-[13px] font-medium text-(--cms-muted)" role="status">{tr('projects:ProjectsCom.loadingProjects')}</p>}
                {!loading && !error && data.projects.length === 0 && (
                    <p className="px-4 py-10 text-center text-[13px] font-medium text-(--cms-muted)">{filtered ? tr('projects:ProjectsCom.noProjectsMatchTheseFilters') : tr('projects:ProjectsCom.noProjectsYet')}</p>
                )}
            </div>

            {data.total > PAGE_SIZE && (
                <div className="flex items-center justify-between text-xs font-semibold text-(--cms-muted)">
                    <span>{tr('projects:ProjectsCom.pageOfProjects', { page, totalPages, total: data.total })}</span>
                    <div className="flex gap-2">
                        <Button text={tr('common:shared.previous')} variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)} />
                        <Button text={tr('common:shared.next')} variant="secondary" disabled={page >= totalPages} onClick={() => setPage(page + 1)} />
                    </div>
                </div>
            )}

            {toDelete && (
                <ConfirmDialog id="project-delete-title" title={tr('projects:ProjectsCom.deleteProject')} confirmText={tr('common:more.taf1456f2')} busy={deleting} error={deleteError} onConfirm={confirmDelete} onCancel={() => setToDelete(null)}>
                    <p><strong>{toDelete.name}</strong> {tr('projects:ProjectsCom.willBeRemovedFromThe')}</p>
                </ConfirmDialog>
            )}
        </div>
    );
};

export default ProjectsCom;
