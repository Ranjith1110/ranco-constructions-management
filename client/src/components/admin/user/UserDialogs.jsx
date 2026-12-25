import { useState } from 'react';
import { FiCheck, FiCopy, FiX } from 'react-icons/fi';
import Button from '../../common/Button';
import { ASSIGNABLE_ROLE_OPTIONS, roleLabel } from '../../common/roleConfig';
import { useDialogDismiss } from '../../common/useDialogDismiss';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

export const Shell = ({ id, title, children, busy, error, confirmText, confirmVariant = 'primary', onConfirm, onCancel, hideConfirm }) => {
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
                    <Button text={hideConfirm ? tr('common:shared.close') : tr('common:shared.cancel')} variant="secondary" onClick={onCancel} disabled={busy} />
                    {!hideConfirm && <Button text={busy ? tr('common:shared.working') : confirmText} variant={confirmVariant} onClick={onConfirm} disabled={busy} />}
                </div>
            </div>
        </div>
    );
};

export const StatusDialog = ({ user, busy, error, onConfirm, onCancel }) => {
    useLanguage();
    const deactivating = user.status === 'active';
    return (
        <Shell id="user-status-title" title={deactivating ? tr('users:UserDialogs.deactivateAccount') : tr('users:UserDialogs.reactivateAccount')} confirmText={deactivating ? tr('common:more.td65ded94') : tr('common:more.tcd28a172')} confirmVariant={deactivating ? 'danger' : 'primary'} busy={busy} error={error} onConfirm={onConfirm} onCancel={onCancel}>
            <p>
                {deactivating
                    ? <><strong>{user.name}</strong> {tr('users:UserDialogs.willBeSignedOutEverywhere')}</>
                    : <><strong>{user.name}</strong> {tr('users:UserDialogs.willBeAbleToSign')}</>}
            </p>
        </Shell>
    );
};

export const DeleteDialog = ({ user, busy, error, onConfirm, onCancel }) => {
    useLanguage();
    return (
    <Shell id="user-delete-title" title={tr('users:UserDialogs.deleteUser')} confirmText={tr('common:more.t9afe6c7b')} confirmVariant="danger" busy={busy} error={error} onConfirm={onConfirm} onCancel={onCancel}>
        <p>{tr('users:UserDialogs.areYouSureYouWant')} <strong>{user.name}</strong>{tr('users:UserDialogs.thisUserWillNoLonger')}</p>
        <dl className="rounded-lg border border-(--cms-line) bg-(--cms-subtle) px-3 py-1 text-[13px]">
            {[['Name', user.name], ['Email', user.email], ['Role', roleLabel(user.role)]].map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4 border-b border-(--cms-line) py-1.5 last:border-0">
                    <dt className="text-(--cms-muted)">{tv(label)}</dt>
                    <dd className="min-w-0 break-words text-end font-semibold text-(--cms-ink)">{value}</dd>
                </div>
            ))}
        </dl>
        <p className="text-(--cms-muted)">{tr('users:UserDialogs.theyAreSignedOutEverywhere')}</p>
    </Shell>
);
};

export const RoleDialog = ({ user, busy, error, onConfirm, onCancel }) => {
    useLanguage();
    const [role, setRole] = useState(user.role);
    return (
        <Shell id="user-role-title" title={tr('users:UserDialogs.changeRole')} confirmText={tr('common:more.t2b9bfddc')} busy={busy || role === user.role} error={error} onConfirm={() => onConfirm(role)} onCancel={onCancel}>
            <p><strong>{user.name}</strong> {tr('users:UserDialogs.isCurrently')} <strong>{roleLabel(user.role)}</strong>{tr('users:UserDialogs.changingTheRoleSignsThem')}</p>
            <label className="cms-field">
                <span className="cms-field-label">{tr('users:UserDialogs.newRole')}</span>
                <span className="cms-field-control">
                    <select value={role} onChange={(e) => setRole(e.target.value)} className="w-full bg-transparent text-[13px] outline-none">
                        {ASSIGNABLE_ROLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{tv(o.label)}</option>)}
                    </select>
                </span>
            </label>
        </Shell>
    );
};

export const ResetDialog = ({ user, busy, error, temporary, onConfirm, onCancel }) => {
    useLanguage();
    const [copied, setCopied] = useState(false);
    const copy = async () => {
        try { await navigator.clipboard.writeText(temporary); setCopied(true); } catch { /* clipboard unavailable: the password is shown for manual copy */ }
    };
    if (temporary) {
        return (
            <Shell id="user-reset-title" title={tr('common:shared.temporaryPassword')} hideConfirm onCancel={onCancel}>
                <p>{tr('users:UserDialogs.shareThisWith')} <strong>{user.name}</strong> {tr('users:UserDialogs.securelyItIsShown')} <strong>{tr('users:UserDialogs.onlyOnce')}</strong>{tr('users:UserDialogs.theyMustChooseANew')}</p>
                <div className="flex items-center gap-2 rounded-lg border border-(--cms-line) bg-(--cms-subtle) p-2">
                    <code data-testid="temporary-password" className="min-w-0 flex-1 break-all text-[14px] font-semibold text-(--cms-ink)">{temporary}</code>
                    <button type="button" onClick={copy} className="cms-icon-button" aria-label={tr('users:UserDialogs.copyPassword')}>{copied ? <FiCheck size={16} /> : <FiCopy size={16} />}</button>
                </div>
            </Shell>
        );
    }
    return (
        <Shell id="user-reset-title" title={tr('common:shared.resetPassword')} confirmText={tr('common:more.t5c4bc97e')} busy={busy} error={error} onConfirm={onConfirm} onCancel={onCancel}>
            <p>{tr('users:UserDialogs.aNewTemporaryPasswordWill')} <strong>{user.name}</strong>{tr('users:UserDialogs.theirCurrentPasswordStopsWorking')}</p>
        </Shell>
    );
};
