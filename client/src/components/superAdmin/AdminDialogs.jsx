import { useState } from 'react';
import { FiCheck, FiCopy, FiRefreshCw } from 'react-icons/fi';
import Button from '../common/Button';
import PasswordField from '../common/auth/PasswordField';
import { Shell } from '../admin/user/UserDialogs';
import { passwordIssue, temporaryPassword } from './passwords';

const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const when = (value) => (value ? dateTime.format(new Date(value)) : 'Never');

export const DetailsDialog = ({ admin, onCancel }) => (
    <Shell id="admin-details-title" title={admin.name} hideConfirm onCancel={onCancel}>
        <dl className="rounded-lg border border-(--cms-line) bg-(--cms-subtle) px-3 py-1">
            {[
                ['Email', admin.email], ['Mobile', admin.phone || '—'], ['Status', admin.status === 'active' ? 'Active' : 'Inactive'],
                ['Designation', admin.designation || '—'], ['Department', admin.department || '—'], ['Employee ID', admin.employee_id || '—'],
                ['Password change pending', admin.must_change_password ? 'Yes' : 'No'], ['Last sign-in', when(admin.last_login_at)], ['Created', when(admin.created_at)],
            ].map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4 border-b border-(--cms-line) py-1.5 last:border-0">
                    <dt className="text-(--cms-muted)">{label}</dt>
                    <dd className="min-w-0 break-words text-right font-semibold text-(--cms-ink)">{value}</dd>
                </div>
            ))}
        </dl>
    </Shell>
);

/** The Super Admin chooses the temporary password: the server never sends one back. */
export const AdminResetDialog = ({ admin, busy, error, onConfirm, onCancel }) => {
    const [password, setPassword] = useState('');
    const [problem, setProblem] = useState('');
    const [copied, setCopied] = useState(false);
    const copy = async () => {
        try { await navigator.clipboard.writeText(password); setCopied(true); } catch { /* clipboard unavailable: show the field and copy by hand */ }
    };
    const confirm = () => {
        const issue = passwordIssue(password);
        setProblem(issue);
        if (!issue) onConfirm(password);
    };
    return (
        <Shell id="admin-reset-title" title="Reset password" confirmText="Reset password" busy={busy} error={error} onConfirm={confirm} onCancel={onCancel}>
            <p>Set a temporary password for <strong>{admin.name}</strong>. Their current password stops working, they are signed out everywhere and must choose a new one at next sign-in. Share it with them securely before closing.</p>
            <PasswordField label="Temporary password" required value={password} onChange={(e) => { setPassword(e.target.value); setProblem(''); setCopied(false); }} error={problem} maxLength={72} autoComplete="new-password" />
            <div className="flex flex-wrap gap-2">
                <Button text="Generate" variant="secondary" icon={FiRefreshCw} onClick={() => { setPassword(temporaryPassword()); setProblem(''); setCopied(false); }} />
                <Button text={copied ? 'Copied' : 'Copy'} variant="secondary" icon={copied ? FiCheck : FiCopy} disabled={!password} onClick={copy} />
            </div>
        </Shell>
    );
};
