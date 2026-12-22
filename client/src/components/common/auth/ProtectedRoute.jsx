import { Navigate, useLocation } from 'react-router-dom';
import { workspaceForRole } from '../roleConfig';
import { safeDestination } from './safeDestination';
import AccessDeniedCom from './AccessDeniedCom';
import AuthLoadingCom from './AuthLoadingCom';
import { useAuth } from './useAuth';

/**
 * Guards one role workspace. Shows a loader while the session is being checked (so a protected screen is never
 * flashed), sends signed-out visitors to /login, forces a pending password change, and refuses another role's workspace.
 * The server enforces all of this independently; this component only decides what the browser shows.
 */
export const ProtectedRoute = ({ workspace, children }) => {
    const { status, user, mustChangePassword } = useAuth();
    const location = useLocation();

    if (status === 'loading') return <AuthLoadingCom />;
    if (status === 'anonymous') return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
    if (mustChangePassword) return <Navigate to="/change-password" replace />;
    if (workspaceForRole(user.role) !== workspace) return <AccessDeniedCom />;
    return children;
};

/** Any signed-in user (used by the change-password page, which sits outside the role workspaces). */
export const RequireSignIn = ({ children }) => {
    const { status } = useAuth();
    const location = useLocation();
    if (status === 'loading') return <AuthLoadingCom />;
    if (status === 'anonymous') return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
    return children;
};

/** The login page: someone who is already signed in goes straight to their own dashboard instead. */
export const PublicOnly = ({ children }) => {
    const { status, user, mustChangePassword } = useAuth();
    if (status === 'loading') return <AuthLoadingCom />;
    if (status === 'authenticated') return <Navigate to={mustChangePassword ? '/change-password' : safeDestination('/', user.role)} replace />;
    return children;
};

/** "/" and any unknown path: signed-in users land on their dashboard, everyone else on the login page. */
export const HomeRedirect = () => {
    const { status, user, mustChangePassword } = useAuth();
    if (status === 'loading') return <AuthLoadingCom />;
    if (status === 'anonymous') return <Navigate to="/login" replace />;
    return <Navigate to={mustChangePassword ? '/change-password' : safeDestination('/', user.role)} replace />;
};
