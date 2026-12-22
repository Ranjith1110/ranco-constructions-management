// Stored values (must match server/utils/projectConstants.js) and how they read on screen.
export const PROJECT_STATUSES = ['Planning', 'Ongoing', 'On Hold', 'Completed', 'Cancelled'];

export const PHASE_STATUSES = [
    { value: 'not_started', label: 'Not Started' },
    { value: 'in_progress', label: 'In Progress' },
    { value: 'completed', label: 'Completed' },
    { value: 'on_hold', label: 'On Hold' },
];
export const TRACKING_STATUSES = [
    { value: 'on_track', label: 'On Track' },
    { value: 'delayed', label: 'Delayed' },
    { value: 'blocked', label: 'Blocked' },
];
export const DOCUMENT_CATEGORIES = [
    { value: 'drawing', label: 'Drawing' },
    { value: 'contract', label: 'Contract' },
    { value: 'permit', label: 'Permit' },
    { value: 'report', label: 'Report' },
    { value: 'photo', label: 'Photo' },
    { value: 'other', label: 'Other' },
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
    draft: { label: 'Draft', tone: 'neutral' },
    pending_review: { label: 'Pending Client Review', tone: 'warning' },
    approved: { label: 'Approved', tone: 'success' },
    rejected: { label: 'Rejected', tone: 'danger' },
    revision_requested: { label: 'Revision Requested', tone: 'info' },
};

export const CO_CATEGORIES = ['Client Modification', 'Design Change', 'Additional Work', 'Site Condition', 'Material Change', 'Scope Reduction', 'Other'];

export const SUBCONTRACT_STATUS = {
    draft: { label: 'Draft', tone: 'neutral' },
    executed: { label: 'Executed', tone: 'info' },
    in_progress: { label: 'In Progress', tone: 'warning' },
    completed: { label: 'Completed', tone: 'success' },
    closed: { label: 'Closed', tone: 'neutral' },
};
export const SUBCONTRACT_NEXT = { executed: 'in_progress', in_progress: 'completed', completed: 'closed' };
export const PAYMENT_STATUS = { not_applicable: { label: '—', tone: 'neutral' }, unpaid: { label: 'Unpaid', tone: 'danger' }, partial: { label: 'Partially Paid', tone: 'warning' }, paid: { label: 'Paid', tone: 'success' } };
export const INSURANCE_STATUS = { valid: { label: 'Insured', tone: 'success' }, expiring: { label: 'Expiring soon', tone: 'warning' }, expired: { label: 'Insurance expired', tone: 'danger' }, missing: { label: 'No insurance on record', tone: 'danger' } };
