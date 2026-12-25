import { useState } from 'react';
import Button from '../../Button';
import Input from '../../Input';
import { newRequestKey } from '../../leads/leadHooks';
import { businessDate } from '../../leads/leadFormat';
import { PAYMENT_MODES } from '../projectConstants';
import { formatINR } from '../projectFormat';
import { projectApi } from '../projectApi';
import { useSubmit } from '../projectHooks';
import { Dialog, FormError, SelectField } from '../projectUi';
import { tr, useLanguage } from '../../../../i18n';

const isAmount = (text) => String(text).trim() !== '' && Number.isFinite(Number(text)) && Math.round(Number(text) * 100) / 100 === Number(text);

export const CategoryDialog = ({ onClose, onCreated }) => {
    useLanguage();
    const [name, setName] = useState('');
    const [fieldError, setFieldError] = useState('');
    const { busy, error, run } = useSubmit(() => {});
    const submit = (event) => {
        event?.preventDefault();
        if (!name.trim()) { setFieldError(tr('projects:LabourDialogs.enterACategoryName')); return; }
        setFieldError('');
        run(async () => { const { category } = await projectApi.createLabourCategory({ name }); onCreated(category); });
    };
    return (
        <Dialog id="labour-cat-title" title={tr('projects:LabourDialogs.addLabourCategory')} onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? tr('common:shared.saving') : tr('projects:LabourDialogs.saveCategory')} variant="primary" onClick={submit} disabled={busy} />
            </>
        )}>
            <form onSubmit={submit} noValidate className="flex flex-col gap-3">
                <Input label={tr('common:shared.categoryName')} required value={name} onChange={(e) => setName(e.target.value)} maxLength={80} error={fieldError} />
                <p className="text-xs text-(--cms-muted)">{tr('projects:LabourDialogs.categoriesAreSharedByAll')}</p>
                <FormError message={error} />
            </form>
        </Dialog>
    );
};

/** Add (editing === null) or edit a labour record. Wage changes are effective-dated; they never rewrite past attendance. */
export const LabourFormDialog = ({ projectId, editing, categories, onCategoryAdded, onClose, onSaved, notify }) => {
    useLanguage();
    const [v, setV] = useState(() => ({
        name: editing?.name ?? '', phone: editing?.phone ?? '', category_id: editing?.category_id ? String(editing.category_id) : '',
        joining_date: editing?.joining_date ?? businessDate(), daily_wage: editing?.daily_wage != null ? String(editing.daily_wage) : '',
        wage_effective_from: businessDate(), worker_status: editing?.worker_status ?? 'active',
    }));
    const [errors, setErrors] = useState({});
    const [addingCategory, setAddingCategory] = useState(false);
    const [key] = useState(() => newRequestKey());
    const { busy, error, run } = useSubmit(onClose);
    const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
    const wageChanged = editing && editing.daily_wage != null && Number(v.daily_wage) !== Number(editing.daily_wage);
    const submit = (event) => {
        event?.preventDefault();
        const next = {};
        if (!v.name.trim()) next.name = tr('projects:LabourDialogs.enterTheFullName');
        if (v.phone && !/^\+?[\d\s\-()]{7,20}$/.test(v.phone.trim())) next.phone = tr('projects:LabourDialogs.enterAValidPhoneNumber');
        if (!v.category_id) next.category_id = tr('projects:LabourDialogs.chooseACategory');
        if (!editing || editing.daily_wage != null) {
            if (!isAmount(v.daily_wage) || Number(v.daily_wage) <= 0) next.daily_wage = tr('projects:LabourDialogs.enterADailyWageGreater');
        }
        if (!editing && !v.joining_date) next.joining_date = tr('projects:LabourDialogs.chooseTheJoiningDate');
        setErrors(next);
        if (Object.keys(next).length) return;
        run(async () => {
            if (editing) {
                const body = { name: v.name, phone: v.phone, category_id: Number(v.category_id), worker_status: v.worker_status, version: editing.version };
                if (wageChanged) { body.daily_wage = v.daily_wage; body.wage_effective_from = v.wage_effective_from; }
                await projectApi.updateLabour(projectId, editing.id, body);
                notify(tr('projects:LabourDialogs.labourUpdated'));
            } else {
                await projectApi.createLabour(projectId, { name: v.name, phone: v.phone, category_id: Number(v.category_id), joining_date: v.joining_date, daily_wage: v.daily_wage, wage_type: 'daily' }, key);
                notify(tr('projects:LabourDialogs.labourAdded'));
            }
            onSaved();
        });
    };
    return (
        <>
            <Dialog id="labour-form-title" title={editing ? tr('projects:LabourDialogs.editLabour') : tr('common:shared.addLabour')} onClose={busy ? () => {} : onClose} footer={(
                <>
                    <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} />
                    <Button text={busy ? tr('common:shared.saving') : editing ? tr('common:shared.saveChanges') : tr('common:shared.addLabour')} variant="primary" onClick={submit} disabled={busy} />
                </>
            )}>
                <form onSubmit={submit} noValidate className="flex flex-col gap-3">
                    <Input label={tr('common:shared.fullName')} required value={v.name} onChange={(e) => set({ name: e.target.value })} maxLength={150} error={errors.name} />
                    <Input label={tr('common:shared.phoneNumber')} type="tel" value={v.phone} onChange={(e) => set({ phone: e.target.value })} maxLength={30} error={errors.phone} />
                    <div className="flex items-end gap-2">
                        <SelectField className="min-w-0 flex-1" label={tr('common:shared.category')} required value={v.category_id} onChange={(category_id) => set({ category_id })} placeholder={tr('projects:LabourDialogs.selectCategory')} options={categories.map((c) => ({ value: String(c.id), label: c.name }))} error={errors.category_id} />
                        <Button text={tr('common:shared.addCategory')} variant="secondary" onClick={() => setAddingCategory(true)} />
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Input label={tr('common:shared.joiningDate')} required type="date" value={v.joining_date} onChange={(e) => set({ joining_date: e.target.value })} disabled={Boolean(editing)} error={errors.joining_date} />
                        {(!editing || editing.daily_wage != null) && <Input label={tr('projects:LabourDialogs.dailyWage')} required type="number" step="0.01" min="0" value={v.daily_wage} onChange={(e) => set({ daily_wage: e.target.value })} error={errors.daily_wage} />}
                    </div>
                    {wageChanged && (
                        <div className="flex flex-col gap-1">
                            <Input label={tr('projects:LabourDialogs.newWageAppliesFrom')} type="date" max={businessDate()} min={editing.joining_date} value={v.wage_effective_from} onChange={(e) => set({ wage_effective_from: e.target.value })} />
                            <p className="text-xs text-(--cms-muted)">{tr('projects:LabourDialogs.attendanceAlreadyRecordedKeepsThe')}</p>
                        </div>
                    )}
                    {editing && <SelectField label={tr('projects:LabourDialogs.workerStatus')} value={v.worker_status} onChange={(worker_status) => set({ worker_status })} options={[{ value: 'active', label: tr('common:shared.active') }, { value: 'inactive', label: tr('common:shared.inactive') }]} />}
                    <FormError message={error} />
                </form>
            </Dialog>
            {addingCategory && <CategoryDialog onClose={() => setAddingCategory(false)} onCreated={(category) => { onCategoryAdded(category); set({ category_id: String(category.id) }); setAddingCategory(false); }} />}
        </>
    );
};

const TYPE_LABEL = { get advance() { return tr('common:shared.advance'); }, get partial() { return tr('projects:LabourDialogs.partialPayment'); }, get full() { return tr('projects:LabourDialogs.fullPayment'); } };

/** Pay one worker. Types offered depend on the current balance; the server re-validates under a row lock. */
export const PayDialog = ({ projectId, worker, onClose, onSaved, notify }) => {
    useLanguage();
    const due = worker.due;
    const types = due > 0 ? ['partial', 'full'] : ['advance'];
    const [v, setV] = useState({ type: due > 0 ? 'full' : 'advance', amount: '', paid_on: businessDate(), mode: 'Cash', reference: '', notes: '' });
    const [errors, setErrors] = useState({});
    const [key] = useState(() => newRequestKey());
    const { busy, error, run } = useSubmit(onClose);
    const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
    const submit = (event) => {
        event?.preventDefault();
        const next = {};
        if (v.type !== 'full') {
            if (!isAmount(v.amount) || Number(v.amount) <= 0) next.amount = tr('projects:LabourDialogs.enterAnAmountGreaterThan');
            else if (v.type === 'partial' && Number(v.amount) > due) next.amount = tr('projects:LabourDialogs.atMostIsDue', { due: formatINR(due) });
        }
        if (!v.paid_on) next.paid_on = tr('common:shared.chooseThePaymentDate');
        else if (v.paid_on > businessDate()) next.paid_on = tr('projects:LabourDialogs.theDateCannotBeIn');
        setErrors(next);
        if (Object.keys(next).length) return;
        run(async () => {
            await projectApi.payLabour(projectId, worker.id, { payment_type: v.type, amount: v.type === 'full' ? undefined : v.amount, paid_on: v.paid_on, payment_mode: v.mode, reference: v.reference, notes: v.notes }, key);
            notify(tr('common:shared.paymentRecorded'));
            onSaved();
        });
    };
    return (
        <Dialog id="labour-pay-title" title={tr('projects:LabourDialogs.payLabour', { name: worker.name })} onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? tr('common:shared.recording') : tr('common:shared.recordPayment')} variant="primary" onClick={submit} disabled={busy} />
            </>
        )}>
            <form onSubmit={submit} noValidate className="flex flex-col gap-3">
                <dl className="grid grid-cols-3 gap-2 rounded-lg border border-(--cms-line) bg-(--cms-subtle) p-3 text-[12px]">
                    <div><dt className="text-(--cms-muted)">{tr('common:shared.earned')}</dt><dd className="font-semibold tabular-nums text-(--cms-ink)">{formatINR(worker.earned_total)}</dd></div>
                    <div><dt className="text-(--cms-muted)">{tr('common:shared.paid')}</dt><dd className="font-semibold tabular-nums text-(--cms-ink)">{formatINR(worker.paid_total)}</dd></div>
                    <div><dt className="text-(--cms-muted)">{due > 0 ? tr('common:shared.due') : tr('common:shared.advance')}</dt><dd className="font-semibold tabular-nums text-(--cms-ink)">{formatINR(due > 0 ? due : worker.advance)}</dd></div>
                </dl>
                <fieldset className="flex flex-wrap gap-4" aria-label={tr('common:shared.paymentType')}>
                    {types.map((t) => (
                        <label key={t} className="flex items-center gap-2 text-[13px] font-medium text-(--cms-ink-2)">
                            <input type="radio" name="labour-pay-type" checked={v.type === t} onChange={() => set({ type: t, amount: '' })} /> {TYPE_LABEL[t]}
                        </label>
                    ))}
                </fieldset>
                {due <= 0 && <p className="text-xs text-(--cms-muted)">{tr('projects:LabourDialogs.nothingIsDueAPayment')}</p>}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {v.type === 'full'
                        ? <Input label={tr('common:shared.amount2')} value={String(due)} readOnly disabled />
                        : <Input label={tr('common:shared.amount2')} required type="number" step="0.01" min="0" value={v.amount} onChange={(e) => set({ amount: e.target.value })} error={errors.amount} />}
                    <Input label={tr('common:shared.paymentDate')} required type="date" max={businessDate()} value={v.paid_on} onChange={(e) => set({ paid_on: e.target.value })} error={errors.paid_on} />
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <SelectField label={tr('common:shared.paymentMode')} value={v.mode} onChange={(mode) => set({ mode })} options={PAYMENT_MODES.map((m) => ({ value: m, label: m }))} />
                    <Input label={tr('common:shared.referenceNo')} value={v.reference} onChange={(e) => set({ reference: e.target.value })} maxLength={100} />
                </div>
                <FormError message={error} />
            </form>
        </Dialog>
    );
};

export const BulkPayDialog = ({ projectId, workers, onClose, onSaved, notify }) => {
    useLanguage();
    const owing = workers.filter((w) => w.due > 0);
    const [picked, setPicked] = useState(() => new Set(owing.map((w) => w.id)));
    const [v, setV] = useState({ paid_on: businessDate(), mode: 'Cash' });
    const [key] = useState(() => newRequestKey());
    const { busy, error, run } = useSubmit(onClose);
    const total = owing.filter((w) => picked.has(w.id)).reduce((t, w) => t + Math.round(w.due * 100), 0) / 100;
    const toggle = (id) => setPicked((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
    const submit = (event) => {
        event?.preventDefault();
        if (!picked.size) return;
        run(async () => { const res = await projectApi.bulkPayLabour(projectId, { assignment_ids: [...picked], paid_on: v.paid_on, payment_mode: v.mode }, key); notify(`${res.paid.length} payment${res.paid.length === 1 ? '' : 's'} recorded`); onSaved(); });
    };
    return (
        <Dialog id="labour-bulk-title" title={tr('projects:LabourDialogs.settleDues')} onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? tr('common:shared.recording') : tr('projects:LabourDialogs.pay', { total: formatINR(total) })} variant="primary" onClick={submit} disabled={busy || !picked.size} />
            </>
        )}>
            <form onSubmit={submit} className="flex flex-col gap-3">
                <ul className="flex flex-col gap-1.5">
                    {owing.map((w) => (
                        <li key={w.id}>
                            <label className="flex items-center justify-between gap-3 rounded-lg border border-(--cms-line) px-3 py-2 text-[13px]">
                                <span className="flex min-w-0 items-center gap-2"><input type="checkbox" checked={picked.has(w.id)} onChange={() => toggle(w.id)} /><span className="truncate font-medium text-(--cms-ink)">{w.name}</span></span>
                                <span className="tabular-nums font-semibold">{formatINR(w.due)}</span>
                            </label>
                        </li>
                    ))}
                </ul>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Input label={tr('common:shared.paymentDate')} type="date" max={businessDate()} value={v.paid_on} onChange={(e) => setV((c) => ({ ...c, paid_on: e.target.value }))} />
                    <SelectField label={tr('common:shared.paymentMode')} value={v.mode} onChange={(mode) => setV((c) => ({ ...c, mode }))} options={PAYMENT_MODES.map((m) => ({ value: m, label: m }))} />
                </div>
                <FormError message={error} />
            </form>
        </Dialog>
    );
};
