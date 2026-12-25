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
import { tr, useLanguage } from '../../../i18n';

const Footer = ({ onClose, busy, label, onSave, variant = 'primary' }) => {
    useLanguage();
    return (
    <>
        <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} />
        <Button text={busy ? tr('common:shared.saving') : label} variant={variant} onClick={onSave} disabled={busy} />
    </>
);
};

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
    useLanguage();
    const [amount, setAmount] = useState(person.monthly_salary ? String(person.monthly_salary) : '');
    const [from, setFrom] = useState(person.effective_from ?? businessDate());
    const a = useAction(onDone);
    const save = () => {
        if (!isAmount(amount) || Number(amount) <= 0) return a.setError(tr('finance:PayrollDialogs.enterAMonthlySalaryGreater'));
        return a.run(() => companyFinanceApi.setSalary(person.id, { monthly_salary: Number(amount), effective_from: from }));
    };
    return (
        <Dialog id="salary-title" title={tr('finance:PayrollDialogs.salary', { name: person.name })} onClose={a.busy ? () => {} : onClose} footer={<Footer onClose={onClose} busy={a.busy} label={tr('finance:PayrollDialogs.saveSalary')} onSave={save} />}>
            <p className="text-xs text-(--cms-muted)">{tr('finance:PayrollDialogs.theMonthlySalaryIsUsed')}</p>
            <div className="flex flex-col gap-3">
                <Input label={tr('finance:PayrollDialogs.monthlySalary')} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
                <Input label={tr('finance:PayrollDialogs.effectiveFrom')} type="date" value={from} onChange={(e) => setFrom(e.target.value)} required />
                <FormError message={a.error} />
            </div>
        </Dialog>
    );
};

export const AdvanceDialog = ({ staff, onClose, onDone, notify }) => {
    useLanguage();
    const [userId, setUserId] = useState('');
    const [amount, setAmount] = useState('');
    const [date, setDate] = useState(businessDate());
    const [mode, setMode] = useState('Bank Transfer');
    const [reference, setReference] = useState('');
    const [notes, setNotes] = useState('');
    const key = useRef(newRequestKey());
    const a = useAction(onDone);
    const save = () => {
        if (!userId) return a.setError(tr('finance:PayrollDialogs.selectAStaffMember'));
        if (!isAmount(amount) || Number(amount) <= 0) return a.setError(tr('finance:PayrollDialogs.enterAnAmountGreaterThan'));
        return a.run(async () => {
            await companyFinanceApi.createAdvance({ user_id: Number(userId), amount: Number(amount), advance_date: date, payment_mode: mode, reference: reference || undefined, notes: notes || undefined }, key.current);
            key.current = newRequestKey();
            notify(tr('finance:PayrollDialogs.staffAdvanceRecorded'));
        });
    };
    return (
        <Dialog id="advance-title" title={tr('finance:PayrollDialogs.recordStaffAdvance')} onClose={a.busy ? () => {} : onClose} footer={<Footer onClose={onClose} busy={a.busy} label={tr('finance:PayrollDialogs.recordAdvance')} onSave={save} variant="danger" />}>
            <p className="text-xs text-(--cms-muted)">{tr('finance:PayrollDialogs.thisIsRealMoneyPaid')}</p>
            <div className="flex flex-col gap-3">
                <SelectField label={tr('finance:PayrollDialogs.staffMember')} value={userId} onChange={setUserId} placeholder={tr('finance:PayrollDialogs.selectStaff')} required options={staff.filter((s) => s.status === 'active').map((s) => ({ value: String(s.id), label: s.name }))} />
                <Input label={tr('common:shared.amount2')} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Input label={tr('finance:PayrollDialogs.advanceDate')} type="date" value={date} max={businessDate()} onChange={(e) => setDate(e.target.value)} required />
                    <SelectField label={tr('finance:PayrollDialogs.paymentMethod')} value={mode} onChange={setMode} options={PAYMENT_MODES.map((m) => ({ value: m, label: m }))} />
                </div>
                <Input label={tr('common:shared.reference')} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} />
                <Input label={tr('common:shared.notes')} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
                <FormError message={a.error} />
            </div>
        </Dialog>
    );
};

export const LineDialog = ({ line, balance, onClose, onDone }) => {
    useLanguage();
    const [ded, setDed] = useState(String(line.manual_deduction || ''));
    const [reason, setReason] = useState(line.deduction_reason ?? '');
    const [rec, setRec] = useState(String(line.advance_recovery || ''));
    const a = useAction(onDone);
    const n = (t) => (t === '' ? 0 : Number(t));
    const net = line.base_salary - n(ded) - n(rec);
    const save = () => {
        if ((ded && !isAmount(ded)) || (rec && !isAmount(rec))) return a.setError(tr('finance:PayrollDialogs.enterValidAmounts'));
        if (n(ded) > 0 && !reason.trim()) return a.setError(tr('finance:PayrollDialogs.giveAReasonForThe'));
        if (net < 0) return a.setError(tr('finance:PayrollDialogs.deductionsCannotBeMoreThan'));
        return a.run(() => companyFinanceApi.updateLine(line.id, { manual_deduction: n(ded), deduction_reason: reason, advance_recovery: n(rec) }));
    };
    return (
        <Dialog id="line-title" title={tr('finance:PayrollDialogs.adjustSalary', { name: line.name })} onClose={a.busy ? () => {} : onClose} footer={<Footer onClose={onClose} busy={a.busy} label={tr('finance:PayrollDialogs.saveAdjustment')} onSave={save} />}>
            <p className="text-xs text-(--cms-muted)">{tr('finance:PayrollDialogs.nothingIsDeductedAutomaticallyStaff')}</p>
            <div className="flex flex-col gap-3">
                <Input label={tr('finance:PayrollDialogs.baseSalary')} value={String(line.base_salary)} readOnly disabled />
                <Input label={tr('finance:PayrollDialogs.deduction')} inputMode="decimal" value={ded} onChange={(e) => setDed(e.target.value)} />
                <Input label={tr('finance:PayrollDialogs.reasonForDeduction')} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
                <Input label={tr('finance:PayrollDialogs.advanceRecovery')} inputMode="decimal" value={rec} onChange={(e) => setRec(e.target.value)} helperText={tr('common:more.tcc8a8080', { value: formatINR(balance) })} />
                <p className="text-[13px] font-semibold text-(--cms-ink)">{tr('finance:PayrollDialogs.netSalary', { net: formatINR(net) })}</p>
                <FormError message={a.error} />
            </div>
        </Dialog>
    );
};

export const PayDialog = ({ line, onClose, onDone, notify }) => {
    useLanguage();
    const [amount, setAmount] = useState(String(line.outstanding));
    const [date, setDate] = useState(businessDate());
    const [mode, setMode] = useState('Bank Transfer');
    const [reference, setReference] = useState('');
    const key = useRef(newRequestKey());
    const a = useAction(onDone);
    const save = () => {
        if (!isAmount(amount) || Number(amount) <= 0) return a.setError(tr('finance:PayrollDialogs.enterAnAmountGreaterThan'));
        if (Number(amount) > line.outstanding) return a.setError(tr('finance:PayrollDialogs.atMostIsUnpaid', { outstanding: formatINR(line.outstanding) }));
        return a.run(async () => {
            await companyFinanceApi.payLine(line.id, { amount: Number(amount), paid_on: date, payment_mode: mode, reference: reference || undefined }, key.current);
            key.current = newRequestKey();
            notify(tr('finance:PayrollDialogs.salaryPaymentRecorded'));
        });
    };
    return (
        <Dialog id="pay-title" title={tr('finance:PayrollDialogs.paySalary', { name: line.name })} onClose={a.busy ? () => {} : onClose} footer={<Footer onClose={onClose} busy={a.busy} label={tr('common:shared.recordPayment')} onSave={save} variant="danger" />}>
            <p className="text-xs text-(--cms-muted)">{tr('finance:PayrollDialogs.netPaidUnpaidEachPayment', { net_salary: formatINR(line.net_salary), paid_amount: formatINR(line.paid_amount), outstanding: formatINR(line.outstanding) })}</p>
            <div className="flex flex-col gap-3">
                <Input label={tr('common:shared.amount2')} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Input label={tr('common:shared.paymentDate')} type="date" value={date} max={businessDate()} onChange={(e) => setDate(e.target.value)} required />
                    <SelectField label={tr('finance:PayrollDialogs.paymentMethod')} value={mode} onChange={setMode} options={PAYMENT_MODES.map((m) => ({ value: m, label: m }))} />
                </div>
                <Input label={tr('common:shared.reference')} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} />
                <FormError message={a.error} />
            </div>
        </Dialog>
    );
};
