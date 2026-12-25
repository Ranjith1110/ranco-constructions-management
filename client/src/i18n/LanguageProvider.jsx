import { useCallback, useEffect, useMemo, useState } from 'react';
import { request } from '../components/common/apiClient';
import { useAuth } from '../components/common/auth/useAuth';
import { DEVICE_KEY, setLocale } from './index';
import { LanguageContext } from './languageContext';
import { FALLBACK_LOCALE } from './locales';

const stored = () => { try { return localStorage.getItem(DEVICE_KEY); } catch { return null; } };

/**
 * Applies the right language for whoever is at the screen. Signed in: the server resolves it (own choice, company
 * default, platform default, English). Signed out: the choice made on this device, else the platform default.
 */
const LanguageProvider = ({ children }) => {
    const { status, user } = useAuth();
    const userId = status === 'authenticated' ? user?.id ?? null : null;
    const [settings, setSettings] = useState({ owner: null, enabled: [FALLBACK_LOCALE] });

    const load = useCallback(async (signal) => {
        const data = await request(userId ? '/language' : '/language/public', { signal });
        const mine = userId ? data.locale : (data.enabled.includes(stored()) ? stored() : data.default);
        await setLocale(mine);
        setSettings({ owner: userId, enabled: data.enabled });
    }, [userId]);

    useEffect(() => {
        if (status === 'loading') return undefined;
        const controller = new AbortController();
        const run = () => load(controller.signal).catch(() => { /* keep the current language; the next focus retries */ });
        run();
        window.addEventListener('focus', run);
        return () => { controller.abort(); window.removeEventListener('focus', run); };
    }, [status, load]);

    const choose = useCallback(async (locale) => {
        if (userId) {
            const data = await request('/language/preference', { method: 'PUT', body: { locale } });
            await setLocale(data.locale);
            return;
        }
        try { localStorage.setItem(DEVICE_KEY, locale); } catch { /* applies to this page only */ }
        await setLocale(locale);
    }, [userId]);

    const value = useMemo(() => ({
        // Never offer one account the languages of another while the next answer is still on its way.
        enabled: settings.owner === userId ? settings.enabled : [FALLBACK_LOCALE],
        choose,
        refresh: () => load(),
    }), [settings, userId, choose, load]);

    return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export default LanguageProvider;
