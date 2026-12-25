import { useState } from 'react';
import Button from '../../Button';
import Input from '../../Input';
import { newRequestKey } from '../../leads/leadHooks';
import { businessDate } from '../../leads/leadFormat';
import { DOCUMENT_ACCEPT, INSURANCE_STATUS, MAX_DOCUMENT_BYTES, PAYMENT_MODES } from '../projectConstants';
import { formatBytes, formatINR } from '../projectFormat';
import { projectApi } from '../projectApi';
import { useResource, useSubmit } from '../projectHooks';
import { textareaClasses } from '../projectStyles';
import { Badge, Dialog, FormError, SelectField } from '../projectUi';
import { tr, useLanguage } from '../../../../i18n';
import { tv } from '../../../../i18n/values';

const isAmount = (text) => String(text).trim() !== '' && Number.isFinite(Number(text)) && Math.round(Number(text) * 100) / 100 === Number(text);

export const VendorDialog = ({ onClose, onCreated }) => {
    useLanguage();
    const [v, setV] = useState({ name: '', trade: '', contact_person: '', phone: '', email: '', insurance_provider: '', insurance_policy_no: '', insurance_expiry: '' });
    const [errors, setErrors] = useState({});
    const { busy, error, run } = useSubmit(() => {});
    const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
    const submit = (event) => {
        event?.preventDefault();
        const next = {};
        if (!v.name.trim()) next.name = tr('projects:SubcontractDialogs.enterTheVendorName');
        if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) next.email = tr('common:shared.enterAValidEmailAddress');
        setErrors(next);
        if (Object.keys(next).length) return;
        run(async () => { const { vendor } = await projectApi.createVendor(v); onCreated(vendor); });
    };
    return (
        <Dialog id="vendor-title" title={tr('common:shared.addVendor')} onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? tr('common:shared.saving') : tr('projects:SubcontractDialogs.saveVendor')} variant="primary" onClick={submit} disabled={busy} />
            </>
        )}>
            <form onSubmit={submit} noValidate className="flex flex-col gap-3">
                <Input label={tr('projects:SubcontractDialogs.vendorName')} required value={v.name} onChange={(e) => set({ name: e.target.value })} maxLength={200} error={errors.name} />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Input label={tr('projects:SubcontractDialogs.trade')} value={v.trade} onChange={(e) => set({ trade: e.target.value })} maxLength={100} />
                    <Input label={tr('projects:SubcontractDialogs.contactPerson')} value={v.contact_person} onChange={(e) => set({ contact_person: e.target.value })} maxLength={150} />
                    <Input label={tr('common:shared.phone')} type="tel" value={v.phone} onChange={(e) => set({ phone: e.target.value })} maxLength={30} />
                    <Input label={tr('common:shared.email')} type="email" value={v.email} onChange={(e) => set({ email: e.target.value })} maxLength={150} error={errors.email} />
                </div>
                <fieldset className="flex flex-col gap-3 rounded-lg border border-(--cms-line) p-3">
                    <legend className="px-1 text-xs font-semibold text-(--cms-muted)">{tr('projects:SubcontractDialogs.insurance')}</legend>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Input label={tr('projects:SubcontractDialogs.provider')} value={v.insurance_provider} onChange={(e) => set({ insurance_provider: e.target.value })} maxLength={150} />
                        <Input label={tr('projects:SubcontractDialogs.policyNumber')} value={v.insurance_policy_no} onChange={(e) => set({ insurance_policy_no: e.target.value })} maxLength={100} />
                    </div>
                    <Input label={tr('projects:SubcontractDialogs.insuranceExpiry')} type="date" value={v.insurance_expiry} onChange={(e) => set({ insurance_expiry: e.target.value })} />
                    <p className="text-xs text-(--cms-muted)">{tr('projects:SubcontractDialogs.aContractCannotBeExecuted')}</p>
                </fieldset>
                <FormError message={error} />
            </form>
        </Dialog>
    );
};

export const SubcontractFormDialog = ({ projectId, phases, editing, onClose, onSaved, notify }) => {
    useLanguage();
    const { data: vendorData, error: vendorError } = useResource((signal) => projectApi.vendors({}, signal), []);
    const [addedVendors, setAddedVendors] = useState([]);
    const vendors = vendorData ? [...vendorData.vendors, ...addedVendors.filter((a) => !vendorData.vendors.some((x) => x.id === a.id))].sort((a, b) => a.name.localeCompare(b.name)) : null;
    const [v, setV] = useState(() => ({
        vendor_id: editing ? String(editing.vendor_id) : '', scope: editing?.scope ?? '', phase_id: editing?.phase_id ? String(editing.phase_id) : '',
        contract_value: editing ? String(editing.contract_value) : '', planned_start: editing?.planned_start ?? '', planned_end: editing?.planned_end ?? '', execute_now: false,
    }));
    const [file, setFile] = useState(null);
    const [errors, setErrors] = useState({});
    const [addingVendor, setAddingVendor] = useState(false);
    const [key] = useState(() => newRequestKey());
    const { busy, error, run } = useSubmit(onClose);
    const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
    const locked = editing && editing.status !== 'draft';
    const vendor = (vendors ?? []).find((x) => String(x.id) === v.vendor_id);
    const submit = (event) => {
        event?.preventDefault();
        const next = {};
        if (!v.vendor_id) next.vendor_id = tr('projects:SubcontractDialogs.chooseAVendor');
        if (!locked && (!isAmount(v.contract_value) || Number(v.contract_value) <= 0)) next.contract_value = tr('projects:SubcontractDialogs.enterAContractValueGreater');
        if (v.planned_start && v.planned_end && v.planned_end < v.planned_start) next.planned_end = tr('projects:SubcontractDialogs.theEndDateCannotBe');
        if ((v.execute_now) && !v.scope.trim()) next.scope = tr('projects:SubcontractDialogs.describeTheScopeOfWork');
        if (file && file.size > MAX_DOCUMENT_BYTES) next.file = tr('projects:SubcontractDialogs.theDocumentMustBeUnder', { MAX_DOCUMENT_BYTES: formatBytes(MAX_DOCUMENT_BYTES) });
        setErrors(next);
        if (Object.keys(next).length) return;
        run(async () => {
            if (editing) {
                await projectApi.updateSubcontract(projectId, editing.id, { scope: v.scope, phase_id: v.phase_id || null, planned_start: v.planned_start || null, planned_end: v.planned_end || null, ...(locked ? {} : { vendor_id: Number(v.vendor_id), contract_value: v.contract_value }), version: editing.version });
                notify(tr('projects:SubcontractDialogs.contractUpdated'));
            } else {
                const form = new FormData();
                Object.entries({ vendor_id: v.vendor_id, scope: v.scope, phase_id: v.phase_id, contract_value: v.contract_value, planned_start: v.planned_start, planned_end: v.planned_end, execute_now: v.execute_now ? 'true' : 'false' }).forEach(([k, val]) => form.append(k, val));
                if (file) form.append('files', file);
                await projectApi.createSubcontract(projectId, form, key);
                notify(v.execute_now ? tr('projects:SubcontractDialogs.contractExecuted') : tr('projects:SubcontractDialogs.contractSavedAsDraft'));
            }
            onSaved();
        });
    };
    return (
        <>
            <Dialog id="sub-form-title" title={editing ? tr('projects:SubcontractDialogs.edit', { ref: editing.ref }) : tr('projects:SubcontractDialogs.addSubcontractor')} wide onClose={busy ? () => {} : onClose} footer={(
                <>
                    <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} />
                    <Button text={busy ? tr('common:shared.saving') : editing ? tr('common:shared.saveChanges') : v.execute_now ? tr('projects:SubcontractDialogs.createExecute') : tr('common:shared.saveDraft')} variant="primary" onClick={submit} disabled={busy} />
                </>
            )}>
                <form onSubmit={submit} noValidate className="flex flex-col gap-3">
                    <div className="flex items-end gap-2">
                        <SelectField className="min-w-0 flex-1" label={tr('common:shared.vendor')} required value={v.vendor_id} onChange={(vendor_id) => set({ vendor_id })} disabled={locked || vendors === null} placeholder={vendors === null ? tr('projects:SubcontractDialogs.loadingVendors') : tr('projects:SubcontractDialogs.selectVendor')} options={(vendors ?? []).map((x) => ({ value: String(x.id), label: x.trade ? `${x.name} · ${x.trade}` : x.name }))} error={errors.vendor_id ?? vendorError ?? undefined} />
                        {!locked && <Button text={tr('common:shared.addVendor')} variant="secondary" onClick={() => setAddingVendor(true)} />}
                    </div>
                    {vendor && <p className="flex flex-wrap items-center gap-2 text-xs text-(--cms-muted)"><Badge tone={INSURANCE_STATUS[vendor.insurance_status].tone}>{tv(INSURANCE_STATUS[vendor.insurance_status].label)}</Badge>{vendor.insurance_expiry && tr('projects:SubcontractDialogs.expires', { insurance_expiry: vendor.insurance_expiry })}</p>}
                    <label className="flex flex-col gap-1.5 text-xs font-semibold text-(--cms-ink-2)">
                        <span>{tr('projects:SubcontractDialogs.scopeOfWork')}{v.execute_now && <span className="cms-required ms-0.5" aria-hidden="true">*</span>}</span>
                        <textarea rows={3} className={textareaClasses} value={v.scope} onChange={(e) => set({ scope: e.target.value })} maxLength={5000} aria-invalid={errors.scope ? true : undefined} />
                        {errors.scope && <span className="text-[12.5px] font-normal text-(--cms-danger)">{errors.scope}</span>}
                    </label>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <SelectField label={tr('projects:SubcontractDialogs.linkedPhase')} value={v.phase_id} onChange={(phase_id) => set({ phase_id })} placeholder={tr('projects:SubcontractDialogs.noLinkedPhase')} options={phases.map((p) => ({ value: String(p.id), label: p.name }))} />
                        <Input label={tr('projects:SubcontractDialogs.contractValue')} required type="number" step="0.01" min="0" value={v.contract_value} onChange={(e) => set({ contract_value: e.target.value })} disabled={locked} error={errors.contract_value} />
                        <Input label={tr('common:shared.plannedStart')} type="date" value={v.planned_start} onChange={(e) => set({ planned_start: e.target.value })} />
                        <Input label={tr('common:shared.plannedEnd')} type="date" min={v.planned_start || undefined} value={v.planned_end} onChange={(e) => set({ planned_end: e.target.value })} error={errors.planned_end} />
                    </div>
                    {!editing && (
                        <>
                            <label className="flex flex-col gap-1.5 text-xs font-semibold text-(--cms-ink-2)">
                                {tr('projects:SubcontractDialogs.contractDocumentOptional')}
                                <input type="file" accept={DOCUMENT_ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-[13px] font-normal" />
                                {errors.file && <span className="text-[12.5px] font-normal text-(--cms-danger)">{errors.file}</span>}
                            </label>
                            <label className="flex items-center gap-2 text-[13px] font-medium text-(--cms-ink-2)"><input type="checkbox" checked={v.execute_now} onChange={(e) => set({ execute_now: e.target.checked })} /> {tr('projects:SubcontractDialogs.executeNow')} <span className="text-xs font-normal text-(--cms-muted)">{tr('projects:SubcontractDialogs.requiresCurrentVendorInsuranceOtherwise')}</span></label>
                        </>
                    )}
                    {locked && <p className="text-xs text-(--cms-muted)">{tr('projects:SubcontractDialogs.theContractValueAndVendor')}</p>}
                    <FormError message={error} />
                </form>
            </Dialog>
            {addingVendor && <VendorDialog onClose={() => setAddingVendor(false)} onCreated={(created) => { setAddedVendors((cur) => [...cur, created]); set({ vendor_id: String(created.id) }); setAddingVendor(false); }} />}
        </>
    );
};

const TYPES = { advance: 'Advance Payment', partial: 'Partial Payment', final: 'Final Payment' };

export const SubPayDialog = ({ projectId, sub, onClose, onSaved, notify }) => {
    useLanguage();
    const [v, setV] = useState({ type: 'partial', amount: '', paid_on: businessDate(), mode: 'Bank Transfer', reference: '', notes: '' });
    const [errors, setErrors] = useState({});
    const [key] = useState(() => newRequestKey());
    const { busy, error, run } = useSubmit(onClose);
    const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
    const submit = (event) => {
        event?.preventDefault();
        const next = {};
        if (v.type !== 'final') {
            if (!isAmount(v.amount) || Number(v.amount) <= 0) next.amount = tr('projects:SubcontractDialogs.enterAnAmountGreaterThan');
            else if (Number(v.amount) > sub.due) next.amount = tr('projects:SubcontractDialogs.atMostIsRemaining', { due: formatINR(sub.due) });
        }
        if (!v.paid_on) next.paid_on = tr('common:shared.chooseThePaymentDate');
        else if (v.paid_on > businessDate()) next.paid_on = tr('projects:SubcontractDialogs.theDateCannotBeIn');
        setErrors(next);
        if (Object.keys(next).length) return;
        run(async () => { await projectApi.paySubcontract(projectId, sub.id, { payment_type: v.type, amount: v.type === 'final' ? undefined : v.amount, paid_on: v.paid_on, payment_mode: v.mode, reference: v.reference, notes: v.notes }, key); notify(tr('common:shared.paymentRecorded')); onSaved(); });
    };
    return (
        <Dialog id="sub-pay-title" title={tr('projects:SubcontractDialogs.recordPayment', { ref: sub.ref })} onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? tr('common:shared.recording') : tr('common:shared.recordPayment')} variant="primary" onClick={submit} disabled={busy} />
            </>
        )}>
            <form onSubmit={submit} noValidate className="flex flex-col gap-3">
                <dl className="grid grid-cols-3 gap-2 rounded-lg border border-(--cms-line) bg-(--cms-subtle) p-3 text-[12px]">
                    <div><dt className="text-(--cms-muted)">{tr('common:shared.contract')}</dt><dd className="font-semibold tabular-nums text-(--cms-ink)">{formatINR(sub.contract_value)}</dd></div>
                    <div><dt className="text-(--cms-muted)">{tr('common:shared.paid')}</dt><dd className="font-semibold tabular-nums text-(--cms-ink)">{formatINR(sub.paid_total)}</dd></div>
                    <div><dt className="text-(--cms-muted)">{tr('common:shared.remaining')}</dt><dd className="font-semibold tabular-nums text-(--cms-ink)">{formatINR(sub.due)}</dd></div>
                </dl>
                <fieldset className="flex flex-wrap gap-4" aria-label={tr('common:shared.paymentType')}>
                    {Object.entries(TYPES).map(([t, label]) => <label key={t} className="flex items-center gap-2 text-[13px] font-medium text-(--cms-ink-2)"><input type="radio" name="sub-pay-type" checked={v.type === t} onChange={() => set({ type: t, amount: '' })} /> {tv(label)}</label>)}
                </fieldset>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {v.type === 'final' ? <Input label={tr('common:shared.amount2')} value={String(sub.due)} readOnly disabled /> : <Input label={tr('common:shared.amount2')} required type="number" step="0.01" min="0" value={v.amount} onChange={(e) => set({ amount: e.target.value })} error={errors.amount} />}
                    <Input label={tr('common:shared.paymentDate')} required type="date" max={businessDate()} value={v.paid_on} onChange={(e) => set({ paid_on: e.target.value })} error={errors.paid_on} />
                    <SelectField label={tr('common:shared.paymentMode')} value={v.mode} onChange={(mode) => set({ mode })} options={PAYMENT_MODES.map((m) => ({ value: m, label: m }))} />
                    <Input label={tr('common:shared.referenceNo')} value={v.reference} onChange={(e) => set({ reference: e.target.value })} maxLength={100} />
                </div>
                <FormError message={error} />
            </form>
        </Dialog>
    );
};
