import { useState } from 'react';
import { FiX } from 'react-icons/fi';
import Button from '../Button';
import { useDialogDismiss } from '../useDialogDismiss';
import { stageLabel } from './leadConstants';
import { formatINR } from './leadFormat';

// One dialog shell for every confirmation of the lead workflow: convert, lost, reopen and delete.
const Shell = ({ id, title, children, busy, error, confirmText, confirmVariant = 'primary', onConfirm, onCancel }) => {
    useDialogDismiss(true, onCancel);
    return (
        <div className="cms-overlay">
            <div role="dialog" aria-modal="true" aria-labelledby={id} className="cms-dialog relative w-full max-w-md overflow-hidden p-4">
                <div className="mb-3 flex items-start justify-between gap-3">
                    <h2 id={id} className="text-lg font-semibold text-(--cms-ink)">{title}</h2>
                    <button type="button" onClick={onCancel} aria-label="Close" className="text-(--cms-muted) hover:text-(--cms-ink)"><FiX size={20} /></button>
                </div>
                <div className="flex flex-col gap-3 text-[13px] text-(--cms-ink-2)">{children}</div>
                {error && <p role="alert" className="mt-3 text-[13px] font-medium text-(--cms-danger)">{error}</p>}
                <div className="mt-4 flex justify-end gap-3 border-t border-(--cms-line) pt-4">
                    <Button text="Cancel" variant="secondary" onClick={onCancel} disabled={busy} />
                    <Button text={busy ? 'Working…' : confirmText} variant={confirmVariant} onClick={onConfirm} disabled={busy} />
                </div>
            </div>
        </div>
    );
};

const Row = ({ label, value }) => (
    <div className="flex justify-between gap-4 border-b border-(--cms-line) py-1.5 last:border-0">
        <span className="text-(--cms-muted)">{label}</span>
        <span className="min-w-0 break-words text-right font-semibold text-(--cms-ink)">{value || '—'}</span>
    </div>
);

export const ConvertDialog = ({ lead, busy, error, onConfirm, onCancel }) => (
    <Shell id="lead-convert-title" title="Convert to client" confirmText="Convert to client" busy={busy} error={error} onConfirm={onConfirm} onCancel={onCancel}>
        <p>
            {lead.converted_client_id
                ? <>This lead was converted before. It will be linked to its existing client record (<strong>{lead.converted_client_name}</strong>); no second client is created.</>
                : <>A client record will be created from these details, and <strong>{lead.name}</strong> will be marked Won.</>}
        </p>
        <div className="rounded-lg border border-(--cms-line) bg-(--cms-subtle) px-3 py-1">
            <Row label="Name" value={lead.name} />
            <Row label="Company" value={lead.company} />
            <Row label="Phone" value={lead.phone} />
            <Row label="Email" value={lead.email} />
            <Row label="Location" value={lead.location} />
            <Row label="Budget" value={lead.budget ? formatINR(lead.budget) : ''} />
        </div>
        <p className="text-xs text-(--cms-muted)">The lead and its full history stay as they are. No project is created automatically.</p>
    </Shell>
);

export const LostDialog = ({ lead, busy, error, onConfirm, onCancel }) => {
    const [reason, setReason] = useState('');
    return (
        <Shell id="lead-lost-title" title="Mark as Lost" confirmText="Mark as Lost" confirmVariant="danger" busy={busy} error={error} onConfirm={() => onConfirm({ reason: reason.trim() })} onCancel={onCancel}>
            <p><strong>{lead.name}</strong> will leave the open pipeline and its follow-up reminders. Everything recorded so far is kept, and you can reopen the lead later.</p>
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-(--cms-ink-2)">
                Reason (optional)
                <textarea rows="3" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Went with another contractor" className="cms-panel w-full resize-none px-3 py-2 text-[13px] font-medium text-(--cms-ink-2) focus:border-primary focus:outline-none" />
            </label>
        </Shell>
    );
};

export const ReopenDialog = ({ lead, target, busy, error, onConfirm, onCancel }) => {
    const [reason, setReason] = useState('');
    const converted = lead.stage === 'won';
    return (
        <Shell id="lead-reopen-title" title="Reopen lead" confirmText={`Reopen in ${stageLabel(target)}`} busy={busy} error={error} onConfirm={() => onConfirm({ reason: reason.trim(), confirm: true })} onCancel={onCancel}>
            <p>
                <strong>{lead.name}</strong> is currently <strong>{stageLabel(lead.stage)}</strong> and will move back to <strong>{stageLabel(target)}</strong>.
                {converted && <> Its client record <strong>{lead.converted_client_name}</strong> is kept and will be reused if the lead is converted again.</>}
            </p>
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-(--cms-ink-2)">
                Reason (optional)
                <textarea rows="2" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className="cms-panel w-full resize-none px-3 py-2 text-[13px] font-medium text-(--cms-ink-2) focus:border-primary focus:outline-none" />
            </label>
        </Shell>
    );
};

export const DeleteDialog = ({ lead, busy, error, onConfirm, onCancel }) => (
    <Shell id="lead-delete-title" title="Delete lead" confirmText="Delete lead" confirmVariant="danger" busy={busy} error={error} onConfirm={onConfirm} onCancel={onCancel}>
        <p>Delete <strong>{lead.name}</strong>? It disappears from the board, list and statistics. Its history is archived rather than erased, and any client created from it is not touched.</p>
    </Shell>
);
