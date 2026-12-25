import { useState } from 'react';
import { Link } from 'react-router-dom';
import Button from '../Button';
import Input from '../Input';
import { useRolePath } from '../roleContext';
import { useDebounced } from '../leads/leadHooks';
import { useResource } from '../projects/projectHooks';
import { Badge, Dialog, EmptyPanel, ErrorNotice, FilterSelect, StatCard } from '../projects/projectUi';
import { days, fieldApi, inr, showDate, STATUS, statusOf } from './fieldApi';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const RANGES = [{ value: 'today', get label() { return tr('common:shared.today'); } }, { value: 'last7', get label() { return tr('fieldOperations:AttendanceRecords.last7Days'); } }, { value: 'month', get label() { return tr('fieldOperations:AttendanceRecords.thisMonth'); } }, { value: 'custom', get label() { return tr('fieldOperations:AttendanceRecords.customDates'); } }];
const PAGE = 15;

const Pager = ({ page, total, onPage }) => {
    useLanguage();
    const pages = Math.max(1, Math.ceil(total / PAGE));
    if (total <= PAGE) return null;
    return (
        <div className="flex items-center justify-between gap-2 border-t border-(--cms-line) px-3 py-2 text-xs text-(--cms-muted)">
            <span>{tr('fieldOperations:AttendanceRecords.pageOfRows', { page, pages, total })}</span>
            <div className="flex gap-2"><Button text={tr('common:shared.previous')} variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)} /><Button text={tr('common:shared.next')} variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)} /></div>
        </div>
    );
};

const HistoryDialog = ({ row, params, onClose }) => {
    useLanguage();
    const { data, error, loading, reload } = useResource((signal) => fieldApi.history({ assignment_id: row.assignment_id, range: params.range, from: params.from, to: params.to }, signal), [row.assignment_id]);
    return (
        <Dialog id="fo-history" title={tr('fieldOperations:AttendanceRecords.attendanceHistory', { name: row.name })} wide onClose={onClose}>
            {loading && <p aria-busy="true">{tr('common:shared.loading')}</p>}{error && <ErrorNotice message={error} onRetry={reload} />}
            {data && (data.rows.length === 0 ? <p>{tr('fieldOperations:AttendanceRecords.noAttendanceWasRecordedIn')}</p> : (
                <div className="overflow-x-auto"><table className="w-full min-w-[420px] text-start"><thead><tr className="text-xs text-(--cms-muted)"><th className="py-1.5 pe-2">{tr('common:shared.date')}</th><th className="px-2">{tr('common:shared.status')}</th>{data.rows[0].earned !== undefined && <th className="px-2 text-end">{tr('common:shared.earned')}</th>}<th className="px-2">{tr('fieldOperations:AttendanceRecords.updatedBy')}</th></tr></thead>
                    <tbody>{data.rows.map((r) => <tr key={r.work_date} className="border-t border-(--cms-line)"><td className="py-1.5 pe-2">{showDate(r.work_date)}</td><td className="px-2"><Badge tone={statusOf(r.status).tone}>{tv(statusOf(r.status).label)}</Badge></td>{r.earned !== undefined && <td className="px-2 text-end tabular-nums">{inr(r.earned)}</td>}<td className="px-2">{r.updated_by_name ?? '—'}{r.revisions > 1 ? ` · ${r.revisions - 1} correction${r.revisions === 2 ? '' : 's'}` : ''}</td></tr>)}</tbody></table></div>
            ))}
        </Dialog>
    );
};

const DayDialog = ({ row, onClose }) => {
    useLanguage();
    const { data, error, loading, reload } = useResource((signal) => fieldApi.daily({ project_id: row.project_id, date: row.work_date }, signal), [row.project_id, row.work_date]);
    return (
        <Dialog id="fo-day" title={`${row.project_name} — ${showDate(row.work_date)}`} wide onClose={onClose}>
            {loading && <p aria-busy="true">{tr('common:shared.loading')}</p>}{error && <ErrorNotice message={error} onRetry={reload} />}
            {data && (data.workers.length === 0 ? <p>{tr('fieldOperations:AttendanceRecords.noWorkersWereEligibleOn')}</p> : (
                <ul className="divide-y divide-(--cms-line)">{data.workers.map((w) => <li key={w.assignment_id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span><span className="font-semibold text-(--cms-ink)">{w.name}</span> <span className="text-xs text-(--cms-muted)">{w.category_name ?? ''}</span></span><Badge tone={w.status ? statusOf(w.status).tone : 'neutral'}>{w.status ? statusOf(w.status).label : tr('fieldOperations:AttendanceRecords.notMarked')}</Badge></li>)}</ul>
            ))}
        </Dialog>
    );
};

const Table = ({ params, onPage, page, refresh, onHistory, onDay }) => {
    useLanguage();
    const { data, error, loading, reload } = useResource((signal) => fieldApi.records({ ...params, page, limit: PAGE }, signal), [refresh]);
    if (error && !data) return <ErrorNotice message={error} onRetry={reload} />;
    if (loading && !data) return <div className="cms-panel h-32 animate-pulse" aria-busy="true" />;
    const s = data.summary;
    return (
        <div className="flex flex-col gap-3">
            <p className="text-xs text-(--cms-muted)">{tr('fieldOperations:AttendanceRecords.to', { from: showDate(data.from), to: showDate(data.to) })}</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
                <StatCard label={tr('common:shared.present')} value={s.present} /><StatCard label={tr('common:shared.halfDay')} value={s.half} /><StatCard label={tr('common:shared.absent')} value={s.absent} /><StatCard label={tr('common:shared.leave')} value={s.leave} />
                <StatCard label={tr('fieldOperations:AttendanceRecords.totalDaysWorked')} value={days(s.total_days_worked)} note={tr('fieldOperations:AttendanceRecords.presentHalfDays05')} />
                {s.earned !== undefined && <StatCard label={tr('fieldOperations:AttendanceRecords.wagesEarned')} value={inr(s.earned)} note={tr('fieldOperations:AttendanceRecords.notAPayment')} />}
            </div>
            {data.view === 'worker' ? (
                data.rows.length === 0 ? <EmptyPanel title={tr('fieldOperations:AttendanceRecords.noAttendanceInThisPeriod')}>{tr('fieldOperations:AttendanceRecords.nothingMatchesTheseFilters')}</EmptyPanel> : (
                    <div className="cms-panel overflow-hidden"><div className="overflow-x-auto"><table className="w-full min-w-[720px] text-start text-[13px]">
                        <thead><tr className="border-b border-(--cms-line) text-xs text-(--cms-muted)"><th className="px-3 py-2">{tr('common:shared.worker')}</th><th className="px-2">{tr('common:shared.category')}</th><th className="px-2">{tr('common:shared.project')}</th><th className="px-2 text-end">{tr('common:shared.present')}</th><th className="px-2 text-end">{tr('fieldOperations:AttendanceRecords.half')}</th><th className="px-2 text-end">{tr('common:shared.absent')}</th><th className="px-2 text-end">{tr('common:shared.leave')}</th><th className="px-2 text-end">{tr('fieldOperations:AttendanceRecords.daysWorked')}</th><th className="px-3" /></tr></thead>
                        <tbody>{data.rows.map((r) => (
                            <tr key={`${r.assignment_id}`} className="border-b border-(--cms-line) last:border-0">
                                <td className="px-3 py-2 font-semibold text-(--cms-ink)">{r.name}</td><td className="px-2">{r.category_name ?? '—'}</td><td className="px-2">{r.project_name}</td>
                                <td className="px-2 text-end tabular-nums">{r.present}</td><td className="px-2 text-end tabular-nums">{r.half}</td><td className="px-2 text-end tabular-nums">{r.absent}</td><td className="px-2 text-end tabular-nums">{r.leave}</td><td className="px-2 text-end font-semibold tabular-nums">{days(r.total_days_worked)}</td>
                                <td className="px-3 text-end"><button type="button" className="text-primary hover:underline" onClick={() => onHistory(r)}>{tr('fieldOperations:AttendanceRecords.history')}</button></td>
                            </tr>))}</tbody></table></div><Pager page={page} total={data.total} onPage={onPage} /></div>
                )
            ) : (
                data.rows.length === 0 ? <EmptyPanel title={tr('fieldOperations:AttendanceRecords.noAttendanceDaysInThis')}>{tr('fieldOperations:AttendanceRecords.nothingMatchesTheseFilters')}</EmptyPanel> : (
                    <div className="cms-panel overflow-hidden"><div className="overflow-x-auto"><table className="w-full min-w-[720px] text-start text-[13px]">
                        <thead><tr className="border-b border-(--cms-line) text-xs text-(--cms-muted)"><th className="px-3 py-2">{tr('common:shared.date')}</th><th className="px-2">{tr('common:shared.project')}</th><th className="px-2 text-end">{tr('fieldOperations:AttendanceRecords.workers')}</th><th className="px-2 text-end">{tr('fieldOperations:AttendanceRecords.marked')}</th><th className="px-2 text-end">{tr('common:shared.present')}</th><th className="px-2 text-end">{tr('fieldOperations:AttendanceRecords.half')}</th><th className="px-2 text-end">{tr('common:shared.absent')}</th><th className="px-2 text-end">{tr('common:shared.leave')}</th><th className="px-2 text-end">{tr('fieldOperations:AttendanceRecords.notMarked')}</th><th className="px-3" /></tr></thead>
                        <tbody>{data.rows.map((r) => (
                            <tr key={`${r.work_date}-${r.project_id}`} className="border-b border-(--cms-line) last:border-0">
                                <td className="whitespace-nowrap px-3 py-2 font-semibold text-(--cms-ink)">{showDate(r.work_date)}</td><td className="px-2">{r.project_name}</td>
                                <td className="px-2 text-end tabular-nums">{r.total_workers ?? '—'}</td><td className="px-2 text-end tabular-nums">{r.marked}</td><td className="px-2 text-end tabular-nums">{r.present}</td><td className="px-2 text-end tabular-nums">{r.half}</td><td className="px-2 text-end tabular-nums">{r.absent}</td><td className="px-2 text-end tabular-nums">{r.leave}</td><td className="px-2 text-end tabular-nums">{r.not_marked ?? '—'}</td>
                                <td className="px-3 text-end"><button type="button" className="text-primary hover:underline" onClick={() => onDay(r)}>{tr('common:shared.view')}</button></td>
                            </tr>))}</tbody></table></div><Pager page={page} total={data.total} onPage={onPage} />{data.note && <p className="px-3 pb-2 text-xs text-(--cms-muted)">{data.note}</p>}</div>
                )
            )}
        </div>
    );
};

const AttendanceRecords = ({ projectId, projectName, refresh, categories, canWages }) => {
    useLanguage();
    const rolePath = useRolePath();
    const [f, setF] = useState({ scope: 'project', range: 'last7', from: '', to: '', worker: '', category_id: '', status: '', view: 'worker' });
    const [page, setPage] = useState(1);
    const [dialog, setDialog] = useState(null);
    const worker = useDebounced(f.worker);
    const set = (k) => (value) => { setF((c) => ({ ...c, [k]: value })); setPage(1); };
    const params = { view: f.view, range: f.range, from: f.range === 'custom' ? f.from : undefined, to: f.range === 'custom' ? f.to : undefined, worker: worker || undefined, category_id: f.category_id || undefined, status: f.status || undefined, project_id: f.scope === 'project' ? projectId : undefined };
    const sig = JSON.stringify(params);
    const waiting = f.range === 'custom' && !f.from;
    return (
        <section aria-label={tr('fieldOperations:AttendanceRecords.attendanceRecords')} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
                <h2 className="text-base font-bold text-(--cms-ink)">{tr('fieldOperations:AttendanceRecords.attendanceRecords')}</h2>
                <div role="tablist" aria-label={tr('fieldOperations:AttendanceRecords.reportView')} className="flex gap-2">{[['worker', 'By Worker'], ['day', 'By Day']].map(([k, label]) => <button key={k} role="tab" aria-selected={f.view === k} type="button" onClick={() => set('view')(k)} className={`rounded-md px-3 py-1.5 text-[13px] font-semibold ${f.view === k ? 'bg-primary text-(--cms-on-primary)' : 'cms-panel text-(--cms-ink-2)'}`}>{tv(label)}</button>)}</div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <FilterSelect ariaLabel={tr('common:more.t84e5deb7')} value={f.scope} onChange={set('scope')} options={[{ value: 'project', label: projectName ? tr('fieldOperations:AttendanceRecords.selectedProject', { projectName }) : tr('fieldOperations:AttendanceRecords.selectedProject2') }, { value: 'all', label: tr('fieldOperations:AttendanceRecords.allAccessibleProjects') }]} />
                <FilterSelect ariaLabel={tr('common:more.t170a28a9')} value={f.range} onChange={set('range')} options={RANGES} />
                {f.range === 'custom' && <><Input label={tr('common:shared.from')} type="date" value={f.from} onChange={(e) => set('from')(e.target.value)} /><Input label={tr('common:shared.to')} type="date" value={f.to} onChange={(e) => set('to')(e.target.value)} /></>}
                <input type="search" aria-label={tr('fieldOperations:AttendanceRecords.filterByWorkerName')} placeholder={tr('fieldOperations:AttendanceRecords.workerName')} value={f.worker} onChange={(e) => set('worker')(e.target.value)} className="cms-field-control bg-transparent px-3 py-2 text-[13px]" />
                <FilterSelect ariaLabel={tr('common:more.ta3c686e7')} value={f.category_id} onChange={set('category_id')} options={[{ value: '', label: tr('common:shared.allCategories') }, ...categories.map((c) => ({ value: String(c.id), label: c.name }))]} />
                <FilterSelect ariaLabel={tr('common:more.tbae7d5be')} value={f.status} onChange={set('status')} options={[{ value: '', label: tr('common:shared.anyStatus') }, ...STATUS.map((s) => ({ value: s.key, label: s.label }))]} />
            </div>
            {f.scope === 'project' && !projectId ? <EmptyPanel title={tr('common:shared.chooseAProject')}>{tr('fieldOperations:AttendanceRecords.selectAProjectAboveOr')}</EmptyPanel>
                : waiting ? <EmptyPanel title={tr('fieldOperations:AttendanceRecords.chooseAFromDate')}>{tr('fieldOperations:AttendanceRecords.pickTheFirstDayOf')}</EmptyPanel>
                    : <Table key={sig + page + refresh} params={params} page={page} onPage={setPage} refresh={refresh} onHistory={(r) => setDialog({ type: 'history', row: r })} onDay={(r) => setDialog({ type: 'day', row: r })} />}
            {canWages && <p className="text-xs text-(--cms-muted)">{tr('fieldOperations:AttendanceRecords.wageBalancesAndPaymentsAre')} <Link className="text-primary hover:underline" to={rolePath(projectId ? `/projects/${projectId}` : '/projects')}>{tr('fieldOperations:AttendanceRecords.employeesTab')}</Link>.</p>}
            {dialog?.type === 'history' && <HistoryDialog row={dialog.row} params={params} onClose={() => setDialog(null)} />}
            {dialog?.type === 'day' && <DayDialog row={dialog.row} onClose={() => setDialog(null)} />}
        </section>
    );
};

export default AttendanceRecords;
