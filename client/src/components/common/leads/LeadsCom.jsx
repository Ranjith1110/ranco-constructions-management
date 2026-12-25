import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { FiList, FiSearch, FiTrello } from 'react-icons/fi';
import Button from '../Button';
import { useDialogDismiss } from '../useDialogDismiss';
import { useAuth } from '../auth/useAuth';
import { useRolePath } from '../roleContext';
import ImportLeadsDialog from './ImportLeadsDialog';
import LeadBoard from './LeadBoard';
import { DeleteDialog } from './LeadDialogs';
import LeadList from './LeadList';
import LeadStatistics from './LeadStatistics';
import LeadToast from './LeadToast';
import WebFormDialog from './WebFormDialog';
import { leadApi } from './leadApi';
import { PRIORITIES, SOURCES } from './leadConstants';
import { useDebounced, useLeadToast } from './leadHooks';
import { useLeadStageFlow } from './useLeadStageFlow';
import { saveBlob } from './downloadBlob';
import { usePermissions } from '../permissions/permissionContext';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const selectClasses = 'cms-panel appearance-none px-3 py-2 text-[13px] font-medium text-(--cms-ink-2) outline-none transition-all hover:bg-(--cms-subtle) focus:border-primary';
const BOARD_LIMIT = 500;
const LIST_LIMIT = 25;

const emptyData = { leads: [], stage_totals: {}, pagination: { page: 1, limit: LIST_LIMIT, total: 0, pages: 1 } };

// Moves a lead between stages inside already-loaded data so the board reacts instantly; the server answer replaces it.
function moveLocally(data, leadId, target) {
    const lead = data.leads.find((item) => item.id === leadId);
    if (!lead || lead.stage === target) return data;
    const totals = { ...data.stage_totals };
    const take = (stage, sign) => {
        const current = totals[stage] ?? { count: 0, budget: 0 };
        totals[stage] = { count: Math.max(0, current.count + sign), budget: Math.max(0, current.budget + sign * (Number(lead.budget) || 0)) };
    };
    take(lead.stage, -1);
    take(target, 1);
    return { ...data, stage_totals: totals, leads: data.leads.map((item) => (item.id === leadId ? { ...item, stage: target } : item)) };
}

const LeadsCom = () => {
    useLanguage();
    const navigate = useNavigate();
    const location = useLocation();
    const rolePath = useRolePath();
    const { user: currentUser } = useAuth();
    const [params, setParams] = useSearchParams();
    const view = params.get('view') === 'list' ? 'list' : 'board';
    const { toast, notify } = useLeadToast();

    const [search, setSearch] = useState('');
    const [source, setSource] = useState('');
    const [owner, setOwner] = useState('');
    const [sort, setSort] = useState('created_at');
    const [order, setOrder] = useState('desc');
    const [page, setPage] = useState(1);
    const debouncedSearch = useDebounced(search.trim(), 300);

    const [data, setData] = useState(emptyData);
    const [statistics, setStatistics] = useState(null);
    const [options, setOptions] = useState({ sources: SOURCES, priorities: PRIORITIES, owners: [] });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [tick, setTick] = useState(0);
    const [deleting, setDeleting] = useState(null);
    const { can } = usePermissions();
    const [deleteBusy, setDeleteBusy] = useState(false);
    const [deleteError, setDeleteError] = useState('');

    const refresh = useCallback(() => setTick((value) => value + 1), []);

    // Toast handed over by a screen that navigated here (e.g. after deleting a lead).
    const incomingNotice = location.state?.notice;
    useEffect(() => {
        if (incomingNotice) notify(incomingNotice);
    }, [incomingNotice, notify]);

    useEffect(() => {
        const controller = new AbortController();
        leadApi.options(controller.signal).then(setOptions).catch(() => {});
        return () => controller.abort();
    }, []);

    const query = useMemo(() => ({
        search: debouncedSearch,
        source,
        owner,
        sort: view === 'board' ? 'created_at' : sort,
        order: view === 'board' ? 'desc' : order,
        page: view === 'board' ? 1 : page,
        limit: view === 'board' ? BOARD_LIMIT : LIST_LIMIT,
    }), [debouncedSearch, source, owner, sort, order, page, view]);

    useEffect(() => {
        const controller = new AbortController();
        (async () => {
            try {
                const [list, stats] = await Promise.all([leadApi.list(query, controller.signal), leadApi.statistics(controller.signal)]);
                setData(list);
                setStatistics(stats.statistics);
                setError('');
            } catch (failure) {
                if (failure.name !== 'AbortError') setError(failure.message);
            } finally {
                if (!controller.signal.aborted) setLoading(false);
            }
        })();
        return () => controller.abort();
    }, [query, tick]);

    const flow = useLeadStageFlow({ notify, onUpdated: refresh });

    // A move from the board/list: show it at once when it is a plain stage change, and put the card back if it fails.
    const moveLead = (lead, target) => {
        const snapshot = data;
        flow.requestStage(lead, target, {
            start: () => setData((current) => moveLocally(current, lead.id, target)),
            fail: () => setData(snapshot),
        });
    };

    const changeView = (next) => setParams((current) => { const copy = new URLSearchParams(current); copy.set('view', next); return copy; }, { replace: true });
    const sortBy = (key) => {
        if (key === sort) setOrder((value) => (value === 'asc' ? 'desc' : 'asc'));
        else { setSort(key); setOrder('asc'); }
        setPage(1);
    };
    const filtersActive = Boolean(debouncedSearch || source || owner);

    const confirmDelete = async () => {
        setDeleteBusy(true);
        setDeleteError('');
        try {
            await leadApi.remove(deleting.id);
            notify(`${deleting.name} deleted.`);
            setDeleting(null);
            refresh();
        } catch (failure) {
            setDeleteError(failure.message);
        } finally {
            setDeleteBusy(false);
        }
    };

    // Export the leads that match the filters currently applied (search, source, owner; the board exports every stage).
    const [exporting, setExporting] = useState(false);
    const exportLeads = async () => {
        if (exporting) return;
        setExporting(true);
        try {
            const blob = await leadApi.exportBlob({ search: debouncedSearch, source, owner, sort: view === 'list' ? sort : 'created_at', order: view === 'list' ? order : 'desc' });
            saveBlob(blob, `leads-${new Date().toISOString().slice(0, 10)}.csv`);
            notify(tr('leads:LeadsCom.leadsExported'));
        } catch (failure) {
            notify(tr('leads:LeadsCom.exportFailed', { message: failure.message }), 'error');
        } finally {
            setExporting(false);
        }
    };

    // Web form dialog (public enquiry link) and the CSV import dialog
    const [isWebFormModalOpen, setIsWebFormModalOpen] = useState(false);
    useDialogDismiss(isWebFormModalOpen, () => setIsWebFormModalOpen(false));
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    useDialogDismiss(isImportModalOpen, () => setIsImportModalOpen(false));

    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />

            {/* 1. HEADER */}
            <div className="cms-feature-header flex shrink-0 flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                    <h1 className="mt-1 text-(--cms-ink)">{tr('common:shared.leads')}</h1>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-4 sm:mt-0">
                    <Button text={tr('leads:LeadsCom.webForm')} variant="secondary" icon="FiGlobe" onClick={() => setIsWebFormModalOpen(true)} />
                    {can('leads.import') && <Button text={tr('common:shared.import')} variant="secondary" icon="FiUploadCloud" onClick={() => setIsImportModalOpen(true)} />}
                    {can('leads.export') && <Button text={exporting ? tr('leads:LeadsCom.exporting') : tr('common:shared.export')} variant="secondary" icon="FiDownload" disabled={exporting} onClick={exportLeads} />}
                    {can('leads.create') && <Button text={tr('leads:LeadsCom.addLead')} variant="primary" icon="FiPlus" onClick={() => navigate(rolePath('/leads/add'))} />}
                </div>
            </div>

            {/* 2. KPI CARDS */}
            <LeadStatistics statistics={statistics} />

            {/* 3. FILTERS & VIEW SWITCH */}
            <div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
                    <div className="cms-surface group relative flex items-center rounded-lg border border-(--cms-line) px-3 py-2 shadow-sm transition-all duration-200 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 sm:w-72">
                        <FiSearch size={16} className="shrink-0 text-(--cms-muted) group-focus-within:text-primary" />
                        <input
                            type="search"
                            value={search}
                            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                            aria-label={tr('leads:LeadsCom.searchLeads')}
                            placeholder={tr('leads:LeadsCom.searchNamePhonePlace')}
                            className="ms-2 w-full bg-transparent text-[13px] font-medium text-(--cms-ink-2) outline-none placeholder:font-normal placeholder:text-(--cms-faint) dark:placeholder:text-(--cms-muted)"
                        />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <select aria-label={tr('leads:LeadsCom.filterBySource')} value={source} onChange={(e) => { setSource(e.target.value); setPage(1); }} className={selectClasses}>
                            <option value="">{tr('common:shared.allSources')}</option>
                            {options.sources.map((item) => <option key={item} value={item}>{tv(item)}</option>)}
                        </select>
                        <select aria-label={tr('leads:LeadsCom.filterByOwner')} value={owner} onChange={(e) => { setOwner(e.target.value); setPage(1); }} className={selectClasses}>
                            <option value="">{tr('leads:LeadsCom.everyone')}</option>
                            <option value="unassigned">{tr('common:shared.unassigned')}</option>
                            {options.owners.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                        </select>
                    </div>
                </div>

                <div className="cms-panel flex shrink-0 items-center overflow-hidden">
                    <button type="button" aria-pressed={view === 'board'} onClick={() => changeView('board')} className={`flex items-center gap-2 px-4 py-2 text-xs font-semibold transition-colors ${view === 'board' ? 'bg-(--cms-brand-fill) text-(--cms-on-brand)' : 'text-(--cms-muted) hover:bg-(--cms-subtle)'}`}>
                        <FiTrello size={14} /> {tr('leads:LeadsCom.board')}
                    </button>
                    <button type="button" aria-pressed={view === 'list'} onClick={() => changeView('list')} className={`flex items-center gap-2 border-s border-(--cms-line) px-4 py-2 text-xs font-semibold transition-colors ${view === 'list' ? 'bg-(--cms-brand-fill) text-(--cms-on-brand)' : 'text-(--cms-muted) hover:bg-(--cms-subtle)'}`}>
                        <FiList size={14} /> {tr('leads:LeadsCom.list')}
                    </button>
                </div>
            </div>

            {/* 4. MAIN VIEW */}
            <div className="mt-2 w-full flex-1 overflow-hidden">
                {loading && <p className="py-12 text-center text-[13px] text-(--cms-muted)">{tr('leads:LeadsCom.loadingLeads')}</p>}

                {!loading && error && (
                    <div className="cms-panel flex flex-col items-center gap-3 py-10 text-center" role="alert">
                        <p className="text-[13px] font-medium text-(--cms-danger)">{error}</p>
                        <Button text={tr('common:shared.tryAgain')} variant="secondary" onClick={refresh} />
                    </div>
                )}

                {!loading && !error && data.pagination.total === 0 && (
                    <div className="cms-panel flex flex-col items-center gap-3 py-10 text-center">
                        <p className="text-[13px] font-medium text-(--cms-muted)">{filtersActive ? tr('leads:LeadsCom.noLeadsMatchYourSearch') : tr('leads:LeadsCom.noLeadsYetAddYour')}</p>
                        {!filtersActive && can('leads.create') && <Button text={tr('leads:LeadsCom.addLead')} variant="primary" icon="FiPlus" onClick={() => navigate(rolePath('/leads/add'))} />}
                    </div>
                )}

                {!loading && !error && data.pagination.total > 0 && view === 'board' && (
                    <LeadBoard leads={data.leads} stageTotals={data.stage_totals} busyId={flow.busyId} onMove={moveLead} />
                )}

                {!loading && !error && data.pagination.total > 0 && view === 'list' && (
                    <LeadList
                        leads={data.leads}
                        pagination={data.pagination}
                        sort={sort}
                        order={order}
                        onSort={sortBy}
                        onPage={setPage}
                        busyId={flow.busyId}
                        onMove={moveLead}
                        onEdit={(lead) => navigate(rolePath(`/leads/${lead.id}/edit`))}
                        onDelete={(lead) => { setDeleteError(''); setDeleting(lead); }}
                    />
                )}
            </div>

            {flow.dialog}
            {deleting && <DeleteDialog lead={deleting} busy={deleteBusy} error={deleteError} onConfirm={confirmDelete} onCancel={() => !deleteBusy && setDeleting(null)} />}

            {/* MODALS */}

            {/* 1. WEB ENQUIRY FORM */}
            {isWebFormModalOpen && <WebFormDialog canEdit={['admin', 'project_manager'].includes(currentUser?.role)} onClose={() => setIsWebFormModalOpen(false)} />}

            {/* 2. IMPORT LEADS (CSV, preview then confirm) */}
            {isImportModalOpen && <ImportLeadsDialog onClose={() => setIsImportModalOpen(false)} onImported={(count) => { refresh(); notify(tr('leads:msg.imported', { count })); }} />}

        </div>
    );
};

export default LeadsCom;
