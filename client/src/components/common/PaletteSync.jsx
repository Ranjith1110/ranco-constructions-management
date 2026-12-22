import { useEffect, useRef } from 'react';
import { query, request, requestBlob } from './apiClient';
import { useAuth } from './auth/useAuth';
import { DEFAULT_PALETTE } from './paletteStore';
import { useTheme } from './themeContext';

const REFRESH_MS = 60_000;

/**
 * Keeps the signed-in user's company branding current: on sign-in, on focus and every minute while the tab is visible.
 * The server decides which company that is. Branding cached for anyone else is dropped before anything is fetched.
 */
const PaletteSync = () => {
    const { status, user } = useAuth();
    const { palette, applyPalette, setBrandLogo } = useTheme();
    const current = useRef(palette);
    useEffect(() => { current.current = palette; }, [palette]);
    const userId = user?.id ?? null;

    useEffect(() => {
        if (status === 'loading') return undefined;
        const reset = () => { current.current = DEFAULT_PALETTE; applyPalette(DEFAULT_PALETTE); };
        if (status !== 'authenticated') {
            if (current.current.owner !== null) reset();
            return undefined;
        }
        if (current.current.owner !== null && current.current.owner !== userId) reset();

        const controller = new AbortController();
        let logoTag = null;
        let logoUrl = null;
        const showLogo = (url) => {
            setBrandLogo(url);
            if (logoUrl) URL.revokeObjectURL(logoUrl);
            logoUrl = url;
        };
        const load = async () => {
            if (document.visibilityState !== 'visible') return;
            try {
                // The logo is not cached in the browser, so the first request of a session always asks for everything.
                const since = logoTag === null ? '' : current.current.tag;
                const data = await request(`/theme${query({ since })}`, { signal: controller.signal });
                if (!data.changed) return;
                const next = { owner: userId, tag: data.tag, css: data.css, values: data.values };
                current.current = next;
                applyPalette(next);
                if (data.tag !== logoTag) {
                    showLogo(data.has_logo ? URL.createObjectURL(await requestBlob('/theme/logo', { signal: controller.signal })) : null);
                    logoTag = data.tag;
                }
            } catch {
                /* keep what this user already has; the next refresh tries again */
            }
        };
        load();
        const timer = setInterval(load, REFRESH_MS);
        window.addEventListener('focus', load);
        return () => { controller.abort(); clearInterval(timer); window.removeEventListener('focus', load); showLogo(null); };
    }, [status, userId, applyPalette, setBrandLogo]);

    return null;
};

export default PaletteSync;
