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
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const Pager = ({ p, onPage }) => {
    useLanguage();
    return (p && p.pages > 1 ? (
    <div className="flex items-center justify-between gap-3 border-t border-(--cms-line) px-4 py-3 text-[13px] text-(--cms-muted)">
        <span>{tr('vendors:VendorsCom.pageOfRecords', { page: p.page, pages: p.pages, total: p.total })}</span>
        <div className="flex gap-2"><Button text={tr('common:shared.previous')} variant="secondary" disabled={p.page <= 1} onClick={() => onPage(p.page - 1)} /><Button text={tr('common:shared.next')} variant="secondary" disabled={p.page >= p.pages} onClick={() => onPage(p.page + 1)} /></div>
    </div>
) : null);
};

const SearchBox = ({ value, onChange, label }) => {
    useLanguage();
    return (
    <label className="cms-field-control min-w-0 flex-1 sm:max-w-xs"><FiSearch size={14} className="shrink-0 text-(--cms-muted)" aria-hidden="true" />
        <input aria-label={label} placeholder={label} value={value} onChange={(e) => onChange(e.target.value)} className="min-w-0 flex-1 bg-transparent text-[13px] outline-none" /></label>
);
};

const Skeleton = () => {
    useLanguage();
    return <div className="space-y-2 p-4" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="h-9 animate-pulse rounded bg-(--cms-hover)" />)}</div>;
};

// ---------------------------------------------------------------- Vendor Directory
const DirectoryTab = ({ notify }) => {
    useLanguage();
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
                <SearchBox value={search} onChange={(x) => { setSearch(x); setPage(1); }} label={tr('vendors:VendorsCom.searchVendors')} />
                <FilterSelect ariaLabel={tr('common:more.te7423d9b')} value={type} onChange={(x) => { setType(x); setPage(1); }} options={[{ value: '', label: tr('vendors:VendorsCom.allTypes') }, { value: 'supplier', label: tr('vendors:VendorsCom.supplier') }, { value: 'subcontractor', label: tr('common:shared.subcontractor') }, { value: 'consultant', label: tr('vendors:VendorsCom.consultant') }]} className="sm:w-44" />
                <FilterSelect ariaLabel={tr('common:more.t7967ad42')} value={status} onChange={(x) => { setStatus(x); setPage(1); }} options={[{ value: '', label: tr('common:shared.allStatuses') }, { value: 'active', label: tr('common:shared.active') }, { value: 'inactive', label: tr('common:shared.inactive') }, { value: 'blacklisted', label: tr('vendors:VendorsCom.blacklisted') }]} className="sm:w-44" />
                {can('vendors.manage') && <div className="sm:ms-auto"><Button text={tr('common:shared.addVendor')} onClick={() => setForm({})} /></div>}
            </div>
            {error && <ErrorNotice message={error} onRetry={reload} />}
            {!error && (
                <div className="cms-panel overflow-hidden">
                    {loading && !data ? <Skeleton /> : rows.length === 0 ? (
                        <EmptyPanel title={q || type || status ? tr('vendors:VendorsCom.noVendorsMatchTheseFilters') : tr('vendors:VendorsCom.noVendorsYet')}>{q || type || status ? tr('vendors:VendorsCom.tryClearingTheFilters') : tr('vendors:VendorsCom.addYourFirstSupplierSubcontractor')}</EmptyPanel>
                    ) : (
                        <div className="overflow-x-auto"><table className="cms-table-cards w-full min-w-[860px] text-start text-sm">
                            <thead><tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)"><th className="px-4 py-3">{tr('common:shared.vendor')}</th><th className="px-4 py-3">{tr('common:shared.type')}</th><th className="px-4 py-3">{tr('vendors:VendorsCom.trade')}</th><th className="px-4 py-3">{tr('common:shared.contact')}</th><th className="px-4 py-3">{tr('vendors:VendorsCom.insurance')}</th><th className="px-4 py-3">{tr('common:shared.status')}</th><th className="px-4 py-3 text-end">{tr('common:shared.actions')}</th></tr></thead>
                            <tbody>{rows.map((v) => (
                                <tr key={v.id} className="border-b border-(--cms-line) last:border-0">
                                    <td className="px-4 py-3 font-semibold text-(--cms-ink)">{v.name}</td>
                                    <td className="px-4 py-3">{cap(v.vendor_type)}</td>
                                    <td className="px-4 py-3">{v.trade || '—'}</td>
                                    <td className="px-4 py-3">{v.contact_person || v.email || '—'}</td>
                                    <td className="px-4 py-3"><Badge tone={tone(v.insurance_status)}>{cap(v.insurance_status)}</Badge></td>
                                    <td className="px-4 py-3"><Badge tone={tone(v.status)}>{tv(cap(v.status))}</Badge></td>
                                    <td className="px-4 py-3"><div className="flex justify-end gap-2">
                                        <button type="button" aria-label={tr('vendors:VendorsCom.view', { name: v.name })} className="text-(--cms-muted) hover:text-(--cms-ink)" onClick={() => setView(v.id)}><FiEye size={16} /></button>
                                        {data.can_edit !== false && can('vendors.manage') && <button type="button" aria-label={tr('common:shared.edit2', { name: v.name })} className="text-(--cms-muted) hover:text-(--cms-ink)" onClick={() => setForm(v)}><FiEdit2 size={16} /></button>}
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
    useLanguage();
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
                <SearchBox value={search} onChange={(x) => { setSearch(x); setPage(1); }} label={tr('vendors:VendorsCom.searchProducts')} />
                <FilterSelect ariaLabel={tr('common:more.ta3c686e7')} value={category} onChange={(x) => { setCategory(x); setPage(1); }} options={[{ value: '', label: tr('common:shared.allCategories') }, ...(data?.categories ?? []).map((c) => ({ value: c, label: c }))]} className="sm:w-48" />
                <FilterSelect ariaLabel={tr('common:more.tc63abb4a')} value={status} onChange={(x) => { setStatus(x); setPage(1); }} options={[{ value: '', label: tr('common:shared.allStatuses') }, { value: 'active', label: tr('common:shared.active') }, { value: 'inactive', label: tr('common:shared.inactive') }]} className="sm:w-44" />
                {can('vendors.manage') && <div className="sm:ms-auto"><Button text={tr('vendors:VendorsCom.addProduct')} onClick={() => setForm({})} /></div>}
            </div>
            {error && <ErrorNotice message={error} onRetry={reload} />}
            {!error && (
                <div className="cms-panel overflow-hidden">
                    {loading && !data ? <Skeleton /> : rows.length === 0 ? (
                        <EmptyPanel title={q || category || status ? tr('vendors:VendorsCom.noProductsMatchTheseFilters') : tr('vendors:VendorsCom.theProductCatalogIsEmpty')}>{tr('vendors:VendorsCom.productsAddedHereCanBe')}</EmptyPanel>
                    ) : (
                        <div className="overflow-x-auto"><table className="cms-table-cards w-full min-w-[720px] text-start text-sm">
                            <thead><tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)"><th className="px-4 py-3">{tr('vendors:VendorsCom.product')}</th><th className="px-4 py-3">{tr('common:shared.unit')}</th><th className="px-4 py-3">{tr('common:shared.category')}</th><th className="px-4 py-3 text-end">{tr('vendors:VendorsCom.defaultPrice')}</th><th className="px-4 py-3">{tr('common:shared.status')}</th><th className="px-4 py-3 text-end">{tr('common:shared.actions')}</th></tr></thead>
                            <tbody>{rows.map((p) => (
                                <tr key={p.id} className="border-b border-(--cms-line) last:border-0">
                                    <td className="px-4 py-3 font-semibold text-(--cms-ink)">{p.name}</td><td className="px-4 py-3">{p.unit}</td><td className="px-4 py-3">{p.category || '—'}</td>
                                    <td className="px-4 py-3 text-end tabular-nums">{INR(p.default_price)}</td><td className="px-4 py-3"><Badge tone={tone(p.status)}>{tv(cap(p.status))}</Badge></td>
                                    <td className="px-4 py-3"><div className="flex justify-end gap-2">
                                        {data.can_edit && can('vendors.manage') && <button type="button" aria-label={tr('common:shared.edit2', { name: p.name })} className="text-(--cms-muted) hover:text-(--cms-ink)" onClick={() => setForm(p)}><FiEdit2 size={16} /></button>}
                                        <button type="button" aria-label={tr('common:shared.delete2', { name: p.name })} className="text-(--cms-muted) hover:text-(--cms-danger)" onClick={() => setDel(p)}><FiTrash2 size={16} /></button>
                                    </div></td>
                                </tr>))}</tbody>
                        </table></div>
                    )}
                    <Pager p={data?.pagination} onPage={setPage} />
                </div>
            )}
            {form && <ProductFormDialog product={form.id ? form : null} onClose={() => setForm(null)} onSaved={(p) => { notify(`${p.name} saved`); reload(); }} />}
            {del && (
                <ConfirmDialog id="product-del" title={tr('vendors:VendorsCom.deleteProduct')} confirmText={tr('common:more.tf6fdbe48')} busy={rm.busy} error={rm.error} onConfirm={() => rm.run(async () => { await productApi.remove(del.id); notify(tr('vendors:VendorsCom.productDeleted')); })} onCancel={() => setDel(null)}>
                    <p>{tr('common:shared.delete')} <strong>{del.name}</strong>{tr('vendors:VendorsCom.productsAlreadyUsedOnA')}</p>
                </ConfirmDialog>
            )}
        </div>
    );
};

// ---------------------------------------------------------------- Bid packages (project scoped)
const BidsTab = () => {
    useLanguage();
    const navigate = useNavigate(); const rolePath = useRolePath();
    const [projectId, setProjectId] = useState('');
    const projects = useResource((signal) => projectApi.list({ limit: 100 }, signal), []);
    const bids = useResource((signal) => (projectId ? procurementApi.bids(projectId, signal) : Promise.resolve(null)), [projectId]);
    const list = projects.data?.projects ?? [];
    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <FilterSelect ariaLabel={tr('common:more.tf6f4da8d')} value={projectId} onChange={setProjectId} options={[{ value: '', label: tr('common:shared.chooseAProject') }, ...list.map((p) => ({ value: String(p.id), label: p.name }))]} className="sm:w-72" />
                {projectId && <div className="sm:ms-auto"><Button text={tr('vendors:VendorsCom.openProjectProcurement')} variant="secondary" onClick={() => navigate(rolePath(`/projects/${projectId}/procurement?tab=bids`))} /></div>}
            </div>
            {projects.error && <ErrorNotice message={projects.error} onRetry={projects.reload} />}
            {!projectId ? <EmptyPanel title={tr('common:shared.chooseAProject')}>{tr('vendors:VendorsCom.bidPackagesBelongToA')}</EmptyPanel>
                : bids.error ? <ErrorNotice message={bids.error} onRetry={bids.reload} />
                    : bids.loading ? <Skeleton /> : !bids.data?.bid_packages.length ? <EmptyPanel title={tr('vendors:VendorsCom.noBidPackagesForThis')}>{tr('vendors:VendorsCom.createOneFromTheProject')}</EmptyPanel> : (
                        <div className="cms-panel overflow-x-auto"><table className="w-full min-w-[640px] text-start text-sm">
                            <thead><tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)"><th className="px-4 py-3">{tr('vendors:VendorsCom.bid')}</th><th className="px-4 py-3">{tr('common:shared.title')}</th><th className="px-4 py-3">{tr('vendors:VendorsCom.deadline')}</th><th className="px-4 py-3">{tr('vendors:VendorsCom.vendors')}</th><th className="px-4 py-3">{tr('vendors:VendorsCom.quotes')}</th><th className="px-4 py-3">{tr('common:shared.status')}</th></tr></thead>
                            <tbody>{bids.data.bid_packages.map((b) => <tr key={b.id} className="border-b border-(--cms-line) last:border-0"><td className="px-4 py-3">{b.bid_no}</td><td className="px-4 py-3 font-semibold text-(--cms-ink)">{b.title}</td><td className="px-4 py-3">{b.deadline ?? '—'}</td><td className="px-4 py-3">{b.vendor_count}</td><td className="px-4 py-3">{b.quotation_count}</td><td className="px-4 py-3"><Badge tone={tone(b.status)}>{tv(cap(b.status))}</Badge></td></tr>)}</tbody>
                        </table></div>
                    )}
        </div>
    );
};

const TABS = [{ id: 'vendors', get label() { return tr('vendors:VendorsCom.vendorDirectory'); } }, { id: 'products', get label() { return tr('vendors:VendorsCom.products'); } }, { id: 'bids', get label() { return tr('vendors:VendorsCom.bidPackages'); } }];

const VendorsCom = () => {
    useLanguage();
    const [tab, setTab] = useState('vendors');
    const { toast, notify } = useLeadToast();
    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />
            <div className="cms-feature-header flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                    <p className="flex items-center gap-2 text-xs font-semibold text-(--cms-muted)">{tr('common:shared.procurement')}<PersonaSuffix /></p>
                    <h1 className="mt-1 text-(--cms-ink)">{tr('vendors:VendorsCom.vendorsQuotes')}</h1>
                    <PersonaLine className="mt-1 text-xs font-medium text-(--cms-muted)" />
                </div>
            </div>
            <div role="tablist" className="mb-4 flex gap-1 overflow-x-auto border-b border-(--cms-line)">
                {TABS.map((t) => (
                    <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
                        className={`shrink-0 border-b-2 px-4 py-2 text-[13px] font-semibold ${tab === t.id ? 'border-primary text-(--cms-ink)' : 'border-transparent text-(--cms-muted) hover:text-(--cms-ink)'}`}>{tv(t.label)}</button>
                ))}
            </div>
            {tab === 'vendors' && <DirectoryTab notify={notify} />}
            {tab === 'products' && <ProductsTab notify={notify} />}
            {tab === 'bids' && <BidsTab />}
        </div>
    );
};

export default VendorsCom;
