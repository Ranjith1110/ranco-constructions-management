import zlib from 'node:zlib';
import { HttpError } from './httpError.js';

// Company logo validation and PDF preparation without an image library. The file is decoded for real (not just its
// extension or first bytes), so a truncated, corrupt or renamed file is refused, and the same decoded data is what the
// PDF writer embeds. Supported: non-interlaced 8-bit PNG (any colour type, transparency kept) and baseline/progressive
// JPEG (grey or RGB). WebP is not accepted because the PDF writer cannot embed it without a new dependency.

export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const LOGO_MAX_DIMENSION = 4000;
export const LOGO_MIN_DIMENSION = 32;
export const LOGO_EXTENSIONS = Object.freeze(['png', 'jpg', 'jpeg']);

const bad = (message) => new HttpError(400, message, 'LOGO_INVALID');

const CRC = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
    return table;
})();
const crc32 = (buffer) => { let c = 0xffffffff; for (const byte of buffer) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function decodePng(buffer) {
    if (buffer.length < 33 || !buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) throw bad('This is not a valid PNG image');
    let offset = 8; let header = null; let palette = null; let trns = null; let ended = false; const data = [];
    while (offset + 12 <= buffer.length) {
        const length = buffer.readUInt32BE(offset);
        const type = buffer.toString('latin1', offset + 4, offset + 8);
        if (length > buffer.length || offset + 12 + length > buffer.length) throw bad('The PNG image is truncated or corrupt');
        const body = buffer.subarray(offset + 8, offset + 8 + length);
        if (crc32(buffer.subarray(offset + 4, offset + 8 + length)) !== buffer.readUInt32BE(offset + 8 + length)) throw bad('The PNG image is corrupt');
        if (type === 'IHDR') header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], colorType: body[9], interlace: body[12] };
        else if (type === 'PLTE') palette = body;
        else if (type === 'tRNS') trns = body;
        else if (type === 'IDAT') data.push(body);
        else if (type === 'IEND') { ended = true; break; }
        offset += 12 + length;
    }
    if (!header || !ended || !data.length) throw bad('The PNG image is incomplete or corrupt');
    const { width, height, depth, colorType, interlace } = header;
    if (!CHANNELS[colorType]) throw bad('This PNG colour type is not supported');
    if (depth !== 8) throw bad('Save the PNG as an 8-bit image (16-bit and indexed low-depth PNGs are not supported)');
    if (interlace !== 0) throw bad('Save the PNG without interlacing');
    if (colorType === 3 && !palette) throw bad('The PNG palette is missing');
    if (width < LOGO_MIN_DIMENSION || height < LOGO_MIN_DIMENSION) throw bad(`The logo must be at least ${LOGO_MIN_DIMENSION} x ${LOGO_MIN_DIMENSION} pixels`);
    if (width > LOGO_MAX_DIMENSION || height > LOGO_MAX_DIMENSION) throw bad(`The logo must be at most ${LOGO_MAX_DIMENSION} x ${LOGO_MAX_DIMENSION} pixels`);
    const channels = CHANNELS[colorType];
    const stride = width * channels;
    let raw;
    try { raw = zlib.inflateSync(Buffer.concat(data), { maxOutputLength: (stride + 1) * height + 16 }); } catch { throw bad('The PNG image data is corrupt'); }
    if (raw.length !== (stride + 1) * height) throw bad('The PNG image data is corrupt');
    const pixels = Buffer.alloc(stride * height);
    for (let y = 0; y < height; y += 1) {
        const filter = raw[y * (stride + 1)];
        const src = y * (stride + 1) + 1; const dst = y * stride; const up = dst - stride;
        for (let x = 0; x < stride; x += 1) {
            const a = x >= channels ? pixels[dst + x - channels] : 0;
            const b = y > 0 ? pixels[up + x] : 0;
            const c = x >= channels && y > 0 ? pixels[up + x - channels] : 0;
            let value = raw[src + x];
            if (filter === 1) value += a; else if (filter === 2) value += b; else if (filter === 3) value += (a + b) >> 1;
            else if (filter === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; } else if (filter !== 0) throw bad('The PNG image data is corrupt');
            pixels[dst + x] = value & 0xff;
        }
    }
    const rgb = Buffer.alloc(width * height * 3);
    const hasAlpha = colorType === 4 || colorType === 6 || (colorType === 3 && trns);
    const alpha = hasAlpha ? Buffer.alloc(width * height) : null;
    for (let i = 0; i < width * height; i += 1) {
        const p = i * channels;
        if (colorType === 0 || colorType === 4) { rgb[i * 3] = pixels[p]; rgb[i * 3 + 1] = pixels[p]; rgb[i * 3 + 2] = pixels[p]; if (alpha) alpha[i] = pixels[p + 1]; }
        else if (colorType === 2 || colorType === 6) { rgb[i * 3] = pixels[p]; rgb[i * 3 + 1] = pixels[p + 1]; rgb[i * 3 + 2] = pixels[p + 2]; if (alpha) alpha[i] = pixels[p + 3]; }
        else { const idx = pixels[p]; if (idx * 3 + 2 >= palette.length) throw bad('The PNG palette is invalid'); rgb[i * 3] = palette[idx * 3]; rgb[i * 3 + 1] = palette[idx * 3 + 1]; rgb[i * 3 + 2] = palette[idx * 3 + 2]; if (alpha) alpha[i] = idx < trns.length ? trns[idx] : 255; }
    }
    return { width, height, rgb: zlib.deflateSync(rgb), alpha: alpha ? zlib.deflateSync(alpha) : null };
}

function decodeJpeg(buffer) {
    if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) throw bad('This is not a valid JPEG image');
    let offset = 2; let frame = null;
    while (offset + 4 <= buffer.length) {
        if (buffer[offset] !== 0xff) throw bad('The JPEG image is corrupt');
        const marker = buffer[offset + 1];
        if (marker === 0xff) { offset += 1; continue; }
        if (marker === 0xd9) break;
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { offset += 2; continue; }
        const length = buffer.readUInt16BE(offset + 2);
        if (length < 2 || offset + 2 + length > buffer.length) throw bad('The JPEG image is truncated or corrupt');
        if ([0xc0, 0xc1, 0xc2].includes(marker)) frame = { depth: buffer[offset + 4], height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7), components: buffer[offset + 9] };
        else if ([0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) throw bad('This JPEG encoding is not supported');
        if (marker === 0xda) {
            // Entropy-coded data follows; the image must end with an EOI marker.
            const tail = buffer.lastIndexOf(Buffer.from([0xff, 0xd9]));
            if (tail < offset) throw bad('The JPEG image is truncated or corrupt');
            break;
        }
        offset += 2 + length;
    }
    if (!frame || frame.depth !== 8) throw bad('The JPEG image is corrupt or not 8-bit');
    if (![1, 3].includes(frame.components)) throw bad('CMYK JPEG logos are not supported; export as RGB');
    if (frame.width < LOGO_MIN_DIMENSION || frame.height < LOGO_MIN_DIMENSION) throw bad(`The logo must be at least ${LOGO_MIN_DIMENSION} x ${LOGO_MIN_DIMENSION} pixels`);
    if (frame.width > LOGO_MAX_DIMENSION || frame.height > LOGO_MAX_DIMENSION) throw bad(`The logo must be at most ${LOGO_MAX_DIMENSION} x ${LOGO_MAX_DIMENSION} pixels`);
    const end = buffer.lastIndexOf(Buffer.from([0xff, 0xd9]));
    return { width: frame.width, height: frame.height, jpeg: buffer.subarray(0, end + 2), components: frame.components };
}

/** Validates an uploaded logo by decoding it. Returns { ext, mime, width, height }. */
export function inspectLogo(file) {
    if (!file?.buffer?.length) throw bad('The selected file is empty');
    if (file.buffer.length > LOGO_MAX_BYTES) throw new HttpError(413, `The logo must be smaller than ${LOGO_MAX_BYTES / 1024 / 1024} MB`, 'FILE_TOO_LARGE');
    const isPng = file.buffer[0] === 0x89 && file.buffer[1] === 0x50;
    const isJpeg = file.buffer[0] === 0xff && file.buffer[1] === 0xd8;
    if (!isPng && !isJpeg) throw bad('Upload a PNG or JPEG image. WebP, SVG and other formats are not supported.');
    const name = String(file.originalname ?? '').toLowerCase();
    const ext = name.includes('.') ? name.split('.').pop() : '';
    if (ext && !LOGO_EXTENSIONS.includes(ext)) throw bad('The file extension must be .png, .jpg or .jpeg');
    if ((isPng && ext && ext !== 'png') || (isJpeg && ext && ext === 'png')) throw bad('The file content does not match its extension');
    const image = isPng ? decodePng(file.buffer) : decodeJpeg(file.buffer);
    return { ext: isPng ? 'png' : 'jpg', mime: isPng ? 'image/png' : 'image/jpeg', width: image.width, height: image.height };
}

/** Decodes a stored logo into the form the PDF writer embeds. */
export function prepareLogoForPdf(buffer, mime) {
    return mime === 'image/png' ? { kind: 'png', ...decodePng(buffer) } : { kind: 'jpeg', ...decodeJpeg(buffer) };
}
