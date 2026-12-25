// The one list of languages the platform supports. To add a language: add it here, add its catalogues under
// client/src/i18n/locales/<code>/ and run the server tests (tests/translations.test.js checks completeness).
export const LOCALES = Object.freeze([
    { code: 'en-IN', name: 'English', nativeName: 'English', dir: 'ltr' },
    { code: 'ta-IN', name: 'Tamil', nativeName: 'தமிழ்', dir: 'ltr' },
    { code: 'hi-IN', name: 'Hindi', nativeName: 'हिन्दी', dir: 'ltr' },
    { code: 'ar-AE', name: 'Arabic (United Arab Emirates)', nativeName: 'العربية', dir: 'rtl' },
].map(Object.freeze));

export const FALLBACK_LOCALE = 'en-IN';
export const LOCALE_CODES = Object.freeze(LOCALES.map((l) => l.code));
export const isLocale = (value) => typeof value === 'string' && LOCALE_CODES.includes(value);
/** Until a Super Admin enables more, the platform offers English only, so nothing changes for existing users. */
export const DEFAULT_PLATFORM = Object.freeze({ enabled: Object.freeze([FALLBACK_LOCALE]), default: FALLBACK_LOCALE });
