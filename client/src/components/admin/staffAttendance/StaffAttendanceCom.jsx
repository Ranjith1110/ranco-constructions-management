import { useState } from 'react';
import { FiChevronLeft, FiChevronRight } from 'react-icons/fi';
import Button from '../../common/Button';
import Input from '../../common/Input';
import { Badge, Dialog, EmptyPanel, ErrorNotice, FormError, SelectField } from '../../common/projects/projectUi';
import { messageOf, useResource } from '../../common/projects/projectHooks';
import { textareaClasses } from '../../common/projects/projectStyles';
import { STATUS_LEGEND, STATUS_TONE, formatClock, formatDuration, longDate, monthTitle, shiftMonth } from '../../common/attendance/attendanceFormat';
import StaffMonitor from '../../common/attendance/monitor/StaffMonitor';
import PolicyPanel from './PolicyPanel';
import { LeaveReview, SiteVisitReview } from './ReviewPanels';
import { staffApi } from './staffApi';

const TABS = [['monitor', 'Today and locations'], ['grid', 'Monthly grid'], ['leave', 'Leave requests'], ['visits', 'Site visits'], ['policy', 'Weekly offs and holidays']];
const CELL = { present: 'text-(--cms-success)', absent: 'text-(--cms-danger)', half_day: 'text-(--cms-warning)', leave: 'text-primary', half_leave: 'text-primary', unmarked: 'text-(--cms-warning)' };

/** One day of one person: what the records say, and an append-only correction (the original check-in/out is never rewritten). */
const DayDialog = ({ staff, date, onClose, onSaved }) => {
    const { data, error } = useResource((signal) => staffApi.day(staff.id, date, signal), [staff.id, date]);
    const [values, setValues] = useState({ classification: '', check_out_at: '', reason: '' });
    const [busy, setBusy] = useState(false);
    const [formError, setFormError] = useState('');
    const day = data?.day;
    const save = async () => {
        setBusy(true); setFormError('');
        try { await staffApi.correct({ user_id: staff.id, date, classification: values.classification, reason: values.reason, ...(values.check_out_at ? { check_out_at: new Date(values.check_out_at).toISOString() } : {}) }); onSaved(); } catch (err) { setFormError(messageOf(err)); setBusy(false); }
    };
    return (
        <Dialog id="staff-day" title={`${staff.name} · ${longDate(date)}`} wide onClose={busy ? () => {} : onClose}
            footer={<><Button text="Close" variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? 'Saving…' : 'Save correction'} variant="primary" onClick={save} disabled={busy || !values.classification || !values.reason.trim()} /></>}>
            {error ? <ErrorNotice message={error} /> : !day ? <p role="status" className="text-[13px] text-(--cms-muted)">Loading…</p> : (
                <>
                    <div className="flex flex-wrap items-center gap-2"><Badge tone={STATUS_TONE[day.status]}>{day.label}</Badge>
                        {day.flags.includes('missing_checkout') && <Badge tone="warning">No check-out</Badge>}{day.flags.includes('corrected') && <Badge tone="info">Corrected</Badge>}</div>
                    <dl className="grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-4">
                        <div><dt className="text-xs text-(--cms-muted)">Check in</dt><dd className="m-0 font-semibold">{formatClock(day.check_in_at, data.timezone)}</dd></div>
                        <div><dt className="text-xs text-(--cms-muted)">Check out</dt><dd className="m-0 font-semibold">{formatClock(day.check_out_at, data.timezone)}</dd></div>
                        <div><dt className="text-xs text-(--cms-muted)">Duration</dt><dd className="m-0 font-semibold">{formatDuration(day.duration_seconds)}</dd></div>
                        <div><dt className="text-xs text-(--cms-muted)">Location</dt><dd className="m-0 font-semibold">{day.verification ? day.verification.replace('_', ' ') : '—'}</dd></div>
                    </dl>
                    {day.correction && <p className="text-xs text-(--cms-muted)">Last correction by {day.correction.corrected_by ?? 'an administrator'}: {day.correction.reason}</p>}
                    <hr className="border-(--cms-line)" />
                    <h3 className="text-sm font-semibold text-(--cms-ink)">Correct this day</h3>
                    <SelectField label="Attendance" required value={values.classification} onChange={(v) => setValues({ ...values, classification: v })} placeholder="Choose" options={[{ value: 'present', label: 'Present' }, { value: 'half_day', label: 'Half day' }, { value: 'absent', label: 'Absent' }]} />
                    {day.session && !day.check_out_at && <Input label="Missing check-out (optional)" type="datetime-local" value={values.check_out_at} onChange={(e) => setValues({ ...values, check_out_at: e.target.value })} helperText="Only if the person did check out but forgot to record it." />}
                    <label className="flex flex-col gap-1.5 text-xs font-semibold text-(--cms-ink-2)">Reason (required)
                        <textarea rows={2} maxLength={300} className={`${textareaClasses} font-normal`} value={values.reason} onChange={(e) => setValues({ ...values, reason: e.target.value })} /></label>
                    <p className="text-xs text-(--cms-muted)">The original check-in and check-out stay on record; the correction is added with your name and reason, and appears in the Audit Trail.</p>
                    <FormError message={formError} />
                </>
            )}
        </Dialog>
    );
};

const Grid = () => {
    const [month, setMonth] = useState(null);
    const [pick, setPick] = useState(null);
    const { data, error, reload } = useResource((signal) => staffApi.overview(month ?? undefined, signal), [month]);
    const shown = data?.month ?? month;
    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="cms-button" data-variant="secondary" aria-label="Previous month" disabled={!shown} onClick={() => setMonth(shiftMonth(shown, -1))}><FiChevronLeft aria-hidden="true" /></button>
                <span className="min-w-36 text-center text-sm font-semibold">{shown ? monthTitle(shown) : '…'}</span>
                <button type="button" className="cms-button" data-variant="secondary" aria-label="Next month" disabled={!shown} onClick={() => setMonth(shiftMonth(shown, 1))}><FiChevronRight aria-hidden="true" /></button>
                <Button text="This month" variant="secondary" onClick={() => setMonth(null)} disabled={month === null} />
            </div>
            {error && !data ? <ErrorNotice message={error} onRetry={reload} /> : !data ? <p role="status" className="text-[13px] text-(--cms-muted)">Loading…</p> : data.staff.length === 0 ? (
                <EmptyPanel title="No staff to show">Active Project Managers, Site Engineers, Accountants and Procurement Officers appear here.</EmptyPanel>
            ) : (
                <>
                    <div className="cms-panel max-w-full overflow-x-auto p-2">
                        <table className="border-separate border-spacing-0 text-center text-[11px]">
                            <thead><tr><th className="sticky left-0 z-10 min-w-36 bg-(--cms-surface) px-2 py-1 text-left text-xs">Staff</th>
                                {data.staff[0].days.map((d) => <th key={d.date} className="min-w-7 px-0.5 py-1 font-semibold text-(--cms-muted)">{Number(d.date.slice(8))}</th>)}
                                <th className="px-2">P</th><th className="px-2">A</th><th className="px-2">½</th><th className="px-2">L</th><th className="px-2">?</th></tr></thead>
                            <tbody>
                                {data.staff.map((s) => (
                                    <tr key={s.id}>
                                        <th scope="row" className="sticky left-0 z-10 bg-(--cms-surface) px-2 py-1 text-left text-xs font-semibold"><span className="block max-w-36 truncate">{s.name}</span></th>
                                        {s.days.map((d) => (
                                            <td key={d.date} className="p-0.5">
                                                <button type="button" disabled={d.status === 'future' || d.status === 'not_joined'} onClick={() => setPick({ staff: s, date: d.date })} aria-label={`${s.name}, ${longDate(d.date)}: ${d.code || 'upcoming'}`}
                                                    className={`h-7 w-7 rounded border border-(--cms-line) font-bold ${CELL[d.status] ?? 'text-(--cms-muted)'} ${d.flags.includes('missing_checkout') ? 'ring-1 ring-(--cms-warning)' : ''}`}>{d.status === 'pending' ? '·' : d.code}</button>
                                            </td>
                                        ))}
                                        <td className="px-2 tabular-nums">{s.summary.present_days}</td><td className="px-2 tabular-nums">{s.summary.absent_days}</td><td className="px-2 tabular-nums">{s.summary.half_days}</td><td className="px-2 tabular-nums">{s.summary.leave_days}</td><td className="px-2 tabular-nums">{s.summary.unmarked_days}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <ul className="m-0 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 text-[11px] text-(--cms-muted)">{STATUS_LEGEND.map(([s, code, label]) => <li key={s}><strong className={CELL[s] ?? ''}>{code}</strong> {label}</li>)}<li>Outlined: check-in without check-out</li></ul>
                    <p className="text-xs text-(--cms-muted)">These are the same records staff see in My Attendance. Unmarked days are not absence and no salary deduction is made from them. Select a day to review or correct it.</p>
                </>
            )}
            {pick && <DayDialog staff={pick.staff} date={pick.date} onClose={() => setPick(null)} onSaved={() => { setPick(null); reload(); }} />}
        </div>
    );
};

const StaffAttendanceCom = () => {
    const [tab, setTab] = useState('monitor');
    return (
        <div className="cms-page flex w-full flex-col">
            <div className="cms-feature-header flex flex-col gap-1">
                <p className="mb-1 text-xs font-medium text-(--cms-muted)">Administration</p>
                <h1 className="text-(--cms-ink)">Staff Attendance</h1>
                <p className="mt-2 text-[12px] font-medium text-(--cms-muted)">Registered staff only. Construction labour attendance is in Field Operations.</p>
            </div>
            <div className="cms-form-panel mt-4 flex flex-col gap-4">
                <div className="flex flex-wrap gap-1" role="tablist" aria-label="Staff attendance sections">
                    {TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className="cms-button" data-variant={tab === id ? 'primary' : 'secondary'} onClick={() => setTab(id)}>{label}</button>)}
                </div>
                <div className="cms-panel p-4" role="tabpanel">
                    {tab === 'monitor' && <StaffMonitor />}
                    {tab === 'grid' && <Grid />}
                    {tab === 'leave' && <LeaveReview />}
                    {tab === 'visits' && <SiteVisitReview />}
                    {tab === 'policy' && <PolicyPanel />}
                </div>
            </div>
        </div>
    );
};

export default StaffAttendanceCom;
