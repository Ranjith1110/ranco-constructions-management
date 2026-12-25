import pool from '../config/db.js';
import { DEFAULT_PLATFORM, FALLBACK_LOCALE, LOCALES, LOCALE_CODES, isLocale } from '../config/locales.js';
import { record } from './auditService.js';
import { findCompany } from './brandingService.js';
import { HttpError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';

// Which language a person sees. A language setting is a display preference, never an authorization rule.
// Order: the user's own choice, then the company default, then the platform default, then English; the first one that
// is still enabled for that company wins. Stored choices are kept when a language is disabled, and apply again if it returns.

const ordered = (codes) => LOCALE_CODES.filter((code) => codes.includes(code));

export async function platformSettings(db = pool, { lock = false } = {}) {
    const row = (await db.query(`SELECT enabled_locales, default_locale, version FROM platform_language_settings WHERE id = 1${lock ? ' FOR UPDATE' : ''}`)).rows[0];
    // Stored values are re-checked on the way out, so an unsupported code can never reach a client.
    const enabled = ordered([...(row?.enabled_locales ?? DEFAULT_PLATFORM.enabled), FALLBACK_LOCALE]);
    return { enabled, default: enabled.includes(row?.default_locale) ? row.default_locale : FALLBACK_LOCALE, version: row?.version ?? 0 };
}

/** What one company may use. NULL columns mean "follow the platform". */
export function companyEffective(platform, company) {
    const own = company?.enabled_locales ? ordered(company.enabled_locales).filter((c) => platform.enabled.includes(c)) : platform.enabled;
    const enabled = own.length ? own : [FALLBACK_LOCALE];
    const chosen = [company?.default_locale, platform.default, FALLBACK_LOCALE].find((code) => enabled.includes(code));
    return { enabled, default: chosen ?? enabled[0] };
}

const companyRow = async (db, id) => (id ? (await db.query('SELECT enabled_locales, default_locale FROM companies WHERE id = $1', [id])).rows[0] : null);

/** The signed-in user's language. The company comes from their account only. */
export async function forUser(user) {
    const platform = await platformSettings();
    const company = user.role === 'super_admin' ? null : await companyRow(pool, user.companyId);
    const allowed = companyEffective(platform, company);
    const preference = (await pool.query('SELECT preferred_locale FROM users WHERE id = $1', [user.id])).rows[0]?.preferred_locale ?? null;
    return { locale: allowed.enabled.includes(preference) ? preference : allowed.default, preference, enabled: allowed.enabled, default: allowed.default };
}

export async function setPreference(user, body) {
    const locale = body?.locale ?? null;
    const { enabled } = await forUser(user);
    if (locale !== null && !enabled.includes(locale)) throw new HttpError(400, 'This language is not available for your account', 'LOCALE_UNAVAILABLE');
    await pool.query('UPDATE users SET preferred_locale = $2 WHERE id = $1', [user.id, locale]);
    return forUser(user);
}

/** For the sign-in and public pages: the platform's languages only, nothing about any company or person. */
export async function publicSettings() {
    const { enabled, default: standard } = await platformSettings();
    return { enabled, default: standard };
}

/* ------------------------------------------------------------ Super Admin ------------------------------------------------------------ */

export async function overview() {
    const platform = await platformSettings();
    const { rows } = await pool.query(
        `SELECT c.id, c.name, c.status, c.enabled_locales, c.default_locale, c.language_version,
                (SELECT count(*)::int FROM users u WHERE u.company_id = c.id AND u.deleted_at IS NULL) AS users
           FROM companies c ORDER BY lower(c.name)`
    );
    // Numbers only: how many people chose each language themselves.
    const preferences = (await pool.query('SELECT company_id, preferred_locale AS locale, count(*)::int AS users FROM users WHERE preferred_locale IS NOT NULL AND deleted_at IS NULL GROUP BY 1, 2')).rows;
    return {
        locales: LOCALES,
        fallback: FALLBACK_LOCALE,
        defaults: DEFAULT_PLATFORM,
        platform,
        companies: rows.map((c) => ({
            id: c.id, name: c.name, status: c.status, users: c.users, version: c.language_version,
            inherits: !c.enabled_locales && !c.default_locale,
            ...companyEffective(platform, c),
            preferences: Object.fromEntries(preferences.filter((p) => p.company_id === c.id && isLocale(p.locale)).map((p) => [p.locale, p.users])),
        })),
    };
}

const parse = (body, allowed) => {
    const enabled = body?.enabled;
    if (!Array.isArray(enabled) || !enabled.length) throw new HttpError(400, 'Keep at least one language enabled', 'LOCALE_REQUIRED');
    if (!enabled.every(isLocale)) throw new HttpError(400, 'Unsupported language', 'LOCALE_UNSUPPORTED');
    if (allowed && !enabled.every((code) => allowed.includes(code))) throw new HttpError(400, 'Enable the language for the platform first', 'LOCALE_NOT_ENABLED');
    if (!enabled.includes(body.default)) throw new HttpError(400, 'The default language must be one of the enabled languages', 'DEFAULT_NOT_ENABLED');
    if (!Number.isInteger(body.version)) throw new HttpError(400, 'version is required');
    return { enabled: ordered(enabled), default: body.default };
};
const stale = () => new HttpError(409, 'These settings were changed elsewhere. Reload and try again.', 'STALE_SETTINGS');

async function audit(db, actor, ip, { entityId, entityLabel, summary, before, after, companyId }) {
    const flat = (s) => ({ enabled_languages: s.enabled.join(', '), default_language: s.default });
    await record(db, {
        module: 'language', action: 'updated', entityType: 'language_setting', entityId, entityLabel, summary,
        before: flat(before), after: flat(after), metadata: companyId ? { company_id: companyId } : undefined, actor, ip,
    });
}

export async function savePlatform(actor, body, ip) {
    const next = parse(body);
    if (!next.enabled.includes(FALLBACK_LOCALE)) throw new HttpError(400, 'English is the fallback language and cannot be disabled', 'FALLBACK_REQUIRED');
    await withTransaction(async (db) => {
        const before = await platformSettings(db, { lock: true });
        if (before.version !== body.version) throw stale();
        if (before.default === next.default && before.enabled.join() === next.enabled.join()) return;
        await db.query('UPDATE platform_language_settings SET enabled_locales = $1, default_locale = $2, version = version + 1, updated_by = $3, updated_at = clock_timestamp() WHERE id = 1',
            [next.enabled, next.default, actor.id]);
        await audit(db, actor, ip, { entityId: 'platform', entityLabel: 'Platform', summary: 'Changed the platform language settings', before, after: next });
    });
    return overview();
}

/** `inherit: true` returns the company to following the platform. */
export async function saveCompany(actor, id, body, ip) {
    await withTransaction(async (db) => {
        const company = await findCompany(db, id, { lock: true });
        const platform = await platformSettings(db);
        const row = (await db.query('SELECT enabled_locales, default_locale, language_version FROM companies WHERE id = $1', [company.id])).rows[0];
        if (row.language_version !== body?.version) throw stale();
        const before = companyEffective(platform, row);
        const inherit = body.inherit === true;
        const next = inherit ? companyEffective(platform, null) : parse(body, platform.enabled);
        const stored = inherit ? [null, null] : [next.enabled, next.default];
        if (JSON.stringify([row.enabled_locales, row.default_locale]) === JSON.stringify(stored)) return;
        await db.query('UPDATE companies SET enabled_locales = $2, default_locale = $3, language_version = language_version + 1 WHERE id = $1', [company.id, ...stored]);
        await audit(db, actor, ip, {
            entityId: company.id, entityLabel: company.name, companyId: company.id,
            summary: inherit ? `Restored the default language settings of ${company.name}` : `Changed the language settings of ${company.name}`, before, after: next,
        });
    });
    return overview();
}
