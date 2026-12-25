import { tr, useLanguage } from '../../../i18n';
// Shown while the existing session is being checked, so nothing protected is drawn and nothing redirects early.
const AuthLoadingCom = () => {
    useLanguage();
    return (
    <div className="flex min-h-dvh items-center justify-center bg-(--cms-subtle)" role="status" aria-live="polite">
        <div className="flex flex-col items-center gap-3">
            <img src="/logo.png" alt="" className="h-10 w-10 object-contain" />
            <p className="text-[13px] font-medium text-(--cms-muted)">{tr('auth:AuthLoadingCom.checkingYourSession')}</p>
        </div>
    </div>
);
};

export default AuthLoadingCom;
