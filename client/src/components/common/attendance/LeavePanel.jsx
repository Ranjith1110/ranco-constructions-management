import { useState } from 'react';
import { FiCalendar, FiCheckCircle, FiChevronDown } from 'react-icons/fi';
import { Badge, ConfirmDialog, ErrorNotice, FormError } from '../projects/projectUi';
import { messageOf, useResource } from '../projects/projectHooks';
import { attendanceApi } from './attendanceApi';
import { LEAVE_TYPE_LABEL, REQUEST_TONE, longDate, newKey } from './attendanceFormat';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const inputClasses = 'w-full rounded-lg border border-(--cms-line) bg-white px-3 py-2.5 text-[13px] font-medium text-(--cms-ink-2) shadow-sm outline-none transition-all duration-200 hover:border-(--cms-line-strong) focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:cursor-not-allowed disabled:bg-(--cms-subtle) disabled:opacity-60 dark:bg-(--cms-sunken) dark:placeholder:text-(--cms-muted) dark:focus:border-primary';
const EMPTY = { leave_type: 'casual', from_date: '', to_date: '', half_day: false, reason: '' };

/** "Apply for leave" (the approved inline form) wired to the real request API. */
export const LeaveForm = ({ onSaved }) => {
    useLanguage();
    const [values, setValues] = useState(EMPTY);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [sent, setSent] = useState(false);
    const [key, setKey] = useState(newKey);
    const set = (patch) => { setSent(false); setValues((v) => ({ ...v, ...patch })); };
    const submit = async (event) => {
        event.preventDefault();
        if (!values.from_date) { setError(tr('attendance:LeavePanel.chooseTheFirstDayOf')); return; }
        if (!values.reason.trim()) { setError(tr('attendance:LeavePanel.giveAReasonForThe')); return; }
        setBusy(true); setError('');
        try {
            await attendanceApi.applyLeave({ ...values, to_date: values.half_day ? values.from_date : (values.to_date || values.from_date) }, key);
            setValues(EMPTY); setKey(newKey()); setSent(true); onSaved();
        } catch (err) { setError(messageOf(err)); }
        setBusy(false);
    };
    return (
        <form onSubmit={submit} noValidate className="cms-panel p-4">
            <h3 className="flex items-center gap-2 text-[15px] font-bold text-(--cms-ink)"><FiCalendar size={16} className="text-(--cms-ink-2)" aria-hidden="true" />{tr('attendance:LeavePanel.applyForLeave')}</h3>
            <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="flex flex-col gap-1.5">
                    <label htmlFor="leave-type" className="text-xs font-semibold text-(--cms-muted)">{tr('common:shared.type')}</label>
                    <div className="cms-field-control group relative pe-8">
                        <select id="leave-type" value={values.leave_type} onChange={(e) => set({ leave_type: e.target.value })} className="w-full cursor-pointer appearance-none bg-transparent text-[13px] font-medium text-(--cms-ink-2) outline-none">
                            {Object.entries(LEAVE_TYPE_LABEL).map(([value, label]) => <option key={value} value={value}>{tv(label)}</option>)}
                        </select>
                        <FiChevronDown size={15} className="pointer-events-none absolute end-3 text-(--cms-muted)" aria-hidden="true" />
                    </div>
                </div>
                <div className="flex flex-col gap-1.5">
                    <label htmlFor="leave-from" className="text-xs font-semibold text-(--cms-muted)">{tr('common:shared.from')}</label>
                    <input id="leave-from" type="date" value={values.from_date} onChange={(e) => set({ from_date: e.target.value })} className={inputClasses} />
                </div>
                <div className="flex flex-col gap-1.5">
                    <label htmlFor="leave-to" className="text-xs font-semibold text-(--cms-muted)">{tr('common:shared.to')}</label>
                    <input id="leave-to" type="date" value={values.half_day ? values.from_date : values.to_date} min={values.from_date} disabled={values.half_day} onChange={(e) => set({ to_date: e.target.value })} className={inputClasses} />
                </div>
            </div>
            <label className="mt-4 inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-(--cms-ink-2)">
                <input type="checkbox" checked={values.half_day} onChange={(e) => set({ half_day: e.target.checked })} className="h-4 w-4 rounded border-(--cms-line-strong) text-primary focus:ring-primary dark:bg-(--cms-sunken)" />
                {tr('attendance:LeavePanel.halfDaySingleDate')}
            </label>
            <div className="mt-4 flex flex-col gap-1.5">
                <label htmlFor="leave-reason" className="text-xs font-semibold text-(--cms-muted)">{tr('common:shared.reason')}</label>
                <textarea id="leave-reason" rows="3" maxLength={500} value={values.reason} onChange={(e) => set({ reason: e.target.value })} className={`${inputClasses} resize-none`} />
            </div>
            <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs font-medium text-(--cms-muted)">{tr('attendance:LeavePanel.weeklyOffsAndHolidaysArent')}</p>
                <button type="submit" disabled={busy} className="shrink-0 rounded-lg bg-(--cms-brand-fill) px-5 py-2.5 text-xs font-semibold text-(--cms-on-brand) transition-colors hover:bg-(--cms-brand-hover) disabled:opacity-60">{busy ? tr('common:shared.sending') : tr('attendance:LeavePanel.sendRequest')}</button>
            </div>
            <FormError message={error} />
            {sent && <p role="status" className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-(--cms-success)"><FiCheckCircle size={14} aria-hidden="true" /> {tr('attendance:LeavePanel.leaveRequestSent')}</p>}
        </form>
    );
};

/** "My leave requests": real requests with their review result. */
export const LeaveList = ({ refreshKey, onChanged }) => {
    useLanguage();
    const [cancelling, setCancelling] = useState(null);
    const [busy, setBusy] = useState(false);
    const [cancelError, setCancelError] = useState('');
    const { data, error, reload } = useResource((signal) => attendanceApi.leave({ limit: 50 }, signal), [refreshKey]);
    const cancel = async () => {
        setBusy(true); setCancelError('');
        try { await attendanceApi.cancelLeave(cancelling.id); setCancelling(null); reload(); onChanged(); } catch (err) { setCancelError(messageOf(err)); }
        setBusy(false);
    };
    return (
        <div className="cms-panel p-4">
            <h3 className="text-[15px] font-bold text-(--cms-ink)">{tr('attendance:LeavePanel.myLeaveRequests')}</h3>
            {error && !data ? <div className="mt-3"><ErrorNotice message={error} onRetry={reload} /></div> : !data ? <p role="status" className="mt-3 text-xs text-(--cms-muted)">{tr('common:shared.loading')}</p> : data.leaves.length === 0 ? (
                <p className="mt-3 text-xs font-medium text-(--cms-muted)">{tr('attendance:LeavePanel.noRequestsYet')}</p>
            ) : (
                <div className="mt-4 flex flex-col divide-y divide-(--cms-line)">
                    {data.leaves.map((l) => (
                        <div key={l.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                            <div className="min-w-0">
                                <p className="text-xs font-bold text-(--cms-ink)">{tr('attendance:msg.typedLeave', { type: LEAVE_TYPE_LABEL[l.leave_type] })} {l.half_day ? tr('attendance:LeavePanel.halfDay') : ''}</p>
                                <p className="mt-0.5 text-xs font-medium text-(--cms-muted)">{l.from_date === l.to_date ? longDate(l.from_date) : `${longDate(l.from_date)} → ${longDate(l.to_date)}`} · {tr('attendance:msg.days', { count: Number(l.days) })}{l.pay_class ? ` · ${l.pay_class}` : ''}</p>
                                <p className="mt-1 break-words text-xs text-(--cms-ink-2)">{l.reason}</p>
                                {l.reviewed_at && <p className="mt-1 text-xs text-(--cms-muted)">{tr('attendance:msg.reviewedBy', { status: l.status === 'approved' ? tr('common:shared.approved') : tr('common:shared.rejected'), name: l.reviewed_by_name ?? tr('attendance:msg.anAdministrator'), date: longDate(l.reviewed_at) })}{l.review_notes ? `: ${l.review_notes}` : ''}</p>}
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center gap-2">
                                <Badge tone={REQUEST_TONE[l.status]}>{l.status[0].toUpperCase() + l.status.slice(1)}</Badge>
                                {(l.status === 'pending' || l.status === 'approved') && <button type="button" className="cms-button" data-variant="secondary" onClick={() => { setCancelError(''); setCancelling(l); }}>{tr('common:shared.cancel')}</button>}
                            </div>
                        </div>
                    ))}
                </div>
            )}
            {cancelling && <ConfirmDialog id="leave-cancel" title={tr('attendance:LeavePanel.cancelThisLeaveRequest')} confirmText={tr('attendance:msg.cancelRequest')} busy={busy} error={cancelError} onConfirm={cancel} onCancel={() => setCancelling(null)}>{cancelling.to_date !== cancelling.from_date ? tr('attendance:msg.cancelLeaveRange', { from: longDate(cancelling.from_date), to: longDate(cancelling.to_date) }) : tr('attendance:msg.cancelLeaveDay', { date: longDate(cancelling.from_date) })}</ConfirmDialog>}
        </div>
    );
};

