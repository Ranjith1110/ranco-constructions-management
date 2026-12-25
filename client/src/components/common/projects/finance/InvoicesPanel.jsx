import { useMemo, useState } from 'react';
import { FiDownload, FiEye, FiMail, FiMessageCircle, FiPlus, FiPrinter } from 'react-icons/fi';
import { formatDate, formatINR } from '../projectFormat';
import { messageOf } from '../projectHooks';
import { Badge, EmptyPanel, FilterSelect } from '../projectUi';
import { statusOf } from './financeFormat';
import { downloadInvoice, printInvoice, shareWhatsapp } from './invoiceActions';
import { tr, useLanguage } from '../../../../i18n';
import { tv } from '../../../../i18n/values';

const STATUS_FILTERS = [['', 'All statuses'], ['draft', 'Draft'], ['unpaid', 'Unpaid'], ['partially_paid', 'Partially Paid'], ['paid', 'Paid'], ['overdue', 'Overdue'], ['cancelled', 'Cancelled']];
const act = 'grid h-8 w-8 place-items-center rounded-md text-(--cms-muted) hover:bg-(--cms-hover) hover:text-(--cms-accent-text) disabled:opacity-40';

/** Invoices & Payments list: search, status / date filters, and per-invoice actions that follow the invoice status and the user's role. */
const InvoicesPanel = ({ invoices, summary, canPay, onView, onPay, onNew, onEmail, notify }) => {
    useLanguage();
    const [search, setSearch] = useState('');
    const [status, setStatus] = useState('');
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const rows = useMemo(() => {
        const q = search.trim().toLowerCase();
        return invoices.filter((i) => (!q || `${i.invoice_no ?? ''} ${i.description}`.toLowerCase().includes(q))
            && (!status || (status === 'overdue' ? i.overdue : i.display_status === status))
            && (!from || i.invoice_date >= from) && (!to || i.invoice_date <= to));
    }, [invoices, search, status, from, to]);
    const guard = (work) => async () => { try { await work(); } catch (e) { notify(messageOf(e), 'error'); } };

    return (
        <section className="flex flex-col gap-3" aria-label={tr('projects:InvoicesPanel.invoicesAndPayments')}>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-(--cms-ink)">{tr('projects:InvoicesPanel.invoicesPayments')}</h3>
                {canPay && <button type="button" onClick={onNew} className="cms-button" data-variant="primary"><FiPlus size={14} aria-hidden="true" /> {tr('projects:InvoicesPanel.newInvoice')}</button>}
            </div>
            <div className="cms-panel flex flex-wrap items-center gap-2 p-3">
                <input type="search" aria-label={tr('projects:InvoicesPanel.searchInvoices')} placeholder={tr('projects:InvoicesPanel.searchNumberOrDescription')} value={search} onChange={(e) => setSearch(e.target.value)} className="cms-field-control h-9 min-w-40 flex-1 text-[13px]" />
                <FilterSelect ariaLabel={tr('common:more.ta5a0bffa')} value={status} onChange={setStatus} options={STATUS_FILTERS.map(([value, label]) => ({ value, label }))} />
                <input type="date" aria-label={tr('projects:InvoicesPanel.invoicesFrom')} value={from} onChange={(e) => setFrom(e.target.value)} className="cms-field-control h-9 text-[13px]" />
                <input type="date" aria-label={tr('projects:InvoicesPanel.invoicesTo')} value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="cms-field-control h-9 text-[13px]" />
            </div>
            <p className="text-[12px] text-(--cms-muted)">{tr('projects:InvoicesPanel.issuedInvoicedAllocated', { issued_count: summary.issued_count, invoiced: formatINR(summary.invoiced), allocated: formatINR(summary.allocated) })} <strong className="text-(--cms-ink-2)">{tr('projects:InvoicesPanel.outstanding', { outstanding: formatINR(summary.outstanding) })}</strong>{summary.overdue > 0 && <span className="text-(--cms-danger)"> {tr('projects:InvoicesPanel.overdue', { overdue: formatINR(summary.overdue) })}</span>}</p>
            {rows.length === 0 ? (
                <EmptyPanel title={invoices.length ? tr('projects:InvoicesPanel.noInvoicesMatchTheseFilters') : tr('projects:InvoicesPanel.noInvoicesYet')}>{invoices.length ? tr('projects:InvoicesPanel.clearAFilterToSee') : tr('projects:InvoicesPanel.createAnInvoiceForA')}</EmptyPanel>
            ) : (
                <ul className="flex flex-col gap-2">
                    {rows.map((i) => (
                        <li key={i.id} className="cms-panel flex flex-col gap-2 p-3">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <button type="button" onClick={() => onView(i)} className="text-[15px] font-bold text-(--cms-accent-text) hover:underline">{i.invoice_no ?? tr('common:shared.draft')}</button>
                                        <Badge tone={statusOf(i).tone}>{tv(statusOf(i).label)}</Badge>
                                        {i.overdue && <Badge tone="danger">{tr('common:shared.overdue')}</Badge>}
                                        {i.tax_treatment === 'gst' && <Badge tone="info">GST {i.gst_rate}%</Badge>}
                                        <span className="text-[12px] text-(--cms-muted)">{i.due_date ? tr('projects:InvoicesPanel.due', { due_date: formatDate(i.due_date) }) : tr('projects:InvoicesPanel.dueOnReceipt')}</span>
                                    </div>
                                    <p className="mt-0.5 truncate text-[12.5px] text-(--cms-ink-2)">{i.description}</p>
                                    <p className="text-[11.5px] text-(--cms-muted)">{i.client_name} · {formatDate(i.invoice_date)}</p>
                                </div>
                                <p className="text-[17px] font-bold tabular-nums text-(--cms-ink)">{formatINR(i.gross_amount)}</p>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-[12px] tabular-nums">
                                    {i.status === 'issued' ? <><span className="text-(--cms-success)">{tr('projects:InvoicesPanel.paid', { paid_amount: formatINR(i.paid_amount) })}</span> · <span className="text-(--cms-warning)">{tr('projects:InvoicesPanel.balance', { outstanding_amount: formatINR(i.outstanding_amount) })}</span></> : <span className="text-(--cms-muted)">{i.status === 'draft' ? tr('projects:InvoicesPanel.notIssuedNoPaymentPossible') : tr('common:shared.cancelled')}</span>}
                                </p>
                                <div className="flex items-center">
                                    <button type="button" className={act} aria-label={tr('common:msg.viewName', { name: i.invoice_no ?? tr('common:msg.draft') })} onClick={() => onView(i)}><FiEye size={15} /></button>
                                    {canPay && i.status === 'issued' && i.outstanding_amount > 0 && <button type="button" className={act} aria-label={tr('projects:InvoicesPanel.recordPaymentFor', { invoice_no: i.invoice_no })} onClick={() => onPay(i)}><FiPlus size={15} /></button>}
                                    <button type="button" className={act} aria-label={tr('common:msg.printName', { name: i.invoice_no ?? tr('common:msg.draft') })} onClick={guard(() => printInvoice(i))}><FiPrinter size={15} /></button>
                                    <button type="button" className={act} aria-label={tr('common:msg.pdfName', { name: i.invoice_no ?? tr('common:msg.draft') })} onClick={guard(() => downloadInvoice(i))}><FiDownload size={15} /></button>
                                    {i.status === 'issued' && <button type="button" className={act} aria-label={tr('projects:InvoicesPanel.shareOnWhatsapp', { invoice_no: i.invoice_no })} onClick={guard(() => shareWhatsapp(i))}><FiMessageCircle size={15} /></button>}
                                    {canPay && i.status === 'issued' && <button type="button" className={act} aria-label={tr('projects:InvoicesPanel.email', { invoice_no: i.invoice_no })} onClick={() => onEmail(i)}><FiMail size={15} /></button>}
                                </div>
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
};

export default InvoicesPanel;
