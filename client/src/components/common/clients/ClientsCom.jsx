import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiArrowRight, FiBriefcase, FiCheckCircle, FiLink, FiSearch, FiTrash2, FiUserPlus, FiUsers } from 'react-icons/fi';
import Button from '../Button';
import Input from '../Input';
import { PersonaLine, PersonaSuffix } from '../RolePersona';
import { useRolePath, useRole } from '../roleContext';
import { useDebounced, useLeadToast } from '../leads/leadHooks';
import LeadToast from '../leads/LeadToast';
import { ErrorNotice, FilterSelect } from '../projects/projectUi';
import { messageOf } from '../projects/projectHooks';
import { formatINR } from '../projects/projectFormat';
import ClientPipelineCom from './ClientPipelineCom';
import DeleteClientDialog from './DeleteClientDialog';
import { clientApi } from './clientApi';
import { CLIENT_STATUSES, ORIGIN_FILTERS, clientLocation, originLabel } from './clientConstants';
import { tr, useLanguage } from '../../../i18n';
import { activeLocale } from '../../../i18n/format';
import { tv } from '../../../i18n/values';

const PAGE_SIZE = 20;

const StatCard = ({ label, value, icon: Icon }) => {
    useLanguage();
    return (
    <div className="cms-panel flex flex-col justify-between p-4">
        <div className="flex items-start justify-between">
            <p className="text-xs font-semibold text-(--cms-muted)">{tv(label)}</p>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-(--cms-subtle) text-(--cms-muted)"><Icon size={16} /></div>
        </div>
        <p className="cms-stat-value mt-3 text-2xl font-bold tracking-tight text-(--cms-ink) tabular-nums">{value}</p>
    </div>
);
};

const ClientsCom = () => {
    useLanguage();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { capabilities } = useRole();

    const [view, setView] = useState('clients');
    const [searchText, setSearchText] = useState('');
    const search = useDebounced(searchText.trim(), 300);
    const [status, setStatus] = useState('');
    const [origin, setOrigin] = useState('');
    const [page, setPage] = useState(1);
    const [stats, setStats] = useState(null);
    const [data, setData] = useState(null);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(true);
    const [reloadTick, setReloadTick] = useState(0);
    const reload = useCallback(() => setReloadTick((tick) => tick + 1), []);
    const [toDelete, setToDelete] = useState(null);
    const { toast, notify } = useLeadToast();

    useEffect(() => {
        const controller = new AbortController();
        clientApi.statistics(controller.signal).then(setStats, () => {});
        return () => controller.abort();
    }, [reloadTick]);

    useEffect(() => {
        const controller = new AbortController();
        clientApi.list({ search, status, origin, page, limit: PAGE_SIZE }, controller.signal).then(
            (result) => { setData(result); setError(''); setLoading(false); },
            (err) => { if (err.name === 'AbortError') return; setError(messageOf(err)); setLoading(false); },
        );
        return () => controller.abort();
    }, [search, status, origin, page, reloadTick]);

    const filtered = Boolean(search || status || origin);
    const clients = data?.clients ?? [];
    const showBilling = clients.some((c) => c.billing);
    const pagination = data?.pagination;
    const open = (id) => navigate(rolePath(`/clients/${id}`));
    const s = stats;
    // Runs after the server confirmed the delete: step back a page if this was the last row of it, then refresh list and statistics.
    // Search and filters are kept. A failed delete never reaches here, so the list is left exactly as it was.
    const afterDelete = async () => {
        if (clients.length === 1 && page > 1) setPage(page - 1);
        reload();
        notify(tr('clients:ClientsCom.clientDeletedSuccessfully'));
    };

    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />
            <div className="cms-feature-header flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                    <p className="flex items-center gap-2 text-xs font-semibold text-(--cms-muted)">{tr('clients:ClientsCom.directory')}<PersonaSuffix /></p>
                    <h1 className="mt-1 text-(--cms-ink)">{tr('clients:ClientsCom.clients')}</h1>
                    <PersonaLine className="mt-1 text-xs font-medium text-(--cms-muted)" />
                </div>
                {capabilities.addClient && (
                    <div className="mt-2 sm:mt-0"><Button text={tr('clients:ClientsCom.addClient')} variant="primary" onClick={() => navigate(rolePath('/clients/add'))} /></div>
                )}
            </div>

            <div role="tablist" aria-label={tr('clients:ClientsCom.clientViews')} className="custom-scrollbar flex overflow-x-auto border-b border-(--cms-line)">
                {[['clients', 'All Clients'], ['pipeline', 'Customer Pipeline']].map(([key, label]) => (
                    <button key={key} type="button" role="tab" aria-selected={view === key} onClick={() => setView(key)} className={`shrink-0 border-b-2 px-5 py-3 text-xs font-semibold transition-colors ${view === key ? 'border-primary text-(--cms-ink) dark:border-(--cms-accent)' : 'border-transparent text-(--cms-muted) hover:text-(--cms-ink)'}`}>{tv(label)}</button>
                ))}
            </div>
            {view === 'pipeline' && <ClientPipelineCom />}
            {view === 'clients' && <>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <StatCard label={tr('clients:ClientsCom.totalClients')} value={s ? s.total : '—'} icon={FiUsers} />
                <StatCard label={tr('clients:ClientsCom.activeClients')} value={s ? s.active : '—'} icon={FiCheckCircle} />
                <StatCard label={tr('clients:ClientsCom.directClients')} value={s ? s.direct : '—'} icon={FiUserPlus} />
                <StatCard label={tr('clients:ClientsCom.leadConverted')} value={s ? s.lead_converted : '—'} icon={FiLink} />
            </div>

            <div className="cms-panel flex flex-col gap-3 p-3 md:flex-row md:items-center">
                <Input className="min-w-0 flex-1" icon={FiSearch} type="search" aria-label={tr('clients:ClientsCom.searchClients')} placeholder={tr('clients:ClientsCom.searchNameCompanyPhoneEmail')} value={searchText} onChange={(e) => { setSearchText(e.target.value); setPage(1); }} />
                <FilterSelect ariaLabel={tr('common:more.tf43653d7')} className="md:w-40" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: '', label: tr('common:shared.allStatuses') }, ...CLIENT_STATUSES.map((v) => ({ value: v, label: v }))]} />
                <FilterSelect ariaLabel={tr('common:more.tdb11bbb7')} className="md:w-48" value={origin} onChange={(v) => { setOrigin(v); setPage(1); }} options={ORIGIN_FILTERS} />
            </div>

            {error && <ErrorNotice message={error} onRetry={() => { setLoading(true); reload(); }} />}

            {!error && (
                <div className="cms-panel overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="cms-table-cards w-full min-w-[1100px] text-start text-sm">
                            <thead>
                                <tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)">
                                    <th className="px-4 py-3">{tr('common:shared.client')}</th>
                                    <th className="px-4 py-3">{tr('common:shared.contact')}</th>
                                    <th className="px-4 py-3">{tr('common:shared.location')}</th>
                                    <th className="px-4 py-3">{tr('common:shared.source')}</th>
                                    <th className="px-4 py-3 text-center">{tr('common:shared.projects')}</th>
                                    {showBilling && <th className="px-4 py-3 text-end">{tr('clients:ClientsCom.invoiced')}</th>}
                                    {showBilling && <th className="px-4 py-3 text-end">{tr('common:shared.outstanding')}</th>}
                                    <th className="px-4 py-3 text-center">{tr('common:shared.status')}</th>
                                    <th className="px-4 py-3">{tr('common:shared.created')}</th>
                                    <th className="relative px-4 py-3 text-end"><span className="sr-only">{tr('common:shared.actions')}</span></th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-(--cms-line)">
                                {clients.map((c) => (
                                    <tr key={c.id} className="transition-colors duration-200 hover:bg-(--cms-subtle)">
                                        <td data-label={tr('common:more.t1bdd79b1')} className="px-4 py-3">
                                            <div className="flex items-center gap-3">
                                                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-(--cms-line) bg-(--cms-subtle) text-(--cms-muted)"><FiBriefcase size={15} /></div>
                                                <div className="flex min-w-0 flex-col">
                                                    <button type="button" onClick={() => open(c.id)} className="truncate text-start font-bold text-(--cms-ink) hover:text-(--cms-accent-text)">{c.name}</button>
                                                    <span className="truncate text-xs font-medium text-(--cms-muted)">{c.company || '—'}</span>
                                                </div>
                                            </div>
                                        </td>
                                        <td data-label={tr('common:more.tb37456c4')} className="px-4 py-3">
                                            <div className="flex min-w-0 flex-col">
                                                <span className="truncate text-[13px] font-medium text-(--cms-ink-2)">{c.email || '—'}</span>
                                                <span className="text-xs font-medium text-(--cms-muted)">{c.phone || '—'}</span>
                                            </div>
                                        </td>
                                        <td data-label={tr('common:more.td219c681')} className="px-4 py-3 text-[13px] font-medium text-(--cms-ink-2)">{clientLocation(c) || '—'}</td>
                                        <td data-label={tr('common:more.t6da13add')} className="px-4 py-3 text-[13px] font-medium text-(--cms-ink-2)">
                                            {originLabel(c.origin)}
                                            {c.origin === 'lead_conversion' && c.lead_source && <span className="block text-xs text-(--cms-muted)">{tr('clients:ClientsCom.from', { lead_source: c.lead_source })}</span>}
                                        </td>
                                        <td data-label={tr('common:more.t53e890d5')} className="px-4 py-3 text-center font-bold tabular-nums text-(--cms-ink-2)">{c.project_count}{c.active_project_count !== null && c.active_project_count !== undefined && <span className="block text-xs font-medium text-(--cms-muted)">{tr('clients:ClientsCom.active', { active_project_count: c.active_project_count })}</span>}</td>
                                        {showBilling && <td data-label={tr('common:more.t4da40d1d')} className="px-4 py-3 text-end text-[13px] font-medium tabular-nums text-(--cms-ink-2)">{formatINR(c.billing?.invoiced ?? 0)}</td>}
                                        {showBilling && <td data-label={tr('common:more.tf8ee57ec')} className="px-4 py-3 text-end text-[13px] font-semibold tabular-nums text-(--cms-ink)">{formatINR(c.billing?.outstanding ?? 0)}</td>}
                                        <td data-label={tr('common:more.tbae7d5be')} className="px-4 py-3 text-center">
                                            <span className="cms-badge" data-tone={c.status === 'Active' ? 'success' : 'neutral'}>{tv(c.status)}</span>
                                        </td>
                                        <td data-label={tr('common:more.taccf40c8')} className="px-4 py-3 text-[13px] font-medium text-(--cms-ink-2)">{new Date(c.created_at).toLocaleDateString(activeLocale('en-IN'), { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                                        <td data-label="" className="px-4 py-3 text-end">
                                            <div className="flex justify-end gap-3">
                                                <button type="button" onClick={() => open(c.id)} className="inline-flex items-center gap-1.5 text-xs font-semibold text-(--cms-muted) transition-colors hover:text-(--cms-accent-text)">{tr('common:shared.view')} <FiArrowRight size={12} className="rtl:-scale-x-100" /></button>
                                                {capabilities.addClient && <button type="button" onClick={() => navigate(rolePath(`/clients/${c.id}/edit`))} className="text-xs font-semibold text-(--cms-muted) transition-colors hover:text-(--cms-accent-text)">{tr('common:shared.edit')}</button>}
                                                {capabilities.deleteClient && <button type="button" aria-label={tr('common:shared.delete2', { name: c.name })} onClick={() => setToDelete(c)} className="inline-flex items-center gap-1.5 text-xs font-semibold text-(--cms-danger) transition-colors hover:opacity-80"><FiTrash2 size={13} /> {tr('common:shared.delete')}</button>}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {loading && <p className="p-6 text-center text-[13px] font-medium text-(--cms-muted)" role="status">{tr('clients:ClientsCom.loadingClients')}</p>}
                    {!loading && clients.length === 0 && (
                        <div className="flex flex-col items-center gap-3 p-8 text-center">
                            <p className="text-[13px] font-medium text-(--cms-muted)">{filtered ? tr('clients:ClientsCom.noClientsMatchYourSearch') : tr('clients:ClientsCom.noClientsYetAddA')}</p>
                            {!filtered && capabilities.addClient && <Button text={tr('clients:ClientsCom.addClient')} variant="primary" onClick={() => navigate(rolePath('/clients/add'))} />}
                        </div>
                    )}
                    {pagination && pagination.total > 0 && (
                        <div className="flex items-center justify-between gap-3 border-t border-(--cms-line) px-4 py-3 text-xs font-medium text-(--cms-muted)">
                            <span>{tr('clients:msg.clients', { count: pagination.total })} · {tr('common:msg.pageOf', { page: pagination.page, pages: pagination.pages })}</span>
                            <div className="flex gap-2">
                                <Button text={tr('common:shared.previous')} variant="secondary" disabled={pagination.page <= 1} onClick={() => setPage(pagination.page - 1)} />
                                <Button text={tr('common:shared.next')} variant="secondary" disabled={pagination.page >= pagination.pages} onClick={() => setPage(pagination.page + 1)} />
                            </div>
                        </div>
                    )}
                </div>
            )}
            </>}
            {toDelete && <DeleteClientDialog client={toDelete} onClose={() => setToDelete(null)} onDeleted={afterDelete} />}
        </div>
    );
};

export default ClientsCom;
