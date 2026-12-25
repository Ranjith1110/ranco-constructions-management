import { Fragment } from 'react';
import Button from '../Button';
import { saveBlob } from '../leads/downloadBlob';
import { useResource, useSubmit } from '../projects/projectHooks';
import { Dialog, ErrorNotice, FormError } from '../projects/projectUi';
import { estimateApi } from './estimateApi';
import { INR } from './estimateFormat';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const Text = ({ label, value }) => {
    useLanguage();
    return (value ? <p className="text-[13px]"><span className="font-semibold">{tv(label)}: </span>{value}</p> : null);
};

/** Client-facing quotation preview. The document comes from the server, which never includes internal cost rates or margins. */
const QuotationPreviewDialog = ({ estimateId, onClose }) => {
    useLanguage();
    const { data, error, loading, reload } = useResource((signal) => estimateApi.document(estimateId, signal), [estimateId]);
    const act = useSubmit(() => {});
    const d = data;
    const pdf = () => act.run(async () => saveBlob(await estimateApi.pdf(estimateId), `${d.estimate.estimate_no}.pdf`));
    const print = () => act.run(async () => { window.open(URL.createObjectURL(await estimateApi.pdf(estimateId)), '_blank', 'noopener'); });
    return (
        <Dialog id="quotation-preview" title={tr('estimates:QuotationPreviewDialog.quotationPreview')} wide onClose={onClose} footer={d && (<><Button text={tr('common:shared.downloadPdf')} variant="secondary" onClick={pdf} disabled={act.busy} /><Button text={tr('common:shared.print')} onClick={print} disabled={act.busy} /></>)}>
            {loading && <p className="text-(--cms-muted)">{tr('common:shared.loading')}</p>}
            {error && <ErrorNotice message={error} onRetry={reload} />}
            {d && (
                <div className="flex flex-col gap-3 text-(--cms-ink)">
                    <div className="flex flex-col justify-between gap-2 border-b border-(--cms-line) pb-3 sm:flex-row"><div><p className="text-base font-bold">{d.company.name ?? tr('estimates:QuotationPreviewDialog.companyNameNotSet')}</p><p className="text-[13px] text-(--cms-muted)">{d.company.address}</p><p className="text-[13px] text-(--cms-muted)">{[d.company.phone, d.company.email, d.company.gstin && `GSTIN ${d.company.gstin}`].filter(Boolean).join(' · ')}</p></div>
                        <div className="text-[13px] sm:text-end"><p className="font-bold">{tr('estimates:QuotationPreviewDialog.quotation', { estimate_no: d.estimate.estimate_no })}</p><p>{d.estimate.estimate_date}</p></div></div>
                    <div className="grid gap-3 text-[13px] sm:grid-cols-2"><div><p className="font-semibold">{tr('common:shared.client')}</p><p>{d.client.name}</p><p className="text-(--cms-muted)">{d.client.company}</p><p className="text-(--cms-muted)">{d.client.address}</p></div><div><p className="font-semibold">{tr('common:shared.project')}</p><p>{d.estimate.project_name}</p><p className="text-(--cms-muted)">{d.estimate.category_name}</p></div></div>
                    {d.groups.map((g) => g.scopes.map((s, si) => (
                        <Fragment key={`${g.name}-${si}`}>
                            <h3 className="mt-2 text-sm font-semibold">{g.name} — {s.title}</h3>
                            <Text label={tr('common:shared.description')} value={s.description} /><Text label={tr('estimates:QuotationPreviewDialog.specifications')} value={s.specifications} />
                            <div className="cms-panel overflow-x-auto"><table className="w-full min-w-[520px] text-start text-[13px]"><thead><tr className="border-b border-(--cms-line) text-xs text-(--cms-muted)"><th className="px-3 py-2">#</th><th className="px-3 py-2">{tr('common:shared.description')}</th><th className="px-3 py-2">{tr('common:shared.qty')}</th><th className="px-3 py-2 text-end">{tr('common:shared.rate')}</th><th className="px-3 py-2 text-end">{tr('common:shared.amount')}</th></tr></thead>
                                <tbody>{s.items.map((i, n) => <tr key={n} className="border-b border-(--cms-line) last:border-0"><td className="px-3 py-2">{n + 1}</td><td className="px-3 py-2">{i.description}</td><td className="px-3 py-2">{i.quantity} {i.unit}</td><td className="px-3 py-2 text-end">{INR(i.selling_rate)}</td><td className="px-3 py-2 text-end">{INR(i.selling_amount)}</td></tr>)}</tbody></table></div>
                        </Fragment>
                    )))}
                    <div className="text-end text-[13px]"><p>{tr('estimates:QuotationPreviewDialog.quotedTotal', { quoted_total: INR(d.totals.quoted_total) })}</p><p>{tr('estimates:QuotationPreviewDialog.tax', { tax_total: INR(d.totals.tax_total) })}</p><p className="text-base font-bold">{tr('estimates:QuotationPreviewDialog.grandTotal', { grand_total: INR(d.totals.grand_total) })}</p></div>
                    {d.groups.flatMap((g) => g.scopes).filter((s) => s.inclusions || s.exclusions || s.assumptions).map((s, i) => <div key={i} className="text-[13px]"><p className="font-semibold">{s.title}</p><Text label={tr('estimates:QuotationPreviewDialog.inclusions')} value={s.inclusions} /><Text label={tr('estimates:QuotationPreviewDialog.exclusions')} value={s.exclusions} /><Text label={tr('estimates:QuotationPreviewDialog.assumptions')} value={s.assumptions} /></div>)}
                    {d.payment_schedule.length > 0 && <div><p className="mb-1 text-sm font-semibold">{tr('estimates:QuotationPreviewDialog.paymentSchedule')}</p>{d.payment_schedule.map((m, i) => <p key={i} className="text-[13px]">{i + 1}. {m.title}{m.percent ? ` (${m.percent}%)` : ''} — {INR(m.amount)} {m.due_date ?? m.due_condition ?? ''}</p>)}</div>}
                    <Text label={tr('estimates:QuotationPreviewDialog.termsAndConditions')} value={d.estimate.terms} /><Text label={tr('common:shared.notes')} value={d.estimate.notes} />
                    <FormError message={act.error} />
                </div>
            )}
        </Dialog>
    );
};
export default QuotationPreviewDialog;
