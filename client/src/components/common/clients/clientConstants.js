export const CLIENT_STATUSES = ['Active', 'Inactive'];
export const CLIENT_TYPES = ['Individual', 'Company', 'Government', 'Other'];

export const ORIGIN_LABELS = { direct: 'Direct', lead_conversion: 'Lead Conversion' };
export const originLabel = (origin) => ORIGIN_LABELS[origin] ?? 'Not recorded';

export const ORIGIN_FILTERS = [
    { value: '', label: 'All sources' },
    { value: 'direct', label: 'Direct' },
    { value: 'lead_conversion', label: 'Lead Conversion' },
    { value: 'unknown', label: 'Not recorded' },
];

export const clientLocation = (client) => [client.city, client.state].filter(Boolean).join(', ') || client.address || '';

/** Digits for a wa.me link. A bare 10-digit number is treated as Indian (+91); anything else must carry its country code. */
export const whatsappDigits = (phone) => {
    const digits = (phone ?? '').replace(/\D/g, '');
    if (digits.length === 10) return `91${digits}`;
    if (digits.length >= 11 && digits.length <= 15) return digits;
    return '';
};

// Customer Pipeline display: the stored lead stage ids are unchanged (server/utils/leadConstants.js); only the labels differ here.
export const PIPELINE_STAGES = [
    { id: 'new', label: 'New', tone: 'info' },
    { id: 'contacted', label: 'Contacted', tone: 'neutral' },
    { id: 'qualified', label: 'Qualified', tone: 'indigo' },
    { id: 'site_visit', label: 'Site Visit', tone: 'warning' },
    { id: 'proposal_sent', label: 'Proposal Sent', tone: 'orange' },
    { id: 'negotiation', label: 'Negotiations', tone: 'purple' },
    { id: 'won', label: 'Won · Convert', tone: 'success' },
    { id: 'lost', label: 'Lost', tone: 'danger' },
];
export const pipelineStage = (id) => PIPELINE_STAGES.find((stage) => stage.id === id) ?? { id, label: id, tone: 'neutral' };
