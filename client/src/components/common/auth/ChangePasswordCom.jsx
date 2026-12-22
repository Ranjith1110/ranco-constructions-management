import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Button from '../Button';
import { homePathForRole } from '../roleConfig';
import PasswordField from './PasswordField';
import { authApi } from './authApi';
import { useAuth, useSignOut } from './useAuth';

// Used both for the forced change after an administrator-issued (temporary) password and, voluntarily, from the profile menu.
const ChangePasswordCom = () => {
    const { user, mustChangePassword, refresh } = useAuth();
    const navigate = useNavigate();
    const signOut = useSignOut();
    const [form, setForm] = useState({ current: '', next: '', confirm: '' });
    const [errors, setErrors] = useState({});
    const [failure, setFailure] = useState('');
    const [done, setDone] = useState(false);
    const [busy, setBusy] = useState(false);

    const set = (field) => (event) => {
        setForm((c) => ({ ...c, [field]: event.target.value }));
        setErrors((c) => ({ ...c, [field]: undefined }));
    };

    const submit = async (event) => {
        event.preventDefault();
        if (busy) return;
        const found = {};
        if (!form.current) found.current = 'Enter your current password';
        if (form.next.length < 10) found.next = 'Use at least 10 characters';
        else if (!/[A-Za-z]/.test(form.next) || !/[0-9]/.test(form.next)) found.next = 'Include at least one letter and one number';
        if (form.confirm !== form.next) found.confirm = 'The passwords do not match';
        setErrors(found);
        setFailure('');
        if (Object.keys(found).length) return;

        setBusy(true);
        try {
            await authApi.changePassword(form.current, form.next);
            await refresh();
            setDone(true);
        } catch (error) {
            setFailure(error.message);
        } finally {
            setBusy(false);
        }
    };

    const home = homePathForRole(user.role);

    return (
        <main className="flex min-h-dvh items-center justify-center bg-(--cms-subtle) px-4 py-8">
            <div className="w-full max-w-sm">
                <form onSubmit={submit} noValidate className="cms-panel flex flex-col gap-4 p-5" aria-labelledby="change-password-title">
                    <div>
                        <h1 id="change-password-title" className="text-xl text-(--cms-ink)" style={{ fontFamily: 'var(--cms-heading)' }}>
                            {mustChangePassword ? 'Set a new password' : 'Change password'}
                        </h1>
                        <p className="mt-1 text-[13px] text-(--cms-muted)">
                            {mustChangePassword ? 'Your administrator issued a temporary password. Choose your own to continue.' : 'Other devices will be signed out after you change it.'}
                        </p>
                    </div>

                    {done && <p role="status" className="rounded-lg border border-(--cms-line) bg-(--cms-success-bg) px-3 py-2 text-[13px] font-medium text-(--cms-success)">Password changed.</p>}
                    {failure && <p role="alert" className="rounded-lg border border-(--cms-line) bg-(--cms-danger-bg) px-3 py-2 text-[13px] font-medium text-(--cms-danger)">{failure}</p>}

                    {!done && (
                        <>
                            <PasswordField label="Current password" required autoComplete="current-password" value={form.current} onChange={set('current')} error={errors.current} maxLength={1024} />
                            <PasswordField label="New password" required autoComplete="new-password" value={form.next} onChange={set('next')} error={errors.next} maxLength={72}
                                helperText="At least 10 characters with a letter and a number." />
                            <PasswordField label="Confirm new password" required autoComplete="new-password" value={form.confirm} onChange={set('confirm')} error={errors.confirm} maxLength={72} />
                        </>
                    )}

                    <div className="flex flex-wrap justify-end gap-3">
                        {mustChangePassword && !done
                            ? <Button text="Sign out" variant="secondary" onClick={signOut} disabled={busy} />
                            : <Button text={done ? 'Continue' : 'Cancel'} variant="secondary" onClick={() => navigate(home, { replace: true })} disabled={busy && !done} />}
                        {!done && <Button text={busy ? 'Saving…' : 'Change password'} type="submit" variant="primary" disabled={busy} />}
                    </div>
                </form>
            </div>
        </main>
    );
};

export default ChangePasswordCom;
