import { useState } from 'react';
import { FiDollarSign, FiEdit2, FiPlus, FiSearch } from 'react-icons/fi';
import Button from '../../Button';
import Input from '../../Input';
import { useDebounced } from '../../leads/leadHooks';
import { businessDate } from '../../leads/leadFormat';
import { formatDate, formatINR } from '../projectFormat';
import { projectApi } from '../projectApi';
import { messageOf, useResource } from '../projectHooks';
import { Badge, EmptyPanel, ErrorNotice, FilterSelect, StatCard } from '../projectUi';
import { BulkPayDialog, LabourFormDialog, PayDialog } from './LabourDialogs';
import { LabourPaymentHistory } from './LabourPaymentHistory';

const MARKS = [['present', 'P', 'Present'], ['half', '½', 'Half day'], ['absent', 'A', 'Absent'], ['leave', 'L', 'Leave']];
const TONE = { present: 'success', half: 'warning', absent: 'danger', leave: 'info' };
const SHORT = { present: 'P', half: '½', absent: 'A', leave: 'L' };
const weekday = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' });
const dayNum = (d) => d.slice(8);

const markClasses = (active) => `flex h-8 w-8 items-center justify-center rounded-lg border text-xs font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${active ? 'cms-badge' : 'border-(--cms-line) bg-transparent text-(--cms-ink-2) hover:bg-(--cms-hover)'}`;

const AttendanceSection = ({ projectId, canMark, notify, version, onMarked }) => {
    const [saving, setSaving] = useState(false);
    const { data, error, loading, reload } = useResource((signal) => projectApi.attendance(projectId, signal), [projectId, version]);
    const mark = async (assignmentId, date, status) => {
        if (saving) return;
        setSaving(true);
        try {
            await projectApi.markAttendance(projectId, [{ assignment_id: assignmentId, work_date: date, status }]);
            onMarked();
        } catch (e) { notify(messageOf(e), 'error'); } finally { setSaving(false); }
    };
    if (error) return <ErrorNotice message={error} onRetry={reload} />;
    if (loading || !data) return <p className="text-[13px] text-(--cms-muted)" role="status">Loading attendance…</p>;
    const { today, days, workers, summary } = data;
    return (
        <section className="flex flex-col gap-4 rounded-xl border border-(--cms-line) bg-(--cms-surface) p-4" aria-label="Attendance">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-(--cms-ink)">Today's Attendance · {formatDate(today)}</h3>
                <p className="flex flex-wrap gap-2 text-xs text-(--cms-muted)">
                    <Badge tone="success">Present {summary.present}</Badge><Badge tone="warning">Half {summary.half}</Badge><Badge tone="danger">Absent {summary.absent}</Badge><Badge tone="info">Leave {summary.leave}</Badge><Badge>Unmarked {summary.unmarked}</Badge>
                </p>
            </div>
            {workers.length === 0 ? <p className="text-[13px] text-(--cms-muted)">No active labour yet. Add labour to start marking attendance.</p> : (
                <>
                    <ul className="flex flex-col gap-2">
                        {workers.filter((w) => w.can_mark_new).map((w) => (
                            <li key={w.assignment_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-(--cms-line) px-3 py-2">
                                <span className="min-w-0"><span className="block truncate text-[13px] font-semibold text-(--cms-ink)">{w.name}</span><span className="block text-xs text-(--cms-muted)">{w.category_name ?? 'No category'}</span></span>
                                <span className="flex gap-1.5" role="group" aria-label={`Attendance for ${w.name}`}>
                                    {MARKS.map(([status, short, label]) => (
                                        <button key={status} type="button" title={label} aria-label={`${label} - ${w.name}`} aria-pressed={w.marks[today] === status} disabled={!canMark || saving} data-tone={TONE[status]} onClick={() => mark(w.assignment_id, today, status)} className={markClasses(w.marks[today] === status)}>{short}</button>
                                    ))}
                                </span>
                            </li>
                        ))}
                    </ul>
                    <div>
                        <h4 className="mb-2 text-xs font-semibold text-(--cms-muted)">Last 7 days</h4>
                        <div className="custom-scrollbar overflow-x-auto">
                            <table className="w-full min-w-[34rem] text-left text-xs">
                                <thead><tr className="text-(--cms-muted)"><th className="py-1.5 pe-3 font-semibold">Name</th>{days.map((d) => <th key={d} className="px-1 py-1.5 text-center font-semibold">{weekday(d)}<span className="block font-normal">{dayNum(d)}</span></th>)}</tr></thead>
                                <tbody>
                                    {workers.map((w) => (
                                        <tr key={w.assignment_id} className="border-t border-(--cms-line)">
                                            <td className="max-w-[10rem] truncate py-1.5 pe-3 font-medium text-(--cms-ink)">{w.name}</td>
                                            {days.map((d) => (
                                                <td key={d} className="px-1 py-1.5 text-center">
                                                    {w.marks[d] ? <span className="cms-badge" data-tone={TONE[w.marks[d]]} aria-label={w.marks[d]}>{SHORT[w.marks[d]]}</span> : <span className="text-(--cms-muted)" aria-label={w.markable[d] ? 'not marked' : 'not applicable'}>{w.markable[d] ? '·' : '–'}</span>}
                                                </td>
                                            ))}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </>
            )}
        </section>
    );
};

const CostReport = ({ projectId, version }) => {
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const { data, error, loading, reload } = useResource((signal) => projectApi.labourCost(projectId, { from, to }, signal), [projectId, from, to, version]);
    return (
        <section className="flex flex-col gap-3 rounded-xl border border-(--cms-line) bg-(--cms-surface) p-4" aria-label="Labour cost report">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <h3 className="text-sm font-semibold text-(--cms-ink)">Labour cost report</h3>
                <div className="flex flex-wrap gap-3">
                    <Input label="From" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
                    <Input label="To" type="date" value={to} min={from || undefined} max={businessDate()} onChange={(e) => setTo(e.target.value)} />
                </div>
            </div>
            {error ? <ErrorNotice message={error} onRetry={reload} /> : loading || !data ? <p className="text-[13px] text-(--cms-muted)" role="status">Loading…</p> : (
                <>
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                        <StatCard label="Earned" value={formatINR(data.totals.earned)} />
                        <StatCard label="Paid" value={formatINR(data.totals.paid)} />
                        <StatCard label="Due" value={formatINR(data.totals.due)} />
                        <StatCard label="Advance" value={formatINR(data.totals.advance)} />
                    </div>
                    {data.rows.length === 0 ? <p className="text-[13px] text-(--cms-muted)">No labour recorded.</p> : (
                        <div className="custom-scrollbar overflow-x-auto">
                            <table className="w-full min-w-[44rem] text-left text-xs">
                                <thead><tr className="text-(--cms-muted)">{['Name', 'Full', 'Half', 'Absent', 'Leave', 'Payable days', 'Earned', 'Paid', 'Due', 'Advance'].map((h, i) => <th key={h} className={`py-1.5 font-semibold ${i ? 'px-2 text-end' : 'pe-3'}`}>{h}</th>)}</tr></thead>
                                <tbody>
                                    {data.rows.map((r) => (
                                        <tr key={r.assignment_id} className="border-t border-(--cms-line) tabular-nums">
                                            <td className="max-w-[10rem] truncate py-1.5 pe-3 font-medium text-(--cms-ink)">{r.name}</td>
                                            <td className="px-2 text-end">{r.full_days}</td><td className="px-2 text-end">{r.half_days}</td><td className="px-2 text-end">{r.absent_days}</td><td className="px-2 text-end">{r.leave_days}</td>
                                            <td className="px-2 text-end">{r.payable_days}</td><td className="px-2 text-end">{formatINR(r.earned)}</td><td className="px-2 text-end">{formatINR(r.paid)}</td>
                                            <td className="px-2 text-end">{formatINR(r.due)}</td><td className="px-2 text-end">{formatINR(r.advance)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </>
            )}
        </section>
    );
};

const STATUS_TONE = { active: 'success', inactive: 'neutral', ended: 'warning' };

const ProjectEmployeesCom = ({ project, caps, canManage, notify }) => {
    const projectId = project.id;
    const [search, setSearch] = useState('');
    const [status, setStatus] = useState('');
    const q = useDebounced(search, 300);
    const [version, setVersion] = useState(0);
    const [dialog, setDialog] = useState(null);
    const [extraCategories, setExtraCategories] = useState([]);
    const { data, error, loading, reload } = useResource((signal) => projectApi.labour(projectId, { search: q, status }, signal), [projectId, q, status, version]);
    const refreshAll = () => { setDialog(null); setVersion((n) => n + 1); };
    const showWages = Boolean(data?.can_see_wages);
    const categories = [...(data?.categories ?? []), ...extraCategories.filter((c) => !(data?.categories ?? []).some((x) => x.id === c.id))];
    const owing = (data?.workers ?? []).filter((w) => w.due > 0);

    return (
        <div className="flex flex-col gap-4">
            <AttendanceSection projectId={projectId} canMark={caps.can_track} notify={notify} version={version} onMarked={() => setVersion((n) => n + 1)} />

            <section className="flex flex-col gap-3 rounded-xl border border-(--cms-line) bg-(--cms-surface) p-4" aria-label="Labour register">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-sm font-semibold text-(--cms-ink)">Labour register</h3>
                    <div className="flex flex-wrap gap-2">
                        {caps.can_pay && owing.length > 0 && <Button text="Settle dues" variant="secondary" onClick={() => setDialog({ kind: 'bulk' })} />}
                        {canManage && <Button text="Add labour" variant="primary" icon={FiPlus} onClick={() => setDialog({ kind: 'form', editing: null })} />}
                    </div>
                </div>
                <div className="flex flex-wrap gap-3">
                    <div className="cms-field-control relative min-w-[12rem] flex-1 ps-9">
                        <FiSearch size={14} className="pointer-events-none absolute left-3 text-(--cms-muted)" />
                        <input aria-label="Search labour" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, phone or category" className="w-full bg-transparent text-[13px] text-(--cms-ink-2) outline-none" />
                    </div>
                    <FilterSelect ariaLabel="Filter by status" value={status} onChange={setStatus} className="w-40" options={[{ value: '', label: 'All status' }, { value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive / ended' }]} />
                </div>
                {error ? <ErrorNotice message={error} onRetry={reload} /> : loading || !data ? <p className="text-[13px] text-(--cms-muted)" role="status">Loading labour…</p> : data.workers.length === 0 ? (
                    <EmptyPanel title={q || status ? 'No labour matches' : 'No labour added yet'}>{q || status ? 'Try a different search or filter.' : canManage ? 'Add the first labourer to start attendance and wages.' : 'Labour added to this project will appear here.'}</EmptyPanel>
                ) : (
                    <ul className="flex flex-col gap-2">
                        {data.workers.map((w) => (
                            <li key={w.id} className="flex flex-col gap-3 rounded-lg border border-(--cms-line) p-3">
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-(--cms-ink)"><span className="break-words">{w.name}</span><Badge tone={STATUS_TONE[w.status]}>{w.status === 'active' ? 'Active' : w.status === 'ended' ? 'Ended' : 'Inactive'}</Badge></p>
                                        <p className="text-xs text-(--cms-muted)">{w.category_name ?? 'No category'}{w.phone ? ` · ${w.phone}` : ''} · Joined {formatDate(w.joining_date)}{w.end_date ? ` · Ended ${formatDate(w.end_date)}` : ''}</p>
                                    </div>
                                    <div className="flex gap-2">
                                        {canManage && <Button text="Edit" variant="secondary" icon={FiEdit2} onClick={() => setDialog({ kind: 'form', editing: w })} />}
                                        {caps.can_pay && <Button text="Pay" variant="primary" icon={FiDollarSign} onClick={() => setDialog({ kind: 'pay', worker: w })} />}
                                    </div>
                                </div>
                                {showWages && (
                                    <dl className="grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-5">
                                        <div><dt className="text-(--cms-muted)">Daily wage</dt><dd className="font-semibold tabular-nums">{w.daily_wage == null ? '—' : formatINR(w.daily_wage)}</dd></div>
                                        <div><dt className="text-(--cms-muted)">Earned</dt><dd className="font-semibold tabular-nums">{formatINR(w.earned_total)}</dd></div>
                                        <div><dt className="text-(--cms-muted)">Paid</dt><dd className="font-semibold tabular-nums">{formatINR(w.paid_total)}</dd></div>
                                        <div><dt className="text-(--cms-muted)">Due</dt><dd className="font-semibold tabular-nums">{formatINR(w.due)}</dd></div>
                                        <div><dt className="text-(--cms-muted)">Advance</dt><dd className="font-semibold tabular-nums">{formatINR(w.advance)}</dd></div>
                                    </dl>
                                )}
                                {caps.can_view_finance && <LabourPaymentHistory projectId={projectId} worker={w} version={version} />}
                            </li>
                        ))}
                    </ul>
                )}
            </section>

            {caps.can_view_finance && <CostReport projectId={projectId} version={version} />}

            {dialog?.kind === 'form' && <LabourFormDialog projectId={projectId} editing={dialog.editing} categories={categories} onCategoryAdded={(c) => setExtraCategories((cur) => [...cur, c])} onClose={() => setDialog(null)} onSaved={refreshAll} notify={notify} />}
            {dialog?.kind === 'pay' && <PayDialog projectId={projectId} worker={dialog.worker} onClose={() => setDialog(null)} onSaved={refreshAll} notify={notify} />}
            {dialog?.kind === 'bulk' && <BulkPayDialog projectId={projectId} workers={data.workers} onClose={() => setDialog(null)} onSaved={refreshAll} notify={notify} />}
        </div>
    );
};

export default ProjectEmployeesCom;
