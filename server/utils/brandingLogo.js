// Dashboard logos. PNG and JPEG are fully decoded by the existing validator. WebP (never embedded in PDFs) is checked
// structurally: container length, chunk layout and dimensions. SVG is refused: there is no sanitiser for it.
import { inspectLogo, LOGO_MAX_BYTES, LOGO_MAX_DIMENSION, LOGO_MIN_DIMENSION } from './logoImage.js';
import { HttpError } from './httpError.js';

const bad = (message) => new HttpError(400, message, 'LOGO_INVALID');

function inspectWebp(buffer) {
    const corrupt = () => bad('The WebP image is truncated or corrupt');
    if (buffer.length < 30 || buffer.readUInt32LE(4) + 8 !== buffer.length) throw corrupt();
    let offset = 12;
    let size = null;
    let picture = false;
    while (offset + 8 <= buffer.length) {
        const type = buffer.toString('latin1', offset, offset + 4);
        const length = buffer.readUInt32LE(offset + 4);
        if (offset + 8 + length > buffer.length) throw corrupt();
        const body = buffer.subarray(offset + 8, offset + 8 + length);
        if (type === 'VP8X' && length >= 10) size = [body.readUIntLE(4, 3) + 1, body.readUIntLE(7, 3) + 1];
        else if (type === 'VP8 ' && length >= 10 && body.readUIntBE(3, 3) === 0x9d012a) {
            picture = true;
            size ??= [body.readUInt16LE(6) & 0x3fff, body.readUInt16LE(8) & 0x3fff];
        } else if (type === 'VP8L' && length >= 5 && body[0] === 0x2f) {
            picture = true;
            const bits = body.readUInt32LE(1);
            size ??= [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
        } else if (type === 'ANMF') throw bad('Animated images are not supported');
        offset += 8 + length + (length % 2);
    }
    if (!size || !picture) throw corrupt();
    const [width, height] = size;
    if (width < LOGO_MIN_DIMENSION || height < LOGO_MIN_DIMENSION) throw bad(`The logo must be at least ${LOGO_MIN_DIMENSION} x ${LOGO_MIN_DIMENSION} pixels`);
    if (width > LOGO_MAX_DIMENSION || height > LOGO_MAX_DIMENSION) throw bad(`The logo must be at most ${LOGO_MAX_DIMENSION} x ${LOGO_MAX_DIMENSION} pixels`);
    return { ext: 'webp', mime: 'image/webp', width, height };
}

/** Validates an uploaded dashboard logo. Returns { ext, mime, width, height }. */
export function inspectBrandingLogo(file) {
    const buffer = file?.buffer;
    if (!buffer?.length) throw bad('The selected file is empty');
    if (buffer.length > LOGO_MAX_BYTES) throw new HttpError(413, `The logo must be smaller than ${LOGO_MAX_BYTES / 1024 / 1024} MB`, 'FILE_TOO_LARGE');
    const extension = String(file.originalname ?? '').toLowerCase().split('.').pop();
    if (buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') {
        if (extension !== 'webp') throw bad('The file content does not match its extension');
        return inspectWebp(buffer);
    }
    if (!(buffer[0] === 0x89 && buffer[1] === 0x50) && !(buffer[0] === 0xff && buffer[1] === 0xd8)) throw bad('Upload a PNG, JPEG or WebP image. SVG and other formats are not supported.');
    return inspectLogo(file);
}
