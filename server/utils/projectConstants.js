// Shared Project Management vocabulary. Stored values; labels live in the frontend.

// Existing convention of the projects table (Title Case), now enforced by a CHECK.
export const PROJECT_STATUSES = Object.freeze(['Planning', 'Ongoing', 'On Hold', 'Completed', 'Cancelled']);

// Phase lifecycle (where the phase is) and tracking health (how it is going) are separate concepts.
export const PHASE_STATUSES = Object.freeze(['not_started', 'in_progress', 'completed', 'on_hold']);
export const TRACKING_STATUSES = Object.freeze(['on_track', 'delayed', 'blocked']);

export const DOCUMENT_CATEGORIES = Object.freeze(['drawing', 'contract', 'permit', 'report', 'photo', 'other']);

// A project "has issues" while at least one live phase that is not completed currently has health delayed/blocked
// (health = the tracking status of that phase's newest live update) and the project itself is not Completed or Cancelled.
// A later on_track update, completing the phase, or deleting the bad update therefore clears it.
export const ISSUE_HEALTH = Object.freeze(['delayed', 'blocked']);
export const CLOSED_PROJECT_STATUSES = Object.freeze(['Completed', 'Cancelled']);

// ---- shared finance vocabulary (Phase 2) ---------------------------------------------------------------------------
export const PAYMENT_MODES = Object.freeze(['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Card', 'Other']);

// Ledger categories. Every cash entry belongs to exactly one, so breakdowns can never double count.
export const CREDIT_CATEGORIES = Object.freeze(['client_receipt', 'change_order_receipt', 'other_income', 'reversal']);
export const DEBIT_CATEGORIES = Object.freeze(['labour', 'subcontractor', 'equipment', 'vendor', 'procurement', 'site_expense', 'staff_payroll', 'other_expense', 'reversal']);

export const CHANGE_ORDER_CATEGORIES = Object.freeze(['Client Modification', 'Design Change', 'Additional Work', 'Site Condition', 'Material Change', 'Scope Reduction', 'Other']);
export const CHANGE_ORDER_STATUSES = Object.freeze(['draft', 'pending_review', 'approved', 'rejected', 'revision_requested']);

// Labour. Only daily wages have an approved formula; other wage types must not produce invented amounts.
export const WAGE_TYPES = Object.freeze(['daily']);
export const ATTENDANCE_STATUSES = Object.freeze({ present: { code: 'P', factor: '1.00' }, half: { code: '½', factor: '0.50' }, absent: { code: 'A', factor: '0.00' }, leave: { code: 'L', factor: '0.00' } });
export const LABOUR_PAYMENT_TYPES = Object.freeze(['advance', 'partial', 'full']);

export const SUBCONTRACT_STATUSES = ['draft', 'executed', 'in_progress', 'completed', 'closed'];
export const SUBCONTRACT_PAYMENT_TYPES = ['advance', 'partial', 'final'];

export const ASSET_OWNERSHIP = ['owned', 'rented', 'leased'];
export const ASSET_STATUSES = ['available', 'deployed', 'maintenance', 'inactive', 'retired'];
export const RENTAL_UNITS = ['hour', 'day', 'fixed'];
export const MAINTENANCE_TYPES = ['scheduled', 'preventive', 'breakdown', 'repair', 'service'];
export const MAINTENANCE_STATUSES = ['scheduled', 'in_progress', 'completed', 'cancelled'];
