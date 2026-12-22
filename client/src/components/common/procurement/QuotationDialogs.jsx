import { useMemo, useRef, useState } from 'react';
import { FiPlus, FiTrash2 } from 'react-icons/fi';
import Button from '../Button';
import Input from '../Input';
import { newRequestKey } from '../leads/leadHooks';
import { useResource, useSubmit } from '../projects/projectHooks';
import { Badge, Dialog, ErrorNotice, FormError, SelectField } from '../projects/projectUi';
import { textareaClasses } from '../projects/projectStyles';
import { procurementApi, productApi, vendorApi } from './procurementApi';
import { INR, cap, tone } from './procurementFormat';
import { usePermissions } from '../permissions/permissionContext';

const blankLine = () => ({ key: Math.random().toString(36).slice(2), product_id: '', description: '', unit: 'Nos', quantity: '1', unit_price: '', discount_pct: '', tax_rate: '' });

// Rough preview only: the server recalculates every amount (exact paise arithmetic) when the quotation is saved.
const preview = (lines) => lines.reduce((t, l) => {
    const gross = (Number(l.quantity) || 0) * (Number(l.unit_price) || 0);
    const disc = gross * ((Number(l.discount_pct) || 0) / 100);
    return { sub: t.sub + gross, disc: t.disc + disc, tax: t.tax + (gross - disc) * ((Number(l.tax_rate) || 0) / 100) };
}, { sub: 0, disc: 0, tax: 0 });

/** Create or edit (draft only) a quotation: vendor, optional bid package, validity, repeatable line items. */
export const QuotationFormDialog = ({ projectId, quotation, items, bids, onClose, onSaved }) => {
    const vendors = useResource((signal) => vendorApi.list({ limit: 100 }, signal), []);
    const products = useResource((signal) => productApi.list({ status: 'active', limit: 100 }, signal), []);
    const requestKey = useRef(newRequestKey());
    const [f, setF] = useState({ vendor_id: quotation?.vendor_id ?? '', bid_package_id: quotation?.bid_package_id ?? '', valid_until: quotation?.valid_until ?? '', delivery_terms: quotation?.delivery_terms ?? '', payment_terms: quotation?.payment_terms ?? '', notes: quotation?.notes ?? '' });
    const [lines, setLines] = useState(items?.length ? items.map((i) => ({ key: String(i.id), product_id: i.product_id ?? '', description: i.description, unit: i.unit, quantity: String(i.quantity), unit_price: String(i.unit_price), discount_pct: String(i.discount_pct || ''), tax_rate: String(i.tax_rate || '') })) : [blankLine()]);
    const { busy, error, run } = useSubmit(onClose);
    const set = (k) => (e) => setF((c) => ({ ...c, [k]: e.target ? e.target.value : e }));
    const setLine = (key, k, val) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, [k]: val } : l)));
    const pick = (key, productId) => {
        const p = (products.data?.products ?? []).find((x) => String(x.id) === productId);
        setLines((ls) => ls.map((l) => (l.key === key ? { ...l, product_id: productId, ...(p ? { description: p.name, unit: p.unit, unit_price: String(p.default_price) } : {}) } : l)));
    };
    const t = useMemo(() => preview(lines), [lines]);
    const save = () => run(async () => {
        const body = { ...f, vendor_id: Number(f.vendor_id) || undefined, bid_package_id: f.bid_package_id ? Number(f.bid_package_id) : null, valid_until: f.valid_until || null,
            items: lines.map((l) => ({ product_id: l.product_id ? Number(l.product_id) : undefined, description: l.description, unit: l.unit, quantity: Number(l.quantity), unit_price: l.unit_price === '' ? undefined : Number(l.unit_price), discount_pct: Number(l.discount_pct) || 0, tax_rate: Number(l.tax_rate) || 0 })) };
        if (quotation) await procurementApi.updateQuotation(projectId, quotation.id, { ...body, version: quotation.version });
        else await procurementApi.createQuotation(projectId, body, requestKey.current);
        onSaved();
    });
    return (
        <Dialog id="quotation-form" title={quotation ? `Edit ${quotation.quote_no}` : 'Make quotation'} wide onClose={onClose} footer={(<><Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? 'Saving…' : 'Save quotation'} onClick={save} disabled={busy} /></>)}>
            {(vendors.error || products.error) && <ErrorNotice message={vendors.error || products.error} onRetry={() => { vendors.reload(); products.reload(); }} />}
            <div className="grid gap-3 sm:grid-cols-2">
                <SelectField label="Vendor" required value={String(f.vendor_id)} onChange={set('vendor_id')} placeholder="Select an active vendor" options={(vendors.data?.vendors ?? []).map((v) => ({ value: String(v.id), label: v.name }))} />
                <SelectField label="Bid package (optional)" value={String(f.bid_package_id ?? '')} onChange={set('bid_package_id')} placeholder="Not part of a bid" options={(bids ?? []).filter((b) => b.status === 'open').map((b) => ({ value: String(b.id), label: `${b.bid_no} ${b.title}` }))} />
                <Input label="Valid until" type="date" value={f.valid_until} onChange={set('valid_until')} />
            </div>
            <div className="flex flex-col gap-2">
                <h3 className="text-xs font-semibold text-(--cms-muted)">Line items</h3>
                {lines.map((l, i) => (
                    <div key={l.key} className="cms-panel grid gap-2 p-2 sm:grid-cols-12">
                        <div className="sm:col-span-12"><SelectField label={`Line ${i + 1} product (optional)`} value={String(l.product_id)} onChange={(x) => pick(l.key, x)} placeholder="Free-text item" options={(products.data?.products ?? []).map((p) => ({ value: String(p.id), label: `${p.name} (${p.unit})` }))} /></div>
                        <div className="sm:col-span-6"><Input label="Description" value={l.description} onChange={(e) => setLine(l.key, 'description', e.target.value)} /></div>
                        <div className="sm:col-span-2"><Input label="Unit" value={l.unit} onChange={(e) => setLine(l.key, 'unit', e.target.value)} /></div>
                        <div className="sm:col-span-2"><Input label="Qty" type="number" min="0" step="0.001" value={l.quantity} onChange={(e) => setLine(l.key, 'quantity', e.target.value)} /></div>
                        <div className="sm:col-span-2"><Input label="Unit price" type="number" min="0" step="0.01" value={l.unit_price} onChange={(e) => setLine(l.key, 'unit_price', e.target.value)} /></div>
                        <div className="sm:col-span-3"><Input label="Discount %" type="number" min="0" max="100" step="0.01" value={l.discount_pct} onChange={(e) => setLine(l.key, 'discount_pct', e.target.value)} /></div>
                        <div className="sm:col-span-3"><Input label="GST / tax %" type="number" min="0" max="100" step="0.01" value={l.tax_rate} onChange={(e) => setLine(l.key, 'tax_rate', e.target.value)} /></div>
                        <div className="flex items-end justify-end sm:col-span-6">{lines.length > 1 && <button type="button" aria-label={`Remove line ${i + 1}`} className="text-(--cms-muted) hover:text-(--cms-danger)" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><FiTrash2 size={16} /></button>}</div>
                    </div>
                ))}
                <div><Button text="Add line" variant="secondary" icon={FiPlus} onClick={() => setLines((ls) => [...ls, blankLine()])} /></div>
            </div>
            <p className="text-[13px] text-(--cms-muted)">Preview: subtotal {INR(t.sub)} · discount {INR(t.disc)} · tax {INR(t.tax)} · total {INR(t.sub - t.disc + t.tax)}. The server calculates the final amounts when you save.</p>
            <div className="grid gap-3 sm:grid-cols-2">
                <Input label="Delivery terms" value={f.delivery_terms} onChange={set('delivery_terms')} />
                <Input label="Payment terms" value={f.payment_terms} onChange={set('payment_terms')} />
            </div>
            <label className="text-xs font-semibold text-(--cms-ink-2)">Notes and terms<textarea rows={2} className={`${textareaClasses} mt-1.5 font-normal`} value={f.notes} onChange={set('notes')} /></label>
            <FormError message={error} />
        </Dialog>
    );
};

/** Quotation details with every lifecycle action the signed-in role may perform (the server enforces them too). */
export const QuotationDetailDialog = ({ projectId, id, onClose, onChanged, onEdit, onOpenPo }) => {
    const { can } = usePermissions();
    const { data, error, loading, reload } = useResource((signal) => procurementApi.quotation(projectId, id, signal), [id]);
    const [note, setNote] = useState('');
    const act = useSubmit(() => {});
    const q = data?.quotation;
    const run = (action, body) => act.run(async () => { const r = await procurementApi.quotationAction(projectId, id, action, { ...body, version: q.version }); onChanged(); reload(); return r; });
    const convert = useSubmit(() => {});
    const doConvert = () => convert.run(async () => { const r = await procurementApi.convert(projectId, id, {}); onChanged(); onOpenPo(r.purchase_order.id); });
    return (
        <Dialog id="quotation-detail" title={q ? `${q.quote_no} · ${q.vendor_name}` : 'Quotation'} wide onClose={onClose}>
            {loading && <p className="text-(--cms-muted)">Loading…</p>}
            {error && <ErrorNotice message={error} onRetry={reload} />}
            {q && (
                <>
                    <div className="flex flex-wrap items-center gap-2"><Badge tone={tone(q.status)}>{cap(q.status)}</Badge>{q.valid_until && <Badge>Valid until {q.valid_until}</Badge>}{q.bid_no && <Badge tone="info">{q.bid_no}</Badge>}</div>
                    <div className="cms-panel overflow-x-auto"><table className="w-full min-w-[560px] text-left text-[13px]">
                        <thead><tr className="border-b border-(--cms-line) text-xs text-(--cms-muted)"><th className="px-3 py-2">#</th><th className="px-3 py-2">Item</th><th className="px-3 py-2">Qty</th><th className="px-3 py-2 text-right">Price</th><th className="px-3 py-2 text-right">Disc %</th><th className="px-3 py-2 text-right">Tax %</th><th className="px-3 py-2 text-right">Total</th></tr></thead>
                        <tbody>{data.items.map((i) => <tr key={i.id} className="border-b border-(--cms-line) last:border-0"><td className="px-3 py-2">{i.line_no}</td><td className="px-3 py-2">{i.description}</td><td className="px-3 py-2">{i.quantity} {i.unit}</td><td className="px-3 py-2 text-right">{INR(i.unit_price)}</td><td className="px-3 py-2 text-right">{i.discount_pct}</td><td className="px-3 py-2 text-right">{i.tax_rate}</td><td className="px-3 py-2 text-right">{INR(i.line_total)}</td></tr>)}</tbody>
                    </table></div>
                    <p className="text-right text-[13px]">Subtotal {INR(q.subtotal)} · Discount {INR(q.discount_total)} · Tax {INR(q.tax_total)} · <strong>Total {INR(q.grand_total)}</strong></p>
                    {[['Delivery terms', q.delivery_terms], ['Payment terms', q.payment_terms], ['Notes', q.notes], ['Review note', q.review_note]].filter(([, v]) => v).map(([k, v]) => <p key={k} className="text-[13px]"><span className="text-(--cms-muted)">{k}: </span>{v}</p>)}
                    <div className="flex flex-wrap gap-2 border-t border-(--cms-line) pt-3">
                        {(data.can_manage && can('procurement.manage')) && q.status === 'draft' && <><Button text="Edit" variant="secondary" onClick={() => onEdit(q, data.items)} /><Button text="Submit for review" onClick={() => run('submit')} disabled={act.busy} /></>}
                        {(data.can_manage && can('procurement.manage')) && q.status === 'submitted' && <Button text="Start review" onClick={() => run('review')} disabled={act.busy} />}
                        {data.can_approve && q.status === 'under_review' && <Button text="Approve" onClick={() => run('approve')} disabled={act.busy} />}
                        {(data.can_manage && can('procurement.manage')) && q.status === 'approved' && <Button text={convert.busy ? 'Converting…' : 'Convert to purchase order'} onClick={doConvert} disabled={convert.busy} />}
                        {q.status === 'converted' && q.purchase_order_id && <Button text="Open purchase order" variant="secondary" onClick={() => onOpenPo(q.purchase_order_id)} />}
                        {(data.can_manage && can('procurement.manage')) && ['draft', 'submitted', 'under_review', 'approved'].includes(q.status) && <Button text="Cancel quotation" variant="secondary" onClick={() => run('cancel', { note: note || undefined })} disabled={act.busy} />}
                    </div>
                    {data.can_approve && ['submitted', 'under_review'].includes(q.status) && (
                        <div className="flex flex-col gap-2 sm:flex-row"><input className="cms-panel min-w-0 flex-1 px-3 py-2" placeholder="Reason (required to reject)" value={note} onChange={(e) => setNote(e.target.value)} /><Button text="Reject" variant="danger" onClick={() => run('reject', { note })} disabled={act.busy} /></div>
                    )}
                    <FormError message={act.error || convert.error} />
                </>
            )}
        </Dialog>
    );
};
