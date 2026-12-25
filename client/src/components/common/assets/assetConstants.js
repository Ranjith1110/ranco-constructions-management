import { tr } from '../../../i18n';
export const ASSET_STATUS = {
    available: { get label() { return tr('assets:assetConstants.available'); }, tone: 'success' },
    deployed: { get label() { return tr('assets:assetConstants.deployed'); }, tone: 'info' },
    maintenance: { get label() { return tr('assets:assetConstants.underMaintenance'); }, tone: 'warning' },
    inactive: { get label() { return tr('common:shared.inactive'); }, tone: 'neutral' },
    retired: { get label() { return tr('assets:assetConstants.retired'); }, tone: 'neutral' },
};
export const OWNERSHIP = { owned: 'Owned', rented: 'Rented', leased: 'Leased' };
export const RENTAL_UNIT = { hour: 'per hour', day: 'per day', fixed: 'fixed period' };
export const USAGE_STATUS = { pending: { get label() { return tr('assets:assetConstants.pending'); }, tone: 'warning' }, approved: { get label() { return tr('common:shared.approved'); }, tone: 'success' }, rejected: { get label() { return tr('common:shared.rejected'); }, tone: 'danger' } };
export const MAINTENANCE_TYPE = { scheduled: 'Scheduled', preventive: 'Preventive', breakdown: 'Breakdown', repair: 'Repair', service: 'Service' };
export const MAINTENANCE_STATUS = { scheduled: { get label() { return tr('assets:assetConstants.scheduled'); }, tone: 'neutral' }, in_progress: { get label() { return tr('assets:assetConstants.inProgress'); }, tone: 'warning' }, completed: { get label() { return tr('common:shared.completed'); }, tone: 'success' }, cancelled: { get label() { return tr('common:shared.cancelled'); }, tone: 'neutral' } };
export const MAINTENANCE_NEXT = { scheduled: ['in_progress', 'completed', 'cancelled'], in_progress: ['completed', 'cancelled'] };

/** UI hints only; the server decides. */
export const assetCaps = (role) => ({
    register: ['admin', 'project_manager', 'procurement_officer'].includes(role),
    deploy: ['admin', 'project_manager'].includes(role),
    review: ['admin', 'project_manager'].includes(role),
    logUsage: ['admin', 'project_manager', 'site_engineer'].includes(role),
    maintain: ['admin', 'project_manager', 'procurement_officer'].includes(role),
    reportBreakdown: ['admin', 'project_manager', 'site_engineer'].includes(role),
    finance: ['admin', 'project_manager', 'accountant'].includes(role),
    pay: ['admin', 'accountant'].includes(role),
});
