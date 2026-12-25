import { tr } from '../../i18n';
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';

const pick = (alphabet) => {
    const limit = 256 - (256 % alphabet.length); // reject the biased tail of the byte range
    const byte = new Uint8Array(1);
    do crypto.getRandomValues(byte); while (byte[0] >= limit);
    return alphabet[byte[0] % alphabet.length];
};

/** A random temporary password with letters and digits. The server applies the real password policy. */
export const temporaryPassword = () => `${Array.from({ length: 11 }, () => pick(LETTERS)).join('')}${pick(DIGITS)}${pick(DIGITS)}-${pick(DIGITS)}${pick(LETTERS)}`;

export const passwordIssue = (value) => {
    if (value.length < 10) return tr('common:shared.useAtLeast10Characters');
    if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) return tr('superAdmin:passwords.includeALetterAndA');
    return '';
};
