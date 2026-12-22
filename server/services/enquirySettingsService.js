import crypto from 'node:crypto';
import pool from '../config/db.js';
import { HttpError } from '../utils/httpError.js';
import * as authModel from '../models/authModel.js';

// Settings of the public web enquiry form. Staff read them; admin and project manager change them (the same people who may
// create clients). The public page only ever sees the heading, the on/off state and whether its link is valid.

const MANAGERS = ['admin', 'project_manager'];
const HEADING_MAX = 120;

const view = (row) => ({
    enabled: row.enabled,
    heading: row.heading ?? '',
    key_protected: Boolean(row.link_key),
    // The key is a share token that is part of the public URL, so staff need it to rebuild the link.
    link_key: row.link_key ?? null,
    link_key_generated_at: row.link_key_generated_at,
});

const load = async (db = pool) => (await db.query('SELECT * FROM web_enquiry_settings WHERE id = 1')).rows[0];

export async function getSettings() {
    return view(await load());
}

function requireManager(user) {
    if (!MANAGERS.includes(user.role)) throw new HttpError(403, 'Only an admin or project manager can change the web enquiry form');
}

export async function updateSettings(user, body) {
    requireManager(user);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Request body must be a JSON object');
    const sets = [];
    const params = [];
    if (Object.hasOwn(body, 'enabled')) {
        if (typeof body.enabled !== 'boolean') throw new HttpError(400, 'Enabled must be true or false');
        params.push(body.enabled);
        sets.push(`enabled = $${params.length}`);
    }
    if (Object.hasOwn(body, 'heading')) {
        if (body.heading !== null && typeof body.heading !== 'string') throw new HttpError(400, 'Heading must be text');
        const heading = (body.heading ?? '').trim();
        if (heading.length > HEADING_MAX) throw new HttpError(400, `Heading must be at most ${HEADING_MAX} characters`);
        params.push(heading || null);
        sets.push(`heading = $${params.length}`);
    }
    if (!sets.length) throw new HttpError(400, 'Nothing to update');
    params.push(user.id);
    await pool.query(`UPDATE web_enquiry_settings SET ${sets.join(', ')}, updated_by = $${params.length}, updated_at = clock_timestamp() WHERE id = 1`, params);
    await authModel.recordAudit(pool, { event: 'web_enquiry_settings_changed', actorId: user.id, targetId: null, detail: { fields: Object.keys(body) } });
    return getSettings();
}

/** Issues a new secret link key. Every earlier link (including the original key-less one) stops working. */
export async function regenerateLink(user) {
    requireManager(user);
    const key = crypto.randomBytes(24).toString('base64url');
    await pool.query('UPDATE web_enquiry_settings SET link_key = $1, link_key_generated_at = clock_timestamp(), updated_by = $2, updated_at = clock_timestamp() WHERE id = 1', [key, user.id]);
    await authModel.recordAudit(pool, { event: 'web_enquiry_link_regenerated', actorId: user.id, targetId: null, detail: {} });
    return getSettings();
}

const sameKey = (a, b) => {
    const x = Buffer.from(String(a ?? ''));
    const y = Buffer.from(String(b ?? ''));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** What the public page may know. `valid` is false when the link key is wrong or missing for a protected form. */
export async function publicConfig(key) {
    const row = await load();
    const valid = !row.link_key || sameKey(key, row.link_key);
    return { valid, enabled: valid && row.enabled, heading: valid ? row.heading ?? null : null };
}

/** Throws when a public submission must not be accepted. The reply is deliberately generic. */
export async function assertAcceptingEnquiries(key) {
    const config = await publicConfig(key);
    if (!config.valid) throw new HttpError(403, 'This enquiry link is no longer active.', 'ENQUIRY_LINK_INVALID');
    if (!config.enabled) throw new HttpError(403, 'This enquiry form is not accepting submissions right now.', 'ENQUIRY_FORM_DISABLED');
}
