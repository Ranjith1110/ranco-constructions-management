import { useState } from 'react';
import { FiDownload, FiMail, FiMessageCircle, FiPrinter, FiExternalLink } from 'react-icons/fi';
import Button from '../../Button';
import { messageOf, useResource } from '../projectHooks';
import { formatDate, formatINR } from '../projectFormat';
import { Badge, Dialog, ErrorNotice, FormError, SelectField } from '../projectUi';
import { financeApi } from './financeApi';
import { statusOf, TYPE_LABEL } from './financeFormat';
import { downloadInvoice, printInvoice, shareWhatsapp, viewInvoice } from './invoiceActions';
import { tr, useLanguage } from '../../../../i18n';
import { activeLocale } from '../../../../i18n/format';
import { tv } from '../../../../i18n/values';

const Row = ({ label, children }) => {
    useLanguage();
    return <div className="flex items-baseline justify-between gap-3 py-1 text-[13px]"><dt className="text-(--cms-muted)">{tv(label)}</dt><dd className="text-end font-semibold tabular-nums text-(--cms-ink)">{children}</dd></div>;
};
const iconBtn = 'flex items-center gap-1.5 rounded-md border border-(--cms-line) bg-(--cms-surface) px-3 py-1.5 text-xs font-bold text-(--cms-ink-2) hover:bg-(--cms-hover) disabled:opacity-60';

const EmailConfirm = ({ invoice, onClose, notify, onSent }) => {
    useLanguage();
    const { data, error, loading } = useResource((signal) => financeApi.emailPreview(invoice.id, signal), [invoice.id]);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState('');
    const send = async () => {
        setBusy(true);
        setProblem('');
        try {
            const res = await financeApi.sendEmail(invoice.id, { confirm_recipient: data.recipient });
            notify(tr('projects:InvoiceViewDialog.emailAcceptedByTheMail', { recipient: res.recipient }));
            onSent();
            onClose();
        } catch (e) { setProblem(messageOf(e)); setBusy(false); }
    };
    return (
        <Dialog id="invoice-email-title" title={tr('projects:InvoiceViewDialog.sendInvoiceByEmail')} onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? tr('common:shared.sending') : tr('projects:InvoiceViewDialog.sendEmail')} variant="primary" onClick={send} disabled={busy || !data?.recipient || !data?.email_enabled} />
            </>
        )}>
            {loading && <p role="status">{tr('common:shared.loading')}</p>}
            {error && <ErrorNotice message={error} />}
            {data && (
                <>
                    <dl><Row label={tr('common:shared.to')}>{data.recipient ?? tr('projects:InvoiceViewDialog.noValidEmailOnRecord')}</Row><Row label={tr('projects:InvoiceViewDialog.subject')}>{data.subject}</Row><Row label={tr('projects:InvoiceViewDialog.attachment')}>{data.attachment}</Row></dl>
                    {!data.recipient && <p role="alert" className="font-medium text-(--cms-danger)">{tr('projects:InvoiceViewDialog.addAnEmailAddressTo')}</p>}
                    {!data.email_enabled && <p role="alert" className="font-medium text-(--cms-danger)">{tr('projects:InvoiceViewDialog.emailIsNotConfiguredOn')}</p>}
                    <p className="text-xs text-(--cms-muted)">{tr('projects:InvoiceViewDialog.theEmailGoesToThe')}</p>
                </>
            )}
            <FormError message={problem} />
        </Dialog>
    );
};

/** Invoice detail: tax breakdown, payment history, and every available action for the invoice's status and the user's role. */
const InvoiceViewDialog = ({ invoiceId, canPay, unallocated, onClose, onChanged, onPay, onEdit, onCancel, notify }) => {
    useLanguage();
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
        <Dialog id="invoice-view-title" title={inv ? (inv.invoice_no ?? tr('projects:InvoiceViewDialog.draftInvoice')) : tr('common:shared.invoice')} wide onClose={onClose}>
            {loading && !inv && <p role="status">{tr('common:shared.loading')}</p>}
            {error && !inv && <ErrorNotice message={error} onRetry={reload} />}
            {inv && (
                <>
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={statusOf(inv).tone}>{tv(statusOf(inv).label)}</Badge>
                        {inv.overdue && <Badge tone="danger">{tr('common:shared.overdue')}</Badge>}
                        {inv.tax_treatment === 'gst' && <Badge tone="info">GST {inv.gst_rate}%</Badge>}
                        {inv.status !== 'draft' && <Badge tone="neutral">{inv.document_kind === 'tax_invoice' ? tr('projects:InvoiceViewDialog.taxInvoice') : tr('common:shared.invoice')}</Badge>}
                    </div>
                    <p className="text-[13px] text-(--cms-ink)">{inv.description}</p>
                    <dl className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
                        <Row label={tr('common:shared.client')}>{inv.client_name}</Row><Row label={tr('common:shared.project')}>{inv.project_name}</Row>
                        <Row label={tr('projects:InvoiceViewDialog.invoiceDate')}>{formatDate(inv.invoice_date)}</Row><Row label={tr('common:shared.dueDate')}>{inv.due_date ? formatDate(inv.due_date) : tr('projects:InvoiceViewDialog.onReceipt')}</Row>
                        {inv.phase_name && <Row label={tr('projects:InvoiceViewDialog.milestone')}>{inv.phase_name}</Row>}{inv.contract_ref && <Row label={tr('projects:InvoiceViewDialog.contractRef')}>{inv.contract_ref}</Row>}
                    </dl>
                    <div className="overflow-x-auto"><table className="w-full min-w-[420px] text-start text-[12.5px]">
                        <thead><tr className="border-b border-(--cms-line) text-(--cms-muted)"><th className="py-1.5">#</th><th>{tr('common:shared.description')}</th><th className="text-end">{tr('common:shared.qty')}</th><th className="text-end">{tr('common:shared.rate')}</th><th className="text-end">{tr('common:shared.amount')}</th></tr></thead>
                        <tbody>{inv.items.map((it) => <tr key={it.line_no} className="border-b border-(--cms-line)"><td className="py-1.5">{it.line_no}</td><td>{it.description}</td><td className="text-end tabular-nums">{it.quantity}</td><td className="text-end tabular-nums">{formatINR(it.unit_rate)}</td><td className="text-end tabular-nums">{formatINR(it.amount)}</td></tr>)}</tbody>
                    </table></div>
                    <dl className="rounded-lg border border-(--cms-line) bg-(--cms-subtle) p-3">
                        <Row label={tr('projects:InvoiceViewDialog.taxableAmount')}>{formatINR(inv.taxable_amount)}</Row>
                        {inv.tax_split?.type === 'CGST_SGST' ? <><Row label={tr('projects:InvoiceViewDialog.cgst', { value: inv.gst_rate / 2 })}>{formatINR(inv.tax_split.cgst)}</Row><Row label={tr('projects:InvoiceViewDialog.sgst', { value: inv.gst_rate / 2 })}>{formatINR(inv.tax_split.sgst)}</Row></>
                            : inv.tax_split?.type === 'IGST' ? <Row label={tr('projects:InvoiceViewDialog.igst', { gst_rate: inv.gst_rate })}>{formatINR(inv.tax_split.igst)}</Row>
                                : <Row label={inv.tax_treatment === 'gst' ? tr('projects:InvoiceViewDialog.gst', { gst_rate: inv.gst_rate }) : 'GST'}>{formatINR(inv.gst_amount)}</Row>}
                        <Row label={tr('projects:InvoiceViewDialog.totalInvoiceValue')}>{formatINR(inv.gross_amount)}</Row>
                        {inv.status === 'issued' && <><Row label={tr('common:shared.paid')}>{formatINR(inv.paid_amount)}</Row><Row label={tr('common:shared.outstanding')}>{formatINR(inv.outstanding_amount)}</Row></>}
                    </dl>
                    {inv.status === 'cancelled' && <p className="text-[13px] text-(--cms-danger)">{tr('common:shared.cancelled')}{inv.cancel_reason ? `: ${inv.cancel_reason}` : ''}{tr('projects:InvoiceViewDialog.theInvoiceNumberIsKept')}</p>}
                    {inv.allocations.length > 0 && (
                        <div>
                            <h3 className="mb-1 text-xs font-semibold text-(--cms-muted)">{tr('common:shared.paymentHistory')}</h3>
                            <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-start text-[12.5px]">
                                <thead><tr className="border-b border-(--cms-line) text-(--cms-muted)"><th className="py-1.5">{tr('projects:InvoiceViewDialog.receipt')}</th><th>{tr('common:shared.date')}</th><th>{tr('common:shared.type')}</th><th>{tr('projects:InvoiceViewDialog.mode')}</th><th>{tr('common:shared.reference')}</th><th className="text-end">{tr('projects:InvoiceViewDialog.allocated')}</th></tr></thead>
                                <tbody>{inv.allocations.map((a) => <tr key={a.id} className="border-b border-(--cms-line)"><td className="py-1.5 font-semibold">{a.receipt_no}<span className="block text-[11px] font-normal text-(--cms-muted)">{a.voucher_no}</span></td><td>{formatDate(a.paid_on)}</td><td>{TYPE_LABEL[a.payment_type]}</td><td>{tv(a.payment_mode)}</td><td>{a.reference ?? '—'}</td><td className="text-end tabular-nums">{formatINR(a.amount)}</td></tr>)}</tbody>
                            </table></div>
                        </div>
                    )}
                    {inv.email_log.length > 0 && <p className="text-xs text-(--cms-muted)">{tr('projects:InvoiceViewDialog.lastEmail')} {inv.email_log[0].outcome === 'accepted' ? tr('projects:msg.acceptedFor') : tr('projects:InvoiceViewDialog.failedFor')} {inv.email_log[0].recipient} · {new Date(inv.email_log[0].sent_at).toLocaleString(activeLocale('en-IN'))}</p>}
                    {canPay && inv.status === 'issued' && inv.outstanding_amount > 0 && available.length > 0 && (
                        <div className="flex flex-wrap items-end gap-2 rounded-lg border border-(--cms-line) p-3">
                            <SelectField className="min-w-52 flex-1" label={tr('projects:InvoiceViewDialog.applyAnUnallocatedAdvance')} value={receiptId} onChange={setReceiptId} placeholder={tr('projects:InvoiceViewDialog.selectReceipt')} options={available.map((r) => ({ value: String(r.id), label: `${r.receipt_no} · ${formatINR(r.unallocated)} available` }))} />
                            <Button text={busy === 'alloc' ? tr('projects:InvoiceViewDialog.applying') : tr('projects:InvoiceViewDialog.apply')} variant="secondary" disabled={!receiptId || Boolean(busy)} onClick={run('alloc', async () => { await financeApi.allocateAdvance(inv.id, { receipt_id: Number(receiptId) }); notify(tr('projects:InvoiceViewDialog.advanceAppliedNoNewCash')); setReceiptId(''); await refresh(); })} />
                        </div>
                    )}
                    <FormError message={problem} />
                    <div className="flex flex-wrap gap-2 border-t border-(--cms-line) pt-3">
                        <button type="button" className={iconBtn} onClick={run('view', () => viewInvoice(inv))} disabled={Boolean(busy)}><FiExternalLink size={13} /> {tr('projects:InvoiceViewDialog.preview')}</button>
                        <button type="button" className={iconBtn} onClick={run('pdf', () => downloadInvoice(inv))} disabled={Boolean(busy)}><FiDownload size={13} /> {tr('common:shared.downloadPdf')}</button>
                        <button type="button" className={iconBtn} onClick={run('print', () => printInvoice(inv))} disabled={Boolean(busy)}><FiPrinter size={13} /> {tr('common:shared.print')}</button>
                        {inv.status === 'issued' && <button type="button" className={iconBtn} onClick={run('wa', () => shareWhatsapp(inv))} disabled={Boolean(busy)}><FiMessageCircle size={13} /> {tr('common:shared.whatsapp')}</button>}
                        {canPay && inv.status === 'issued' && <button type="button" className={iconBtn} onClick={() => setEmailing(true)}><FiMail size={13} /> {tr('common:shared.email')}</button>}
                        {canPay && inv.status === 'issued' && inv.outstanding_amount > 0 && <Button text={tr('common:shared.recordPayment')} variant="success" onClick={() => onPay(inv)} />}
                        {canPay && inv.status === 'draft' && <><Button text={tr('projects:InvoiceViewDialog.editDraft')} variant="secondary" onClick={() => onEdit(inv)} /><Button text={busy === 'issue' ? tr('projects:InvoiceViewDialog.issuing') : tr('projects:InvoiceViewDialog.issueInvoice')} variant="primary" disabled={Boolean(busy)} onClick={run('issue', async () => { const res = await financeApi.issueInvoice(inv.id); notify(tr('projects:InvoiceViewDialog.invoiceIssued', { invoice_no: res.invoice.invoice_no })); await refresh(); })} /></>}
                        {canPay && inv.status !== 'cancelled' && <Button text={inv.status === 'draft' ? tr('projects:InvoiceViewDialog.discardDraft') : tr('projects:InvoiceViewDialog.cancelInvoice')} variant="danger" onClick={() => onCancel(inv)} />}
                    </div>
                    {inv.status === 'issued' && inv.paid_amount > 0 && <p className="text-[11px] text-(--cms-muted)">{tr('projects:InvoiceViewDialog.anInvoiceWithPaymentsCannot')}</p>}
                    {emailing && <EmailConfirm invoice={inv} onClose={() => setEmailing(false)} notify={notify} onSent={refresh} />}
                </>
            )}
        </Dialog>
    );
};

export default InvoiceViewDialog;
