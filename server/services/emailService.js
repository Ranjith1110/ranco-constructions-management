import { getTransport } from '../config/email.js';
import { env } from '../config/env.js';
import { HttpError } from '../utils/httpError.js';

// Reusable mail sender. The sender (From) is always the configured SMTP account and the recipient (To) always comes
// from server configuration; callers can only supply the content and, optionally, a validated Reply-To address.

const SAFE_ADDRESS = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]+$/;
// Control characters (including CR and LF) must never reach a header.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]+/g;

export const cleanHeader = (value, max = 150) => String(value ?? '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const safeAddress = (value) => (typeof value === 'string' && value.length <= 150 && SAFE_ADDRESS.test(value.trim()) ? value.trim() : null);
export const isEmailEnabled = () => env.email.enabled;

/**
 * Sends one message to the configured internal recipient. Resolves when the SMTP server has accepted it (that is all
 * "sent" means: it is not a delivery guarantee). Rejects with the transport error otherwise.
 */
export async function sendInternalMail({ subject, text, html, replyTo }) {
    if (!env.email.enabled) throw new HttpError(503, 'Email is not configured', 'EMAIL_DISABLED');
    const message = {
        from: { name: cleanHeader(env.email.fromName, 100), address: env.email.user },
        to: env.email.to,
        subject: cleanHeader(subject, 200),
        text,
        html,
    };
    const reply = safeAddress(replyTo);
    if (reply) message.replyTo = reply;
    const info = await getTransport().sendMail(message);
    return { accepted: Array.isArray(info?.accepted) ? info.accepted.length > 0 : true, messageId: info?.messageId };
}

/**
 * Sends one message to an explicit, validated recipient (used for invoices). The sender is still the configured SMTP
 * account; the recipient must be a syntactically safe address. Resolves only when the SMTP server accepted the message.
 */
export async function sendMail({ to, subject, text, html, attachments, replyTo }) {
    if (!env.email.enabled) throw new HttpError(503, 'Email is not configured', 'EMAIL_DISABLED');
    const address = safeAddress(to);
    if (!address) throw new HttpError(400, 'The recipient email address is not valid');
    const message = { from: { name: cleanHeader(env.email.fromName, 100), address: env.email.user }, to: address, subject: cleanHeader(subject, 200), text, html, attachments };
    const reply = safeAddress(replyTo);
    if (reply) message.replyTo = reply;
    const info = await getTransport().sendMail(message);
    const accepted = Array.isArray(info?.accepted) ? info.accepted.length > 0 : true;
    if (!accepted) throw new HttpError(424, 'The mail server did not accept the message', 'EMAIL_REJECTED');
    return { accepted, messageId: info?.messageId };
}
