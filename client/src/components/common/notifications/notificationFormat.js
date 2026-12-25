import { tr } from '../../../i18n';
import { activeLocale } from '../../../i18n/format';
export const MODULE_LABELS = {
    get projects() { return tr('common:shared.projects'); }, get change_orders() { return tr('notifications:notificationFormat.changeOrders'); }, get finance() { return tr('common:shared.finance'); }, get leads() { return tr('common:shared.leads'); }, get estimates() { return tr('notifications:notificationFormat.estimates'); }, get procurement() { return tr('notifications:notificationFormat.vendorsAndPurchasing'); },
    get inventory() { return tr('notifications:notificationFormat.inventory'); }, get assets() { return tr('notifications:notificationFormat.assets'); }, get attendance() { return tr('common:shared.attendance'); }, get account() { return tr('notifications:notificationFormat.account'); },
};

export const relativeTime = (value, now = Date.now()) => {
    const seconds = Math.max(0, Math.round((now - new Date(value).getTime()) / 1000));
    if (seconds < 60) return tr('notifications:notificationFormat.justNow');
    if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
    if (seconds < 7 * 86400) return `${Math.floor(seconds / 86400)} d ago`;
    return new Date(value).toLocaleDateString(activeLocale('en-IN'), { day: '2-digit', month: 'short', year: 'numeric' });
};

/** A notice links only to a screen this workspace has (and that has not been turned off for this person). */
export const notificationLink = (link, role) => {
    if (!link) return null;
    const segment = link.split('/')[1];
    const known = role.navigation.some(([, , path]) => path.split('/')[1] === segment);
    return known ? role.basePath + link : null;
};
