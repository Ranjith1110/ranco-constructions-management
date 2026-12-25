import { useState } from 'react';
import { FiX } from 'react-icons/fi';
import Button from '../Button';
import { useDialogDismiss } from '../useDialogDismiss';
import { stageLabel } from './leadConstants';
import { formatINR } from './leadFormat';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

// One dialog shell for every confirmation of the lead workflow: convert, lost, reopen and delete.
const Shell = ({ id, title, children, busy, error, confirmText, confirmVariant = 'primary', onConfirm, onCancel }) => {
    useLanguage();
    useDialogDismiss(true, onCancel);
    return (
        <div className="cms-overlay">
            <div role="dialog" aria-modal="true" aria-labelledby={id} className="cms-dialog relative w-full max-w-md overflow-hidden p-4">
                <div className="mb-3 flex items-start justify-between gap-3">
                    <h2 id={id} className="text-lg font-semibold text-(--cms-ink)">{title}</h2>
                    <button type="button" onClick={onCancel} aria-label={tr('common:shared.close')} className="text-(--cms-muted) hover:text-(--cms-ink)"><FiX size={20} /></button>
                </div>
                <div className="flex flex-col gap-3 text-[13px] text-(--cms-ink-2)">{children}</div>
                {error && <p role="alert" className="mt-3 text-[13px] font-medium text-(--cms-danger)">{error}</p>}
                <div className="mt-4 flex justify-end gap-3 border-t border-(--cms-line) pt-4">
                    <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onCancel} disabled={busy} />
                    <Button text={busy ? tr('common:shared.working') : confirmText} variant={confirmVariant} onClick={onConfirm} disabled={busy} />
                </div>
            </div>
        </div>
    );
};

const Row = ({ label, value }) => {
    useLanguage();
    return (
    <div className="flex justify-between gap-4 border-b border-(--cms-line) py-1.5 last:border-0">
        <span className="text-(--cms-muted)">{tv(label)}</span>
        <span className="min-w-0 break-words text-end font-semibold text-(--cms-ink)">{value || '—'}</span>
    </div>
);
};

export const ConvertDialog = ({ lead, busy, error, onConfirm, onCancel }) => {
    useLanguage();
    return (
    <Shell id="lead-convert-title" title={tr('leads:LeadDialogs.convertToClient')} confirmText={tr('common:more.t2ee796eb')} busy={busy} error={error} onConfirm={onConfirm} onCancel={onCancel}>
        <p>
            {lead.converted_client_id
                ? <>{tr('leads:LeadDialogs.thisLeadWasConvertedBefore')}<strong>{lead.converted_client_name}</strong>{tr('leads:LeadDialogs.noSecondClientIsCreated')}</>
                : <>{tr('leads:LeadDialogs.aClientRecordWillBe')} <strong>{lead.name}</strong> {tr('leads:LeadDialogs.willBeMarkedWon')}</>}
        </p>
        <div className="rounded-lg border border-(--cms-line) bg-(--cms-subtle) px-3 py-1">
            <Row label={tr('common:shared.name')} value={lead.name} />
            <Row label={tr('common:shared.company')} value={lead.company} />
            <Row label={tr('common:shared.phone')} value={lead.phone} />
            <Row label={tr('common:shared.email')} value={lead.email} />
            <Row label={tr('common:shared.location')} value={lead.location} />
            <Row label={tr('common:shared.budget')} value={lead.budget ? formatINR(lead.budget) : ''} />
        </div>
        <p className="text-xs text-(--cms-muted)">{tr('leads:LeadDialogs.theLeadAndItsFull')}</p>
    </Shell>
);
};

export const LostDialog = ({ lead, busy, error, onConfirm, onCancel }) => {
    useLanguage();
    const [reason, setReason] = useState('');
    return (
        <Shell id="lead-lost-title" title={tr('leads:LeadDialogs.markAsLost')} confirmText={tr('common:more.t028c1189')} confirmVariant="danger" busy={busy} error={error} onConfirm={() => onConfirm({ reason: reason.trim() })} onCancel={onCancel}>
            <p><strong>{lead.name}</strong> {tr('leads:LeadDialogs.willLeaveTheOpenPipeline')}</p>
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-(--cms-ink-2)">
                {tr('leads:LeadDialogs.reasonOptional')}
                <textarea rows="3" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tr('leads:LeadDialogs.eGWentWithAnother')} className="cms-panel w-full resize-none px-3 py-2 text-[13px] font-medium text-(--cms-ink-2) focus:border-primary focus:outline-none" />
            </label>
        </Shell>
    );
};

export const ReopenDialog = ({ lead, target, busy, error, onConfirm, onCancel }) => {
    useLanguage();
    const [reason, setReason] = useState('');
    const converted = lead.stage === 'won';
    return (
        <Shell id="lead-reopen-title" title={tr('leads:LeadDialogs.reopenLead')} confirmText={tr('common:more.te914cc24', { value: stageLabel(target) })} busy={busy} error={error} onConfirm={() => onConfirm({ reason: reason.trim(), confirm: true })} onCancel={onCancel}>
            <p>
                <strong>{lead.name}</strong> {tr('leads:LeadDialogs.isCurrently')} <strong>{stageLabel(lead.stage)}</strong> {tr('leads:LeadDialogs.andWillMoveBackTo')} <strong>{stageLabel(target)}</strong>.
                {converted && <> {tr('leads:LeadDialogs.itsClientRecord')} <strong>{lead.converted_client_name}</strong> {tr('leads:LeadDialogs.isKeptAndWillBe')}</>}
            </p>
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-(--cms-ink-2)">
                {tr('leads:LeadDialogs.reasonOptional')}
                <textarea rows="2" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className="cms-panel w-full resize-none px-3 py-2 text-[13px] font-medium text-(--cms-ink-2) focus:border-primary focus:outline-none" />
            </label>
        </Shell>
    );
};

export const DeleteDialog = ({ lead, busy, error, onConfirm, onCancel }) => {
    useLanguage();
    return (
    <Shell id="lead-delete-title" title={tr('leads:LeadDialogs.deleteLead')} confirmText={tr('common:more.tbf60803f')} confirmVariant="danger" busy={busy} error={error} onConfirm={onConfirm} onCancel={onCancel}>
        <p>{tr('common:shared.delete')} <strong>{lead.name}</strong>{tr('leads:LeadDialogs.itDisappearsFromTheBoard')}</p>
    </Shell>
);
};
