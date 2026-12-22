import DashboardCard from '../DashboardCard';
import NotificationRow from '../notifications/NotificationRow';
import { Empty } from './DashboardCards';


export function AlertsCard({ feed }) {
    const { items, unread, loading, error, reload, markRead, markAll } = feed;
    return (
        <DashboardCard title="Alerts" subtitle={unread ? `${unread} unread` : 'All caught up'} headerRight={unread > 0 ? <button type="button" onClick={markAll} className="text-sm font-semibold text-primary hover:underline">Mark all read</button> : null}>
            {error ? (
                <div role="alert" className="text-sm text-(--cms-danger)">{error} <button type="button" className="font-semibold underline" onClick={reload}>Retry</button></div>
            ) : loading && !items.length ? <p className="text-sm text-(--cms-muted)">Loading alerts…</p>
                : items.length ? <ul className="m-0 list-none p-0">{items.slice(0, 6).map((n) => <NotificationRow key={n.id} item={n} onRead={markRead} />)}</ul>
                    : <Empty>No alerts yet. Completions, reopened projects, blocked or delayed phases and change order decisions will appear here.</Empty>}
        </DashboardCard>
    );
}
