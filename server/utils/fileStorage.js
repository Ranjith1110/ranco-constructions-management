import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env.js';
import { HttpError } from './httpError.js';

// Private filesystem storage for project files. Files are never served statically: every read goes through an
// authorised endpoint, the stored name is generated here (never taken from the client), and every path is checked to
// stay inside the storage root. The root must be backed up together with the database.

const ROOT = env.uploads.dir;

// extension -> expected content signature class and the MIME type we store and serve (never the client's claim).
const TYPES = Object.freeze({
    pdf: { sig: 'pdf', mime: 'application/pdf', inline: true },
    jpg: { sig: 'jpeg', mime: 'image/jpeg', inline: true },
    jpeg: { sig: 'jpeg', mime: 'image/jpeg', inline: true },
    png: { sig: 'png', mime: 'image/png', inline: true },
    webp: { sig: 'webp', mime: 'image/webp', inline: true },
    doc: { sig: 'ole', mime: 'application/msword', inline: false },
    xls: { sig: 'ole', mime: 'application/vnd.ms-excel', inline: false },
    docx: { sig: 'zip', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', inline: false },
    xlsx: { sig: 'zip', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', inline: false },
});
export const PHOTO_EXTENSIONS = Object.freeze(['jpg', 'jpeg', 'png', 'webp']);
export const DOCUMENT_EXTENSIONS = Object.freeze(Object.keys(TYPES));

const startsWith = (buffer, bytes, offset = 0) => bytes.every((byte, i) => buffer[offset + i] === byte);
const SIGNATURES = {
    pdf: (b) => startsWith(b, [0x25, 0x50, 0x44, 0x46, 0x2d]),
    jpeg: (b) => startsWith(b, [0xff, 0xd8, 0xff]),
    png: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    webp: (b) => startsWith(b, [0x52, 0x49, 0x46, 0x46]) && startsWith(b, [0x57, 0x45, 0x42, 0x50], 8),
    ole: (b) => startsWith(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
    zip: (b) => startsWith(b, [0x50, 0x4b, 0x03, 0x04]),
};

/** A display-safe original file name: no path, no control characters, bounded length. */
export function cleanFilename(name) {
    const base = String(name ?? '').replace(/\\/g, '/').split('/').pop();
    // eslint-disable-next-line no-control-regex
    const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(-200);
    return cleaned || 'file';
}

/**
 * Validates an uploaded file by extension AND content signature. Returns { ext, mime, inline, name }.
 * `allowed` is the extension allow-list for this kind of upload.
 */
export function inspectUpload(file, allowed) {
    if (!file?.buffer?.length) throw new HttpError(400, 'The selected file is empty');
    const name = cleanFilename(file.originalname);
    const ext = path.extname(name).slice(1).toLowerCase();
    const type = TYPES[ext];
    if (!type || !allowed.includes(ext)) throw new HttpError(400, `This file type is not allowed. Allowed: ${allowed.join(', ')}`, 'FILE_TYPE');
    if (!SIGNATURES[type.sig](file.buffer)) throw new HttpError(400, 'The file content does not match its type', 'FILE_CONTENT');
    return { ext, mime: type.mime, inline: type.inline, name, size: file.buffer.length };
}

export const isInlineMime = (mime) => Object.values(TYPES).some((type) => type.mime === mime && type.inline);

/** Resolves a storage key to an absolute path, refusing anything that would leave the storage root. */
export function resolveKey(key) {
    if (typeof key !== 'string' || !/^(projects\/\d+\/(documents|tracking|change-orders|subcontracts)|estimates\/\d+\/drawings|clients\/\d+\/documents|assets\/\d+\/(documents|maintenance)|company\/logo)\/[0-9a-f-]{36}\.[a-z0-9]{2,5}$/.test(key)) throw new HttpError(404, 'File not found');
    const full = path.resolve(ROOT, key);
    if (!full.startsWith(ROOT + path.sep)) throw new HttpError(404, 'File not found');
    return full;
}

/** Writes the file under a generated name and returns its storage key. */
export async function saveFile(projectId, kind, buffer, ext, scope = 'projects') {
    const key = `${scope}/${Number(projectId)}/${kind}/${randomUUID()}.${ext}`;
    const full = resolveKey(key);
    await fsp.mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
    await fsp.writeFile(full, buffer, { flag: 'wx', mode: 0o600 });
    return key;
}

/** Company logo files live under company/logo/. Replaced or removed logos are kept: issued documents may still point at them. */
export async function saveCompanyLogo(buffer, ext) {
    const key = `company/logo/${randomUUID()}.${ext}`;
    const full = resolveKey(key);
    await fsp.mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
    await fsp.writeFile(full, buffer, { flag: 'wx', mode: 0o600 });
    return key;
}

/** Best-effort removal of files written for a request that then failed. Never throws. */
export async function discardFiles(keys) {
    await Promise.all(keys.map((key) => fsp.unlink(resolveKey(key)).catch(() => {})));
}

export async function openFile(key) {
    const full = resolveKey(key);
    try {
        const stat = await fsp.stat(full);
        if (!stat.isFile()) throw new Error('not a file');
        return { stream: fs.createReadStream(full), size: stat.size };
    } catch {
        throw new HttpError(404, 'This file is no longer available', 'FILE_MISSING');
    }
}
