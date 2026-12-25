import { useState } from 'react';
import Button from '../Button';
import { newRequestKey } from '../leads/leadHooks';
import { formatDate } from '../projects/projectFormat';
import { Badge, Dialog, ErrorNotice, FormError } from '../projects/projectUi';
import { useResource, useSubmit } from '../projects/projectHooks';
import { inventoryApi } from './inventoryApi';
import { money, opts, qtyText, statusLabel, today } from './inventoryFormat';
import { DataTable, Input, Pager, Select, Skeleton, TextArea } from './inventoryUi';
import InventoryExport from './InventoryExport';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const blankLine = () => ({ material_id: '', qty_received: '', qty_rejected: '', unit_cost: '', cost_unknown: false });

const ReceiptForm = ({ warehouses, materials, isAdmin, notify, onDone }) => {
    useLanguage();
    const [source, setSource] = useState('purchase_order');
    const [v, setV] = useState({ location_id: '', purchase_order_id: '', receipt_date: today(), delivery_ref: '', invoice_ref: '', notes: '' });
    const [lines, setLines] = useState([blankLine()]);
    const [key, setKey] = useState(newRequestKey);
    const set = (patch) => setV((c) => ({ ...c, ...patch }));
    const orders = useResource((s) => inventoryApi.orders({}, s), []);
    const po = useResource((s) => (v.purchase_order_id ? inventoryApi.orderLines(v.purchase_order_id, s) : Promise.resolve(null)), [v.purchase_order_id]);
    const { busy, error, run, setError } = useSubmit(() => {});

    const chooseOrder = (id) => { set({ purchase_order_id: id }); setLines([]); };
    const poLines = po.data?.items ?? [];
    const lineFor = (item) => lines.find((l) => l.po_item_id === item.po_item_id);
    const setPoLine = (item, patch) => setLines((cur) => {
        const found = cur.find((l) => l.po_item_id === item.po_item_id);
        const base = found ?? { po_item_id: item.po_item_id, material_id: item.materials?.length === 1 ? String(item.materials[0].id) : '', qty_received: '', qty_rejected: '', unit_cost: String(item.suggested_cost ?? '') };
        const next = { ...base, ...patch };
        return found ? cur.map((l) => (l.po_item_id === item.po_item_id ? next : l)) : [...cur, next];
    });
    const setDirect = (i, patch) => setLines((cur) => cur.map((l, n) => (n === i ? { ...l, ...patch } : l)));

    const payload = () => ({
        location_id: v.location_id, source, receipt_date: v.receipt_date, delivery_ref: v.delivery_ref, invoice_ref: v.invoice_ref, notes: v.notes,
        ...(source === 'purchase_order' ? { purchase_order_id: v.purchase_order_id } : {}),
        items: lines.filter((l) => Number(l.qty_received) > 0).map((l) => {
            const received = Number(l.qty_received); const rejected = Number(l.qty_rejected || 0);
            return {
                material_id: l.material_id, po_item_id: l.po_item_id, qty_received: received, qty_accepted: received - rejected, qty_rejected: rejected,
                ...(l.cost_unknown ? { cost_unknown: true } : l.unit_cost !== '' ? { unit_cost: Number(l.unit_cost) } : {}),
            };
        }),
    });
    const submit = () => run(async () => {
        const r = await inventoryApi.receive(payload(), key);
        notify(tr('inventory:InventoryReceive.goodsReceiptPosted', { grn_no: r.receipt.grn_no }));
        setLines(source === 'purchase_order' ? [] : [blankLine()]); setKey(newRequestKey());
        setV((c) => ({ ...c, delivery_ref: '', invoice_ref: '', notes: '' }));
        if (v.purchase_order_id) po.reload();
        orders.reload(); onDone();
    });
    const ready = v.location_id && lines.some((l) => Number(l.qty_received) > 0) && (source !== 'purchase_order' || v.purchase_order_id);

    return (
        <section className="cms-panel flex flex-col gap-3 p-4" aria-label={tr('inventory:InventoryReceive.newGoodsReceipt')}>
            <div className="flex flex-wrap items-end justify-between gap-2">
                <h2 className="text-base font-semibold text-(--cms-ink)">{tr('inventory:InventoryReceive.newGoodsReceipt')}</h2>
                <div className="flex gap-2" role="group" aria-label={tr('inventory:InventoryReceive.receiptSource')}>
                    {[['purchase_order', tr('common:more.t0df315bd')], ['direct', 'Direct receipt'], ...(isAdmin ? [['opening_stock', 'Opening stock']] : [])].map(([id, label]) => (
                        <button key={id} type="button" className="cms-tab shrink-0 border-b-2 border-transparent" aria-pressed={source === id} onClick={() => { setSource(id); setLines(id === 'purchase_order' ? [] : [blankLine()]); setError(''); }}>{tv(label)}</button>
                    ))}
                </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Select label={tr('inventory:InventoryReceive.receiveIntoWarehouse')} value={v.location_id} onChange={(x) => set({ location_id: x })} options={opts(warehouses)} placeholder={tr('inventory:InventoryReceive.selectWarehouse')} />
                {source === 'purchase_order' && <Select label={tr('common:shared.purchaseOrder')} value={v.purchase_order_id} onChange={chooseOrder} options={opts(orders.data?.orders, (o) => `${o.po_no} · ${o.vendor_name} · ${o.project_name}`)} placeholder={orders.loading ? tr('common:shared.loading') : tr('inventory:InventoryReceive.selectOrder')} />}
                <Input label={tr('inventory:InventoryReceive.receiptDate')} type="date" value={v.receipt_date} max={today()} onChange={(x) => set({ receipt_date: x })} />
                <Input label={source === 'direct' ? tr('inventory:InventoryReceive.deliveryChallanReference') : tr('inventory:InventoryReceive.deliveryReference')} value={v.delivery_ref} onChange={(x) => set({ delivery_ref: x })} />
                <Input label={tr('inventory:InventoryReceive.invoiceReference')} value={v.invoice_ref} onChange={(x) => set({ invoice_ref: x })} />
            </div>
            {orders.error && <ErrorNotice message={orders.error} onRetry={orders.reload} />}
            {source === 'purchase_order' && v.purchase_order_id && (po.error ? <ErrorNotice message={po.error} onRetry={po.reload} /> : po.loading ? <Skeleton /> : (
                <div className="flex flex-col gap-3">
                    {poLines.map((item) => {
                        const l = lineFor(item) ?? {};
                        return (
                            <div key={item.po_item_id} className="rounded-lg border border-(--cms-line) p-3">
                                <p className="text-[13px] font-semibold text-(--cms-ink)">{item.description} <span className="font-normal text-(--cms-muted)">{tr('inventory:InventoryReceive.orderedReceived', { ordered: qtyText(item.ordered), unit: item.unit, received: qtyText(item.received) })} <strong>{tr('inventory:InventoryReceive.remaining', { remaining: qtyText(item.remaining) })}</strong></span></p>
                                {item.remaining <= 0 ? <p className="mt-1 text-xs text-(--cms-muted)">{tr('inventory:InventoryReceive.fullyReceived')}</p> : (
                                    <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                                        <Select label={tr('common:shared.material')} value={l.material_id ?? ''} onChange={(x) => setPoLine(item, { material_id: x })} options={opts(item.materials, (m) => `${m.code} · ${m.name}`)} placeholder={item.materials?.length ? tr('inventory:InventoryReceive.selectMaterial') : tr('inventory:InventoryReceive.noMaterialWithThisUnit')} />
                                        <Input label={tr('inventory:InventoryReceive.quantityReceived')} type="number" min="0" step="any" inputMode="decimal" value={l.qty_received ?? ''} onChange={(x) => setPoLine(item, { qty_received: x })} />
                                        <Input label={tr('inventory:InventoryReceive.rejectedNotStocked')} type="number" min="0" step="any" inputMode="decimal" value={l.qty_rejected ?? ''} onChange={(x) => setPoLine(item, { qty_rejected: x })} />
                                        <Input label={tr('inventory:InventoryReceive.unitCostNetOfDiscount')} type="number" min="0" step="any" inputMode="decimal" value={l.unit_cost ?? String(item.suggested_cost ?? '')} onChange={(x) => setPoLine(item, { unit_cost: x })} />
                                    </div>
                                )}
                            </div>
                        );
                    })}
                    {po.data && !po.data.eligible && <p className="text-[13px] text-(--cms-danger)">{tr('inventory:InventoryReceive.thisPurchaseOrderIsNot')}</p>}
                </div>
            ))}
            {source !== 'purchase_order' && (
                <div className="flex flex-col gap-3">
                    {lines.map((l, i) => (
                        <div key={i} className="grid gap-3 rounded-lg border border-(--cms-line) p-3 sm:grid-cols-2 lg:grid-cols-5">
                            <Select label={tr('common:shared.material')} value={l.material_id} onChange={(x) => setDirect(i, { material_id: x })} options={opts(materials, (m) => `${m.code} · ${m.name} (${m.unit})`)} className="lg:col-span-2" />
                            <Input label={tr('common:shared.quantity')} type="number" min="0" step="any" inputMode="decimal" value={l.qty_received} onChange={(x) => setDirect(i, { qty_received: x })} />
                            <Input label={tr('inventory:InventoryReceive.unitCost')} type="number" min="0" step="any" inputMode="decimal" value={l.unit_cost} disabled={l.cost_unknown} onChange={(x) => setDirect(i, { unit_cost: x })} />
                            <div className="flex items-end justify-between gap-2">
                                <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={l.cost_unknown} onChange={(e) => setDirect(i, { cost_unknown: e.target.checked })} />{tr('inventory:InventoryReceive.costUnknown')}</label>
                                {lines.length > 1 && <Button text={tr('common:shared.remove')} variant="secondary" onClick={() => setLines((c) => c.filter((_, n) => n !== i))} />}
                            </div>
                        </div>
                    ))}
                    <div><Button text={tr('common:shared.addLine')} variant="secondary" onClick={() => setLines((c) => [...c, blankLine()])} /></div>
                </div>
            )}
            <TextArea label={tr('common:shared.notes')} value={v.notes} onChange={(x) => set({ notes: x })} />
            <FormError message={error} />
            <div><Button text={busy ? tr('inventory:InventoryReceive.posting') : tr('inventory:InventoryReceive.postGoodsReceipt')} onClick={submit} disabled={busy || !ready} /></div>
        </section>
    );
};

const ReceiptDialog = ({ id, onClose }) => {
    useLanguage();
    const r = useResource((s) => inventoryApi.receipt(id, s), [id]);
    const g = r.data?.receipt;
    return (
        <Dialog id="grn-title" title={g ? g.grn_no : tr('inventory:InventoryReceive.goodsReceipt')} onClose={onClose} wide>
            {r.error ? <ErrorNotice message={r.error} onRetry={r.reload} /> : !g ? <Skeleton /> : (
                <>
                    <p>{formatDate(g.receipt_date)} · {g.location} · {statusLabel(g.source)}{g.po_no && ` · ${g.po_no}`}{g.vendor && ` · ${g.vendor}`}</p>
                    <DataTable rows={g.items} empty={{ title: tr('common:shared.noLines') }} cols={[
                        { h: tr('common:more.td8169782'), f: (i) => `${i.code} · ${i.material}` },
                        { h: tr('common:more.t27548c4f'), right: true, f: (i) => `${qtyText(i.qty_received)} ${i.unit}` },
                        { h: tr('common:more.t61a0572c'), right: true, f: (i) => qtyText(i.qty_accepted) },
                        { h: tr('common:more.t27eeb7a2'), right: true, f: (i) => qtyText(i.qty_rejected) },
                        { h: tr('common:more.tb16e07e0'), right: true, f: (i) => (i.cost_unknown ? <Badge tone="warning">{tr('inventory:InventoryReceive.unknown')}</Badge> : money(i.unit_cost)) },
                    ]} />
                </>
            )}
        </Dialog>
    );
};

const InventoryReceive = ({ notify, canReceive, isAdmin, isEngineer }) => {
    useLanguage();
    const [page, setPage] = useState(1);
    const [open, setOpen] = useState(null);
    const [search, setSearch] = useState('');
    const warehouses = useResource((s) => inventoryApi.locations({ kind: 'warehouse', status: 'active' }, s), []);
    const none = Promise.resolve({ rows: [], total: 0 });
    const materials = useResource((s) => inventoryApi.materials({ status: 'active', limit: 100 }, s), []);
    const list = useResource((s) => (isEngineer ? none : inventoryApi.receipts({ page, limit: 15, search }, s)), [page, search, isEngineer]);
    return (
        <div className="flex min-w-0 flex-col gap-4">
            {canReceive ? <ReceiptForm warehouses={warehouses.data?.locations ?? []} materials={materials.data?.materials ?? []} isAdmin={isAdmin} notify={notify} onDone={list.reload} />
                : <p className="cms-panel p-4 text-[13px] text-(--cms-muted)">{tr('inventory:InventoryReceive.receivingGoodsIsLimitedTo')}</p>}
            {!isEngineer && <div className="flex flex-wrap items-end justify-between gap-2">
                <h2 className="text-base font-semibold text-(--cms-ink)">{tr('inventory:InventoryReceive.goodsReceipts')}</h2>
                <div className="flex flex-wrap items-end gap-2"><Input label={tr('common:shared.search')} value={search} onChange={(x) => { setSearch(x); setPage(1); }} placeholder={tr('inventory:InventoryReceive.grnPoReference')} /><InventoryExport report="receipts" params={{ search }} notify={notify} /></div>
            </div>}
            {isEngineer ? null : list.error ? <ErrorNotice message={list.error} onRetry={list.reload} /> : list.loading ? <Skeleton /> : (
                <>
                    <DataTable rows={list.data.rows} onRow={(r) => setOpen(r.id)} empty={{ title: tr('inventory:InventoryReceive.noGoodsReceiptsYet'), text: tr('inventory:InventoryReceive.receiptsAppearHereOnceGoods') }} cols={[
                        { h: tr('common:more.t174053a3'), f: (r) => <span className="font-semibold text-(--cms-ink)">{r.grn_no}</span> },
                        { h: tr('common:more.teb9a4bc1'), f: (r) => formatDate(r.receipt_date) },
                        { h: tr('common:more.t298dff72'), f: (r) => r.location },
                        { h: tr('common:more.t6da13add'), f: (r) => <>{statusLabel(r.source)}{r.po_no && ` · ${r.po_no}`}</> },
                        { h: tr('common:more.td96159ff'), f: (r) => r.vendor ?? '—' },
                        { h: tr('common:more.tc6fd3870'), right: true, f: (r) => r.lines },
                        { h: tr('common:more.t8dce170d'), right: true, f: (r) => money(r.total_value) },
                    ]} />
                    <Pager total={list.data.total} page={page} limit={15} onPage={setPage} />
                </>
            )}
            {open && <ReceiptDialog id={open} onClose={() => setOpen(null)} />}
        </div>
    );
};

export default InventoryReceive;
