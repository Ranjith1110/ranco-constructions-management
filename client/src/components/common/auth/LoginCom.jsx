import { useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import Button from '../Button';
import Input from '../Input';
import PasswordField from './PasswordField';
import { safeDestination } from './safeDestination';
import { useAuth } from './useAuth';
import { tr, useLanguage } from '../../../i18n';
import LanguageMenu from '../LanguageMenu';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The one sign-in page for all seven roles. The role is never chosen here: the server decides it from the account,
// and the browser is sent to that role's dashboard.
const LoginCom = () => {
    useLanguage();
    const { login, notice, clearNotice } = useAuth();
    const navigate = useNavigate();
    const location = useLocation();
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [errors, setErrors] = useState({});
    const [failure, setFailure] = useState('');
    const [busy, setBusy] = useState(false);
    const submitting = useRef(false);

    const submit = async (event) => {
        event.preventDefault();
        if (submitting.current) return;
        const found = {};
        if (!email.trim()) found.email = tr('auth:LoginCom.emailIsRequired');
        else if (!EMAIL.test(email.trim()) || email.length > 150) found.email = tr('common:shared.enterAValidEmailAddress');
        if (!password) found.password = tr('auth:LoginCom.passwordIsRequired');
        setErrors(found);
        setFailure('');
        if (Object.keys(found).length) return;

        submitting.current = true;
        setBusy(true);
        clearNotice();
        try {
            const user = await login(email.trim(), password);
            navigate(user.must_change_password ? '/change-password' : safeDestination(location.state?.from, user.role), { replace: true });
        } catch (error) {
            setFailure(error.message); // the email stays in the field, the password is cleared
            setPassword('');
            setBusy(false);
        } finally {
            submitting.current = false;
        }
    };

    const message = failure || notice;

    return (
        <main className="flex min-h-dvh items-center justify-center bg-(--cms-subtle) px-4 py-8">
            <div className="w-full max-w-sm">
                <div className="mb-3 flex justify-end"><LanguageMenu /></div>
                <div className="mb-5 flex items-center gap-3">
                    <img src="/logo.png" alt="" className="h-10 w-10 shrink-0 object-contain" />
                    <div className="leading-tight">
                        <p className="text-[15px] font-semibold text-(--cms-ink)" style={{ fontFamily: 'var(--cms-heading)' }}>{tr('common:shared.ranco')}</p>
                        <p className="text-xs text-(--cms-muted)">{tr('auth:LoginCom.constructionManagement')}</p>
                    </div>
                </div>

                <form onSubmit={submit} noValidate className="cms-panel flex flex-col gap-4 p-5" aria-labelledby="login-title">
                    <div>
                        <h1 id="login-title" className="text-xl text-(--cms-ink)" style={{ fontFamily: 'var(--cms-heading)' }}>{tr('auth:LoginCom.welcomeBack')}</h1>
                        <p className="mt-1 text-[13px] text-(--cms-muted)">{tr('auth:LoginCom.signInWithYourWork')}</p>
                    </div>

                    {message && (
                        <p role="alert" className="rounded-lg border border-(--cms-line) bg-(--cms-danger-bg) px-3 py-2 text-[13px] font-medium text-(--cms-danger)">{message}</p>
                    )}

                    <Input label={tr('auth:LoginCom.emailAddress')} type="email" name="email" autoComplete="username" autoFocus required value={email} maxLength={150}
                        onChange={(e) => { setEmail(e.target.value); setErrors((c) => ({ ...c, email: undefined })); }} error={errors.email} placeholder="you@company.com" />
                    <PasswordField label={tr('auth:LoginCom.password')} name="password" autoComplete="current-password" required value={password} maxLength={1024}
                        onChange={(e) => { setPassword(e.target.value); setErrors((c) => ({ ...c, password: undefined })); }} error={errors.password} placeholder={tr('auth:LoginCom.enterYourPassword')} />

                    <Button text={busy ? tr('auth:LoginCom.signingIn') : tr('auth:LoginCom.signIn')} type="submit" variant="primary" disabled={busy} className="w-full justify-center" />
                </form>
                <p className="mt-4 text-center text-xs text-(--cms-muted)">{tr('auth:LoginCom.troubleSigningInContactYour')}</p>
            </div>
        </main>
    );
};

export default LoginCom;
