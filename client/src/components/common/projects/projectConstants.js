import { tr } from '../../../i18n';
// Stored values (must match server/utils/projectConstants.js) and how they read on screen.
export const PROJECT_STATUSES = ['Planning', 'Ongoing', 'On Hold', 'Completed', 'Cancelled'];

export const PHASE_STATUSES = [
    { value: 'not_started', get label() { return tr('projects:projectConstants.notStarted'); } },
    { value: 'in_progress', get label() { return tr('projects:projectConstants.inProgress'); } },
    { value: 'completed', get label() { return tr('common:shared.completed'); } },
    { value: 'on_hold', get label() { return tr('projects:projectConstants.onHold'); } },
];
export const TRACKING_STATUSES = [
    { value: 'on_track', get label() { return tr('projects:projectConstants.onTrack'); } },
    { value: 'delayed', get label() { return tr('projects:projectConstants.delayed'); } },
    { value: 'blocked', get label() { return tr('projects:projectConstants.blocked'); } },
];
export const DOCUMENT_CATEGORIES = [
    { value: 'drawing', get label() { return tr('projects:projectConstants.drawing'); } },
    { value: 'contract', get label() { return tr('common:shared.contract'); } },
    { value: 'permit', get label() { return tr('projects:projectConstants.permit'); } },
    { value: 'report', get label() { return tr('projects:projectConstants.report'); } },
    { value: 'photo', get label() { return tr('projects:projectConstants.photo'); } },
    { value: 'other', get label() { return tr('projects:projectConstants.other'); } },
];

const labelOf = (list) => (value) => list.find((item) => item.value === value)?.label ?? value;
export const phaseStatusLabel = labelOf(PHASE_STATUSES);
export const trackingStatusLabel = labelOf(TRACKING_STATUSES);
export const categoryLabel = labelOf(DOCUMENT_CATEGORIES);

export const PHOTO_ACCEPT = '.jpg,.jpeg,.png,.webp';
export const DOCUMENT_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx';
export const MAX_PHOTOS = 6;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

// Status chip colours use the existing semantic tokens only. Class names are written out in full so Tailwind can find them.
const BASE = 'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold';
const TONES = {
    warning: `${BASE} border-(--cms-warning-line) bg-(--cms-warning-bg) text-(--cms-warning)`,
    success: `${BASE} border-(--cms-success-line) bg-(--cms-success-bg) text-(--cms-success)`,
    danger: `${BASE} border-(--cms-danger-line) bg-(--cms-danger-bg) text-(--cms-danger)`,
    neutral: `${BASE} border-(--cms-line) bg-(--cms-subtle) text-(--cms-muted)`,
};
export const projectStatusClass = (status) => TONES[{ Ongoing: 'warning', Completed: 'success', Cancelled: 'danger' }[status] ?? 'neutral'];
export const phaseStatusClass = (status) => TONES[{ in_progress: 'warning', completed: 'success' }[status] ?? 'neutral'];
export const healthClass = (health) => TONES[{ on_track: 'success', delayed: 'warning', blocked: 'danger' }[health] ?? 'neutral'];

export const PAYMENT_MODES = ['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Card', 'Other'];

export const CHANGE_ORDER_STATUS = {
    draft: { get label() { return tr('common:shared.draft'); }, tone: 'neutral' },
    pending_review: { get label() { return tr('projects:projectConstants.pendingClientReview'); }, tone: 'warning' },
    approved: { get label() { return tr('common:shared.approved'); }, tone: 'success' },
    rejected: { get label() { return tr('common:shared.rejected'); }, tone: 'danger' },
    revision_requested: { get label() { return tr('projects:projectConstants.revisionRequested'); }, tone: 'info' },
};

export const CO_CATEGORIES = ['Client Modification', 'Design Change', 'Additional Work', 'Site Condition', 'Material Change', 'Scope Reduction', 'Other'];

export const SUBCONTRACT_STATUS = {
    draft: { get label() { return tr('common:shared.draft'); }, tone: 'neutral' },
    executed: { get label() { return tr('projects:projectConstants.executed'); }, tone: 'info' },
    in_progress: { get label() { return tr('projects:projectConstants.inProgress'); }, tone: 'warning' },
    completed: { get label() { return tr('common:shared.completed'); }, tone: 'success' },
    closed: { get label() { return tr('projects:projectConstants.closed'); }, tone: 'neutral' },
};
export const SUBCONTRACT_NEXT = { executed: 'in_progress', in_progress: 'completed', completed: 'closed' };
export const PAYMENT_STATUS = { not_applicable: { label: '—', tone: 'neutral' }, unpaid: { get label() { return tr('common:shared.unpaid'); }, tone: 'danger' }, partial: { get label() { return tr('projects:projectConstants.partiallyPaid'); }, tone: 'warning' }, paid: { get label() { return tr('common:shared.paid'); }, tone: 'success' } };
export const INSURANCE_STATUS = { valid: { get label() { return tr('projects:projectConstants.insured'); }, tone: 'success' }, expiring: { get label() { return tr('projects:projectConstants.expiringSoon'); }, tone: 'warning' }, expired: { get label() { return tr('projects:projectConstants.insuranceExpired'); }, tone: 'danger' }, missing: { get label() { return tr('projects:projectConstants.noInsuranceOnRecord'); }, tone: 'danger' } };
