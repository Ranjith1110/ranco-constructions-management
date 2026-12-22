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

const SOURCES = [['vendor', 'Vendor'], ['labour', 'Labour'], ['subcontractor', 'Subcontractor'], ['equipment', 'Equipment'], ['other', 'Other']];
const radio = 'flex items-center gap-2 text-[13px] font-medium text-(--cms-ink-2)';
const blank = () => ({ source: 'vendor', type: 'full', phaseId: '', vendorId: '', workerId: '', subId: '', assetId: '', categoryId: '', description: '', billRef: '', amount: '', tax: 'non_gst', custom: '', mode: 'Bank Transfer', reference: '', notes: '', date: businessDate() });

/** Add Expense: Labour, Subcontractor and Equipment payments go through their own modules (server-side); Vendor and Other are direct expenses. */
const ExpenseDialog = ({ projectId, overview, options, onClose, onSaved, notify }) => {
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
        if (v.source === 'vendor' && !v.vendorId) next.vendor = 'Select a vendor';
        if (v.source === 'labour' && !worker) next.worker = 'Select a worker';
        if (v.source === 'subcontractor' && !sub) next.sub = 'Select an executed subcontract';
        if (v.source === 'equipment' && !asset) next.asset = 'Select equipment with approved, unposted cost';
        if (v.source === 'other' && !v.categoryId) next.category = 'Choose a category';
        if (direct && !v.description.trim()) next.description = 'Describe the expense';
        if (fixed === null && (!isAmount(v.amount) || Number(v.amount) <= 0)) next.amount = 'Enter an amount greater than zero';
        if (type === 'partial' && v.source === 'labour' && worker && Number(v.amount) > worker.due) next.amount = `At most ${formatINR(worker.due)} is due`;
        if (type === 'partial' && v.source === 'subcontractor' && sub && Number(v.amount) > sub.remaining) next.amount = `At most ${formatINR(sub.remaining)} remains on the contract`;
        if (v.tax === 'custom' && !(Number(v.custom) > 0 && Number(v.custom) <= 100)) next.custom = 'Enter a rate between 0 and 100';
        if (!v.date) next.date = 'Choose the payment date';
        else if (v.date > businessDate()) next.date = 'The date cannot be in the future';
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
            notify('Expense recorded');
            await onSaved();
            if (another) { setV({ ...blank(), source: v.source, mode: v.mode, date: v.date, phaseId: v.phaseId }); setErrors({}); setBusy(false); } else onClose();
        } catch (e) {
            setError(messageOf(e));
            setBusy(false);
        }
    };

    return (
        <Dialog id="expense-title" title="Add expense" wide onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} />
                <Button text="Save + Add Another" variant="secondary" onClick={() => save(true)} disabled={busy} />
                <Button text={busy ? 'Saving…' : 'Save expense'} variant="danger" onClick={() => save(false)} disabled={busy} />
            </>
        )}>
            <p className="text-xs text-(--cms-muted)">Record a payment you have actually made. It posts as one DEBIT in the project ledger and updates the module it belongs to.</p>
            <form onSubmit={(e) => { e.preventDefault(); save(false); }} noValidate className="flex flex-col gap-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Input label="Project" value={overview.project.name} readOnly disabled />
                    <SelectField label="Phase (optional)" value={v.phaseId} onChange={(phaseId) => set({ phaseId })} placeholder="Project-level (no phase)" options={options.phases.map((p) => ({ value: String(p.id), label: p.name }))} />
                </div>
                <fieldset className="flex flex-wrap gap-4" aria-label="Expense source">
                    {SOURCES.map(([s, label]) => <label key={s} className={radio}><input type="radio" name="expense-source" checked={v.source === s} onChange={() => switchSource(s)} /> {label}</label>)}
                </fieldset>

                {v.source === 'vendor' && <SelectField label="Vendor" required value={v.vendorId} onChange={(vendorId) => set({ vendorId })} placeholder="Select vendor" error={errors.vendor} options={options.vendors.map((x) => ({ value: String(x.id), label: x.trade ? `${x.name} · ${x.trade}` : x.name }))} />}
                {v.source === 'labour' && (
                    <>
                        <SelectField label="Worker" required value={v.workerId} onChange={(workerId) => set({ workerId, amount: '' })} placeholder="Select worker" error={errors.worker} options={options.workers.map((w) => ({ value: String(w.assignment_id), label: `${w.name}${w.category ? ` · ${w.category}` : ''}` }))} />
                        {worker && <dl className="grid grid-cols-2 gap-2 rounded-lg border border-(--cms-line) bg-(--cms-subtle) p-3 text-[12px] sm:grid-cols-4">
                            <div><dt className="text-(--cms-muted)">Earned</dt><dd className="font-semibold tabular-nums">{formatINR(worker.earned)}</dd></div>
                            <div><dt className="text-(--cms-muted)">Paid</dt><dd className="font-semibold tabular-nums">{formatINR(worker.paid)}</dd></div>
                            <div><dt className="text-(--cms-muted)">Outstanding due</dt><dd className="font-semibold tabular-nums">{formatINR(worker.due)}</dd></div>
                            <div><dt className="text-(--cms-muted)">Advance balance</dt><dd className="font-semibold tabular-nums">{formatINR(worker.advance)}</dd></div>
                        </dl>}
                    </>
                )}
                {v.source === 'subcontractor' && (
                    <>
                        <SelectField label="Subcontract (executed)" required value={v.subId} onChange={(subId) => set({ subId, amount: '' })} placeholder={options.subcontracts.length ? 'Select contract' : 'No executed subcontracts'} error={errors.sub} options={options.subcontracts.map((s) => ({ value: String(s.id), label: `${s.ref} · ${s.vendor_name}` }))} />
                        {sub && <dl className="grid grid-cols-3 gap-2 rounded-lg border border-(--cms-line) bg-(--cms-subtle) p-3 text-[12px]">
                            <div><dt className="text-(--cms-muted)">Contract</dt><dd className="font-semibold tabular-nums">{formatINR(sub.contract_value)}</dd></div>
                            <div><dt className="text-(--cms-muted)">Paid</dt><dd className="font-semibold tabular-nums">{formatINR(sub.paid)}</dd></div>
                            <div><dt className="text-(--cms-muted)">Remaining</dt><dd className="font-semibold tabular-nums">{formatINR(sub.remaining)}</dd></div>
                        </dl>}
                    </>
                )}
                {v.source === 'equipment' && (
                    <>
                        <SelectField label="Equipment with approved, unposted cost" required value={v.assetId} onChange={(assetId) => set({ assetId })} placeholder={options.equipment.length ? 'Select equipment' : 'Nothing to post'} error={errors.asset} options={options.equipment.map((e) => ({ value: String(e.asset_id), label: `${e.asset_code} · ${e.name} · ${formatINR(e.unposted)}` }))} />
                        <p className="text-xs text-(--cms-muted)">Posts the approved, not-yet-paid usage and maintenance cost of this equipment once. Already posted cost cannot be posted again.</p>
                    </>
                )}
                {v.source === 'other' && <SelectField label="Expense category" required value={v.categoryId} onChange={(categoryId) => set({ categoryId })} placeholder="Category…" error={errors.category} options={options.categories.map((c) => ({ value: String(c.id), label: c.name }))} />}
                {v.source === 'vendor' && <SelectField label="Expense category (optional)" value={v.categoryId} onChange={(categoryId) => set({ categoryId })} placeholder="No category" options={options.categories.map((c) => ({ value: String(c.id), label: c.name }))} />}
                {direct && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <Input label="Description" required value={v.description} onChange={(e) => set({ description: e.target.value })} maxLength={300} error={errors.description} />
                        <Input label="Supplier bill / reference no." value={v.billRef} onChange={(e) => set({ billRef: e.target.value })} maxLength={100} />
                    </div>
                )}

                {types.length > 0 && (
                    <fieldset className="flex flex-wrap gap-4" aria-label="Payment type">
                        {types.map((t) => <label key={t} className={radio}><input type="radio" name="expense-type" checked={type === t} onChange={() => set({ type: t, amount: '' })} /> {TYPE_LABEL[t]}</label>)}
                    </fieldset>
                )}
                {direct && <p className="text-xs text-(--cms-muted)">A direct payment has no outstanding balance to settle, so the payment type is recorded as a label only.</p>}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {fixed !== null && fixed !== undefined
                        ? <Input label="Amount (₹)" value={String(fixed)} readOnly disabled helperText="Calculated from the current balance" />
                        : <Input label={direct ? 'Expense amount (₹, incl. GST)' : 'Amount (₹)'} required type="number" step="0.01" min="0" value={v.amount} onChange={(e) => set({ amount: e.target.value })} error={errors.amount} />}
                    <Input label="Payment date" required type="date" max={businessDate()} value={v.date} onChange={(e) => set({ date: e.target.value })} error={errors.date} />
                </div>
                {direct && <TaxFields choice={v.tax} custom={v.custom} onChoice={(tax) => set({ tax })} onCustom={(custom) => set({ custom })} rates={overview.gst_rates} amount={v.amount} error={errors.custom} />}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <SelectField label="Payment mode" value={v.mode} onChange={(mode) => set({ mode })} options={PAYMENT_MODES.map((m) => ({ value: m, label: m }))} />
                    <Input label="Reference no." value={v.reference} onChange={(e) => set({ reference: e.target.value })} maxLength={100} />
                </div>
                <Input label="Notes (optional)" value={v.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={2000} />
                <div className={`rounded-lg border p-3 text-[12px] ${budget.over_budget ? 'border-(--cms-danger) text-(--cms-danger)' : 'border-(--cms-line) bg-(--cms-subtle) text-(--cms-ink-2)'}`}>
                    Remaining spending budget <strong className="tabular-nums">{formatINR(budget.remaining)}</strong> <span className="text-(--cms-muted)">(project budget {formatINR(budget.project_budget)} − payments {formatINR(budget.spent)}; read-only)</span>
                    {budget.over_budget && <p className="mt-1 font-semibold">Spending already exceeds the project budget. Expenses are still recorded.</p>}
                </div>
                <FormError message={error} />
                <button type="submit" className="sr-only" tabIndex={-1}>Save</button>
            </form>
        </Dialog>
    );
};

export default ExpenseDialog;
