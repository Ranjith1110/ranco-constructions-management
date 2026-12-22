import { MAX_PHOTO_BYTES } from './projectConstants';
import { formatBytes } from './projectFormat';

const PHOTO_PATTERN = /\.(jpe?g|png|webp)$/i;

/** Returns an error message for a photo the server would refuse, or ''. */
export const photoProblem = (file) => {
    if (!PHOTO_PATTERN.test(file.name)) return `${file.name}: only JPG, PNG or WebP photos are allowed`;
    if (file.size === 0) return `${file.name}: the file is empty`;
    if (file.size > MAX_PHOTO_BYTES) return `${file.name}: larger than ${formatBytes(MAX_PHOTO_BYTES)}`;
    return '';
};

