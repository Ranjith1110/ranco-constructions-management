import nodemailer from 'nodemailer';
import { env } from './env.js';

// The single SMTP transport. It is created on first use (so a missing or disabled mail setup never affects start-up)
// and tests replace it with a fake through setTransport. Credentials are read from the environment here and nowhere else.
let transport = null;

export const getTransport = () => {
    transport ??= nodemailer.createTransport({
        host: env.email.host,
        port: env.email.port,
        secure: env.email.secure,
        auth: { user: env.email.user, pass: env.email.pass },
        connectionTimeout: env.email.connectionTimeoutMs,
        greetingTimeout: env.email.connectionTimeoutMs,
        socketTimeout: env.email.sendTimeoutMs,
    });
    return transport;
};

/** Test hook: pass an object with sendMail(), or null to go back to the real transport. */
export const setTransport = (replacement) => {
    transport = replacement;
};
