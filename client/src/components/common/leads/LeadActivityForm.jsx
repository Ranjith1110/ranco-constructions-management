import { useState } from 'react';
import Button from '../Button';
import Input from '../Input';
import { ACTIVITY_TYPES } from './leadConstants';
import { fromInputParts } from './leadFormat';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

// Logs a call / message / meeting / visit / note. Logging never changes the lead's stage; the optional follow-up is
// only sent when a date is chosen, so leaving it empty keeps whatever follow-up the lead already has.
const LeadActivityForm = ({ onSubmit, canSchedule }) => {
    useLanguage();
    const [type, setType] = useState('call');
    const [notes, setNotes] = useState('');
    const [date, setDate] = useState('');
    const [time, setTime] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const active = ACTIVITY_TYPES.find((item) => item.id === type);

    const submit = async (event) => {
        event.preventDefault();
        if (busy) return;
        if (!notes.trim()) return setError(tr('leads:LeadActivityForm.addAFewNotesBefore'));
        if (time && !date) return setError(tr('leads:LeadActivityForm.chooseAFollowUpDate'));
        setBusy(true);
        setError('');
        try {
            await onSubmit({ activity_type: type, notes: notes.trim(), ...(date ? { next_follow_up_at: fromInputParts(date, time) } : {}) });
            setNotes('');
            setDate('');
            setTime('');
        } catch (failure) {
            setError(failure.message); // the typed notes stay so nothing is lost
        } finally {
            setBusy(false);
        }
    };

    return (
        <form onSubmit={submit} className="cms-panel flex flex-col overflow-hidden" aria-label={tr('leads:LeadActivityForm.logActivity')}>
            <div className="flex overflow-x-auto border-b border-(--cms-line) bg-(--cms-subtle) p-2 custom-scrollbar" role="group" aria-label={tr('leads:LeadActivityForm.activityType')}>
                {ACTIVITY_TYPES.map((item) => {
                    const Icon = item.icon;
                    const selected = item.id === type;
                    return (
                        <button
                            key={item.id}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => setType(item.id)}
                            className={`cms-tab flex shrink-0 items-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold transition-all ${selected ? 'bg-(--cms-brand-fill) text-(--cms-on-brand)' : 'text-(--cms-muted) hover:bg-(--cms-hover) hover:text-(--cms-ink)'}`}
                        >
                            <Icon size={14} aria-hidden="true" /> {tv(item.label)}
                        </button>
                    );
                })}
            </div>

            <div className="flex flex-col gap-3 p-3 sm:p-4">
                <textarea
                    rows="3"
                    value={notes}
                    maxLength={5000}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder={active.placeholder}
                    aria-label={tr('leads:LeadActivityForm.notes', { label: active.label })}
                    className="cms-panel w-full resize-none px-4 py-3 text-[13px] font-medium text-(--cms-ink-2) transition-all focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 dark:placeholder:text-(--cms-muted)"
                />
                {error && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{error}</p>}

                <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                    {canSchedule ? (
                        <div className="grid grid-cols-2 gap-3 sm:w-80">
                            <Input label={tr('leads:LeadActivityForm.nextFollowUpOptional')} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                            <Input label={tr('leads:LeadActivityForm.time')} type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label={tr('leads:LeadActivityForm.followUpTime')} />
                        </div>
                    ) : <p className="text-xs font-medium text-(--cms-muted)">{tr('leads:LeadActivityForm.reopenThisLeadToSchedule')}</p>}
                    <Button text={busy ? tr('leads:LeadActivityForm.logging') : tr('leads:LeadActivityForm.logActivity')} type="submit" variant="primary" disabled={busy} />
                </div>
            </div>
        </form>
    );
};

export default LeadActivityForm;
