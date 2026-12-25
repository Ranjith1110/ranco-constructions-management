import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Button from '../Button';
import { homePathForRole } from '../roleConfig';
import PasswordField from './PasswordField';
import { authApi } from './authApi';
import { useAuth, useSignOut } from './useAuth';
import { tr, useLanguage } from '../../../i18n';

// Used both for the forced change after an administrator-issued (temporary) password and, voluntarily, from the profile menu.
const ChangePasswordCom = () => {
    useLanguage();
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
        if (!form.current) found.current = tr('auth:ChangePasswordCom.enterYourCurrentPassword');
        if (form.next.length < 10) found.next = tr('common:shared.useAtLeast10Characters');
        else if (!/[A-Za-z]/.test(form.next) || !/[0-9]/.test(form.next)) found.next = tr('auth:ChangePasswordCom.includeAtLeastOneLetter');
        if (form.confirm !== form.next) found.confirm = tr('auth:ChangePasswordCom.thePasswordsDoNotMatch');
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
                            {mustChangePassword ? tr('auth:ChangePasswordCom.setANewPassword') : tr('auth:ChangePasswordCom.changePassword')}
                        </h1>
                        <p className="mt-1 text-[13px] text-(--cms-muted)">
                            {mustChangePassword ? tr('auth:ChangePasswordCom.yourAdministratorIssuedATemporary') : tr('auth:ChangePasswordCom.otherDevicesWillBeSigned')}
                        </p>
                    </div>

                    {done && <p role="status" className="rounded-lg border border-(--cms-line) bg-(--cms-success-bg) px-3 py-2 text-[13px] font-medium text-(--cms-success)">{tr('auth:ChangePasswordCom.passwordChanged')}</p>}
                    {failure && <p role="alert" className="rounded-lg border border-(--cms-line) bg-(--cms-danger-bg) px-3 py-2 text-[13px] font-medium text-(--cms-danger)">{failure}</p>}

                    {!done && (
                        <>
                            <PasswordField label={tr('auth:ChangePasswordCom.currentPassword')} required autoComplete="current-password" value={form.current} onChange={set('current')} error={errors.current} maxLength={1024} />
                            <PasswordField label={tr('auth:ChangePasswordCom.newPassword')} required autoComplete="new-password" value={form.next} onChange={set('next')} error={errors.next} maxLength={72}
                                helperText={tr('common:more.t083c9d3f')} />
                            <PasswordField label={tr('auth:ChangePasswordCom.confirmNewPassword')} required autoComplete="new-password" value={form.confirm} onChange={set('confirm')} error={errors.confirm} maxLength={72} />
                        </>
                    )}

                    <div className="flex flex-wrap justify-end gap-3">
                        {mustChangePassword && !done
                            ? <Button text={tr('common:shared.signOut')} variant="secondary" onClick={signOut} disabled={busy} />
                            : <Button text={done ? tr('auth:ChangePasswordCom.continue') : tr('common:shared.cancel')} variant="secondary" onClick={() => navigate(home, { replace: true })} disabled={busy && !done} />}
                        {!done && <Button text={busy ? tr('common:shared.saving') : tr('auth:ChangePasswordCom.changePassword')} type="submit" variant="primary" disabled={busy} />}
                    </div>
                </form>
            </div>
        </main>
    );
};

export default ChangePasswordCom;
