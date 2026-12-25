// The one translation instance. English ships with the application (it is the default and the fallback); the other
// languages are downloaded the first time somebody uses them.
import i18n from 'i18next';
import { initReactI18next, useTranslation } from 'react-i18next';
import { FALLBACK_LOCALE, isLocale, localeInfo } from './locales';

const english = import.meta.glob('./locales/en-IN/*.json', { eager: true, import: 'default' });
const others = import.meta.glob(['./locales/*/*.json', '!./locales/en-IN/*.json'], { import: 'default' });
const namespaceOf = (path) => path.slice(path.lastIndexOf('/') + 1, -'.json'.length);
const namespaces = Object.keys(english).map(namespaceOf);

// The language picked on the sign-in page of this device. A signed-in user's choice lives on the server instead.
export const DEVICE_KEY = 'cms-locale';

i18n.use(initReactI18next).init({
    lng: FALLBACK_LOCALE,
    fallbackLng: FALLBACK_LOCALE,
    ns: namespaces,
    defaultNS: 'common',
    resources: { [FALLBACK_LOCALE]: Object.fromEntries(Object.entries(english).map(([path, data]) => [namespaceOf(path), data])) },
    partialBundledLanguages: true,
    interpolation: { escapeValue: false }, // React escapes what it renders; translations are never used as HTML
    returnEmptyString: false,
    react: { useSuspense: false },
});

const loaded = new Set([FALLBACK_LOCALE]);
export async function loadCatalogs(code) {
    if (loaded.has(code)) return;
    const paths = Object.keys(others).filter((path) => path.startsWith(`./locales/${code}/`));
    await Promise.all(paths.map(async (path) => i18n.addResourceBundle(code, namespaceOf(path), await others[path]())));
    loaded.add(code);
}

const loadFont = (family) => {
    const id = `font-${family.replace(/\s+/g, '-')}`;
    if (document.getElementById(id)) return;
    const link = Object.assign(document.createElement('link'), {
        id, rel: 'stylesheet', href: `https://fonts.googleapis.com/css2?family=${family.replace(/\s+/g, '+')}:wght@400;500;600;700&display=swap`,
    });
    document.head.appendChild(link);
};

const applyDocument = (code) => {
    const { dir, font } = localeInfo(code);
    document.documentElement.lang = code;
    document.documentElement.dir = dir;
    if (font) loadFont(font);
};

let wanted = FALLBACK_LOCALE;
/** Changes the interface language in place. The latest call wins when two overlap. */
export async function setLocale(code) {
    const next = isLocale(code) ? code : FALLBACK_LOCALE;
    wanted = next;
    await loadCatalogs(next);
    if (wanted !== next) return;
    applyDocument(next);
    if (i18n.language !== next) await i18n.changeLanguage(next);
}

/** Translates a key such as 'common:actions.save'. Components that call it also call useLanguage() so they re-render. */
export const tr = (key, options) => i18n.t(key, options);
export const useLanguage = () => useTranslation().i18n.language;
export default i18n;
