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

const SOURCES = [['vendor', 'Vendor'], ['labour', 'Labour'], ['subcontractor', 'Subcontractor'], ['equipment', 'Equipment'], ['other', 'Other']];
const radio = 'flex items-center gap-2 text-[13px] font-medium text-(--cms-ink-2)';
const blank = () => ({ source: 'vendor', type: 'full', phaseId: '', vendorId: '', workerId: '', subId: '', assetId: '', categoryId: '', description: '', billRef: '', amount: '', tax: 'non_gst', custom: '', mode: 'Bank Transfer', reference: '', notes: '', date: businessDate() });

/** Add Expense: Labour, Subcontractor and Equipment payments go through their own modules (server-side); Vendor and Other are direct expenses. */
const ExpenseDialog = ({ projectId, overview, options, onClose, onSaved, notify }) => {
    useLanguage();
    const [v, setV] = useState(blank);
    const [errors, setErrors] = useState({});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const key = useRef(newRequestKey());
    const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
    const worker = options.workers.find((w) => String(w.assignment_id) === v.workerId);
    const sub = options.subcontracts.find((s) => String(s.id) === v.subId);
    const asset = options.equipment.find((e) => String(e.asset_id) === v.assetId);
    const budget = options.budget;

    const types = v.source === 'labour' ? (worker && worker.due > 0 ? ['partial', 'full'] : ['advance'])
        : v.source === 'subcontractor' ? ['advance', 'partial', 'full'] : v.source === 'equipment' ? [] : ['advance', 'partial', 'full'];
    const type = types.includes(v.type) ? v.type : types[0];
    const fixed = (v.source === 'labour' && type === 'full' && worker) ? worker.due : (v.source === 'subcontractor' && type === 'full' && sub) ? sub.remaining : v.source === 'equipment' ? asset?.unposted : null;
    const direct = v.source === 'vendor' || v.source === 'other';

    const switchSource = (source) => setV({ ...blank(), source, mode: v.mode, date: v.date, phaseId: v.phaseId });

    const validate = () => {
        const next = {};
        if (v.source === 'vendor' && !v.vendorId) next.vendor = tr('projects:ExpenseDialog.selectAVendor');
        if (v.source === 'labour' && !worker) next.worker = tr('projects:ExpenseDialog.selectAWorker');
        if (v.source === 'subcontractor' && !sub) next.sub = tr('projects:ExpenseDialog.selectAnExecutedSubcontract');
        if (v.source === 'equipment' && !asset) next.asset = tr('projects:ExpenseDialog.selectEquipmentWithApprovedUnposted');
        if (v.source === 'other' && !v.categoryId) next.category = tr('projects:ExpenseDialog.chooseACategory');
        if (direct && !v.description.trim()) next.description = tr('projects:ExpenseDialog.describeTheExpense');
        if (fixed === null && (!isAmount(v.amount) || Number(v.amount) <= 0)) next.amount = tr('projects:ExpenseDialog.enterAnAmountGreaterThan');
        if (type === 'partial' && v.source === 'labour' && worker && Number(v.amount) > worker.due) next.amount = tr('projects:ExpenseDialog.atMostIsDue', { due: formatINR(worker.due) });
        if (type === 'partial' && v.source === 'subcontractor' && sub && Number(v.amount) > sub.remaining) next.amount = tr('projects:ExpenseDialog.atMostRemainsOnThe', { remaining: formatINR(sub.remaining) });
        if (v.tax === 'custom' && !(Number(v.custom) > 0 && Number(v.custom) <= 100)) next.custom = tr('projects:ExpenseDialog.enterARateBetween0');
        if (!v.date) next.date = tr('common:shared.chooseThePaymentDate');
        else if (v.date > businessDate()) next.date = tr('projects:ExpenseDialog.theDateCannotBeIn');
        setErrors(next);
        return Object.keys(next).length === 0;
    };

    const save = async (another) => {
        if (busy || !validate()) return;
        setBusy(true);
        setError('');
        const body = { source: v.source, payment_type: type ?? 'full', amount: fixed === null ? v.amount : undefined, paid_on: v.date, payment_mode: v.mode, reference: v.reference, notes: v.notes, phase_id: v.phaseId || undefined };
        if (v.source === 'labour') body.assignment_id = Number(v.workerId);
        if (v.source === 'subcontractor') body.subcontract_id = Number(v.subId);
        if (v.source === 'equipment') body.asset_id = Number(v.assetId);
        if (direct) Object.assign(body, { description: v.description, bill_ref: v.billRef, category_id: v.categoryId || undefined, vendor_id: v.vendorId ? Number(v.vendorId) : undefined, amount: v.amount, ...taxPayload(v.tax, v.custom) });
        try {
            await financeApi.recordExpense(projectId, body, key.current);
            key.current = newRequestKey();
            notify(tr('projects:ExpenseDialog.expenseRecorded'));
            await onSaved();
            if (another) { setV({ ...blank(), source: v.source, mode: v.mode, date: v.date, phaseId: v.phaseId }); setErrors({}); setBusy(false); } else onClose();
        } catch (e) {
            setError(messageOf(e));
            setBusy(false);
        }
    };

    return (
        <Dialog id="expense-title" title={tr('common:shared.addExpense')} wide onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={tr('projects:ExpenseDialog.saveAddAnother')} variant="secondary" onClick={() => save(true)} disabled={busy} />
                <Button text={busy ? tr('common:shared.saving') : tr('projects:ExpenseDialog.saveExpense')} variant="danger" onClick={() => save(false)} disabled={busy} />
            </>
        )}>
            <p className="text-xs text-(--cms-muted)">{tr('projects:ExpenseDialog.recordAPaymentYouHave')}</p>
            <form onSubmit={(e) => { e.preventDefault(); save(false); }} noValidate className="flex flex-col gap-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Input label={tr('common:shared.project')} value={overview.project.name} readOnly disabled />
                    <SelectField label={tr('common:shared.phaseOptional')} value={v.phaseId} onChange={(phaseId) => set({ phaseId })} placeholder={tr('projects:ExpenseDialog.projectLevelNoPhase')} options={options.phases.map((p) => ({ value: String(p.id), label: p.name }))} />
                </div>
                <fieldset className="flex flex-wrap gap-4" aria-label={tr('projects:ExpenseDialog.expenseSource')}>
                    {SOURCES.map(([s, label]) => <label key={s} className={radio}><input type="radio" name="expense-source" checked={v.source === s} onChange={() => switchSource(s)} /> {tv(label)}</label>)}
                </fieldset>

                {v.source === 'vendor' && <SelectField label={tr('common:shared.vendor')} required value={v.vendorId} onChange={(vendorId) => set({ vendorId })} placeholder={tr('projects:ExpenseDialog.selectVendor')} error={errors.vendor} options={options.vendors.map((x) => ({ value: String(x.id), label: x.trade ? `${x.name} · ${x.trade}` : x.name }))} />}
                {v.source === 'labour' && (
                    <>
                        <SelectField label={tr('common:shared.worker')} required value={v.workerId} onChange={(workerId) => set({ workerId, amount: '' })} placeholder={tr('projects:ExpenseDialog.selectWorker')} error={errors.worker} options={options.workers.map((w) => ({ value: String(w.assignment_id), label: `${w.name}${w.category ? ` · ${w.category}` : ''}` }))} />
                        {worker && <dl className="grid grid-cols-2 gap-2 rounded-lg border border-(--cms-line) bg-(--cms-subtle) p-3 text-[12px] sm:grid-cols-4">
                            <div><dt className="text-(--cms-muted)">{tr('common:shared.earned')}</dt><dd className="font-semibold tabular-nums">{formatINR(worker.earned)}</dd></div>
                            <div><dt className="text-(--cms-muted)">{tr('common:shared.paid')}</dt><dd className="font-semibold tabular-nums">{formatINR(worker.paid)}</dd></div>
                            <div><dt className="text-(--cms-muted)">{tr('projects:ExpenseDialog.outstandingDue')}</dt><dd className="font-semibold tabular-nums">{formatINR(worker.due)}</dd></div>
                            <div><dt className="text-(--cms-muted)">{tr('projects:ExpenseDialog.advanceBalance')}</dt><dd className="font-semibold tabular-nums">{formatINR(worker.advance)}</dd></div>
                        </dl>}
                    </>
                )}
                {v.source === 'subcontractor' && (
                    <>
                        <SelectField label={tr('projects:ExpenseDialog.subcontractExecuted')} required value={v.subId} onChange={(subId) => set({ subId, amount: '' })} placeholder={options.subcontracts.length ? tr('projects:ExpenseDialog.selectContract') : tr('projects:ExpenseDialog.noExecutedSubcontracts')} error={errors.sub} options={options.subcontracts.map((s) => ({ value: String(s.id), label: `${s.ref} · ${s.vendor_name}` }))} />
                        {sub && <dl className="grid grid-cols-3 gap-2 rounded-lg border border-(--cms-line) bg-(--cms-subtle) p-3 text-[12px]">
                            <div><dt className="text-(--cms-muted)">{tr('common:shared.contract')}</dt><dd className="font-semibold tabular-nums">{formatINR(sub.contract_value)}</dd></div>
                            <div><dt className="text-(--cms-muted)">{tr('common:shared.paid')}</dt><dd className="font-semibold tabular-nums">{formatINR(sub.paid)}</dd></div>
                            <div><dt className="text-(--cms-muted)">{tr('common:shared.remaining')}</dt><dd className="font-semibold tabular-nums">{formatINR(sub.remaining)}</dd></div>
                        </dl>}
                    </>
                )}
                {v.source === 'equipment' && (
                    <>
                        <SelectField label={tr('projects:ExpenseDialog.equipmentWithApprovedUnpostedCost')} required value={v.assetId} onChange={(assetId) => set({ assetId })} placeholder={options.equipment.length ? tr('projects:ExpenseDialog.selectEquipment') : tr('projects:ExpenseDialog.nothingToPost')} error={errors.asset} options={options.equipment.map((e) => ({ value: String(e.asset_id), label: `${e.asset_code} · ${e.name} · ${formatINR(e.unposted)}` }))} />
                        <p className="text-xs text-(--cms-muted)">{tr('projects:ExpenseDialog.postsTheApprovedNotYet')}</p>
                    </>
                )}
                {v.source === 'other' && <SelectField label={tr('projects:ExpenseDialog.expenseCategory')} required value={v.categoryId} onChange={(categoryId) => set({ categoryId })} placeholder={tr('projects:ExpenseDialog.category')} error={errors.category} options={options.categories.map((c) => ({ value: String(c.id), label: c.name }))} />}
                {v.source === 'vendor' && <SelectField label={tr('projects:ExpenseDialog.expenseCategoryOptional')} value={v.categoryId} onChange={(categoryId) => set({ categoryId })} placeholder={tr('common:shared.noCategory')} options={options.categories.map((c) => ({ value: String(c.id), label: c.name }))} />}
                {direct && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <Input label={tr('common:shared.description')} required value={v.description} onChange={(e) => set({ description: e.target.value })} maxLength={300} error={errors.description} />
                        <Input label={tr('projects:ExpenseDialog.supplierBillReferenceNo')} value={v.billRef} onChange={(e) => set({ billRef: e.target.value })} maxLength={100} />
                    </div>
                )}

                {types.length > 0 && (
                    <fieldset className="flex flex-wrap gap-4" aria-label={tr('common:shared.paymentType')}>
                        {types.map((t) => <label key={t} className={radio}><input type="radio" name="expense-type" checked={type === t} onChange={() => set({ type: t, amount: '' })} /> {TYPE_LABEL[t]}</label>)}
                    </fieldset>
                )}
                {direct && <p className="text-xs text-(--cms-muted)">{tr('projects:ExpenseDialog.aDirectPaymentHasNo')}</p>}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {fixed !== null && fixed !== undefined
                        ? <Input label={tr('common:shared.amount2')} value={String(fixed)} readOnly disabled helperText={tr('common:more.t6d4486ca')} />
                        : <Input label={direct ? tr('projects:ExpenseDialog.expenseAmountInclGst') : tr('common:shared.amount2')} required type="number" step="0.01" min="0" value={v.amount} onChange={(e) => set({ amount: e.target.value })} error={errors.amount} />}
                    <Input label={tr('common:shared.paymentDate')} required type="date" max={businessDate()} value={v.date} onChange={(e) => set({ date: e.target.value })} error={errors.date} />
                </div>
                {direct && <TaxFields choice={v.tax} custom={v.custom} onChoice={(tax) => set({ tax })} onCustom={(custom) => set({ custom })} rates={overview.gst_rates} amount={v.amount} error={errors.custom} />}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <SelectField label={tr('common:shared.paymentMode')} value={v.mode} onChange={(mode) => set({ mode })} options={PAYMENT_MODES.map((m) => ({ value: m, label: m }))} />
                    <Input label={tr('common:shared.referenceNo')} value={v.reference} onChange={(e) => set({ reference: e.target.value })} maxLength={100} />
                </div>
                <Input label={tr('common:shared.notesOptional')} value={v.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={2000} />
                <div className={`rounded-lg border p-3 text-[12px] ${budget.over_budget ? 'border-(--cms-danger) text-(--cms-danger)' : 'border-(--cms-line) bg-(--cms-subtle) text-(--cms-ink-2)'}`}>
                    {tr('projects:ExpenseDialog.remainingSpendingBudget')} <strong className="tabular-nums">{formatINR(budget.remaining)}</strong> <span className="text-(--cms-muted)">{tr('projects:ExpenseDialog.projectBudgetPaymentsReadOnly', { project_budget: formatINR(budget.project_budget), spent: formatINR(budget.spent) })}</span>
                    {budget.over_budget && <p className="mt-1 font-semibold">{tr('projects:ExpenseDialog.spendingAlreadyExceedsTheProject')}</p>}
                </div>
                <FormError message={error} />
                <button type="submit" className="sr-only" tabIndex={-1}>{tr('common:shared.save')}</button>
            </form>
        </Dialog>
    );
};

export default ExpenseDialog;
