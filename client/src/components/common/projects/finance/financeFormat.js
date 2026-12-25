import { tr } from '../../../../i18n';
// Display helpers for Project Finance. The SERVER is authoritative for every amount; the tax preview below only shows
// the user what to expect and uses the same integer-paise rounding as server/utils/tax.js.
export const PAYMENT_MODES = ['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Card', 'Other'];
export const TYPE_LABEL = { get advance() { return tr('projects:financeFormat.advancePayment'); }, get partial() { return tr('projects:financeFormat.partialPayment'); }, get full() { return tr('projects:financeFormat.fullPayment'); } };

export const INVOICE_STATUS = {
    draft: { get label() { return tr('common:shared.draft'); }, tone: 'neutral' },
    unpaid: { get label() { return tr('common:shared.unpaid'); }, tone: 'warning' },
    partially_paid: { get label() { return tr('projects:financeFormat.partiallyPaid'); }, tone: 'info' },
    paid: { get label() { return tr('common:shared.paid'); }, tone: 'success' },
    cancelled: { get label() { return tr('common:shared.cancelled'); }, tone: 'danger' },
};
export const statusOf = (invoice) => INVOICE_STATUS[invoice.display_status] ?? INVOICE_STATUS.draft;

/** Select value -> { treatment, rate }. Values: 'non_gst' | '<rate>' | 'custom'. */
export const taxPayload = (choice, custom) => (choice === 'non_gst' ? { tax_treatment: 'non_gst' } : { tax_treatment: 'gst', gst_rate: Number(choice === 'custom' ? custom : choice) });

/** Preview of taxable / GST / gross for an entered amount. mode: 'inclusive' | 'exclusive'. Returns null while the input is not usable. */
export function previewTax(amount, choice, custom, mode = 'inclusive') {
    const gross = Math.round(Number(amount) * 100);
    if (!Number.isFinite(gross) || gross <= 0) return null;
    const rate = choice === 'non_gst' ? 0 : Math.round(Number(choice === 'custom' ? custom : choice) * 100);
    if (!Number.isFinite(rate) || (choice !== 'non_gst' && rate <= 0)) return null;
    if (mode === 'exclusive') { const gst = Math.round((gross * rate) / 10000); return { taxable: gross / 100, gst: gst / 100, gross: (gross + gst) / 100 }; }
    const taxable = rate === 0 ? gross : Math.round((gross * 10000) / (10000 + rate));
    return { taxable: taxable / 100, gst: (gross - taxable) / 100, gross: gross / 100 };
}

export const isAmount = (text) => String(text).trim() !== '' && Number.isFinite(Number(text)) && Math.round(Number(text) * 100) / 100 === Number(text);

export const SOURCE_TABS = { labour_payment: 'EMPLOYEES', subcontract_payment: 'SUBCONTRACTORS', asset_posting: 'EQUIPMENT', change_order_receipt: 'CHANGE ORDERS' };
