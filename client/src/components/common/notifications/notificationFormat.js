export const MODULE_LABELS = {
    projects: 'Projects', change_orders: 'Change orders', finance: 'Finance', leads: 'Leads', estimates: 'Estimates', procurement: 'Vendors and purchasing',
    inventory: 'Inventory', assets: 'Assets', attendance: 'Attendance', account: 'Account',
};

export const relativeTime = (value, now = Date.now()) => {
    const seconds = Math.max(0, Math.round((now - new Date(value).getTime()) / 1000));
    if (seconds < 60) return 'Just now';
    if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
    if (seconds < 7 * 86400) return `${Math.floor(seconds / 86400)} d ago`;
    return new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

/** A notice links only to a screen this workspace has (and that has not been turned off for this person). */
export const notificationLink = (link, role) => {
    if (!link) return null;
    const segment = link.split('/')[1];
    const known = role.navigation.some(([, , path]) => path.split('/')[1] === segment);
    return known ? role.basePath + link : null;
};
