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

const choiceOf = (inv, rates) => (inv?.tax_treatment !== 'gst' ? 'non_gst' : rates.includes(inv.gst_rate) ? String(inv.gst_rate) : 'custom');
const lineOf = (it) => ({ description: it.description, quantity: String(it.quantity), unit_rate: String(it.unit_rate) });

/** Create (or edit a DRAFT) invoice. Creating an invoice never records a payment. */
const InvoiceFormDialog = ({ projectId, overview, options, editing, onClose, onSaved, notify }) => {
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
        if (!v.description.trim()) next.description = 'Describe the invoice';
        if (v.itemised) { if (v.lines.some((l) => !l.description.trim() || !isAmount(l.unit_rate) || !(Number(l.quantity) > 0))) next.lines = 'Every line needs a description, a quantity and a rate'; } else if (!isAmount(v.amount) || Number(v.amount) <= 0) next.amount = 'Enter an amount greater than zero';
        if (v.tax === 'custom' && !(Number(v.custom) > 0 && Number(v.custom) <= 100)) next.custom = 'Enter a rate between 0 and 100';
        if (v.due_date && v.due_date < v.invoice_date) next.due = 'The due date cannot be before the invoice date';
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
            notify(issue ? `Invoice ${invoice.invoice_no} issued` : 'Draft saved');
            await onSaved(invoice);
            onClose();
        } catch (e) {
            setError(messageOf(e));
            setBusy(false);
        }
    };

    return (
        <Dialog id="invoice-form-title" title={editing ? 'Edit draft invoice' : 'New invoice'} wide onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} />
                <Button text="Save draft" variant="secondary" onClick={() => save(false)} disabled={busy} />
                <Button text={busy ? 'Saving…' : 'Save & issue'} variant="primary" onClick={() => save(true)} disabled={busy} />
            </>
        )}>
            <p className="text-xs text-(--cms-muted)">An invoice is a receivable. It does not record any payment. Issuing assigns the invoice number and freezes the invoice.</p>
            <form onSubmit={(e) => { e.preventDefault(); save(false); }} noValidate className="flex flex-col gap-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Input label="Project" value={overview.project.name} readOnly disabled />
                    <Input label="Client" value={overview.project.client_name ?? '—'} readOnly disabled />
                </div>
                <Input label="Invoice description" required value={v.description} onChange={(e) => set({ description: e.target.value })} maxLength={300} error={errors.description} />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <Input label="Invoice date" required type="date" value={v.invoice_date} onChange={(e) => set({ invoice_date: e.target.value })} />
                    <Input label="Due date" type="date" value={v.due_date} min={v.invoice_date} onChange={(e) => set({ due_date: e.target.value })} error={errors.due} />
                    <SelectField label="Phase / milestone" value={v.phaseId} onChange={(phaseId) => set({ phaseId })} placeholder="None" options={options.phases.map((p) => ({ value: String(p.id), label: p.name }))} />
                </div>
                <label className="flex items-center gap-2 text-[13px] font-medium text-(--cms-ink-2)"><input type="checkbox" checked={v.itemised} onChange={(e) => set({ itemised: e.target.checked })} /> Itemise billable lines (amounts excluding GST)</label>
                {v.itemised ? (
                    <div className="flex flex-col gap-2">
                        {v.lines.map((l, i) => (
                            <div key={i} className="grid grid-cols-[1fr_64px_96px_32px] items-end gap-2 sm:grid-cols-[1fr_80px_120px_32px]">
                                <Input label={i === 0 ? 'Description' : undefined} aria-label={`Line ${i + 1} description`} value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} maxLength={300} />
                                <Input label={i === 0 ? 'Qty' : undefined} aria-label={`Line ${i + 1} quantity`} type="number" step="0.001" min="0" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} />
                                <Input label={i === 0 ? 'Rate (₹)' : undefined} aria-label={`Line ${i + 1} rate`} type="number" step="0.01" min="0" value={l.unit_rate} onChange={(e) => setLine(i, { unit_rate: e.target.value })} />
                                <button type="button" aria-label={`Remove line ${i + 1}`} disabled={v.lines.length === 1} onClick={() => set({ lines: v.lines.filter((_, idx) => idx !== i) })} className="mb-2 text-(--cms-muted) hover:text-(--cms-danger) disabled:opacity-30"><FiTrash2 size={15} /></button>
                            </div>
                        ))}
                        <button type="button" onClick={() => set({ lines: [...v.lines, { description: '', quantity: '1', unit_rate: '' }] })} className="flex w-max items-center gap-1 text-xs font-semibold text-(--cms-accent-text)"><FiPlus size={12} /> Add line</button>
                        {errors.lines && <p className="text-[12.5px] text-(--cms-danger)">{errors.lines}</p>}
                        <p className="text-xs text-(--cms-muted)">Lines total {formatINR(itemTotal)} before GST.</p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <Input label="Amount (₹)" required type="number" step="0.01" min="0" value={v.amount} onChange={(e) => set({ amount: e.target.value })} error={errors.amount} />
                        <SelectField label="Amount includes GST?" value={v.mode} onChange={(mode) => set({ mode })} options={[{ value: 'inclusive', label: 'Amount includes GST' }, { value: 'exclusive', label: 'Amount excludes GST (add GST)' }]} />
                    </div>
                )}
                <TaxFields choice={v.tax} custom={v.custom} onChoice={(tax) => set({ tax })} onCustom={(c) => set({ custom: c })} rates={rates} amount={v.itemised ? itemTotal : v.amount} mode={v.itemised ? 'exclusive' : v.mode} error={errors.custom} />
                {v.tax !== 'non_gst' && !overview.company.has_gstin && <p role="alert" className="text-xs font-medium text-(--cms-danger)">The company GSTIN is not set. You can save a draft, but a GST invoice cannot be issued until it is added in Company Settings.</p>}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Input label="Contract reference" value={v.contract_ref} onChange={(e) => set({ contract_ref: e.target.value })} maxLength={100} />
                    <Input label="Notes (optional)" value={v.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={2000} />
                </div>
                <FormError message={error} />
                <button type="submit" className="sr-only" tabIndex={-1}>Save</button>
            </form>
        </Dialog>
    );
};

export default InvoiceFormDialog;
