import { useRef, useState } from 'react';
import { FiPlus, FiTrash2 } from 'react-icons/fi';
import Button from '../../Button';
import Input from '../../Input';
import { businessDate } from '../../leads/leadFormat';
import { newRequestKey } from '../../leads/leadHooks';
import { messageOf } from '../projectHooks';
import { formatINR } from '../projectFormat';
import { Dialog, FormError, SelectField } from '../projectUi';
import { financeApi } from './financeApi';
import { isAmount, taxPayload } from './financeFormat';
import TaxFields from './TaxFields';
import { tr, useLanguage } from '../../../../i18n';

const choiceOf = (inv, rates) => (inv?.tax_treatment !== 'gst' ? 'non_gst' : rates.includes(inv.gst_rate) ? String(inv.gst_rate) : 'custom');
const lineOf = (it) => ({ description: it.description, quantity: String(it.quantity), unit_rate: String(it.unit_rate) });

/** Create (or edit a DRAFT) invoice. Creating an invoice never records a payment. */
const InvoiceFormDialog = ({ projectId, overview, options, editing, onClose, onSaved, notify }) => {
    useLanguage();
    const rates = overview.gst_rates;
    const [v, setV] = useState(() => ({
        description: editing?.description ?? '', invoice_date: editing?.invoice_date ?? businessDate(), due_date: editing?.due_date ?? '', phaseId: editing?.phase_id ? String(editing.phase_id) : '', contract_ref: editing?.contract_ref ?? '', notes: editing?.notes ?? '',
        tax: choiceOf(editing, rates), custom: editing && editing.tax_treatment === 'gst' && !rates.includes(editing.gst_rate) ? String(editing.gst_rate) : '', mode: 'inclusive',
        amount: editing ? String(editing.gross_amount) : '', itemised: Boolean(editing && editing.items?.length > 1), lines: editing?.items?.length ? editing.items.map(lineOf) : [{ description: '', quantity: '1', unit_rate: '' }],
    }));
    const [errors, setErrors] = useState({});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const key = useRef(newRequestKey());
    const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
    const setLine = (i, patch) => set({ lines: v.lines.map((l, idx) => (idx === i ? { ...l, ...patch } : l)) });
    const itemTotal = v.lines.reduce((t, l) => t + Math.round(Number(l.quantity) * Number(l.unit_rate) * 100 || 0), 0) / 100;
    const custom = v.tax === 'custom' ? v.custom : '';

    const validate = () => {
        const next = {};
        if (!v.description.trim()) next.description = tr('projects:InvoiceFormDialog.describeTheInvoice');
        if (v.itemised) { if (v.lines.some((l) => !l.description.trim() || !isAmount(l.unit_rate) || !(Number(l.quantity) > 0))) next.lines = tr('projects:InvoiceFormDialog.everyLineNeedsADescription'); } else if (!isAmount(v.amount) || Number(v.amount) <= 0) next.amount = tr('projects:InvoiceFormDialog.enterAnAmountGreaterThan');
        if (v.tax === 'custom' && !(Number(v.custom) > 0 && Number(v.custom) <= 100)) next.custom = tr('projects:InvoiceFormDialog.enterARateBetween0');
        if (v.due_date && v.due_date < v.invoice_date) next.due = tr('projects:InvoiceFormDialog.theDueDateCannotBe');
        setErrors(next);
        return Object.keys(next).length === 0;
    };

    const save = async (issue) => {
        if (busy || !validate()) return;
        setBusy(true);
        setError('');
        const body = { description: v.description, invoice_date: v.invoice_date, due_date: v.due_date || null, phase_id: v.phaseId || null, contract_ref: v.contract_ref, notes: v.notes, ...taxPayload(v.tax, custom) };
        if (v.itemised) body.items = v.lines.map((l) => ({ description: l.description, quantity: Number(l.quantity), unit_rate: Number(l.unit_rate) }));
        else { body.amount = v.amount; body.amount_mode = v.mode; }
        try {
            let invoice;
            if (editing) {
                invoice = (await financeApi.updateInvoice(editing.id, body)).invoice;
                if (issue) invoice = (await financeApi.issueInvoice(editing.id)).invoice;
            } else invoice = (await financeApi.createInvoice(projectId, { ...body, issue }, key.current)).invoice;
            notify(issue ? tr('projects:InvoiceFormDialog.invoiceIssued', { invoice_no: invoice.invoice_no }) : tr('projects:InvoiceFormDialog.draftSaved'));
            await onSaved(invoice);
            onClose();
        } catch (e) {
            setError(messageOf(e));
            setBusy(false);
        }
    };

    return (
        <Dialog id="invoice-form-title" title={editing ? tr('projects:InvoiceFormDialog.editDraftInvoice') : tr('projects:InvoiceFormDialog.newInvoice')} wide onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={tr('common:shared.saveDraft')} variant="secondary" onClick={() => save(false)} disabled={busy} />
                <Button text={busy ? tr('common:shared.saving') : tr('projects:InvoiceFormDialog.saveIssue')} variant="primary" onClick={() => save(true)} disabled={busy} />
            </>
        )}>
            <p className="text-xs text-(--cms-muted)">{tr('projects:InvoiceFormDialog.anInvoiceIsAReceivable')}</p>
            <form onSubmit={(e) => { e.preventDefault(); save(false); }} noValidate className="flex flex-col gap-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Input label={tr('common:shared.project')} value={overview.project.name} readOnly disabled />
                    <Input label={tr('common:shared.client')} value={overview.project.client_name ?? '—'} readOnly disabled />
                </div>
                <Input label={tr('projects:InvoiceFormDialog.invoiceDescription')} required value={v.description} onChange={(e) => set({ description: e.target.value })} maxLength={300} error={errors.description} />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <Input label={tr('projects:InvoiceFormDialog.invoiceDate')} required type="date" value={v.invoice_date} onChange={(e) => set({ invoice_date: e.target.value })} />
                    <Input label={tr('common:shared.dueDate')} type="date" value={v.due_date} min={v.invoice_date} onChange={(e) => set({ due_date: e.target.value })} error={errors.due} />
                    <SelectField label={tr('projects:InvoiceFormDialog.phaseMilestone')} value={v.phaseId} onChange={(phaseId) => set({ phaseId })} placeholder={tr('projects:InvoiceFormDialog.none')} options={options.phases.map((p) => ({ value: String(p.id), label: p.name }))} />
                </div>
                <label className="flex items-center gap-2 text-[13px] font-medium text-(--cms-ink-2)"><input type="checkbox" checked={v.itemised} onChange={(e) => set({ itemised: e.target.checked })} /> {tr('projects:InvoiceFormDialog.itemiseBillableLinesAmountsExcluding')}</label>
                {v.itemised ? (
                    <div className="flex flex-col gap-2">
                        {v.lines.map((l, i) => (
                            <div key={i} className="grid grid-cols-[1fr_64px_96px_32px] items-end gap-2 sm:grid-cols-[1fr_80px_120px_32px]">
                                <Input label={i === 0 ? tr('common:shared.description') : undefined} aria-label={tr('projects:InvoiceFormDialog.lineDescription', { value: i + 1 })} value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} maxLength={300} />
                                <Input label={i === 0 ? tr('common:shared.qty') : undefined} aria-label={tr('projects:InvoiceFormDialog.lineQuantity', { value: i + 1 })} type="number" step="0.001" min="0" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} />
                                <Input label={i === 0 ? tr('projects:InvoiceFormDialog.rate') : undefined} aria-label={tr('projects:InvoiceFormDialog.lineRate', { value: i + 1 })} type="number" step="0.01" min="0" value={l.unit_rate} onChange={(e) => setLine(i, { unit_rate: e.target.value })} />
                                <button type="button" aria-label={tr('projects:InvoiceFormDialog.removeLine', { value: i + 1 })} disabled={v.lines.length === 1} onClick={() => set({ lines: v.lines.filter((_, idx) => idx !== i) })} className="mb-2 text-(--cms-muted) hover:text-(--cms-danger) disabled:opacity-30"><FiTrash2 size={15} /></button>
                            </div>
                        ))}
                        <button type="button" onClick={() => set({ lines: [...v.lines, { description: '', quantity: '1', unit_rate: '' }] })} className="flex w-max items-center gap-1 text-xs font-semibold text-(--cms-accent-text)"><FiPlus size={12} /> {tr('common:shared.addLine')}</button>
                        {errors.lines && <p className="text-[12.5px] text-(--cms-danger)">{errors.lines}</p>}
                        <p className="text-xs text-(--cms-muted)">{tr('projects:InvoiceFormDialog.linesTotalBeforeGst', { itemTotal: formatINR(itemTotal) })}</p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <Input label={tr('common:shared.amount2')} required type="number" step="0.01" min="0" value={v.amount} onChange={(e) => set({ amount: e.target.value })} error={errors.amount} />
                        <SelectField label={tr('projects:InvoiceFormDialog.amountIncludesGst')} value={v.mode} onChange={(mode) => set({ mode })} options={[{ value: 'inclusive', label: tr('projects:InvoiceFormDialog.amountIncludesGst2') }, { value: 'exclusive', label: tr('projects:InvoiceFormDialog.amountExcludesGstAddGst') }]} />
                    </div>
                )}
                <TaxFields choice={v.tax} custom={v.custom} onChoice={(tax) => set({ tax })} onCustom={(c) => set({ custom: c })} rates={rates} amount={v.itemised ? itemTotal : v.amount} mode={v.itemised ? 'exclusive' : v.mode} error={errors.custom} />
                {v.tax !== 'non_gst' && !overview.company.has_gstin && <p role="alert" className="text-xs font-medium text-(--cms-danger)">{tr('projects:InvoiceFormDialog.theCompanyGstinIsNot')}</p>}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Input label={tr('projects:InvoiceFormDialog.contractReference')} value={v.contract_ref} onChange={(e) => set({ contract_ref: e.target.value })} maxLength={100} />
                    <Input label={tr('common:shared.notesOptional')} value={v.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={2000} />
                </div>
                <FormError message={error} />
                <button type="submit" className="sr-only" tabIndex={-1}>{tr('common:shared.save')}</button>
            </form>
        </Dialog>
    );
};

export default InvoiceFormDialog;
