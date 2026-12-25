import { FiArchive, FiAward, FiCalendar, FiEdit2, FiPlus, FiRepeat, FiRotateCcw, FiSliders, FiUserCheck, FiXCircle } from 'react-icons/fi';
import Button from '../Button';
import { ACTIVITY_TYPES, stageLabel } from './leadConstants';
import { formatDateTime } from './leadFormat';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const isInstant = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value);

// Body text for a system event; follow-up entries show the actual dates instead of repeating the title.
const describe = (event) => {
    if (event.event_type === 'stage_changed') return tr('leads:LeadTimeline.status', { previous_value: stageLabel(event.previous_value), new_value: stageLabel(event.new_value) });
    const before = isInstant(event.previous_value) ? formatDateTime(event.previous_value) : null;
    const after = isInstant(event.new_value) ? formatDateTime(event.new_value) : null;
    if (event.event_type === 'follow_up_set' && after) return tr('leads:LeadTimeline.followUpSetFor', { after });
    if (event.event_type === 'follow_up_rescheduled' && before && after) return tr('leads:LeadTimeline.followUpMovedFromTo', { before, after });
    if (event.event_type === 'follow_up_cleared' && before) return tr('leads:LeadTimeline.followUpForRemoved', { before });
    return event.notes;
};

const SYSTEM_ICONS = {
    created: FiPlus,
    updated: FiEdit2,
    stage_changed: FiRepeat,
    owner_changed: FiUserCheck,
    priority_changed: FiSliders,
    follow_up_set: FiCalendar,
    follow_up_rescheduled: FiCalendar,
    follow_up_cleared: FiCalendar,
    converted: FiAward,
    lost: FiXCircle,
    reopened: FiRotateCcw,
    archived: FiArchive,
};

const TONES = {
    converted: 'bg-(--cms-success-bg) text-(--cms-success)',
    lost: 'bg-(--cms-danger-bg) text-(--cms-danger)',
};

// Shows the saved history exactly as the server returned it (newest first). Nothing is derived from the current stage.
const LeadTimeline = ({ events, loading, hasMore, onLoadMore, loadingMore }) => {
    useLanguage();
    return (
    <div className="cms-panel flex flex-col p-4">
        <h2 className="mb-4 text-xs font-semibold text-(--cms-muted)">{tr('leads:LeadTimeline.timeline')}</h2>

        {loading && <p className="py-6 text-center text-[13px] text-(--cms-muted)">{tr('leads:LeadTimeline.loadingTimeline')}</p>}

        {!loading && events.length === 0 && <p className="py-6 text-center text-[13px] text-(--cms-muted)">{tr('leads:LeadTimeline.noActivityRecordedYet')}</p>}

        {!loading && events.length > 0 && (
            <ol className="relative flex flex-col">
                <span className="absolute bottom-3 left-3 top-3 w-[2px] -translate-x-1/2 bg-(--cms-hover)" aria-hidden="true" />
                {events.map((event) => {
                    const manual = event.event_type === 'activity';
                    const activity = manual ? ACTIVITY_TYPES.find((type) => type.id === event.activity_type) : null;
                    const Icon = manual ? (activity?.icon ?? FiEdit2) : (SYSTEM_ICONS[event.event_type] ?? FiRepeat);
                    const tone = manual ? 'bg-(--cms-warning-bg) text-(--cms-warning)' : (TONES[event.event_type] ?? 'bg-(--cms-hover) text-(--cms-muted)');
                    const heading = manual ? event.title : event.event_type === 'created' ? 'System' : event.title;
                    return (
                        <li key={event.id} className="relative flex gap-3 pb-4 last:pb-0">
                            <span className={`relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ring-4 ring-(--cms-surface) ${tone}`}>
                                <Icon size={11} aria-hidden="true" />
                            </span>
                            <div className="min-w-0">
                                <p className="flex flex-wrap items-center gap-x-2 text-xs font-bold text-(--cms-ink-2)">
                                    {tv(heading)}
                                    <span className="font-medium text-(--cms-muted)">
                                        {formatDateTime(event.created_at)}{event.performed_by_name ? ` · ${event.performed_by_name}` : ''}
                                    </span>
                                </p>
                                <p className={`mt-0.5 whitespace-pre-wrap break-words text-[13px] ${manual ? 'font-medium text-(--cms-ink)' : 'text-(--cms-ink-2)'}`}>
                                    {describe(event)}
                                </p>
                            </div>
                        </li>
                    );
                })}
            </ol>
        )}

        {hasMore && (
            <div className="mt-4 flex justify-center">
                <Button text={loadingMore ? tr('common:shared.loading') : tr('common:shared.loadMore')} variant="secondary" disabled={loadingMore} onClick={onLoadMore} />
            </div>
        )}
    </div>
);
};

export default LeadTimeline;
