import { HttpError } from './httpError.js';

// Small helpers shared by the Phase 2 controllers (same behaviour as the ones in projectController.js).
export const handler = (work) => (req, res, next) => work(req, res).catch(next);
export const ip = (req) => req.ip;
export const num = (value) => Number(value);

export const queryText = (value, label, max = 100) => {
    if (value === undefined || value === '') return undefined;
    if (typeof value !== 'string') throw new HttpError(400, `${label} is not valid`);
    const text = value.trim();
    if (text.length > max) throw new HttpError(400, `${label} is too long`);
    return text || undefined;
};
export const queryId = (value, label) => {
    const text = queryText(value, label, 12);
    if (text === undefined) return undefined;
    if (!/^\d+$/.test(text) || Number(text) < 1 || Number(text) > 2147483647) throw new HttpError(400, `${label} is not valid`);
    return Number(text);
};
export const queryDate = (value, label) => {
    const text = queryText(value, label, 10);
    if (text === undefined) return undefined;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(`${text}T00:00:00Z`))) throw new HttpError(400, `${label} must be a date (YYYY-MM-DD)`);
    return text;
};
/** Query object with only the allowed keys, each as trimmed text. */
export const pickQuery = (query, keys) => Object.fromEntries(keys.map((k) => [k, queryText(query[k], k)]).filter(([, value]) => value !== undefined));

export function sendFile(res, file, { download } = {}) {
    const inline = file.inline && !download;
    const encoded = encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Length', file.size);
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="download"; filename*=UTF-8''${encoded}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    file.stream.on('error', () => res.destroy());
    file.stream.pipe(res);
}

export function sendBuffer(res, buffer, mime, filename) {
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(buffer);
}
