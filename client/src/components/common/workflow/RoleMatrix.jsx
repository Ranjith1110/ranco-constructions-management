import { Fragment, useEffect, useState } from 'react';
import { FiSearch } from 'react-icons/fi';
import { workflowApi } from './workflowApi';
import AccessBadge from './AccessBadge';
import { ACCESS_KEYS, ACCESS_LABEL } from './workflowFormat';
import { useDebounced } from '../leads/leadHooks';

const field = 'cms-panel appearance-none px-3 py-2 text-[13px] font-medium text-(--cms-ink-2) outline-none focus:border-primary';

const RoleMatrix = ({ roles, modules, focusRole, companyId }) => {
    const [search, setSearch] = useState('');
    const [module, setModule] = useState('');
    const [role, setRole] = useState('');
    const [access, setAccess] = useState('');
    const [flags, setFlags] = useState({ restricted_only: false, implemented_only: false, missing_only: false, unverified_only: false });
    const [collapsed, setCollapsed] = useState({});
    const [data, setData] = useState(null);
    const [error, setError] = useState('');
    const [loadedKey, setLoadedKey] = useState(null);
    const debounced = useDebounced(search.trim(), 300);
    const requestKey = JSON.stringify([debounced, module, role, access, flags]);
    const loading = loadedKey !== requestKey && !error;

    useEffect(() => {
        const controller = new AbortController();
        const params = { company_id: companyId, search: debounced, module, role, access, ...Object.fromEntries(Object.entries(flags).filter(([, v]) => v)) };
        workflowApi.matrix(params, controller.signal)
            .then((d) => { setData(d); setError(''); setLoadedKey(requestKey); })
            .catch((e) => { if (e.name !== 'AbortError') { setError(e.message); setLoadedKey(requestKey); } });
        return () => controller.abort();
    }, [debounced, module, role, access, flags, requestKey, companyId]);

    const columns = data?.roles ?? [];
    const setFlag = (key) => setFlags((f) => ({ ...f, [key]: !f[key] }));

    return (
        <div className="flex w-full min-w-0 max-w-full flex-col gap-3">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
                <label className="cms-surface flex items-center rounded-lg border border-(--cms-line) px-3 py-2 shadow-sm focus-within:border-primary lg:w-72">
                    <FiSearch size={16} aria-hidden="true" className="text-(--cms-muted)" />
                    <input type="search" aria-label="Search actions" placeholder="Search actions…" value={search} onChange={(e) => setSearch(e.target.value)} className="ml-2 w-full bg-transparent text-[13px] outline-none" />
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold text-(--cms-muted)">Module<select aria-label="Module" className={field} value={module} onChange={(e) => setModule(e.target.value)}><option value="">All modules</option>{modules.map((m) => <option key={m.key} value={m.key}>{m.name}</option>)}</select></label>
                <label className="flex flex-col gap-1 text-xs font-semibold text-(--cms-muted)">Role<select aria-label="Role" className={field} value={role} onChange={(e) => setRole(e.target.value)}><option value="">All roles</option>{roles.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select></label>
                <label className="flex flex-col gap-1 text-xs font-semibold text-(--cms-muted)">Access status<select aria-label="Access status" className={field} value={access} onChange={(e) => setAccess(e.target.value)}><option value="">Any status</option>{ACCESS_KEYS.map((k) => <option key={k} value={k}>{ACCESS_LABEL[k]}</option>)}</select></label>
            </div>
            <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-(--cms-ink-2)">
                <legend className="sr-only">Quick filters</legend>
                {[['restricted_only', 'Restricted only'], ['implemented_only', 'Implemented only'], ['missing_only', 'Missing functionality'], ['unverified_only', 'Unverified']].map(([k, l]) => (
                    <label key={k} className="inline-flex items-center gap-1.5"><input type="checkbox" checked={flags[k]} onChange={() => setFlag(k)} />{l}</label>
                ))}
            </fieldset>
            {error && <p role="alert" className="text-sm text-(--cms-danger)">{error}</p>}
            {loading && !data && <p className="text-sm text-(--cms-muted)">Loading matrix…</p>}
            {data && data.action_count === 0 && <p className="cms-surface rounded-lg border border-(--cms-line) p-6 text-center text-sm text-(--cms-muted)">No actions match these filters.</p>}
            {data && data.action_count > 0 && (
                <>
                    <p className="text-xs text-(--cms-ink-2)">{data.action_count} actions · {ACCESS_KEYS.filter((k) => data.counts[k] > 0).map((k) => `${ACCESS_LABEL[k]} ${data.counts[k]}`).join(' · ')}</p>
                    <div className={`relative max-h-[70vh] w-full max-w-full overflow-auto rounded-lg border border-(--cms-line) ${loading ? 'opacity-60' : ''}`} data-busy={loading} tabIndex={0} aria-label="Role access matrix">
                        <table className="w-full min-w-[720px] border-collapse text-left text-xs">
                            <thead>
                                <tr>
                                    <th scope="col" className="sticky left-0 top-0 z-20 bg-(--cms-subtle) px-3 py-2 font-semibold">Action</th>
                                    {columns.map((c) => <th key={c.key} scope="col" className={`sticky top-0 z-10 bg-(--cms-subtle) px-3 py-2 text-center font-semibold ${c.key === focusRole ? 'text-primary' : ''}`}>{c.label}</th>)}
                                </tr>
                            </thead>
                            <tbody>
                                {data.groups.map((g) => (
                                    <Fragment key={g.module}>
                                        <tr>
                                            <th colSpan={columns.length + 1} scope="colgroup" className="bg-(--cms-subtle)/60 px-3 py-1.5 text-left">
                                                <button type="button" className="font-semibold text-(--cms-ink)" aria-expanded={!collapsed[g.module]} onClick={() => setCollapsed((c) => ({ ...c, [g.module]: !c[g.module] }))}>{collapsed[g.module] ? '▸' : '▾'} {g.name} <span className="font-normal text-(--cms-muted)">({g.rows.length})</span></button>
                                            </th>
                                        </tr>
                                        {!collapsed[g.module] && g.rows.map((row) => (
                                            <tr key={row.id} className="border-t border-(--cms-line)">
                                                <th scope="row" className="sticky left-0 bg-(--cms-surface) px-3 py-2 font-medium text-(--cms-ink)">{row.label}{row.implementation === 'not_implemented' && <span className="ml-2 text-[11px] font-normal text-(--cms-muted)">no server API</span>}</th>
                                                {columns.map((c) => (
                                                    <td key={c.key} className="px-3 py-2 text-center" title={row.cells[c.key].scope ?? undefined}><AccessBadge access={row.cells[c.key].access} compact /></td>
                                                ))}
                                            </tr>
                                        ))}
                                    </Fragment>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </>
            )}
        </div>
    );
};

export default RoleMatrix;
