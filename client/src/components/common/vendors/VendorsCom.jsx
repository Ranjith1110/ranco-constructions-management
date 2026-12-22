import { useUrlSearch } from '../search/useUrlSearch';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiEdit2, FiEye, FiSearch, FiTrash2 } from 'react-icons/fi';
import Button from '../Button';
import { PersonaLine, PersonaSuffix } from '../RolePersona';
import { useRolePath } from '../roleContext';
import { useDebounced, useLeadToast } from '../leads/leadHooks';
import LeadToast from '../leads/LeadToast';
import { useResource, useSubmit } from '../projects/projectHooks';
import { Badge, ConfirmDialog, EmptyPanel, ErrorNotice, FilterSelect } from '../projects/projectUi';
import { procurementApi, productApi, vendorApi } from '../procurement/procurementApi';
import { INR, cap, tone } from '../procurement/procurementFormat';
import VendorFormDialog from '../procurement/VendorFormDialog';
import VendorOverviewDialog from '../procurement/VendorOverviewDialog';
import ProductFormDialog from '../procurement/ProductFormDialog';
import { projectApi } from '../projects/projectApi';
import { usePermissions } from '../permissions/permissionContext';

const Pager = ({ p, onPage }) => (p && p.pages > 1 ? (
    <div className="flex items-center justify-between gap-3 border-t border-(--cms-line) px-4 py-3 text-[13px] text-(--cms-muted)">
        <span>Page {p.page} of {p.pages} · {p.total} records</span>
        <div className="flex gap-2"><Button text="Previous" variant="secondary" disabled={p.page <= 1} onClick={() => onPage(p.page - 1)} /><Button text="Next" variant="secondary" disabled={p.page >= p.pages} onClick={() => onPage(p.page + 1)} /></div>
    </div>
) : null);

const SearchBox = ({ value, onChange, label }) => (
    <label className="cms-field-control min-w-0 flex-1 sm:max-w-xs"><FiSearch size={14} className="shrink-0 text-(--cms-muted)" aria-hidden="true" />
        <input aria-label={label} placeholder={label} value={value} onChange={(e) => onChange(e.target.value)} className="min-w-0 flex-1 bg-transparent text-[13px] outline-none" /></label>
);

const Skeleton = () => <div className="space-y-2 p-4" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="h-9 animate-pulse rounded bg-(--cms-hover)" />)}</div>;

// ---------------------------------------------------------------- Vendor Directory
const DirectoryTab = ({ notify }) => {
    const { can } = usePermissions();
    const [search, setSearch] = useState(() => new URLSearchParams(window.location.search).get('q') ?? ''); const q = useDebounced(search);
    useUrlSearch(setSearch);
    const [type, setType] = useState(''); const [status, setStatus] = useState(''); const [page, setPage] = useState(1);
    const [form, setForm] = useState(null); const [view, setView] = useState(null);
    const { data, error, loading, reload } = useResource((signal) => vendorApi.list({ search: q, type, status, active: 'false', page, limit: 10 }, signal), [q, type, status, page]);
    const saved = (v) => { notify(`${v.name} saved`); reload(); };
    const rows = data?.vendors ?? [];
    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <SearchBox value={search} onChange={(x) => { setSearch(x); setPage(1); }} label="Search vendors" />
                <FilterSelect ariaLabel="Vendor type" value={type} onChange={(x) => { setType(x); setPage(1); }} options={[{ value: '', label: 'All types' }, { value: 'supplier', label: 'Supplier' }, { value: 'subcontractor', label: 'Subcontractor' }, { value: 'consultant', label: 'Consultant' }]} className="sm:w-44" />
                <FilterSelect ariaLabel="Vendor status" value={status} onChange={(x) => { setStatus(x); setPage(1); }} options={[{ value: '', label: 'All statuses' }, { value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }, { value: 'blacklisted', label: 'Blacklisted' }]} className="sm:w-44" />
                {can('vendors.manage') && <div className="sm:ml-auto"><Button text="Add vendor" onClick={() => setForm({})} /></div>}
            </div>
            {error && <ErrorNotice message={error} onRetry={reload} />}
            {!error && (
                <div className="cms-panel overflow-hidden">
                    {loading && !data ? <Skeleton /> : rows.length === 0 ? (
                        <EmptyPanel title={q || type || status ? 'No vendors match these filters' : 'No vendors yet'}>{q || type || status ? 'Try clearing the filters.' : 'Add your first supplier, subcontractor or consultant.'}</EmptyPanel>
                    ) : (
                        <div className="overflow-x-auto"><table className="cms-table-cards w-full min-w-[860px] text-left text-sm">
                            <thead><tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)"><th className="px-4 py-3">Vendor</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Trade</th><th className="px-4 py-3">Contact</th><th className="px-4 py-3">Insurance</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Actions</th></tr></thead>
                            <tbody>{rows.map((v) => (
                                <tr key={v.id} className="border-b border-(--cms-line) last:border-0">
                                    <td className="px-4 py-3 font-semibold text-(--cms-ink)">{v.name}</td>
                                    <td className="px-4 py-3">{cap(v.vendor_type)}</td>
                                    <td className="px-4 py-3">{v.trade || '—'}</td>
                                    <td className="px-4 py-3">{v.contact_person || v.email || '—'}</td>
                                    <td className="px-4 py-3"><Badge tone={tone(v.insurance_status)}>{cap(v.insurance_status)}</Badge></td>
                                    <td className="px-4 py-3"><Badge tone={tone(v.status)}>{cap(v.status)}</Badge></td>
                                    <td className="px-4 py-3"><div className="flex justify-end gap-2">
                                        <button type="button" aria-label={`View ${v.name}`} className="text-(--cms-muted) hover:text-(--cms-ink)" onClick={() => setView(v.id)}><FiEye size={16} /></button>
                                        {data.can_edit !== false && can('vendors.manage') && <button type="button" aria-label={`Edit ${v.name}`} className="text-(--cms-muted) hover:text-(--cms-ink)" onClick={() => setForm(v)}><FiEdit2 size={16} /></button>}
                                    </div></td>
                                </tr>))}</tbody>
                        </table></div>
                    )}
                    <Pager p={data?.pagination} onPage={setPage} />
                </div>
            )}
            {form && <VendorFormDialog vendor={form.id ? form : null} onClose={() => setForm(null)} onSaved={saved} />}
            {view && <VendorOverviewDialog vendorId={view} onClose={() => setView(null)} onEdit={(v) => { setView(null); setForm(v); }} onChanged={reload} />}
        </div>
    );
};

// ---------------------------------------------------------------- Global Product Catalog
const ProductsTab = ({ notify }) => {
    const { can } = usePermissions();
    const [search, setSearch] = useState(''); const q = useDebounced(search);
    const [category, setCategory] = useState(''); const [status, setStatus] = useState(''); const [page, setPage] = useState(1);
    const [form, setForm] = useState(null); const [del, setDel] = useState(null);
    const { data, error, loading, reload } = useResource((signal) => productApi.list({ search: q, category, status, page, limit: 10 }, signal), [q, category, status, page]);
    const rm = useSubmit(() => { setDel(null); reload(); });
    const rows = data?.products ?? [];
    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <SearchBox value={search} onChange={(x) => { setSearch(x); setPage(1); }} label="Search products" />
                <FilterSelect ariaLabel="Category" value={category} onChange={(x) => { setCategory(x); setPage(1); }} options={[{ value: '', label: 'All categories' }, ...(data?.categories ?? []).map((c) => ({ value: c, label: c }))]} className="sm:w-48" />
                <FilterSelect ariaLabel="Product status" value={status} onChange={(x) => { setStatus(x); setPage(1); }} options={[{ value: '', label: 'All statuses' }, { value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} className="sm:w-44" />
                {can('vendors.manage') && <div className="sm:ml-auto"><Button text="Add product" onClick={() => setForm({})} /></div>}
            </div>
            {error && <ErrorNotice message={error} onRetry={reload} />}
            {!error && (
                <div className="cms-panel overflow-hidden">
                    {loading && !data ? <Skeleton /> : rows.length === 0 ? (
                        <EmptyPanel title={q || category || status ? 'No products match these filters' : 'The product catalog is empty'}>Products added here can be picked on quotation lines. Their default price is only a starting value.</EmptyPanel>
                    ) : (
                        <div className="overflow-x-auto"><table className="cms-table-cards w-full min-w-[720px] text-left text-sm">
                            <thead><tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)"><th className="px-4 py-3">Product</th><th className="px-4 py-3">Unit</th><th className="px-4 py-3">Category</th><th className="px-4 py-3 text-right">Default price</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Actions</th></tr></thead>
                            <tbody>{rows.map((p) => (
                                <tr key={p.id} className="border-b border-(--cms-line) last:border-0">
                                    <td className="px-4 py-3 font-semibold text-(--cms-ink)">{p.name}</td><td className="px-4 py-3">{p.unit}</td><td className="px-4 py-3">{p.category || '—'}</td>
                                    <td className="px-4 py-3 text-right tabular-nums">{INR(p.default_price)}</td><td className="px-4 py-3"><Badge tone={tone(p.status)}>{cap(p.status)}</Badge></td>
                                    <td className="px-4 py-3"><div className="flex justify-end gap-2">
                                        {data.can_edit && can('vendors.manage') && <button type="button" aria-label={`Edit ${p.name}`} className="text-(--cms-muted) hover:text-(--cms-ink)" onClick={() => setForm(p)}><FiEdit2 size={16} /></button>}
                                        <button type="button" aria-label={`Delete ${p.name}`} className="text-(--cms-muted) hover:text-(--cms-danger)" onClick={() => setDel(p)}><FiTrash2 size={16} /></button>
                                    </div></td>
                                </tr>))}</tbody>
                        </table></div>
                    )}
                    <Pager p={data?.pagination} onPage={setPage} />
                </div>
            )}
            {form && <ProductFormDialog product={form.id ? form : null} onClose={() => setForm(null)} onSaved={(p) => { notify(`${p.name} saved`); reload(); }} />}
            {del && (
                <ConfirmDialog id="product-del" title="Delete product" confirmText="Delete" busy={rm.busy} error={rm.error} onConfirm={() => rm.run(async () => { await productApi.remove(del.id); notify('Product deleted'); })} onCancel={() => setDel(null)}>
                    <p>Delete <strong>{del.name}</strong>? Products already used on a quotation cannot be deleted; mark them inactive instead.</p>
                </ConfirmDialog>
            )}
        </div>
    );
};

// ---------------------------------------------------------------- Bid packages (project scoped)
const BidsTab = () => {
    const navigate = useNavigate(); const rolePath = useRolePath();
    const [projectId, setProjectId] = useState('');
    const projects = useResource((signal) => projectApi.list({ limit: 100 }, signal), []);
    const bids = useResource((signal) => (projectId ? procurementApi.bids(projectId, signal) : Promise.resolve(null)), [projectId]);
    const list = projects.data?.projects ?? [];
    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <FilterSelect ariaLabel="Project" value={projectId} onChange={setProjectId} options={[{ value: '', label: 'Choose a project' }, ...list.map((p) => ({ value: String(p.id), label: p.name }))]} className="sm:w-72" />
                {projectId && <div className="sm:ml-auto"><Button text="Open project procurement" variant="secondary" onClick={() => navigate(rolePath(`/projects/${projectId}/procurement?tab=bids`))} /></div>}
            </div>
            {projects.error && <ErrorNotice message={projects.error} onRetry={projects.reload} />}
            {!projectId ? <EmptyPanel title="Choose a project">Bid packages belong to a project. Pick one to see its packages and compare quotations.</EmptyPanel>
                : bids.error ? <ErrorNotice message={bids.error} onRetry={bids.reload} />
                    : bids.loading ? <Skeleton /> : !bids.data?.bid_packages.length ? <EmptyPanel title="No bid packages for this project">Create one from the project procurement page.</EmptyPanel> : (
                        <div className="cms-panel overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
                            <thead><tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)"><th className="px-4 py-3">Bid</th><th className="px-4 py-3">Title</th><th className="px-4 py-3">Deadline</th><th className="px-4 py-3">Vendors</th><th className="px-4 py-3">Quotes</th><th className="px-4 py-3">Status</th></tr></thead>
                            <tbody>{bids.data.bid_packages.map((b) => <tr key={b.id} className="border-b border-(--cms-line) last:border-0"><td className="px-4 py-3">{b.bid_no}</td><td className="px-4 py-3 font-semibold text-(--cms-ink)">{b.title}</td><td className="px-4 py-3">{b.deadline ?? '—'}</td><td className="px-4 py-3">{b.vendor_count}</td><td className="px-4 py-3">{b.quotation_count}</td><td className="px-4 py-3"><Badge tone={tone(b.status)}>{cap(b.status)}</Badge></td></tr>)}</tbody>
                        </table></div>
                    )}
        </div>
    );
};

const TABS = [{ id: 'vendors', label: 'Vendor directory' }, { id: 'products', label: 'Products' }, { id: 'bids', label: 'Bid packages' }];

const VendorsCom = () => {
    const [tab, setTab] = useState('vendors');
    const { toast, notify } = useLeadToast();
    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />
            <div className="cms-feature-header flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                    <p className="flex items-center gap-2 text-xs font-semibold text-(--cms-muted)">Procurement<PersonaSuffix /></p>
                    <h1 className="mt-1 text-(--cms-ink)">Vendors & quotes</h1>
                    <PersonaLine className="mt-1 text-xs font-medium text-(--cms-muted)" />
                </div>
            </div>
            <div role="tablist" className="mb-4 flex gap-1 overflow-x-auto border-b border-(--cms-line)">
                {TABS.map((t) => (
                    <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
                        className={`shrink-0 border-b-2 px-4 py-2 text-[13px] font-semibold ${tab === t.id ? 'border-primary text-(--cms-ink)' : 'border-transparent text-(--cms-muted) hover:text-(--cms-ink)'}`}>{t.label}</button>
                ))}
            </div>
            {tab === 'vendors' && <DirectoryTab notify={notify} />}
            {tab === 'products' && <ProductsTab notify={notify} />}
            {tab === 'bids' && <BidsTab />}
        </div>
    );
};

export default VendorsCom;
