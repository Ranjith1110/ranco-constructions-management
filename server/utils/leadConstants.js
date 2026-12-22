// Single authoritative definition of the Lead Management vocabulary.
// Stage ids keep the lowercase snake_case form already used by the database default ('new') and the frontend.

export const LEAD_STAGES = Object.freeze({
    NEW: 'new',
    CONTACTED: 'contacted',
    QUALIFIED: 'qualified',
    SITE_VISIT: 'site_visit',
    PROPOSAL_SENT: 'proposal_sent',
    NEGOTIATION: 'negotiation',
    WON: 'won',
    LOST: 'lost',
});

export const STAGE_ORDER = Object.freeze(Object.values(LEAD_STAGES));
export const ACTIVE_STAGES = Object.freeze(STAGE_ORDER.slice(0, 6));
export const CLOSED_STAGES = Object.freeze([LEAD_STAGES.WON, LEAD_STAGES.LOST]);
export const isActiveStage = (stage) => ACTIVE_STAGES.includes(stage);

export const STAGE_LABELS = Object.freeze({
    new: 'New',
    contacted: 'Contacted',
    qualified: 'Qualified',
    site_visit: 'Site Visit',
    proposal_sent: 'Proposal Sent',
    negotiation: 'Negotiation',
    won: 'Won',
    lost: 'Lost',
});

export const ACTIVITY_TYPES = Object.freeze({
    CALL: 'call',
    WHATSAPP: 'whatsapp',
    EMAIL: 'email',
    MEETING: 'meeting',
    SITE_VISIT: 'site_visit',
    NOTE: 'note',
});
export const ACTIVITY_TYPE_VALUES = Object.freeze(Object.values(ACTIVITY_TYPES));
export const ACTIVITY_LABELS = Object.freeze({
    call: 'Call',
    whatsapp: 'WhatsApp',
    email: 'Email',
    meeting: 'Meeting',
    site_visit: 'Site Visit',
    note: 'Note',
});
// Activities that count as contact with the customer (a plain note does not).
export const CONTACT_ACTIVITY_TYPES = Object.freeze(['call', 'whatsapp', 'email', 'meeting', 'site_visit']);

// Timeline entries that are not user-logged activities.
export const EVENT_TYPES = Object.freeze({
    ACTIVITY: 'activity',
    CREATED: 'created',
    UPDATED: 'updated',
    STAGE_CHANGED: 'stage_changed',
    OWNER_CHANGED: 'owner_changed',
    PRIORITY_CHANGED: 'priority_changed',
    FOLLOW_UP_SET: 'follow_up_set',
    FOLLOW_UP_RESCHEDULED: 'follow_up_rescheduled',
    FOLLOW_UP_CLEARED: 'follow_up_cleared',
    CONVERTED: 'converted',
    LOST: 'lost',
    REOPENED: 'reopened',
    ARCHIVED: 'archived',
});

// Existing options of the Add Lead form.
export const LEAD_SOURCES = Object.freeze(['Walk-in', 'Website', 'Referral', 'Social Media', 'Web Enquiry']);
export const WEB_ENQUIRY_SOURCE = 'Web Enquiry';
export const LEAD_PRIORITIES = Object.freeze(['High', 'Medium', 'Low']);
