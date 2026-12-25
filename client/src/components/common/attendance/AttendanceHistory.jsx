import { useState } from 'react';
import { FiDownload } from 'react-icons/fi';
import Button from '../Button';
import Input from '../Input';
import { Badge, EmptyPanel, ErrorNotice, FilterSelect } from '../projects/projectUi';
import { messageOf, useResource } from '../projects/projectHooks';
import { saveBlob } from '../projects/projectDownload';
import { attendanceApi } from './attendanceApi';
import AttendanceDetailDialog from './monitor/AttendanceDetailDialog';
import { LOCATION_LABEL, STATUS_TONE, formatClock, formatDuration, longDate } from './attendanceFormat';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const STATUS_OPTIONS = [['', 'All statuses'], ['present', 'Present'], ['absent', 'Absent'], ['half_day', 'Half day'], ['leave', 'Leave'], ['half_leave', 'Half-day leave'], ['weekly_off', 'Weekly off'], ['holiday', 'Holiday'], ['unmarked', 'Unmarked']].map(([value, label]) => ({ value, label }));
const PAGE = 15;

const missingNote = (d) => (d.flags.includes('missing_checkout') ? tr('common:more.t7cf5236e') : null);

/** The person's own attendance history for a month or a date range, with filters, paging, sorting and CSV export. */
const AttendanceHistory = ({ month, refreshKey }) => {
    useLanguage();
    const [range, setRange] = useState({ from: '', to: '' });
    const [status, setStatus] = useState('');
    const [order, setOrder] = useState('desc');
    const [sort, setSort] = useState('date');
    const [page, setPage] = useState(1);
    const [exporting, setExporting] = useState(false);
    const [exportError, setExportError] = useState('');
    const [detailDate, setDetailDate] = useState(null);
    const custom = Boolean(range.from && range.to);
    const params = { ...(custom ? { from: range.from, to: range.to } : { month }), status: status || undefined, sort, order, page, limit: PAGE };
    const { data, error, reload } = useResource((signal) => attendanceApi.history(params, signal), [month, range.from, range.to, status, sort, order, page, refreshKey]);
    const pages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
    const toggleSort = (key) => { if (sort === key) setOrder(order === 'asc' ? 'desc' : 'asc'); else { setSort(key); setOrder('desc'); } setPage(1); };
    const exportCsv = async () => {
        setExporting(true); setExportError('');
        try { saveBlob(await attendanceApi.exportHistory({ ...params, page: undefined, limit: undefined }), `my-attendance-${custom ? `${range.from}-to-${range.to}` : month}.csv`); } catch (err) { setExportError(messageOf(err)); }
        setExporting(false);
    };
    const sortHeader = (key, label) => <button type="button" className="font-semibold text-(--cms-ink-2)" onClick={() => toggleSort(key)} aria-label={tr('attendance:AttendanceHistory.sortBy', { label })}>{tv(label)}{sort === key ? (order === 'asc' ? ' ▲' : ' ▼') : ''}</button>;

    const details = (d) => d.check_in_at && <button type="button" className="text-xs font-semibold text-(--cms-brand) underline" onClick={() => setDetailDate(d.date)} aria-label={tr('attendance:AttendanceHistory.attendanceDetailsFor', { date: longDate(d.date) })}>{tr('attendance:AttendanceHistory.details')}</button>;

    return (
        <section className="cms-panel flex flex-col gap-3 p-4" aria-labelledby="history-title">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="history-title" className="text-[16px] font-bold text-(--cms-ink)">{tr('attendance:AttendanceHistory.attendanceHistory')}</h2>
                <Button text={exporting ? tr('attendance:AttendanceHistory.preparing') : tr('attendance:AttendanceHistory.exportCsv')} variant="secondary" icon={FiDownload} onClick={exportCsv} disabled={exporting || !data?.total} />
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <Input label={tr('attendance:AttendanceHistory.fromOptional')} type="date" value={range.from} onChange={(e) => { setRange({ ...range, from: e.target.value }); setPage(1); }} />
                <Input label={tr('attendance:AttendanceHistory.toOptional')} type="date" value={range.to} onChange={(e) => { setRange({ ...range, to: e.target.value }); setPage(1); }} />
                <div className="flex flex-col gap-1.5"><span className="text-xs font-semibold text-(--cms-ink-2)">{tr('common:shared.status')}</span><FilterSelect ariaLabel={tr('common:more.tf43653d7')} value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={STATUS_OPTIONS} /></div>
            </div>
            <p className="text-xs text-(--cms-muted)">{custom ? tr('attendance:AttendanceHistory.showingYourChosenDates') : tr('attendance:AttendanceHistory.showingTheMonthSelectedIn')}</p>
            {exportError && <p role="alert" className="text-[13px] text-(--cms-danger)">{exportError}</p>}
            {error && !data ? <ErrorNotice message={error} onRetry={reload} /> : !data ? <p role="status" className="text-[13px] text-(--cms-muted)">{tr('common:shared.loading')}</p> : data.days.length === 0 ? (
                <EmptyPanel title={tr('attendance:AttendanceHistory.noAttendanceToShow')}>{status ? tr('attendance:AttendanceHistory.noDayMatchesThisStatus') : tr('attendance:AttendanceHistory.thereIsNoAttendanceFor')}</EmptyPanel>
            ) : (
                <>
                    <div className="hidden overflow-x-auto md:block">
                        <table className="w-full text-start text-[13px]">
                            <thead><tr className="border-b border-(--cms-line)"><th className="py-2 pe-3">{sortHeader('date', 'Date')}</th><th className="pe-3">{tr('common:shared.checkIn')}</th><th className="pe-3">{tr('common:shared.checkOut')}</th><th className="pe-3">{sortHeader('duration', 'Duration')}</th><th className="pe-3">{tr('common:shared.location')}</th><th className="pe-3">{sortHeader('status', 'Status')}</th><th><span className="sr-only">{tr('attendance:AttendanceHistory.details')}</span></th></tr></thead>
                            <tbody>
                                {data.days.map((d) => (
                                    <tr key={d.date} className="border-b border-(--cms-line) last:border-0">
                                        <td className="py-2 pe-3 font-medium">{longDate(d.date)}</td>
                                        <td className="pe-3 tabular-nums">{formatClock(d.check_in_at, data.timezone)}</td>
                                        <td className="pe-3 tabular-nums">{missingNote(d) ?? formatClock(d.check_out_at, data.timezone)}</td>
                                        <td className="pe-3 tabular-nums">{formatDuration(d.duration_seconds)}</td>
                                        <td className="pe-3">{d.location_type ? LOCATION_LABEL[d.location_type] : '—'}</td>
                                        <td className="pe-3"><Badge tone={STATUS_TONE[d.status]}>{tv(d.label)}</Badge></td>
                                        <td>{details(d)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <ul className="m-0 grid list-none gap-2 p-0 md:hidden">
                        {data.days.map((d) => (
                            <li key={d.date} className="min-w-0 rounded-lg border border-(--cms-line) p-3">
                                <div className="flex items-center justify-between gap-2"><span className="font-semibold">{longDate(d.date)}</span><Badge tone={STATUS_TONE[d.status]}>{tv(d.label)}</Badge></div>
                                <p className="mt-1 text-xs text-(--cms-muted)">{tr('attendance:msg.inOut', { in: formatClock(d.check_in_at, data.timezone), out: missingNote(d) ?? formatClock(d.check_out_at, data.timezone) })} · {formatDuration(d.duration_seconds)}</p>
                                {d.location_type && <p className="text-xs text-(--cms-muted)">{LOCATION_LABEL[d.location_type]}</p>}
                                <div className="mt-1">{details(d)}</div>
                            </li>
                        ))}
                    </ul>
                    {data.total > data.limit && (
                        <div className="flex items-center justify-between text-sm"><span className="text-(--cms-muted)">{tr('attendance:AttendanceHistory.pageOf', { page: data.page, pages })}</span>
                            <div className="flex gap-2"><Button text={tr('common:shared.previous')} variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)} /><Button text={tr('common:shared.next')} variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)} /></div></div>
                    )}
                </>
            )}
            {detailDate && <AttendanceDetailDialog date={detailDate} onClose={() => setDetailDate(null)} />}
        </section>
    );
};

export default AttendanceHistory;
