import DashboardCard from '../DashboardCard';
import NotificationRow from '../notifications/NotificationRow';
import { Empty } from './DashboardCards';
import { tr, useLanguage } from '../../../i18n';


export function AlertsCard({ feed }) {
    useLanguage();
    const { items, unread, loading, error, reload, markRead, markAll } = feed;
    return (
        <DashboardCard title={tr('dashboard:AlertsCard.alerts')} subtitle={unread ? tr('common:more.td829b233', { unread }) : tr('dashboard:AlertsCard.allCaughtUp')} headerRight={unread > 0 ? <button type="button" onClick={markAll} className="text-sm font-semibold text-primary hover:underline">{tr('common:shared.markAllRead')}</button> : null}>
            {error ? (
                <div role="alert" className="text-sm text-(--cms-danger)">{error} <button type="button" className="font-semibold underline" onClick={reload}>{tr('common:shared.retry')}</button></div>
            ) : loading && !items.length ? <p className="text-sm text-(--cms-muted)">{tr('dashboard:AlertsCard.loadingAlerts')}</p>
                : items.length ? <ul className="m-0 list-none p-0">{items.slice(0, 6).map((n) => <NotificationRow key={n.id} item={n} onRead={markRead} />)}</ul>
                    : <Empty>{tr('dashboard:AlertsCard.noAlertsYetCompletionsReopened')}</Empty>}
        </DashboardCard>
    );
}
