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

const ATTACH_PATTERN = /\.(jpe?g|png|webp|pdf)$/i;
const MAX_FILES = 6;
const MAX_FILE_BYTES = 20 * 1024 * 1024;

const TextArea = ({ label, value, onChange, error, placeholder, rows = 3, required }) => (
    <label className="flex flex-col gap-1.5 text-xs font-semibold text-(--cms-ink-2)">
        <span>{label}{required && <span className="cms-required ms-0.5" aria-hidden="true">*</span>}</span>
        <textarea rows={rows} className={textareaClasses} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} maxLength={5000} aria-invalid={error ? true : undefined} />
        {error && <span className="text-[12.5px] font-normal text-(--cms-danger)">{error}</span>}
    </label>
);

const isAmount = (text) => text.trim() !== '' && Number.isFinite(Number(text)) && Math.round(Number(text) * 100) / 100 === Number(text);

/** New change order (editing === null) or edit of a draft. */
export const ChangeOrderFormDialog = ({ projectId, phases, editing, onClose, onSaved, notify }) => {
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
        const problem = incoming.map((f) => (!ATTACH_PATTERN.test(f.name) ? `${f.name}: only JPG, PNG, WebP or PDF files` : f.size === 0 ? `${f.name}: the file is empty` : f.size > MAX_FILE_BYTES ? `${f.name}: larger than ${formatBytes(MAX_FILE_BYTES)}` : '')).find(Boolean);
        if (problem) return setErrors((e) => ({ ...e, files: problem }));
        if (files.length + incoming.length > MAX_FILES) return setErrors((e) => ({ ...e, files: `At most ${MAX_FILES} files` }));
        setErrors((e) => ({ ...e, files: undefined }));
        setFiles((cur) => [...cur, ...incoming]);
    };

    const validate = () => {
        const next = {};
        if (!v.title.trim()) next.title = 'Title is required';
        if (!isAmount(v.cost)) next.cost = 'Enter the estimated cost (up to two decimals)';
        else if (v.category === 'Scope Reduction' && Number(v.cost) >= 0) next.cost = 'A scope reduction must be a negative amount, for example -5000';
        else if (v.category !== 'Scope Reduction' && Number(v.cost) < 0) next.cost = 'Only a scope reduction can be negative';
        if (!/^-?\d+$/.test(v.days.trim() || '0')) next.days = 'Enter whole days';
        setErrors(next);
        return Object.keys(next).length === 0;
    };

    const submit = (event) => {
        event?.preventDefault();
        if (!validate()) return;
        run(async () => {
            if (editing) {
                await projectApi.updateChangeOrder(projectId, editing.id, { title: v.title, category: v.category, phase_id: v.phase_id || null, scope_description: v.scope, estimated_cost: v.cost, time_impact_days: v.days || '0', version: editing.version });
                notify('Draft saved');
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
                notify(send ? 'Change order created and submitted for review' : 'Change order saved as draft');
            }
            onSaved();
        });
    };

    return (
        <Dialog id="co-form-title" title={editing ? `Edit ${editing.ref}` : 'New change order'} wide onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? 'Saving…' : editing ? 'Save draft' : send ? 'Create & send' : 'Save draft'} variant="primary" onClick={submit} disabled={busy} />
            </>
        )}>
            <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
                <p className="text-xs text-(--cms-muted)">Propose extra or modified work outside the original contract scope.</p>
                <Input label="Title" required value={v.title} onChange={(e) => set({ title: e.target.value })} error={errors.title} placeholder="e.g. Client requested marble flooring upgrade" maxLength={200} />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <SelectField label="Category" value={v.category} onChange={(category) => set({ category })} options={CO_CATEGORIES.map((c) => ({ value: c, label: c }))} />
                    <SelectField label="Linked phase" value={v.phase_id} onChange={(phase_id) => set({ phase_id })} placeholder="— None —" options={phases.map((p) => ({ value: String(p.id), label: p.name }))} />
                </div>
                <TextArea label="Scope description" value={v.scope} onChange={(scope) => set({ scope })} placeholder="Describe the extra or modified work and why it is outside the original scope" />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Input label="Estimated cost (₹)" required type="number" step="0.01" inputMode="decimal" value={v.cost} onChange={(e) => set({ cost: e.target.value })} error={errors.cost} helperText={v.category === 'Scope Reduction' ? 'Enter a reduction as a negative amount.' : undefined} />
                    <Input label="Time impact (days)" type="number" step="1" value={v.days} onChange={(e) => set({ days: e.target.value })} error={errors.days} helperText="Recorded for information; it does not move the project dates." />
                </div>
                {!editing && (
                    <div className="flex flex-col gap-2">
                        <p className="text-xs font-semibold text-(--cms-ink-2)">Photos / Drawings ({files.length}/{MAX_FILES})</p>
                        <div className="flex flex-wrap gap-2">
                            {files.map((f, i) => (
                                <span key={`${f.name}-${i}`} className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-(--cms-line) bg-(--cms-subtle) px-2 py-1 text-xs text-(--cms-ink-2)">
                                    <span className="truncate">{f.name}</span>
                                    <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((cur) => cur.filter((x) => x !== f))} className="text-(--cms-muted) hover:text-(--cms-danger)"><FiX size={12} /></button>
                                </span>
                            ))}
                            <button type="button" onClick={() => picker.current?.click()} className="flex h-8 items-center gap-1.5 rounded-md border border-dashed border-(--cms-line-strong) px-3 text-xs font-semibold text-(--cms-muted) hover:text-(--cms-accent-text)"><FiUploadCloud size={14} /> Add files</button>
                        </div>
                        <input ref={picker} type="file" name="files" multiple accept=".jpg,.jpeg,.png,.webp,.pdf" className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
                        {errors.files && <p role="alert" className="text-[12.5px] text-(--cms-danger)">{errors.files}</p>}
                        <label className="mt-1 flex cursor-pointer items-center gap-2">
                            <input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} className="h-4 w-4" />
                            <span className="text-[13px] font-medium text-(--cms-ink-2)">Send to client for review immediately (uncheck to save as draft)</span>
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
    const cfg = mode === 'reject'
        ? { title: `Reject ${co.ref}`, label: 'Rejection reason', field: 'reason', action: 'reject', confirm: 'Reject Change Order', done: 'Change order rejected', hint: 'The record and its estimate history are kept; the amount stays out of the contract.' }
        : { title: `Request revision of ${co.ref}`, label: 'Revision comments', field: 'comment', action: 'request-revision', confirm: 'Request Revision', done: 'Revision requested', hint: 'The current estimate is preserved as a version.' };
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
                <Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? 'Saving…' : cfg.confirm} variant={mode === 'reject' ? 'danger' : 'primary'} onClick={submit} disabled={busy} />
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
    const [note, setNote] = useState('');
    const [ack, setAck] = useState(false);
    const [err, setErr] = useState('');
    const { busy, error, run } = useSubmit(onClose);
    const after = (summary?.revised_contract ?? 0) + co.current_amount;
    const submit = (event) => {
        event?.preventDefault();
        if (!ack) return setErr('Confirm that the client approval was obtained');
        if (!note.trim()) return setErr('Record how the approval was obtained (evidence or notes)');
        setErr('');
        run(async () => { await projectApi.changeOrderAction(projectId, co.id, 'approve', { confirm: true, approval_note: note }); notify('Change order approved'); onSaved(); });
    };
    return (
        <Dialog id="co-approve-title" title={`Approve ${co.ref}`} onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? 'Approving…' : 'Approve change order'} variant="primary" onClick={submit} disabled={busy} />
            </>
        )}>
            <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
                <dl className="grid grid-cols-2 gap-2 rounded-lg border border-(--cms-line) bg-(--cms-subtle) p-3 text-[13px]">
                    <dt className="text-(--cms-muted)">Estimate (v{co.current_version})</dt><dd className="text-right font-semibold tabular-nums text-(--cms-ink)">{formatINR(co.current_amount)}</dd>
                    <dt className="text-(--cms-muted)">Time impact</dt><dd className="text-right font-semibold text-(--cms-ink)">{co.current_time_impact > 0 ? '+' : ''}{co.current_time_impact} days</dd>
                    <dt className="text-(--cms-muted)">Revised contract after approval</dt><dd className="text-right font-semibold tabular-nums text-(--cms-ink)">{formatINR(after)}</dd>
                </dl>
                <p className="text-xs text-(--cms-muted)">Approval raises the contract value only. It does not record any payment. The client does not approve inside this application: an admin records an approval that was obtained outside it.</p>
                <TextArea label="How was client approval obtained?" required value={note} onChange={setNote} rows={3} placeholder="e.g. Signed quotation CQ-118 received by email on 12 Dec" />
                <label className="flex cursor-pointer items-start gap-2"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 h-4 w-4" /><span className="text-[13px] font-medium text-(--cms-ink-2)">I confirm the client has approved this estimate.</span></label>
                {err && <p role="alert" className="text-[12.5px] text-(--cms-danger)">{err}</p>}
                <FormError message={error} />
            </form>
        </Dialog>
    );
};

export const ReviseDialog = ({ projectId, co, onClose, onSaved, notify }) => {
    const [v, setV] = useState({ cost: String(co.current_amount), days: String(co.current_time_impact), scope: co.scope_description ?? '', reason: '' });
    const [resubmit, setResubmit] = useState(true);
    const [errors, setErrors] = useState({});
    const { busy, error, run } = useSubmit(onClose);
    const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
    const submit = (event) => {
        event?.preventDefault();
        const next = {};
        if (!isAmount(v.cost)) next.cost = 'Enter the revised cost';
        else if (co.category === 'Scope Reduction' ? Number(v.cost) >= 0 : Number(v.cost) < 0) next.cost = co.category === 'Scope Reduction' ? 'A scope reduction must be negative' : 'Only a scope reduction can be negative';
        if (!/^-?\d+$/.test(v.days.trim() || '0')) next.days = 'Enter whole days';
        if (!v.reason.trim()) next.reason = 'Revision reason is required';
        setErrors(next);
        if (Object.keys(next).length) return;
        run(async () => { await projectApi.changeOrderAction(projectId, co.id, 'revise', { estimated_cost: v.cost, time_impact_days: v.days || '0', scope_notes: v.scope, reason: v.reason, resubmit }); notify(resubmit ? `Estimate v${co.current_version + 1} submitted for review` : `Estimate v${co.current_version + 1} saved`); onSaved(); });
    };
    return (
        <Dialog id="co-revise-title" title={`Revise ${co.ref}`} wide onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? 'Saving…' : resubmit ? 'Submit revised estimate' : 'Save revised estimate'} variant="primary" onClick={submit} disabled={busy} />
            </>
        )}>
            <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
                <p className="text-xs text-(--cms-muted)">A new estimate version (v{co.current_version + 1}) is created. Earlier versions are kept unchanged.</p>
                {co.revision_comment && <p className="rounded-lg border border-(--cms-warning-line) bg-(--cms-warning-bg) p-3 text-[13px] text-(--cms-ink-2)"><span className="font-semibold">Revision requested:</span> {co.revision_comment}</p>}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Input label="Estimated cost (₹)" required type="number" step="0.01" value={v.cost} onChange={(e) => set({ cost: e.target.value })} error={errors.cost} />
                    <Input label="Time impact (days)" type="number" step="1" value={v.days} onChange={(e) => set({ days: e.target.value })} error={errors.days} />
                </div>
                <TextArea label="Scope notes" value={v.scope} onChange={(scope) => set({ scope })} />
                <TextArea label="Revision reason" required value={v.reason} onChange={(reason) => set({ reason })} error={errors.reason} placeholder="What changed in this estimate?" />
                <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={resubmit} onChange={(e) => setResubmit(e.target.checked)} className="h-4 w-4" /><span className="text-[13px] font-medium text-(--cms-ink-2)">Submit for client review now</span></label>
                <FormError message={error} />
            </form>
        </Dialog>
    );
};

export const PaymentDialog = ({ projectId, co, onClose, onSaved, notify }) => {
    const [v, setV] = useState({ amount: String(co.remaining_receivable), paid_on: businessDate(), mode: 'Bank Transfer', reference: '', notes: '' });
    const [errors, setErrors] = useState({});
    const [key] = useState(() => newRequestKey());
    const { busy, error, run } = useSubmit(onClose);
    const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
    const submit = (event) => {
        event?.preventDefault();
        const next = {};
        if (!isAmount(v.amount) || Number(v.amount) <= 0) next.amount = 'Enter an amount greater than zero';
        else if (Number(v.amount) > co.remaining_receivable) next.amount = `At most ${formatINR(co.remaining_receivable)} is still receivable`;
        if (!v.paid_on) next.paid_on = 'Choose the payment date';
        else if (v.paid_on > businessDate()) next.paid_on = 'The date cannot be in the future';
        setErrors(next);
        if (Object.keys(next).length) return;
        run(async () => { await projectApi.changeOrderPayment(projectId, co.id, { amount: v.amount, paid_on: v.paid_on, payment_mode: v.mode, reference: v.reference, notes: v.notes }, key); notify('Payment recorded'); onSaved(); });
    };
    return (
        <Dialog id="co-pay-title" title={`Record payment · ${co.ref}`} onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? 'Recording…' : 'Record payment'} variant="primary" onClick={submit} disabled={busy} />
            </>
        )}>
            <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
                <dl className="grid grid-cols-3 gap-2 rounded-lg border border-(--cms-line) bg-(--cms-subtle) p-3 text-[12px]">
                    <div><dt className="text-(--cms-muted)">Approved</dt><dd className="font-semibold tabular-nums text-(--cms-ink)">{formatINR(co.approved_amount)}</dd></div>
                    <div><dt className="text-(--cms-muted)">Received</dt><dd className="font-semibold tabular-nums text-(--cms-ink)">{formatINR(co.received_amount)}</dd></div>
                    <div><dt className="text-(--cms-muted)">Remaining</dt><dd className="font-semibold tabular-nums text-(--cms-ink)">{formatINR(co.remaining_receivable)}</dd></div>
                </dl>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Input label="Amount (₹)" required type="number" step="0.01" value={v.amount} onChange={(e) => set({ amount: e.target.value })} error={errors.amount} />
                    <Input label="Payment date" required type="date" max={businessDate()} value={v.paid_on} onChange={(e) => set({ paid_on: e.target.value })} error={errors.paid_on} />
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <SelectField label="Payment mode" value={v.mode} onChange={(mode) => set({ mode })} options={PAYMENT_MODES.map((m) => ({ value: m, label: m }))} />
                    <Input label="Reference no." value={v.reference} onChange={(e) => set({ reference: e.target.value })} maxLength={100} />
                </div>
                <TextArea label="Notes" value={v.notes} onChange={(notes) => set({ notes })} rows={2} />
                <FormError message={error} />
            </form>
        </Dialog>
    );
};
