import { useRef, useState } from 'react';
import { FiPlus, FiTrash2 } from 'react-icons/fi';
import Button from '../Button';
import Input from '../Input';
import { newRequestKey } from '../leads/leadHooks';
import { useResource, useSubmit } from '../projects/projectHooks';
import { Badge, Dialog, ErrorNotice, FormError } from '../projects/projectUi';
import { textareaClasses } from '../projects/projectStyles';
import { procurementApi, vendorApi } from './procurementApi';
import { INR, cap, tone } from './procurementFormat';
import { usePermissions } from '../permissions/permissionContext';

export const BidFormDialog = ({ projectId, onClose, onSaved }) => {
    const vendors = useResource((signal) => vendorApi.list({ limit: 100 }, signal), []);
    const key = useRef(newRequestKey());
    const [f, setF] = useState({ title: '', scope: '', deadline: '' });
    const [items, setItems] = useState([{ description: '', unit: '', quantity: '' }]);
    const [picked, setPicked] = useState([]);
    const { busy, error, run } = useSubmit(onClose);
    const save = () => run(async () => {
        await procurementApi.createBid(projectId, { ...f, deadline: f.deadline || null, vendor_ids: picked, items: items.filter((i) => i.description.trim()).map((i) => ({ ...i, quantity: i.quantity === '' ? undefined : Number(i.quantity) })) }, key.current);
        onSaved();
    });
    const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
    return (
        <Dialog id="bid-form" title="Create bid package" wide onClose={onClose} footer={(<><Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? 'Saving…' : 'Create bid package'} onClick={save} disabled={busy} /></>)}>
            <Input label="Title" required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
            <Input label="Quotation submission deadline" type="date" value={f.deadline} onChange={(e) => setF({ ...f, deadline: e.target.value })} />
            <label className="text-xs font-semibold text-(--cms-ink-2)">Scope<textarea rows={2} className={`${textareaClasses} mt-1.5 font-normal`} value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value })} /></label>
            <div className="flex flex-col gap-2"><h3 className="text-xs font-semibold text-(--cms-muted)">Item requirements</h3>
                {items.map((it, i) => (
                    <div key={i} className="grid grid-cols-12 items-end gap-2">
                        <div className="col-span-6"><Input label={i === 0 ? 'Description' : undefined} aria-label="Description" value={it.description} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} /></div>
                        <div className="col-span-2"><Input aria-label="Unit" placeholder="Unit" value={it.unit} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)))} /></div>
                        <div className="col-span-3"><Input aria-label="Quantity" placeholder="Qty" type="number" min="0" value={it.quantity} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} /></div>
                        <button type="button" aria-label="Remove item" className="col-span-1 pb-3 text-(--cms-muted) hover:text-(--cms-danger)" onClick={() => setItems(items.filter((_, j) => j !== i))}><FiTrash2 size={16} /></button>
                    </div>
                ))}
                <div><Button text="Add item" variant="secondary" icon={FiPlus} onClick={() => setItems([...items, { description: '', unit: '', quantity: '' }])} /></div>
            </div>
            <fieldset className="flex flex-col gap-1"><legend className="mb-1 text-xs font-semibold text-(--cms-muted)">Eligible vendors (active only)</legend>
                {vendors.error && <ErrorNotice message={vendors.error} onRetry={vendors.reload} />}
                {(vendors.data?.vendors ?? []).map((v) => <label key={v.id} className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={picked.includes(v.id)} onChange={() => toggle(v.id)} />{v.name} <span className="text-(--cms-muted)">({cap(v.vendor_type)})</span></label>)}
                {vendors.data && !vendors.data.vendors.length && <p className="text-[13px] text-(--cms-muted)">No active vendors. Add vendors first.</p>}
            </fieldset>
            <FormError message={error} />
        </Dialog>
    );
};

/** Side-by-side comparison of the quotations recorded for a bid package, plus the award decision (never automatic). */
export const BidDetailDialog = ({ projectId, id, onClose, onChanged, onQuote }) => {
    const { can } = usePermissions();
    const { data, error, loading, reload } = useResource((signal) => procurementApi.bid(projectId, id, signal), [id]);
    const [note, setNote] = useState('');
    const [choice, setChoice] = useState('');
    const act = useSubmit(() => {});
    const b = data?.bid_package;
    const run = (action, body) => act.run(async () => { await procurementApi.bidAction(projectId, id, action, body); onChanged(); reload(); });
    return (
        <Dialog id="bid-detail" title={b ? `${b.bid_no} · ${b.title}` : 'Bid package'} wide onClose={onClose}>
            {loading && <p className="text-(--cms-muted)">Loading…</p>}
            {error && <ErrorNotice message={error} onRetry={reload} />}
            {b && (
                <>
                    <div className="flex flex-wrap items-center gap-2"><Badge tone={tone(b.status)}>{cap(b.status)}</Badge>{b.deadline && <Badge>Deadline {b.deadline}</Badge>}</div>
                    {b.scope && <p className="text-[13px]">{b.scope}</p>}
                    {b.items?.length > 0 && <ul className="list-disc ps-5 text-[13px]">{b.items.map((i, n) => <li key={n}>{i.description}{i.quantity ? ` — ${i.quantity} ${i.unit ?? ''}` : ''}</li>)}</ul>}
                    <p className="text-[13px] text-(--cms-muted)">Invited: {data.vendors.map((v) => v.name).join(', ') || '—'}</p>
                    <h3 className="text-xs font-semibold text-(--cms-muted)">Quotation comparison</h3>
                    {data.comparison.length === 0 ? <p className="text-[13px] text-(--cms-muted)">No quotations recorded yet. Record one from the Quotations tab and choose this bid package.</p> : (
                        <div className="cms-panel overflow-x-auto"><table className="w-full min-w-[640px] text-left text-[13px]">
                            <thead><tr className="border-b border-(--cms-line) text-xs text-(--cms-muted)"><th className="px-3 py-2" /><th className="px-3 py-2">Vendor</th><th className="px-3 py-2">Quotation</th><th className="px-3 py-2">Status</th><th className="px-3 py-2 text-right">Total</th><th className="px-3 py-2">Terms</th></tr></thead>
                            <tbody>{data.comparison.map((c) => (
                                <tr key={c.id} className="border-b border-(--cms-line) last:border-0">
                                    <td className="px-3 py-2">{(data.can_award && can('procurement.manage')) && b.status !== 'awarded' && b.status !== 'cancelled' && <input type="radio" name="award" aria-label={`Select ${c.vendor_name}`} checked={choice === String(c.id)} onChange={() => setChoice(String(c.id))} />}</td>
                                    <td className="px-3 py-2 font-semibold text-(--cms-ink)">{c.vendor_name} {c.is_awarded && <Badge tone="success">Awarded</Badge>}</td>
                                    <td className="px-3 py-2"><button type="button" className="text-primary underline" onClick={() => onQuote(c.id)}>{c.quote_no}</button></td>
                                    <td className="px-3 py-2"><Badge tone={tone(c.status)}>{cap(c.status)}</Badge></td>
                                    <td className="px-3 py-2 text-right tabular-nums">{INR(c.grand_total)} {c.is_lowest && <span className="text-xs text-(--cms-muted)">(lowest)</span>}</td>
                                    <td className="px-3 py-2">{[c.payment_terms, c.delivery_terms].filter(Boolean).join(' · ') || '—'}</td>
                                </tr>))}</tbody>
                        </table></div>
                    )}
                    <div className="flex flex-wrap gap-2 border-t border-(--cms-line) pt-3">
                        {(data.can_manage && can('procurement.manage')) && b.status === 'open' && <Button text="Close bidding" variant="secondary" onClick={() => run('close')} disabled={act.busy} />}
                        {(data.can_manage && can('procurement.manage')) && ['open', 'closed'].includes(b.status) && <Button text="Cancel package" variant="secondary" onClick={() => run('cancel')} disabled={act.busy} />}
                    </div>
                    {(data.can_award && can('procurement.manage')) && ['open', 'closed'].includes(b.status) && data.comparison.length > 0 && (
                        <div className="flex flex-col gap-2 sm:flex-row"><input className="cms-panel min-w-0 flex-1 px-3 py-2" placeholder="Why this vendor? (required, kept in history)" value={note} onChange={(e) => setNote(e.target.value)} /><Button text="Award selected quotation" onClick={() => run('award', { quotation_id: Number(choice), note })} disabled={act.busy || !choice || !note} /></div>
                    )}
                    <FormError message={act.error} />
                </>
            )}
        </Dialog>
    );
};
