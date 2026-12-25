import { tr } from '../../../i18n';
export const CLIENT_STATUSES = ['Active', 'Inactive'];
export const CLIENT_TYPES = ['Individual', 'Company', 'Government', 'Other'];

export const ORIGIN_LABELS = { get direct() { return tr('clients:clientConstants.direct'); }, get lead_conversion() { return tr('clients:clientConstants.leadConversion'); } };
export const originLabel = (origin) => ORIGIN_LABELS[origin] ?? tr('common:shared.notRecorded');

export const ORIGIN_FILTERS = [
    { value: '', get label() { return tr('common:shared.allSources'); } },
    { value: 'direct', get label() { return tr('clients:clientConstants.direct'); } },
    { value: 'lead_conversion', get label() { return tr('clients:clientConstants.leadConversion'); } },
    { value: 'unknown', get label() { return tr('common:shared.notRecorded'); } },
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
    { id: 'new', get label() { return tr('clients:clientConstants.new'); }, tone: 'info' },
    { id: 'contacted', get label() { return tr('clients:clientConstants.contacted'); }, tone: 'neutral' },
    { id: 'qualified', get label() { return tr('clients:clientConstants.qualified'); }, tone: 'indigo' },
    { id: 'site_visit', get label() { return tr('clients:clientConstants.siteVisit'); }, tone: 'warning' },
    { id: 'proposal_sent', get label() { return tr('clients:clientConstants.proposalSent'); }, tone: 'orange' },
    { id: 'negotiation', get label() { return tr('clients:clientConstants.negotiations'); }, tone: 'purple' },
    { id: 'won', get label() { return tr('common:shared.wonConvert'); }, tone: 'success' },
    { id: 'lost', get label() { return tr('common:shared.lost'); }, tone: 'danger' },
];
export const pipelineStage = (id) => PIPELINE_STAGES.find((stage) => stage.id === id) ?? { id, label: id, tone: 'neutral' };
