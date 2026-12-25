import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FiMapPin, FiRefreshCw, FiSearch } from 'react-icons/fi';
import Button from '../../Button';
import { Badge, EmptyPanel, ErrorNotice, FilterSelect } from '../../projects/projectUi';
import { useResource } from '../../projects/projectHooks';
import { attendanceApi } from '../attendanceApi';
import { formatClock, formatDuration, longDate } from '../attendanceFormat';
import AttendanceDetailDialog from './AttendanceDetailDialog';
import { tr, useLanguage } from '../../../../i18n';
import { tv } from '../../../../i18n/values';

const TONE = { working: 'success', checked_out: 'info', missing_checkout: 'warning', not_checked_in: 'neutral', on_leave: 'indigo', half_leave: 'indigo', day_off: 'purple', absent: 'danger', half_day: 'warning', corrected_present: 'success' };
const REFRESH_MS = 60000;
const roleText = (r) => r.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

const Figure = ({ label, value, hint, active, onClick }) => {
    useLanguage();
    return (onClick ? (
    <button type="button" onClick={onClick} aria-pressed={active} title={hint} className={`cms-panel min-w-0 p-3 text-start transition-colors hover:border-primary ${active ? 'border-primary' : ''}`}>
        <p className="text-xs font-semibold text-(--cms-muted)">{tv(label)}</p>
        <p className="mt-1.5 text-2xl font-bold leading-none tabular-nums text-(--cms-ink)">{value}</p>
    </button>
) : (
    <div title={hint} className="cms-panel min-w-0 p-3 text-start">
        <p className="text-xs font-semibold text-(--cms-muted)">{tv(label)}</p>
        <p className="mt-1.5 text-2xl font-bold leading-none tabular-nums text-(--cms-ink)">{value}</p>
    </div>
));
};

const Where = ({ place }) => {
    useLanguage();
    return (place.text === null ? <span className="text-(--cms-muted)">—</span> : <span className={`inline-flex min-w-0 items-start gap-1 ${place.recorded ? '' : 'text-(--cms-muted)'}`}><FiMapPin size={12} className="mt-0.5 shrink-0" aria-hidden="true" /><span className="min-w-0 break-words">{place.text}</span></span>);
};

/**
 * "Today's Staff Attendance" for Administrators and Project Managers. The server decides who may be seen (an Admin: all eligible
 * staff; a Project Manager: staff on live projects); this component only filters and displays what it is sent. `compact` is the
 * dashboard section; `summaryOnly` (Admin dashboard) shows just the summary figures with no table, filters or paging; the full version adds more rows per page. It re-reads when the tab becomes visible and once a minute while
 * visible - no sockets.
 */
const StaffMonitor = ({ compact = false, summaryOnly = false, viewAllTo = null }) => {
    useLanguage();
    const [filters, setFilters] = useState({ date: '', search: '', role: '', project_id: '', state: '' });
    const [typed, setTyped] = useState('');
    const [page, setPage] = useState(1);
    const [detail, setDetail] = useState(null);
    const limit = summaryOnly ? 1 : compact ? 5 : 15;
    const { data, error, loading, reload } = useResource((signal) => attendanceApi.monitor({ ...filters, date: filters.date || undefined, search: filters.search || undefined, role: filters.role || undefined, project_id: filters.project_id || undefined, state: filters.state || undefined, page, limit }, signal), [filters, page, limit]);

    useEffect(() => {
        const timer = setTimeout(() => { setFilters((f) => (f.search === typed.trim() ? f : { ...f, search: typed.trim() })); setPage(1); }, 300);
        return () => clearTimeout(timer);
    }, [typed]);
    const tick = useCallback(() => { if (document.visibilityState === 'visible') reload(); }, [reload]);
    useEffect(() => {
        const timer = setInterval(tick, REFRESH_MS);
        document.addEventListener('visibilitychange', tick);
        return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
    }, [tick]);

    const set = (patch) => { setFilters((f) => ({ ...f, ...patch })); setPage(1); };
    const s = data?.summary;
    const pages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
    const isToday = !data || data.is_today;

    return (
        <section className="flex flex-col gap-3" aria-labelledby="staff-monitor-title">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <h2 id="staff-monitor-title" className="text-[16px] font-bold text-(--cms-ink)">{isToday ? tr('attendance:StaffMonitor.todaysStaffAttendance') : tr('attendance:msg.staffAttendanceOn', { date: data ? longDate(data.date) : '' })}</h2>
                    <p className="mt-0.5 text-xs text-(--cms-muted)">{data ? (data.scope === 'organisation' ? tr('attendance:StaffMonitor.allEligibleStaff') : tr('attendance:StaffMonitor.staffOnYourProjects')) : ''}{data ? ` · ${tr('attendance:msg.updatedAt', { time: formatClock(data.as_of, data.timezone) })}` : ''}</p>
                </div>
                <div className="flex items-center gap-2">
                    <Button text={loading && data ? tr('attendance:StaffMonitor.refreshing') : tr('attendance:StaffMonitor.refresh')} variant="secondary" icon={FiRefreshCw} onClick={reload} />
                    {viewAllTo && <Link to={viewAllTo} className="cms-button" data-variant="primary">{tr('attendance:StaffMonitor.viewAllAttendance')}</Link>}
                </div>
            </div>

            {error && !data ? <ErrorNotice message={error} onRetry={reload} /> : !data ? <p role="status" className="text-[13px] text-(--cms-muted)">{tr('common:shared.loading')}</p> : (
                <>
                    {error && <ErrorNotice message={tr('attendance:StaffMonitor.couldNotRefresh', { error })} onRetry={reload} />}
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6" role="group" aria-label={tr('attendance:StaffMonitor.attendanceSummary')}>
                        <Figure label={tr('attendance:StaffMonitor.totalEligibleStaff')} value={s.total_eligible} hint={data.definitions.total_eligible} active={!summaryOnly && !filters.state} onClick={summaryOnly ? undefined : () => set({ state: '' })} />
                        <Figure label={tr('attendance:StaffMonitor.checkedIn')} value={s.checked_in} hint={data.definitions.checked_in} />
                        <Figure label={tr('attendance:StaffMonitor.checkedOut')} value={s.checked_out} hint={data.definitions.checked_out} active={!summaryOnly && filters.state === 'checked_out'} onClick={summaryOnly ? undefined : () => set({ state: filters.state === 'checked_out' ? '' : 'checked_out' })} />
                        <Figure label={tr('attendance:StaffMonitor.currentlyWorking')} value={s.currently_working} hint={data.definitions.currently_working} active={!summaryOnly && filters.state === 'working'} onClick={summaryOnly ? undefined : () => set({ state: filters.state === 'working' ? '' : 'working' })} />
                        <Figure label={tr('attendance:StaffMonitor.notCheckedIn')} value={s.not_checked_in} hint={data.definitions.not_checked_in} active={!summaryOnly && filters.state === 'not_checked_in'} onClick={summaryOnly ? undefined : () => set({ state: filters.state === 'not_checked_in' ? '' : 'not_checked_in' })} />
                        <Figure label={tr('attendance:StaffMonitor.onLeave')} value={s.on_leave} hint={data.definitions.on_leave} active={!summaryOnly && filters.state === 'on_leave'} onClick={summaryOnly ? undefined : () => set({ state: filters.state === 'on_leave' ? '' : 'on_leave' })} />
                    </div>
                    <p className="text-xs text-(--cms-muted)">{tr('attendance:StaffMonitor.checkedInCountsEveryoneWho')}{s.missing_checkout > 0 ? ` ${tr('attendance:msg.missingCheckout', { count: s.missing_checkout })}` : ''}</p>

                    {!summaryOnly && <>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-[repeat(5,minmax(0,1fr))]">
                        <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-(--cms-muted)">{tr('common:shared.date')}
                            <input type="date" value={filters.date || data.date} max={data.today} onChange={(e) => set({ date: e.target.value === data.today ? '' : e.target.value })} className="cms-field-control min-h-10 w-full rounded-lg border border-(--cms-line) bg-transparent px-3 text-[13px] font-medium text-(--cms-ink-2)" /></label>
                        <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-(--cms-muted)">{tr('attendance:StaffMonitor.employee')}
                            <span className="relative"><FiSearch size={14} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2" aria-hidden="true" /><input type="search" placeholder={tr('attendance:StaffMonitor.searchNameOrId')} value={typed} onChange={(e) => setTyped(e.target.value)} className="min-h-10 w-full rounded-lg border border-(--cms-line) bg-transparent ps-8 pe-3 text-[13px] font-medium text-(--cms-ink-2)" /></span></label>
                        <div className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-(--cms-muted)">{tr('common:shared.role')}
                            <FilterSelect ariaLabel={tr('common:more.t6d118c3b')} value={filters.role} onChange={(v) => set({ role: v })} options={[{ value: '', label: tr('common:shared.allRoles') }, ...data.roles.map((r) => ({ value: r, label: roleText(r) }))]} /></div>
                        <div className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-(--cms-muted)">{tr('common:shared.project')}
                            <FilterSelect ariaLabel={tr('common:more.t43617974')} value={filters.project_id} onChange={(v) => set({ project_id: v })} options={[{ value: '', label: data.projects.length > 1 ? tr('attendance:StaffMonitor.allMyProjects') : tr('common:shared.allProjects') }, ...data.projects.map((p) => ({ value: String(p.id), label: p.name }))]} /></div>
                        <div className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-(--cms-muted)">{tr('common:shared.status')}
                            <FilterSelect ariaLabel={tr('common:more.tf43653d7')} value={filters.state} onChange={(v) => set({ state: v })} options={[{ value: '', label: tr('common:shared.allStatuses') }, ...data.states]} /></div>
                    </div>

                    {data.rows.length === 0 ? (
                        <EmptyPanel title={tr('attendance:StaffMonitor.noStaffToShow')}>{data.summary.total_eligible === 0 ? tr('attendance:StaffMonitor.noStaffAreEligibleFor') : tr('attendance:StaffMonitor.noStaffMatchTheseFilters')}</EmptyPanel>
                    ) : (
                        <>
                            <div className="cms-panel hidden overflow-x-auto md:block">
                                <table className="w-full min-w-[820px] border-collapse text-start text-[13px]">
                                    <thead><tr className="text-xs text-(--cms-muted)">{['Employee', 'Role', 'Project', 'Check In', tr('common:more.t7feb2822'), 'Check Out', tr('common:more.t73ab2fc0'), 'Working Hours', 'Status', 'Action'].map((h) => <th key={h} scope="col" className="border-b border-(--cms-line) px-3 py-2 font-semibold">{tv(h)}</th>)}</tr></thead>
                                    <tbody>
                                        {data.rows.map((r) => (
                                            <tr key={r.user_id} className="border-b border-(--cms-line) last:border-0 align-top">
                                                <td className="px-3 py-2"><span className="flex items-center gap-2"><span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-(--cms-subtle) text-xs font-bold text-(--cms-ink-2)">{r.initials}</span><span className="min-w-0 font-semibold text-(--cms-ink)">{r.name}</span></span></td>
                                                <td className="px-3 py-2">{roleText(r.role)}</td>
                                                <td className="px-3 py-2">{r.project_name ?? '—'}</td>
                                                <td className="px-3 py-2 tabular-nums">{r.check_in_at ? formatClock(r.check_in_at, data.timezone) : '—'}</td>
                                                <td className="max-w-44 px-3 py-2"><Where place={r.check_in_location} /></td>
                                                <td className="px-3 py-2 tabular-nums">{r.check_out_at ? formatClock(r.check_out_at, data.timezone) : '—'}</td>
                                                <td className="max-w-44 px-3 py-2"><Where place={r.check_out_location} /></td>
                                                <td className="px-3 py-2 tabular-nums">{r.duration_seconds === null ? '—' : formatDuration(r.duration_seconds)}</td>
                                                <td className="px-3 py-2"><Badge tone={TONE[r.state]}>{r.state_label}</Badge></td>
                                                <td className="px-3 py-2">{r.check_in_at ? <button type="button" className="cms-button" data-variant="secondary" onClick={() => setDetail(r)} aria-label={tr('attendance:StaffMonitor.viewAttendanceDetailsFor', { name: r.name })}>{tr('common:shared.view')}</button> : <span className="text-(--cms-muted)">—</span>}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            <ul className="m-0 grid list-none gap-2 p-0 md:hidden">
                                {data.rows.map((r) => (
                                    <li key={r.user_id} className="cms-panel flex min-w-0 flex-col gap-2 p-3">
                                        <div className="flex items-start justify-between gap-2">
                                            <span className="flex min-w-0 items-center gap-2"><span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-(--cms-subtle) text-xs font-bold text-(--cms-ink-2)">{r.initials}</span><span className="min-w-0"><span className="block truncate text-sm font-semibold text-(--cms-ink)">{r.name}</span><span className="block text-xs text-(--cms-muted)">{roleText(r.role)}{r.project_name ? ` · ${r.project_name}` : ''}</span></span></span>
                                            <Badge tone={TONE[r.state]}>{r.state_label}</Badge>
                                        </div>
                                        <dl className="grid grid-cols-2 gap-2 text-xs">
                                            <div><dt className="text-(--cms-muted)">{tr('common:shared.in')}</dt><dd className="m-0 font-semibold tabular-nums text-(--cms-ink)">{r.check_in_at ? formatClock(r.check_in_at, data.timezone) : '—'}</dd><dd className="m-0 mt-0.5"><Where place={r.check_in_location} /></dd></div>
                                            <div><dt className="text-(--cms-muted)">{tr('attendance:StaffMonitor.out')}</dt><dd className="m-0 font-semibold tabular-nums text-(--cms-ink)">{r.check_out_at ? formatClock(r.check_out_at, data.timezone) : '—'}</dd><dd className="m-0 mt-0.5"><Where place={r.check_out_location} /></dd></div>
                                        </dl>
                                        <div className="flex items-center justify-between gap-2"><span className="text-xs text-(--cms-muted)">{tr('attendance:StaffMonitor.worked')} {r.duration_seconds === null ? '—' : formatDuration(r.duration_seconds)}</span>
                                            {r.check_in_at && <button type="button" className="cms-button" data-variant="secondary" onClick={() => setDetail(r)} aria-label={tr('attendance:StaffMonitor.viewAttendanceDetailsFor', { name: r.name })}>{tr('attendance:StaffMonitor.viewDetails')}</button>}</div>
                                    </li>
                                ))}
                            </ul>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-(--cms-muted)">
                                <span>{tr('attendance:StaffMonitor.staffPageOf', { total: data.total, page: data.page, pages })}</span>
                                <span className="flex gap-2"><Button text={tr('common:shared.previous')} variant="secondary" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} /><Button text={tr('common:shared.next')} variant="secondary" onClick={() => setPage((p) => p + 1)} disabled={page >= pages} /></span>
                            </div>
                        </>
                    )}
                    </>}
                </>
            )}
            {detail && <AttendanceDetailDialog userId={detail.user_id} date={data?.date} onClose={() => setDetail(null)} />}
        </section>
    );
};

export default StaffMonitor;
