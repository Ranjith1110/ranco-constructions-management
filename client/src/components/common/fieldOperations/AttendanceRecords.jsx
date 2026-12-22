import { useState } from 'react';
import { Link } from 'react-router-dom';
import Button from '../Button';
import Input from '../Input';
import { useRolePath } from '../roleContext';
import { useDebounced } from '../leads/leadHooks';
import { useResource } from '../projects/projectHooks';
import { Badge, Dialog, EmptyPanel, ErrorNotice, FilterSelect, StatCard } from '../projects/projectUi';
import { days, fieldApi, inr, showDate, STATUS, statusOf } from './fieldApi';

const RANGES = [{ value: 'today', label: 'Today' }, { value: 'last7', label: 'Last 7 days' }, { value: 'month', label: 'This month' }, { value: 'custom', label: 'Custom dates' }];
const PAGE = 15;

const Pager = ({ page, total, onPage }) => {
    const pages = Math.max(1, Math.ceil(total / PAGE));
    if (total <= PAGE) return null;
    return (
        <div className="flex items-center justify-between gap-2 border-t border-(--cms-line) px-3 py-2 text-xs text-(--cms-muted)">
            <span>Page {page} of {pages} · {total} rows</span>
            <div className="flex gap-2"><Button text="Previous" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)} /><Button text="Next" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)} /></div>
        </div>
    );
};

const HistoryDialog = ({ row, params, onClose }) => {
    const { data, error, loading, reload } = useResource((signal) => fieldApi.history({ assignment_id: row.assignment_id, range: params.range, from: params.from, to: params.to }, signal), [row.assignment_id]);
    return (
        <Dialog id="fo-history" title={`${row.name} — attendance history`} wide onClose={onClose}>
            {loading && <p aria-busy="true">Loading…</p>}{error && <ErrorNotice message={error} onRetry={reload} />}
            {data && (data.rows.length === 0 ? <p>No attendance was recorded in this period.</p> : (
                <div className="overflow-x-auto"><table className="w-full min-w-[420px] text-left"><thead><tr className="text-xs text-(--cms-muted)"><th className="py-1.5 pe-2">Date</th><th className="px-2">Status</th>{data.rows[0].earned !== undefined && <th className="px-2 text-right">Earned</th>}<th className="px-2">Updated by</th></tr></thead>
                    <tbody>{data.rows.map((r) => <tr key={r.work_date} className="border-t border-(--cms-line)"><td className="py-1.5 pe-2">{showDate(r.work_date)}</td><td className="px-2"><Badge tone={statusOf(r.status).tone}>{statusOf(r.status).label}</Badge></td>{r.earned !== undefined && <td className="px-2 text-right tabular-nums">{inr(r.earned)}</td>}<td className="px-2">{r.updated_by_name ?? '—'}{r.revisions > 1 ? ` · ${r.revisions - 1} correction${r.revisions === 2 ? '' : 's'}` : ''}</td></tr>)}</tbody></table></div>
            ))}
        </Dialog>
    );
};

const DayDialog = ({ row, onClose }) => {
    const { data, error, loading, reload } = useResource((signal) => fieldApi.daily({ project_id: row.project_id, date: row.work_date }, signal), [row.project_id, row.work_date]);
    return (
        <Dialog id="fo-day" title={`${row.project_name} — ${showDate(row.work_date)}`} wide onClose={onClose}>
            {loading && <p aria-busy="true">Loading…</p>}{error && <ErrorNotice message={error} onRetry={reload} />}
            {data && (data.workers.length === 0 ? <p>No workers were eligible on this date.</p> : (
                <ul className="divide-y divide-(--cms-line)">{data.workers.map((w) => <li key={w.assignment_id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span><span className="font-semibold text-(--cms-ink)">{w.name}</span> <span className="text-xs text-(--cms-muted)">{w.category_name ?? ''}</span></span><Badge tone={w.status ? statusOf(w.status).tone : 'neutral'}>{w.status ? statusOf(w.status).label : 'Not marked'}</Badge></li>)}</ul>
            ))}
        </Dialog>
    );
};

const Table = ({ params, onPage, page, refresh, onHistory, onDay }) => {
    const { data, error, loading, reload } = useResource((signal) => fieldApi.records({ ...params, page, limit: PAGE }, signal), [refresh]);
    if (error && !data) return <ErrorNotice message={error} onRetry={reload} />;
    if (loading && !data) return <div className="cms-panel h-32 animate-pulse" aria-busy="true" />;
    const s = data.summary;
    return (
        <div className="flex flex-col gap-3">
            <p className="text-xs text-(--cms-muted)">{showDate(data.from)} to {showDate(data.to)}</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
                <StatCard label="Present" value={s.present} /><StatCard label="Half day" value={s.half} /><StatCard label="Absent" value={s.absent} /><StatCard label="Leave" value={s.leave} />
                <StatCard label="Total days worked" value={days(s.total_days_worked)} note="Present + Half Days × 0.5" />
                {s.earned !== undefined && <StatCard label="Wages earned" value={inr(s.earned)} note="Not a payment" />}
            </div>
            {data.view === 'worker' ? (
                data.rows.length === 0 ? <EmptyPanel title="No attendance in this period">Nothing matches these filters.</EmptyPanel> : (
                    <div className="cms-panel overflow-hidden"><div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-[13px]">
                        <thead><tr className="border-b border-(--cms-line) text-xs text-(--cms-muted)"><th className="px-3 py-2">Worker</th><th className="px-2">Category</th><th className="px-2">Project</th><th className="px-2 text-right">Present</th><th className="px-2 text-right">Half</th><th className="px-2 text-right">Absent</th><th className="px-2 text-right">Leave</th><th className="px-2 text-right">Days worked</th><th className="px-3" /></tr></thead>
                        <tbody>{data.rows.map((r) => (
                            <tr key={`${r.assignment_id}`} className="border-b border-(--cms-line) last:border-0">
                                <td className="px-3 py-2 font-semibold text-(--cms-ink)">{r.name}</td><td className="px-2">{r.category_name ?? '—'}</td><td className="px-2">{r.project_name}</td>
                                <td className="px-2 text-right tabular-nums">{r.present}</td><td className="px-2 text-right tabular-nums">{r.half}</td><td className="px-2 text-right tabular-nums">{r.absent}</td><td className="px-2 text-right tabular-nums">{r.leave}</td><td className="px-2 text-right font-semibold tabular-nums">{days(r.total_days_worked)}</td>
                                <td className="px-3 text-right"><button type="button" className="text-primary hover:underline" onClick={() => onHistory(r)}>History</button></td>
                            </tr>))}</tbody></table></div><Pager page={page} total={data.total} onPage={onPage} /></div>
                )
            ) : (
                data.rows.length === 0 ? <EmptyPanel title="No attendance days in this period">Nothing matches these filters.</EmptyPanel> : (
                    <div className="cms-panel overflow-hidden"><div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-[13px]">
                        <thead><tr className="border-b border-(--cms-line) text-xs text-(--cms-muted)"><th className="px-3 py-2">Date</th><th className="px-2">Project</th><th className="px-2 text-right">Workers</th><th className="px-2 text-right">Marked</th><th className="px-2 text-right">Present</th><th className="px-2 text-right">Half</th><th className="px-2 text-right">Absent</th><th className="px-2 text-right">Leave</th><th className="px-2 text-right">Not marked</th><th className="px-3" /></tr></thead>
                        <tbody>{data.rows.map((r) => (
                            <tr key={`${r.work_date}-${r.project_id}`} className="border-b border-(--cms-line) last:border-0">
                                <td className="whitespace-nowrap px-3 py-2 font-semibold text-(--cms-ink)">{showDate(r.work_date)}</td><td className="px-2">{r.project_name}</td>
                                <td className="px-2 text-right tabular-nums">{r.total_workers ?? '—'}</td><td className="px-2 text-right tabular-nums">{r.marked}</td><td className="px-2 text-right tabular-nums">{r.present}</td><td className="px-2 text-right tabular-nums">{r.half}</td><td className="px-2 text-right tabular-nums">{r.absent}</td><td className="px-2 text-right tabular-nums">{r.leave}</td><td className="px-2 text-right tabular-nums">{r.not_marked ?? '—'}</td>
                                <td className="px-3 text-right"><button type="button" className="text-primary hover:underline" onClick={() => onDay(r)}>View</button></td>
                            </tr>))}</tbody></table></div><Pager page={page} total={data.total} onPage={onPage} />{data.note && <p className="px-3 pb-2 text-xs text-(--cms-muted)">{data.note}</p>}</div>
                )
            )}
        </div>
    );
};

const AttendanceRecords = ({ projectId, projectName, refresh, categories, canWages }) => {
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
        <section aria-label="Attendance records" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
                <h2 className="text-base font-bold text-(--cms-ink)">Attendance records</h2>
                <div role="tablist" aria-label="Report view" className="flex gap-2">{[['worker', 'By Worker'], ['day', 'By Day']].map(([k, label]) => <button key={k} role="tab" aria-selected={f.view === k} type="button" onClick={() => set('view')(k)} className={`rounded-md px-3 py-1.5 text-[13px] font-semibold ${f.view === k ? 'bg-primary text-(--cms-on-primary)' : 'cms-panel text-(--cms-ink-2)'}`}>{label}</button>)}</div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <FilterSelect ariaLabel="Project scope" value={f.scope} onChange={set('scope')} options={[{ value: 'project', label: projectName ? `Selected project: ${projectName}` : 'Selected project' }, { value: 'all', label: 'All accessible projects' }]} />
                <FilterSelect ariaLabel="Period" value={f.range} onChange={set('range')} options={RANGES} />
                {f.range === 'custom' && <><Input label="From" type="date" value={f.from} onChange={(e) => set('from')(e.target.value)} /><Input label="To" type="date" value={f.to} onChange={(e) => set('to')(e.target.value)} /></>}
                <input type="search" aria-label="Filter by worker name" placeholder="Worker name" value={f.worker} onChange={(e) => set('worker')(e.target.value)} className="cms-field-control bg-transparent px-3 py-2 text-[13px]" />
                <FilterSelect ariaLabel="Category" value={f.category_id} onChange={set('category_id')} options={[{ value: '', label: 'All categories' }, ...categories.map((c) => ({ value: String(c.id), label: c.name }))]} />
                <FilterSelect ariaLabel="Status" value={f.status} onChange={set('status')} options={[{ value: '', label: 'Any status' }, ...STATUS.map((s) => ({ value: s.key, label: s.label }))]} />
            </div>
            {f.scope === 'project' && !projectId ? <EmptyPanel title="Choose a project">Select a project above, or switch to all accessible projects.</EmptyPanel>
                : waiting ? <EmptyPanel title="Choose a From date">Pick the first day of the period.</EmptyPanel>
                    : <Table key={sig + page + refresh} params={params} page={page} onPage={setPage} refresh={refresh} onHistory={(r) => setDialog({ type: 'history', row: r })} onDay={(r) => setDialog({ type: 'day', row: r })} />}
            {canWages && <p className="text-xs text-(--cms-muted)">Wage balances and payments are managed in each project's <Link className="text-primary hover:underline" to={rolePath(projectId ? `/projects/${projectId}` : '/projects')}>Employees tab</Link>.</p>}
            {dialog?.type === 'history' && <HistoryDialog row={dialog.row} params={params} onClose={() => setDialog(null)} />}
            {dialog?.type === 'day' && <DayDialog row={dialog.row} onClose={() => setDialog(null)} />}
        </section>
    );
};

export default AttendanceRecords;
