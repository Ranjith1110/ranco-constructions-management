import { Link } from 'react-router-dom';
import { FiArchive, FiCheck } from 'react-icons/fi';
import { formatDateTime } from '../projects/projectFormat';
import { useRole } from '../roleContext';
import { MODULE_LABELS, notificationLink, relativeTime } from './notificationFormat';

/** One notification: used by the topbar bell, the Command Center alerts panel and the Notification Center. */
export default function NotificationRow({ item, onRead, onArchive, onNavigate }) {
    const href = notificationLink(item.link, useRole());
    const open = () => { if (!item.is_read) onRead(item.id); onNavigate?.(); };
    return (
        <li className={`flex gap-3 border-b border-(--cms-line) px-3 py-2.5 last:border-0 ${item.is_read ? '' : 'bg-(--cms-subtle)'}`}>
            <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: item.is_read ? 'transparent' : 'var(--cms-brand, #2C59A0)' }} aria-hidden="true" />
            <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-semibold text-(--cms-ink)">{item.title}{!item.is_read && <span className="sr-only"> (unread)</span>}</p>
                <p className="break-words text-xs text-(--cms-muted)">{item.message}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-(--cms-muted)">
                    <span>{MODULE_LABELS[item.module] ?? 'General'}</span>
                    <time dateTime={item.created_at} title={formatDateTime(item.created_at)}>{relativeTime(item.created_at)}</time>
                    {href && <Link to={href} onClick={open} className="font-semibold text-primary hover:underline">Open</Link>}
                </p>
            </div>
            <div className="flex shrink-0 items-start gap-1">
                {!item.is_read && <button type="button" className="cms-icon-button" title="Mark read" aria-label={`Mark read: ${item.title}`} onClick={() => onRead(item.id)}><FiCheck size={15} aria-hidden="true" /></button>}
                {onArchive && !item.archived_at && <button type="button" className="cms-icon-button" title="Archive" aria-label={`Archive: ${item.title}`} onClick={() => onArchive(item.id)}><FiArchive size={15} aria-hidden="true" /></button>}
            </div>
        </li>
    );
}
