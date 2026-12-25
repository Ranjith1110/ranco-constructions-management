import { useUrlSearch } from '../search/useUrlSearch';
import { useState } from 'react';
import Button from '../Button';
import { useDebounced } from '../leads/leadHooks';
import { useResource } from '../projects/projectHooks';
import { Badge, EmptyPanel, ErrorNotice, FilterSelect } from '../projects/projectUi';
import { fieldApi, inr } from './fieldApi';
import { usePermissions } from '../permissions/permissionContext';
import { tr, useLanguage } from '../../../i18n';

const PAGE = 15;

const Rows = ({ params, page, onPage, refresh, onEdit, onAssign }) => {
    useLanguage();
    const { can } = usePermissions();
    const { data, error, loading, reload } = useResource((signal) => fieldApi.register({ ...params, page, limit: PAGE }, signal), [refresh]);
    if (error && !data) return <ErrorNotice message={error} onRetry={reload} />;
    if (loading && !data) return <div className="cms-panel h-32 animate-pulse" aria-busy="true" />;
    if (data.workers.length === 0) return <EmptyPanel title={tr('fieldOperations:LabourRegister.noLabourFound')}>{Object.values(params).some(Boolean) ? tr('fieldOperations:LabourRegister.nothingMatchesTheseFilters') : tr('fieldOperations:LabourRegister.theLabourRegisterIsEmpty')}</EmptyPanel>;
    const pages = Math.ceil(data.total / PAGE);
    return (
        <div className="cms-panel overflow-hidden">
            <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-start text-[13px]">
                <thead><tr className="border-b border-(--cms-line) text-xs text-(--cms-muted)"><th className="px-3 py-2">{tr('common:shared.worker')}</th><th className="px-2">{tr('common:shared.category')}</th><th className="px-2">{tr('common:shared.phone')}</th><th className="px-2">{tr('fieldOperations:LabourRegister.assignedProjects')}</th><th className="px-2">{tr('common:shared.status')}</th><th className="px-3 text-end">{tr('common:shared.actions')}</th></tr></thead>
                <tbody>{data.workers.map((w) => (
                    <tr key={w.id} className="border-b border-(--cms-line) align-top last:border-0">
                        <td className="px-3 py-2 font-semibold text-(--cms-ink)">{w.name}</td>
                        <td className="px-2 py-2">{w.category_name ? `${w.category_name}${w.category_active === false ? ' (inactive)' : ''}` : '—'}</td>
                        <td className="px-2 py-2">{w.phone ?? '—'}</td>
                        <td className="px-2 py-2">{w.projects.length === 0 ? <span className="text-(--cms-muted)">{tr('common:shared.notAssigned')}</span> : <ul className="space-y-0.5">{w.projects.map((p) => <li key={p.assignment_id}>{p.project_name}{p.daily_wage !== undefined && p.daily_wage !== null ? <span className="text-(--cms-muted)"> {tr('fieldOperations:LabourRegister.day', { daily_wage: inr(p.daily_wage) })}</span> : ''}</li>)}</ul>}</td>
                        <td className="px-2 py-2"><Badge tone={w.status === 'active' ? 'success' : 'neutral'}>{w.status === 'active' ? tr('common:shared.active') : tr('common:shared.inactive')}</Badge></td>
                        <td className="px-3 py-2 text-end">{(data.can_manage && can('labour.manage')) ? <div className="flex justify-end gap-3 text-xs"><button type="button" className="text-primary hover:underline" onClick={() => onEdit(w)}>{tr('common:shared.edit')}</button>{w.status === 'active' && <button type="button" className="text-primary hover:underline" onClick={() => onAssign(w)}>{tr('fieldOperations:LabourRegister.assign')}</button>}</div> : <span className="text-xs text-(--cms-muted)">{tr('fieldOperations:LabourRegister.viewOnly')}</span>}</td>
                    </tr>))}</tbody></table></div>
            {data.total > PAGE && <div className="flex items-center justify-between gap-2 border-t border-(--cms-line) px-3 py-2 text-xs text-(--cms-muted)"><span>{tr('fieldOperations:LabourRegister.pageOfWorkers', { page, pages, total: data.total })}</span><div className="flex gap-2"><Button text={tr('common:shared.previous')} variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)} /><Button text={tr('common:shared.next')} variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)} /></div></div>}
        </div>
    );
};

const LabourRegister = ({ projects, categories, refresh, onEdit, onAssign }) => {
    useLanguage();
    const [f, setF] = useState(() => ({ search: new URLSearchParams(window.location.search).get('q') ?? '', category_id: '', status: '', project_id: '' }));
    useUrlSearch((q) => setF((v) => ({ ...v, search: q })));
    const [page, setPage] = useState(1);
    const search = useDebounced(f.search);
    const set = (k) => (v) => { setF((c) => ({ ...c, [k]: v })); setPage(1); };
    const params = { search: search || undefined, category_id: f.category_id || undefined, status: f.status || undefined, project_id: f.project_id || undefined };
    return (
        <section aria-label={tr('fieldOperations:LabourRegister.labourRegister')} className="flex flex-col gap-3">
            <h2 className="text-base font-bold text-(--cms-ink)">{tr('fieldOperations:LabourRegister.labourRegister')}</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <input type="search" aria-label={tr('fieldOperations:LabourRegister.searchLabour')} placeholder={tr('fieldOperations:LabourRegister.searchNameTradePhoneOr')} value={f.search} onChange={(e) => set('search')(e.target.value)} className="cms-field-control bg-transparent px-3 py-2 text-[13px]" />
                <FilterSelect ariaLabel={tr('common:more.t31174629')} value={f.category_id} onChange={set('category_id')} options={[{ value: '', label: tr('common:shared.allCategories') }, ...categories.map((c) => ({ value: String(c.id), label: c.name }))]} />
                <FilterSelect ariaLabel={tr('common:more.t6f5dc169')} value={f.project_id} onChange={set('project_id')} options={[{ value: '', label: tr('common:shared.allProjects') }, ...projects.map((p) => ({ value: String(p.id), label: p.name }))]} />
                <FilterSelect ariaLabel={tr('common:more.t19909e47')} value={f.status} onChange={set('status')} options={[{ value: '', label: tr('common:shared.anyStatus') }, { value: 'active', label: tr('common:shared.active') }, { value: 'inactive', label: tr('common:shared.inactive') }]} />
            </div>
            <Rows key={JSON.stringify(params) + page + refresh} params={params} page={page} onPage={setPage} refresh={refresh} onEdit={onEdit} onAssign={onAssign} />
        </section>
    );
};

export default LabourRegister;
