export const ASSET_STATUS = {
    available: { label: 'Available', tone: 'success' },
    deployed: { label: 'Deployed', tone: 'info' },
    maintenance: { label: 'Under Maintenance', tone: 'warning' },
    inactive: { label: 'Inactive', tone: 'neutral' },
    retired: { label: 'Retired', tone: 'neutral' },
};
export const OWNERSHIP = { owned: 'Owned', rented: 'Rented', leased: 'Leased' };
export const RENTAL_UNIT = { hour: 'per hour', day: 'per day', fixed: 'fixed period' };
export const USAGE_STATUS = { pending: { label: 'Pending', tone: 'warning' }, approved: { label: 'Approved', tone: 'success' }, rejected: { label: 'Rejected', tone: 'danger' } };
export const MAINTENANCE_TYPE = { scheduled: 'Scheduled', preventive: 'Preventive', breakdown: 'Breakdown', repair: 'Repair', service: 'Service' };
export const MAINTENANCE_STATUS = { scheduled: { label: 'Scheduled', tone: 'neutral' }, in_progress: { label: 'In Progress', tone: 'warning' }, completed: { label: 'Completed', tone: 'success' }, cancelled: { label: 'Cancelled', tone: 'neutral' } };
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
