import { useState } from 'react';
import { ErrorNotice, FilterSelect, EmptyPanel } from '../projects/projectUi';
import { useNotificationFeed } from '../dashboard/notificationFeed';
import { useDebounced } from '../leads/leadHooks';
import NotificationRow from './NotificationRow';
import { MODULE_LABELS } from './notificationFormat';

const TABS = [['all', 'All'], ['unread', 'Unread'], ['read', 'Read'], ['archived', 'Archived']];

export default function NotificationCenterCom() {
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
                    <h1 className="text-xl font-bold text-(--cms-ink)">Notifications</h1>
                    <p className="text-sm text-(--cms-muted)">{feed.unread ? `${feed.unread} unread` : 'All caught up'}</p>
                </div>
                {feed.unread > 0 && <button type="button" onClick={feed.markAll} className="min-h-10 text-sm font-semibold text-primary hover:underline">Mark all read</button>}
            </div>

            <div className="flex flex-wrap items-center gap-2">
                <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
                    {TABS.map(([value, label]) => (
                        <button key={value} type="button" aria-pressed={status === value} onClick={() => setStatus(value)}
                            className={`min-h-10 rounded-md border px-3 text-sm font-semibold ${status === value ? 'border-primary bg-(--cms-subtle) text-primary' : 'border-(--cms-line) text-(--cms-muted)'}`}>{label}</button>
                    ))}
                </div>
                <FilterSelect ariaLabel="Module" value={module} onChange={(v) => { setModule(v); setType(''); }} options={[{ value: '', label: 'All modules' }, ...feed.filters.modules.map((m) => ({ value: m, label: MODULE_LABELS[m] ?? m }))]} />
                <FilterSelect ariaLabel="Type" value={type} onChange={setType} options={[{ value: '', label: 'All types' }, ...feed.filters.types]} />
                <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search notifications" aria-label="Search notifications" maxLength={80}
                    className="min-h-10 min-w-0 flex-1 rounded-md border border-(--cms-line) bg-(--cms-surface) px-3 text-sm text-(--cms-ink)" />
            </div>

            {feed.error && <ErrorNotice message={feed.error} onRetry={feed.reload} />}
            {feed.loading ? <p className="text-sm text-(--cms-muted)">Loading…</p>
                : feed.items.length ? (
                    <div className="overflow-hidden rounded-lg border border-(--cms-line) bg-(--cms-surface)">
                        <ul className="m-0 list-none p-0">{feed.items.map((n) => <NotificationRow key={n.id} item={n} onRead={feed.markRead} onArchive={feed.archive} />)}</ul>
                    </div>
                ) : !feed.error && <EmptyPanel title={filtered ? 'Nothing matches' : 'No notifications'}>{filtered ? 'Change the filters or the search to see other notifications.' : 'You will be told here when something needs your attention.'}</EmptyPanel>}
            {feed.hasMore && <div className="text-center"><button type="button" onClick={feed.loadMore} className="min-h-10 text-sm font-semibold text-primary hover:underline">Load more</button></div>}
        </div>
    );
}
