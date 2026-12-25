// Mirrors server/config/locales.js (server/tests/translations.test.js keeps them identical).
export const LOCALES = Object.freeze([
    { code: 'en-IN', name: 'English', nativeName: 'English', dir: 'ltr', font: null },
    { code: 'ta-IN', name: 'Tamil', nativeName: 'தமிழ்', dir: 'ltr', font: 'Noto Sans Tamil' },
    { code: 'hi-IN', name: 'Hindi', nativeName: 'हिन्दी', dir: 'ltr', font: 'Noto Sans Devanagari' },
    { code: 'ar-AE', name: 'Arabic (United Arab Emirates)', nativeName: 'العربية', dir: 'rtl', font: 'Noto Sans Arabic' },
].map(Object.freeze));

export const FALLBACK_LOCALE = 'en-IN';
export const localeInfo = (code) => LOCALES.find((l) => l.code === code) ?? LOCALES[0];
export const directionOf = (code) => localeInfo(code).dir;
export const isLocale = (code) => LOCALES.some((l) => l.code === code);
