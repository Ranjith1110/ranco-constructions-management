import { useRef, useState } from 'react';
import Button from '../Button';
import Input from '../Input';
import { businessDate } from '../leads/leadFormat';
import { newRequestKey } from '../leads/leadHooks';
import { formatINR } from '../projects/projectFormat';
import { messageOf } from '../projects/projectHooks';
import { Dialog, FormError, SelectField } from '../projects/projectUi';
import { isAmount, PAYMENT_MODES } from '../projects/finance/financeFormat';
import { companyFinanceApi } from './companyFinanceApi';

const Footer = ({ onClose, busy, label, onSave, variant = 'primary' }) => (
    <>
        <Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} />
        <Button text={busy ? 'Saving…' : label} variant={variant} onClick={onSave} disabled={busy} />
    </>
);

/** Runs `work`, reporting the server's message in the dialog and closing through onDone on success. */
function useAction(onDone) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const run = async (work) => {
        if (busy) return;
        setBusy(true); setError('');
        try { await work(); await onDone(); } catch (e) { setError(messageOf(e)); setBusy(false); }
    };
    return { busy, error, setError, run };
}

export const SalaryDialog = ({ person, onClose, onDone }) => {
    const [amount, setAmount] = useState(person.monthly_salary ? String(person.monthly_salary) : '');
    const [from, setFrom] = useState(person.effective_from ?? businessDate());
    const a = useAction(onDone);
    const save = () => {
        if (!isAmount(amount) || Number(amount) <= 0) return a.setError('Enter a monthly salary greater than zero');
        return a.run(() => companyFinanceApi.setSalary(person.id, { monthly_salary: Number(amount), effective_from: from }));
    };
    return (
        <Dialog id="salary-title" title={`Salary — ${person.name}`} onClose={a.busy ? () => {} : onClose} footer={<Footer onClose={onClose} busy={a.busy} label="Save salary" onSave={save} />}>
            <p className="text-xs text-(--cms-muted)">The monthly salary is used as the base amount when a payroll run is calculated. Salary amounts are never written to the audit trail.</p>
            <div className="flex flex-col gap-3">
                <Input label="Monthly salary (₹)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
                <Input label="Effective from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} required />
                <FormError message={a.error} />
            </div>
        </Dialog>
    );
};

export const AdvanceDialog = ({ staff, onClose, onDone, notify }) => {
    const [userId, setUserId] = useState('');
    const [amount, setAmount] = useState('');
    const [date, setDate] = useState(businessDate());
    const [mode, setMode] = useState('Bank Transfer');
    const [reference, setReference] = useState('');
    const [notes, setNotes] = useState('');
    const key = useRef(newRequestKey());
    const a = useAction(onDone);
    const save = () => {
        if (!userId) return a.setError('Select a staff member');
        if (!isAmount(amount) || Number(amount) <= 0) return a.setError('Enter an amount greater than zero');
        return a.run(async () => {
            await companyFinanceApi.createAdvance({ user_id: Number(userId), amount: Number(amount), advance_date: date, payment_mode: mode, reference: reference || undefined, notes: notes || undefined }, key.current);
            key.current = newRequestKey();
            notify('Staff advance recorded');
        });
    };
    return (
        <Dialog id="advance-title" title="Record staff advance" onClose={a.busy ? () => {} : onClose} footer={<Footer onClose={onClose} busy={a.busy} label="Record advance" onSave={save} variant="danger" />}>
            <p className="text-xs text-(--cms-muted)">This is real money paid to a staff member. It is posted once to the company ledger. It is recovered from salary only when an administrator enters a recovery on a payroll line.</p>
            <div className="flex flex-col gap-3">
                <SelectField label="Staff member" value={userId} onChange={setUserId} placeholder="Select staff" required options={staff.filter((s) => s.status === 'active').map((s) => ({ value: String(s.id), label: s.name }))} />
                <Input label="Amount (₹)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Input label="Advance date" type="date" value={date} max={businessDate()} onChange={(e) => setDate(e.target.value)} required />
                    <SelectField label="Payment method" value={mode} onChange={setMode} options={PAYMENT_MODES.map((m) => ({ value: m, label: m }))} />
                </div>
                <Input label="Reference" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} />
                <Input label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
                <FormError message={a.error} />
            </div>
        </Dialog>
    );
};

export const LineDialog = ({ line, balance, onClose, onDone }) => {
    const [ded, setDed] = useState(String(line.manual_deduction || ''));
    const [reason, setReason] = useState(line.deduction_reason ?? '');
    const [rec, setRec] = useState(String(line.advance_recovery || ''));
    const a = useAction(onDone);
    const n = (t) => (t === '' ? 0 : Number(t));
    const net = line.base_salary - n(ded) - n(rec);
    const save = () => {
        if ((ded && !isAmount(ded)) || (rec && !isAmount(rec))) return a.setError('Enter valid amounts');
        if (n(ded) > 0 && !reason.trim()) return a.setError('Give a reason for the deduction');
        if (net < 0) return a.setError('Deductions cannot be more than the salary');
        return a.run(() => companyFinanceApi.updateLine(line.id, { manual_deduction: n(ded), deduction_reason: reason, advance_recovery: n(rec) }));
    };
    return (
        <Dialog id="line-title" title={`Adjust salary — ${line.name}`} onClose={a.busy ? () => {} : onClose} footer={<Footer onClose={onClose} busy={a.busy} label="Save adjustment" onSave={save} />}>
            <p className="text-xs text-(--cms-muted)">Nothing is deducted automatically. Staff attendance and leave data do not exist yet, so any deduction is one you decide and explain here.</p>
            <div className="flex flex-col gap-3">
                <Input label="Base salary (₹)" value={String(line.base_salary)} readOnly disabled />
                <Input label="Deduction (₹)" inputMode="decimal" value={ded} onChange={(e) => setDed(e.target.value)} />
                <Input label="Reason for deduction" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
                <Input label="Advance recovery (₹)" inputMode="decimal" value={rec} onChange={(e) => setRec(e.target.value)} helperText={`Outstanding advance: ${formatINR(balance)}. Recovery moves no cash.`} />
                <p className="text-[13px] font-semibold text-(--cms-ink)">Net salary: {formatINR(net)}</p>
                <FormError message={a.error} />
            </div>
        </Dialog>
    );
};

export const PayDialog = ({ line, onClose, onDone, notify }) => {
    const [amount, setAmount] = useState(String(line.outstanding));
    const [date, setDate] = useState(businessDate());
    const [mode, setMode] = useState('Bank Transfer');
    const [reference, setReference] = useState('');
    const key = useRef(newRequestKey());
    const a = useAction(onDone);
    const save = () => {
        if (!isAmount(amount) || Number(amount) <= 0) return a.setError('Enter an amount greater than zero');
        if (Number(amount) > line.outstanding) return a.setError(`At most ${formatINR(line.outstanding)} is unpaid`);
        return a.run(async () => {
            await companyFinanceApi.payLine(line.id, { amount: Number(amount), paid_on: date, payment_mode: mode, reference: reference || undefined }, key.current);
            key.current = newRequestKey();
            notify('Salary payment recorded');
        });
    };
    return (
        <Dialog id="pay-title" title={`Pay salary — ${line.name}`} onClose={a.busy ? () => {} : onClose} footer={<Footer onClose={onClose} busy={a.busy} label="Record payment" onSave={save} variant="danger" />}>
            <p className="text-xs text-(--cms-muted)">Net {formatINR(line.net_salary)} · paid {formatINR(line.paid_amount)} · unpaid {formatINR(line.outstanding)}. Each payment is one outgoing transaction in the company ledger.</p>
            <div className="flex flex-col gap-3">
                <Input label="Amount (₹)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Input label="Payment date" type="date" value={date} max={businessDate()} onChange={(e) => setDate(e.target.value)} required />
                    <SelectField label="Payment method" value={mode} onChange={setMode} options={PAYMENT_MODES.map((m) => ({ value: m, label: m }))} />
                </div>
                <Input label="Reference" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} />
                <FormError message={a.error} />
            </div>
        </Dialog>
    );
};
