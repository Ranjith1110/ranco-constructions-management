import { tr } from '../../i18n';
// Geometry and export for the logo cropper. Crop rectangles are in the source image's own pixels.
export const MIN_SIDE = 32; // the server's smallest accepted logo side
const MAX_SIDE = 4000;
const MAX_BYTES = 2 * 1024 * 1024;

const clamp = (value, low, high) => Math.min(Math.max(value, low), high);
export const fullCrop = ({ width, height }) => ({ x: 0, y: 0, width, height });
export const isFullCrop = (crop, size) => crop.x < 0.5 && crop.y < 0.5 && crop.width > size.width - 1 && crop.height > size.height - 1;

export const moveCrop = (crop, dx, dy, size) => ({ ...crop, x: clamp(crop.x + dx, 0, size.width - crop.width), y: clamp(crop.y + dy, 0, size.height - crop.height) });

/** Drags one corner ('nw', 'ne', 'sw', 'se'); the opposite corner stays where it is. */
export const resizeCrop = (crop, corner, dx, dy, size) => {
    const minW = Math.min(MIN_SIDE, size.width);
    const minH = Math.min(MIN_SIDE, size.height);
    let left = crop.x;
    let top = crop.y;
    let right = crop.x + crop.width;
    let bottom = crop.y + crop.height;
    if (corner.includes('w')) left = clamp(left + dx, 0, right - minW); else right = clamp(right + dx, left + minW, size.width);
    if (corner.includes('n')) top = clamp(top + dy, 0, bottom - minH); else bottom = clamp(bottom + dy, top + minH, size.height);
    return { x: left, y: top, width: right - left, height: bottom - top };
};

export const drawCrop = (canvas, image, crop, width, height) => {
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
};

const toBlob = (canvas, type) => new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(tr('superAdmin:logoCrop.theImageCouldNotBe')))), type, 0.95));
const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/**
 * The file to upload. An uncropped image is sent exactly as chosen. A crop is re-encoded in the same format (a browser that
 * cannot write WebP produces PNG, which also keeps transparency) and is only scaled down when it exceeds the server limits.
 */
export async function croppedFile(file, image, crop, size) {
    if (isFullCrop(crop, size) && size.width <= MAX_SIDE && size.height <= MAX_SIDE) return file;
    const canvas = document.createElement('canvas');
    let scale = Math.min(1, MAX_SIDE / Math.max(crop.width, crop.height));
    for (;;) {
        const width = Math.max(MIN_SIDE, Math.round(crop.width * scale));
        const height = Math.max(MIN_SIDE, Math.round(crop.height * scale));
        drawCrop(canvas, image, crop, width, height);
        const blob = await toBlob(canvas, file.type);
        if (blob.size <= MAX_BYTES) {
            const name = `${file.name.replace(/\.[^.]*$/, '') || 'logo'}.${EXTENSIONS[blob.type]}`;
            return new File([blob], name, { type: blob.type });
        }
        if (Math.min(width, height) <= MIN_SIDE) throw new Error(tr('superAdmin:logoCrop.theCroppedImageIsStill'));
        scale *= 0.85;
    }
}
