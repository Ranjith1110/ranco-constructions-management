import AuditEventCard from './AuditEventCard';
import { groupByDay } from './auditFormat';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

export const AuditFeed = ({ events, onHistory }) => {
    useLanguage();
    return (
    <div className="flex flex-col gap-5">
        {groupByDay(events).map((group) => (
            <section key={group.key} aria-label={group.label}>
                <h2 className="mb-2 text-sm font-semibold text-(--cms-ink)">{tv(group.label)}</h2>
                <ul className="flex flex-col gap-2">{group.events.map((event) => <AuditEventCard key={event.id} event={event} onHistory={onHistory} />)}</ul>
            </section>
        ))}
    </div>
);
};

export const Pager = ({ pagination, onPage, disabled }) => {
    useLanguage();
    return (
    <nav className="flex items-center justify-between gap-3 text-xs text-(--cms-ink-2)" aria-label={tr('auditTrail:AuditFeed.pagination')}>
        <span>{tr('auditTrail:msg.events', { count: pagination.total })} · {tr('common:msg.pageOf', { page: pagination.page, pages: pagination.pages })}</span>
        <span className="flex gap-2">
            <button type="button" className="cms-button" data-variant="secondary" disabled={disabled || pagination.page <= 1} onClick={() => onPage(pagination.page - 1)}>{tr('common:shared.previous')}</button>
            <button type="button" className="cms-button" data-variant="secondary" disabled={disabled || pagination.page >= pagination.pages} onClick={() => onPage(pagination.page + 1)}>{tr('common:shared.next')}</button>
        </span>
    </nav>
);
};
