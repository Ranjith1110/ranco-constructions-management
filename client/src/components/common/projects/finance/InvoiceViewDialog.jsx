import { useState } from 'react';
import { FiDownload, FiMail, FiMessageCircle, FiPrinter, FiExternalLink } from 'react-icons/fi';
import Button from '../../Button';
import { messageOf, useResource } from '../projectHooks';
import { formatDate, formatINR } from '../projectFormat';
import { Badge, Dialog, ErrorNotice, FormError, SelectField } from '../projectUi';
import { financeApi } from './financeApi';
import { statusOf, TYPE_LABEL } from './financeFormat';
import { downloadInvoice, printInvoice, shareWhatsapp, viewInvoice } from './invoiceActions';

const Row = ({ label, children }) => <div className="flex items-baseline justify-between gap-3 py-1 text-[13px]"><dt className="text-(--cms-muted)">{label}</dt><dd className="text-right font-semibold tabular-nums text-(--cms-ink)">{children}</dd></div>;
const iconBtn = 'flex items-center gap-1.5 rounded-md border border-(--cms-line) bg-(--cms-surface) px-3 py-1.5 text-xs font-bold text-(--cms-ink-2) hover:bg-(--cms-hover) disabled:opacity-60';

const EmailConfirm = ({ invoice, onClose, notify, onSent }) => {
    const { data, error, loading } = useResource((signal) => financeApi.emailPreview(invoice.id, signal), [invoice.id]);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState('');
    const send = async () => {
        setBusy(true);
        setProblem('');
        try {
            const res = await financeApi.sendEmail(invoice.id, { confirm_recipient: data.recipient });
            notify(`Email accepted by the mail server for ${res.recipient}`);
            onSent();
            onClose();
        } catch (e) { setProblem(messageOf(e)); setBusy(false); }
    };
    return (
        <Dialog id="invoice-email-title" title="Send invoice by email" onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? 'Sending…' : 'Send Email'} variant="primary" onClick={send} disabled={busy || !data?.recipient || !data?.email_enabled} />
            </>
        )}>
            {loading && <p role="status">Loading…</p>}
            {error && <ErrorNotice message={error} />}
            {data && (
                <>
                    <dl><Row label="To">{data.recipient ?? 'No valid email on record'}</Row><Row label="Subject">{data.subject}</Row><Row label="Attachment">{data.attachment}</Row></dl>
                    {!data.recipient && <p role="alert" className="font-medium text-(--cms-danger)">Add an email address to this client first.</p>}
                    {!data.email_enabled && <p role="alert" className="font-medium text-(--cms-danger)">Email is not configured on this server.</p>}
                    <p className="text-xs text-(--cms-muted)">The email goes to the client's address on record. “Sent” only means the mail server accepted it; it is not a delivery guarantee.</p>
                </>
            )}
            <FormError message={problem} />
        </Dialog>
    );
};

/** Invoice detail: tax breakdown, payment history, and every available action for the invoice's status and the user's role. */
const InvoiceViewDialog = ({ invoiceId, canPay, unallocated, onClose, onChanged, onPay, onEdit, onCancel, notify }) => {
    const { data, error, loading, reload } = useResource((signal) => financeApi.invoice(invoiceId, signal), [invoiceId]);
    const [busy, setBusy] = useState('');
    const [problem, setProblem] = useState('');
    const [receiptId, setReceiptId] = useState('');
    const [emailing, setEmailing] = useState(false);
    const inv = data?.invoice;
    const run = (name, work) => async () => {
        setBusy(name);
        setProblem('');
        try { await work(); } catch (e) { setProblem(messageOf(e)); }
        setBusy('');
    };
    const refresh = async () => { reload(); await onChanged(); };
    const available = inv ? unallocated.filter((r) => r.unallocated > 0) : [];

    return (
        <Dialog id="invoice-view-title" title={inv ? (inv.invoice_no ?? 'Draft invoice') : 'Invoice'} wide onClose={onClose}>
            {loading && !inv && <p role="status">Loading…</p>}
            {error && !inv && <ErrorNotice message={error} onRetry={reload} />}
            {inv && (
                <>
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={statusOf(inv).tone}>{statusOf(inv).label}</Badge>
                        {inv.overdue && <Badge tone="danger">Overdue</Badge>}
                        {inv.tax_treatment === 'gst' && <Badge tone="info">GST {inv.gst_rate}%</Badge>}
                        {inv.status !== 'draft' && <Badge tone="neutral">{inv.document_kind === 'tax_invoice' ? 'Tax invoice' : 'Invoice'}</Badge>}
                    </div>
                    <p className="text-[13px] text-(--cms-ink)">{inv.description}</p>
                    <dl className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
                        <Row label="Client">{inv.client_name}</Row><Row label="Project">{inv.project_name}</Row>
                        <Row label="Invoice date">{formatDate(inv.invoice_date)}</Row><Row label="Due date">{inv.due_date ? formatDate(inv.due_date) : 'On receipt'}</Row>
                        {inv.phase_name && <Row label="Milestone">{inv.phase_name}</Row>}{inv.contract_ref && <Row label="Contract ref">{inv.contract_ref}</Row>}
                    </dl>
                    <div className="overflow-x-auto"><table className="w-full min-w-[420px] text-left text-[12.5px]">
                        <thead><tr className="border-b border-(--cms-line) text-(--cms-muted)"><th className="py-1.5">#</th><th>Description</th><th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Amount</th></tr></thead>
                        <tbody>{inv.items.map((it) => <tr key={it.line_no} className="border-b border-(--cms-line)"><td className="py-1.5">{it.line_no}</td><td>{it.description}</td><td className="text-right tabular-nums">{it.quantity}</td><td className="text-right tabular-nums">{formatINR(it.unit_rate)}</td><td className="text-right tabular-nums">{formatINR(it.amount)}</td></tr>)}</tbody>
                    </table></div>
                    <dl className="rounded-lg border border-(--cms-line) bg-(--cms-subtle) p-3">
                        <Row label="Taxable amount">{formatINR(inv.taxable_amount)}</Row>
                        {inv.tax_split?.type === 'CGST_SGST' ? <><Row label={`CGST @ ${inv.gst_rate / 2}%`}>{formatINR(inv.tax_split.cgst)}</Row><Row label={`SGST @ ${inv.gst_rate / 2}%`}>{formatINR(inv.tax_split.sgst)}</Row></>
                            : inv.tax_split?.type === 'IGST' ? <Row label={`IGST @ ${inv.gst_rate}%`}>{formatINR(inv.tax_split.igst)}</Row>
                                : <Row label={inv.tax_treatment === 'gst' ? `GST @ ${inv.gst_rate}%` : 'GST'}>{formatINR(inv.gst_amount)}</Row>}
                        <Row label="Total invoice value">{formatINR(inv.gross_amount)}</Row>
                        {inv.status === 'issued' && <><Row label="Paid">{formatINR(inv.paid_amount)}</Row><Row label="Outstanding">{formatINR(inv.outstanding_amount)}</Row></>}
                    </dl>
                    {inv.status === 'cancelled' && <p className="text-[13px] text-(--cms-danger)">Cancelled{inv.cancel_reason ? `: ${inv.cancel_reason}` : ''}. The invoice number is kept and never reused.</p>}
                    {inv.allocations.length > 0 && (
                        <div>
                            <h3 className="mb-1 text-xs font-semibold text-(--cms-muted)">Payment history</h3>
                            <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-left text-[12.5px]">
                                <thead><tr className="border-b border-(--cms-line) text-(--cms-muted)"><th className="py-1.5">Receipt</th><th>Date</th><th>Type</th><th>Mode</th><th>Reference</th><th className="text-right">Allocated</th></tr></thead>
                                <tbody>{inv.allocations.map((a) => <tr key={a.id} className="border-b border-(--cms-line)"><td className="py-1.5 font-semibold">{a.receipt_no}<span className="block text-[11px] font-normal text-(--cms-muted)">{a.voucher_no}</span></td><td>{formatDate(a.paid_on)}</td><td>{TYPE_LABEL[a.payment_type]}</td><td>{a.payment_mode}</td><td>{a.reference ?? '—'}</td><td className="text-right tabular-nums">{formatINR(a.amount)}</td></tr>)}</tbody>
                            </table></div>
                        </div>
                    )}
                    {inv.email_log.length > 0 && <p className="text-xs text-(--cms-muted)">Last email: {inv.email_log[0].outcome === 'accepted' ? 'accepted by the mail server for' : 'FAILED for'} {inv.email_log[0].recipient} · {new Date(inv.email_log[0].sent_at).toLocaleString('en-IN')}</p>}
                    {canPay && inv.status === 'issued' && inv.outstanding_amount > 0 && available.length > 0 && (
                        <div className="flex flex-wrap items-end gap-2 rounded-lg border border-(--cms-line) p-3">
                            <SelectField className="min-w-52 flex-1" label="Apply an unallocated advance" value={receiptId} onChange={setReceiptId} placeholder="Select receipt" options={available.map((r) => ({ value: String(r.id), label: `${r.receipt_no} · ${formatINR(r.unallocated)} available` }))} />
                            <Button text={busy === 'alloc' ? 'Applying…' : 'Apply'} variant="secondary" disabled={!receiptId || Boolean(busy)} onClick={run('alloc', async () => { await financeApi.allocateAdvance(inv.id, { receipt_id: Number(receiptId) }); notify('Advance applied · no new cash recorded'); setReceiptId(''); await refresh(); })} />
                        </div>
                    )}
                    <FormError message={problem} />
                    <div className="flex flex-wrap gap-2 border-t border-(--cms-line) pt-3">
                        <button type="button" className={iconBtn} onClick={run('view', () => viewInvoice(inv))} disabled={Boolean(busy)}><FiExternalLink size={13} /> Preview</button>
                        <button type="button" className={iconBtn} onClick={run('pdf', () => downloadInvoice(inv))} disabled={Boolean(busy)}><FiDownload size={13} /> Download PDF</button>
                        <button type="button" className={iconBtn} onClick={run('print', () => printInvoice(inv))} disabled={Boolean(busy)}><FiPrinter size={13} /> Print</button>
                        {inv.status === 'issued' && <button type="button" className={iconBtn} onClick={run('wa', () => shareWhatsapp(inv))} disabled={Boolean(busy)}><FiMessageCircle size={13} /> WhatsApp</button>}
                        {canPay && inv.status === 'issued' && <button type="button" className={iconBtn} onClick={() => setEmailing(true)}><FiMail size={13} /> Email</button>}
                        {canPay && inv.status === 'issued' && inv.outstanding_amount > 0 && <Button text="Record payment" variant="success" onClick={() => onPay(inv)} />}
                        {canPay && inv.status === 'draft' && <><Button text="Edit draft" variant="secondary" onClick={() => onEdit(inv)} /><Button text={busy === 'issue' ? 'Issuing…' : 'Issue invoice'} variant="primary" disabled={Boolean(busy)} onClick={run('issue', async () => { const res = await financeApi.issueInvoice(inv.id); notify(`Invoice ${res.invoice.invoice_no} issued`); await refresh(); })} /></>}
                        {canPay && inv.status !== 'cancelled' && <Button text={inv.status === 'draft' ? 'Discard draft' : 'Cancel invoice'} variant="danger" onClick={() => onCancel(inv)} />}
                    </div>
                    {inv.status === 'issued' && inv.paid_amount > 0 && <p className="text-[11px] text-(--cms-muted)">An invoice with payments cannot be cancelled: payment reversal, refund and credit-note workflows are not available yet.</p>}
                    {emailing && <EmailConfirm invoice={inv} onClose={() => setEmailing(false)} notify={notify} onSent={refresh} />}
                </>
            )}
        </Dialog>
    );
};

export default InvoiceViewDialog;
