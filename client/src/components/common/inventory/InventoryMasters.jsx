import { useState } from 'react';
import Button from '../Button';
import { useDebounced } from '../leads/leadHooks';
import { Badge, ConfirmDialog, Dialog, ErrorNotice, FormError } from '../projects/projectUi';
import { useResource, useSubmit } from '../projects/projectHooks';
import { inventoryApi } from './inventoryApi';
import { opts, qtyText } from './inventoryFormat';
import { DataTable, Input, Pager, Select, Skeleton, StatusBadge, TextArea, Toolbar } from './inventoryUi';

const MaterialDialog = ({ material, units, categories, products, onClose, onDone }) => {
    const [v, setV] = useState({ code: material?.code ?? '', name: material?.name ?? '', unit: material?.unit ?? '', category_id: material?.category_id ?? '', product_id: material?.product_id ?? '', reorder_level: material?.reorder_level ?? '', description: material?.description ?? '', status: material?.status ?? 'active' });
    const set = (patch) => setV((c) => ({ ...c, ...patch }));
    const { busy, error, run } = useSubmit(onDone);
    const locked = material?.has_history;
    const save = () => run(() => {
        const body = { ...v, category_id: v.category_id || null, product_id: v.product_id || null, reorder_level: v.reorder_level === '' ? null : v.reorder_level };
        return material ? inventoryApi.updateMaterial(material.id, { ...body, version: material.version }) : inventoryApi.createMaterial(body);
    });
    return (
        <Dialog id="material-title" title={material ? 'Edit material' : 'Add material'} onClose={onClose} footer={<><Button text="Cancel" variant="secondary" onClick={onClose} /><Button text={busy ? 'Saving…' : 'Save material'} onClick={save} disabled={busy || !v.code.trim() || !v.name.trim() || !v.unit} /></>}>
            <Input label="Material code *" value={v.code} onChange={(x) => set({ code: x })} disabled={locked} />
            <Input label="Name *" value={v.name} onChange={(x) => set({ name: x })} />
            <Select label="Unit of measure *" value={v.unit} onChange={(x) => set({ unit: x })} options={units.map((u) => ({ value: u.code, label: `${u.code} — ${u.name}` }))} disabled={locked} />
            {locked && <p className="text-xs text-(--cms-muted)">The code and unit are locked because this material already has stock history. No unit conversion is applied.</p>}
            <Select label="Category" value={v.category_id} onChange={(x) => set({ category_id: x })} options={opts(categories.filter((c) => c.status === 'active'))} placeholder="Uncategorised" />
            <Select label="Linked product (optional)" value={v.product_id} onChange={(x) => set({ product_id: x })} options={opts(products, (p) => `${p.name} (${p.unit})`)} placeholder="None" />
            <Input label="Reorder level (optional)" type="number" min="0" step="any" inputMode="decimal" value={v.reorder_level} onChange={(x) => set({ reorder_level: x })} />
            <TextArea label="Description" value={v.description} onChange={(x) => set({ description: x })} />
            {material && <Select label="Status" value={v.status} onChange={(x) => set({ status: x })} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} placeholder="Status" />}
            <FormError message={error} />
        </Dialog>
    );
};

const LocationDialog = ({ location, staff, onClose, onDone }) => {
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
        <Dialog id="location-title" title={location ? (site ? 'Edit site store' : 'Edit warehouse') : 'Add warehouse'} onClose={onClose} footer={<><Button text="Cancel" variant="secondary" onClick={onClose} /><Button text={busy ? 'Saving…' : 'Save'} onClick={save} disabled={busy || (!site && (!v.code.trim() || !v.name.trim()))} /></>}>
            {!site && <><Input label="Code *" value={v.code} onChange={(x) => set({ code: x })} /><Input label="Name *" value={v.name} onChange={(x) => set({ name: x })} /></>}
            {site && <p className="text-xs text-(--cms-muted)">Site stores are created automatically for each project and are named after it.</p>}
            <Input label="Address" value={v.address} onChange={(x) => set({ address: x })} />
            <Select label="Responsible person" value={v.responsible_user_id} onChange={(x) => set({ responsible_user_id: x })} options={opts(staff)} placeholder="Not assigned" />
            {location && <Select label="Status" value={v.status} onChange={(x) => set({ status: x })} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} placeholder="Status" />}
            <TextArea label="Notes" value={v.notes} onChange={(x) => set({ notes: x })} />
            <FormError message={error} />
        </Dialog>
    );
};

const CategoryDialog = ({ category, onClose, onDone }) => {
    const [name, setName] = useState(category?.name ?? '');
    const [status, setStatus] = useState(category?.status ?? 'active');
    const { busy, error, run } = useSubmit(onDone);
    return (
        <Dialog id="category-title" title={category ? 'Edit category' : 'Add category'} onClose={onClose} footer={<><Button text="Cancel" variant="secondary" onClick={onClose} /><Button text={busy ? 'Saving…' : 'Save'} onClick={() => run(() => inventoryApi.saveCategory(category?.id, { name, status }))} disabled={busy || !name.trim()} /></>}>
            <Input label="Category name *" value={name} onChange={setName} />
            {category && <Select label="Status" value={status} onChange={setStatus} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} placeholder="Status" />}
            <FormError message={error} />
        </Dialog>
    );
};

const Section = ({ title, action, children }) => (
    <section className="flex min-w-0 flex-col gap-3" aria-label={title}>
        <div className="flex items-center justify-between gap-2"><h2 className="text-base font-semibold text-(--cms-ink)">{title}</h2>{action}</div>
        {children}
    </section>
);

const InventoryMasters = ({ canManage, notify, onChanged }) => {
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
            {!canManage && <p className="cms-panel p-4 text-[13px] text-(--cms-muted)">Materials, categories and warehouses are maintained by the administrator, project managers and procurement officers. You can view them here.</p>}
            <Section title="Materials" action={add('Add material', 'material')}>
                <Toolbar>
                    <Input label="Search" value={f.search} onChange={(x) => { setF((c) => ({ ...c, search: x })); setPage(1); }} placeholder="Code or name" className="min-w-40 flex-1" />
                    <Select label="Category" value={f.category_id} onChange={(x) => { setF((c) => ({ ...c, category_id: x })); setPage(1); }} options={opts(categories.data?.categories)} placeholder="All" className="min-w-36" />
                    <Select label="Status" value={f.status} onChange={(x) => { setF((c) => ({ ...c, status: x })); setPage(1); }} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} placeholder="All" className="min-w-32" />
                </Toolbar>
                {materials.error ? <ErrorNotice message={materials.error} onRetry={materials.reload} /> : materials.loading ? <Skeleton /> : (
                    <>
                        <DataTable rows={materials.data.materials} empty={{ title: 'No materials yet', text: canManage ? 'Add the materials your company buys and stocks. No sample materials are created.' : 'No materials have been registered.' }} cols={[
                            { h: 'Code', f: (m) => <span className="font-semibold text-(--cms-ink)">{m.code}</span> },
                            { h: 'Name', f: (m) => m.name },
                            { h: 'Category', f: (m) => m.category ?? 'Uncategorised' },
                            { h: 'Unit', f: (m) => m.unit },
                            { h: 'Reorder level', right: true, f: (m) => (m.reorder_level === null ? '—' : qtyText(m.reorder_level)) },
                            { h: 'Product', f: (m) => m.product_name ?? '—' },
                            { h: 'Status', f: (m) => <StatusBadge status={m.status} /> },
                            ...(canManage ? [{ h: 'Action', f: (m) => <div className="flex gap-2"><Button text="Edit" variant="secondary" onClick={() => setDialog({ kind: 'material', row: m })} /><Button text={m.has_history ? 'Deactivate' : 'Delete'} variant="secondary" onClick={() => (m.has_history ? inventoryApi.updateMaterial(m.id, { status: 'inactive', version: m.version }).then(() => done(`${m.name} deactivated`), (e) => notify(e.message, 'error')) : setConfirm({ kind: 'material', row: m }))} /></div> }] : []),
                        ]} />
                        <Pager total={materials.data.total} page={page} limit={15} onPage={setPage} />
                    </>
                )}
            </Section>
            <Section title="Warehouses and site stores" action={add('Add warehouse', 'location')}>
                {locations.error ? <ErrorNotice message={locations.error} onRetry={locations.reload} /> : locations.loading ? <Skeleton /> : (
                    <>
                        <DataTable rows={locations.data.locations} empty={{ title: 'No warehouses yet', text: 'Add a warehouse to start receiving stock. A site store is created automatically for a project the first time stock is sent to it.' }} cols={[
                            { h: 'Name', f: (l) => <div><p className="font-semibold text-(--cms-ink)">{l.name}</p><p className="text-xs text-(--cms-muted)">{l.code}</p></div> },
                            { h: 'Type', f: (l) => (l.kind === 'site_store' ? 'Site store' : 'Warehouse') },
                            { h: 'Responsible', f: (l) => l.responsible_name ?? '—' },
                            { h: 'On hand (qty)', right: true, f: (l) => qtyText(l.on_hand_qty) },
                            { h: 'Status', f: (l) => <StatusBadge status={l.status} /> },
                            ...(canManage ? [{ h: 'Action', f: (l) => <div className="flex gap-2"><Button text="Edit" variant="secondary" onClick={() => setDialog({ kind: 'location', row: l })} />{l.kind === 'warehouse' && !l.has_history && <Button text="Delete" variant="secondary" onClick={() => setConfirm({ kind: 'location', row: l })} />}</div> }] : []),
                        ]} />
                        {locations.data.projects_without_store?.length > 0 && <p className="text-xs text-(--cms-muted)">{locations.data.projects_without_store.length} project{locations.data.projects_without_store.length > 1 ? 's have' : ' has'} no site store yet — {' '}<Badge>created automatically on first transfer</Badge></p>}
                    </>
                )}
            </Section>
            <Section title="Categories" action={add('Add category', 'category')}>
                {categories.error ? <ErrorNotice message={categories.error} onRetry={categories.reload} /> : categories.loading ? <Skeleton /> : (
                    <DataTable rows={categories.data.categories} empty={{ title: 'No categories' }} cols={[
                        { h: 'Category', f: (c) => c.name }, { h: 'Materials', right: true, f: (c) => c.materials }, { h: 'Status', f: (c) => <StatusBadge status={c.status} /> },
                        ...(canManage ? [{ h: 'Action', f: (c) => <Button text="Edit" variant="secondary" onClick={() => setDialog({ kind: 'category', row: c })} /> }] : []),
                    ]} />
                )}
            </Section>
            {dialog?.kind === 'material' && <MaterialDialog material={dialog.row} units={units.data?.units ?? []} categories={categories.data?.categories ?? []} products={products.data?.products ?? []} onClose={() => setDialog(null)} onDone={() => done('Material saved')} />}
            {dialog?.kind === 'location' && <LocationDialog location={dialog.row} staff={staff.data?.staff ?? []} onClose={() => setDialog(null)} onDone={() => done('Location saved')} />}
            {dialog?.kind === 'category' && <CategoryDialog category={dialog.row} onClose={() => setDialog(null)} onDone={() => done('Category saved')} />}
            {confirm && <ConfirmDialog id="inventory-delete" title={`Delete ${confirm.row.name}?`} confirmText="Delete" busy={remove.busy} error={remove.error} onConfirm={confirmDelete} onCancel={() => setConfirm(null)}>This cannot be undone. Items with any stock history are never deleted; they can only be deactivated.</ConfirmDialog>}
        </div>
    );
};

export default InventoryMasters;
