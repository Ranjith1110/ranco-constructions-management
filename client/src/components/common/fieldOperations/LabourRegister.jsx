import { useUrlSearch } from '../search/useUrlSearch';
import { useState } from 'react';
import Button from '../Button';
import { useDebounced } from '../leads/leadHooks';
import { useResource } from '../projects/projectHooks';
import { Badge, EmptyPanel, ErrorNotice, FilterSelect } from '../projects/projectUi';
import { fieldApi, inr } from './fieldApi';
import { usePermissions } from '../permissions/permissionContext';

const PAGE = 15;

const Rows = ({ params, page, onPage, refresh, onEdit, onAssign }) => {
    const { can } = usePermissions();
    const { data, error, loading, reload } = useResource((signal) => fieldApi.register({ ...params, page, limit: PAGE }, signal), [refresh]);
    if (error && !data) return <ErrorNotice message={error} onRetry={reload} />;
    if (loading && !data) return <div className="cms-panel h-32 animate-pulse" aria-busy="true" />;
    if (data.workers.length === 0) return <EmptyPanel title="No labour found">{Object.values(params).some(Boolean) ? 'Nothing matches these filters.' : 'The labour register is empty. Use Add Labour to register your first worker.'}</EmptyPanel>;
    const pages = Math.ceil(data.total / PAGE);
    return (
        <div className="cms-panel overflow-hidden">
            <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-[13px]">
                <thead><tr className="border-b border-(--cms-line) text-xs text-(--cms-muted)"><th className="px-3 py-2">Worker</th><th className="px-2">Category</th><th className="px-2">Phone</th><th className="px-2">Assigned projects</th><th className="px-2">Status</th><th className="px-3 text-right">Actions</th></tr></thead>
                <tbody>{data.workers.map((w) => (
                    <tr key={w.id} className="border-b border-(--cms-line) align-top last:border-0">
                        <td className="px-3 py-2 font-semibold text-(--cms-ink)">{w.name}</td>
                        <td className="px-2 py-2">{w.category_name ? `${w.category_name}${w.category_active === false ? ' (inactive)' : ''}` : '—'}</td>
                        <td className="px-2 py-2">{w.phone ?? '—'}</td>
                        <td className="px-2 py-2">{w.projects.length === 0 ? <span className="text-(--cms-muted)">Not assigned</span> : <ul className="space-y-0.5">{w.projects.map((p) => <li key={p.assignment_id}>{p.project_name}{p.daily_wage !== undefined && p.daily_wage !== null ? <span className="text-(--cms-muted)"> · {inr(p.daily_wage)}/day</span> : ''}</li>)}</ul>}</td>
                        <td className="px-2 py-2"><Badge tone={w.status === 'active' ? 'success' : 'neutral'}>{w.status === 'active' ? 'Active' : 'Inactive'}</Badge></td>
                        <td className="px-3 py-2 text-right">{(data.can_manage && can('labour.manage')) ? <div className="flex justify-end gap-3 text-xs"><button type="button" className="text-primary hover:underline" onClick={() => onEdit(w)}>Edit</button>{w.status === 'active' && <button type="button" className="text-primary hover:underline" onClick={() => onAssign(w)}>Assign</button>}</div> : <span className="text-xs text-(--cms-muted)">View only</span>}</td>
                    </tr>))}</tbody></table></div>
            {data.total > PAGE && <div className="flex items-center justify-between gap-2 border-t border-(--cms-line) px-3 py-2 text-xs text-(--cms-muted)"><span>Page {page} of {pages} · {data.total} workers</span><div className="flex gap-2"><Button text="Previous" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)} /><Button text="Next" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)} /></div></div>}
        </div>
    );
};

const LabourRegister = ({ projects, categories, refresh, onEdit, onAssign }) => {
    const [f, setF] = useState(() => ({ search: new URLSearchParams(window.location.search).get('q') ?? '', category_id: '', status: '', project_id: '' }));
    useUrlSearch((q) => setF((v) => ({ ...v, search: q })));
    const [page, setPage] = useState(1);
    const search = useDebounced(f.search);
    const set = (k) => (v) => { setF((c) => ({ ...c, [k]: v })); setPage(1); };
    const params = { search: search || undefined, category_id: f.category_id || undefined, status: f.status || undefined, project_id: f.project_id || undefined };
    return (
        <section aria-label="Labour register" className="flex flex-col gap-3">
            <h2 className="text-base font-bold text-(--cms-ink)">Labour register</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <input type="search" aria-label="Search labour" placeholder="Search name, trade, phone or project" value={f.search} onChange={(e) => set('search')(e.target.value)} className="cms-field-control bg-transparent px-3 py-2 text-[13px]" />
                <FilterSelect ariaLabel="Register category" value={f.category_id} onChange={set('category_id')} options={[{ value: '', label: 'All categories' }, ...categories.map((c) => ({ value: String(c.id), label: c.name }))]} />
                <FilterSelect ariaLabel="Register project" value={f.project_id} onChange={set('project_id')} options={[{ value: '', label: 'All projects' }, ...projects.map((p) => ({ value: String(p.id), label: p.name }))]} />
                <FilterSelect ariaLabel="Register status" value={f.status} onChange={set('status')} options={[{ value: '', label: 'Any status' }, { value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} />
            </div>
            <Rows key={JSON.stringify(params) + page + refresh} params={params} page={page} onPage={setPage} refresh={refresh} onEdit={onEdit} onAssign={onAssign} />
        </section>
    );
};

export default LabourRegister;
