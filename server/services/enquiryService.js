import pool from '../config/db.js';
import { env } from '../config/env.js';
import { renderWebEnquiryEmail } from '../assets/emailTemplates/webEnquiryTemplate.js';
import { HttpError } from '../utils/httpError.js';
import { isEmailEnabled, sendInternalMail } from './emailService.js';
import { createPublicLead } from './leadService.js';

// Public field names -> lead fields. This allowlist is the only way request data reaches a lead: stage, owner, priority,
// source, creator and conversion fields can not be supplied by a visitor (supplying them is rejected).
const FIELD_MAP = {
    fullName: 'name',
    companyName: 'company',
    phone: 'phone',
    email: 'email',
    location: 'location',
    projectType: 'project_type',
    estimatedBudget: 'budget',
    requirements: 'requirement',
};
const HONEYPOT = 'website';

export function leadUrl(leadId) {
    return `${env.publicFrontendUrl}/admin/leads/${leadId}`;
}

/** Validates and stores one public enquiry as a New lead. Never throws for honeypot hits (bots get a normal reply). */
export async function submitEnquiry(body, { requestId } = {}) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Invalid enquiry');
    const unknown = Object.keys(body).filter((key) => key !== HONEYPOT && !Object.hasOwn(FIELD_MAP, key));
    if (unknown.length) throw new HttpError(400, 'The enquiry contains fields that are not accepted');
    if (typeof body[HONEYPOT] === 'string' ? body[HONEYPOT].trim() !== '' : body[HONEYPOT] !== undefined && body[HONEYPOT] !== null) {
        return { received: true, created: false };
    }

    const fields = {};
    for (const [publicName, leadField] of Object.entries(FIELD_MAP)) {
        const value = body[publicName];
        if (value !== undefined && value !== null && typeof value !== 'string' && !(publicName === 'estimatedBudget' && typeof value === 'number')) {
            throw new HttpError(400, 'Some fields have an invalid format');
        }
        fields[leadField] = value;
    }
    const result = await createPublicLead(fields, { requestId });
    if (result.created) queueNotification(result.id);
    return { received: true, created: result.created };
}

/* ------------------------------ notification ------------------------------ */

const inFlight = new Map();
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const record = (leadId, status, { attempts, error } = {}) => pool.query(
    `UPDATE enquiry_notifications
        SET status = $2::varchar, attempts = COALESCE($3, attempts), last_error = $4, sent_at = CASE WHEN $2::varchar = 'sent' THEN clock_timestamp() ELSE sent_at END,
            updated_at = clock_timestamp()
      WHERE lead_id = $1`,
    [leadId, status, attempts ?? null, error ?? null]
);

async function deliver(leadId) {
    const { rows } = await pool.query(
        `SELECT n.status, n.attempts, l.* FROM enquiry_notifications n JOIN leads l ON l.id = n.lead_id WHERE n.lead_id = $1`, [leadId]
    );
    const lead = rows[0];
    if (!lead || lead.status === 'sent') return;
    if (!isEmailEnabled()) {
        await record(leadId, 'skipped', { error: 'email_not_configured' });
        return;
    }
    const mail = renderWebEnquiryEmail({ lead, leadUrl: leadUrl(leadId), timeZone: env.businessTimeZone });
    let attempts = lead.attempts;
    while (attempts < env.email.maxAttempts) {
        attempts += 1;
        try {
            await sendInternalMail({ ...mail, replyTo: lead.email });
            await record(leadId, 'sent', { attempts });
            return;
        } catch (error) {
            // Only a short code is stored or logged: never the message, which may mention the server or account.
            const code = String(error?.code ?? 'SMTP_ERROR').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40) || 'SMTP_ERROR';
            await record(leadId, attempts >= env.email.maxAttempts ? 'failed' : 'pending', { attempts, error: code });
            console.error(`[enquiry-email] lead ${leadId} attempt ${attempts}/${env.email.maxAttempts} failed (${code})`);
            if (attempts < env.email.maxAttempts) await wait(env.email.retryDelayMs * attempts);
        }
    }
}

/** Starts delivery in the background; the customer's response never waits for SMTP. One delivery per lead at a time. */
export function queueNotification(leadId) {
    if (inFlight.has(leadId)) return inFlight.get(leadId);
    const job = deliver(leadId)
        .catch((error) => console.error(`[enquiry-email] lead ${leadId} could not be processed (${error?.code ?? 'ERROR'})`))
        .finally(() => inFlight.delete(leadId));
    inFlight.set(leadId, job);
    return job;
}

/** Resolves when every notification started so far has finished (used by tests and graceful shutdown). */
export const drainNotifications = () => Promise.allSettled([...inFlight.values()]);

/** At start-up: send the notifications a restart interrupted, and retry recent failures once more. */
export async function resumeNotifications() {
    const { rows } = await pool.query(
        `SELECT lead_id FROM enquiry_notifications
          WHERE status IN ('pending', 'failed') AND created_at > clock_timestamp() - interval '24 hours' ORDER BY id LIMIT 50`
    );
    for (const { lead_id: leadId } of rows) {
        await pool.query('UPDATE enquiry_notifications SET attempts = 0 WHERE lead_id = $1 AND status = \'failed\'', [leadId]);
        queueNotification(leadId);
    }
}
