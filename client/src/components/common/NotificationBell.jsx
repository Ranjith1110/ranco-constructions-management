import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { FiBell } from 'react-icons/fi';
import { useAuth } from './auth/useAuth';
import { useRolePath } from './roleContext';
import NotificationRow from './notifications/NotificationRow';
import { useNotificationFeed } from './dashboard/notificationFeed';
import { tr, useLanguage } from '../../i18n';

// Clients and vendors have no notification policy yet; the server refuses them, so the bell stays an inert button for them.
const NOTIFIED_ROLES = ['admin', 'project_manager', 'site_engineer', 'accountant', 'procurement_officer'];

const NotificationBell = () => {
    useLanguage();
    const { user } = useAuth();
    const rolePath = useRolePath();
    const enabled = NOTIFIED_ROLES.includes(user?.role);
    const feed = useNotificationFeed({ limit: 10, enabled });
    const [open, setOpen] = useState(false);
    const box = useRef(null);

    useEffect(() => {
        if (!open) return undefined;
        const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
        const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('mousedown', away);
        document.addEventListener('keydown', esc);
        return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
    }, [open]);

    return (
        <div className="relative" ref={box}>
            <button className="cms-icon-button relative" type="button" aria-label={enabled && feed.unread ? tr('common:NotificationBell.notificationsUnread', { unread: feed.unread }) : tr('common:NotificationBell.notifications')} aria-haspopup="dialog" aria-expanded={open} title={tr('common:NotificationBell.notifications')}
                onClick={() => { if (enabled) { if (!open) feed.reload(); setOpen((v) => !v); } }}>
                <FiBell size={18} aria-hidden="true" />
                {enabled && feed.unread > 0 && <span className="absolute -end-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-(--cms-danger-fill) px-1 text-[10px] font-bold text-white" aria-hidden="true">{feed.unread > 99 ? '99+' : feed.unread}</span>}
            </button>
            {open && (
                <div role="dialog" aria-label={tr('common:NotificationBell.notifications')} className="absolute end-0 top-full z-50 mt-2 w-[min(22rem,calc(100vw-1.5rem))] rounded-lg border border-(--cms-line) bg-(--cms-surface) shadow-(--cms-shadow-pop)">
                    <div className="flex items-center justify-between border-b border-(--cms-line) px-3 py-2">
                        <p className="text-sm font-bold text-(--cms-ink)">{tr('common:NotificationBell.notifications')}</p>
                        {feed.unread > 0 && <button type="button" onClick={feed.markAll} className="text-xs font-semibold text-primary hover:underline">{tr('common:shared.markAllRead')}</button>}
                    </div>
                    <div className="max-h-[60vh] overflow-y-auto">
                        {feed.error ? <p role="alert" className="p-3 text-sm text-(--cms-danger)">{feed.error} <button type="button" className="font-semibold underline" onClick={feed.reload}>{tr('common:shared.retry')}</button></p>
                            : feed.loading ? <p className="p-3 text-sm text-(--cms-muted)">{tr('common:shared.loading')}</p>
                                : feed.items.length ? <ul className="m-0 list-none p-0">{feed.items.map((n) => <NotificationRow key={n.id} item={n} onRead={feed.markRead} onArchive={feed.archive} onNavigate={() => setOpen(false)} />)}</ul>
                                    : <p className="p-6 text-center text-sm text-(--cms-muted)">{tr('common:NotificationBell.youHaveNoNotifications')}</p>}
                    </div>
                    <div className="border-t border-(--cms-line) p-2 text-center">
                        <Link to={rolePath('/notifications')} onClick={() => setOpen(false)} className="text-sm font-semibold text-primary hover:underline">{tr('common:NotificationBell.viewAllNotifications')}</Link>
                    </div>
                </div>
            )}
        </div>
    );
};

export default NotificationBell;
