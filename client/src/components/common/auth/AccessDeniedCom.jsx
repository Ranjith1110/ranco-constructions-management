import { FiLock } from 'react-icons/fi';
import Button from '../Button';
import { homePathForRole, roleLabel } from '../roleConfig';
import { useAuth, useSignOut } from './useAuth';
import { useNavigate } from 'react-router-dom';
import { tr, useLanguage } from '../../../i18n';

// Shown when a signed-in user opens another role's workspace (e.g. a Site Engineer typing /admin/users).
const AccessDeniedCom = () => {
    useLanguage();
    const { user } = useAuth();
    const navigate = useNavigate();
    const signOut = useSignOut();

    return (
        <div className="flex min-h-dvh items-center justify-center bg-(--cms-subtle) px-4">
            <div className="cms-panel flex w-full max-w-sm flex-col items-center gap-3 p-6 text-center" role="alert">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-(--cms-danger-bg) text-(--cms-danger)"><FiLock size={18} aria-hidden="true" /></span>
                <h1 className="text-lg text-(--cms-ink)" style={{ fontFamily: 'var(--cms-heading)' }}>{tr('auth:AccessDeniedCom.accessDenied')}</h1>
                <p className="text-[13px] text-(--cms-muted)">
                    {tr('auth:AccessDeniedCom.yourAccountCanNotOpen', { role: roleLabel(user.role) })}
                </p>
                <div className="mt-1 flex flex-wrap justify-center gap-3">
                    <Button text={tr('auth:AccessDeniedCom.goToMyDashboard')} variant="primary" onClick={() => navigate(homePathForRole(user.role), { replace: true })} />
                    <Button text={tr('common:shared.signOut')} variant="secondary" onClick={signOut} />
                </div>
            </div>
        </div>
    );
};

export default AccessDeniedCom;
