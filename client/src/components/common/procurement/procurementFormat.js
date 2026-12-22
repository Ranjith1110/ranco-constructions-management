import { formatINR } from '../leads/leadFormat';

export { formatINR };
export const INR = (n) => formatINR(n);
export const cap = (s) => String(s ?? '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
export const TONES = {
    active: 'success', inactive: 'neutral', blacklisted: 'danger', valid: 'success', expiring: 'warning', expired: 'danger', missing: 'neutral',
    draft: 'neutral', submitted: 'info', under_review: 'warning', approved: 'success', rejected: 'danger', converted: 'indigo', cancelled: 'neutral',
    issued: 'info', open: 'info', closed: 'warning', awarded: 'success', unpaid: 'neutral', partial: 'warning', paid: 'success',
};
export const tone = (s) => TONES[s] ?? 'neutral';
export const today = () => new Date().toLocaleDateString('en-CA');
