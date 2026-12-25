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
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

export const BidFormDialog = ({ projectId, onClose, onSaved }) => {
    useLanguage();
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
        <Dialog id="bid-form" title={tr('procurement:BidDialogs.createBidPackage')} wide onClose={onClose} footer={(<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? tr('common:shared.saving') : tr('procurement:BidDialogs.createBidPackage')} onClick={save} disabled={busy} /></>)}>
            <Input label={tr('common:shared.title')} required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
            <Input label={tr('procurement:BidDialogs.quotationSubmissionDeadline')} type="date" value={f.deadline} onChange={(e) => setF({ ...f, deadline: e.target.value })} />
            <label className="text-xs font-semibold text-(--cms-ink-2)">{tr('procurement:BidDialogs.scope')}<textarea rows={2} className={`${textareaClasses} mt-1.5 font-normal`} value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value })} /></label>
            <div className="flex flex-col gap-2"><h3 className="text-xs font-semibold text-(--cms-muted)">{tr('procurement:BidDialogs.itemRequirements')}</h3>
                {items.map((it, i) => (
                    <div key={i} className="grid grid-cols-12 items-end gap-2">
                        <div className="col-span-6"><Input label={i === 0 ? tr('common:shared.description') : undefined} aria-label={tr('common:shared.description')} value={it.description} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} /></div>
                        <div className="col-span-2"><Input aria-label={tr('common:shared.unit')} placeholder={tr('common:shared.unit')} value={it.unit} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)))} /></div>
                        <div className="col-span-3"><Input aria-label={tr('common:shared.quantity')} placeholder={tr('common:shared.qty')} type="number" min="0" value={it.quantity} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} /></div>
                        <button type="button" aria-label={tr('common:shared.removeItem')} className="col-span-1 pb-3 text-(--cms-muted) hover:text-(--cms-danger)" onClick={() => setItems(items.filter((_, j) => j !== i))}><FiTrash2 size={16} /></button>
                    </div>
                ))}
                <div><Button text={tr('common:shared.addItem')} variant="secondary" icon={FiPlus} onClick={() => setItems([...items, { description: '', unit: '', quantity: '' }])} /></div>
            </div>
            <fieldset className="flex flex-col gap-1"><legend className="mb-1 text-xs font-semibold text-(--cms-muted)">{tr('procurement:BidDialogs.eligibleVendorsActiveOnly')}</legend>
                {vendors.error && <ErrorNotice message={vendors.error} onRetry={vendors.reload} />}
                {(vendors.data?.vendors ?? []).map((v) => <label key={v.id} className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={picked.includes(v.id)} onChange={() => toggle(v.id)} />{v.name} <span className="text-(--cms-muted)">({cap(v.vendor_type)})</span></label>)}
                {vendors.data && !vendors.data.vendors.length && <p className="text-[13px] text-(--cms-muted)">{tr('procurement:BidDialogs.noActiveVendorsAddVendors')}</p>}
            </fieldset>
            <FormError message={error} />
        </Dialog>
    );
};

/** Side-by-side comparison of the quotations recorded for a bid package, plus the award decision (never automatic). */
export const BidDetailDialog = ({ projectId, id, onClose, onChanged, onQuote }) => {
    useLanguage();
    const { can } = usePermissions();
    const { data, error, loading, reload } = useResource((signal) => procurementApi.bid(projectId, id, signal), [id]);
    const [note, setNote] = useState('');
    const [choice, setChoice] = useState('');
    const act = useSubmit(() => {});
    const b = data?.bid_package;
    const run = (action, body) => act.run(async () => { await procurementApi.bidAction(projectId, id, action, body); onChanged(); reload(); });
    return (
        <Dialog id="bid-detail" title={b ? `${b.bid_no} · ${b.title}` : tr('procurement:BidDialogs.bidPackage')} wide onClose={onClose}>
            {loading && <p className="text-(--cms-muted)">{tr('common:shared.loading')}</p>}
            {error && <ErrorNotice message={error} onRetry={reload} />}
            {b && (
                <>
                    <div className="flex flex-wrap items-center gap-2"><Badge tone={tone(b.status)}>{tv(cap(b.status))}</Badge>{b.deadline && <Badge>{tr('procurement:BidDialogs.deadline', { deadline: b.deadline })}</Badge>}</div>
                    {b.scope && <p className="text-[13px]">{b.scope}</p>}
                    {b.items?.length > 0 && <ul className="list-disc ps-5 text-[13px]">{b.items.map((i, n) => <li key={n}>{i.description}{i.quantity ? ` — ${i.quantity} ${i.unit ?? ''}` : ''}</li>)}</ul>}
                    <p className="text-[13px] text-(--cms-muted)">{tr('procurement:BidDialogs.invited')}: {data.vendors.map((v) => v.name).join(', ') || '—'}</p>
                    <h3 className="text-xs font-semibold text-(--cms-muted)">{tr('procurement:BidDialogs.quotationComparison')}</h3>
                    {data.comparison.length === 0 ? <p className="text-[13px] text-(--cms-muted)">{tr('procurement:BidDialogs.noQuotationsRecordedYetRecord')}</p> : (
                        <div className="cms-panel overflow-x-auto"><table className="w-full min-w-[640px] text-start text-[13px]">
                            <thead><tr className="border-b border-(--cms-line) text-xs text-(--cms-muted)"><th className="px-3 py-2" /><th className="px-3 py-2">{tr('common:shared.vendor')}</th><th className="px-3 py-2">{tr('procurement:BidDialogs.quotation')}</th><th className="px-3 py-2">{tr('common:shared.status')}</th><th className="px-3 py-2 text-end">{tr('common:shared.total')}</th><th className="px-3 py-2">{tr('procurement:BidDialogs.terms')}</th></tr></thead>
                            <tbody>{data.comparison.map((c) => (
                                <tr key={c.id} className="border-b border-(--cms-line) last:border-0">
                                    <td className="px-3 py-2">{(data.can_award && can('procurement.manage')) && b.status !== 'awarded' && b.status !== 'cancelled' && <input type="radio" name="award" aria-label={tr('procurement:BidDialogs.select', { vendor_name: c.vendor_name })} checked={choice === String(c.id)} onChange={() => setChoice(String(c.id))} />}</td>
                                    <td className="px-3 py-2 font-semibold text-(--cms-ink)">{c.vendor_name} {c.is_awarded && <Badge tone="success">{tr('procurement:BidDialogs.awarded')}</Badge>}</td>
                                    <td className="px-3 py-2"><button type="button" className="text-primary underline" onClick={() => onQuote(c.id)}>{c.quote_no}</button></td>
                                    <td className="px-3 py-2"><Badge tone={tone(c.status)}>{tv(cap(c.status))}</Badge></td>
                                    <td className="px-3 py-2 text-end tabular-nums">{INR(c.grand_total)} {c.is_lowest && <span className="text-xs text-(--cms-muted)">{tr('procurement:BidDialogs.lowest')}</span>}</td>
                                    <td className="px-3 py-2">{[c.payment_terms, c.delivery_terms].filter(Boolean).join(' · ') || '—'}</td>
                                </tr>))}</tbody>
                        </table></div>
                    )}
                    <div className="flex flex-wrap gap-2 border-t border-(--cms-line) pt-3">
                        {(data.can_manage && can('procurement.manage')) && b.status === 'open' && <Button text={tr('procurement:BidDialogs.closeBidding')} variant="secondary" onClick={() => run('close')} disabled={act.busy} />}
                        {(data.can_manage && can('procurement.manage')) && ['open', 'closed'].includes(b.status) && <Button text={tr('procurement:BidDialogs.cancelPackage')} variant="secondary" onClick={() => run('cancel')} disabled={act.busy} />}
                    </div>
                    {(data.can_award && can('procurement.manage')) && ['open', 'closed'].includes(b.status) && data.comparison.length > 0 && (
                        <div className="flex flex-col gap-2 sm:flex-row"><input className="cms-panel min-w-0 flex-1 px-3 py-2" placeholder={tr('procurement:BidDialogs.whyThisVendorRequiredKept')} value={note} onChange={(e) => setNote(e.target.value)} /><Button text={tr('procurement:BidDialogs.awardSelectedQuotation')} onClick={() => run('award', { quotation_id: Number(choice), note })} disabled={act.busy || !choice || !note} /></div>
                    )}
                    <FormError message={act.error} />
                </>
            )}
        </Dialog>
    );
};
