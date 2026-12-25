import { useState } from 'react';
import { useAuth } from '../auth/useAuth';
import { ErrorNotice } from '../projects/projectUi';
import { useResource } from '../projects/projectHooks';
import AttendanceHistory from './AttendanceHistory';
import { LeaveForm, LeaveList } from './LeavePanel';
import MonthCalendar from './MonthCalendar';
import { SiteVisitForm, SiteVisitList } from './SiteVisitPanel';
import TodayCard from './TodayCard';
import { usePermissions } from '../permissions/permissionContext';
import { attendanceApi } from './attendanceApi';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

// My Attendance for company staff, in the approved layout. Every figure comes from the server (PostgreSQL); nothing here is
// sample data. Construction labour attendance lives in Field Operations and is a different thing.
const StatCard = ({ label, value, hint }) => {
    useLanguage();
    return (
    <div className="cms-panel p-4">
        <p className="text-xs font-semibold text-(--cms-muted)">{tv(label)}</p>
        <p className="cms-stat-value mt-2 text-2xl font-bold leading-none tracking-tight text-(--cms-ink) tabular-nums">{value}</p>
        <p className="mt-1.5 text-xs font-medium text-(--cms-muted)">{hint}</p>
    </div>
);
};

const AttendanceCom = () => {
    useLanguage();
    const { user } = useAuth();
    const { can } = usePermissions();
    const today = useResource((signal) => attendanceApi.today(signal), []);
    const [month, setMonth] = useState(null);
    const [version, setVersion] = useState(0);
    const shownMonth = month ?? today.data?.business_date?.slice(0, 7) ?? null;
    const calendar = useResource((signal) => (shownMonth ? attendanceApi.calendar(shownMonth, signal) : Promise.resolve(null)), [shownMonth, version]);
    const changed = () => { today.reload(); setVersion((v) => v + 1); };
    const s = calendar.data?.summary;

    return (
        <div className="cms-page flex w-full flex-col">
            <div>
                <p className="text-xs font-semibold text-(--cms-muted)">{tr('attendance:AttendanceCom.hi', { value: user?.name?.split(' ')[0] })}</p>
                <h1 className="mt-1 text-(--cms-ink)">{tr('attendance:AttendanceCom.myAttendance')}</h1>
            </div>
            {today.error && !today.data ? <div className="mt-4"><ErrorNotice message={today.error} onRetry={today.reload} /></div> : !today.data ? <p role="status" className="mt-4 text-[13px] text-(--cms-muted)">{tr('attendance:AttendanceCom.loadingYourAttendance')}</p> : (
                <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
                    <div className="flex min-w-0 flex-col gap-3">
                        <TodayCard key={today.data.server_time} data={today.data} onChanged={changed} />
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                            <StatCard label={tr('common:shared.present')} value={s ? s.present_days : '—'} hint={tr('attendance:AttendanceCom.daysThisMonth')} />
                            <StatCard label={tr('common:shared.absent')} value={s ? s.absent_days : '—'} hint={tr('attendance:AttendanceCom.markedByAnAdmin')} />
                            <StatCard label={tr('common:shared.halfDay')} value={s ? s.half_days : '—'} hint={tr('attendance:AttendanceCom.markedByAnAdmin')} />
                            <StatCard label={tr('common:shared.leave')} value={s ? s.leave_days : '—'} hint={s ? tr('common:more.t68fa8662', { paid_leave_days: s.paid_leave_days, unpaid_leave_days: s.unpaid_leave_days }) : tr('common:more.t7f352714')} />
                        </div>
                        {can('attendance.apply') && <LeaveForm onSaved={changed} />}
                        {can('attendance.apply') && <SiteVisitForm onSaved={changed} />}
                    </div>
                    <div className="flex min-w-0 flex-col gap-3">
                        <MonthCalendar calendar={calendar.data} month={shownMonth} onMonth={setMonth} error={calendar.error} onRetry={calendar.reload} timezone={today.data.timezone} />
                        <LeaveList refreshKey={version} onChanged={changed} />
                        <SiteVisitList refreshKey={version} onChanged={changed} />
                    </div>
                    <div className="min-w-0 lg:col-span-2"><AttendanceHistory month={shownMonth} refreshKey={version} /></div>
                </div>
            )}
        </div>
    );
};

export default AttendanceCom;
