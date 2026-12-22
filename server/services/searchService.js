import pool from '../config/db.js';
import { isRefused } from '../config/permissionCatalog.js';
import { SEARCH_ENTITIES } from '../config/searchRegistry.js';
import { HttpError } from '../utils/httpError.js';

export const MIN_LENGTH = 2;
export const MAX_LENGTH = 80;
const PER_GROUP = 5;
const PAGE = 20;
const HISTORY_MAX = 20;

/** The entities this person may search right now: role, the module's own read rule, and any administrator restriction. */
export const searchable = (user) => SEARCH_ENTITIES.filter((e) => e.roles.includes(user.role) && (!e.allow || e.allow(user)) && !isRefused(user.refused, e.permission));

const escapeLike = (text) => text.replace(/[\\%_]/g, '\\$&');
const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

function build(entity, user, { text, ids }) {
    const params = [];
    const p = (value) => { params.push(value); return `$${params.length}`; };
    const where = [entity.where, entity.scope ? entity.scope(user, p) : 'TRUE'];
    let rank = '0';
    if (ids) where.push(`${entity.id} = ANY(${p(ids)}::int[])`);
    if (text) {
        const contains = p(`%${escapeLike(text)}%`);
        const prefix = p(`${escapeLike(text)}%`);
        const exact = p(text.toLowerCase());
        where.push(`(${entity.fields.map((f) => `${f} ILIKE ${contains}`).join(' OR ')})`);
        rank = `CASE WHEN lower(${entity.title}) = ${exact} THEN 0 WHEN ${entity.title} ILIKE ${prefix} THEN 1 WHEN ${entity.title} ILIKE ${contains} THEN 2 ELSE 3 END`;
    }
    const sql = `SELECT ${entity.id} AS id, ${entity.ref ?? 'NULL::int'} AS ref, ${entity.title} AS title, ${entity.subtitle} AS subtitle, ${entity.status} AS status, ${rank} AS rank
        FROM ${entity.from} WHERE ${where.join(' AND ')}`;
    return { sql, params };
}

const present = (entity, row) => ({
    type: entity.type, category: entity.label, id: Number(row.id), title: row.title, subtitle: row.subtitle || null, status: row.status || null,
    path: entity.path.replace('{id}', row.id).replace('{ref}', row.ref).replace('{q}', encodeURIComponent(row.title ?? '')),
});

export async function search(user, query = {}) {
    if (query.q !== undefined && typeof query.q !== 'string') throw new HttpError(400, 'The search text is not valid');
    const text = clean(query.q);
    if (text.length > MAX_LENGTH) throw new HttpError(400, `Search text can be at most ${MAX_LENGTH} characters`);
    const allowed = searchable(user);
    const category = query.category ? allowed.find((e) => e.type === query.category) : null;
    if (query.category && !category) throw new HttpError(400, 'Unknown search category');
    const categories = allowed.map((e) => ({ type: e.type, label: e.label }));
    if (text.length < MIN_LENGTH) return { query: text, groups: [], categories, min_length: MIN_LENGTH };

    const limit = category ? Math.min(Math.max(Number.parseInt(query.limit, 10) || PAGE, 1), 50) : PER_GROUP;
    const page = category ? Math.min(Math.max(Number.parseInt(query.page, 10) || 1, 1), 100) : 1;
    // One query per record type (a fixed number, never one per result). One extra row tells whether there is more.
    const groups = await Promise.all((category ? [category] : allowed).map(async (entity) => {
        const { sql, params } = build(entity, user, { text });
        const { rows } = await pool.query(`${sql} ORDER BY rank, lower(${entity.title}), ${entity.id} LIMIT ${limit + 1} OFFSET ${(page - 1) * limit}`, params);
        return { type: entity.type, label: entity.label, best: rows[0]?.rank ?? 9, results: rows.slice(0, limit).map((r) => present(entity, r)), has_more: rows.length > limit, page };
    }));
    return { query: text, categories, min_length: MIN_LENGTH, groups: groups.filter((g) => g.results.length).sort((a, b) => a.best - b.best).map((g) => ({ ...g, best: undefined })) };
}

/** Records by id, only those the person can see now. */
async function visible(user, type, ids) {
    const entity = searchable(user).find((e) => e.type === type);
    if (!entity) return new Map();
    const { sql, params } = build(entity, user, { ids });
    const { rows } = await pool.query(sql, params);
    return new Map(rows.map((r) => [Number(r.id), present(entity, r)]));
}

/** Recent searches, newest first. Records the person can no longer see are left out. */
export async function history(user) {
    const { rows } = await pool.query('SELECT id, kind, entity_type, entity_id, query_text FROM search_history WHERE user_id = $1 ORDER BY used_at DESC, id DESC LIMIT $2', [user.id, HISTORY_MAX]);
    const byType = new Map();
    for (const r of rows) if (r.kind === 'record') byType.set(r.entity_type, [...(byType.get(r.entity_type) ?? []), r.entity_id]);
    const found = new Map(await Promise.all([...byType].map(async ([type, ids]) => [type, await visible(user, type, ids)])));
    return { items: rows.map((r) => {
        if (r.kind === 'query') return { id: Number(r.id), kind: 'query', query: r.query_text };
        const record = found.get(r.entity_type)?.get(r.entity_id);
        return record ? { id: Number(r.id), kind: 'record', record } : null;
    }).filter(Boolean) };
}

export async function remember(user, body) {
    const kind = body?.kind;
    let row;
    if (kind === 'query') {
        const text = clean(body.query);
        if (text.length < MIN_LENGTH || text.length > MAX_LENGTH) throw new HttpError(400, `A search is ${MIN_LENGTH} to ${MAX_LENGTH} characters`);
        row = { key: text.toLowerCase(), type: null, id: null, text };
    } else if (kind === 'record') {
        const id = Number(body.id);
        if (!Number.isInteger(id) || id < 1) throw new HttpError(400, 'The record is not valid');
        // Only a record the person can open is remembered; its title and link are always read from the database.
        if (!(await visible(user, body.type, [id])).has(id)) throw new HttpError(404, 'Record not found');
        row = { key: `${body.type}:${id}`, type: body.type, id, text: null };
    } else throw new HttpError(400, 'kind must be query or record');
    await pool.query(`INSERT INTO search_history (user_id, kind, item_key, entity_type, entity_id, query_text) VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (user_id, kind, item_key) DO UPDATE SET used_at = clock_timestamp(), query_text = EXCLUDED.query_text`, [user.id, kind, row.key, row.type, row.id, row.text]);
    await pool.query('DELETE FROM search_history WHERE user_id = $1 AND id NOT IN (SELECT id FROM search_history WHERE user_id = $1 ORDER BY used_at DESC, id DESC LIMIT $2)', [user.id, HISTORY_MAX]);
}

export async function forget(user, id) {
    const r = await pool.query('DELETE FROM search_history WHERE id = $1 AND user_id = $2', [id, user.id]);
    if (!r.rowCount) throw new HttpError(404, 'Search not found');
}
export const clearHistory = (user) => pool.query('DELETE FROM search_history WHERE user_id = $1', [user.id]);
