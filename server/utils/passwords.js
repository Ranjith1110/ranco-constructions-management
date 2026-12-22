import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

export const MIN_PASSWORD_LENGTH = 10;
// bcrypt only reads the first 72 bytes. Longer passwords are refused instead of being silently cut short.
export const MAX_PASSWORD_BYTES = 72;
const BCRYPT_ROUNDS = 10;

// Compared against when the email is unknown so response time does not reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync('timing-equalisation-placeholder', BCRYPT_ROUNDS);

/** Returns a message describing the first policy problem, or null when the password is acceptable. */
export function passwordProblem(password, { email = '', name = '' } = {}) {
    if (typeof password !== 'string') return 'Password is required';
    if (password.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
    if (Buffer.byteLength(password) > MAX_PASSWORD_BYTES) return `Password must be at most ${MAX_PASSWORD_BYTES} bytes long`;
    if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return 'Password must contain at least one letter and one number';
    const lowered = password.toLowerCase();
    const local = String(email).toLowerCase().split('@')[0];
    if (local.length >= 4 && lowered.includes(local)) return 'Password must not contain the email address';
    const first = String(name).trim().toLowerCase().split(/\s+/)[0];
    if (first.length >= 4 && lowered.includes(first)) return 'Password must not contain the user name';
    return null;
}

export const hashPassword = (password) => bcrypt.hash(password, BCRYPT_ROUNDS);

/** Constant-work comparison: an unknown account is compared against a dummy hash. Over-long input never matches. */
export async function verifyPassword(password, hash) {
    if (typeof password !== 'string' || Buffer.byteLength(password) > MAX_PASSWORD_BYTES) {
        await bcrypt.compare('x', DUMMY_HASH);
        return false;
    }
    const matches = await bcrypt.compare(password, hash ?? DUMMY_HASH);
    return Boolean(hash) && matches;
}

// No look-alike characters (0/O, 1/l/I) so a temporary password can be read out or typed without mistakes.
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
const DIGITS = '23456789';
const SYMBOLS = '!@#$%&*?';

/** Cryptographically random temporary password that always satisfies the password policy. */
export function generateTemporaryPassword(length = 16) {
    const pick = (alphabet) => alphabet[crypto.randomInt(alphabet.length)];
    const chars = [pick(LETTERS), pick(LETTERS), pick(DIGITS), pick(DIGITS), pick(SYMBOLS)];
    const all = LETTERS + DIGITS;
    while (chars.length < length) chars.push(pick(all));
    for (let i = chars.length - 1; i > 0; i -= 1) {
        const j = crypto.randomInt(i + 1);
        [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return chars.join('');
}
