import pool from '../config/db.js';
import { CONTRAST_PAIRS, STATUS_PAIRS, THEME_MODES, THEME_TOKENS, TINT } from '../config/themeTokens.js';
import { record } from './auditService.js';
import { inspectBrandingLogo } from '../utils/brandingLogo.js';
import { discardFiles, openFile, saveCompanyLogo } from '../utils/fileStorage.js';
import { HttpError } from '../utils/httpError.js';
import { contrastProblems, paletteCss, parseOverrides, safeOverrides } from '../utils/themeColors.js';
import { withTransaction } from '../utils/transaction.js';

// Company branding: one published configuration per company. Ordinary users never name a company: what they get is
// resolved from their own account. Only the Super Admin routes take a company id.

const MODES = ['light', 'dark', 'logo', 'all'];
const EMPTY = { light: {}, dark: {}, logo_key: null, logo_mime: null, version: 0, updated_at: null, updated_by: null };

const read = async (db, companyId, lock = false) => (await db.query(
    `SELECT b.light, b.dark, b.logo_key, b.logo_mime, b.version, b.updated_at, u.name AS updated_by
       FROM company_branding b LEFT JOIN users u ON u.id = b.updated_by WHERE b.company_id = $1${lock ? ' FOR UPDATE OF b' : ''}`, [companyId]
)).rows[0] ?? EMPTY;

const clean = (row) => ({ light: safeOverrides(row.light, 'light'), dark: safeOverrides(row.dark, 'dark') });
const isCustom = (row) => Boolean(row.logo_key) || THEME_MODES.some((mode) => Object.keys(clean(row)[mode]).length);

const companyId = (value) => {
    if (!/^[1-9]\d{0,8}$/.test(String(value))) throw new HttpError(400, 'Choose a valid company');
    return Number(value);
};

export async function findCompany(db, id, { lock = false } = {}) {
    const row = (await db.query(`SELECT id, name, code, status, data_access FROM companies WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [companyId(id)])).rows[0];
    if (!row) throw new HttpError(404, 'Company not found');
    return row;
}

/** Every company, for the Super Admin's selector. */
export async function listCompanies() {
    const { rows } = await pool.query(
        `SELECT c.id, c.name, c.code, c.status, c.data_access, b.light, b.dark, b.logo_key, b.version, (p.company_id IS NOT NULL) AS permissions_customized,
                (SELECT count(*)::int FROM users u WHERE u.company_id = c.id AND u.deleted_at IS NULL) AS users
           FROM companies c LEFT JOIN company_branding b ON b.company_id = c.id
           LEFT JOIN company_permission_configs p ON p.company_id = c.id ORDER BY lower(c.name)`
    );
    return {
        companies: rows.map(({ light, dark, logo_key: key, version, ...c }) => ({ ...c, has_logo: Boolean(key), customized: isCustom({ light, dark, logo_key: key }), version: version ?? 0 })),
    };
}

export async function createCompany(actor, body, ip) {
    const name = typeof body?.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
    if (name.length < 2 || name.length > 200) throw new HttpError(400, 'Enter a company name of 2 to 200 characters');
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'company';
    try {
        return await withTransaction(async (db) => {
            const taken = new Set((await db.query('SELECT code FROM companies WHERE code = $1 OR code LIKE $2', [base, `${base}-%`])).rows.map((r) => r.code));
            let code = base;
            for (let n = 2; taken.has(code); n += 1) code = `${base}-${n}`;
            const company = (await db.query('INSERT INTO companies (name, code, created_by) VALUES ($1, $2, $3) RETURNING id, name, code, status, data_access', [name, code, actor.id])).rows[0];
            await record(db, { module: 'theme', action: 'created', entityType: 'theme', entityId: company.id, entityLabel: company.name, summary: `Added company ${company.name}`, metadata: { company_id: company.id }, actor, ip });
            return { company };
        });
    } catch (error) {
        if (error.code === '23505') throw new HttpError(409, 'A company with this name already exists', 'COMPANY_EXISTS');
        throw error;
    }
}

const editorView = (company, row) => ({
    company, version: row.version, has_logo: Boolean(row.logo_key), customized: isCustom(row),
    updated_at: row.version ? row.updated_at : null, updated_by: row.version ? row.updated_by ?? null : null,
    ...clean(row),
});

/** What a company without branding of its own gets: the token catalogue with its default colours. Read-only. */
export const defaults = () => ({ tokens: THEME_TOKENS, tint: TINT, contrast_pairs: CONTRAST_PAIRS, status_pairs: STATUS_PAIRS });

/** One company's configuration plus the token catalogue and rules the editor needs. */
export async function editor(id) {
    const company = await findCompany(pool, id);
    return { ...editorView(company, await read(pool, company.id)), ...defaults() };
}

const flat = (row) => ({
    ...Object.fromEntries(THEME_MODES.flatMap((mode) => THEME_TOKENS.map((t) => [`${mode}.${t.key}`, clean(row)[mode][t.key] ?? t[mode].default]))),
    logo: row.logo_key ? row.logo_key.split('/').pop() : 'default',
});

// Applies a change to one company's row, under a lock, with the optimistic version check and the audit record.
async function store(actor, id, expected, change, ip, verb) {
    if (!Number.isInteger(expected)) throw new HttpError(400, 'version is required');
    return withTransaction(async (db) => {
        // The company row is the lock: it exists even before the company has any branding.
        const company = await findCompany(db, id, { lock: true });
        const row = await read(db, company.id);
        if (row.version !== expected) throw new HttpError(409, 'This branding was changed elsewhere. Reload and try again.', 'STALE_BRANDING');
        const next = { ...row, ...change(row) };
        const [before, after] = [flat(row), flat(next)];
        if (JSON.stringify(before) === JSON.stringify(after)) return editorView(company, row);
        await db.query(
            `INSERT INTO company_branding (company_id, light, dark, logo_key, logo_mime, version, updated_by)
             VALUES ($1, $2, $3, $4, $5, 1, $6)
             ON CONFLICT (company_id) DO UPDATE SET light = $2, dark = $3, logo_key = $4, logo_mime = $5,
                 version = company_branding.version + 1, updated_by = $6, updated_at = clock_timestamp()`,
            [company.id, JSON.stringify(clean(next).light), JSON.stringify(clean(next).dark), next.logo_key, next.logo_mime, actor.id]
        );
        const parts = [
            before.logo !== after.logo && 'logo',
            ...THEME_MODES.map((mode) => Object.keys(before).some((k) => k.startsWith(`${mode}.`) && before[k] !== after[k]) && `${mode} theme`),
        ].filter(Boolean);
        await record(db, {
            module: 'theme', action: row.version ? 'updated' : 'created', entityType: 'theme', entityId: company.id, entityLabel: company.name,
            summary: `${verb} ${parts.join(', ')} of ${company.name}`, before, after, metadata: { company_id: company.id }, actor, ip,
        });
        return editorView(company, await read(db, company.id));
    });
}

/** Publishes colours, and optionally a new logo or the return to the default logo, as one change. */
export async function save(actor, id, body, file, ip) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Nothing to save');
    if (JSON.stringify(body).length > 8000) throw new HttpError(413, 'The palette payload is too large');
    if (Object.keys(body).some((key) => !['version', 'light', 'dark', 'remove_logo'].includes(key))) throw new HttpError(400, 'Unknown property in the branding');
    const colours = { light: parseOverrides(body.light, 'light'), dark: parseOverrides(body.dark, 'dark') };
    const problems = THEME_MODES.flatMap((mode) => contrastProblems(colours[mode], mode));
    if (problems.length) {
        const list = problems.slice(0, 6).map((p) => `${p.mode} theme: ${p.label} is ${p.ratio}:1 (needs ${p.min}:1)`);
        throw new HttpError(422, `These colours would be hard to read. ${list.join('; ')}${problems.length > 6 ? `; and ${problems.length - 6} more` : ''}.`, 'LOW_CONTRAST');
    }
    if (body.remove_logo !== undefined && typeof body.remove_logo !== 'boolean') throw new HttpError(400, 'remove_logo must be true or false');
    await findCompany(pool, id);
    const info = file ? inspectBrandingLogo(file) : null;
    const key = info ? await saveCompanyLogo(file.buffer, info.ext) : null;
    try {
        const result = await store(actor, id, body.version, () => ({
            ...colours,
            ...(key ? { logo_key: key, logo_mime: info.mime } : body.remove_logo ? { logo_key: null, logo_mime: null } : {}),
        }), ip, 'Published');
        return result;
    } catch (error) {
        if (key) await discardFiles([key]);
        throw error;
    }
}

/** Returns one theme, the logo, or everything of ONE company to the Ranco defaults. */
export function reset(actor, id, body, ip) {
    const mode = body?.mode;
    if (!MODES.includes(mode)) throw new HttpError(400, 'mode must be light, dark, logo or all');
    return store(actor, id, body.version, () => ({
        ...(mode === 'light' || mode === 'all' ? { light: {} } : {}),
        ...(mode === 'dark' || mode === 'all' ? { dark: {} } : {}),
        ...(mode === 'logo' || mode === 'all' ? { logo_key: null, logo_mime: null } : {}),
    }), ip, 'Reset');
}

async function logoFile(id) {
    const row = id ? await read(pool, id) : EMPTY;
    if (!row.logo_key) throw new HttpError(404, 'No custom logo', 'LOGO_DEFAULT');
    return { ...await openFile(row.logo_key), mime: row.logo_mime };
}

export async function companyLogo(id) {
    return logoFile((await findCompany(pool, id)).id);
}

/** The signed-in user's own branding. No company (the Super Admin) means the Ranco default. No editor details. */
export async function effective(user, since) {
    const own = user.brandingCompanyId ?? null;
    const row = own ? await read(pool, own) : EMPTY;
    const tag = `${own ?? 0}:${row.version}`;
    if (since === tag) return { tag, changed: false };
    return { tag, changed: true, css: paletteCss(clean(row)), values: clean(row), has_logo: Boolean(row.logo_key) };
}

export const effectiveLogo = (user) => logoFile(user.brandingCompanyId ?? null);
