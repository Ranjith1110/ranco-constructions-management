import { MAX_PHOTO_BYTES } from './projectConstants';
import { formatBytes } from './projectFormat';
import { tr } from '../../../i18n';

const PHOTO_PATTERN = /\.(jpe?g|png|webp)$/i;

/** Returns an error message for a photo the server would refuse, or ''. */
export const photoProblem = (file) => {
    if (!PHOTO_PATTERN.test(file.name)) return tr('common:more.tc4537e48', { name: file.name });
    if (file.size === 0) return tr('common:more.t3ffbf2f7', { name: file.name });
    if (file.size > MAX_PHOTO_BYTES) return `${file.name}: larger than ${formatBytes(MAX_PHOTO_BYTES)}`;
    return '';
};

