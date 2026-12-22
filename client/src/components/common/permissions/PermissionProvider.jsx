import { useCallback, useEffect, useMemo, useState } from 'react';
import { PERMISSION_REFUSED_EVENT, request } from '../apiClient';
import { PermissionContext } from './permissionContext';

const REFRESH_MS = 30_000;

/**
 * The signed-in person's effective permissions, from the server. Re-read on focus, every 30 seconds while the tab is visible and
 * whenever the server refuses something, so an administrator's change shows up without a reload. Display only: the server
 * checks every request itself.
 */
const PermissionProvider = ({ userId, enabled, children }) => {
    const [state, setState] = useState({ userId: null, allowed: null });

    const load = useCallback(async (signal) => {
        try {
            const data = await request('/permissions/me', { signal });
            setState((prev) => {
                const next = data.allowed.join(',');
                return prev.userId === userId && prev.allowed && [...prev.allowed].join(',') === next ? prev : { userId, allowed: new Set(data.allowed) };
            });
        } catch {
            /* keep what is known; the next refresh tries again */
        }
    }, [userId]);

    useEffect(() => {
        if (!enabled) return undefined;
        const controller = new AbortController();
        const refresh = () => { if (document.visibilityState === 'visible') load(controller.signal); };
        const timer = setInterval(refresh, REFRESH_MS);
        const first = setTimeout(() => load(controller.signal), 0);
        window.addEventListener('focus', refresh);
        window.addEventListener(PERMISSION_REFUSED_EVENT, refresh);
        return () => { controller.abort(); clearTimeout(first); clearInterval(timer); window.removeEventListener('focus', refresh); window.removeEventListener(PERMISSION_REFUSED_EVENT, refresh); };
    }, [enabled, load]);

    const value = useMemo(() => {
        const allowed = enabled && state.userId === userId ? state.allowed : null;
        return { ready: !enabled || Boolean(allowed), can: (key) => !allowed || allowed.has(key) };
    }, [enabled, state, userId]);

    return <PermissionContext.Provider value={value}>{children}</PermissionContext.Provider>;
};

export default PermissionProvider;
