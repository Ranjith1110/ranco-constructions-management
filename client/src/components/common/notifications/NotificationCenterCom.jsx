import { useState } from 'react';
import { ErrorNotice, FilterSelect, EmptyPanel } from '../projects/projectUi';
import { useNotificationFeed } from '../dashboard/notificationFeed';
import { useDebounced } from '../leads/leadHooks';
import NotificationRow from './NotificationRow';
import { MODULE_LABELS } from './notificationFormat';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const TABS = [['all', 'All'], ['unread', 'Unread'], ['read', 'Read'], ['archived', 'Archived']];

export default function NotificationCenterCom() {
    useLanguage();
    const [status, setStatus] = useState('all');
    const [module, setModule] = useState('');
    const [type, setType] = useState('');
    const [text, setText] = useState('');
    const search = useDebounced(text.trim(), 300);
    const feed = useNotificationFeed({ limit: 20, status, module, type, search });
    const filtered = Boolean(module || type || search || status !== 'all');
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <h1 className="text-xl font-bold text-(--cms-ink)">{tr('notifications:NotificationCenterCom.notifications')}</h1>
                    <p className="text-sm text-(--cms-muted)">{feed.unread ? `${feed.unread} unread` : tr('notifications:NotificationCenterCom.allCaughtUp')}</p>
                </div>
                {feed.unread > 0 && <button type="button" onClick={feed.markAll} className="min-h-10 text-sm font-semibold text-primary hover:underline">{tr('common:shared.markAllRead')}</button>}
            </div>

            <div className="flex flex-wrap items-center gap-2">
                <div role="group" aria-label={tr('notifications:NotificationCenterCom.show')} className="flex flex-wrap gap-1">
                    {TABS.map(([value, label]) => (
                        <button key={value} type="button" aria-pressed={status === value} onClick={() => setStatus(value)}
                            className={`min-h-10 rounded-md border px-3 text-sm font-semibold ${status === value ? 'border-primary bg-(--cms-subtle) text-primary' : 'border-(--cms-line) text-(--cms-muted)'}`}>{tv(label)}</button>
                    ))}
                </div>
                <FilterSelect ariaLabel={tr('common:more.tb8ff0289')} value={module} onChange={(v) => { setModule(v); setType(''); }} options={[{ value: '', label: tr('common:shared.allModules') }, ...feed.filters.modules.map((m) => ({ value: m, label: MODULE_LABELS[m] ?? m }))]} />
                <FilterSelect ariaLabel={tr('common:more.t3deb7456')} value={type} onChange={setType} options={[{ value: '', label: tr('notifications:NotificationCenterCom.allTypes') }, ...feed.filters.types]} />
                <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={tr('notifications:NotificationCenterCom.searchNotifications')} aria-label={tr('notifications:NotificationCenterCom.searchNotifications')} maxLength={80}
                    className="min-h-10 min-w-0 flex-1 rounded-md border border-(--cms-line) bg-(--cms-surface) px-3 text-sm text-(--cms-ink)" />
            </div>

            {feed.error && <ErrorNotice message={feed.error} onRetry={feed.reload} />}
            {feed.loading ? <p className="text-sm text-(--cms-muted)">{tr('common:shared.loading')}</p>
                : feed.items.length ? (
                    <div className="overflow-hidden rounded-lg border border-(--cms-line) bg-(--cms-surface)">
                        <ul className="m-0 list-none p-0">{feed.items.map((n) => <NotificationRow key={n.id} item={n} onRead={feed.markRead} onArchive={feed.archive} />)}</ul>
                    </div>
                ) : !feed.error && <EmptyPanel title={filtered ? tr('notifications:NotificationCenterCom.nothingMatches') : tr('notifications:NotificationCenterCom.noNotifications')}>{filtered ? tr('notifications:NotificationCenterCom.changeTheFiltersOrThe') : tr('notifications:NotificationCenterCom.youWillBeToldHere')}</EmptyPanel>}
            {feed.hasMore && <div className="text-center"><button type="button" onClick={feed.loadMore} className="min-h-10 text-sm font-semibold text-primary hover:underline">{tr('common:shared.loadMore')}</button></div>}
        </div>
    );
}
