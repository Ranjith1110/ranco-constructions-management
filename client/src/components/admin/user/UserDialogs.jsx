import { useState } from 'react';
import { FiCheck, FiCopy, FiX } from 'react-icons/fi';
import Button from '../../common/Button';
import { ASSIGNABLE_ROLE_OPTIONS, roleLabel } from '../../common/roleConfig';
import { useDialogDismiss } from '../../common/useDialogDismiss';

export const Shell = ({ id, title, children, busy, error, confirmText, confirmVariant = 'primary', onConfirm, onCancel, hideConfirm }) => {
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
                    <Button text={hideConfirm ? 'Close' : 'Cancel'} variant="secondary" onClick={onCancel} disabled={busy} />
                    {!hideConfirm && <Button text={busy ? 'Working…' : confirmText} variant={confirmVariant} onClick={onConfirm} disabled={busy} />}
                </div>
            </div>
        </div>
    );
};

export const StatusDialog = ({ user, busy, error, onConfirm, onCancel }) => {
    const deactivating = user.status === 'active';
    return (
        <Shell id="user-status-title" title={deactivating ? 'Deactivate account' : 'Reactivate account'} confirmText={deactivating ? 'Deactivate' : 'Reactivate'} confirmVariant={deactivating ? 'danger' : 'primary'} busy={busy} error={error} onConfirm={onConfirm} onCancel={onCancel}>
            <p>
                {deactivating
                    ? <><strong>{user.name}</strong> will be signed out everywhere and can not sign in until reactivated. Their records and history are kept.</>
                    : <><strong>{user.name}</strong> will be able to sign in again with their existing password.</>}
            </p>
        </Shell>
    );
};

export const DeleteDialog = ({ user, busy, error, onConfirm, onCancel }) => (
    <Shell id="user-delete-title" title="Delete user" confirmText="Delete user" confirmVariant="danger" busy={busy} error={error} onConfirm={onConfirm} onCancel={onCancel}>
        <p>Are you sure you want to delete <strong>{user.name}</strong>? This user will no longer be able to sign in or access the application.</p>
        <dl className="rounded-lg border border-(--cms-line) bg-(--cms-subtle) px-3 py-1 text-[13px]">
            {[['Name', user.name], ['Email', user.email], ['Role', roleLabel(user.role)]].map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4 border-b border-(--cms-line) py-1.5 last:border-0">
                    <dt className="text-(--cms-muted)">{label}</dt>
                    <dd className="min-w-0 break-words text-right font-semibold text-(--cms-ink)">{value}</dd>
                </div>
            ))}
        </dl>
        <p className="text-(--cms-muted)">They are signed out everywhere immediately. Leads, activity history and other records they created or own are kept and still show their name.</p>
    </Shell>
);

export const RoleDialog = ({ user, busy, error, onConfirm, onCancel }) => {
    const [role, setRole] = useState(user.role);
    return (
        <Shell id="user-role-title" title="Change role" confirmText="Change role" busy={busy || role === user.role} error={error} onConfirm={() => onConfirm(role)} onCancel={onCancel}>
            <p><strong>{user.name}</strong> is currently <strong>{roleLabel(user.role)}</strong>. Changing the role signs them out everywhere; they land on the new role&apos;s dashboard next time.</p>
            <label className="cms-field">
                <span className="cms-field-label">New role</span>
                <span className="cms-field-control">
                    <select value={role} onChange={(e) => setRole(e.target.value)} className="w-full bg-transparent text-[13px] outline-none">
                        {ASSIGNABLE_ROLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                </span>
            </label>
        </Shell>
    );
};

export const ResetDialog = ({ user, busy, error, temporary, onConfirm, onCancel }) => {
    const [copied, setCopied] = useState(false);
    const copy = async () => {
        try { await navigator.clipboard.writeText(temporary); setCopied(true); } catch { /* clipboard unavailable: the password is shown for manual copy */ }
    };
    if (temporary) {
        return (
            <Shell id="user-reset-title" title="Temporary password" hideConfirm onCancel={onCancel}>
                <p>Share this with <strong>{user.name}</strong> securely. It is shown <strong>only once</strong>; they must choose a new password at their next sign-in.</p>
                <div className="flex items-center gap-2 rounded-lg border border-(--cms-line) bg-(--cms-subtle) p-2">
                    <code data-testid="temporary-password" className="min-w-0 flex-1 break-all text-[14px] font-semibold text-(--cms-ink)">{temporary}</code>
                    <button type="button" onClick={copy} className="cms-icon-button" aria-label="Copy password">{copied ? <FiCheck size={16} /> : <FiCopy size={16} />}</button>
                </div>
            </Shell>
        );
    }
    return (
        <Shell id="user-reset-title" title="Reset password" confirmText="Reset password" busy={busy} error={error} onConfirm={onConfirm} onCancel={onCancel}>
            <p>A new temporary password will be generated for <strong>{user.name}</strong>. Their current password stops working and they are signed out everywhere.</p>
        </Shell>
    );
};
