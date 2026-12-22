import { useState } from 'react';
import { FiCalendar } from 'react-icons/fi';
import Input from '../Input';
import { formatDate, formatTime, followUpInfo, fromInputParts, quickFollowUp, toInputParts } from './leadFormat';

const QUICK = [
    { label: 'Tomorrow', days: 1 },
    { label: 'In 3 days', days: 3 },
    { label: 'Next week', days: 7 },
];

const STATUS_STYLE = {
    overdue: 'bg-(--cms-danger-bg) text-(--cms-danger)',
    due_today: 'bg-(--cms-warning-bg) text-(--cms-warning)',
    upcoming: 'bg-(--cms-info-bg) text-(--cms-info)',
};
const STATUS_TEXT = { overdue: 'Overdue', due_today: 'Due today', upcoming: 'Upcoming' };

// Next follow-up panel: shows the saved schedule and saves a change as soon as it is made (quick buttons or date/time).
const LeadFollowUp = ({ lead, onSet, onClear, disabled }) => {
    const [error, setError] = useState('');
    const parts = toInputParts(lead.next_follow_up_at);
    const info = followUpInfo(lead);
    const closed = info.status === 'inactive';

    const save = async (instant) => {
        setError('');
        try {
            await onSet(instant);
        } catch (failure) {
            setError(failure.message);
        }
    };

    return (
        <div className="cms-panel flex flex-col gap-3 p-4">
            <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-xs font-semibold text-(--cms-muted)"><FiCalendar size={14} /> Next follow-up</h2>
                {lead.next_follow_up_at && !closed && (
                    <button type="button" disabled={disabled} onClick={async () => { setError(''); try { await onClear(); } catch (f) { setError(f.message); } }} className="text-xs font-semibold text-(--cms-muted) hover:text-(--cms-danger) disabled:opacity-60">
                        Clear
                    </button>
                )}
            </div>

            {lead.next_follow_up_at ? (
                <div className="flex flex-wrap items-center gap-2">
                    <p className="text-lg font-bold text-(--cms-ink)">{formatDate(lead.next_follow_up_at)}, {formatTime(lead.next_follow_up_at)}</p>
                    {!closed && <span className="text-xs font-medium text-(--cms-muted)">({info.label})</span>}
                    {STATUS_STYLE[info.status] && <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[info.status]}`}>{STATUS_TEXT[info.status]}</span>}
                </div>
            ) : (
                <p className="text-[13px] font-medium text-(--cms-muted)">No follow-up scheduled.</p>
            )}

            {closed ? (
                <p className="text-xs font-medium text-(--cms-muted)">Closed leads are left out of follow-up reminders. Reopen the lead to schedule one.</p>
            ) : (
                <>
                    <div className="flex flex-wrap gap-2">
                        {QUICK.map((item) => (
                            <button key={item.label} type="button" disabled={disabled} onClick={() => save(quickFollowUp(item.days, lead.next_follow_up_at))} className="rounded-md border border-(--cms-line) bg-(--cms-subtle) px-2.5 py-1.5 text-[11px] font-semibold text-(--cms-ink-2) transition-colors hover:border-(--cms-line-strong) disabled:opacity-60">
                                {item.label}
                            </button>
                        ))}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        <Input type="date" aria-label="Follow-up date" disabled={disabled} value={parts.date} onChange={(e) => e.target.value && save(fromInputParts(e.target.value, parts.time))} />
                        <Input type="time" aria-label="Follow-up time" disabled={disabled || !parts.date} value={parts.time} onChange={(e) => e.target.value && save(fromInputParts(parts.date, e.target.value))} />
                    </div>
                </>
            )}
            {error && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{error}</p>}
        </div>
    );
};

export default LeadFollowUp;
