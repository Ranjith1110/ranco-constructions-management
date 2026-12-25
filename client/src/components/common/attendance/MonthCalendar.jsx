import { useState } from 'react';
import { FiChevronLeft, FiChevronRight } from 'react-icons/fi';
import { ErrorNotice } from '../projects/projectUi';
import { monthTitle, formatClock, formatDuration, leadingBlanks, longDate, shiftMonth } from './attendanceFormat';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const TILE = {
    present: 'bg-emerald-50 text-(--cms-success) dark:bg-emerald-500/15',
    absent: 'bg-red-50 text-(--cms-danger) dark:bg-red-500/15',
    half_day: 'bg-amber-50 text-(--cms-warning) dark:bg-amber-500/15',
    leave: 'bg-sky-50 text-(--cms-ink-2) dark:bg-sky-500/15',
    half_leave: 'bg-sky-50 text-(--cms-ink-2) dark:bg-sky-500/15',
    weekly_off: 'bg-(--cms-hover) text-(--cms-ink-2)',
    holiday: 'bg-violet-50 text-(--cms-ink-2) dark:bg-violet-500/15',
};

/** The approved calendar: Monday-first tiles, today ringed. Days before the account's attendance start are muted and inert. */
const MonthCalendar = ({ calendar, month, onMonth, error, onRetry, timezone }) => {
    useLanguage();
    const [picked, setPicked] = useState(null);
    const shown = calendar?.month ?? month;
    const [y, m] = shown ? shown.split('-').map(Number) : [null, null];
    const detail = calendar?.days.find((d) => d.date === picked) ?? null;
    return (
        <div className="cms-panel p-4">
            <div className="flex items-center justify-between gap-2">
                <h3 className="text-[15px] font-bold text-(--cms-ink)">{tr('attendance:MonthCalendar.myAttendance')}</h3>
                <div className="flex items-center gap-3">
                    <button type="button" onClick={() => shown && onMonth(shiftMonth(shown, -1))} disabled={!shown}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-(--cms-muted) transition-colors hover:bg-(--cms-hover) hover:text-(--cms-ink)" aria-label={tr('attendance:MonthCalendar.previousMonth')}><FiChevronLeft size={16} className="rtl:-scale-x-100" /></button>
                    <span className="min-w-[116px] text-center text-[13px] font-bold text-(--cms-ink)">{shown ? monthTitle(`${y}-${String(m).padStart(2, '0')}`) : '…'}</span>
                    <button type="button" onClick={() => shown && onMonth(shiftMonth(shown, 1))} disabled={!shown}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-(--cms-muted) transition-colors hover:bg-(--cms-hover) hover:text-(--cms-ink)" aria-label={tr('attendance:MonthCalendar.nextMonth')}><FiChevronRight size={16} className="rtl:-scale-x-100" /></button>
                </div>
            </div>
            {error && !calendar ? <div className="mt-3"><ErrorNotice message={error} onRetry={onRetry} /></div> : !calendar ? <p role="status" className="mt-3 text-xs text-(--cms-muted)">{tr('common:shared.loading')}</p> : (
                <>
                    <div className="mt-3 grid grid-cols-7 gap-2 text-center">
                        {WEEKDAYS.map((d, i) => <div key={`${d}-${i}`} className="py-1 text-xs font-semibold text-(--cms-muted)">{tv(d)}</div>)}
                    </div>
                    <div className="mt-2 grid grid-cols-7 gap-1.5 sm:gap-2">
                        {Array.from({ length: leadingBlanks(calendar.month) }, (_, i) => <div key={`b${i}`} className="aspect-square" />)}
                        {calendar.days.map((d) => {
                            const notApplicable = d.status === 'not_joined';
                            const isToday = d.date === calendar.today;
                            let tone = 'bg-(--cms-subtle) text-(--cms-ink-2)';
                            if (notApplicable) tone = 'bg-transparent text-(--cms-muted) opacity-45';
                            else if (TILE[d.status]) tone = TILE[d.status];
                            if (isToday) tone = `${TILE[d.status] ?? 'bg-white text-(--cms-ink) dark:bg-(--cms-sunken)'} ring-2 ring-amber-400`;
                            if (picked === d.date) tone += ' outline-2 outline-offset-1 outline-primary';
                            const code = notApplicable ? '–' : d.status === 'future' || d.status === 'pending' ? '' : d.code;
                            return (
                                <button key={d.date} type="button" disabled={notApplicable} onClick={() => setPicked(picked === d.date ? null : d.date)} aria-pressed={picked === d.date}
                                    aria-label={`${longDate(d.date)}: ${notApplicable ? tr('common:more.te6b80925') : d.label}${isToday ? tr('common:more.te8ba1526') : ''}`}
                                    className={`flex aspect-square min-w-0 flex-col items-center justify-center rounded-lg text-xs font-bold tabular-nums transition-colors disabled:cursor-not-allowed ${tone}`}>
                                    <span>{Number(d.date.slice(8))}</span>
                                    {code && <span className={`mt-0.5 text-[10px] font-semibold sm:text-xs ${d.status === 'unmarked' ? 'text-(--cms-warning)' : ''}`}>{code}</span>}
                                </button>
                            );
                        })}
                    </div>
                    {detail && (
                        <div className="mt-3 rounded-lg border border-(--cms-line) p-3 text-xs text-(--cms-ink-2)" role="status">
                            <p className="font-semibold text-(--cms-ink)">{longDate(detail.date)} · {tv(detail.label)}{detail.holiday ? ` (${detail.holiday})` : ''}</p>
                            {detail.check_in_at && <p className="mt-1">{tr('attendance:msg.inOut', { in: formatClock(detail.check_in_at, timezone), out: detail.check_out_at ? formatClock(detail.check_out_at, timezone) : tr('attendance:msg.notRecorded') })} · {formatDuration(detail.duration_seconds)}</p>}
                            {detail.check_in_at && <p className="mt-1 text-(--cms-muted)">{detail.check_in_address ?? (detail.check_in_location_recorded ? tr('attendance:MonthCalendar.locationRecorded') : tr('attendance:MonthCalendar.locationNotRecorded'))}</p>}
                            {detail.flags.includes('missing_checkout') && <p className="mt-1 font-medium text-(--cms-warning)">{tr('attendance:MonthCalendar.noCheckOutWasRecorded')}</p>}
                            {detail.status === 'unmarked' && <p className="mt-1 text-(--cms-muted)">{tr('attendance:MonthCalendar.noRecordForThisDay')}</p>}
                        </div>
                    )}
                    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-(--cms-line) pt-4 text-xs text-(--cms-muted)">
                        <span>{tr('attendance:MonthCalendar.weeklyOffs')} <strong className="font-bold text-(--cms-ink)">{calendar.summary.weekly_offs}</strong></span>
                        <span>{tr('attendance:MonthCalendar.holidays')} <strong className="font-bold text-(--cms-ink)">{calendar.summary.holidays}</strong></span>
                        <span>{tr('attendance:MonthCalendar.unmarked')} <strong className="font-bold text-(--cms-ink)">{calendar.summary.unmarked_days}</strong></span>
                        {calendar.summary.not_applicable_days > 0 && <span>{tr('attendance:MonthCalendar.beforeStart')} <strong className="font-bold text-(--cms-ink)">{calendar.summary.not_applicable_days}</strong></span>}
                        <span>{tr('common:shared.attendance')} <strong className="font-bold text-(--cms-ink)">{calendar.summary.attendance_percentage === null ? '—' : `${calendar.summary.attendance_percentage}%`}</strong></span>
                    </div>
                    <p className="mt-2 text-[11px] text-(--cms-muted)">{tr('attendance:MonthCalendar.pPresentAAbsentHalf')}</p>
                </>
            )}
        </div>
    );
};

export default MonthCalendar;
