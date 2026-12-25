import { tv } from '../../i18n/values';
// Display-only helper: renders ALL-CAPS enum values (e.g. 'SITE ENGINEER',
// 'BALANCE SHEET') in sentence case ("Balance sheet") without changing the underlying value.
const KEEP = new Set(['PDF', 'CSV', 'GST', 'ID', 'PO', 'POS', 'SC', 'CO', '3D', 'HR', 'UPI']);

export const toLabel = (value) => tv(sentenceCase(value));

const sentenceCase = (value) => {
    if (typeof value !== 'string' || value !== value.toUpperCase() || !/[A-Z]{2}/.test(value)) return value;
    return value
        .split(' ')
        .map((word, i) => {
            if (KEEP.has(word)) return word === 'POS' ? 'POs' : word;
            const lower = word.toLowerCase();
            if (i > 0) return lower;
            return lower.replace(/^([a-z])/, (ch) => ch.toUpperCase());
        })
        .join(' ');
};
