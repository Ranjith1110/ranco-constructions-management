import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiArchive, FiFileText, FiSearch, FiTrash2 } from 'react-icons/fi';
import Button from '../Button';
import { PersonaLine, PersonaSuffix } from '../RolePersona';
import { useRolePath } from '../roleContext';
import { useDebounced, useLeadToast } from '../leads/leadHooks';
import LeadToast from '../leads/LeadToast';
import { useResource, useSubmit } from '../projects/projectHooks';
import { Badge, ConfirmDialog, EmptyPanel, ErrorNotice, FilterSelect } from '../projects/projectUi';
import { estimateApi } from './estimateApi';
import { INR, STATUS_OPTIONS, cap, statusTone } from './estimateFormat';
import CategoriesDialog from './CategoriesDialog';
import { usePermissions } from '../permissions/permissionContext';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const Skeleton = () => {
    useLanguage();
    return <div className="space-y-2 p-4" aria-busy="true">{[0, 1, 2, 3].map((i) => <div key={i} className="h-9 animate-pulse rounded bg-(--cms-hover)" />)}</div>;
};

// Estimates list: every row, filter and total comes from /api/estimates (PostgreSQL). No sample records exist in the client.
const EstimatesCom = () => {
    useLanguage();
    const { can } = usePermissions();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { toast, notify } = useLeadToast();
    const [search, setSearch] = useState(''); const q = useDebounced(search);
    const [f, setF] = useState({ client_id: '', category_id: '', status: '', from: '', to: '', sort: 'date', dir: 'desc', archived: false });
    const [page, setPage] = useState(1);
    const [dialog, setDialog] = useState(null);
    const set = (k) => (v) => { setF((c) => ({ ...c, [k]: v })); setPage(1); };
    const opts = useResource((signal) => estimateApi.options(signal), []);
    const { data, error, loading, reload } = useResource((signal) => estimateApi.list({ search: q, ...f, archived: f.archived ? 1 : undefined, page, limit: 10 }, signal), [q, f, page]);
    const act = useSubmit(() => { setDialog(null); reload(); });
    const rows = data?.estimates ?? [];
    const filtered = Boolean(q || f.client_id || f.category_id || f.status || f.from || f.to);

    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />
            <div className="cms-feature-header flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                    <p className="flex items-center gap-2 text-xs font-semibold text-(--cms-muted)"><FiFileText size={12} /> {tr('common:shared.preConstruction')}<PersonaSuffix /></p>
                    <h1 className="mt-1 text-(--cms-ink)">{tr('estimates:EstimatesCom.estimates')}</h1>
                    <PersonaLine className="mt-1 text-xs font-medium text-(--cms-muted)" />
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button text={tr('estimates:EstimatesCom.setupLibrary')} variant="secondary" onClick={() => navigate(rolePath('/estimates/library'))} />
                    <Button text={tr('common:shared.categories')} variant="secondary" onClick={() => setDialog({ type: 'categories' })} />
                    {(data?.can_edit && can('estimates.manage')) && <Button text={tr('estimates:EstimatesCom.createEstimate')} onClick={() => navigate(rolePath('/estimates/create'))} />}
                </div>
            </div>

            <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
                <label className="cms-field-control sm:col-span-2"><FiSearch size={14} className="shrink-0 text-(--cms-muted)" aria-hidden="true" /><input aria-label={tr('estimates:EstimatesCom.searchEstimates')} placeholder={tr('estimates:EstimatesCom.searchEstimateProjectOrClient')} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="min-w-0 flex-1 bg-transparent text-[13px] outline-none" /></label>
                <FilterSelect ariaLabel={tr('common:more.t1bdd79b1')} value={f.client_id} onChange={set('client_id')} options={[{ value: '', label: tr('estimates:EstimatesCom.allClients') }, ...(opts.data?.clients ?? []).map((c) => ({ value: String(c.id), label: c.name }))]} />
                <FilterSelect ariaLabel={tr('common:more.ta3c686e7')} value={f.category_id} onChange={set('category_id')} options={[{ value: '', label: tr('common:shared.allCategories') }, ...(opts.data?.categories ?? []).map((c) => ({ value: String(c.id), label: c.name }))]} />
                <FilterSelect ariaLabel={tr('common:more.tbae7d5be')} value={f.status} onChange={set('status')} options={[{ value: '', label: tr('common:shared.allStatuses') }, ...STATUS_OPTIONS]} />
                <FilterSelect ariaLabel={tr('common:more.tadc4e96a')} value={`${f.sort}:${f.dir}`} onChange={(v) => { const [sort, dir] = v.split(':'); setF((c) => ({ ...c, sort, dir })); }} options={[{ value: 'date:desc', label: tr('estimates:EstimatesCom.newestFirst') }, { value: 'date:asc', label: tr('estimates:EstimatesCom.oldestFirst') }, { value: 'total:desc', label: tr('estimates:EstimatesCom.highestValue') }, { value: 'project:asc', label: tr('estimates:EstimatesCom.projectAZ') }, { value: 'client:asc', label: tr('estimates:EstimatesCom.clientAZ') }]} />
                <label className="flex items-center gap-2 text-xs text-(--cms-muted)">{tr('common:shared.from')} <input type="date" aria-label={tr('common:shared.fromDate')} value={f.from} onChange={(e) => set('from')(e.target.value)} className="cms-panel px-2 py-1.5 text-[13px]" /></label>
                <label className="flex items-center gap-2 text-xs text-(--cms-muted)">{tr('common:shared.to')} <input type="date" aria-label={tr('common:shared.toDate')} value={f.to} onChange={(e) => set('to')(e.target.value)} className="cms-panel px-2 py-1.5 text-[13px]" /></label>
                <label className="flex items-center gap-2 text-xs text-(--cms-muted)"><input type="checkbox" checked={f.archived} onChange={(e) => set('archived')(e.target.checked)} /> {tr('estimates:EstimatesCom.showArchived')}</label>
            </div>

            {error ? <ErrorNotice message={error} onRetry={reload} /> : (
                <div className="cms-panel overflow-hidden">
                    {loading && !data ? <Skeleton /> : rows.length === 0 ? (
                        <EmptyPanel title={filtered ? tr('estimates:EstimatesCom.noEstimatesMatchTheseFilters') : tr('estimates:EstimatesCom.noEstimatesYet')}>{filtered ? tr('estimates:EstimatesCom.tryClearingTheFilters') : tr('estimates:EstimatesCom.createTheFirstEstimateFor')}</EmptyPanel>
                    ) : (
                        <div className="overflow-x-auto"><table className="cms-table-cards w-full min-w-[980px] text-start text-sm">
                            <thead><tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)"><th className="px-4 py-3">{tr('estimates:EstimatesCom.estimate')}</th><th className="px-4 py-3">{tr('common:shared.client')}</th><th className="px-4 py-3">{tr('common:shared.project')}</th><th className="px-4 py-3">{tr('common:shared.category')}</th><th className="px-4 py-3">{tr('common:shared.date')}</th><th className="px-4 py-3 text-end">{tr('estimates:EstimatesCom.value')}</th><th className="px-4 py-3">{tr('common:shared.status')}</th><th className="px-4 py-3">{tr('estimates:EstimatesCom.links')}</th><th className="px-4 py-3 text-end">{tr('common:shared.actions')}</th></tr></thead>
                            <tbody>{rows.map((r) => (
                                <tr key={r.id} className="border-b border-(--cms-line) last:border-0">
                                    <td className="px-4 py-3"><button type="button" className="font-semibold text-primary hover:underline" onClick={() => navigate(rolePath(`/estimates/${r.id}/boq`))}>{r.estimate_no}</button></td>
                                    <td className="px-4 py-3">{r.client_name}</td><td className="px-4 py-3 font-semibold text-(--cms-ink)">{r.project_name}</td><td className="px-4 py-3">{r.category_name ?? '—'}</td><td className="px-4 py-3">{r.estimate_date}</td>
                                    <td className="px-4 py-3 text-end tabular-nums">{INR(r.grand_total)}</td><td className="px-4 py-3"><Badge tone={statusTone(r.status)}>{tv(cap(r.status))}</Badge></td>
                                    <td className="px-4 py-3"><div className="flex flex-col items-start gap-1 text-xs">
                                        <button type="button" className="text-primary hover:underline" onClick={() => navigate(rolePath(`/estimates/${r.id}/boq`))}>BOQ ({r.item_count})</button>
                                        {r.project_id && <button type="button" className="text-primary hover:underline" onClick={() => navigate(rolePath(`/projects/${r.project_id}`))}>{tr('common:shared.project')}</button>}
                                        {r.status === 'converted' && r.project_id && <button type="button" className="text-primary hover:underline" onClick={() => navigate(rolePath(`/projects/${r.project_id}/boq-tracker`))}>{tr('estimates:EstimatesCom.tracker')}</button>}
                                    </div></td>
                                    <td className="px-4 py-3"><div className="flex justify-end gap-2">
                                        {(data.can_edit && can('estimates.manage')) && <button type="button" aria-label={`${r.archived_at ? tr('common:more.t3cbe6d6b') : tr('common:more.t2621c6fd')} ${r.estimate_no}`} className="text-(--cms-muted) hover:text-(--cms-ink)" onClick={() => setDialog({ type: 'archive', row: r })}><FiArchive size={16} /></button>}
                                        {(data.can_edit && can('estimates.manage')) && r.status === 'draft' && <button type="button" aria-label={tr('estimates:EstimatesCom.delete', { estimate_no: r.estimate_no })} className="text-(--cms-muted) hover:text-(--cms-danger)" onClick={() => setDialog({ type: 'delete', row: r })}><FiTrash2 size={16} /></button>}
                                    </div></td>
                                </tr>))}</tbody>
                        </table></div>
                    )}
                    {data?.pagination?.pages > 1 && (
                        <div className="flex items-center justify-between gap-3 border-t border-(--cms-line) px-4 py-3 text-[13px] text-(--cms-muted)"><span>{tr('estimates:EstimatesCom.pageOfEstimates', { page: data.pagination.page, pages: data.pagination.pages, total: data.pagination.total })}</span>
                            <div className="flex gap-2"><Button text={tr('common:shared.previous')} variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)} /><Button text={tr('common:shared.next')} variant="secondary" disabled={page >= data.pagination.pages} onClick={() => setPage(page + 1)} /></div></div>
                    )}
                </div>
            )}

            {dialog?.type === 'categories' && <CategoriesDialog onClose={() => { setDialog(null); opts.reload(); }} notify={notify} />}
            {dialog?.type === 'archive' && (
                <ConfirmDialog id="est-archive" title={dialog.row.archived_at ? tr('estimates:EstimatesCom.restoreEstimate') : tr('estimates:EstimatesCom.archiveEstimate')} confirmText={dialog.row.archived_at ? tr('common:more.t3cbe6d6b') : tr('common:more.t2621c6fd')} busy={act.busy} error={act.error} onCancel={() => setDialog(null)} onConfirm={() => act.run(async () => { await estimateApi.archive(dialog.row.id, Boolean(dialog.row.archived_at)); notify(tr('estimates:EstimatesCom.estimateUpdated')); })}>
                    <p>{dialog.row.archived_at ? tr('estimates:EstimatesCom.theEstimateReturnsToThe') : tr('estimates:EstimatesCom.archivedEstimatesAreHiddenFrom')}</p>
                </ConfirmDialog>
            )}
            {dialog?.type === 'delete' && (
                <ConfirmDialog id="est-delete" title={tr('estimates:EstimatesCom.deleteDraftEstimate')} confirmText={tr('common:more.tf6fdbe48')} busy={act.busy} error={act.error} onCancel={() => setDialog(null)} onConfirm={() => act.run(async () => { await estimateApi.remove(dialog.row.id); notify(tr('estimates:EstimatesCom.draftDeleted')); })}>
                    <p>{tr('estimates:EstimatesCom.permanentlyDelete')} <strong>{dialog.row.estimate_no}</strong>{tr('estimates:EstimatesCom.onlyDraftsThatWereNever')}</p>
                </ConfirmDialog>
            )}
        </div>
    );
};

export default EstimatesCom;
