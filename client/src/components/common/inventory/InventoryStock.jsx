import { useUrlSearch } from '../search/useUrlSearch';
import { useState } from 'react';
import Button from '../Button';
import { useDebounced, newRequestKey } from '../leads/leadHooks';
import { Badge, Dialog, ErrorNotice, FormError, StatCard } from '../projects/projectUi';
import { useResource, useSubmit } from '../projects/projectHooks';
import { inventoryApi } from './inventoryApi';
import { money, opts, qtyText } from './inventoryFormat';
import { DataTable, Input, Pager, Select, Skeleton, TextArea, Toolbar } from './inventoryUi';
import InventoryExport from './InventoryExport';

const AdjustDialog = ({ row, locations, materials, reasons, onClose, onDone }) => {
    const [v, setV] = useState({ location_id: row?.location_id ?? '', material_id: row?.material_id ?? '', mode: 'decrease', qty: '', reason: 'damaged', notes: '', unit_cost: '' });
    const [key] = useState(newRequestKey);
    const set = (patch) => setV((c) => ({ ...c, ...patch }));
    const { busy, error, run } = useSubmit(onDone);
    const submit = () => run(() => inventoryApi.adjust({
        location_id: v.location_id, material_id: v.material_id, reason: v.reason, notes: v.notes,
        ...(v.mode === 'count' ? { counted_qty: v.qty } : { direction: v.mode, qty: v.qty }),
        ...(v.mode !== 'decrease' && v.unit_cost !== '' ? { unit_cost: v.unit_cost } : {}),
    }, key));
    return (
        <Dialog id="adjust-title" title="Adjust stock" onClose={onClose} footer={<><Button text="Cancel" variant="secondary" onClick={onClose} /><Button text={busy ? 'Saving…' : 'Post adjustment'} onClick={submit} disabled={busy || !v.location_id || !v.material_id || v.qty === ''} /></>}>
            <p className="text-[13px] text-(--cms-muted)">Adjustments change the stock quantity only. They create no cash entry and no project cost, and are recorded in the movement history.</p>
            <Select label="Location" value={v.location_id} onChange={(x) => set({ location_id: x })} options={opts(locations)} />
            <Select label="Material" value={v.material_id} onChange={(x) => set({ material_id: x })} options={opts(materials, (m) => `${m.code} · ${m.name}`)} />
            <Select label="Type" value={v.mode} onChange={(x) => set({ mode: x })} options={[{ value: 'decrease', label: 'Decrease by quantity' }, { value: 'increase', label: 'Increase by quantity' }, { value: 'count', label: 'Set to counted quantity' }]} placeholder="Type" />
            <Input label={v.mode === 'count' ? 'Counted quantity' : 'Quantity'} type="number" min="0" step="any" inputMode="decimal" value={v.qty} onChange={(x) => set({ qty: x })} />
            {v.mode !== 'decrease' && <Input label="Unit cost for added stock (optional, defaults to the average cost)" type="number" min="0" step="any" inputMode="decimal" value={v.unit_cost} onChange={(x) => set({ unit_cost: x })} />}
            <Select label="Reason" value={v.reason} onChange={(x) => set({ reason: x })} options={Object.entries(reasons).map(([value, label]) => ({ value, label }))} placeholder="Reason" />
            <TextArea label="Notes" value={v.notes} onChange={(x) => set({ notes: x })} />
            <FormError message={error} />
        </Dialog>
    );
};

const InventoryStock = ({ isAdmin, notify }) => {
    const [f, setF] = useState(() => ({ search: new URLSearchParams(window.location.search).get('q') ?? '', location_id: '', category_id: '', availability: '' }));
    useUrlSearch((q) => setF((v) => ({ ...v, search: q })));
    const [page, setPage] = useState(1);
    const [adjust, setAdjust] = useState(null);
    const search = useDebounced(f.search);
    const params = { search, location_id: f.location_id, category_id: f.category_id, availability: f.availability };
    const stock = useResource((s) => inventoryApi.stock({ ...params, page, limit: 25 }, s), [search, f.location_id, f.category_id, f.availability, page]);
    const summary = useResource((s) => inventoryApi.summary(params, s), [search, f.location_id, f.category_id, f.availability]);
    const locations = useResource((s) => inventoryApi.locations({ status: 'active' }, s), []);
    const categories = useResource((s) => inventoryApi.categories(s), []);
    const materials = useResource((s) => (isAdmin ? inventoryApi.materials({ status: 'active', limit: 100 }, s) : Promise.resolve({ materials: [] })), [isAdmin]);
    const adjustments = useResource((s) => (isAdmin ? inventoryApi.adjustments({ limit: 1 }, s) : Promise.resolve({ reasons: {} })), [isAdmin]);
    const setFilter = (patch) => { setF((c) => ({ ...c, ...patch })); setPage(1); };
    const showCost = stock.data?.show_cost;
    const s = summary.data;
    const reload = () => { stock.reload(); summary.reload(); };

    const cols = [
        { h: 'Material', f: (r) => <div className="min-w-0"><p className="font-semibold text-(--cms-ink)">{r.material}</p><p className="text-xs text-(--cms-muted)">{r.code} · {r.category ?? 'Uncategorised'}</p></div> },
        { h: 'Location', f: (r) => r.location },
        { h: 'On hand', right: true, f: (r) => `${qtyText(r.on_hand)} ${r.unit}` },
        { h: 'Reserved', right: true, f: (r) => qtyText(r.reserved) },
        { h: 'Available', right: true, f: (r) => <span className={r.low_stock ? 'font-semibold text-(--cms-danger)' : ''}>{qtyText(r.available)}{r.low_stock && ' · Low'}</span> },
        { h: 'In transit', right: true, f: (r) => qtyText(r.in_transit) },
        ...(showCost ? [{ h: 'Avg cost', right: true, f: (r) => money(r.avg_cost) }, { h: 'Value', right: true, f: (r) => <>{money(r.stock_value)}{r.cost_review && <> <Badge tone="warning">Cost review</Badge></>}</> }] : []),
        ...(isAdmin ? [{ h: 'Action', f: (r) => <Button text="Adjust" variant="secondary" onClick={() => setAdjust(r)} /> }] : []),
    ];

    return (
        <div className="flex min-w-0 flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Stock lines" value={s?.lines ?? '—'} note={s ? `${s.materials} materials` : undefined} />
                {showCost !== false && <StatCard label="Stock value" value={s?.value === undefined ? '—' : money(s.value)} note="Weighted average cost" />}
                <StatCard label="In transit" value={s?.in_transit?.transfers ?? '—'} note={s?.in_transit?.value !== undefined ? money(s.in_transit.value) : 'transfers'} />
                <StatCard label="Low stock" value={s?.low_stock ?? '—'} tone={s?.low_stock ? 'text-(--cms-danger)' : ''} note={s?.cost_review ? `${s.cost_review} need cost review` : undefined} />
            </div>
            <Toolbar>
                <Input label="Search" value={f.search} onChange={(x) => setFilter({ search: x })} placeholder="Code or name" className="min-w-40 flex-1" />
                <Select label="Location" value={f.location_id} onChange={(x) => setFilter({ location_id: x })} options={opts(locations.data?.locations)} placeholder="All locations" className="min-w-40" />
                <Select label="Category" value={f.category_id} onChange={(x) => setFilter({ category_id: x })} options={opts(categories.data?.categories)} placeholder="All categories" className="min-w-36" />
                <Select label="Availability" value={f.availability} onChange={(x) => setFilter({ availability: x })} options={[{ value: 'in_stock', label: 'In stock' }, { value: 'out_of_stock', label: 'Out of stock' }]} placeholder="All" className="min-w-32" />
                <InventoryExport report="stock" params={params} notify={notify} />
                {isAdmin && <Button text="Adjust stock" onClick={() => setAdjust({})} />}
            </Toolbar>
            {stock.error ? <ErrorNotice message={stock.error} onRetry={stock.reload} /> : stock.loading ? <Skeleton /> : (
                <>
                    <DataTable rows={stock.data.rows} cols={cols} rowKey={(r) => `${r.material_id}-${r.location_id}`} empty={{ title: 'No stock to show', text: 'Receive goods into a warehouse to create stock. Site stores start empty and fill when a transfer is received.' }} />
                    <Pager total={stock.data.total} page={page} limit={25} onPage={setPage} />
                </>
            )}
            {adjust && (
                <AdjustDialog row={adjust} locations={locations.data?.locations ?? []} materials={materials.data?.materials ?? []} reasons={adjustments.data?.reasons ?? {}}
                    onClose={() => setAdjust(null)} onDone={() => { setAdjust(null); reload(); notify('Stock adjustment posted'); }} />
            )}
        </div>
    );
};

export default InventoryStock;
