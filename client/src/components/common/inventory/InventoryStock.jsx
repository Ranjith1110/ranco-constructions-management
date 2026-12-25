import { tv } from '../../../i18n/values';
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
import { tr, useLanguage } from '../../../i18n';

const AdjustDialog = ({ row, locations, materials, reasons, onClose, onDone }) => {
    useLanguage();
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
        <Dialog id="adjust-title" title={tr('inventory:InventoryStock.adjustStock')} onClose={onClose} footer={<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} /><Button text={busy ? tr('common:shared.saving') : tr('inventory:InventoryStock.postAdjustment')} onClick={submit} disabled={busy || !v.location_id || !v.material_id || v.qty === ''} /></>}>
            <p className="text-[13px] text-(--cms-muted)">{tr('inventory:InventoryStock.adjustmentsChangeTheStockQuantity')}</p>
            <Select label={tr('common:shared.location')} value={v.location_id} onChange={(x) => set({ location_id: x })} options={opts(locations)} />
            <Select label={tr('common:shared.material')} value={v.material_id} onChange={(x) => set({ material_id: x })} options={opts(materials, (m) => `${m.code} · ${m.name}`)} />
            <Select label={tr('common:shared.type')} value={v.mode} onChange={(x) => set({ mode: x })} options={[{ value: 'decrease', label: tr('inventory:InventoryStock.decreaseByQuantity') }, { value: 'increase', label: tr('inventory:InventoryStock.increaseByQuantity') }, { value: 'count', label: tr('inventory:InventoryStock.setToCountedQuantity') }]} placeholder={tr('common:shared.type')} />
            <Input label={v.mode === 'count' ? tr('inventory:InventoryStock.countedQuantity') : tr('common:shared.quantity')} type="number" min="0" step="any" inputMode="decimal" value={v.qty} onChange={(x) => set({ qty: x })} />
            {v.mode !== 'decrease' && <Input label={tr('inventory:InventoryStock.unitCostForAddedStock')} type="number" min="0" step="any" inputMode="decimal" value={v.unit_cost} onChange={(x) => set({ unit_cost: x })} />}
            <Select label={tr('common:shared.reason')} value={v.reason} onChange={(x) => set({ reason: x })} options={Object.entries(reasons).map(([value, label]) => ({ value, label }))} placeholder={tr('common:shared.reason')} />
            <TextArea label={tr('common:shared.notes')} value={v.notes} onChange={(x) => set({ notes: x })} />
            <FormError message={error} />
        </Dialog>
    );
};

const InventoryStock = ({ isAdmin, notify }) => {
    useLanguage();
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
        { h: tv('Material'), f: (r) => <div className="min-w-0"><p className="font-semibold text-(--cms-ink)">{r.material}</p><p className="text-xs text-(--cms-muted)">{r.code} · {r.category ?? tr('inventory:InventoryStock.uncategorised')}</p></div> },
        { h: tv('Location'), f: (r) => r.location },
        { h: tv('On hand'), right: true, f: (r) => `${qtyText(r.on_hand)} ${r.unit}` },
        { h: tv('Reserved'), right: true, f: (r) => qtyText(r.reserved) },
        { h: tv('Available'), right: true, f: (r) => <span className={r.low_stock ? 'font-semibold text-(--cms-danger)' : ''}>{qtyText(r.available)}{r.low_stock && ` · ${tv('Low')}`}</span> },
        { h: tv('In transit'), right: true, f: (r) => qtyText(r.in_transit) },
        ...(showCost ? [{ h: tv('Avg cost'), right: true, f: (r) => money(r.avg_cost) }, { h: tv('Value'), right: true, f: (r) => <>{money(r.stock_value)}{r.cost_review && <> <Badge tone="warning">{tr('inventory:InventoryStock.costReview')}</Badge></>}</> }] : []),
        ...(isAdmin ? [{ h: tv('Action'), f: (r) => <Button text={tr('inventory:InventoryStock.adjust')} variant="secondary" onClick={() => setAdjust(r)} /> }] : []),
    ];

    return (
        <div className="flex min-w-0 flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label={tr('inventory:InventoryStock.stockLines')} value={s?.lines ?? '—'} note={s ? tr('common:more.taf5bd49b', { materials: s.materials }) : undefined} />
                {showCost !== false && <StatCard label={tr('inventory:InventoryStock.stockValue')} value={s?.value === undefined ? '—' : money(s.value)} note={tr('inventory:InventoryStock.weightedAverageCost')} />}
                <StatCard label={tr('inventory:InventoryStock.inTransit')} value={s?.in_transit?.transfers ?? '—'} note={s?.in_transit?.value !== undefined ? money(s.in_transit.value) : 'transfers'} />
                <StatCard label={tr('inventory:InventoryStock.lowStock')} value={s?.low_stock ?? '—'} tone={s?.low_stock ? 'text-(--cms-danger)' : ''} note={s?.cost_review ? tr('common:more.t0a7ac566', { cost_review: s.cost_review }) : undefined} />
            </div>
            <Toolbar>
                <Input label={tr('common:shared.search')} value={f.search} onChange={(x) => setFilter({ search: x })} placeholder={tr('inventory:InventoryStock.codeOrName')} className="min-w-40 flex-1" />
                <Select label={tr('common:shared.location')} value={f.location_id} onChange={(x) => setFilter({ location_id: x })} options={opts(locations.data?.locations)} placeholder={tr('inventory:InventoryStock.allLocations')} className="min-w-40" />
                <Select label={tr('common:shared.category')} value={f.category_id} onChange={(x) => setFilter({ category_id: x })} options={opts(categories.data?.categories)} placeholder={tr('common:shared.allCategories')} className="min-w-36" />
                <Select label={tr('inventory:InventoryStock.availability')} value={f.availability} onChange={(x) => setFilter({ availability: x })} options={[{ value: 'in_stock', label: tr('inventory:InventoryStock.inStock') }, { value: 'out_of_stock', label: tr('inventory:InventoryStock.outOfStock') }]} placeholder={tr('common:shared.all')} className="min-w-32" />
                <InventoryExport report="stock" params={params} notify={notify} />
                {isAdmin && <Button text={tr('inventory:InventoryStock.adjustStock')} onClick={() => setAdjust({})} />}
            </Toolbar>
            {stock.error ? <ErrorNotice message={stock.error} onRetry={stock.reload} /> : stock.loading ? <Skeleton /> : (
                <>
                    <DataTable rows={stock.data.rows} cols={cols} rowKey={(r) => `${r.material_id}-${r.location_id}`} empty={{ title: tr('inventory:InventoryStock.noStockToShow'), text: tr('inventory:InventoryStock.receiveGoodsIntoAWarehouse') }} />
                    <Pager total={stock.data.total} page={page} limit={25} onPage={setPage} />
                </>
            )}
            {adjust && (
                <AdjustDialog row={adjust} locations={locations.data?.locations ?? []} materials={materials.data?.materials ?? []} reasons={adjustments.data?.reasons ?? {}}
                    onClose={() => setAdjust(null)} onDone={() => { setAdjust(null); reload(); notify(tr('inventory:InventoryStock.stockAdjustmentPosted')); }} />
            )}
        </div>
    );
};

export default InventoryStock;
