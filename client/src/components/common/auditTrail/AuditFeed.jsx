import AuditEventCard from './AuditEventCard';
import { groupByDay } from './auditFormat';

export const AuditFeed = ({ events, onHistory }) => (
    <div className="flex flex-col gap-5">
        {groupByDay(events).map((group) => (
            <section key={group.key} aria-label={group.label}>
                <h2 className="mb-2 text-sm font-semibold text-(--cms-ink)">{group.label}</h2>
                <ul className="flex flex-col gap-2">{group.events.map((event) => <AuditEventCard key={event.id} event={event} onHistory={onHistory} />)}</ul>
            </section>
        ))}
    </div>
);

export const Pager = ({ pagination, onPage, disabled }) => (
    <nav className="flex items-center justify-between gap-3 text-xs text-(--cms-ink-2)" aria-label="Pagination">
        <span>{pagination.total} event{pagination.total === 1 ? '' : 's'} · page {pagination.page} of {pagination.pages}</span>
        <span className="flex gap-2">
            <button type="button" className="cms-button" data-variant="secondary" disabled={disabled || pagination.page <= 1} onClick={() => onPage(pagination.page - 1)}>Previous</button>
            <button type="button" className="cms-button" data-variant="secondary" disabled={disabled || pagination.page >= pagination.pages} onClick={() => onPage(pagination.page + 1)}>Next</button>
        </span>
    </nav>
);
