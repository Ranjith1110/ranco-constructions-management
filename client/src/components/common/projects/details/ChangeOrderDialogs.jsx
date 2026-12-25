import { useRef, useState } from 'react';
import { FiUploadCloud, FiX } from 'react-icons/fi';
import Button from '../../Button';
import Input from '../../Input';
import { newRequestKey } from '../../leads/leadHooks';
import { businessDate } from '../../leads/leadFormat';
import { CO_CATEGORIES, PAYMENT_MODES } from '../projectConstants';
import { formatBytes, formatINR } from '../projectFormat';
import { projectApi } from '../projectApi';
import { useSubmit } from '../projectHooks';
import { textareaClasses } from '../projectStyles';
import { Dialog, FormError, SelectField } from '../projectUi';
import { tr, useLanguage } from '../../../../i18n';
import { tv } from '../../../../i18n/values';

const ATTACH_PATTERN = /\.(jpe?g|png|webp|pdf)$/i;
const MAX_FILES = 6;
const MAX_FILE_BYTES = 20 * 1024 * 1024;

const TextArea = ({ label, value, onChange, error, placeholder, rows = 3, required }) => {
    useLanguage();
    return (
    <label className="flex flex-col gap-1.5 text-xs font-semibold text-(--cms-ink-2)">
        <span>{tv(label)}{required && <span className="cms-required ms-0.5" aria-hidden="true">*</span>}</span>
        <textarea rows={rows} className={textareaClasses} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} maxLength={5000} aria-invalid={error ? true : undefined} />
        {error && <span className="text-[12.5px] font-normal text-(--cms-danger)">{error}</span>}
    </label>
);
};

const isAmount = (text) => text.trim() !== '' && Number.isFinite(Number(text)) && Math.round(Number(text) * 100) / 100 === Number(text);

/** New change order (editing === null) or edit of a draft. */
export const ChangeOrderFormDialog = ({ projectId, phases, editing, onClose, onSaved, notify }) => {
    useLanguage();
    const [v, setV] = useState(() => (editing ? {
        title: editing.title, category: editing.category, phase_id: editing.phase_id ? String(editing.phase_id) : '', scope: editing.scope_description ?? '',
        cost: String(editing.current_amount), days: String(editing.current_time_impact),
    } : { title: '', category: 'Client Modification', phase_id: '', scope: '', cost: '', days: '0' }));
    const [files, setFiles] = useState([]);
    const [send, setSend] = useState(true);
    const [errors, setErrors] = useState({});
    const [key] = useState(() => newRequestKey());
    const picker = useRef(null);
    const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
    const { busy, error, run, setError } = useSubmit(onClose);

    const addFiles = (list) => {
        const incoming = [...list];
        const problem = incoming.map((f) => (!ATTACH_PATTERN.test(f.name) ? tr('common:more.tebd480d7', { name: f.name }) : f.size === 0 ? tr('common:more.t3ffbf2f7', { name: f.name }) : f.size > MAX_FILE_BYTES ? `${f.name}: larger than ${formatBytes(MAX_FILE_BYTES)}` : '')).find(Boolean);
        if (problem) return setErrors((e) => ({ ...e, files: problem }));
        if (files.length + incoming.length > MAX_FILES) return setErrors((e) => ({ ...e, files: tr('common:more.t16c33729', { MAX_FILES }) }));
        setErrors((e) => ({ ...e, files: undefined }));
        setFiles((cur) => [...cur, ...incoming]);
    };

    const validate = () => {
        const next = {};
        if (!v.title.trim()) next.title = tr('projects:ChangeOrderDialogs.titleIsRequired');
        if (!isAmount(v.cost)) next.cost = tr('projects:ChangeOrderDialogs.enterTheEstimatedCostUp');
        else if (v.category === 'Scope Reduction' && Number(v.cost) >= 0) next.cost = tr('projects:ChangeOrderDialogs.aScopeReductionMustBe');
        else if (v.category !== 'Scope Reduction' && Number(v.cost) < 0) next.cost = tr('projects:ChangeOrderDialogs.onlyAScopeReductionCan');
        if (!/^-?\d+$/.test(v.days.trim() || '0')) next.days = tr('projects:ChangeOrderDialogs.enterWholeDays');
        setErrors(next);
        return Object.keys(next).length === 0;
    };

    const submit = (event) => {
        event?.preventDefault();
        if (!validate()) return;
        run(async () => {
            if (editing) {
                await projectApi.updateChangeOrder(projectId, editing.id, { title: v.title, category: v.category, phase_id: v.phase_id || null, scope_description: v.scope, estimated_cost: v.cost, time_impact_days: v.days || '0', version: editing.version });
                notify(tr('projects:ChangeOrderDialogs.draftSaved'));
            } else {
                const form = new FormData();
                form.append('title', v.title);
                form.append('category', v.category);
                if (v.phase_id) form.append('phase_id', v.phase_id);
                form.append('scope_description', v.scope);
                form.append('estimated_cost', v.cost);
                form.append('time_impact_days', v.days || '0');
                form.append('send_for_review', send ? 'true' : 'false');
                files.forEach((f) => form.append('files', f));
                await projectApi.createChangeOrder(projectId, form, key);
                notify(send ? tr('projects:ChangeOrderDialogs.changeOrderCreatedAndSubmitted') : tr('projects:ChangeOrderDialogs.changeOrderSavedAsDraft'));
            }
            onSaved();
        });
    };

    return (
        <Dialog id="co-form-title" title={editing ? tr('projects:ChangeOrderDialogs.edit', { ref: editing.ref }) : tr('projects:ChangeOrderDialogs.newChangeOrder')} wide onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? tr('common:shared.saving') : editing ? tr('common:shared.saveDraft') : send ? tr('projects:ChangeOrderDialogs.createSend') : tr('common:shared.saveDraft')} variant="primary" onClick={submit} disabled={busy} />
            </>
        )}>
            <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
                <p className="text-xs text-(--cms-muted)">{tr('projects:ChangeOrderDialogs.proposeExtraOrModifiedWork')}</p>
                <Input label={tr('common:shared.title')} required value={v.title} onChange={(e) => set({ title: e.target.value })} error={errors.title} placeholder={tr('projects:ChangeOrderDialogs.eGClientRequestedMarble')} maxLength={200} />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <SelectField label={tr('common:shared.category')} value={v.category} onChange={(category) => set({ category })} options={CO_CATEGORIES.map((c) => ({ value: c, label: c }))} />
                    <SelectField label={tr('projects:ChangeOrderDialogs.linkedPhase')} value={v.phase_id} onChange={(phase_id) => set({ phase_id })} placeholder={tr('projects:ChangeOrderDialogs.none')} options={phases.map((p) => ({ value: String(p.id), label: p.name }))} />
                </div>
                <TextArea label={tr('projects:ChangeOrderDialogs.scopeDescription')} value={v.scope} onChange={(scope) => set({ scope })} placeholder={tr('projects:ChangeOrderDialogs.describeTheExtraOrModified')} />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Input label={tr('projects:ChangeOrderDialogs.estimatedCost')} required type="number" step="0.01" inputMode="decimal" value={v.cost} onChange={(e) => set({ cost: e.target.value })} error={errors.cost} helperText={v.category === 'Scope Reduction' ? tr('common:more.t9175936a') : undefined} />
                    <Input label={tr('projects:ChangeOrderDialogs.timeImpactDays')} type="number" step="1" value={v.days} onChange={(e) => set({ days: e.target.value })} error={errors.days} helperText={tr('common:more.t9df1e072')} />
                </div>
                {!editing && (
                    <div className="flex flex-col gap-2">
                        <p className="text-xs font-semibold text-(--cms-ink-2)">{tr('projects:ChangeOrderDialogs.photosDrawings', { count: files.length, MAX_FILES })}</p>
                        <div className="flex flex-wrap gap-2">
                            {files.map((f, i) => (
                                <span key={`${f.name}-${i}`} className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-(--cms-line) bg-(--cms-subtle) px-2 py-1 text-xs text-(--cms-ink-2)">
                                    <span className="truncate">{f.name}</span>
                                    <button type="button" aria-label={tr('common:shared.remove2', { name: f.name })} onClick={() => setFiles((cur) => cur.filter((x) => x !== f))} className="text-(--cms-muted) hover:text-(--cms-danger)"><FiX size={12} /></button>
                                </span>
                            ))}
                            <button type="button" onClick={() => picker.current?.click()} className="flex h-8 items-center gap-1.5 rounded-md border border-dashed border-(--cms-line-strong) px-3 text-xs font-semibold text-(--cms-muted) hover:text-(--cms-accent-text)"><FiUploadCloud size={14} /> {tr('projects:ChangeOrderDialogs.addFiles')}</button>
                        </div>
                        <input ref={picker} type="file" name="files" multiple accept=".jpg,.jpeg,.png,.webp,.pdf" className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
                        {errors.files && <p role="alert" className="text-[12.5px] text-(--cms-danger)">{errors.files}</p>}
                        <label className="mt-1 flex cursor-pointer items-center gap-2">
                            <input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} className="h-4 w-4" />
                            <span className="text-[13px] font-medium text-(--cms-ink-2)">{tr('projects:ChangeOrderDialogs.sendToClientForReview')}</span>
                        </label>
                    </div>
                )}
                <FormError message={error} />
                <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} onClick={() => setError('')} />
            </form>
        </Dialog>
    );
};

/** Reject / request revision: one required note. */
export const NoteDialog = ({ projectId, co, mode, onClose, onSaved, notify }) => {
    useLanguage();
    const cfg = mode === 'reject'
        ? { title: tr('projects:ChangeOrderDialogs.reject', { ref: co.ref }), label: tr('projects:ChangeOrderDialogs.rejectionReason'), field: 'reason', action: 'reject', confirm: tr('common:more.t110c2840'), done: tr('common:more.t8f0e2d7d'), hint: tr('projects:ChangeOrderDialogs.theRecordAndItsEstimate') }
        : { title: tr('projects:ChangeOrderDialogs.requestRevisionOf', { ref: co.ref }), label: tr('projects:ChangeOrderDialogs.revisionComments'), field: 'comment', action: 'request-revision', confirm: 'Request Revision', done: 'Revision requested', hint: tr('projects:ChangeOrderDialogs.theCurrentEstimateIsPreserved') };
    const [text, setText] = useState('');
    const [err, setErr] = useState('');
    const { busy, error, run } = useSubmit(onClose);
    const submit = (event) => {
        event?.preventDefault();
        if (!text.trim()) return setErr(`${cfg.label} is required`);
        setErr('');
        run(async () => { await projectApi.changeOrderAction(projectId, co.id, cfg.action, { [cfg.field]: text }); notify(cfg.done); onSaved(); });
    };
    return (
        <Dialog id="co-note-title" title={cfg.title} onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? tr('common:shared.saving') : cfg.confirm} variant={mode === 'reject' ? 'danger' : 'primary'} onClick={submit} disabled={busy} />
            </>
        )}>
            <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
                <p className="text-xs text-(--cms-muted)">{cfg.hint}</p>
                <TextArea label={cfg.label} required value={text} onChange={setText} error={err} rows={4} />
                <FormError message={error} />
            </form>
        </Dialog>
    );
};

export const ApproveDialog = ({ projectId, co, summary, onClose, onSaved, notify }) => {
    useLanguage();
    const [note, setNote] = useState('');
    const [ack, setAck] = useState(false);
    const [err, setErr] = useState('');
    const { busy, error, run } = useSubmit(onClose);
    const after = (summary?.revised_contract ?? 0) + co.current_amount;
    const submit = (event) => {
        event?.preventDefault();
        if (!ack) return setErr(tr('common:more.t5ddd2ba1'));
        if (!note.trim()) return setErr(tr('common:more.t252c501f'));
        setErr('');
        run(async () => { await projectApi.changeOrderAction(projectId, co.id, 'approve', { confirm: true, approval_note: note }); notify(tr('projects:ChangeOrderDialogs.changeOrderApproved')); onSaved(); });
    };
    return (
        <Dialog id="co-approve-title" title={tr('projects:ChangeOrderDialogs.approve', { ref: co.ref })} onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? tr('projects:ChangeOrderDialogs.approving') : tr('projects:ChangeOrderDialogs.approveChangeOrder')} variant="primary" onClick={submit} disabled={busy} />
            </>
        )}>
            <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
                <dl className="grid grid-cols-2 gap-2 rounded-lg border border-(--cms-line) bg-(--cms-subtle) p-3 text-[13px]">
                    <dt className="text-(--cms-muted)">{tr('projects:ChangeOrderDialogs.estimateV', { current_version: co.current_version })}</dt><dd className="text-end font-semibold tabular-nums text-(--cms-ink)">{formatINR(co.current_amount)}</dd>
                    <dt className="text-(--cms-muted)">{tr('projects:ChangeOrderDialogs.timeImpact')}</dt><dd className="text-end font-semibold text-(--cms-ink)"><bdi dir="ltr">{co.current_time_impact > 0 ? '+' : ''}{co.current_time_impact}</bdi> {tr('projects:ChangeOrderDialogs.days')}</dd>
                    <dt className="text-(--cms-muted)">{tr('projects:ChangeOrderDialogs.revisedContractAfterApproval')}</dt><dd className="text-end font-semibold tabular-nums text-(--cms-ink)">{formatINR(after)}</dd>
                </dl>
                <p className="text-xs text-(--cms-muted)">{tr('projects:ChangeOrderDialogs.approvalRaisesTheContractValue')}</p>
                <TextArea label={tr('projects:ChangeOrderDialogs.howWasClientApprovalObtained')} required value={note} onChange={setNote} rows={3} placeholder={tr('projects:ChangeOrderDialogs.eGSignedQuotationCq')} />
                <label className="flex cursor-pointer items-start gap-2"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 h-4 w-4" /><span className="text-[13px] font-medium text-(--cms-ink-2)">{tr('projects:ChangeOrderDialogs.iConfirmTheClientHas')}</span></label>
                {err && <p role="alert" className="text-[12.5px] text-(--cms-danger)">{err}</p>}
                <FormError message={error} />
            </form>
        </Dialog>
    );
};

export const ReviseDialog = ({ projectId, co, onClose, onSaved, notify }) => {
    useLanguage();
    const [v, setV] = useState({ cost: String(co.current_amount), days: String(co.current_time_impact), scope: co.scope_description ?? '', reason: '' });
    const [resubmit, setResubmit] = useState(true);
    const [errors, setErrors] = useState({});
    const { busy, error, run } = useSubmit(onClose);
    const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
    const submit = (event) => {
        event?.preventDefault();
        const next = {};
        if (!isAmount(v.cost)) next.cost = tr('projects:ChangeOrderDialogs.enterTheRevisedCost');
        else if (co.category === 'Scope Reduction' ? Number(v.cost) >= 0 : Number(v.cost) < 0) next.cost = co.category === 'Scope Reduction' ? tr('projects:ChangeOrderDialogs.aScopeReductionMustBe2') : tr('projects:ChangeOrderDialogs.onlyAScopeReductionCan');
        if (!/^-?\d+$/.test(v.days.trim() || '0')) next.days = tr('projects:ChangeOrderDialogs.enterWholeDays');
        if (!v.reason.trim()) next.reason = tr('projects:ChangeOrderDialogs.revisionReasonIsRequired');
        setErrors(next);
        if (Object.keys(next).length) return;
        run(async () => { await projectApi.changeOrderAction(projectId, co.id, 'revise', { estimated_cost: v.cost, time_impact_days: v.days || '0', scope_notes: v.scope, reason: v.reason, resubmit }); notify(resubmit ? tr('projects:ChangeOrderDialogs.estimateVSubmittedForReview', { value: co.current_version + 1 }) : tr('projects:ChangeOrderDialogs.estimateVSaved', { value: co.current_version + 1 })); onSaved(); });
    };
    return (
        <Dialog id="co-revise-title" title={tr('projects:ChangeOrderDialogs.revise', { ref: co.ref })} wide onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? tr('common:shared.saving') : resubmit ? tr('projects:ChangeOrderDialogs.submitRevisedEstimate') : tr('projects:ChangeOrderDialogs.saveRevisedEstimate')} variant="primary" onClick={submit} disabled={busy} />
            </>
        )}>
            <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
                <p className="text-xs text-(--cms-muted)">{tr('projects:ChangeOrderDialogs.aNewEstimateVersionV', { value: co.current_version + 1 })}</p>
                {co.revision_comment && <p className="rounded-lg border border-(--cms-warning-line) bg-(--cms-warning-bg) p-3 text-[13px] text-(--cms-ink-2)"><span className="font-semibold">{tr('projects:ChangeOrderDialogs.revisionRequested')}</span> {co.revision_comment}</p>}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Input label={tr('projects:ChangeOrderDialogs.estimatedCost')} required type="number" step="0.01" value={v.cost} onChange={(e) => set({ cost: e.target.value })} error={errors.cost} />
                    <Input label={tr('projects:ChangeOrderDialogs.timeImpactDays')} type="number" step="1" value={v.days} onChange={(e) => set({ days: e.target.value })} error={errors.days} />
                </div>
                <TextArea label={tr('projects:ChangeOrderDialogs.scopeNotes')} value={v.scope} onChange={(scope) => set({ scope })} />
                <TextArea label={tr('projects:ChangeOrderDialogs.revisionReason')} required value={v.reason} onChange={(reason) => set({ reason })} error={errors.reason} placeholder={tr('projects:ChangeOrderDialogs.whatChangedInThisEstimate')} />
                <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={resubmit} onChange={(e) => setResubmit(e.target.checked)} className="h-4 w-4" /><span className="text-[13px] font-medium text-(--cms-ink-2)">{tr('projects:ChangeOrderDialogs.submitForClientReviewNow')}</span></label>
                <FormError message={error} />
            </form>
        </Dialog>
    );
};

export const PaymentDialog = ({ projectId, co, onClose, onSaved, notify }) => {
    useLanguage();
    const [v, setV] = useState({ amount: String(co.remaining_receivable), paid_on: businessDate(), mode: 'Bank Transfer', reference: '', notes: '' });
    const [errors, setErrors] = useState({});
    const [key] = useState(() => newRequestKey());
    const { busy, error, run } = useSubmit(onClose);
    const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
    const submit = (event) => {
        event?.preventDefault();
        const next = {};
        if (!isAmount(v.amount) || Number(v.amount) <= 0) next.amount = tr('projects:ChangeOrderDialogs.enterAnAmountGreaterThan');
        else if (Number(v.amount) > co.remaining_receivable) next.amount = tr('projects:ChangeOrderDialogs.atMostIsStillReceivable', { remaining_receivable: formatINR(co.remaining_receivable) });
        if (!v.paid_on) next.paid_on = tr('common:shared.chooseThePaymentDate');
        else if (v.paid_on > businessDate()) next.paid_on = tr('projects:ChangeOrderDialogs.theDateCannotBeIn');
        setErrors(next);
        if (Object.keys(next).length) return;
        run(async () => { await projectApi.changeOrderPayment(projectId, co.id, { amount: v.amount, paid_on: v.paid_on, payment_mode: v.mode, reference: v.reference, notes: v.notes }, key); notify(tr('common:shared.paymentRecorded')); onSaved(); });
    };
    return (
        <Dialog id="co-pay-title" title={tr('projects:ChangeOrderDialogs.recordPayment', { ref: co.ref })} onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? tr('common:shared.recording') : tr('common:shared.recordPayment')} variant="primary" onClick={submit} disabled={busy} />
            </>
        )}>
            <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
                <dl className="grid grid-cols-3 gap-2 rounded-lg border border-(--cms-line) bg-(--cms-subtle) p-3 text-[12px]">
                    <div><dt className="text-(--cms-muted)">{tr('common:shared.approved')}</dt><dd className="font-semibold tabular-nums text-(--cms-ink)">{formatINR(co.approved_amount)}</dd></div>
                    <div><dt className="text-(--cms-muted)">{tr('common:shared.received')}</dt><dd className="font-semibold tabular-nums text-(--cms-ink)">{formatINR(co.received_amount)}</dd></div>
                    <div><dt className="text-(--cms-muted)">{tr('common:shared.remaining')}</dt><dd className="font-semibold tabular-nums text-(--cms-ink)">{formatINR(co.remaining_receivable)}</dd></div>
                </dl>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Input label={tr('common:shared.amount2')} required type="number" step="0.01" value={v.amount} onChange={(e) => set({ amount: e.target.value })} error={errors.amount} />
                    <Input label={tr('common:shared.paymentDate')} required type="date" max={businessDate()} value={v.paid_on} onChange={(e) => set({ paid_on: e.target.value })} error={errors.paid_on} />
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <SelectField label={tr('common:shared.paymentMode')} value={v.mode} onChange={(mode) => set({ mode })} options={PAYMENT_MODES.map((m) => ({ value: m, label: m }))} />
                    <Input label={tr('common:shared.referenceNo')} value={v.reference} onChange={(e) => set({ reference: e.target.value })} maxLength={100} />
                </div>
                <TextArea label={tr('common:shared.notes')} value={v.notes} onChange={(notes) => set({ notes })} rows={2} />
                <FormError message={error} />
            </form>
        </Dialog>
    );
};
