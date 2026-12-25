import { formatINR } from '../projects/projectFormat';
import { tr } from '../../../i18n';

export const qtyText = (n) => (n === null || n === undefined ? '—' : Number(Number(n).toFixed(3)).toLocaleString('en-IN'));
export const money = (n) => (n === null || n === undefined ? '—' : formatINR(n));
export const STATUS_TONE = {
    pending_approval: 'warning', awaiting_approval: 'warning', approved: 'info', in_transit: 'info', posted: 'success', received: 'success',
    rejected: 'danger', declined: 'danger', withdrawn: 'neutral', returned: 'neutral', active: 'success', inactive: 'neutral',
};
export const statusLabel = (s) => (s ? s.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase()) : '');
export const fieldClass = 'cms-field-control h-10 w-full text-[13px]';
export const today = () => new Date().toLocaleDateString('en-CA');
export const opts = (rows = [], label = 'name', value = 'id') => rows.map((r) => ({ value: r[value], label: typeof label === 'function' ? label(r) : r[label] }));
export const EXPORT_NAMES = { get stock() { return tr('inventory:inventoryFormat.stock'); }, get valuation() { return tr('inventory:inventoryFormat.stockValuation'); }, get receipts() { return tr('inventory:inventoryFormat.goodsReceipts'); }, get issues() { return tr('inventory:inventoryFormat.issueLog'); }, get transfers() { return tr('inventory:inventoryFormat.transfers'); }, get approvals() { return tr('inventory:inventoryFormat.approvals'); }, get consumption() { return tr('inventory:inventoryFormat.materialConsumption'); } };
