import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PASSWORD_CHANGE_EVENT, SESSION_ENDED_EVENT, setCsrfToken } from '../apiClient';
import { authApi } from './authApi';
import { AuthContext } from './authContext';
import { tr, useLanguage } from '../../../i18n';

// status: 'loading' (checking the existing session) | 'authenticated' | 'anonymous'
const ANONYMOUS = { status: 'anonymous', user: null };

// The single provider for authentication state. The browser holds no tokens it can read: the session is an HttpOnly
// cookie, so on every load the server is asked who the user is (GET /auth/me) and that answer is the identity.
export const AuthProvider = ({ children }) => {
    useLanguage();
    const [state, setState] = useState({ status: 'loading', user: null });
    const [notice, setNotice] = useState('');
    const restoring = useRef(null);

    const apply = useCallback((user, csrfToken) => {
        setCsrfToken(csrfToken);
        setState({ status: 'authenticated', user });
    }, []);

    const clear = useCallback(() => {
        setCsrfToken(null);
        setState(ANONYMOUS);
    }, []);

    // One in-flight restore at a time (React StrictMode runs effects twice in development).
    const restore = useCallback(() => {
        if (!restoring.current) {
            restoring.current = authApi.me()
                .then((data) => apply(data.user, data.csrfToken))
                .catch(() => clear())
                .finally(() => { restoring.current = null; });
        }
        return restoring.current;
    }, [apply, clear]);

    useEffect(() => {
        restore();
    }, [restore]);

    useEffect(() => {
        const ended = () => { setNotice(tr('auth:AuthProvider.yourSessionHasEndedPlease')); clear(); };
        const mustChange = () => restore();
        // A page restored from the back/forward cache could still show a signed-out user's data; reload it instead.
        const pageshow = (event) => { if (event.persisted) window.location.reload(); };
        window.addEventListener(SESSION_ENDED_EVENT, ended);
        window.addEventListener(PASSWORD_CHANGE_EVENT, mustChange);
        window.addEventListener('pageshow', pageshow);
        return () => {
            window.removeEventListener(SESSION_ENDED_EVENT, ended);
            window.removeEventListener(PASSWORD_CHANGE_EVENT, mustChange);
            window.removeEventListener('pageshow', pageshow);
        };
    }, [clear, restore]);

    const login = useCallback(async (email, password) => {
        const data = await authApi.login(email, password);
        setNotice('');
        apply(data.user, data.csrfToken);
        return data.user;
    }, [apply]);

    const logout = useCallback(async () => {
        try {
            await authApi.logout();
        } catch {
            /* the server may already have ended the session; local state is cleared either way */
        }
        setNotice('');
        clear();
    }, [clear]);

    const value = useMemo(() => ({
        status: state.status,
        user: state.user,
        isAuthenticated: state.status === 'authenticated',
        isLoading: state.status === 'loading',
        mustChangePassword: Boolean(state.user?.must_change_password),
        notice,
        clearNotice: () => setNotice(''),
        login,
        logout,
        refresh: restore,
    }), [state, notice, login, logout, restore]);

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
