import { useState } from 'react';
import Button from '../Button';
import { useDebounced } from '../leads/leadHooks';
import { Badge, ConfirmDialog, Dialog, ErrorNotice, FormError } from '../projects/projectUi';
import { useResource, useSubmit } from '../projects/projectHooks';
import { inventoryApi } from './inventoryApi';
import { opts, qtyText } from './inventoryFormat';
import { DataTable, Input, Pager, Select, Skeleton, StatusBadge, TextArea, Toolbar } from './inventoryUi';
import { tr, useLanguage } from '../../../i18n';

const MaterialDialog = ({ material, units, categories, products, onClose, onDone }) => {
    useLanguage();
    const [v, setV] = useState({ code: material?.code ?? '', name: material?.name ?? '', unit: material?.unit ?? '', category_id: material?.category_id ?? '', product_id: material?.product_id ?? '', reorder_level: material?.reorder_level ?? '', description: material?.description ?? '', status: material?.status ?? 'active' });
    const set = (patch) => setV((c) => ({ ...c, ...patch }));
    const { busy, error, run } = useSubmit(onDone);
    const locked = material?.has_history;
    const save = () => run(() => {
        const body = { ...v, category_id: v.category_id || null, product_id: v.product_id || null, reorder_level: v.reorder_level === '' ? null : v.reorder_level };
        return material ? inventoryApi.updateMaterial(material.id, { ...body, version: material.version }) : inventoryApi.createMaterial(body);
    });
    return (
        <Dialog id="material-title" title={material ? tr('inventory:InventoryMasters.editMaterial') : tr('inventory:InventoryMasters.addMaterial')} onClose={onClose} footer={<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} /><Button text={busy ? tr('common:shared.saving') : tr('inventory:InventoryMasters.saveMaterial')} onClick={save} disabled={busy || !v.code.trim() || !v.name.trim() || !v.unit} /></>}>
            <Input label={tr('inventory:InventoryMasters.materialCode')} value={v.code} onChange={(x) => set({ code: x })} disabled={locked} />
            <Input label={tr('inventory:InventoryMasters.name')} value={v.name} onChange={(x) => set({ name: x })} />
            <Select label={tr('inventory:InventoryMasters.unitOfMeasure')} value={v.unit} onChange={(x) => set({ unit: x })} options={units.map((u) => ({ value: u.code, label: `${u.code} — ${u.name}` }))} disabled={locked} />
            {locked && <p className="text-xs text-(--cms-muted)">{tr('inventory:InventoryMasters.theCodeAndUnitAre')}</p>}
            <Select label={tr('common:shared.category')} value={v.category_id} onChange={(x) => set({ category_id: x })} options={opts(categories.filter((c) => c.status === 'active'))} placeholder={tr('inventory:InventoryMasters.uncategorised')} />
            <Select label={tr('inventory:InventoryMasters.linkedProductOptional')} value={v.product_id} onChange={(x) => set({ product_id: x })} options={opts(products, (p) => `${p.name} (${p.unit})`)} placeholder={tr('inventory:InventoryMasters.none')} />
            <Input label={tr('inventory:InventoryMasters.reorderLevelOptional')} type="number" min="0" step="any" inputMode="decimal" value={v.reorder_level} onChange={(x) => set({ reorder_level: x })} />
            <TextArea label={tr('common:shared.description')} value={v.description} onChange={(x) => set({ description: x })} />
            {material && <Select label={tr('common:shared.status')} value={v.status} onChange={(x) => set({ status: x })} options={[{ value: 'active', label: tr('common:shared.active') }, { value: 'inactive', label: tr('common:shared.inactive') }]} placeholder={tr('common:shared.status')} />}
            <FormError message={error} />
        </Dialog>
    );
};

const LocationDialog = ({ location, staff, onClose, onDone }) => {
    useLanguage();
    const [v, setV] = useState({ code: location?.code ?? '', name: location?.name ?? '', address: location?.address ?? '', responsible_user_id: location?.responsible_user_id ?? '', status: location?.status ?? 'active', notes: location?.notes ?? '' });
    const set = (patch) => setV((c) => ({ ...c, ...patch }));
    const { busy, error, run } = useSubmit(onDone);
    const site = location?.kind === 'site_store';
    const save = () => run(() => {
        const body = { ...v, responsible_user_id: v.responsible_user_id || null };
        if (site) { delete body.code; delete body.name; }
        return location ? inventoryApi.updateLocation(location.id, { ...body, version: location.version }) : inventoryApi.createLocation(body);
    });
    return (
        <Dialog id="location-title" title={location ? (site ? tr('inventory:InventoryMasters.editSiteStore') : tr('inventory:InventoryMasters.editWarehouse')) : tr('inventory:InventoryMasters.addWarehouse')} onClose={onClose} footer={<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} /><Button text={busy ? tr('common:shared.saving') : tr('common:shared.save')} onClick={save} disabled={busy || (!site && (!v.code.trim() || !v.name.trim()))} /></>}>
            {!site && <><Input label={tr('inventory:InventoryMasters.code')} value={v.code} onChange={(x) => set({ code: x })} /><Input label={tr('inventory:InventoryMasters.name')} value={v.name} onChange={(x) => set({ name: x })} /></>}
            {site && <p className="text-xs text-(--cms-muted)">{tr('inventory:InventoryMasters.siteStoresAreCreatedAutomatically')}</p>}
            <Input label={tr('common:shared.address')} value={v.address} onChange={(x) => set({ address: x })} />
            <Select label={tr('inventory:InventoryMasters.responsiblePerson')} value={v.responsible_user_id} onChange={(x) => set({ responsible_user_id: x })} options={opts(staff)} placeholder={tr('common:shared.notAssigned')} />
            {location && <Select label={tr('common:shared.status')} value={v.status} onChange={(x) => set({ status: x })} options={[{ value: 'active', label: tr('common:shared.active') }, { value: 'inactive', label: tr('common:shared.inactive') }]} placeholder={tr('common:shared.status')} />}
            <TextArea label={tr('common:shared.notes')} value={v.notes} onChange={(x) => set({ notes: x })} />
            <FormError message={error} />
        </Dialog>
    );
};

const CategoryDialog = ({ category, onClose, onDone }) => {
    useLanguage();
    const [name, setName] = useState(category?.name ?? '');
    const [status, setStatus] = useState(category?.status ?? 'active');
    const { busy, error, run } = useSubmit(onDone);
    return (
        <Dialog id="category-title" title={category ? tr('inventory:InventoryMasters.editCategory') : tr('common:shared.addCategory')} onClose={onClose} footer={<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} /><Button text={busy ? tr('common:shared.saving') : tr('common:shared.save')} onClick={() => run(() => inventoryApi.saveCategory(category?.id, { name, status }))} disabled={busy || !name.trim()} /></>}>
            <Input label={tr('inventory:InventoryMasters.categoryName')} value={name} onChange={setName} />
            {category && <Select label={tr('common:shared.status')} value={status} onChange={setStatus} options={[{ value: 'active', label: tr('common:shared.active') }, { value: 'inactive', label: tr('common:shared.inactive') }]} placeholder={tr('common:shared.status')} />}
            <FormError message={error} />
        </Dialog>
    );
};

const Section = ({ title, action, children }) => {
    useLanguage();
    return (
    <section className="flex min-w-0 flex-col gap-3" aria-label={title}>
        <div className="flex items-center justify-between gap-2"><h2 className="text-base font-semibold text-(--cms-ink)">{title}</h2>{action}</div>
        {children}
    </section>
);
};

const InventoryMasters = ({ canManage, notify, onChanged }) => {
    useLanguage();
    const [dialog, setDialog] = useState(null);
    const [confirm, setConfirm] = useState(null);
    const [f, setF] = useState({ search: '', category_id: '', status: '' });
    const [page, setPage] = useState(1);
    const search = useDebounced(f.search);
    const materials = useResource((s) => inventoryApi.materials({ ...f, search, page, limit: 15 }, s), [search, f.category_id, f.status, page]);
    const locations = useResource((s) => inventoryApi.locations({}, s), []);
    const categories = useResource((s) => inventoryApi.categories(s), []);
    const units = useResource((s) => inventoryApi.units(s), []);
    const products = useResource((s) => (canManage ? inventoryApi.products(s) : Promise.resolve({ products: [] })), [canManage]);
    const staff = useResource((s) => (canManage ? inventoryApi.staff(s) : Promise.resolve({ staff: [] })), [canManage]);
    const remove = useSubmit(() => {});
    const done = (msg) => { setDialog(null); notify(msg); materials.reload(); locations.reload(); categories.reload(); onChanged(); };
    const confirmDelete = () => remove.run(async () => {
        if (confirm.kind === 'material') await inventoryApi.deleteMaterial(confirm.row.id); else await inventoryApi.deleteLocation(confirm.row.id);
        setConfirm(null); done(`${confirm.row.name} deleted`);
    });
    const add = (label, kind) => (canManage ? <Button text={label} onClick={() => setDialog({ kind })} /> : null);
    return (
        <div className="flex min-w-0 flex-col gap-6">
            {!canManage && <p className="cms-panel p-4 text-[13px] text-(--cms-muted)">{tr('inventory:InventoryMasters.materialsCategoriesAndWarehousesAre')}</p>}
            <Section title={tr('inventory:InventoryMasters.materials')} action={add(tr('common:more.t764fb837'), 'material')}>
                <Toolbar>
                    <Input label={tr('common:shared.search')} value={f.search} onChange={(x) => { setF((c) => ({ ...c, search: x })); setPage(1); }} placeholder={tr('inventory:InventoryMasters.codeOrName')} className="min-w-40 flex-1" />
                    <Select label={tr('common:shared.category')} value={f.category_id} onChange={(x) => { setF((c) => ({ ...c, category_id: x })); setPage(1); }} options={opts(categories.data?.categories)} placeholder={tr('common:shared.all')} className="min-w-36" />
                    <Select label={tr('common:shared.status')} value={f.status} onChange={(x) => { setF((c) => ({ ...c, status: x })); setPage(1); }} options={[{ value: 'active', label: tr('common:shared.active') }, { value: 'inactive', label: tr('common:shared.inactive') }]} placeholder={tr('common:shared.all')} className="min-w-32" />
                </Toolbar>
                {materials.error ? <ErrorNotice message={materials.error} onRetry={materials.reload} /> : materials.loading ? <Skeleton /> : (
                    <>
                        <DataTable rows={materials.data.materials} empty={{ title: tr('inventory:InventoryMasters.noMaterialsYet'), text: canManage ? tr('inventory:InventoryMasters.addTheMaterialsYourCompany') : tr('inventory:InventoryMasters.noMaterialsHaveBeenRegistered') }} cols={[
                            { h: tr('common:more.tadac6937'), f: (m) => <span className="font-semibold text-(--cms-ink)">{m.code}</span> },
                            { h: tr('common:more.t709a2322'), f: (m) => m.name },
                            { h: tr('common:more.ta3c686e7'), f: (m) => m.category ?? tr('common:more.t10c37342') },
                            { h: tr('common:more.tf6b935ab'), f: (m) => m.unit },
                            { h: tr('common:more.t1e19570f'), right: true, f: (m) => (m.reorder_level === null ? '—' : qtyText(m.reorder_level)) },
                            { h: tr('common:more.tdd3b86d1'), f: (m) => m.product_name ?? '—' },
                            { h: tr('common:more.tbae7d5be'), f: (m) => <StatusBadge status={m.status} /> },
                            ...(canManage ? [{ h: tr('common:more.t97c89a4d'), f: (m) => <div className="flex gap-2"><Button text={tr('common:shared.edit')} variant="secondary" onClick={() => setDialog({ kind: 'material', row: m })} /><Button text={m.has_history ? tr('common:shared.deactivate') : tr('common:shared.delete')} variant="secondary" onClick={() => (m.has_history ? inventoryApi.updateMaterial(m.id, { status: 'inactive', version: m.version }).then(() => done(`${m.name} deactivated`), (e) => notify(e.message, 'error')) : setConfirm({ kind: 'material', row: m }))} /></div> }] : []),
                        ]} />
                        <Pager total={materials.data.total} page={page} limit={15} onPage={setPage} />
                    </>
                )}
            </Section>
            <Section title={tr('inventory:InventoryMasters.warehousesAndSiteStores')} action={add(tr('common:more.t1487fc75'), 'location')}>
                {locations.error ? <ErrorNotice message={locations.error} onRetry={locations.reload} /> : locations.loading ? <Skeleton /> : (
                    <>
                        <DataTable rows={locations.data.locations} empty={{ title: tr('inventory:InventoryMasters.noWarehousesYet'), text: tr('inventory:InventoryMasters.addAWarehouseToStart') }} cols={[
                            { h: tr('common:more.t709a2322'), f: (l) => <div><p className="font-semibold text-(--cms-ink)">{l.name}</p><p className="text-xs text-(--cms-muted)">{l.code}</p></div> },
                            { h: tr('common:more.t3deb7456'), f: (l) => (l.kind === 'site_store' ? tr('common:more.ta6d7284b') : tr('common:more.t298dff72')) },
                            { h: tr('common:more.t96cd625f'), f: (l) => l.responsible_name ?? '—' },
                            { h: tr('common:more.t9832138d'), right: true, f: (l) => qtyText(l.on_hand_qty) },
                            { h: tr('common:more.tbae7d5be'), f: (l) => <StatusBadge status={l.status} /> },
                            ...(canManage ? [{ h: tr('common:more.t97c89a4d'), f: (l) => <div className="flex gap-2"><Button text={tr('common:shared.edit')} variant="secondary" onClick={() => setDialog({ kind: 'location', row: l })} />{l.kind === 'warehouse' && !l.has_history && <Button text={tr('common:shared.delete')} variant="secondary" onClick={() => setConfirm({ kind: 'location', row: l })} />}</div> }] : []),
                        ]} />
                        {locations.data.projects_without_store?.length > 0 && <p className="text-xs text-(--cms-muted)">{tr('inventory:msg.noStore', { count: locations.data.projects_without_store.length })} {' '}<Badge>{tr('inventory:InventoryMasters.createdAutomaticallyOnFirstTransfer')}</Badge></p>}
                    </>
                )}
            </Section>
            <Section title={tr('common:shared.categories')} action={add(tr('common:more.td169b7f3'), 'category')}>
                {categories.error ? <ErrorNotice message={categories.error} onRetry={categories.reload} /> : categories.loading ? <Skeleton /> : (
                    <DataTable rows={categories.data.categories} empty={{ title: tr('inventory:InventoryMasters.noCategories') }} cols={[
                        { h: tr('common:more.ta3c686e7'), f: (c) => c.name }, { h: tr('common:more.t2402ea36'), right: true, f: (c) => c.materials }, { h: tr('common:more.tbae7d5be'), f: (c) => <StatusBadge status={c.status} /> },
                        ...(canManage ? [{ h: tr('common:more.t97c89a4d'), f: (c) => <Button text={tr('common:shared.edit')} variant="secondary" onClick={() => setDialog({ kind: 'category', row: c })} /> }] : []),
                    ]} />
                )}
            </Section>
            {dialog?.kind === 'material' && <MaterialDialog material={dialog.row} units={units.data?.units ?? []} categories={categories.data?.categories ?? []} products={products.data?.products ?? []} onClose={() => setDialog(null)} onDone={() => done(tr('common:more.t4bf11010'))} />}
            {dialog?.kind === 'location' && <LocationDialog location={dialog.row} staff={staff.data?.staff ?? []} onClose={() => setDialog(null)} onDone={() => done(tr('common:more.taa343d4f'))} />}
            {dialog?.kind === 'category' && <CategoryDialog category={dialog.row} onClose={() => setDialog(null)} onDone={() => done(tr('common:more.t7eee4e83'))} />}
            {confirm && <ConfirmDialog id="inventory-delete" title={tr('inventory:InventoryMasters.delete', { name: confirm.row.name })} confirmText={tr('common:more.tf6fdbe48')} busy={remove.busy} error={remove.error} onConfirm={confirmDelete} onCancel={() => setConfirm(null)}>{tr('inventory:InventoryMasters.thisCannotBeUndoneItems')}</ConfirmDialog>}
        </div>
    );
};

export default InventoryMasters;
