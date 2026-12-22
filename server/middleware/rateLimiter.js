import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';

// Brute-force and CPU (bcrypt) protection for credential endpoints.
export const authRateLimiter = rateLimit({
    windowMs: env.authRateLimit.windowMs,
    limit: env.authRateLimit.max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { message: 'Too many attempts, please try again later' },
});

// Abuse and email-flood protection for the public enquiry form (per client address).
export const enquiryRateLimiter = rateLimit({
    windowMs: env.enquiryRateLimit.windowMs,
    limit: env.enquiryRateLimit.max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { message: 'Too many enquiries from this connection. Please try again later.' },
});
