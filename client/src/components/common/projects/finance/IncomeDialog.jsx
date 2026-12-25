import { useRef, useState } from 'react';
import Button from '../../Button';
import Input from '../../Input';
import { businessDate } from '../../leads/leadFormat';
import { newRequestKey } from '../../leads/leadHooks';
import { messageOf } from '../projectHooks';
import { formatINR } from '../projectFormat';
import { Dialog, FormError, SelectField } from '../projectUi';
import { financeApi } from './financeApi';
import { isAmount, PAYMENT_MODES, TYPE_LABEL, taxPayload } from './financeFormat';
import TaxFields from './TaxFields';
import { tr, useLanguage } from '../../../../i18n';
import { tv } from '../../../../i18n/values';

const radio = 'flex items-center gap-2 text-[13px] font-medium text-(--cms-ink-2)';
const blank = (preset) => ({ type: preset?.invoiceId ? 'partial' : 'advance', target: preset?.invoiceId ? 'invoice' : 'new', invoiceId: preset?.invoiceId ? String(preset.invoiceId) : '', phaseId: '', description: '', amount: '', invoiceAmount: '', due: '', tax: 'non_gst', custom: '', date: businessDate(), mode: 'Bank Transfer', reference: '', notes: '' });

/** Add Income: records a REAL client receipt (advance / partial / full). Invoice creation and payment are separate unless "create invoice" is chosen. */
const IncomeDialog = ({ projectId, project, overview, options, invoices, preset, onClose, onSaved, notify }) => {
    useLanguage();
    const [v, setV] = useState(() => blank(preset));
    const [errors, setErrors] = useState({});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const key = useRef(newRequestKey());
    const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
    const payable = invoices.filter((i) => i.status === 'issued' && i.outstanding_amount > 0);
    const chosen = payable.find((i) => String(i.id) === v.invoiceId);
    const remaining = overview.contract.remaining_contract_amount;
    const settle = v.type === 'full' && v.target === 'contract';
    const entered = v.type === 'full' ? (v.target === 'invoice' ? chosen?.outstanding_amount : settle ? remaining : Number(v.amount)) : Number(v.amount);
    const after = Math.max(remaining - (Number.isFinite(entered) ? entered : 0), 0);
    const targets = v.type === 'advance' ? [] : [['invoice', 'Existing invoice'], ['new', tr('common:more.t83b5caef')], ...(v.type === 'full' ? [['contract', tr('common:more.tba77cc7b')]] : [])];

    const choose = (type) => set({ type, amount: '', target: type === 'advance' ? 'new' : (payable.length ? 'invoice' : 'new') });

    const validate = () => {
        const next = {};
        const needsAmount = v.type !== 'full' || v.target === 'new';
        if (needsAmount && (!isAmount(v.amount) || Number(v.amount) <= 0)) next.amount = tr('projects:IncomeDialog.enterAnAmountGreaterThan');
        if (v.type !== 'advance' && v.target === 'invoice' && !chosen) next.invoice = tr('projects:IncomeDialog.selectAnInvoice');
        if (v.type === 'partial' && v.target === 'invoice' && chosen && Number(v.amount) > chosen.outstanding_amount) next.amount = tr('projects:IncomeDialog.atMostIsOutstanding', { outstanding_amount: formatINR(chosen.outstanding_amount) });
        if (v.type === 'partial' && v.target === 'new' && (!isAmount(v.invoiceAmount) || Number(v.invoiceAmount) <= Number(v.amount))) next.invoiceAmount = tr('projects:IncomeDialog.enterAnInvoiceAmountLarger');
        if (settle && !(remaining > 0)) next.amount = tr('projects:IncomeDialog.nothingRemainsOnTheContract');
        if (v.tax === 'custom' && !(Number(v.custom) > 0 && Number(v.custom) <= 100)) next.custom = tr('projects:IncomeDialog.enterARateBetween0');
        if (!v.date) next.date = tr('common:shared.chooseThePaymentDate');
        else if (v.date > businessDate()) next.date = tr('projects:IncomeDialog.theDateCannotBeIn');
        setErrors(next);
        return Object.keys(next).length === 0;
    };

    const save = async (another) => {
        if (busy || !validate()) return;
        setBusy(true);
        setError('');
        const base = { payment_type: v.type, paid_on: v.date, payment_mode: v.mode, reference: v.reference, notes: v.notes, description: v.description, phase_id: v.phaseId || undefined };
        let body;
        if (v.type === 'advance') body = { ...base, amount: v.amount, ...taxPayload(v.tax, v.custom) };
        else if (v.target === 'invoice') body = { ...base, invoice_id: Number(v.invoiceId), amount: v.type === 'full' ? chosen.outstanding_amount : v.amount };
        else if (v.target === 'contract') body = { ...base, settle_contract: true, amount: remaining };
        else body = { ...base, amount: v.amount, create_invoice: { description: v.description || tr('projects:IncomeDialog.clientPayment', { value: TYPE_LABEL[v.type] }), due_date: v.due || undefined, amount: v.type === 'full' ? v.amount : v.invoiceAmount, amount_mode: 'inclusive', ...taxPayload(v.tax, v.custom) } };
        try {
            const res = await financeApi.recordIncome(projectId, body, key.current);
            key.current = newRequestKey();
            notify(res.invoice ? tr('projects:IncomeDialog.paymentRecorded', { invoice_no: res.invoice.invoice_no }) : tr('projects:IncomeDialog.incomeRecorded'));
            await onSaved();
            if (another) { setV({ ...blank(), type: v.type, mode: v.mode, date: v.date }); setErrors({}); setBusy(false); } else onClose();
        } catch (e) {
            setError(messageOf(e));
            setBusy(false);
        }
    };

    return (
        <Dialog id="income-title" title={tr('common:shared.addIncome')} wide onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={tr('projects:IncomeDialog.saveAddAnother')} variant="secondary" onClick={() => save(true)} disabled={busy} />
                <Button text={busy ? tr('common:shared.saving') : tr('projects:IncomeDialog.saveIncome')} variant="success" onClick={() => save(false)} disabled={busy} />
            </>
        )}>
            <p className="text-xs text-(--cms-muted)">{tr('projects:IncomeDialog.recordAClientPaymentYou')}</p>
            <form onSubmit={(e) => { e.preventDefault(); save(false); }} noValidate className="flex flex-col gap-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Input label={tr('common:shared.project')} value={project.name} readOnly disabled />
                    <SelectField label={tr('projects:IncomeDialog.phaseMilestoneOptional')} value={v.phaseId} onChange={(phaseId) => set({ phaseId })} placeholder={tr('common:shared.noPhase')} options={options.phases.map((p) => ({ value: String(p.id), label: p.name }))} />
                </div>
                <fieldset className="flex flex-wrap gap-4" aria-label={tr('common:shared.paymentType')}>
                    {Object.entries(TYPE_LABEL).map(([t, label]) => <label key={t} className={radio}><input type="radio" name="income-type" checked={v.type === t} onChange={() => choose(t)} /> {tv(label)}</label>)}
                </fieldset>
                {v.type === 'advance' && <p className="text-xs text-(--cms-muted)">{tr('projects:IncomeDialog.anAdvanceIsReceivedBefore')}</p>}
                {targets.length > 0 && (
                    <fieldset className="flex flex-col gap-2 rounded-lg border border-(--cms-line) p-3" aria-label={tr('projects:IncomeDialog.applyPaymentTo')}>
                        {targets.map(([t, label]) => <label key={t} className={radio}><input type="radio" name="income-target" checked={v.target === t} onChange={() => set({ target: t })} /> {tv(label)}</label>)}
                        {v.target === 'invoice' && (
                            <>
                                <SelectField label={tr('common:shared.invoice')} value={v.invoiceId} onChange={(invoiceId) => set({ invoiceId })} placeholder={payable.length ? tr('projects:IncomeDialog.selectInvoice') : tr('projects:IncomeDialog.noInvoicesAwaitingPayment')} error={errors.invoice}
                                    options={payable.map((i) => ({ value: String(i.id), label: `${i.invoice_no} · outstanding ${formatINR(i.outstanding_amount)}` }))} />
                                {chosen && v.type === 'full' && <p className="text-xs text-(--cms-muted)">{tr('projects:IncomeDialog.theCurrentOutstandingBalanceOf', { outstanding_amount: formatINR(chosen.outstanding_amount) })}</p>}
                            </>
                        )}
                        {v.target === 'contract' && <p className="text-xs text-(--cms-muted)">{tr('projects:IncomeDialog.recordsTheEntireRemainingContract', { remaining: formatINR(remaining) })}</p>}
                    </fieldset>
                )}
                <Input label={tr('projects:IncomeDialog.paymentDescription')} value={v.description} onChange={(e) => set({ description: e.target.value })} maxLength={300} />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {v.type === 'full' && v.target !== 'new'
                        ? <Input label={tr('projects:IncomeDialog.amountReceivedInclGst')} value={String(v.target === 'invoice' ? (chosen?.outstanding_amount ?? '') : remaining)} readOnly disabled helperText={tr('common:more.t6d4486ca')} />
                        : <Input label={tr('projects:IncomeDialog.amountReceivedInclGst')} required type="number" step="0.01" min="0" value={v.amount} onChange={(e) => set({ amount: e.target.value })} error={errors.amount} />}
                    <Input label={tr('common:shared.paymentDate')} required type="date" max={businessDate()} value={v.date} onChange={(e) => set({ date: e.target.value })} error={errors.date} />
                </div>
                {v.target === 'new' && v.type !== 'advance' && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {v.type === 'partial' && <Input label={tr('projects:IncomeDialog.invoiceAmountInclGst')} type="number" step="0.01" min="0" value={v.invoiceAmount} onChange={(e) => set({ invoiceAmount: e.target.value })} error={errors.invoiceAmount} />}
                        <Input label={tr('projects:IncomeDialog.invoiceDueDate')} type="date" value={v.due} onChange={(e) => set({ due: e.target.value })} />
                    </div>
                )}
                {(v.type === 'advance' || v.target === 'new') && <TaxFields choice={v.tax} custom={v.custom} onChoice={(tax) => set({ tax })} onCustom={(custom) => set({ custom })} rates={overview.gst_rates} amount={v.target === 'new' && v.type === 'partial' ? v.invoiceAmount : v.amount} error={errors.custom} />}
                {v.tax !== 'non_gst' && !overview.company.has_gstin && v.target === 'new' && v.type !== 'advance' && <p role="alert" className="text-xs font-medium text-(--cms-danger)">{tr('projects:IncomeDialog.aGstInvoiceNeedsThe')}</p>}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <SelectField label={tr('common:shared.paymentMode')} value={v.mode} onChange={(mode) => set({ mode })} options={PAYMENT_MODES.map((m) => ({ value: m, label: m }))} />
                    <Input label={tr('projects:IncomeDialog.transactionReference')} value={v.reference} onChange={(e) => set({ reference: e.target.value })} maxLength={100} />
                </div>
                <Input label={tr('common:shared.notesOptional')} value={v.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={2000} />
                <dl className="grid grid-cols-2 gap-2 rounded-lg border border-(--cms-line) bg-(--cms-subtle) p-3 text-[12px]">
                    <div><dt className="text-(--cms-muted)">{tr('projects:IncomeDialog.remainingContractAmount')}</dt><dd className="font-semibold tabular-nums text-(--cms-ink)">{formatINR(remaining)}</dd></div>
                    <div><dt className="text-(--cms-muted)">{tr('projects:IncomeDialog.afterThisReceipt')}</dt><dd className="font-semibold tabular-nums text-(--cms-ink)">{formatINR(after)}</dd></div>
                    <p className="col-span-2 text-[11px] text-(--cms-muted)">{tr('projects:IncomeDialog.revisedContractClientReceiptsRead', { revised_contract: formatINR(overview.contract.revised_contract), client_receipts_to_date: formatINR(overview.contract.client_receipts_to_date) })}</p>
                </dl>
                <FormError message={error} />
                <button type="submit" className="sr-only" tabIndex={-1}>{tr('common:shared.save')}</button>
            </form>
        </Dialog>
    );
};

export default IncomeDialog;
