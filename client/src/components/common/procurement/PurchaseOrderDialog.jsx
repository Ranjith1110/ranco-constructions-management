import { useRef, useState } from 'react';
import Button from '../Button';
import Input from '../Input';
import { newRequestKey } from '../leads/leadHooks';
import { saveBlob } from '../leads/downloadBlob';
import { useResource, useSubmit } from '../projects/projectHooks';
import { Badge, Dialog, ErrorNotice, FormError, SelectField, StatCard } from '../projects/projectUi';
import { procurementApi } from './procurementApi';
import { INR, cap, today, tone } from './procurementFormat';
import { usePermissions } from '../permissions/permissionContext';

const MODES = ['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Card', 'Other'].map((m) => ({ value: m, label: m }));

const PaymentForm = ({ projectId, po, onDone }) => {
    const key = useRef(newRequestKey());
    const [f, setF] = useState({ payment_type: po.paid_total > 0 ? 'partial' : 'advance', amount: '', paid_on: today(), payment_mode: 'Bank Transfer', reference: '', notes: '' });
    const set = (k) => (e) => setF((c) => ({ ...c, [k]: e.target ? e.target.value : e }));
    const { busy, error, run } = useSubmit(() => {});
    // One Idempotency-Key per open form: a double click or retry can never record the payment twice.
    const save = () => run(async () => { await procurementApi.pay(projectId, po.id, { ...f, amount: f.payment_type === 'full' ? undefined : Number(f.amount) }, key.current); onDone(); });
    return (
        <div className="cms-panel flex flex-col gap-3 p-3">
            <h3 className="text-xs font-semibold text-(--cms-muted)">Record vendor payment (outstanding {INR(po.outstanding)})</h3>
            <div className="grid gap-3 sm:grid-cols-2">
                <SelectField label="Payment type" value={f.payment_type} onChange={set('payment_type')} options={[{ value: 'advance', label: 'Advance' }, { value: 'partial', label: 'Partial' }, { value: 'full', label: 'Full (remaining balance)' }]} />
                {f.payment_type !== 'full' && <Input label="Amount (₹)" type="number" min="0" step="0.01" value={f.amount} onChange={set('amount')} />}
                <Input label="Payment date" type="date" max={today()} value={f.paid_on} onChange={set('paid_on')} />
                <SelectField label="Method" value={f.payment_mode} onChange={set('payment_mode')} options={MODES} />
                <Input label="Transaction reference" value={f.reference} onChange={set('reference')} />
                <Input label="Notes" value={f.notes} onChange={set('notes')} />
            </div>
            <FormError message={error} />
            <div><Button text={busy ? 'Recording…' : 'Record payment'} onClick={save} disabled={busy} /></div>
        </div>
    );
};

/** Purchase order: view, edit draft terms, issue, cancel, PDF / print, email, WhatsApp link and the payment history. */
const PurchaseOrderDialog = ({ projectId, id, onClose, onChanged }) => {
    const { can } = usePermissions();
    const { data, error, loading, reload } = useResource((signal) => procurementApi.order(projectId, id, signal), [id]);
    const [terms, setTerms] = useState(null);
    const [panel, setPanel] = useState('');
    const [reason, setReason] = useState('');
    const [recipient, setRecipient] = useState(null);
    const [confirmTo, setConfirmTo] = useState('');
    const [info, setInfo] = useState('');
    const act = useSubmit(() => {});
    const po = data?.purchase_order;
    const refresh = () => { onChanged(); reload(); };
    const doAction = (name, body) => act.run(async () => { await procurementApi.orderAction(projectId, id, name, body); setPanel(''); refresh(); });
    const saveTerms = () => act.run(async () => { await procurementApi.updateOrder(projectId, id, { ...terms, version: po.version }); setTerms(null); refresh(); });
    const pdf = () => act.run(async () => { saveBlob(await procurementApi.pdf(projectId, id), `${po.po_no ?? `draft-po-${id}`}.pdf`); });
    const printPdf = () => act.run(async () => { window.open(URL.createObjectURL(await procurementApi.pdf(projectId, id)), '_blank', 'noopener'); });
    const openEmail = () => act.run(async () => { setRecipient(await procurementApi.emailPreview(projectId, id)); setPanel('email'); });
    const sendEmail = () => act.run(async () => { const r = await procurementApi.sendEmail(projectId, id, { confirm_recipient: confirmTo }); setInfo(r.message); setPanel(''); });
    const wa = () => act.run(async () => { const r = await procurementApi.whatsapp(projectId, id); window.open(r.url, '_blank', 'noopener'); setInfo(r.note); });
    return (
        <Dialog id="po-detail" title={po ? `${po.po_no ?? 'Draft purchase order'} · ${po.vendor_name}` : 'Purchase order'} wide onClose={onClose}>
            {loading && <p className="text-(--cms-muted)">Loading…</p>}
            {error && <ErrorNotice message={error} onRetry={reload} />}
            {po && (
                <>
                    <div className="flex flex-wrap items-center gap-2"><Badge tone={tone(po.status)}>{cap(po.status)}</Badge>{po.status === 'issued' && <Badge tone={tone(po.payment_status)}>{cap(po.payment_status)}</Badge>}{po.quotation_no && <Badge>From {po.quotation_no}</Badge>}<span className="text-xs text-(--cms-muted)">{po.project_name}</span></div>
                    <div className="grid gap-3 sm:grid-cols-3"><StatCard label="Order total" value={INR(po.grand_total)} /><StatCard label="Paid" value={INR(po.paid_total)} /><StatCard label="Outstanding" value={INR(po.outstanding)} /></div>
                    <div className="cms-panel overflow-x-auto"><table className="w-full min-w-[560px] text-left text-[13px]">
                        <thead><tr className="border-b border-(--cms-line) text-xs text-(--cms-muted)"><th className="px-3 py-2">#</th><th className="px-3 py-2">Item</th><th className="px-3 py-2">Qty</th><th className="px-3 py-2 text-right">Price</th><th className="px-3 py-2 text-right">Disc %</th><th className="px-3 py-2 text-right">Tax %</th><th className="px-3 py-2 text-right">Total</th></tr></thead>
                        <tbody>{data.items.map((i) => <tr key={i.id} className="border-b border-(--cms-line) last:border-0"><td className="px-3 py-2">{i.line_no}</td><td className="px-3 py-2">{i.description}</td><td className="px-3 py-2">{i.quantity} {i.unit}</td><td className="px-3 py-2 text-right">{INR(i.unit_price)}</td><td className="px-3 py-2 text-right">{i.discount_pct}</td><td className="px-3 py-2 text-right">{i.tax_rate}</td><td className="px-3 py-2 text-right">{INR(i.line_total)}</td></tr>)}</tbody>
                    </table></div>
                    <p className="text-right text-[13px]">Subtotal {INR(po.subtotal)} · Discount {INR(po.discount_total)} · Tax {INR(po.tax_total)} · <strong>Total {INR(po.grand_total)}</strong></p>
                    {terms ? (
                        <div className="cms-panel grid gap-3 p-3 sm:grid-cols-2">
                            <Input label="Payment terms" value={terms.payment_terms ?? ''} onChange={(e) => setTerms({ ...terms, payment_terms: e.target.value })} />
                            <Input label="Delivery terms" value={terms.delivery_terms ?? ''} onChange={(e) => setTerms({ ...terms, delivery_terms: e.target.value })} />
                            <div className="sm:col-span-2"><Input label="Notes" value={terms.notes ?? ''} onChange={(e) => setTerms({ ...terms, notes: e.target.value })} /></div>
                            <div className="flex gap-2 sm:col-span-2"><Button text="Save terms" onClick={saveTerms} disabled={act.busy} /><Button text="Cancel" variant="secondary" onClick={() => setTerms(null)} /></div>
                        </div>
                    ) : [['Payment terms', po.payment_terms], ['Delivery terms', po.delivery_terms], ['Notes', po.notes]].filter(([, v]) => v).map(([k, v]) => <p key={k} className="text-[13px]"><span className="text-(--cms-muted)">{k}: </span>{v}</p>)}
                    {data.payments && (
                        <div className="flex flex-col gap-2">
                            <h3 className="text-xs font-semibold text-(--cms-muted)">Payment history</h3>
                            {data.payments.length === 0 ? <p className="text-[13px] text-(--cms-muted)">No payments recorded.</p> : (
                                <div className="cms-panel overflow-x-auto"><table className="w-full min-w-[520px] text-left text-[13px]">
                                    <thead><tr className="border-b border-(--cms-line) text-xs text-(--cms-muted)"><th className="px-3 py-2">Date</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Method</th><th className="px-3 py-2">Reference</th><th className="px-3 py-2">Voucher</th><th className="px-3 py-2 text-right">Amount</th></tr></thead>
                                    <tbody>{data.payments.map((p) => <tr key={p.id} className="border-b border-(--cms-line) last:border-0"><td className="px-3 py-2">{p.paid_on}</td><td className="px-3 py-2">{cap(p.payment_type)}</td><td className="px-3 py-2">{p.payment_mode}</td><td className="px-3 py-2">{p.reference || '—'}</td><td className="px-3 py-2">{p.voucher_no || '—'}</td><td className="px-3 py-2 text-right">{INR(p.amount)}</td></tr>)}</tbody>
                                </table></div>
                            )}
                        </div>
                    )}
                    {panel === 'pay' && <PaymentForm projectId={projectId} po={po} onDone={() => { setPanel(''); refresh(); }} />}
                    {panel === 'cancel' && (
                        <div className="flex flex-col gap-2 sm:flex-row"><input className="cms-panel min-w-0 flex-1 px-3 py-2" placeholder="Reason for cancelling (required)" value={reason} onChange={(e) => setReason(e.target.value)} /><Button text="Confirm cancel" variant="danger" onClick={() => doAction('cancel', { reason })} disabled={act.busy} /></div>
                    )}
                    {panel === 'email' && recipient && (
                        <div className="cms-panel flex flex-col gap-2 p-3 text-[13px]">
                            {recipient.recipient ? <>
                                <p>The PO PDF will be sent to the vendor email on record: <strong>{recipient.recipient}</strong>. Type it again to confirm.</p>
                                {!recipient.email_enabled && <p className="text-(--cms-warning)">Email sending is not configured on this server.</p>}
                                <div className="flex flex-col gap-2 sm:flex-row"><input className="cms-panel min-w-0 flex-1 px-3 py-2" aria-label="Confirm recipient" value={confirmTo} onChange={(e) => setConfirmTo(e.target.value)} /><Button text="Send email" onClick={sendEmail} disabled={act.busy || !confirmTo} /></div>
                            </> : <p>This vendor has no valid email address on record. Edit the vendor first.</p>}
                        </div>
                    )}
                    <div className="flex flex-wrap gap-2 border-t border-(--cms-line) pt-3">
                        {(data.can_manage && can('procurement.manage')) && po.status === 'draft' && !terms && <Button text="Edit terms" variant="secondary" onClick={() => setTerms({ payment_terms: po.payment_terms, delivery_terms: po.delivery_terms, notes: po.notes })} />}
                        {(data.can_manage && can('procurement.manage')) && po.status === 'draft' && <Button text="Issue purchase order" onClick={() => doAction('issue')} disabled={act.busy} />}
                        {(data.can_pay && can('procurement.record_payment')) && po.status === 'issued' && po.outstanding > 0 && <Button text="Record payment" onClick={() => setPanel(panel === 'pay' ? '' : 'pay')} />}
                        <Button text="Download PDF" variant="secondary" onClick={pdf} disabled={act.busy} />
                        <Button text="Print" variant="secondary" onClick={printPdf} disabled={act.busy} />
                        {(data.can_manage && can('procurement.manage')) && po.status === 'issued' && <Button text="Email vendor" variant="secondary" onClick={openEmail} disabled={act.busy} />}
                        {(data.can_manage && can('procurement.manage')) && po.status === 'issued' && <Button text="WhatsApp" variant="secondary" onClick={wa} disabled={act.busy} />}
                        {(data.can_manage && can('procurement.manage')) && po.status !== 'cancelled' && po.paid_total === 0 && <Button text="Cancel order" variant="danger" onClick={() => setPanel(panel === 'cancel' ? '' : 'cancel')} />}
                    </div>
                    {info && <p role="status" className="text-[13px] text-(--cms-muted)">{info}</p>}
                    <FormError message={act.error} />
                </>
            )}
        </Dialog>
    );
};
export default PurchaseOrderDialog;
